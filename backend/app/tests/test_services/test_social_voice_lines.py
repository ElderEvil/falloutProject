"""Tier 3 voice lines: gating, generation, the per-vault voice pass, dispatch, and the read surface."""

from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
import pytest_asyncio
from pydantic_ai.exceptions import (
    ModelConnectionError,
    ModelHTTPError,
    ModelTimeoutError,
    UnexpectedModelBehavior,
    UsageLimitExceeded,
)
from sqlalchemy import event
from sqlmodel import select

from app import crud
from app.core.config import settings
from app.core.enums import RelationshipTypeEnum
from app.crud.relationship import relationship_crud
from app.crud.social_event import canonical_pair, social_event_crud
from app.models.llm_interaction import LLMInteraction
from app.models.relationship import Relationship
from app.models.social_event import SocialEvent
from app.schemas.dweller import DwellerCreate
from app.services.dweller_ai_service import dweller_ai
from app.services.relationship_service import RelationshipService
from app.tests.factory.dwellers import create_fake_dweller
from app.utils.time import utcnow


def _gate(monkeypatch, *, enabled: bool, kinds: list[str] | None = None) -> None:
    monkeypatch.setattr(settings, "SOCIAL_VOICE_LINES_ENABLED", enabled)
    if kinds is not None:
        monkeypatch.setattr(settings, "SOCIAL_VOICE_KINDS", kinds)


def _fake_run(line_or_error):
    """A counting stand-in for the LLM agent boundary (the only thing a test swaps out)."""
    calls = {"n": 0}

    async def run(*_args, **_kwargs):
        calls["n"] += 1
        if isinstance(line_or_error, Exception):
            raise line_or_error
        return SimpleNamespace(
            output=line_or_error,
            usage=lambda: SimpleNamespace(input_tokens=1, output_tokens=2, total_tokens=3),
        )

    return run, calls


async def _noop_async(*_args, **_kwargs) -> None:
    return None


async def _create_dweller(session, vault, **fields):
    data = create_fake_dweller() | fields
    return await crud.dweller.create(session, DwellerCreate(**data, vault_id=vault.id))


@pytest_asyncio.fixture(name="dweller_2")
async def dweller_2_fixture(async_session, vault):
    """A second dweller in the vault fixture, `dweller`'s index-1 partner."""
    return await _create_dweller(async_session, vault)


# ── T2: generate_milestone_line ────────────────────────────────────────────


async def test_gate_off_returns_none_before_any_io(
    async_session, db_connection, vault, dweller, dweller_2, monkeypatch
):
    """With SOCIAL_VOICE_LINES_ENABLED off, no gateway call and no DB read at all."""
    ring = _fake_run("never reached")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", ring[0])
    _gate(monkeypatch, enabled=False)

    engine = db_connection.engine.sync_engine
    queries = 0

    def _count(*_args):
        nonlocal queries
        queries += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        line = await dweller_ai.generate_milestone_line(
            async_session,
            vault_id=vault.id,
            dweller1=dweller,
            dweller2=dweller_2,
            kind="bonding",
            delta=2,
            room_name="Living Quarters",
        )
    finally:
        event.remove(engine, "before_cursor_execute", _count)

    assert line is None
    assert queries == 0
    assert ring[1]["n"] == 0


async def test_disallowed_kind_returns_none_before_any_io(
    async_session, db_connection, vault, dweller, dweller_2, monkeypatch
):
    """A kind outside SOCIAL_VOICE_KINDS is refused before touching the gateway or the DB."""
    ring = _fake_run("never reached")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", ring[0])
    _gate(monkeypatch, enabled=True, kinds=["romance", "feud"])

    engine = db_connection.engine.sync_engine
    queries = 0

    def _count(*_args):
        nonlocal queries
        queries += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        line = await dweller_ai.generate_milestone_line(
            async_session,
            vault_id=vault.id,
            dweller1=dweller,
            dweller2=dweller_2,
            kind="bonding",
            delta=2,
            room_name="Living Quarters",
        )
    finally:
        event.remove(engine, "before_cursor_execute", _count)

    assert line is None
    assert queries == 0
    assert ring[1]["n"] == 0


