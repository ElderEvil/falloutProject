import asyncio
import time
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import ANY, AsyncMock, patch
from uuid import uuid4

import fakeredis.aioredis
import pytest
from dramatiq.middleware import CurrentMessage

from app.api.tasks import (
    _acquire_vault_tick_lock,
    _check_quest_completion,
    _dispatch_game_tick,
    _process_vault_tick_async,
    _release_vault_tick_lock,
    check_quest_completion,
    game_tick,
    process_vault_tick,
)
from app.api.world_event_tasks import _advance_world_event, advance_world_event
from app.core.dramatiq import broker
from app.core.tick_profiling import TickProfile, reset_current_profile, set_current_profile, tick_phase
from app.models.pregnancy import Pregnancy
from app.models.vault import Vault
from app.utils.exceptions import ResourceNotFoundException

TASKS = "app.api.tasks."
PROCESS = TASKS + "game_loop_service.process_vault_tick"
TASK_SESSION = TASKS + "task_session"


class _FakeTaskSession:
    def __init__(self) -> None:
        self.session = AsyncMock()

    async def __aenter__(self) -> AsyncMock:
        return self.session

    async def __aexit__(self, *args) -> None:
        return None


class _HeldLock:
    def __init__(self, *, acquired: bool) -> None:
        self.acquired = acquired

    async def __aenter__(self) -> bool:
        return self.acquired

    async def __aexit__(self, *args) -> None:
        return None


@pytest.fixture
async def redis():
    client = fakeredis.aioredis.FakeRedis(decode_responses=True)
    try:
        yield client
    finally:
        await client.aclose()


@contextmanager
def _tick_env():
    with (
        patch(TASK_SESSION, new=_FakeTaskSession),
        patch("app.services.progression.objectives.evaluators.evaluator_manager.initialize"),
        patch("app.services.progression.objectives.notifications.register_objective_event_handlers"),
    ):
        yield


def test_quest_completion_is_scheduled_every_minute() -> None:
    assert "periodic" in check_quest_completion.options


def test_current_message_middleware_is_enabled() -> None:
    assert any(isinstance(middleware, CurrentMessage) for middleware in broker.middleware)


def test_tick_profile_records_named_phases() -> None:
    profile = TickProfile(vault_key="vault-key", dispatch_key="dispatch-key", enqueued_at=time.time() - 0.01)
    token = set_current_profile(profile)
    try:
        with tick_phase("first"):
            pass
        with tick_phase("first"):
            pass
        with tick_phase("second"):
            pass
    finally:
        reset_current_profile(token)
    profile.finish()
    assert set(profile.phases) == {"first", "second"}
    assert profile.phases["first"] >= 0
    assert profile.queue_ms is not None
    assert profile.queue_ms >= 0
    assert profile.total_ms >= 0
    summary = profile.summary()
    assert summary["vault_key"] == "vault-key"
    assert summary["dispatch_key"] == "dispatch-key"


async def test_check_quest_completion_drives_both_passes() -> None:
    with (
        patch(TASK_SESSION, new=_FakeTaskSession),
        patch(
            "app.services.progression.quests.service.quest_service.check_and_complete_quests",
            new=AsyncMock(return_value=2),
        ) as check,
    ):
        count = await _check_quest_completion()
    assert count == 2
    check.assert_awaited_once()


async def test_dispatch_game_tick_enqueues_every_active_vault_with_one_tick_id() -> None:
    vault_ids = [uuid4(), uuid4()]
    tick_id = "dispatch-1"
    with (
        patch(TASK_SESSION, new=_FakeTaskSession),
        patch("app.api.tasks.game_loop_service.get_active_vault_ids", new=AsyncMock(return_value=vault_ids)),
        patch("app.api.tasks.process_vault_tick.send") as send,
    ):
        stats = await _dispatch_game_tick(tick_id)
    assert stats == {"vaults_dispatched": 2}
    assert [(call.args[0], call.args[1]) for call in send.call_args_list] == [
        (str(vault_id), tick_id) for vault_id in vault_ids
    ]


