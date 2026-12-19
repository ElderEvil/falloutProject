"""War raids: freeze both sides, settle once, apply loot and real casualties."""

import logging
import math
from datetime import timedelta
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import (
    AWAY_STATUSES,
    DeathCauseEnum,
    DwellerStatusEnum,
    NotificationType,
    RaidStatus,
    VaultModeEnum,
    VaultRelationStatus,
)
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud import raid as raid_crud
from app.crud import world_location as world_location_crud
from app.crud.dweller import dweller as dweller_crud
from app.crud.game_state import game_state_crud
from app.crud.room import room as room_crud
from app.crud.storage import storage as storage_crud
from app.crud.vault import vault as vault_crud
from app.crud.vault_relation import ordered_pair
from app.crud.vault_relation import vault_relation as relation_crud
from app.crud.vault_slot import vault_slot
from app.models.dweller import Dweller
from app.models.raid import Raid
from app.models.room import Room
from app.models.storage import Storage
from app.models.vault import Vault
from app.models.vault_relation import VaultRelation
from app.schemas.raid import RaidDefenceRead, RaidGuardRead, RaidRead
from app.services.dweller_service import dweller_service
from app.services.family.death_service import death_service
from app.services.leveling_service import leveling_service
from app.services.notification_service import NotificationService
from app.services.pvp.resolver import resolve_fight
from app.services.pvp.snapshots import build_snapshot, guard_report, select_party
from app.services.room_assignment_policy import calculate_room_capacity
from app.services.vault.economy import deposit_caps, withdraw_caps
from app.utils.exceptions import (
    NotFoundException,
    ResourceConflictException,
    ResourceNotFoundException,
    ValidationException,
)
from app.utils.item_factory import build_junk
from app.utils.pvp_targets import is_abandoned, raid_block_reason
from app.utils.time import utcnow
from app.utils.vault_slots import discovered_slot, slot_coords

if TYPE_CHECKING:
    from app.schemas.raid import RaidReconRead

logger = logging.getLogger(__name__)

#: Away is not enough here: a dweller already fighting is also unavailable to raid.
_RAID_UNAVAILABLE = AWAY_STATUSES | {DwellerStatusEnum.FIGHTING}


def loot_carrier(raid: Raid) -> str | None:
    """Name on the journal's loot entry, so the read and the notice agree without a column."""
    for entry in reversed(raid.journal or []):
        if entry.get("kind") == "loot":
            return str(entry.get("carrier") or "") or None
    return None


def choose_carrier(alive: list[dict[str, Any]], locked: dict[str, Dweller]) -> str | None:
    """The most hurt survivor hauls the salvage home; the fit ones keep their guard up.

    Health is compared as a share of each dweller's own pool, so a 50/50 guard counts as
    worse off than a 900/1000 one.
    """
    candidates = [
        (
            locked[member["dweller_id"]].health / max(1, locked[member["dweller_id"]].max_health),
            order,
            member["name"],
        )
        for order, member in enumerate(alive)
        if member["dweller_id"] in locked
    ]
    return min(candidates)[2] if candidates else None


def raid_win_xp(base_xp: int) -> int:
    return base_xp * 2


def raid_xp(raid: Raid, *, incoming: bool) -> int:
    """Read the actual award, including zero for recordings made before raid XP."""
    side = "defender" if incoming else "attacker"
    return next((entry[side] for entry in reversed(raid.journal or []) if entry.get("kind") == "xp"), 0)


def journal_for_viewer(journal: list[dict[str, Any]] | None, *, incoming: bool) -> list[dict[str, Any]] | None:
    """XP totals are private result data. The salvage line belongs to the attacker."""
    if not journal:
        return journal
    return [e for e in journal if e.get("kind") != "xp" and not (incoming and e.get("kind") == "loot")]