async def test_allowed_kind_returns_short_string(async_session, vault, dweller, dweller_2, monkeypatch):
    _gate(monkeypatch, enabled=True)
    fake, _ = _fake_run("That's my bunkmate, no arguments.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)

    line = await dweller_ai.generate_milestone_line(
        async_session,
        vault_id=vault.id,
        dweller1=dweller,
        dweller2=dweller_2,
        kind="bonding",
        delta=2,
        room_name="Living Quarters",
    )

    assert line == "That's my bunkmate, no arguments."


@pytest.mark.parametrize(
    "error",
    [
        ModelHTTPError(status_code=500, model_name="dweller-ai-test"),
        ModelTimeoutError("dweller-ai-test", "read timed out"),
        ModelConnectionError("dweller-ai-test", "connection refused"),
        UnexpectedModelBehavior("empty output"),
        UsageLimitExceeded("request limit"),
    ],
    ids=lambda error: type(error).__name__,
)
async def test_provider_error_returns_none(async_session, vault, dweller, dweller_2, monkeypatch, error):
    """Every provider failure honors the swallow-and-return-None contract, timeouts included."""
    _gate(monkeypatch, enabled=True)
    fake, _ = _fake_run(error)
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)

    line = await dweller_ai.generate_milestone_line(
        async_session,
        vault_id=vault.id,
        dweller1=dweller,
        dweller2=dweller_2,
        kind="bonding",
        delta=2,
        room_name="Living Quarters",
    )

    assert line is None
    await async_session.rollback()


async def test_owner_row_is_not_locked_across_the_provider_call(async_session, vault, dweller, dweller_2, monkeypatch):
    """The owner's user row is locked only to record usage, after the provider has answered."""
    from app.crud.user import user as user_crud

    _gate(monkeypatch, enabled=True)
    order: list[str] = []
    real_lock = user_crud.get_for_update
    fake, _ = _fake_run("Bunks of a feather.")

    async def lock(*args, **kwargs):
        order.append("lock")
        return await real_lock(*args, **kwargs)

    async def provider(*args, **kwargs):
        order.append("provider")
        return await fake(*args, **kwargs)

    monkeypatch.setattr(user_crud, "get_for_update", lock)
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", provider)

    line = await dweller_ai.generate_milestone_line(
        async_session,
        vault_id=vault.id,
        dweller1=dweller,
        dweller2=dweller_2,
        kind="bonding",
        delta=2,
        room_name="Living Quarters",
    )

    assert line == "Bunks of a feather."
    assert order == ["provider", "lock"]


# ── T3: the per-vault voice pass, read from committed rows ────────────────


def test_voice_line_gate():
    """The one predicate both the writer and the generator use: flag + allowlist + a real kind."""
    from app.core.config import voice_line_kind_allowed

    assert not voice_line_kind_allowed(None)
    with pytest.MonkeyPatch().context() as mp:
        mp.setattr(settings, "SOCIAL_VOICE_LINES_ENABLED", False)
        assert not voice_line_kind_allowed("bonding")
    with pytest.MonkeyPatch().context() as mp:
        mp.setattr(settings, "SOCIAL_VOICE_LINES_ENABLED", True)
        mp.setattr(settings, "SOCIAL_VOICE_KINDS", ["romance", "feud"])
        assert not voice_line_kind_allowed("bonding")
        assert not voice_line_kind_allowed(None)
        assert voice_line_kind_allowed("romance")


async def _seed_event(session, vault, d1, d2, *, kind="bonding", voice_line=None, age_s=0) -> SocialEvent:
    event = SocialEvent(
        vault_id=vault.id,
        dweller_1_id=d1.id,
        dweller_2_id=d2.id,
        kind=kind,
        delta=2,
        affinity_after=50,
        voice_line=voice_line,
        created_at=utcnow() - timedelta(seconds=age_s),
    )
    session.add(event)
    await session.commit()
    return event


async def _milestone_rows(session) -> int:
    rows = await session.execute(select(LLMInteraction).where(LLMInteraction.usage == "generate_milestone_line"))
    return len(rows.all())