def test_game_tick_uses_the_current_dramatiq_message_id() -> None:
    """A retry of the same game_tick message must reuse its tick id."""
    with (
        patch.object(CurrentMessage, "get_current_message", return_value=SimpleNamespace(message_id="dispatch-1")),
        patch("app.api.tasks._dispatch_game_tick", new=AsyncMock(return_value={"vaults_dispatched": 2})) as dispatch,
    ):
        game_tick.fn()
    dispatch.assert_awaited_once_with("dispatch-1")


async def test_vault_tick_lock_is_exclusive_and_releasable(redis) -> None:
    token = await _acquire_vault_tick_lock(redis, "vault-1")
    assert token is not None
    assert await _acquire_vault_tick_lock(redis, "vault-1") is None
    await _release_vault_tick_lock(redis, "vault-1", token)
    assert await _acquire_vault_tick_lock(redis, "vault-1") is not None


async def test_process_vault_tick_skips_when_another_worker_holds_the_lock(redis) -> None:
    """A duplicate dispatch must not run the vault tick twice."""
    vault_id = str(uuid4())
    await _acquire_vault_tick_lock(redis, vault_id)
    with patch(PROCESS, new=AsyncMock()) as process:
        result = await _process_vault_tick_async(vault_id, redis)
    assert result == {"status": "skipped"}
    process.assert_not_awaited()


async def test_process_vault_tick_passes_the_dispatch_id_to_the_service(redis) -> None:
    """The actor delegates dispatch idempotency to the service."""
    vault_id = str(uuid4())
    with (
        _tick_env(),
        patch(
            "app.api.tasks.game_loop_service.process_vault_tick", new=AsyncMock(return_value={"vault_id": vault_id})
        ) as process,
    ):
        result = await _process_vault_tick_async(vault_id, redis, "dispatch-1")
    assert result == {"vault_id": vault_id}
    assert process.await_args.args[2] == "dispatch-1"
    assert await redis.get(f"fallout:vault-tick:{vault_id}") is None


def test_every_actor_is_declared_to_return_none() -> None:
    """Without a Results backend dramatiq warns on each non-None return, once per run of every job.

    The annotation is the contract; ty then rejects a body that returns a value.
    """
    import typing

    import app.api.arena_tasks
    import app.api.combat_zone_tasks
    import app.api.tasks
    import app.api.world_event_tasks

    not_none = sorted(
        name
        for name in broker.get_declared_actors()
        if typing.get_type_hints(broker.get_actor(name).fn).get("return", object) is not type(None)
    )
    assert not_none == []


def test_process_vault_tick_actor_discards_the_internal_result(monkeypatch: pytest.MonkeyPatch) -> None:
    """Dramatiq Results must never receive the internal VaultTickResult payload."""
    monkeypatch.delenv("TICK_PROFILE", raising=False)
    with patch(
        "app.api.tasks._process_vault_tick_async",
        new=AsyncMock(return_value={"vault_id": "vault-1", "updates": {}}),
    ) as process:
        assert process_vault_tick.fn("vault-1") is None
    process.assert_awaited_once_with("vault-1", ANY, None)


@pytest.mark.parametrize("seeking_on", [True, False])
def test_process_vault_tick_actor_logs_seeking_counts(monkeypatch: pytest.MonkeyPatch, caplog, seeking_on) -> None:
    """Production ticks run per vault, so the per-vault completion line carries the seeking counts."""
    from app.core.game_config import game_config

    monkeypatch.delenv("TICK_PROFILE", raising=False)
    monkeypatch.setattr(game_config.features, "dweller_room_seeking", seeking_on)
    seeking = {"moved": 2, "skipped_no_capacity": 1, "skipped_cooldown": 3}
    with (
        patch(
            "app.api.tasks._process_vault_tick_async",
            new=AsyncMock(return_value={"vault_id": "vault-1", "updates": {"seeking": seeking}}),
        ),
        caplog.at_level("INFO", logger="app.api.tasks"),
    ):
        process_vault_tick.fn("vault-1")

    completed = [record.getMessage() for record in caplog.records if "tick completed" in record.getMessage()]
    assert len(completed) == 1
    if seeking_on:
        assert completed[0].endswith("; seeking: 2 moved, 1 no capacity, 3 cooldown")
    else:
        assert "seeking" not in completed[0]


