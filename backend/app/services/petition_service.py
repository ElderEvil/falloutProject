"""A petition is the worst eligible tension pair, derived on read.

Nothing marks a case as open: eligibility is recomputed from affinity, co-location and the
ruling cooldown every time, so fixing the tension closes the case without a sweep. Ranking is
deterministic (tier, then affinity, then id) so the rendered case and the ruled pair can never
disagree.
"""

import logging
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import DwellerStatusEnum, RelationshipTypeEnum
from app.core.game_config import game_config
from app.crud import dweller as dweller_crud
from app.crud import training as training_crud
from app.crud import vault as vault_crud
from app.crud.relationship import relationship_crud
from app.models.dweller import Dweller
from app.models.relationship import Relationship
from app.models.vault import Vault
from app.options.petitions import (
    CASE_COOLDOWN_HOURS,
    OPTIONS_BY_KEY,
    PETITION_OPTIONS,
    QUOTES,
    RECONCILE_AFFINITY,
    RECONCILE_CAPS,
    PetitionOption,
    PetitionOptionKey,
)
from app.options.tensions import TENSION_TIERS, TensionTierKey, tier_for
from app.schemas.dweller import DwellerUpdate
from app.services.game_tick.tick_results import NeglectStats
from app.services.overseer_service import seat
from app.services.relationship_service import relationship_service
from app.services.training_service import training_service
from app.services.vault_service import vault_service
from app.utils.exceptions import ResourceConflictException, ResourceNotFoundException, ValidationException
from app.utils.time import as_utc, utcnow

logger = logging.getLogger(__name__)

#: Severity order from the band catalog: friction < rivalry < feud.
_TIER_WEIGHT = {tier.key: index for index, tier in enumerate(TENSION_TIERS)}


@dataclass(frozen=True)
class PetitionCase:
    """The one pair the overseer is being asked about."""

    relationship_id: UUID
    requester_id: UUID
    subject_id: UUID
    tier: TensionTierKey
    quote: str
    options: tuple[PetitionOption, ...]
    neglected_ticks: int


@dataclass(frozen=True)
class PetitionRuling:
    """What the chosen option changed."""

    option_key: PetitionOptionKey
    caps_spent: int
    affinity: int
    relationship_type: RelationshipTypeEnum


def _rank_key(pair: Relationship, tier_key: TensionTierKey) -> tuple[int, int, str]:
    """Worst tier first, then the unhappiest pair, then id — a total order."""
    return (-_TIER_WEIGHT[tier_key], pair.affinity, str(pair.id))


def _split_pair(first: Dweller, second: Dweller) -> tuple[Dweller, Dweller]:
    """Return (requester, subject): the less happy dweller raises the petition."""
    ordered = sorted((first, second), key=lambda dweller: (dweller.happiness, str(dweller.id)))
    return ordered[0], ordered[1]


def _case_for(
    pair: Relationship, dwellers: Mapping[UUID, Dweller], cutoff: datetime
) -> tuple[tuple[int, int, str], PetitionCase] | None:
    """Build the case when the pair is eligible, with its ranking key."""
    tier = tier_for(pair.affinity)
    if tier is None:
        return None
    if pair.last_ruled_at is not None and as_utc(pair.last_ruled_at) > cutoff:
        return None
    first = dwellers.get(pair.dweller_1_id)
    second = dwellers.get(pair.dweller_2_id)
    if first is None or second is None or first.is_dead or second.is_dead:
        return None
    if first.room_id is None or first.room_id != second.room_id:
        return None

    requester, subject = _split_pair(first, second)
    case = PetitionCase(
        relationship_id=pair.id,
        requester_id=requester.id,
        subject_id=subject.id,
        tier=tier.key,
        quote=QUOTES[tier.key].format(name=requester.first_name, other=subject.first_name),
        options=PETITION_OPTIONS,
        neglected_ticks=pair.neglected_ticks,
    )
    return _rank_key(pair, tier.key), case


