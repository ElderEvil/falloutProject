"""Vault vitals history: bucketed sampling and the bounded series on GameState."""

from datetime import UTC, datetime

import pytest

from app.services.game_loop_service import game_loop_service
from app.services.vault import vitals

pytestmark = pytest.mark.asyncio

SAMPLE_KEYS = {
    "game_time",
    "sampled_at",
    "power",
    "power_max",
    "food",
    "food_max",
    "water",
    "water_max",
    "happiness",
    "caps",
}


def _entry(game_time: int, **overrides) -> dict:
    return {"game_time": game_time, "sampled_at": 0, **overrides}


class TestBuildSample:
    def test_reads_vault_resources_as_ints(self, vault):
        sample = vitals.build_sample(vault, 900)

        assert set(sample) == SAMPLE_KEYS
        assert all(isinstance(value, int) for value in sample.values())
        assert sample["game_time"] == 900
        assert (sample["power"], sample["power_max"]) == (vault.power, vault.power_max)
        assert (sample["food"], sample["food_max"]) == (vault.food, vault.food_max)
        assert (sample["water"], sample["water_max"]) == (vault.water, vault.water_max)
        assert sample["happiness"] == vault.happiness
        assert sample["caps"] == vault.bottle_caps
        now = int(datetime.now(UTC).timestamp())
        assert abs(sample["sampled_at"] - now) <= 5


class TestShouldSample:
    def test_empty_history_samples(self):
        assert vitals.should_sample([], 0) is True

    def test_same_bucket_skips(self):
        assert vitals.should_sample([_entry(300)], 599) is False

    def test_next_bucket_samples(self):
        assert vitals.should_sample([_entry(300)], 600) is True


class TestAppendSample:
    def test_caps_at_max_samples_drops_oldest_and_keeps_input(self):
        samples = [_entry(game_time) for game_time in range(vitals.MAX_SAMPLES)]

        updated = vitals.append_sample(samples, _entry(vitals.MAX_SAMPLES))

        assert len(updated) == vitals.MAX_SAMPLES
        assert updated[0]["game_time"] == 1
        assert updated[-1]["game_time"] == vitals.MAX_SAMPLES
        # The row is JSON-tracked: the caller's list must not be mutated in place.
        assert len(samples) == vitals.MAX_SAMPLES
        assert samples[0]["game_time"] == 0


class TestReadHistory:
    def test_filters_to_window_oldest_first(self):
        samples = [_entry(1500), _entry(300), _entry(1200), _entry(600)]

        history = vitals.read_history(samples, 600)

        # (latest - window, latest] -> (900, 1500]
        assert [entry["game_time"] for entry in history] == [1200, 1500]

    def test_skips_malformed_and_legacy_entries(self):
        samples = [_entry(300), {"sampled_at": 1}, "junk", {"game_time": None}, {"game_time": "900"}, _entry(600)]

        history = vitals.read_history(samples, 3600)

        assert [entry["game_time"] for entry in history] == [300, 600]

    def test_empty_history(self):
        assert vitals.read_history([], 3600) == []


class TestRecordSample:
    async def test_writes_once_then_skips_inside_the_same_bucket(self, async_session, vault):
        game_state = await game_loop_service._get_or_create_game_state(async_session, vault.id)
        game_state.total_game_time = 600
        async_session.add(game_state)
        await async_session.commit()

        assert await vitals.record_sample(async_session, vault.id, game_state) is True
        assert len(game_state.vitals_samples) == 1
        assert game_state.vitals_samples[0]["game_time"] == 600

        assert await vitals.record_sample(async_session, vault.id, game_state) is False
        assert len(game_state.vitals_samples) == 1

    async def test_next_bucket_appends_a_second_sample(self, async_session, vault):
        game_state = await game_loop_service._get_or_create_game_state(async_session, vault.id)
        game_state.total_game_time = 300
        async_session.add(game_state)
        await async_session.commit()
        await vitals.record_sample(async_session, vault.id, game_state)

        game_state.total_game_time = 900
        async_session.add(game_state)
        await async_session.commit()

        assert await vitals.record_sample(async_session, vault.id, game_state) is True
        assert [entry["game_time"] for entry in game_state.vitals_samples] == [300, 900]