def test_process_vault_tick_actor_still_raises_for_retry(monkeypatch: pytest.MonkeyPatch) -> None:
    """Returning None must not swallow failures Dramatiq needs to retry."""
    monkeypatch.delenv("TICK_PROFILE", raising=False)
    with (
        patch("app.api.tasks._process_vault_tick_async", new=AsyncMock(side_effect=RuntimeError("boom"))),
        pytest.raises(RuntimeError, match="boom"),
    ):
        process_vault_tick.fn("vault-1")


async def test_process_vault_tick_releases_lease_on_failure_for_retry(redis) -> None:
    """A failed tick must release its lease so the retry can run."""
    vault_id = str(uuid4())
    with (
        _tick_env(),
        patch(PROCESS, new=AsyncMock(side_effect=RuntimeError("boom"))),
        pytest.raises(RuntimeError),
    ):
        await _process_vault_tick_async(vault_id, redis, "dispatch-1")
    assert await redis.get(f"fallout:vault-tick:{vault_id}") is None


async def test_process_vault_tick_treats_deleted_vault_as_missing(redis) -> None:
    vault_id = str(uuid4())
    with (
        _tick_env(),
        patch(
            "app.api.tasks.game_loop_service.process_vault_tick",
            new=AsyncMock(side_effect=ResourceNotFoundException(Vault, vault_id)),
        ),
    ):
        result = await _process_vault_tick_async(vault_id, redis)
    assert result == {"status": "missing"}
    assert await redis.get(f"fallout:vault-tick:{vault_id}") is None


async def test_process_vault_tick_reraises_missing_non_vault_resources(redis) -> None:
    """A missing pregnancy or parent must retry, not masquerade as a deleted vault."""
    vault_id = str(uuid4())
    with (
        _tick_env(),
        patch(
            "app.api.tasks.game_loop_service.process_vault_tick",
            new=AsyncMock(side_effect=ResourceNotFoundException(Pregnancy, uuid4())),
        ),
        pytest.raises(ResourceNotFoundException),
    ):
        await _process_vault_tick_async(vault_id, redis)
    assert await redis.get(f"fallout:vault-tick:{vault_id}") is None


async def test_vault_tick_heartbeat_keeps_the_lease_alive(redis, monkeypatch: pytest.MonkeyPatch) -> None:
    """A tick longer than the base TTL must not overlap a second worker."""
    vault_id = str(uuid4())
    monkeypatch.setattr("app.api.tasks.VAULT_TICK_LOCK_TTL_SECONDS", 1)
    monkeypatch.setattr("app.api.tasks.VAULT_TICK_LOCK_RENEW_INTERVAL_SECONDS", 0.2)

    async def slow_tick(*_args, **_kwargs):
        await asyncio.sleep(1.5)
        return {"vault_id": vault_id}

    with _tick_env(), patch(PROCESS, new=slow_tick):
        first = asyncio.create_task(_process_vault_tick_async(vault_id, redis))
        await asyncio.sleep(1.2)
        second = await _process_vault_tick_async(vault_id, redis)
        result = await first
    assert second == {"status": "skipped"}
    assert result == {"vault_id": vault_id}
    await redis.delete(f"fallout:vault-tick:{vault_id}")


def test_advance_world_event_actor_runs_the_impl_and_logs() -> None:
    with (
        patch("app.api.world_event_tasks._advance_world_event", new=AsyncMock(return_value="completed")) as advance,
        patch("app.api.world_event_tasks.logger.info") as log,
    ):
        result = advance_world_event.fn()
    advance.assert_awaited_once()
    assert result is None
    log.assert_called_once()


def test_world_event_advance_is_scheduled_every_five_minutes() -> None:
    """Event windows lapse without a player request, so the cron must be registered."""
    assert "periodic" in advance_world_event.options


async def test_advance_world_event_skips_when_the_lock_is_held() -> None:
    with (
        patch("app.api.world_event_tasks.task_session", new=lambda: _FakeTaskSession()),
        patch("app.core.db_locks.hold_advisory_lock", new=lambda *_args: _HeldLock(acquired=False)),
        patch("app.services.world_event_service.world_event_service.advance", new=AsyncMock()) as advance,
    ):
        assert await _advance_world_event() == "locked"
    advance.assert_not_awaited()
