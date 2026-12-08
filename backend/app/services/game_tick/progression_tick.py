"""Game tick phase for time-served state-of-being progression (contract event 9).

Only super mutants advance on a clock: the ghoul ladder is driven by radiation,
synths have no ladder, and humans have no states. ``progression`` holds whole
days served, derived from ``created_at`` because the simulation has no in-game
day counter. It is cumulative and never reset, so the value is monotonic and a
replayed tick writes nothing.
"""

import logging
import random
from collections.abc import Sequence
from datetime import datetime
from types import ModuleType
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RaceEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.models.dweller import Dweller
from app.options.races import (
    bump_progression,
    health_multiplier_for,
    progression_of,
    race_of,
    state_of_being_of,
)
from app.options.state_progression import STATE_PROGRESSION, next_state
from app.schemas.dweller import DwellerUpdate
from app.utils.dwellers import round_health
from app.utils.time import as_naive_utc, utcnow

logger = logging.getLogger(__name__)

SECONDS_PER_DAY = 86_400
DAYS_PER_YEAR = 365


def days_served(created_at: datetime | None, now: datetime) -> int:
    """Whole days between ``created_at`` and ``now``; missing or future dates read as zero."""
    if created_at is None:
        return 0
    elapsed = (as_naive_utc(now) - as_naive_utc(created_at)).total_seconds()
    return max(0, int(elapsed // SECONDS_PER_DAY))


def promotion_probability(days: int, seconds_passed: int) -> float:
    """Chance of one promotion across ``seconds_passed``, scaled from the daily hazard.

    Converting the daily probability to the interval keeps frequent ticks from
    inflating the rate: ``1 - (1 - p_day) ** days_elapsed``.
    """
    if seconds_passed <= 0:
        return 0.0
    growth = STATE_PROGRESSION.slope * min(max(days, 0) / DAYS_PER_YEAR, 1.0)
    p_day = min(STATE_PROGRESSION.base_probability + growth, 1.0)
    return 1.0 - (1.0 - p_day) ** (seconds_passed / SECONDS_PER_DAY)


def _with_promoted_body_health(
    dweller: Dweller, attributes: dict | None, update: DwellerUpdate
) -> DwellerUpdate:
    """Carry the bigger body's health into the promotion write.

    A behemoth holds 2.5x the human curve where a super mutant holds 1.5x, so promoting
    ``average`` to ``behemoth`` has to lift the maximum too — otherwise the body changes while
    the health bar does not, and every later level-up adds behemoth gains to a mutant-sized
    pool. Both numbers scale by the ratio between the two bodies, so a wound keeps its
    proportion and a template-supplied maximum keeps its shape. ``mild`` -> ``average`` is the
    same 1.5x body on both sides, so it is a no-op by construction rather than by a special case.
    """
    old_body, new_body = health_multiplier_for(dweller), health_multiplier_for(attributes)
    if new_body == old_body:
        return update
    ratio = new_body / old_body
    max_health = round_health(dweller.max_health * ratio)
    return update.model_copy(
        update={"max_health": max_health, "health": min(max_health, round_health(dweller.health * ratio))}
    )


async def process_state_progression(
    db_session: AsyncSession,
    vault_id: UUID,
    *,
    seconds_passed: int | None,
    dwellers: Sequence[Dweller] | None = None,
    rng: ModuleType = random,
) -> None:
    """Advance super-mutant exposure and roll the ladder once per dweller per tick.

    Args:
        db_session: Session owned by the caller's tick phase; this phase never commits.
        vault_id: Vault whose rows are processed.
        seconds_passed: Elapsed window, used only to scale the daily hazard.
        dwellers: Rows the caller already loaded for this tick. Passing them avoids a
            second full-vault SELECT; without it the phase loads the vault itself.
        rng: Injectable ``random``-like module so tests stay deterministic.
    """
    if not game_config.features.state_progression or not seconds_passed or seconds_passed <= 0:
        return

    rows = dwellers if dwellers is not None else await crud_dweller.get_all_in_vault(db_session, vault_id)
    now = utcnow()
    for dweller in rows:
        # The tick's row loader applies no status filters, so a dead or soft-deleted
        # super mutant would otherwise keep ageing and could still promote.
        if dweller.is_dead or dweller.is_deleted:
            continue
        if race_of(dweller) != RaceEnum.SUPER_MUTANT:
            continue
        # No next rung (behemoth, or a state the ladder does not know) means nothing to promote;
        # writing its dict would also fail DwellerUpdate's enum validation.
        next_being = next_state(RaceEnum.SUPER_MUTANT, state_of_being_of(dweller))
        if next_being is None:
            continue

        days = days_served(dweller.created_at, now)
        delta = days - progression_of(dweller)
        attrs = bump_progression(dweller.visual_attributes, delta) if delta > 0 else dweller.visual_attributes

        promoted = rng.random() < promotion_probability(days, seconds_passed)
        if promoted:
            attrs = {**(attrs or {}), "state_of_being": next_being}

        if delta > 0 or promoted:
            update = DwellerUpdate(visual_attributes=attrs)
            if promoted:
                update = _with_promoted_body_health(dweller, attrs, update)
            await crud_dweller.update(db_session, dweller.id, update, commit=False)
            logger.info(f"Dweller {dweller.id} progression: {days} days, promoted={promoted}")
