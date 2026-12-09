"""Age clock tick phase: days-served exposure, the time-scaled roll and its gates."""

from datetime import UTC, datetime, timedelta
from types import ModuleType, SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, patch

import pytest

from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.options.races import progression_of, state_of_being_of
from app.schemas.dweller import DwellerCreate
from app.services.game_tick import progression_tick
from app.services.game_tick.progression_tick import (
    days_served,
    process_state_progression,
    promotion_probability,
)

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)
BASE_SECONDS = 86_400


class _StubRandom:
    """Deterministic ``random`` stand-in; counts rolls so terminal dwellers are provably skipped."""

    def __init__(self, value: float) -> None:
        self.value = value
        self.calls = 0

    def random(self) -> float:
        self.calls += 1
        return self.value


def _rng(value: float) -> ModuleType:
    return cast(ModuleType, SimpleNamespace(random=lambda: value))


@pytest.fixture(autouse=True)
def _frozen_clock(monkeypatch) -> None:
    monkeypatch.setattr(progression_tick, "utcnow", lambda: NOW)


@pytest.fixture(name="progression_on")
def progression_on_fixture(monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", True)


async def _dweller(
    async_session,
    vault,
    *,
    race: str,
    state: str | None = None,
    days: int = 0,
    stored: int | None = None,
    max_health: int = 100,
    health: int | None = None,
):
    visual_attributes: dict = {"race": race}
    if state is not None:
        visual_attributes["state_of_being"] = state
    if stored is not None:
        visual_attributes["progression"] = stored
    dweller = await crud_dweller.create(
        db_session=async_session,
        obj_in=DwellerCreate(
            vault_id=vault.id,
            first_name="Clock",
            last_name="Subject",
            gender=GenderEnum.MALE,
            age_group=AgeGroupEnum.ADULT,
            rarity=RarityEnum.COMMON,
            level=1,
            experience=0,
            max_health=max_health,
            health=max_health if health is None else health,
            happiness=50,
            visual_attributes=visual_attributes,
        ),
    )
    dweller.created_at = NOW - timedelta(days=days)
    async_session.add(dweller)
    await async_session.commit()
    await async_session.refresh(dweller)
    return dweller


async def test_flag_off_returns_before_any_read_or_write(async_session, vault, monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", False)
    await _dweller(async_session, vault, race="super_mutant", state="mild", days=400)

    with (
        patch.object(progression_tick.crud_dweller, "get_all_in_vault", new_callable=AsyncMock) as read,
        patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update,
    ):
        await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=_rng(0.0))

    read.assert_not_called()
    update.assert_not_called()


@pytest.mark.parametrize("seconds_passed", [None, 0, -60])
async def test_non_positive_elapsed_returns_before_any_read_or_write(
    async_session, vault, progression_on, seconds_passed
) -> None:
    await _dweller(async_session, vault, race="super_mutant", state="mild", days=400)

    with (
        patch.object(progression_tick.crud_dweller, "get_all_in_vault", new_callable=AsyncMock) as read,
        patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update,
    ):
        await process_state_progression(async_session, vault.id, seconds_passed=seconds_passed, rng=_rng(0.0))

    read.assert_not_called()
    update.assert_not_called()


@pytest.mark.parametrize(("race", "state"), [("ghoul", "sane"), ("human", None), ("synth", "gen_1")])
async def test_only_super_mutants_are_exposed_or_promoted(async_session, vault, progression_on, race, state) -> None:
    rng = _StubRandom(0.0)
    await _dweller(async_session, vault, race=race, state=state, days=400)

    with patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update:
        await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=cast(ModuleType, rng))

    assert rng.calls == 0
    update.assert_not_called()


async def test_at_days_served_is_idempotent_across_ticks(async_session, vault, progression_on) -> None:
    dweller = await _dweller(async_session, vault, race="super_mutant", state="mild", days=5, stored=5)

    with patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update:
        for _ in range(2):
            await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=_rng(1.0))

    update.assert_not_called()
    assert progression_of(dweller) == 5


async def test_progression_rises_by_the_day_delta_and_never_decreases(
    async_session, vault, progression_on, monkeypatch
) -> None:
    dweller = await _dweller(async_session, vault, race="super_mutant", state="mild", days=7, stored=2)

    await process_state_progression(async_session, vault.id, seconds_passed=3600, rng=_rng(1.0))
    await async_session.commit()
    assert progression_of(dweller) == 7

    # A replayed or rewound clock derives fewer days; the stored counter must not move.
    monkeypatch.setattr(progression_tick, "utcnow", lambda: NOW - timedelta(days=3))
    await process_state_progression(async_session, vault.id, seconds_passed=3600, rng=_rng(1.0))
    await async_session.commit()
    assert progression_of(dweller) == 7


async def test_promotion_moves_one_rung_and_persists_in_one_update(async_session, vault, progression_on) -> None:
    first = await _dweller(async_session, vault, race="super_mutant", state="mild", days=365)

    with patch.object(progression_tick.crud_dweller, "update", wraps=progression_tick.crud_dweller.update) as update:
        await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=_rng(0.0))

    await async_session.commit()
    # One write per dweller even though the same dict carries exposure and the promotion.
    assert update.await_count == 1
    assert progression_of(first) == 365
    assert state_of_being_of(first) == "average"


