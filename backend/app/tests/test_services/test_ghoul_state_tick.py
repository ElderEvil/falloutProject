"""Despair and isolation exposure: two markers, whole-period accrual, one roll per tick."""

from datetime import UTC, datetime, timedelta
from types import ModuleType, SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, patch

import pytest

from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.crud.relationship import relationship_crud
from app.options.races import mark_of, progression_of, state_of_being_of, with_mark
from app.schemas.dweller import DwellerCreate
from app.services.dweller_ai_service import dweller_ai
from app.services.game_tick.ghoul_state_tick import process_ghoul_state

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)
DESPAIR_MAGNITUDE = 3.0


class _StubRandom:
    """Deterministic ``random`` stand-in; counts rolls so silent ticks are provable."""

    def __init__(self, value: float) -> None:
        self.value = value
        self.calls = 0

    def random(self) -> float:
        self.calls += 1
        return self.value


def _rng(value: float) -> ModuleType:
    return cast(ModuleType, SimpleNamespace(random=lambda: value))


@pytest.fixture(name="progression_on")
def progression_on_fixture(monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", True)


async def _dweller(async_session, vault, *, race: str, state: str | None = None, attrs: dict | None = None):
    visual_attributes: dict = {"race": race}
    if state is not None:
        visual_attributes["state_of_being"] = state
    visual_attributes.update(attrs or {})
    return await crud_dweller.create(
        db_session=async_session,
        obj_in=DwellerCreate(
            vault_id=vault.id,
            first_name="State",
            last_name="Subject",
            gender=GenderEnum.MALE,
            age_group=AgeGroupEnum.ADULT,
            rarity=RarityEnum.COMMON,
            level=1,
            experience=0,
            max_health=100,
            health=100,
            happiness=50,
            visual_attributes=visual_attributes,
        ),
    )


async def _ghoul(
    async_session, vault, *, state: str = "sane", attrs: dict | None = None, despair_days: int | None = None
):
    dweller = await _dweller(async_session, vault, race="ghoul", state=state, attrs=attrs)
    if despair_days is not None:
        dweller.despair_since = NOW - timedelta(days=despair_days)
        async_session.add(dweller)
    await async_session.commit()
    await async_session.refresh(dweller)
    return dweller


async def _tie(async_session, vault, dweller, *, affinity: int = 50):
    """A friend at the given affinity, so isolation is not what the test is measuring."""
    friend = await _dweller(async_session, vault, race="human")
    await relationship_crud.create_with_defaults(async_session, dweller.id, friend.id, affinity=affinity)
    return friend


def _mark(days_ago: int) -> str:
    return (NOW - timedelta(days=days_ago)).isoformat()


async def test_flag_off_skips_every_read_write_and_roll(async_session, vault, monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "state_progression", False)
    rng = _StubRandom(0.0)

    with (
        patch.object(crud_dweller, "get_all_in_vault", new_callable=AsyncMock) as read,
        patch.object(crud_dweller, "update", new_callable=AsyncMock) as update,
        patch.object(relationship_crud, "get_by_vault", new_callable=AsyncMock) as ties,
    ):
        stats = await process_ghoul_state(async_session, vault.id, now=NOW, rng=cast(ModuleType, rng))

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 0}
    read.assert_not_called()
    update.assert_not_called()
    ties.assert_not_called()
    assert rng.calls == 0


@pytest.mark.parametrize(("race", "state"), [("human", None), ("synth", "gen_1"), ("super_mutant", "mild")])
async def test_only_ghouls_are_exposed(async_session, vault, progression_on, race, state) -> None:
    await _dweller(async_session, vault, race=race, state=state)
    rng = _StubRandom(0.0)

    with patch.object(crud_dweller, "update", new_callable=AsyncMock) as update:
        stats = await process_ghoul_state(async_session, vault.id, now=NOW, rng=cast(ModuleType, rng))

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 0}
    update.assert_not_called()
    assert rng.calls == 0


@pytest.mark.parametrize("flag_name", ["is_dead", "is_deleted"])
async def test_dead_or_soft_deleted_ghouls_are_skipped(async_session, vault, progression_on, flag_name) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=5)
    setattr(dweller, flag_name, True)
    async_session.add(dweller)
    await async_session.commit()
    rng = _StubRandom(0.0)

    with patch.object(crud_dweller, "update", new_callable=AsyncMock) as update:
        stats = await process_ghoul_state(
            async_session, vault.id, now=NOW, dwellers=[dweller], rng=cast(ModuleType, rng)
        )

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 1}
    update.assert_not_called()
    assert rng.calls == 0