class PetitionService:
    """Derive the open cases and apply a ruling to the pair behind one."""

    @staticmethod
    async def _ranked_cases(
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        pairs: Collection[Relationship] | None = None,
        dwellers: Mapping[UUID, Dweller] | None = None,
    ) -> list[tuple[Relationship, PetitionCase]]:
        """Every eligible pair in the vault with the row it was derived from, worst first.

        One query for the pairs and one for the dwellers; the row is returned so the neglect pass
        can count ticks on it without a second lookup. The game tick passes the pairs and the living
        roster it already holds; a dead or missing dweller is never eligible, so the result is the same.
        """
        if pairs is None:
            pairs = await relationship_crud.get_by_vault(db_session, vault_id)
        if not pairs:
            return []
        by_id = dwellers
        if by_id is None:
            loaded = await dweller_crud.get_by_ids_in_vault(
                db_session,
                list({dweller_id for pair in pairs for dweller_id in (pair.dweller_1_id, pair.dweller_2_id)}),
                vault_id,
            )
            by_id = {dweller.id: dweller for dweller in loaded}
        cutoff = utcnow() - timedelta(hours=CASE_COOLDOWN_HOURS)
        ranked = [(pair, case) for pair in pairs if (case := _case_for(pair, by_id, cutoff)) is not None]
        ranked.sort(key=lambda item: item[1][0])
        return [(pair, case) for pair, (_key, case) in ranked]

    @staticmethod
    async def _open_cases(
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        limit: int | None = None,
        pairs: Collection[Relationship] | None = None,
        dwellers: Mapping[UUID, Dweller] | None = None,
    ) -> list[PetitionCase]:
        """Every eligible pair in the vault, worst first, truncated to ``limit`` when given."""
        ranked = await PetitionService._ranked_cases(db_session, vault_id, pairs=pairs, dwellers=dwellers)
        cases = [case for _pair, case in ranked]
        return cases if limit is None else cases[:limit]

    @staticmethod
    async def get_open_cases(
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        limit: int,
        pairs: Collection[Relationship] | None = None,
        dwellers: Mapping[UUID, Dweller] | None = None,
    ) -> list[PetitionCase]:
        """The worst ``limit`` eligible pairs, worst first; ``limit`` is the board's capacity."""
        if limit <= 0:
            return []
        return await PetitionService._open_cases(db_session, vault_id, limit=limit, pairs=pairs, dwellers=dwellers)

    @staticmethod
    async def tick_neglect(
        db_session: AsyncSession,
        vault: Vault,
        *,
        dwellers: Mapping[UUID, Dweller] | None = None,
        commit: bool = True,
    ) -> NeglectStats:
        """Charge one tick of neglect to every pair on the board and clear the pairs that left it.

        The board is the ranking, so a case is "ignored" for exactly as long as it would be rendered.
        Affinity starts falling at ``grace + 1``; a pair that is ruled, climbs back above zero or is
        displaced by a worse one is reset to 0 — a returning pair serves its grace again.

        The vault row lock is taken before the board is read: a ruling that committed an affinity gain
        while this pass waited must not be overwritten by a decay computed from the pre-lock row.
        """
        config = game_config.relationship
        locked = await vault_crud.get_for_update(db_session, vault.id)
        if locked is None:
            raise ResourceNotFoundException(Vault, vault.id)
        _overseer, capacity = await seat(db_session, locked)
        # Pairs are re-read under the lock (a ruling may have moved affinity); the tick's roster is reused.
        pairs = await relationship_crud.get_by_vault(db_session, vault.id)
        board = (await PetitionService._ranked_cases(db_session, vault.id, pairs=pairs, dwellers=dwellers))[:capacity]

        soured = 0
        for pair, _case in board:
            pair.neglected_ticks += 1
            db_session.add(pair)
            if pair.neglected_ticks > config.petition_grace_ticks and config.neglected_case_affinity_decay > 0:
                await relationship_service.decrease_affinity(
                    db_session,
                    pair.dweller_1_id,
                    pair.dweller_2_id,
                    config.neglected_case_affinity_decay,
                    relationship=pair,
                    commit=False,
                )
                soured += 1

        on_board = {pair.id for pair, _case in board}
        left_board = [pair for pair in pairs if pair.neglected_ticks > 0 and pair.id not in on_board]
        for pair in left_board:
            pair.neglected_ticks = 0
        cleared = len(left_board)
        if commit and (board or cleared):
            await db_session.commit()
        return NeglectStats(ignored=len(board), soured=soured, cleared=cleared)

    @staticmethod
    async def rule(
        db_session: AsyncSession, vault_id: UUID, relationship_id: UUID, option_key: str, *, commit: bool = True
    ) -> PetitionRuling:
        """Apply one option to an open case; a pair outside the board is refused with a conflict."""
        option = OPTIONS_BY_KEY.get(option_key)
        if option is None:
            msg = f"Unknown petition option: {option_key}"
            raise ValidationException(detail=msg)

        # Held until the commit: two rulings for one case would otherwise both pass the open-case check.
        # get_for_update also refreshes past the identity-map copy the access dependency loaded, so a
        # ruling that waited on the lock debits the committed balance instead of a stale one.
        vault = await vault_crud.get_for_update(db_session, vault_id)
        if vault is None:
            raise ResourceNotFoundException(Vault, vault_id)
        _overseer, capacity = await seat(db_session, vault)

        pair = await relationship_crud.get(db_session, relationship_id)
        if pair is None:
            raise ResourceNotFoundException(Relationship, relationship_id)
        dwellers = await dweller_crud.get_by_ids_in_vault(db_session, [pair.dweller_1_id, pair.dweller_2_id], vault_id)
        if len(dwellers) != 2:
            raise ResourceNotFoundException(Relationship, relationship_id)

        case = next(
            (
                case
                for case in await PetitionService.get_open_cases(db_session, vault_id, limit=capacity)
                if case.relationship_id == pair.id
            ),
            None,
        )
        if case is None:
            msg = "That petition is no longer open"
            raise ResourceConflictException(detail=msg)

        caps_spent = 0
        if option.key == "separate":
            await PetitionService._unassign_quietly(db_session, vault_id, case.subject_id)
        else:
            await vault_service.withdraw_caps(
                db_session=db_session, vault_obj=vault, amount=RECONCILE_CAPS, commit=False
            )
            pair = await relationship_service.increase_affinity(
                db_session,
                pair.dweller_1_id,
                pair.dweller_2_id,
                RECONCILE_AFFINITY,
                relationship=pair,
                commit=False,
            )
            caps_spent = RECONCILE_CAPS

        pair.last_ruled_at = utcnow()
        pair.last_ruling = option.key
        db_session.add(pair)
        await (db_session.commit() if commit else db_session.flush())

        logger.info("Petition ruled %s for relationship %s in vault %s", option.key, pair.id, vault_id)
        return PetitionRuling(
            option_key=option.key,
            caps_spent=caps_spent,
            affinity=pair.affinity,
            relationship_type=pair.relationship_type,
        )

    @staticmethod
    async def _unassign_quietly(db_session: AsyncSession, vault_id: UUID, dweller_id: UUID) -> None:
        """Unassign one dweller using the same sequence as ``unassign_all_dwellers``.

        Hand-rolling ``room_id = None`` would leave an ACTIVE training session and a stale arena
        fighter slot behind.
        """
        from app.services.combat.arena_service import arena_service

        dweller = await dweller_crud.get(db_session, dweller_id)
        training = next(
            (
                session
                for session in await training_crud.training.get_active_by_vault(db_session, vault_id)
                if session.dweller_id == dweller_id
            ),
            None,
        )
        if training is not None:
            await training_service.cancel_training(
                db_session, training.id, dweller=dweller, commit=False, require_active=False
            )
        await arena_service.clear_fighter_slots_for_dweller(db_session, dweller_id, commit=False)
        await dweller_crud.update(
            db_session,
            dweller_id,
            DwellerUpdate(room_id=None, status=DwellerStatusEnum.IDLE),
            commit=False,
        )


petition_service = PetitionService()
