"""Tier 3 voice lines: gating, generation, enqueue, actor behavior, and the read surface."""

from types import SimpleNamespace
from uuid import UUID, uuid4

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

from app import crud
from app.core.config import settings
from app.core.enums import RelationshipTypeEnum
from app.crud.relationship import relationship_crud
from app.crud.social_event import canonical_pair, social_event_crud
from app.models.relationship import Relationship
from app.models.social_event import SocialEvent
from app.schemas.dweller import DwellerCreate
from app.services.dweller_ai_service import dweller_ai, reset_milestone_memo
from app.services.game_tick import family_tick
from app.services.relationship_service import RelationshipService
from app.tests.factory.dwellers import create_fake_dweller


@pytest.fixture(autouse=True)
def _voice_cleanup():
    reset_milestone_memo()
    family_tick._pending_voice_events.clear()
    yield
    family_tick._pending_voice_events.clear()
    reset_milestone_memo()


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


async def test_memo_skips_a_second_call_for_the_same_pair_and_kind(
    async_session, vault, dweller, dweller_2, monkeypatch
):
    _gate(monkeypatch, enabled=True)
    fake, calls = _fake_run("Once is enough.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)

    first = await dweller_ai.generate_milestone_line(
        async_session,
        vault_id=vault.id,
        dweller1=dweller,
        dweller2=dweller_2,
        kind="bonding",
        delta=2,
        room_name="Living Quarters",
    )
    second = await dweller_ai.generate_milestone_line(
        async_session,
        vault_id=vault.id,
        dweller1=dweller_2,
        dweller2=dweller,
        kind="bonding",
        delta=2,
        room_name="Living Quarters",
    )

    assert first == "Once is enough."
    assert second is None
    assert calls["n"] == 1


# ── T3: enqueue on the journal writer ──────────────────────────────────────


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


async def test_allowable_kind_fires_enqueue(async_session, vault, monkeypatch):
    _gate(monkeypatch, enabled=True)
    d1 = await _create_dweller(async_session, vault)
    d2 = await _create_dweller(async_session, vault, first_name="Jane")
    rel = await RelationshipService.get_or_create_relationship(async_session, d1.id, d2.id)
    rel.affinity = 50
    async_session.add(rel)
    await async_session.commit()

    last_events = {}
    await family_tick.record_ambient_events(
        async_session,
        vault.id,
        [(d1.id, d2.id, 2, rel)],
        last_events,
        {d1.id: d1, d2.id: d2},
    )

    pair = canonical_pair(d1.id, d2.id)
    assert family_tick.drain_pending_voice_events(vault.id) == [last_events[pair].id]
    # Drained ids are consumed: a second drain finds nothing to re-dispatch.
    assert family_tick.drain_pending_voice_events(vault.id) == []


async def test_flag_off_skips_enqueue(async_session, vault, monkeypatch):
    _gate(monkeypatch, enabled=False)
    d1 = await _create_dweller(async_session, vault)
    d2 = await _create_dweller(async_session, vault, first_name="Jane")
    rel = await RelationshipService.get_or_create_relationship(async_session, d1.id, d2.id)
    rel.affinity = 50
    async_session.add(rel)
    await async_session.commit()

    await family_tick.record_ambient_events(
        async_session,
        vault.id,
        [(d1.id, d2.id, 2, rel)],
        {},
        {d1.id: d1, d2.id: d2},
    )

    assert family_tick.drain_pending_voice_events(vault.id) == []


async def test_silent_kind_skips_enqueue(async_session, vault, monkeypatch):
    """awkward is not in the default allowlist, so the writer never enqueues for it."""
    _gate(monkeypatch, enabled=True)
    d1 = await _create_dweller(async_session, vault)
    d2 = await _create_dweller(async_session, vault, first_name="Jane")
    rel = await RelationshipService.get_or_create_relationship(async_session, d1.id, d2.id)
    rel.affinity = 0
    async_session.add(rel)
    await async_session.commit()

    await family_tick.record_ambient_events(
        async_session,
        vault.id,
        [(d1.id, d2.id, -2, rel)],
        {},
        {d1.id: d1, d2.id: d2},
    )

    assert family_tick.drain_pending_voice_events(vault.id) == []


def test_pending_events_are_drained_once():
    """A recorded id is popped by the first drain; the API layer dispatches from there.

    The row is uncommitted during the tick and services may not import ``app.api``, so the
    dispatch belongs to the API-layer entrypoint after the commit — never re-drained twice.
    """
    vault_id = uuid4()
    first, second = uuid4(), uuid4()
    family_tick._pending_voice_events.setdefault(vault_id, []).extend([first, second])

    assert family_tick.drain_pending_voice_events(vault_id) == [first, second]
    assert family_tick.drain_pending_voice_events(vault_id) == []


# ── T3: the actor ──────────────────────────────────────────────────────────


async def _seed_event(session, vault, d1, d2, *, kind="bonding", voice_line=None) -> SocialEvent:
    event = SocialEvent(
        vault_id=vault.id, dweller_1_id=d1.id, dweller_2_id=d2.id, kind=kind, delta=2, affinity_after=50
    )
    if voice_line is not None:
        event.voice_line = voice_line
    session.add(event)
    await session.commit()
    return event


async def test_actor_skips_an_already_voiced_event(async_session, vault, dweller, dweller_2, monkeypatch):
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    fake, calls = _fake_run("should not run")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    event = await _seed_event(async_session, vault, dweller, dweller_2, voice_line="Already blue.")

    await tasks._run_generate_social_voice_line(async_session, event.id)

    assert calls["n"] == 0


async def test_actor_stores_the_line(async_session, vault, dweller, dweller_2, monkeypatch):
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    fake, _ = _fake_run("Bunks of a feather.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    await tasks._run_generate_social_voice_line(async_session, event.id)

    await async_session.refresh(event)
    assert event.voice_line == "Bunks of a feather."


async def test_actor_failure_leaves_row_untouched_and_raises_nothing(
    async_session, vault, dweller, dweller_2, monkeypatch
):
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    async def explode(*_a, **_k):
        raise RuntimeError("provider exploded")

    monkeypatch.setattr(dweller_ai, "generate_milestone_line", explode)

    await tasks._run_generate_social_voice_line(async_session, event.id)

    await async_session.refresh(event)
    assert event.voice_line is None
    await async_session.rollback()


async def test_actor_skips_when_owner_quota_exhausted(async_session, vault, dweller, dweller_2, monkeypatch):
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    fake, calls = _fake_run("Bunks of a feather.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)

    async def exhausted(*_a, **_k):
        return SimpleNamespace(allowed=False, used=10, limit=10)

    monkeypatch.setattr("app.services.dweller_ai_service.quota_service.check_quota", exhausted)
    event = await _seed_event(async_session, vault, dweller, dweller_2)

    await tasks._run_generate_social_voice_line(async_session, event.id)

    await async_session.refresh(event)
    assert event.voice_line is None
    assert calls["n"] == 0
    await async_session.rollback()


def test_dispatch_failure_does_not_raise(monkeypatch):
    """A broker outage after the tick commit loses one line, never the committed tick."""
    from app.api import tasks

    vault_id = uuid4()
    family_tick._queue_voice_event(vault_id, uuid4())

    def boom(*_a, **_k):
        raise RuntimeError("broker down")

    monkeypatch.setattr(tasks.generate_social_voice_line, "send", boom)

    tasks.dispatch_pending_voice_lines(vault_id)

    assert family_tick.drain_pending_voice_events(vault_id) == []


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
