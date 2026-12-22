"""Envoy Terminal: the pair ledger, first-contact hails and the effective knobs."""

import logging
import secrets
from datetime import datetime, timedelta
from math import hypot
from typing import TYPE_CHECKING
from uuid import UUID

from redis.asyncio import Redis
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import DiplomaticFilingKind, DiplomaticFilingStatus, VaultRelationStatus
from app.core.game_config import game_config
from app.crud import diplomatic_filing as filing_crud
from app.crud import dweller as dweller_crud
from app.crud import user as user_crud
from app.crud import vault as vault_crud
from app.crud import vault_relation as relation_crud
from app.crud import world_location as world_location_crud
from app.crud.vault_slot import vault_slot as slot_crud
from app.models.diplomatic_filing import DiplomaticFiling
from app.models.vault_relation import VaultRelation
from app.schemas.envoy import (
    EnvoyConfigRead,
    EnvoyFilingRead,
    EnvoyRelationRead,
    EnvoySignalRead,
    RadioCode,
    RadioContact,
)
from app.services.diplomacy_upkeep_service import settle_upkeep
from app.services.raid_service import raid_win_xp
from app.utils.diplomacy import trade_locked, upkeep_per_day, war_fatigued
from app.utils.exceptions import NotFoundException, ResourceConflictException, ValidationException
from app.utils.time import utcnow
from app.utils.vault_slots import discovered_slot, slot_coords

if TYPE_CHECKING:
    from app.models.user import User

logger = logging.getLogger(__name__)

#: Standing an answered first contact is worth; the ladder caps at +100.
HAIL_STANDING = 5
MAX_STANDING = 100
MIN_STANDING = -100
#: Every answer moves the pair by the same weight, whether it opens a treaty or shuts one.
ANSWER_STANDING = 5
#: Declaring on a vault you have met costs this much standing.
WAR_DECLARATION_STANDING = -25

#: The rungs a treaty filing may move from; COMPACT is reachable only through ACCORD.
TREATY_ELIGIBILITY: dict[DiplomaticFilingKind, frozenset[VaultRelationStatus]] = {
    DiplomaticFilingKind.ACCORD: frozenset({VaultRelationStatus.CONTACT, VaultRelationStatus.CEASEFIRE}),
    DiplomaticFilingKind.COMPACT: frozenset({VaultRelationStatus.ACCORD}),
    DiplomaticFilingKind.CEASEFIRE: frozenset({VaultRelationStatus.WAR}),
}
#: War may be declared on anyone already met, from any rung above contact.
WAR_DECLARATION_STATUSES = frozenset(
    {
        VaultRelationStatus.CONTACT,
        VaultRelationStatus.CEASEFIRE,
        VaultRelationStatus.ACCORD,
        VaultRelationStatus.COMPACT,
    }
)


def _read(filing: DiplomaticFiling, *, vault_id: UUID) -> EnvoyFilingRead:
    return EnvoyFilingRead(
        filing_id=filing.id,
        kind=DiplomaticFilingKind(filing.kind),
        status=DiplomaticFilingStatus(filing.status),
        from_vault_id=filing.from_vault_id,
        to_vault_id=filing.to_vault_id,
        terms=filing.terms,
        incoming=filing.to_vault_id == vault_id,
        created_at=filing.created_at,
        expires_at=filing.expires_at,
        responded_at=filing.responded_at,
    )


def _relation_read(relation: VaultRelation, *, vault_id: UUID) -> EnvoyRelationRead:
    return EnvoyRelationRead(
        vault_id=vault_id,
        status=VaultRelationStatus(relation.status),
        standing=relation.standing,
        status_since=relation.status_since,
        war_started_at=relation.war_started_at,
        ceasefire_until=relation.ceasefire_until,
    )


