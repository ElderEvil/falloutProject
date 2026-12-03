"""Dose-based state-of-being exposure for the radiation events (contract 1-3).

Ghouls are radiation-immune, so ``dweller.radiation`` is always 0 and a stock
floor can never gate their promotion roll. Exposure therefore counts the ambient
dose the ghoul was exposed to, taken **before** immunity zeroes the absorbed
amount: callers pass that pre-reduction figure and this module decides whether
it moved the ladder.

Pure over a dweller instance: no database, no commit. Callers own persistence,
and the change is applied by assigning a NEW ``visual_attributes`` dict, because
an in-place mutation is invisible to the ORM.
"""

import random
from dataclasses import dataclass
from types import ModuleType

from app.core.enums import RaceEnum
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.options.races import bump_progression, race_of, state_of_being_of
from app.options.state_progression import STATE_PROGRESSION, next_state


@dataclass(frozen=True)
class ExposureResult:
    """What one dose did: whether it accrued exposure and whether it promoted."""

    exposed: bool = False
    promoted: bool = False


def _dose_delta(dose: int) -> int:
    """Exposure added for ``dose``: the ghoul magnitude scaled against the reference, at least 1."""
    return max(1, round(STATE_PROGRESSION.ghoul_dose_magnitude * dose / STATE_PROGRESSION.dose_reference))


def _promotion_probability(dose: int) -> float:
    """Roll probability for ``dose``; zero below the race's minimum per-event dose."""
    if dose < STATE_PROGRESSION.dose_floor.get(RaceEnum.GHOUL, 0):
        return 0.0
    severity = min(dose / STATE_PROGRESSION.dose_reference, 1.0)
    return min(STATE_PROGRESSION.base_probability + STATE_PROGRESSION.slope * severity, 1.0)


def expose_to_dose(dweller: Dweller, dose: int, *, rng: ModuleType = random) -> ExposureResult:
    """Accrue ghoul exposure for ``dose`` and roll for one promotion.

    Only ghouls are eligible: humans and synths have no radiation ladder, and
    event 11 keeps super mutants out of every radiation event. Below the race's
    ``dose_floor`` exposure still accrues, but the roll is pinned to zero (no RNG
    call at all). One roll happens per qualifying call, and a success promotes
    exactly one rung and resets ``progression`` in the same dict.

    Args:
        dweller: The dweller exposed; only its ``visual_attributes`` is touched.
        dose: Ambient dose the event delivered, before immunity reductions.
        rng: Injectable ``random``-like module so tests stay deterministic.

    Returns:
        Whether exposure accrued and whether the dweller was promoted. A feral
        ghoul (terminal rung) is untouched: no roll, no write.
    """
    if not game_config.features.state_progression or dose <= 0 or dweller.is_dead:
        return ExposureResult()
    if race_of(dweller) != RaceEnum.GHOUL:
        return ExposureResult()

    next_being = next_state(RaceEnum.GHOUL, state_of_being_of(dweller))
    # No next rung (feral, or a state the ladder does not know) means nothing to promote.
    if next_being is None:
        return ExposureResult()

    attrs = bump_progression(dweller.visual_attributes, _dose_delta(dose))
    promoted = False
    probability = _promotion_probability(dose)
    if probability > 0 and rng.random() < probability:
        attrs["state_of_being"] = next_being
        # Exposure since the last promotion: a stored value, safe to write back to zero.
        attrs["progression"] = 0
        promoted = True

    dweller.visual_attributes = attrs
    return ExposureResult(exposed=True, promoted=promoted)