class RaidService:
    """Launch, settle and read war raids."""

    async def create_raid(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        target_vault_id: UUID,
        dweller_ids: list[UUID],
        declare_war: bool = False,
    ) -> RaidRead:
        """Freeze the party and the defence at launch; nothing is resolved until the timer.

        ``declare_war`` is the atlas path: the raid is the declaration, so a pair that has never
        met ends up at war in the same transaction instead of being refused.
        """
        if target_vault_id == vault_id:
            raise ValidationException("A vault cannot raid itself.")

        attacker, defender = await self._lock_belligerents(
            db_session, vault_id, target_vault_id, declare_war=declare_war
        )
        party, attacker_snapshot = await self._freeze_attackers(db_session, attacker, dweller_ids)
        defenders, defender_room = await self._select_defenders(db_session, defender)
        defender_snapshot = build_snapshot(defender, defenders, tuning=attacker_snapshot["tuning"])
        # Frozen at launch like the guards: an owner gone past the tick freeze cannot defend (issue 1904).
        defender_state = await game_state_crud.get_by_vault_id(db_session, defender.id)
        defender_snapshot["abandoned"] = is_abandoned(
            defender_state.last_seen_at if defender_state is not None else None,
            now=utcnow(),
            frozen_after_days=game_config.game_loop.frozen_after_days,
        )
        ratio = self._guard_ratio(attacker_snapshot, defender_snapshot)
        self._assert_power_gap(ratio)
        if defenders and attacker.user_id:
            attacker_snapshot["raid_base_xp"] = game_config.combat.xp_per_difficulty
        raid = await self._persist_raid_transaction(
            db_session,
            attacker,
            defender,
            party,
            attacker_snapshot,
            defender_snapshot,
            defender_room,
            ratio,
        )
        logger.info(
            "Vault %s launched a raid on %s with %s raider(s); %s defender(s)",
            attacker.id,
            defender.id,
            len(party),
            len(defenders),
        )
        return await self._read(db_session, raid, vault_id)

    async def _lock_belligerents(
        self, db_session: AsyncSession, vault_id: UUID, target_vault_id: UUID, *, declare_war: bool = False
    ) -> tuple[Vault, Vault]:
        """Lock vaults in upkeep order, then the relation lock that gates a ceasefire."""
        locked: dict[UUID, Vault | None] = {}
        for lock_id in sorted((vault_id, target_vault_id), key=str):
            vault_row = await vault_crud.get_for_update(db_session, lock_id)
            locked[lock_id] = None if vault_row is not None and vault_row.is_deleted else vault_row
        attacker = locked.get(vault_id)
        defender = locked.get(target_vault_id)
        if attacker is None or defender is None:
            raise NotFoundException("Vault not found.")

        relation = await relation_crud.get_pair(
            db_session, vault_id=vault_id, other_vault_id=target_vault_id, for_update=True
        )
        at_war = relation is not None and VaultRelationStatus(relation.status) == VaultRelationStatus.WAR
        if not at_war and not declare_war:
            raise ResourceConflictException("Raids are only legal at war.")

        await self._check_eligibility(db_session, attacker, defender)
        if not at_war:
            await self._open_war(db_session, vault_id, target_vault_id, relation)
        return attacker, defender

    async def scout_defence(
        self, db_session: AsyncSession, attacker: Vault, target_vault_id: UUID, *, superuser: bool
    ) -> RaidReconRead:
        """Read one known opponent without declaring war or reserving either party."""
        defender = await vault_crud.get_or_none(db_session, target_vault_id)
        slot = await vault_slot.get_by_vault(db_session, target_vault_id)
        if not defender or not slot or attacker.user_id is None:
            raise NotFoundException("No guard report available.")
        if not superuser:
            relation = await relation_crud.get_pair(db_session, vault_id=attacker.id, other_vault_id=defender.id)
            if relation is None or relation.status != VaultRelationStatus.WAR:
                visits = await world_location_crud.list_visited_coords_for_user(db_session, user_id=attacker.user_id)
                if not discovered_slot(slot_coords(slot.slot_index), visits):
                    raise NotFoundException("No guard report available.")

        await self._check_eligibility(db_session, attacker, defender)
        guards, _ = await self._select_defenders(db_session, defender)
        return guard_report(defender, guards)

    @staticmethod
    async def _check_eligibility(db_session: AsyncSession, attacker: Vault, defender: Vault) -> None:
        # One predicate with the atlas: a marker that offers the raid must be launchable, and a
        # target the atlas hides must not be reachable by posting its id.
        now = utcnow()
        reason = raid_block_reason(
            now=now,
            viewer_vault_id=attacker.id,
            viewer_owner_id=attacker.user_id,
            viewer_mode=attacker.vault_mode,
            target_vault_id=defender.id,
            target_mode=defender.vault_mode,
            target_owner_id=defender.user_id,
            target_scenario_key=defender.scenario_key,
            target_incidents_disabled=defender.incidents_disabled,
            target_created_at=defender.created_at,
            target_dweller_count=await raid_crud.count_living_dwellers(db_session, defender.id),
            viewer_has_active_raid=await raid_crud.has_active_for_attacker(db_session, attacker.id),
            viewer_last_raid_at=await raid_crud.last_launched_at(db_session, attacker.id),
            raid_cooldown_hours=game_config.diplomacy.raid_cooldown_hours,
            target_has_incoming_raid=bool(await raid_crud.active_defenders(db_session, defender.id)),
            target_shielded_until=defender.shielded_until,
            new_vault_hours=game_config.diplomacy.raid_new_vault_hours,
            min_dwellers=game_config.diplomacy.raid_min_dwellers,
        )
        if reason is not None:
            raise ResourceConflictException(reason)

    async def _open_war(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        target_vault_id: UUID,
        relation: VaultRelation | None,
    ) -> VaultRelation:
        """A raid launched from the atlas is its own declaration of war."""
        now = utcnow()
        if relation is None:
            low, high = ordered_pair(vault_id, target_vault_id)
            relation = VaultRelation(vault_a_id=low, vault_b_id=high)
        relation.status = VaultRelationStatus.WAR
        relation.met_at = relation.met_at or now
        relation.war_started_at = now
        relation.status_since = now
        relation.settled_at = now
        relation.ceasefire_until = None
        db_session.add(relation)
        await db_session.flush()
        logger.info("Vault %s declared war on %s by raiding it", vault_id, target_vault_id)
        return relation

    async def _freeze_attackers(
        self, db_session: AsyncSession, attacker: Vault, dweller_ids: list[UUID]
    ) -> tuple[list[Dweller], dict[str, Any]]:
        party = await self._raider_party(db_session, attacker, dweller_ids)
        snapshot = build_snapshot(attacker, party)
        for member, dweller in zip(snapshot["members"], party, strict=True):
            member["prior_room_id"] = str(dweller.room_id) if dweller.room_id else None
        return party, snapshot

    async def _persist_raid_transaction(
        self,
        db_session: AsyncSession,
        attacker: Vault,
        defender: Vault,
        party: list[Dweller],
        attacker_snapshot: dict[str, Any],
        defender_snapshot: dict[str, Any],
        defender_room: Room | None,
        guard_ratio: float,
    ) -> Raid:
        for dweller in party:
            dweller.status = DwellerStatusEnum.RAIDING
            dweller.room_id = None
            db_session.add(dweller)

        now = utcnow()
        raid = Raid(
            attacker_vault_id=attacker.id,
            defender_vault_id=defender.id,
            attacker_snapshot=attacker_snapshot,
            defender_snapshot=defender_snapshot,
            defender_room_id=defender_room.id if defender_room is not None else None,
            loot_quoted=self._quote_loot(defender, guard_ratio),
            loot_item_name=game_config.diplomacy.raid_item_name,
            resolves_at=now + timedelta(minutes=game_config.diplomacy.raid_duration_minutes),
        )
        db_session.add(raid)
        if defender.user_id is not None:
            minutes = game_config.diplomacy.raid_duration_minutes
            await NotificationService.create_and_send(
                db_session,
                user_id=defender.user_id,
                vault_id=defender.id,
                notification_type=NotificationType.COMBAT_STARTED,
                title="Raid incoming",
                message=f"Vault {attacker.number} has launched a raid. It arrives in {minutes} minutes.",
                meta_data={"raid_id": str(raid.id), "attacker_vault_id": str(attacker.id)},
                commit=False,
            )
        await NotificationService.commit_and_deliver_transaction(db_session)
        await db_session.refresh(raid)
        return raid

    async def list_raids(
        self, db_session: AsyncSession, vault_id: UUID, *, active_only: bool = False
    ) -> list[RaidRead]:
        await self.resolve_due_for_vault(db_session, vault_id)
        rows = await raid_crud.list_for_vault(db_session, vault_id, active_only=active_only)
        reports = [await self._read(db_session, raid, vault_id) for raid in rows]
        # Read current health once for the whole log. Active-only atlas polls skip the roster.
        hit_ids = [self._our_hit_ids(raid, vault_id) for raid in rows]
        ids = {dweller_id for hit in hit_ids for dweller_id in hit}
        injured = await dweller_service.injured_in_vault(db_session, vault_id, ids)
        for report, hit in zip(reports, hit_ids, strict=True):
            report.injured = [injured[key] for key in hit if key in injured]
        return reports

    def _our_hit_ids(self, raid: Raid, vault_id: UUID) -> list[UUID]:
        """Restrict hits to the viewer's frozen party, even if someone later changed vaults."""
        if raid.status != RaidStatus.RESOLVED or not raid.journal:
            return []
        snapshot = raid.defender_snapshot if vault_id == raid.defender_vault_id else raid.attacker_snapshot
        damage = self._damage_by_target(raid.journal)
        return [
            UUID(member["dweller_id"])
            for member in snapshot.get("members", [])
            if damage.get(member["dweller_id"], 0) > 0
        ]

    async def resolve_due_for_vault(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Settle due raids touching this vault; the production game tick calls this."""
        due_ids = [raid.id for raid in await raid_crud.list_due_for_vault(db_session, vault_id, utcnow())]
        return await self._settle_due(db_session, due_ids)

    async def resolve_due(self, db_session: AsyncSession) -> int:
        """Global settlement used by the batch tick and tests."""
        due_ids = [raid.id for raid in await raid_crud.list_due(db_session, utcnow())]
        return await self._settle_due(db_session, due_ids)

    async def _settle_due(self, db_session: AsyncSession, raid_ids: list[UUID]) -> int:
        resolved = 0
        for raid_id in raid_ids:
            try:
                if await self._resolve_transaction(db_session, raid_id):
                    resolved += 1
            except Exception:
                NotificationService.discard_deferred_notifications(db_session)
                leveling_service.discard_deferred_level_ups(db_session)
                await db_session.rollback()
                logger.exception("Raid %s settlement failed; leaving it for the next tick", raid_id)
        return resolved

    async def _raider_party(self, db_session: AsyncSession, vault: Vault, dweller_ids: list[UUID]) -> list[Dweller]:
        pool = await dweller_crud.get_many_for_update(db_session, dweller_ids)
        try:
            party = select_party(pool, dweller_ids)
        except ValueError as exc:
            raise ValidationException(str(exc)) from exc
        if any(not dweller.is_mature for dweller in party):
            raise ValidationException("Only adult dwellers can raid.")
        if any(dweller.status in _RAID_UNAVAILABLE for dweller in party):
            raise ValidationException("A raider cannot already be away or in combat.")
        if any(dweller.vault_id != vault.id for dweller in party):
            raise ValidationException("That dweller is not in this vault.")
        if len(party) > game_config.diplomacy.raid_party_max:
            raise ValidationException(f"A raid party is at most {game_config.diplomacy.raid_party_max} dwellers.")
        return party

    async def preview_defence(self, db_session: AsyncSession, vault: Vault) -> RaidDefenceRead:
        """Use the launch roster and its rounded power without touching any travelling raid."""
        defenders, room = await self._select_defenders(db_session, vault)
        snapshot = build_snapshot(vault, defenders)
        guards = [RaidGuardRead.model_validate(member) for member in snapshot["members"]]
        return RaidDefenceRead(
            room_name=room.name if room else None,
            guards=guards,
            total_power=round(sum(guard.power for guard in guards), 3),
        )

    async def _select_defenders(self, db_session: AsyncSession, defender: Vault) -> tuple[list[Dweller], Room | None]:
        """Door guards first; otherwise the first occupied room right of the shaft, then down."""
        pool = [d for d in await dweller_crud.get_party(db_session, defender.id) if d.is_mature]
        pool = [d for d in pool if d.status not in _RAID_UNAVAILABLE and d.room_id is not None]

        door = await room_crud.get_room_by_coordinates(
            db_session=db_session, vault_id=defender.id, x_coord=0, y_coord=0
        )
        if door is not None:
            capacity = calculate_room_capacity(door.size if door.size is not None else door.size_min)
            door_guards = self._strongest([d for d in pool if d.room_id == door.id], capacity)
            if door_guards:
                return door_guards, door

        for room in sorted(
            await room_crud.get_all_by_vault(db_session, defender.id),
            key=lambda room: (
                room.coordinate_y is None,
                room.coordinate_y or 0,
                room.coordinate_x is None,
                room.coordinate_x or 0,
            ),
        ):
            if room.id == (door.id if door is not None else None) or room.name.lower() == "elevator":
                continue
            occupants = [d for d in pool if d.room_id == room.id]
            if not occupants:
                continue
            defenders = self._strongest(occupants, game_config.diplomacy.raid_fallback_guard_max)
            return defenders, room
        return [], None

    @staticmethod
    def _strongest(dwellers: list[Dweller], limit: int) -> list[Dweller]:
        if limit <= 0:
            return []
        return sorted(dwellers, key=lambda dweller: (-dweller.combat_power, str(dweller.id)))[:limit]

    @staticmethod
    def _guard_ratio(attacker_snapshot: dict[str, Any], defender_snapshot: dict[str, Any]) -> float:
        """The guard's power over the party's, capped at 1: raiding up is never penalised.

        An empty vault has no guard to be unfair against (1.0); the unopposed win is its own outcome.
        """
        attacker_power = sum(float(member.get("power", 0)) for member in attacker_snapshot.get("members", []))
        defender_power = sum(float(member.get("power", 0)) for member in defender_snapshot.get("members", []))
        if attacker_power <= 0 or not defender_snapshot.get("members"):
            return 1.0
        return min(1.0, defender_power / attacker_power)

    @staticmethod
    def _assert_power_gap(ratio: float) -> None:
        """Only a hopeless mismatch is refused; a merely weaker guard is raided for a smaller cut."""
        gap = game_config.diplomacy.raid_power_gap_pct
        if gap > 0 and ratio * 100 < 100 - gap:
            raise ValidationException("That vault's guard is too weak to be worth raiding.")

    @staticmethod
    def _quote_loot(defender: Vault, ratio: float = 1.0) -> int:
        """The usual cut, scaled by the guard ratio: beating a weaker guard takes proportionally less."""
        caps = max(0, defender.bottle_caps)
        if caps <= 0:
            return 0
        diplomacy = game_config.diplomacy
        quoted = max(diplomacy.raid_loot_min, caps * diplomacy.raid_loot_pct // 100)
        return int(min(quoted, diplomacy.raid_loot_max, caps) * ratio)

    async def _resolve_transaction(self, db_session: AsyncSession, raid_id: UUID) -> bool:
        """Settle one raid in one transaction; a second caller finds it RESOLVED and does nothing."""
        raid = await raid_crud.get_for_update(db_session, raid_id)
        if raid is None or RaidStatus(raid.status) == RaidStatus.RESOLVED:
            return False
        if raid.resolves_at > utcnow():
            return False

        attacker, defender = await self._lock_vaults(db_session, raid)
        if attacker is None:
            raid.status = RaidStatus.RESOLVED
            raid.resolved_at = utcnow()
            raid.outcome = "defender"
            db_session.add(raid)
            await db_session.commit()
            return True
        if defender is None:
            await self._release_without_target_transaction(db_session, raid, attacker)
            return True

        # Storage is locked before participant dwellers, matching medical's storage → dweller order.
        storage = await storage_crud.get_by_vault_for_update(db_session, attacker.id)
        members = {
            "attacker": raid.attacker_snapshot.get("members", []),
            "defender": raid.defender_snapshot.get("members", []),
        }
        locked = await self._lock_participants(db_session, members)
        journal: list[dict[str, Any]] = []
        resolution = None
        if members["defender"]:
            resolution = resolve_fight(raid.attacker_snapshot, raid.defender_snapshot)
            journal = resolution.journal

        damage = self._damage_by_target(journal)
        # Survival keeps the permanent-death rule; standard floors wounds so a raid costs stimpaks,
        # never a dweller.
        lethal = attacker.vault_mode == VaultModeEnum.SURVIVAL.value
        attacker_alive, defender_alive, casualties = await self._apply_casualties(
            db_session,
            members,
            locked,
            damage,
            attacker,
            defender,
            lethal=lethal,
            spare_defenders=bool(raid.defender_snapshot.get("abandoned")),
        )
        # The outcome is the fight's, not the body count: a floored standard-mode guard survives and
        # still loses.
        won = resolution.outcome == "challenger" if resolution is not None else bool(attacker_alive)
        loot_taken, loot_credited, item_granted = await self._award_loot(
            db_session, raid, attacker, defender, storage, won=won
        )
        if item_granted and (carrier := choose_carrier(attacker_alive, locked)):
            # The scrap is salvage the party hauls home, never a transfer out of the defender's
            # stores: name the raider who carried it and put that in the replay.
            journal.append(
                {
                    "kind": "loot",
                    "side": "challenger",
                    "carrier": carrier,
                    "message": f"{carrier} carries {raid.loot_item_name} home from the raid.",
                }
            )
        base_xp = raid.attacker_snapshot.get("raid_base_xp", 0)
        if resolution and base_xp and attacker.user_id != defender.user_id:
            awards = {"attacker": 0, "defender": 0}
            for side, survivors, victory in (("attacker", attacker_alive, won), ("defender", defender_alive, not won)):
                if not survivors:
                    continue
                awards[side] = raid_win_xp(base_xp) if victory else base_xp
                for member in survivors:
                    await dweller_service.add_experience(
                        db_session, locked[member["dweller_id"]], awards[side], commit=False
                    )
            journal.append({"kind": "xp", **awards})
        await self._restore_survivors(db_session, attacker_alive, locked, attacker.id)
        # The shield starts when the raid lands, not when it is announced: a vault gets one beating
        # and then six hours of quiet, whatever the result.
        shield_hours = game_config.diplomacy.raid_shield_hours
        if shield_hours:
            defender.shielded_until = utcnow() + timedelta(hours=shield_hours)
            db_session.add(defender)
        await self._persist_settlement_transaction(
            db_session,
            raid,
            attacker,
            defender,
            journal=journal,
            casualties=casualties,
            loot_taken=loot_taken,
            loot_credited=loot_credited,
            item_granted=item_granted,
            won=won,
        )
        logger.info("Raid %s settled: %s, %s caps taken", raid_id, raid.outcome, loot_taken)
        return True

    async def _lock_vaults(self, db_session: AsyncSession, raid: Raid) -> tuple[Vault | None, Vault | None]:
        locked: dict[UUID, Vault | None] = {}
        for lock_id in sorted((raid.attacker_vault_id, raid.defender_vault_id), key=str):
            vault_row = await vault_crud.get_for_update(db_session, lock_id)
            locked[lock_id] = None if vault_row is not None and vault_row.is_deleted else vault_row
        return locked.get(raid.attacker_vault_id), locked.get(raid.defender_vault_id)

    async def _lock_participants(
        self, db_session: AsyncSession, members: dict[str, list[dict[str, Any]]]
    ) -> dict[str, Dweller]:
        participant_ids = [UUID(member["dweller_id"]) for side in members.values() for member in side]
        locked = await dweller_crud.get_many_for_update(db_session, participant_ids)
        return {str(dweller.id): dweller for dweller in locked}

    @staticmethod
    def _damage_by_target(journal: list[dict[str, Any]]) -> dict[str, int]:
        damage: dict[str, int] = {}
        for entry in journal:
            if entry.get("kind") != "hit":
                continue
            target_id = entry.get("target_id")
            if target_id is not None:
                damage[target_id] = damage.get(target_id, 0) + int(entry.get("damage", 0))
        return damage

    async def _apply_casualties(
        self,
        db_session: AsyncSession,
        members: dict[str, list[dict[str, Any]]],
        locked: dict[str, Dweller],
        damage: dict[str, int],
        attacker: Vault,
        defender: Vault,
        *,
        lethal: bool = True,
        spare_defenders: bool = False,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, list[str]]]:
        """Apply the fight's damage; an abandoned vault's guards lose the fight but take no wounds."""
        valid: dict[str, set[str]] = {"attacker": set(), "defender": set()}
        casualties: dict[str, list[str]] = {"attacker": [], "defender": []}
        dead: dict[str, set[str]] = {"attacker": set(), "defender": set()}
        for side, vault in (("attacker", attacker), ("defender", defender)):
            for member in members[side]:
                dweller = locked.get(member["dweller_id"])
                if dweller is None or dweller.is_dead or dweller.is_deleted or dweller.vault_id != vault.id:
                    continue
                valid[side].add(member["dweller_id"])
                dealt = damage.get(member["dweller_id"], 0)
                if dealt <= 0 or (side == "defender" and spare_defenders):
                    continue
                remaining = max(0, dweller.health - dealt)
                if not lethal:
                    floor = max(1, math.ceil(dweller.max_health * 0.25))
                    if remaining < floor:
                        remaining = floor
                        casualties[side].append(member["name"])
                if remaining <= 0:
                    await death_service.mark_as_dead(db_session, dweller, DeathCauseEnum.COMBAT, commit=False)
                    casualties[side].append(member["name"])
                    dead[side].add(member["dweller_id"])
                else:
                    dweller.health = remaining
                    db_session.add(dweller)

        attacker_alive = [
            member
            for member in members["attacker"]
            if member["dweller_id"] in valid["attacker"] and member["dweller_id"] not in dead["attacker"]
        ]
        defender_alive = [
            member
            for member in members["defender"]
            if member["dweller_id"] in valid["defender"] and member["dweller_id"] not in dead["defender"]
        ]
        return attacker_alive, defender_alive, casualties

    async def _award_loot(
        self,
        db_session: AsyncSession,
        raid: Raid,
        attacker: Vault,
        defender: Vault,
        storage: Storage | None,
        *,
        won: bool,
    ) -> tuple[int, int, bool]:
        if not won:
            return 0, 0, False

        loot_taken = min(raid.loot_quoted, defender.bottle_caps)
        loot_credited = 0
        if loot_taken > 0:
            await withdraw_caps(db_session=db_session, vault_obj=defender, amount=loot_taken, commit=False)
            loot_credited = await deposit_caps(
                db_session=db_session,
                vault_obj=attacker,
                amount=loot_taken,
                commit=False,
                emit_event=False,
            )

        # Caps are a transfer, the junk is the only value a raid creates. Only survival
        # pays it, because only survival can cost a dweller (docs/features/PVP_RAIDS.md).
        item_granted = False
        survival = attacker.vault_mode == VaultModeEnum.SURVIVAL.value
        if (
            survival
            and storage is not None
            and raid.loot_item_name
            and await storage_crud.get_available_space(db_session, storage.id) > 0
        ):
            db_session.add(
                build_junk(
                    raid.loot_item_name,
                    "common",
                    storage.id,
                    value=25,
                    description=f"Salvaged from a raid on Vault {defender.number}.",
                )
            )
            item_granted = True
        return loot_taken, loot_credited, item_granted

    async def _restore_survivors(
        self,
        db_session: AsyncSession,
        members: list[dict[str, Any]],
        locked: dict[str, Dweller],
        vault_id: UUID,
    ) -> None:
        for member in members:
            dweller = locked.get(member["dweller_id"])
            if dweller is None or dweller.is_dead or dweller.is_deleted or dweller.vault_id != vault_id:
                continue
            await self._restore_raider(db_session, dweller, member.get("prior_room_id"))

    async def _persist_settlement_transaction(
        self,
        db_session: AsyncSession,
        raid: Raid,
        attacker: Vault,
        defender: Vault,
        *,
        journal: list[dict[str, Any]],
        casualties: dict[str, list[str]],
        loot_taken: int,
        loot_credited: int,
        item_granted: bool,
        won: bool,
    ) -> None:
        raid.status = RaidStatus.RESOLVED
        raid.resolved_at = utcnow()
        raid.outcome = "attacker" if won else "defender"
        raid.journal = journal
        raid.casualties = casualties
        raid.loot_taken = loot_taken
        raid.loot_credited = loot_credited
        raid.item_granted = item_granted
        db_session.add(raid)

        await self._notify_result(db_session, raid, attacker, defender)
        await db_session.commit()
        await NotificationService.deliver_deferred_notifications(db_session)
        await leveling_service.deliver_deferred_level_ups(db_session)
        if loot_credited > 0:
            await event_bus.emit(
                GameEvent.RESOURCE_COLLECTED,
                attacker.id,
                {"resource_type": "caps", "amount": loot_credited},
            )

    async def _release_without_target_transaction(self, db_session: AsyncSession, raid: Raid, attacker: Vault) -> None:
        """The defender was deleted: send the raiders home and close the raid without loot."""
        members = raid.attacker_snapshot.get("members", [])
        locked = await self._lock_participants(db_session, {"attacker": members, "defender": []})
        await self._restore_survivors(db_session, members, locked, attacker.id)
        raid.status = RaidStatus.RESOLVED
        raid.resolved_at = utcnow()
        raid.outcome = "defender"
        raid.casualties = {"attacker": [], "defender": []}
        db_session.add(raid)
        if attacker.user_id is not None:
            await NotificationService.create_and_send(
                db_session,
                user_id=attacker.user_id,
                vault_id=attacker.id,
                notification_type=NotificationType.COMBAT_DEFEAT,
                title="Raid recalled",
                message="The target vault no longer exists; your raiders returned without loot.",
                meta_data={"raid_id": str(raid.id)},
                commit=False,
            )
        await db_session.commit()
        await NotificationService.deliver_deferred_notifications(db_session)

    async def _restore_raider(self, db_session: AsyncSession, dweller: Dweller, prior_room_id: str | None) -> None:
        """Return to the saved posting, or IDLE when that room is gone or full."""
        await dweller_crud.update(
            db_session,
            dweller.id,
            {"status": DwellerStatusEnum.IDLE},
            commit=False,
        )
        if prior_room_id:
            try:
                await dweller_service.move_to_room(db_session, dweller.id, UUID(prior_room_id), commit=False)
            except ResourceConflictException, ResourceNotFoundException, ValidationException:
                pass
            else:
                return
        await dweller_crud.update(
            db_session,
            dweller.id,
            {"status": DwellerStatusEnum.IDLE, "room_id": None},
            commit=False,
        )

    async def _notify_result(self, db_session: AsyncSession, raid: Raid, attacker: Vault, defender: Vault) -> None:
        for vault, incoming in ((attacker, False), (defender, True)):
            if vault.user_id is None:
                continue
            side = "defender" if incoming else "attacker"
            won = raid.outcome == side
            losses = len((raid.casualties or {}).get(side, []))
            fate = "lost" if vault.vault_mode == VaultModeEnum.SURVIVAL.value else "wounded"
            if incoming:
                title = "Vault defended" if won else "Vault raided"
                message = (
                    f"Vault {attacker.number}'s raid was turned back at the door."
                    if won
                    else f"Vault {attacker.number} raided your vault: {raid.loot_taken} caps taken; "
                    f"{losses} defender(s) {fate}."
                )
            else:
                title = "Raid returned" if won else "Raid failed"
                outcome = f"returned {raid.loot_credited} caps" if won else "failed"
                if raid.item_granted:
                    outcome += f" and one {raid.loot_item_name}"
                    if carrier := loot_carrier(raid):
                        outcome += f", carried home by {carrier}"
                message = f"Your raid on Vault {defender.number} {outcome}; {losses} raider(s) {fate}."

            xp = raid_xp(raid, incoming=incoming)
            await NotificationService.create_and_send(
                db_session,
                user_id=vault.user_id,
                vault_id=vault.id,
                notification_type=NotificationType.COMBAT_VICTORY if won else NotificationType.COMBAT_DEFEAT,
                title=title,
                message=message + (f" +{xp} XP per survivor." if xp else ""),
                meta_data={"raid_id": str(raid.id), "xp_per_survivor": xp},
                commit=False,
            )

    async def _read(self, db_session: AsyncSession, raid: Raid, viewer_vault_id: UUID) -> RaidRead:
        incoming = viewer_vault_id == raid.defender_vault_id
        counterparty_id = raid.attacker_vault_id if incoming else raid.defender_vault_id
        counterparty = await vault_crud.get_or_none(db_session, counterparty_id)
        return RaidRead(
            raid_id=raid.id,
            attacker_vault_id=raid.attacker_vault_id,
            defender_vault_id=raid.defender_vault_id,
            target_vault_id=counterparty.id if counterparty is not None else counterparty_id,
            target_number=counterparty.number if counterparty is not None else 0,
            target_name=str(counterparty) if counterparty is not None else "a deleted vault",
            incoming=incoming,
            status=RaidStatus(raid.status),
            resolves_at=raid.resolves_at,
            outcome=raid.outcome,
            loot_caps=raid.loot_taken if incoming else raid.loot_credited,
            xp_per_survivor=raid_xp(raid, incoming=incoming),
            loot_item=raid.loot_item_name if (not incoming and raid.item_granted) else None,
            loot_carrier=None if incoming else loot_carrier(raid),
            casualties=(raid.casualties or {}).get("defender" if incoming else "attacker", []),
            journal=journal_for_viewer(raid.journal, incoming=incoming),
            created_at=raid.created_at,
            resolved_at=raid.resolved_at,
        )


raid_service = RaidService()