class EnvoyService:
    """Signals, hails and filings for one vault's terminal."""

    async def list_signals(
        self, db_session: AsyncSession, vault_id: UUID, *, viewer: User | None = None
    ) -> list[EnvoySignalRead]:
        """The vaults this player has found, most recently active first, with the pair's relation applied.

        A vault is found once a dweller of *any* vault the player owns has been near its slot — the
        atlas fog draws the same line. Superusers keep the whole registry in view.
        """
        now = utcnow()
        await self._expire_overdue(db_session, vault_id, now)
        roster = await slot_crud.list_markers(db_session)
        origin = next(
            (slot_coords(row["slot_index"]) for row in roster if row["vault_id"] == vault_id),
            None,
        )
        relations = {
            (relation.vault_b_id if relation.vault_a_id == vault_id else relation.vault_a_id): relation
            for relation in await relation_crud.list_for_vault(db_session, vault_id=vault_id)
        }
        incoming = {filing.from_vault_id for filing in await filing_crud.list_inbox(db_session, vault_id=vault_id)}
        outgoing = {
            filing.to_vault_id for filing in await filing_crud.list_pending_outgoing(db_session, vault_id=vault_id)
        }
        vault = await vault_crud.get_or_none(db_session, vault_id)
        visited = await world_location_crud.list_visited_coords(db_session, vault_id=vault_id)
        owner_id = vault.user_id if vault is not None else None
        found_by = (
            await world_location_crud.list_visited_coords_for_user(db_session, user_id=owner_id)
            if owner_id is not None
            else []
        )
        radius = game_config.diplomacy.hail_radius
        sees_whole_registry = viewer is not None and viewer.is_superuser
        activity = await filing_crud.last_activity_by_counterpart(db_session, vault_id=vault_id)
        gate = game_config.diplomacy.trade_gate
        level = await dweller_crud.get_max_level(db_session, vault_id) or 1
        signals: list[EnvoySignalRead] = []
        for row in roster:
            slot_index = row["slot_index"]
            other_id = row["vault_id"]
            number = row["number"]
            username = row["username"]
            if other_id == vault_id:
                continue
            relation = relations.get(other_id)
            status = VaultRelationStatus(relation.status) if relation is not None else VaultRelationStatus.UNMET
            target = slot_coords(slot_index)
            near = any(hypot(coord_x - target[0], coord_y - target[1]) <= radius for coord_x, coord_y in visited)
            if not sees_whole_registry:
                discovered = discovered_slot(target, found_by)
                # A pair you already have a file on never drops out: an unanswered treaty is not fog.
                if not (discovered or relation is not None or other_id in incoming or other_id in outgoing):
                    continue
            locked_until = relation.locked_until if relation is not None else None
            locked = locked_until is not None and locked_until > now
            war_started_at = relation.war_started_at if relation is not None else None
            war_days = (
                (now - war_started_at).days
                if status == VaultRelationStatus.WAR and war_started_at is not None
                else None
            )
            signals.append(
                EnvoySignalRead(
                    vault_id=other_id,
                    number=number,
                    owner_username=username or "Unknown",
                    status=status,
                    standing=relation.standing if relation is not None else 0,
                    distance=round(hypot(target[0] - origin[0], target[1] - origin[1]), 1) if origin else None,
                    can_hail=(
                        status == VaultRelationStatus.UNMET
                        and (near or other_id in incoming)
                        and not locked
                        and other_id not in outgoing
                    ),
                    incoming_hail=other_id in incoming,
                    trade_locked=trade_locked(status, gate),
                    upkeep_per_day=upkeep_per_day(
                        status,
                        level=level,
                        war_days=war_days or 0,
                        standing=relation.standing if relation is not None else 0,
                    ),
                    met_at=relation.met_at if relation is not None else None,
                    locked_until=locked_until,
                    status_since=relation.status_since if relation is not None else None,
                    war_days=war_days,
                    fatigue_reached=war_fatigued(war_days),
                    ceasefire_until=relation.ceasefire_until if relation is not None else None,
                    last_activity=activity.get(other_id),
                )
            )
        await db_session.commit()
        return self._most_active_first(signals)

    @staticmethod
    def _most_active_first(signals: list[EnvoySignalRead]) -> list[EnvoySignalRead]:
        """A hail waiting on you first, then whoever was last heard from, then the reachable, then the near.

        Activity outranks distance: an ally you traded with this morning belongs above a stranger
        who merely happens to sit closer. Vaults never in touch fall back to radio range and distance.
        """
        return sorted(
            signals,
            key=lambda signal: (
                not signal.incoming_hail,
                -(signal.last_activity.timestamp() if signal.last_activity else 0.0),
                not signal.can_hail,
                signal.distance if signal.distance is not None else float("inf"),
                signal.number,
            ),
        )

    async def invite(self, db_session: AsyncSession, redis: Redis, vault_id: UUID) -> RadioCode:
        if await slot_crud.get_by_vault(db_session, vault_id) is None:
            raise ValidationException("This vault has no radio slot.")
        code = secrets.token_hex(6).upper()
        # Only the current code works. A failed rotation leaves the previous invite intact.
        if not await redis.set(f"radio:code:{code}", str(vault_id), nx=True, ex=600):
            raise ResourceConflictException(detail="Cannot issue this code. Try again.")
        await redis.set(f"radio:current:{vault_id}", code, ex=600)
        return RadioCode(code=code)

    async def _invited(self, redis: Redis, code: str) -> UUID:
        target = await redis.get(f"radio:code:{code}")
        if not isinstance(target, str) or await redis.get(f"radio:current:{target}") != code:
            raise NotFoundException(detail="Invalid or expired radio code. Ask for a new one.")
        return UUID(target)

    async def find(self, db_session: AsyncSession, redis: Redis, vault_id: UUID, code: str) -> RadioContact:
        target_id = await self._invited(redis, code)
        if vault_id == target_id:
            raise ValidationException("This is your own code. Share it with another player.")
        target = await vault_crud.get(db_session, target_id)
        owner = await user_crud.get(db_session, target.user_id)
        return RadioContact(vault_id=target.id, number=target.number, owner_username=owner.username)

    async def hail(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        target_vault_id: UUID,
        redis: Redis,
        radio_code: str | None = None,
    ) -> EnvoyFilingRead:
        """File a hail; the answer opens contact. Treaties arrive in a later slice."""
        now = utcnow()
        await self._expire_overdue(db_session, vault_id, now)
        if target_vault_id == vault_id:
            raise ValidationException("A vault cannot hail itself.")
        if await slot_crud.get_by_vault(db_session, target_vault_id) is None:
            raise NotFoundException("Vault not found.")
        if radio_code is not None:
            if await self._invited(redis, radio_code) != target_vault_id:
                raise ValidationException("That code belongs to another vault.")
            await vault_crud.get(db_session, target_vault_id)
        elif not await self._in_hail_range(db_session, vault_id, target_vault_id):
            raise ValidationException("No dweller of yours has been near that vault.")
        # Lock (or create) the pair row before the pending check, so two hails cannot both pass it.
        relation = await relation_crud.get_or_create(
            db_session, vault_id=vault_id, other_vault_id=target_vault_id, for_update=True
        )
        if VaultRelationStatus(relation.status) != VaultRelationStatus.UNMET:
            raise ResourceConflictException("You are already in contact with that vault.")
        if relation.locked_until is not None and relation.locked_until > now:
            raise ResourceConflictException("That vault refused your last filing; the line is locked.")
        pending = await filing_crud.get_pending(
            db_session, from_vault_id=vault_id, to_vault_id=target_vault_id, kind=DiplomaticFilingKind.HAIL
        )
        if pending is not None:
            raise ResourceConflictException("A hail is already waiting for an answer.")
        filing = await filing_crud.create(
            db_session,
            from_vault_id=vault_id,
            to_vault_id=target_vault_id,
            kind=DiplomaticFilingKind.HAIL,
            terms={},
            expires_at=now + timedelta(hours=game_config.diplomacy.filing_ttl_hours),
        )
        await db_session.commit()
        return _read(filing, vault_id=vault_id)

    async def file_treaty(
        self, db_session: AsyncSession, vault_id: UUID, *, target_vault_id: UUID, kind: DiplomaticFilingKind
    ) -> EnvoyFilingRead:
        """Offer one rung of the ladder; the recipient's answer moves the pair."""
        now = utcnow()
        await self._expire_overdue(db_session, vault_id, now)
        allowed_from = TREATY_ELIGIBILITY.get(kind)
        if allowed_from is None:
            raise ValidationException("Only accord, compact and ceasefire can be filed as treaties.")
        if target_vault_id == vault_id:
            raise ValidationException("A vault cannot treat with itself.")
        # A treaty is only offered to a pair that already exists, so the row (not a slot) is the proof.
        relation = await relation_crud.get_pair(
            db_session, vault_id=vault_id, other_vault_id=target_vault_id, for_update=True
        )
        if relation is None:
            raise ResourceConflictException("You have not met that vault.")
        if VaultRelationStatus(relation.status) not in allowed_from:
            raise ResourceConflictException(f"{kind.value} cannot be filed from {relation.status}.")
        if relation.locked_until is not None and relation.locked_until > now:
            raise ResourceConflictException("That vault refused your last filing; the line is locked.")
        pending = await filing_crud.get_pending(
            db_session, from_vault_id=vault_id, to_vault_id=target_vault_id, kind=kind
        )
        if pending is not None:
            raise ResourceConflictException("That filing is already waiting for an answer.")
        filing = await filing_crud.create(
            db_session,
            from_vault_id=vault_id,
            to_vault_id=target_vault_id,
            kind=kind,
            terms={},
            expires_at=now + timedelta(hours=game_config.diplomacy.filing_ttl_hours),
        )
        await db_session.commit()
        return _read(filing, vault_id=vault_id)

    async def declare_war(
        self, db_session: AsyncSession, vault_id: UUID, *, target_vault_id: UUID
    ) -> EnvoyRelationRead:
        """Declare war: an act, not a filing — legal from any rung above UNMET."""
        now = utcnow()
        await self._expire_overdue(db_session, vault_id, now)
        if target_vault_id == vault_id:
            raise ValidationException("A vault cannot declare war on itself.")
        relation = await relation_crud.get_pair(
            db_session, vault_id=vault_id, other_vault_id=target_vault_id, for_update=True
        )
        if relation is None or VaultRelationStatus(relation.status) not in WAR_DECLARATION_STATUSES:
            raise ResourceConflictException("You have not met that vault.")
        relation.status = VaultRelationStatus.WAR
        relation.standing = max(-100, relation.standing + WAR_DECLARATION_STANDING)
        relation.war_started_at = now
        relation.status_since = now
        relation.settled_at = now  # the war's first billing day starts at the declaration
        relation.ceasefire_until = None
        db_session.add(relation)
        await db_session.commit()
        logger.info("Vault %s declared war on %s", vault_id, target_vault_id)
        return _relation_read(relation, vault_id=target_vault_id)

    async def respond(
        self, db_session: AsyncSession, vault_id: UUID, filing_id: UUID, *, accept: bool
    ) -> EnvoyFilingRead:
        """Answer a filing: accepting opens contact or moves the ladder, refusing locks the pair."""
        now = utcnow()
        filing = await filing_crud.get(db_session, filing_id, for_update=True)
        if filing is None or filing.to_vault_id != vault_id:
            raise NotFoundException("Filing not found.")
        if DiplomaticFilingStatus(filing.status) != DiplomaticFilingStatus.PENDING:
            raise ResourceConflictException("This filing is no longer waiting for an answer.")
        if filing.expires_at <= now:
            await filing_crud.resolve(db_session, filing, status=DiplomaticFilingStatus.EXPIRED, responded_at=now)
            stale = await relation_crud.get_or_create(
                db_session, vault_id=vault_id, other_vault_id=filing.from_vault_id, for_update=True
            )
            await self._charge_for_silence(db_session, stale, vault_id, filing.from_vault_id, now)
            await db_session.commit()
            raise ValidationException("This filing has expired.")
        relation = await relation_crud.get_or_create(
            db_session, vault_id=vault_id, other_vault_id=filing.from_vault_id, for_update=True
        )
        kind = DiplomaticFilingKind(filing.kind)
        if accept:
            allowed_from = TREATY_ELIGIBILITY.get(kind)
            if allowed_from is not None and VaultRelationStatus(relation.status) not in allowed_from:
                # The rung moved while this offer sat in the inbox — an accord cannot end a war.
                await filing_crud.resolve(db_session, filing, status=DiplomaticFilingStatus.EXPIRED, responded_at=now)
                await db_session.commit()
                raise ResourceConflictException("That offer no longer applies to this pair.")
            await filing_crud.resolve(db_session, filing, status=DiplomaticFilingStatus.ACCEPTED, responded_at=now)
            self._apply_accept(relation, kind, now)
        else:
            await self._settle_pair(db_session, vault_id, filing.from_vault_id, now)
            await filing_crud.resolve(db_session, filing, status=DiplomaticFilingStatus.REFUSED, responded_at=now)
            relation.locked_until = now + timedelta(hours=game_config.diplomacy.refusal_lock_hours)
            relation.standing = max(MIN_STANDING, relation.standing - ANSWER_STANDING)
        db_session.add(relation)
        await db_session.commit()
        logger.info(
            "Vault %s %s filing %s from %s",
            vault_id,
            "accepted" if accept else "refused",
            filing.id,
            filing.from_vault_id,
        )
        return _read(filing, vault_id=vault_id)

    def _apply_accept(self, relation: VaultRelation, kind: DiplomaticFilingKind, now: datetime) -> None:
        """Move the pair one rung; a treaty starts its billing clock at the answer, never before."""
        current = VaultRelationStatus(relation.status)
        if kind == DiplomaticFilingKind.HAIL:
            # Only the first answered contact pays: a crossed pair of hails pays once.
            if current == VaultRelationStatus.UNMET:
                relation.status = VaultRelationStatus.CONTACT
                relation.standing = min(MAX_STANDING, relation.standing + HAIL_STANDING)
                relation.met_at = now
                relation.locked_until = None
            return
        if kind not in TREATY_ELIGIBILITY:
            return  # a filing kind with no rung moves nothing
        relation.status = VaultRelationStatus(kind.value)
        relation.status_since = now
        relation.settled_at = now
        relation.locked_until = None
        # A kept word is credit between the pair: the deeper the rung, the more it is worth.
        relation.standing = min(MAX_STANDING, relation.standing + ANSWER_STANDING)
        relation.ceasefire_until = (
            now + timedelta(days=game_config.diplomacy.ceasefire_days)
            if kind == DiplomaticFilingKind.CEASEFIRE
            else None
        )

    async def log(self, db_session: AsyncSession, vault_id: UUID) -> list[EnvoyFilingRead]:
        """Both directions of this vault's filing log, newest first."""
        await self._expire_overdue(db_session, vault_id, utcnow())
        filings = await filing_crud.list_for_vault(db_session, vault_id=vault_id)
        await db_session.commit()
        return [_read(filing, vault_id=vault_id) for filing in filings]

    def config(self) -> EnvoyConfigRead:
        """The effective knobs, so the terminal never claims a rule the server is not running."""
        diplomacy = game_config.diplomacy
        return EnvoyConfigRead(
            enabled=game_config.features.vault_diplomacy,
            trade_gate=diplomacy.trade_gate,
            hail_radius=diplomacy.hail_radius,
            filing_ttl_hours=diplomacy.filing_ttl_hours,
            refusal_lock_hours=diplomacy.refusal_lock_hours,
            repropose_hours=diplomacy.repropose_hours,
            ceasefire_days=diplomacy.ceasefire_days,
            war_upkeep_per_level=diplomacy.war_upkeep_per_level,
            footing_penalty_pct=diplomacy.footing_penalty_pct,
            fatigue_start_days=diplomacy.fatigue_start_days,
            fatigue_ramp_days=diplomacy.fatigue_ramp_days,
            arbitration_day=diplomacy.arbitration_day,
            accord_upkeep=diplomacy.accord_upkeep,
            compact_upkeep=diplomacy.compact_upkeep,
            unjust_war_multiplier=diplomacy.unjust_war_multiplier,
            stake_pct=diplomacy.stake_pct,
            stake_min=diplomacy.stake_min,
            stake_max=diplomacy.stake_max,
            raid_duration_minutes=diplomacy.raid_duration_minutes,
            raid_party_max=diplomacy.raid_party_max,
            raid_fallback_guard_max=diplomacy.raid_fallback_guard_max,
            raid_loot_pct=diplomacy.raid_loot_pct,
            raid_loot_min=diplomacy.raid_loot_min,
            raid_loot_max=diplomacy.raid_loot_max,
            raid_item_name=diplomacy.raid_item_name,
            raid_base_xp=game_config.combat.xp_per_difficulty,
            raid_win_xp=raid_win_xp(game_config.combat.xp_per_difficulty),
        )

    async def _in_hail_range(self, db_session: AsyncSession, vault_id: UUID, other_vault_id: UUID) -> bool:
        """True when a dweller has stood within hail radius of that slot, or they hailed first.

        The waiver is one-directional on purpose: reaching back at someone who already
        reached you is an answer, never a second gate.
        """
        answering = await filing_crud.get_pending(
            db_session, from_vault_id=other_vault_id, to_vault_id=vault_id, kind=DiplomaticFilingKind.HAIL
        )
        if answering is not None:
            return True
        # Only the target's slot matters: the radius is measured from our dwellers' feet.
        other_slot = await slot_crud.get_by_vault(db_session, other_vault_id)
        if other_slot is None:
            return False
        target = slot_coords(other_slot.slot_index)
        radius = game_config.diplomacy.hail_radius
        visited = await world_location_crud.list_visited_coords(db_session, vault_id=vault_id)
        return any(hypot(coord_x - target[0], coord_y - target[1]) <= radius for coord_x, coord_y in visited)

    @staticmethod
    async def _settle_pair(db_session: AsyncSession, vault_id: UUID, counterparty_id: UUID, now: datetime) -> None:
        """Bill the days already owed at the rate they were earned at, before standing moves.

        Upkeep settles lazily on a resource read, so a rung's last days would otherwise be priced
        at the standing this very answer creates — and a dearer bill can lapse the treaty and take
        another standing hit for a debt the pair never ran up.
        """
        await settle_upkeep(db_session, vault_id=vault_id, now=now)
        await settle_upkeep(db_session, vault_id=counterparty_id, now=now)

    @classmethod
    async def _charge_for_silence(
        cls, db_session: AsyncSession, relation: VaultRelation, vault_id: UUID, counterparty_id: UUID, now: datetime
    ) -> None:
        """An unanswered filing costs exactly what a refusal costs.

        Anything else makes ignoring an offer cheaper than answering it, which empties the inbox
        of the one decision it exists to carry.
        """
        await cls._settle_pair(db_session, vault_id, counterparty_id, now)
        relation.standing = max(MIN_STANDING, relation.standing - ANSWER_STANDING)
        relation.locked_until = now + timedelta(hours=game_config.diplomacy.refusal_lock_hours)

    async def _expire_overdue(self, db_session: AsyncSession, vault_id: UUID, now: datetime) -> None:
        """Lapse overdue filings and ceasefires before anything reads them; the entry point's commit lands it."""
        expired = await filing_crud.expire_overdue(db_session, vault_id=vault_id, now=now)
        for _filing_id, from_vault_id, to_vault_id in expired:
            # The pair pays for a lapse whichever side's read finds it. The recipient ignored the
            # filing; the sender's sweep noticing first must not commute that charge, and the row
            # is already EXPIRED by then, so nobody else can bill it.
            counterparty = from_vault_id if from_vault_id != vault_id else to_vault_id
            relation = await relation_crud.get_or_create(
                db_session, vault_id=vault_id, other_vault_id=counterparty, for_update=True
            )
            await self._charge_for_silence(db_session, relation, vault_id, counterparty, now)
            db_session.add(relation)
        if expired:
            logger.info("Expired %d diplomacy filings for vault %s", len(expired), vault_id)
        lapsed = await relation_crud.lapse_expired_ceasefires(db_session, vault_id=vault_id, now=now)
        if lapsed:
            logger.info("Lapsed %d ceasefires for vault %s", len(lapsed), vault_id)


envoy_service = EnvoyService()
