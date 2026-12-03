"""Game tick phase for periodic state-of-being exposure (contract events 5-6).

Despair and isolation are the only events whose driver is a condition rather than
an incident: a ghoul keeps accruing for every whole day it stays in despair or
without a tie above the affinity floor. Each event owns its own JSONB marker, so
accruing one never starves the other; whole periods are consumed and the
remainder stays in the marker, which makes a replayed tick write nothing.

Only ghouls are eligible: theirs is the only psychological ladder, and events 1-3
already established that the radiation channel never moves a super mutant.
"""

import logging
import random
from collections.abc import Sequence
from datetime import datetime, timedelta
from itertools import starmap
from types import ModuleType
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RaceEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.crud.relationship import relationship_crud
from app.models.dweller import Dweller
from app.options.races import (
    MarkEvent,
    bump_progression,
    mark_of,
    race_of,
    state_of_being_of,
    with_mark,
)
from app.options.state_progression import STATE_PROGRESSION, next_state
from app.schemas.dweller import DwellerUpdate
from app.services.game_tick.tick_results import GhoulStateStats
from app.utils.time import as_utc

logger = logging.getLogger(__name__)

SECONDS_PER_DAY = 86_400
DESPAIR: MarkEvent = "despair"
ISOLATION: MarkEvent = "isolation"


def period_of(event: MarkEvent) -> timedelta:
    """Period one accrual step covers: a day in despair, the isolation cadence otherwise."""
    days = 1 if event == DESPAIR else STATE_PROGRESSION.isolation_cadence_days
    return timedelta(days=days)


def daily_probability(event: MarkEvent) -> float:
    """Per-period hazard for ``event``, on the same severity scale as a radiation dose."""
    severity = min(STATE_PROGRESSION.event_magnitudes[event] / STATE_PROGRESSION.dose_reference, 1.0)
    return min(STATE_PROGRESSION.base_probability + STATE_PROGRESSION.slope * severity, 1.0)


def tick_probability(accruals: Sequence[tuple[MarkEvent, int]]) -> float:
    """Chance of one promotion from the events that accrued, as independent hazards.

    For a single event this is exactly ``1 - (1 - p_day) ** periods``; combining as
    ``1 - prod(1 - p_event)`` keeps that formula per event while still spending only
    one roll on a dweller whose despair and isolation advanced in the same tick.
    """
    miss = 1.0
    for event, periods in accruals:
        if periods > 0:
            miss *= (1.0 - daily_probability(event)) ** periods
    return 1.0 - miss


def accrued_exposure(event: MarkEvent, periods: int) -> int:
    """Exposure for ``periods`` whole periods: the event magnitude, at least one per period."""
    if periods <= 0:
        return 0
    return max(1, round(STATE_PROGRESSION.event_magnitudes[event] * periods))


def despair_start(dweller: Dweller, now: datetime) -> tuple[datetime, bool] | None:
    """Despair counting window for ``now``: ``(start, starts_a_new_episode)``, or ``None``.

    ``despair_since`` sets the floor and names the episode's start, so a marker from
    an earlier episode can never carry its remainder into this one. The tick that
    opens a new episode only marks it; the periods count from the episode start, so
    the exposure that follows is the same as if it had accrued here.
    """
    since = getattr(dweller, "despair_since", None)
    if since is None:
        return None
    since = as_utc(since)
    if now - since < timedelta(days=STATE_PROGRESSION.despair_floor_days):
        return None
    mark = mark_of(dweller, DESPAIR)
    if mark is None or mark < since:
        return since, True
    return max(mark, since), False


def isolation_start(dweller: Dweller, now: datetime, *, has_tie: bool) -> tuple[datetime, bool] | None:
    """Isolation counting window: the marker or ``now``, never a fresh-episode marker write.

    ``None`` when the dweller has a tie at or above the affinity floor: the condition
    is false, so any stored marker is dropped and a later episode starts clean.
    """
    if has_tie:
        return None
    return mark_of(dweller, ISOLATION) or now, False