async def test_vault_pass_voices_a_fresh_row_once(async_session, vault, dweller, dweller_2, monkeypatch):
    """The line and its usage row commit together; a second pass finds the row voiced and pays nothing."""
    _gate(monkeypatch, enabled=True)
    vault_id = vault.id  # a rollback expires the fixture rows
    fake, calls = _fake_run("Bunks of a feather.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    assert await dweller_ai.voice_vault_lines(async_session, vault_id) == 1
    await async_session.rollback()
    await async_session.refresh(event)
    assert event.voice_line == "Bunks of a feather."
    assert await _milestone_rows(async_session) == 1

    assert await dweller_ai.voice_vault_lines(async_session, vault_id) == 0
    assert calls["n"] == 1


async def test_vault_pass_skips_ineligible_rows(async_session, vault, dweller, dweller_2, monkeypatch):
    """Voiced, silent-kind, stale and superseded rows are never sent to the provider."""
    _gate(monkeypatch, enabled=True)
    fake, calls = _fake_run("never reached")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    d3 = await _create_dweller(async_session, vault)
    d4 = await _create_dweller(async_session, vault)
    await _seed_event(async_session, vault, dweller, dweller_2, voice_line="Already blue.")
    await _seed_event(async_session, vault, dweller, d3, kind="awkward")
    await _seed_event(async_session, vault, dweller_2, d3, age_s=3600)
    await _seed_event(async_session, vault, dweller, d4, age_s=60)
    await _seed_event(async_session, vault, dweller, d4, kind=None)

    assert await dweller_ai.voice_vault_lines(async_session, vault.id) == 0
    assert calls["n"] == 0


async def test_vault_pass_does_not_repay_a_repeated_kind(async_session, vault, dweller, dweller_2, monkeypatch):
    """A pair voiced for this kind within the repeat span re-transitions silently (the committed memo)."""
    _gate(monkeypatch, enabled=True)
    fake, calls = _fake_run("Once is enough.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    await _seed_event(async_session, vault, dweller, dweller_2, voice_line="Once is enough.", age_s=3600)
    await _seed_event(async_session, vault, dweller, dweller_2)

    assert await dweller_ai.voice_vault_lines(async_session, vault.id) == 0
    assert calls["n"] == 0


async def test_vault_pass_retries_a_provider_miss_on_the_next_pass(
    async_session, vault, dweller, dweller_2, monkeypatch
):
    """A failed call stores nothing and bills nothing; the next tick's pass voices the same row."""
    _gate(monkeypatch, enabled=True)
    vault_id = vault.id  # a rollback expires the fixture rows
    failing, _ = _fake_run(ModelTimeoutError("dweller-ai-test", "read timed out"))
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", failing)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    assert await dweller_ai.voice_vault_lines(async_session, vault_id) == 0
    await async_session.rollback()
    await async_session.refresh(event)
    assert event.voice_line is None
    assert await _milestone_rows(async_session) == 0

    working, _ = _fake_run("Second time lucky.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", working)
    assert await dweller_ai.voice_vault_lines(async_session, vault_id) == 1


async def test_vault_pass_ignores_a_rolled_back_tick(async_session, vault, dweller, dweller_2, monkeypatch):
    """A tick that rolls back leaves no row, so there is nothing queued to leak or voice."""
    _gate(monkeypatch, enabled=True)
    vault_id = vault.id  # a rollback expires the fixture rows
    fake, calls = _fake_run("never reached")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    pair = canonical_pair(dweller.id, dweller_2.id)
    await social_event_crud.create(
        async_session,
        vault_id=vault_id,
        dweller_1_id=pair[0],
        dweller_2_id=pair[1],
        kind="bonding",
        delta=2,
        affinity_after=50,
    )
    await async_session.rollback()

    assert await dweller_ai.voice_vault_lines(async_session, vault_id) == 0
    assert calls["n"] == 0


async def test_vault_pass_skips_when_owner_quota_exhausted(async_session, vault, dweller, dweller_2, monkeypatch):
    _gate(monkeypatch, enabled=True)
    fake, calls = _fake_run("Bunks of a feather.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)

    async def exhausted(*_a, **_k):
        return SimpleNamespace(allowed=False, used=10, limit=10)

    monkeypatch.setattr("app.services.dweller_ai_service.quota_service.check_quota", exhausted)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    assert await dweller_ai.voice_vault_lines(async_session, vault.id) == 0
    await async_session.refresh(event)
    assert event.voice_line is None
    assert calls["n"] == 0


def test_dispatch_is_flag_gated_and_never_raises(monkeypatch):
    """Flag off sends nothing; a broker outage after the tick commit costs a line, never the tick."""
    from app.api import tasks

    sent: list[str] = []
    monkeypatch.setattr(tasks.generate_social_voice_lines, "send", sent.append)
    _gate(monkeypatch, enabled=False)
    tasks.dispatch_vault_voice_lines(uuid4())
    assert sent == []

    def boom(*_a, **_k):
        raise RuntimeError("broker down")

    _gate(monkeypatch, enabled=True)
    monkeypatch.setattr(tasks.generate_social_voice_lines, "send", boom)
    tasks.dispatch_vault_voice_lines(uuid4())


async def test_vault_pass_stores_the_line_and_usage_after_the_provider_call(
    async_session, vault, dweller, dweller_2, monkeypatch
):
    """The transaction closes before the provider call; the line and usage still commit together."""
    _gate(monkeypatch, enabled=True)
    vault_id = vault.id  # a rollback expires the fixture rows
    in_transaction: list[bool] = []
    fake, calls = _fake_run("Bunks of a feather.")

    async def provider(*args, **kwargs):
        in_transaction.append(async_session.in_transaction())
        return await fake(*args, **kwargs)

    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", provider)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    assert await dweller_ai.voice_vault_lines(async_session, vault_id) == 1
    assert calls["n"] == 1
    assert in_transaction == [False]
    await async_session.rollback()
    await async_session.refresh(event)
    assert event.voice_line == "Bunks of a feather."
    assert await _milestone_rows(async_session) == 1


async def test_concurrent_voice_pass_is_refused_while_the_lock_is_held(
    async_session, vault, dweller, dweller_2, session_factory, _shared_fake_redis, monkeypatch
):
    """A second actor for the same vault returns 0 without voicing or charging the provider."""
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    vault_id = vault.id
    fake, calls = _fake_run("never reached")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    monkeypatch.setattr(tasks, "task_session", session_factory)
    monkeypatch.setattr(tasks.Redis, "from_url", lambda *a, **k: _shared_fake_redis)
    monkeypatch.setattr(_shared_fake_redis, "aclose", _noop_async)
    event = await _seed_event(async_session, vault, dweller, dweller_2)
    await _shared_fake_redis.set(f"{tasks.VOICE_LINES_LOCK_PREFIX}{vault_id}", "held", nx=True, ex=60)

    assert await tasks._generate_social_voice_lines(vault_id) == 0

    assert calls["n"] == 0
    await async_session.refresh(event)
    assert event.voice_line is None
    assert await _milestone_rows(async_session) == 0
    assert await _shared_fake_redis.get(f"{tasks.VOICE_LINES_LOCK_PREFIX}{vault_id}") == "held"


async def test_voice_pass_releases_the_lock_when_it_raises(
    async_session, vault, session_factory, _shared_fake_redis, monkeypatch
):
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    vault_id = vault.id
    monkeypatch.setattr(tasks, "task_session", session_factory)
    monkeypatch.setattr(tasks.Redis, "from_url", lambda *a, **k: _shared_fake_redis)
    monkeypatch.setattr(_shared_fake_redis, "aclose", _noop_async)

    async def boom(*_a, **_k):
        raise RuntimeError("pass failed")

    monkeypatch.setattr(tasks.dweller_ai, "voice_vault_lines", boom)

    with pytest.raises(RuntimeError, match="pass failed"):
        await tasks._generate_social_voice_lines(vault_id)

    assert await _shared_fake_redis.get(f"{tasks.VOICE_LINES_LOCK_PREFIX}{vault_id}") is None


# ── T4: read path ──────────────────────────────────────────────────────────


async def _seed_pair(async_session, vault, d1, d2, *, kind="bonding", voice_line=None) -> Relationship:
    """A real relationship row plus the journal transition it describes."""
    rel = Relationship(
        vault_id=vault.id,
        dweller_1_id=d1.id,
        dweller_2_id=d2.id,
        relationship_type=RelationshipTypeEnum.ACQUAINTANCE,
        affinity=40,
    )
    event = SocialEvent(
        vault_id=vault.id, dweller_1_id=d1.id, dweller_2_id=d2.id, kind=kind, delta=2, affinity_after=42
    )
    if voice_line is not None:
        event.voice_line = voice_line
    async_session.add_all([rel, event])
    await async_session.commit()
    return rel


async def test_read_reports_voice_line_when_present(async_session, vault, dweller, dweller_2):
    """ambient_line follows the newest journal row's stored voice_line, from real rows."""
    await _seed_pair(async_session, vault, dweller, dweller_2, voice_line="Bunks of a feather.")

    progress = await RelationshipService.get_vault_relationships_with_progress(async_session, vault.id)

    row = next(r for r in progress if {r.dweller_1_id, r.dweller_2_id} == {dweller.id, dweller_2.id})
    assert row.ambient_line == "Bunks of a feather."
    assert row.ambient_last_kind == "bonding"


async def test_read_reports_null_when_no_line(async_session, vault, dweller, dweller_2):
    """A journal row without a voice_line surfaces ambient_line None."""
    await _seed_pair(async_session, vault, dweller, dweller_2, voice_line=None)

    progress = await RelationshipService.get_vault_relationships_with_progress(async_session, vault.id)

    row = next(r for r in progress if {r.dweller_1_id, r.dweller_2_id} == {dweller.id, dweller_2.id})
    assert row.ambient_line is None


def test_voice_lines_actor_discards_the_internal_count(monkeypatch):
    """Dramatiq warns on every non-None actor return without a Results backend; the count stays internal."""
    from unittest.mock import AsyncMock

    from app.api import tasks

    vault_id = uuid4()
    inner = AsyncMock(return_value=3)
    monkeypatch.setattr(tasks, "_generate_social_voice_lines", inner)

    assert tasks.generate_social_voice_lines.fn(str(vault_id)) is None
    inner.assert_awaited_once_with(vault_id)