async def test_promotion_to_behemoth_lifts_health_with_the_body(async_session, vault, progression_on) -> None:
    """An average mutant carries a 1.5x body; a behemoth carries 2.5x, and the bar must follow."""
    dweller = await _dweller(
        async_session, vault, race="super_mutant", state="average", days=365, max_health=150, health=150
    )

    await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=_rng(0.0))
    await async_session.commit()
    await async_session.refresh(dweller)

    assert state_of_being_of(dweller) == "behemoth"
    assert (dweller.max_health, dweller.health) == (250, 250)


async def test_a_wounded_promotion_keeps_its_proportion(async_session, vault, progression_on) -> None:
    dweller = await _dweller(
        async_session, vault, race="super_mutant", state="average", days=365, max_health=150, health=60
    )

    await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=_rng(0.0))
    await async_session.commit()
    await async_session.refresh(dweller)

    # 60/150 becomes 100/250: the ratio is preserved and the promotion is not a free heal.
    assert (dweller.max_health, dweller.health) == (250, 100)


async def test_mild_to_average_keeps_health_unchanged(async_session, vault, progression_on) -> None:
    """Both rungs carry the same 1.5x body, so the rung change alone must not move health."""
    dweller = await _dweller(
        async_session, vault, race="super_mutant", state="mild", days=365, max_health=150, health=120
    )

    await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=_rng(0.0))
    await async_session.commit()
    await async_session.refresh(dweller)

    assert state_of_being_of(dweller) == "average"
    assert (dweller.max_health, dweller.health) == (150, 120)


@pytest.mark.parametrize("flag_name", ["is_dead", "is_deleted"])
async def test_dead_or_soft_deleted_super_mutants_never_age(async_session, vault, progression_on, flag_name) -> None:
    # The tick's row loader applies no status filters, so the phase has to skip these itself.
    rng = _StubRandom(0.0)
    dweller = await _dweller(async_session, vault, race="super_mutant", state="mild", days=400)
    setattr(dweller, flag_name, True)
    async_session.add(dweller)
    await async_session.commit()

    with patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update:
        await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=cast(ModuleType, rng))

    assert rng.calls == 0
    update.assert_not_called()


async def test_preloaded_rows_are_not_queried_twice(async_session, vault, progression_on) -> None:
    dweller = await _dweller(async_session, vault, race="super_mutant", state="mild", days=9)

    with patch.object(progression_tick.crud_dweller, "get_all_in_vault", new_callable=AsyncMock) as read:
        await process_state_progression(
            async_session, vault.id, seconds_passed=BASE_SECONDS, dwellers=[dweller], rng=_rng(1.0)
        )
    await async_session.commit()

    read.assert_not_called()
    assert progression_of(dweller) == 9


async def test_behemoth_is_never_rolled_or_written(async_session, vault, progression_on) -> None:
    # 0.0 would succeed if rolled: the terminal rung must not be rolled at all.
    rng = _StubRandom(0.0)
    dweller = await _dweller(async_session, vault, race="super_mutant", state="behemoth", days=400)

    with patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update:
        await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=cast(ModuleType, rng))

    assert rng.calls == 0
    update.assert_not_called()
    assert progression_of(dweller) == 0


async def test_unknown_state_is_never_rolled_or_rewritten(async_session, vault, progression_on) -> None:
    # next_state None is terminal for the roll; the row also cannot round-trip DwellerUpdate's enum,
    # so the tick must leave it alone rather than crash on it.
    rng = _StubRandom(0.0)
    dweller = await _dweller(async_session, vault, race="super_mutant", state="unknown", days=30)

    with patch.object(progression_tick.crud_dweller, "update", new_callable=AsyncMock) as update:
        await process_state_progression(async_session, vault.id, seconds_passed=BASE_SECONDS, rng=cast(ModuleType, rng))

    assert rng.calls == 0
    update.assert_not_called()
    assert progression_of(dweller) == 0
    assert state_of_being_of(dweller) == "unknown"


def test_days_served_floors_partial_days_and_clamps_a_future_clock() -> None:
    assert days_served(None, NOW) == 0
    assert days_served(NOW - timedelta(hours=23, minutes=59), NOW) == 0
    assert days_served(NOW - timedelta(days=3, hours=1), NOW) == 3
    assert days_served(NOW + timedelta(days=1), NOW) == 0


def test_promotion_probability_scales_with_the_interval() -> None:
    assert promotion_probability(0, 0) == 0.0
    assert promotion_probability(0, BASE_SECONDS) == pytest.approx(0.05)
    one_hour = promotion_probability(365, 3600)
    assert 0 < one_hour < promotion_probability(365, BASE_SECONDS)

    # A year in, the daily hazard is base + slope, still below certainty.
    assert promotion_probability(365, BASE_SECONDS) == pytest.approx(0.06)