def _advance(dweller: Dweller, *, now: datetime, has_tie: bool, rng: ModuleType) -> tuple[dict | None, bool, bool]:
    """Advance one ghoul's exposure; ``(new attrs or None when unchanged, exposed, promoted)``."""
    next_being = next_state(RaceEnum.GHOUL, state_of_being_of(dweller))
    if next_being is None:
        return None, False, False

    original = dweller.visual_attributes or {}
    attrs = dict(original)
    accruals: list[tuple[MarkEvent, int]] = []

    windows: dict[MarkEvent, tuple[datetime, bool] | None] = {
        DESPAIR: despair_start(dweller, now),
        ISOLATION: isolation_start(dweller, now, has_tie=has_tie),
    }
    for event, window in windows.items():
        if window is None:
            attrs = with_mark(attrs, event, None)
            continue
        start, fresh = window
        if fresh:
            attrs = with_mark(attrs, event, start)
            continue
        period = period_of(event)
        periods = max(0, int((now - start) / period))
        # Advance by exactly the consumed periods: the remainder stays, so a replay is a no-op.
        attrs = with_mark(attrs, event, start + periods * period)
        if periods > 0:
            accruals.append((event, periods))

    delta = sum(starmap(accrued_exposure, accruals))
    attrs = bump_progression(attrs, delta)

    promoted = False
    probability = tick_probability(accruals)
    if probability > 0 and rng.random() < probability:
        attrs["state_of_being"] = next_being
        # Exposure since the last promotion; the markers stay, so accrual continues.
        attrs["progression"] = 0
        promoted = True

    if attrs == original:
        return None, False, False
    return attrs, delta > 0, promoted


async def _connected_dweller_ids(db_session: AsyncSession, vault_id: UUID) -> set[UUID]:
    """Ids with at least one tie at or above the affinity floor, from one vault-wide query."""
    ties = await relationship_crud.get_by_vault(db_session, vault_id)
    floor = STATE_PROGRESSION.isolation_affinity_floor
    return {rel.dweller_1_id for rel in ties if rel.affinity >= floor} | {
        rel.dweller_2_id for rel in ties if rel.affinity >= floor
    }


async def process_ghoul_state(
    db_session: AsyncSession,
    vault_id: UUID,
    *,
    now: datetime,
    dwellers: Sequence[Dweller] | None = None,
    rng: ModuleType = random,
) -> GhoulStateStats:
    """Accrue despair and isolation exposure for a vault's ghouls and roll them once.

    Args:
        db_session: Session owned by the caller's tick phase; this phase never commits.
        vault_id: Vault whose rows are processed.
        now: The tick's clock, so both events share one instant.
        dwellers: Rows the caller already loaded for this tick. Passing them avoids a
            second full-vault SELECT; without it the phase loads the vault itself.
        rng: Injectable ``random``-like module so tests stay deterministic.

    Returns:
        Counts of dwellers exposed, dwellers promoted, and ghouls skipped (dead,
        soft-deleted, or at the top of the ladder).
    """
    stats: GhoulStateStats = {"exposed": 0, "promoted": 0, "skipped": 0}
    if not game_config.features.state_progression:
        return stats

    rows = dwellers if dwellers is not None else await crud_dweller.get_all_in_vault(db_session, vault_id)
    candidates: list[Dweller] = []
    for dweller in rows:
        if race_of(dweller) != RaceEnum.GHOUL:
            continue
        # The row loader applies no status filters, and a feral ghoul has no rung left to
        # promote to, so both are skipped rather than accruing with nowhere to go.
        if dweller.is_dead or dweller.is_deleted or next_state(RaceEnum.GHOUL, state_of_being_of(dweller)) is None:
            stats["skipped"] += 1
            continue
        candidates.append(dweller)

    if not candidates:
        return stats

    # Isolation is a per-dweller fact but a vault-wide join: one query, never one per dweller.
    connected = await _connected_dweller_ids(db_session, vault_id)
    now_utc = as_utc(now)
    for dweller in candidates:
        attrs, exposed, promoted = _advance(dweller, now=now_utc, has_tie=dweller.id in connected, rng=rng)
        if attrs is None:
            continue
        stats["exposed"] += int(exposed)
        stats["promoted"] += int(promoted)
        if promoted:
            logger.info(f"Dweller {dweller.id} state-of-being promoted to {attrs['state_of_being']}")
        await crud_dweller.update(db_session, dweller.id, DwellerUpdate(visual_attributes=attrs), commit=False)

    return stats