async def test_a_feral_ghoul_is_skipped(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(async_session, vault, state="feral", despair_days=9)
    rng = _StubRandom(0.0)

    with patch.object(crud_dweller, "update", new_callable=AsyncMock) as update:
        stats = await process_ghoul_state(
            async_session, vault.id, now=NOW, dwellers=[dweller], rng=cast(ModuleType, rng)
        )

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 1}
    update.assert_not_called()
    assert rng.calls == 0


async def test_despair_below_the_floor_accrues_nothing_and_writes_no_marker(
    async_session, vault, progression_on
) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=1)
    await _tie(async_session, vault, dweller)
    rng = _StubRandom(0.0)

    stats = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=cast(ModuleType, rng))

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 0}
    assert progression_of(dweller) == 0
    assert mark_of(dweller, "despair") is None
    assert rng.calls == 0


async def test_the_first_qualifying_tick_marks_the_episode_without_accruing(
    async_session, vault, progression_on
) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=5)
    await _tie(async_session, vault, dweller)
    rng = _StubRandom(0.0)

    stats = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=cast(ModuleType, rng))

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 0}
    assert progression_of(dweller) == 0
    assert mark_of(dweller, "despair") == NOW - timedelta(days=5)
    assert rng.calls == 0


async def test_two_ticks_in_the_same_day_accrue_once(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=3, attrs={"despair_marked_at": _mark(3)})
    await _tie(async_session, vault, dweller)

    first = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))
    await async_session.commit()
    assert first.get("exposed") == 1
    assert progression_of(dweller) == round(DESPAIR_MAGNITUDE * 3)

    with patch.object(crud_dweller, "update", new_callable=AsyncMock) as update:
        second = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))

    assert second == {"exposed": 0, "promoted": 0, "skipped": 0}
    update.assert_not_called()
    assert progression_of(dweller) == round(DESPAIR_MAGNITUDE * 3)


async def test_three_days_of_despair_accrue_three_periods(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=3, attrs={"despair_marked_at": _mark(3)})
    await _tie(async_session, vault, dweller)

    await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))

    assert progression_of(dweller) == round(DESPAIR_MAGNITUDE * 3)
    assert mark_of(dweller, "despair") == NOW


async def test_a_cleared_despair_since_drops_the_marker_and_the_next_episode_starts_clean(
    async_session, vault, progression_on
) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=4, attrs={"despair_marked_at": _mark(4)})
    await _tie(async_session, vault, dweller)
    await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))
    await async_session.commit()
    accrued = progression_of(dweller)
    assert accrued > 0

    # Recovering (exit_request_service) clears the column; the marker must not survive it.
    dweller.despair_since = None
    async_session.add(dweller)
    await async_session.commit()
    await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))
    assert mark_of(dweller, "despair") is None

    # A new episode marks its own start rather than inheriting the old remainder.
    dweller.despair_since = NOW - timedelta(days=3)
    async_session.add(dweller)
    await async_session.commit()
    await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))

    assert mark_of(dweller, "despair") == NOW - timedelta(days=3)
    assert progression_of(dweller) == accrued


async def test_a_tie_at_the_affinity_floor_prevents_isolation(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(async_session, vault)
    await _tie(async_session, vault, dweller, affinity=20)
    rng = _StubRandom(0.0)

    stats = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=cast(ModuleType, rng))

    assert stats == {"exposed": 0, "promoted": 0, "skipped": 0}
    assert progression_of(dweller) == 0
    assert mark_of(dweller, "isolation") is None
    assert rng.calls == 0


async def test_a_tie_below_the_affinity_floor_still_accrues_on_the_cadence(
    async_session, vault, progression_on
) -> None:
    dweller = await _ghoul(async_session, vault)
    await _tie(async_session, vault, dweller, affinity=19)

    first = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))
    assert first.get("exposed") == 0
    assert mark_of(dweller, "isolation") == NOW

    await process_ghoul_state(async_session, vault.id, now=NOW + timedelta(days=3), dwellers=[dweller], rng=_rng(0.99))
    assert progression_of(dweller) == 1

    await process_ghoul_state(async_session, vault.id, now=NOW + timedelta(days=6), dwellers=[dweller], rng=_rng(0.99))
    assert progression_of(dweller) == 2


async def test_despair_and_isolation_accrue_independently(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(
        async_session,
        vault,
        despair_days=6,
        attrs={"despair_marked_at": _mark(6), "isolation_marked_at": _mark(6)},
    )

    await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))

    # 6 days of despair at 3.0, plus two 3-day isolation steps at 1.0: one shared
    # watermark would have advanced for the first event and starved the second.
    assert progression_of(dweller) == round(DESPAIR_MAGNITUDE * 6) + 2


async def test_promotion_resets_progression_and_keeps_both_markers(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(
        async_session,
        vault,
        despair_days=2,
        attrs={"despair_marked_at": _mark(2), "isolation_marked_at": _mark(3)},
    )

    stats = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.0))

    assert stats.get("promoted") == 1
    assert state_of_being_of(dweller) == "wild"
    assert progression_of(dweller) == 0
    # Accrual continues after the promotion, so neither marker is cleared.
    assert mark_of(dweller, "despair") == NOW
    assert mark_of(dweller, "isolation") == NOW


async def test_one_roll_per_dweller_even_when_both_events_qualify(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(
        async_session,
        vault,
        despair_days=6,
        attrs={"despair_marked_at": _mark(6), "isolation_marked_at": _mark(6)},
    )
    rng = _StubRandom(0.99)

    stats = await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=cast(ModuleType, rng))

    assert rng.calls == 1
    assert stats.get("promoted") == 0
    assert progression_of(dweller) > 0


async def test_preloaded_rows_are_not_queried_again_but_relationships_are(async_session, vault, progression_on) -> None:
    dweller = await _ghoul(async_session, vault)

    with (
        patch.object(crud_dweller, "get_all_in_vault", new_callable=AsyncMock) as read,
        patch.object(relationship_crud, "get_by_vault", wraps=relationship_crud.get_by_vault) as ties,
    ):
        await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))

    read.assert_not_called()
    assert ties.await_count == 1


async def test_markers_alone_never_make_the_attributes_substantial() -> None:
    assert (
        dweller_ai._has_substantial_visual_attributes(
            {"race": "ghoul", "state_of_being": "sane", "despair_marked_at": _mark(1)}
        )
        is False
    )


def test_marks_are_pure_and_return_a_new_dict() -> None:
    loaded = {"state_of_being": "sane", "progression": 2, "despair_marked_at": _mark(4)}

    marked = with_mark(loaded, "isolation", NOW)
    cleared = with_mark(loaded, "despair", None)

    assert marked == {**loaded, "isolation_marked_at": NOW.isoformat()}
    assert cleared == {"state_of_being": "sane", "progression": 2}
    assert loaded == {"state_of_being": "sane", "progression": 2, "despair_marked_at": _mark(4)}
    assert marked is not loaded
    assert cleared is not loaded


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("not-a-date", None),
        ("2026-12-01T00:00:00", None),
        (42, None),
        (None, None),
        ("2026-12-01T02:00:00+02:00", datetime(2026, 12, 1, 0, 0, tzinfo=UTC)),
        ("2026-12-01T00:00:00+00:00", datetime(2026, 12, 1, 0, 0, tzinfo=UTC)),
    ],
)
def test_mark_of_reads_only_iso_utc_values(raw: object, expected: datetime | None) -> None:
    assert mark_of({"despair_marked_at": raw}, "despair") == expected


def test_mark_of_reads_one_key_per_event() -> None:
    attrs = {"despair_marked_at": _mark(1), "isolation_marked_at": _mark(2)}

    assert mark_of(attrs, "despair") == NOW - timedelta(days=1)
    assert mark_of(attrs, "isolation") == NOW - timedelta(days=2)
    assert mark_of(SimpleNamespace(visual_attributes=attrs), "isolation") == NOW - timedelta(days=2)


async def test_a_changed_dweller_gets_one_new_dict_and_the_loaded_one_is_untouched(
    async_session, vault, progression_on
) -> None:
    dweller = await _ghoul(async_session, vault, despair_days=2, attrs={"despair_marked_at": _mark(2)})
    await _tie(async_session, vault, dweller)
    original = dweller.visual_attributes

    await process_ghoul_state(async_session, vault.id, now=NOW, dwellers=[dweller], rng=_rng(0.99))

    assert dweller.visual_attributes is not original
    assert original == {"race": "ghoul", "state_of_being": "sane", "despair_marked_at": _mark(2)}
    assert mark_of(dweller, "despair") == NOW
