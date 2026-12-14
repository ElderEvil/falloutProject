"""Tier 3 voice lines: gating, generation, enqueue, actor behavior, and the read surface."""

from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from pydantic_ai.exceptions import ModelHTTPError
from sqlalchemy import event

from app import crud
from app.core.config import settings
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
    yield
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


async def test_provider_error_returns_none(async_session, vault, dweller, dweller_2, monkeypatch):
    _gate(monkeypatch, enabled=True)
    fake, _ = _fake_run(ModelHTTPError(status_code=500, model_name="dweller-ai-test"))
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

def test_should_enqueue_gate():
    """The pure gate: dark flag, kind allowlist and a real kind all needed."""
    assert not family_tick._should_enqueue_voice_line(None)
    with pytest.MonkeyPatch().context() as mp:
        mp.setattr(settings, "SOCIAL_VOICE_LINES_ENABLED", False)
        assert not family_tick._should_enqueue_voice_line("bonding")
    with pytest.MonkeyPatch().context() as mp:
        mp.setattr(settings, "SOCIAL_VOICE_LINES_ENABLED", True)
        mp.setattr(settings, "SOCIAL_VOICE_KINDS", ["romance", "feud"])
        assert not family_tick._should_enqueue_voice_line("bonding")
        assert not family_tick._should_enqueue_voice_line(None)
        assert family_tick._should_enqueue_voice_line("romance")


async def test_allowable_kind_fires_enqueue(async_session, vault, monkeypatch):
    _gate(monkeypatch, enabled=True)
    d1 = await _create_dweller(async_session, vault)
    d2 = await _create_dweller(async_session, vault, first_name="Jane")
    rel = await RelationshipService.get_or_create_relationship(async_session, d1.id, d2.id)
    rel.affinity = 50
    async_session.add(rel)
    await async_session.commit()

    sent: list[UUID] = []
    monkeypatch.setattr(family_tick, "_enqueue_voice_line", lambda eid: sent.append(eid))
    last_events = {}
    await family_tick.record_ambient_events(
        async_session,
        vault.id,
        [(d1.id, d2.id, 2, rel)],
        last_events,
        {d1.id: d1, d2.id: d2},
    )

    pair = canonical_pair(d1.id, d2.id)
    assert sent == [last_events[pair].id]


async def test_flag_off_skips_enqueue(async_session, vault, monkeypatch):
    _gate(monkeypatch, enabled=False)
    d1 = await _create_dweller(async_session, vault)
    d2 = await _create_dweller(async_session, vault, first_name="Jane")
    rel = await RelationshipService.get_or_create_relationship(async_session, d1.id, d2.id)
    rel.affinity = 50
    async_session.add(rel)
    await async_session.commit()

    sent: list[UUID] = []
    monkeypatch.setattr(family_tick, "_enqueue_voice_line", lambda eid: sent.append(eid))
    await family_tick.record_ambient_events(
        async_session,
        vault.id,
        [(d1.id, d2.id, 2, rel)],
        {},
        {d1.id: d1, d2.id: d2},
    )

    assert sent == []


async def test_silent_kind_skips_enqueue(async_session, vault, monkeypatch):
    """awkward is not in the default allowlist, so the writer never enqueues for it."""
    _gate(monkeypatch, enabled=True)
    d1 = await _create_dweller(async_session, vault)
    d2 = await _create_dweller(async_session, vault, first_name="Jane")
    rel = await RelationshipService.get_or_create_relationship(async_session, d1.id, d2.id)
    rel.affinity = 0
    async_session.add(rel)
    await async_session.commit()

    sent: list[UUID] = []
    monkeypatch.setattr(family_tick, "_enqueue_voice_line", lambda eid: sent.append(eid))
    await family_tick.record_ambient_events(
        async_session,
        vault.id,
        [(d1.id, d2.id, -2, rel)],
        {},
        {d1.id: d1, d2.id: d2},
    )

    assert sent == []


def test_enqueue_waits_for_the_vault_commit(monkeypatch):
    """The row is committed only at the end of the vault tick, so the enqueue must be delayed.

    An immediate consumer reads a row that does not exist yet and silently skips the line;
    the delay lets the tick commit land first.
    """
    from app.api import tasks

    calls: list[dict] = []

    class _Actor:
        def send_with_options(self, *, args, delay):
            calls.append({"args": args, "delay": delay})

    monkeypatch.setattr(tasks, "generate_social_voice_line", _Actor())
    event_id = uuid4()

    family_tick._enqueue_voice_line(event_id)

    assert calls == [{"args": (str(event_id),), "delay": 5000}]
    assert calls[0]["delay"] >= 3000, "delay must exceed typical vault tick duration"


# ── T3: the actor ──────────────────────────────────────────────────────────

async def _seed_event(session, vault, d1, d2, *, kind="bonding", voice_line=None) -> SocialEvent:
    event = SocialEvent(vault_id=vault.id, dweller_1_id=d1.id, dweller_2_id=d2.id, kind=kind, delta=2, affinity_after=50)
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


async def test_actor_stores_the_line_and_publishes(async_session, vault, dweller, dweller_2, monkeypatch):
    from app.api import tasks

    _gate(monkeypatch, enabled=True)
    fake, _ = _fake_run("Bunks of a feather.")
    monkeypatch.setattr("app.services.dweller_ai_service.milestone_line_agent.run", fake)
    event = await _seed_event(async_session, vault, dweller, dweller_2)
    published: list = []

    async def publish(vault_key, topic, payload):
        published.append((vault_key, topic, payload))

    monkeypatch.setattr(tasks.sse_manager, "publish", publish)

    await tasks._run_generate_social_voice_line(async_session, event.id)

    await async_session.refresh(event)
    assert event.voice_line == "Bunks of a feather."
    assert published
    assert published[0][1] == "game_ticks"
    assert published[0][2]["type"] == "voice_line"
    assert published[0][2]["line"] == "Bunks of a feather."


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


# ── T4: read path ──────────────────────────────────────────────────────────

def mock_return(value):
    from unittest.mock import AsyncMock

    return AsyncMock(return_value=value)


def _stub_dweller(room_id, charisma=10):
    """A bare read-path dweller: only the fields the progress reader touches."""
    return SimpleNamespace(
        id=uuid4(),
        room_id=room_id,
        level=5,
        happiness=60,
        gender="male",
        age_group="ADULT",
        visual_attributes={"race": "human"},
        charisma=charisma,
        strength=5,
        perception=5,
        endurance=5,
        intelligence=5,
        agility=5,
        luck=5,
    )


async def test_read_reports_voice_line_when_present(async_session, monkeypatch):
    """ambient_line follows the newest journal row's voice_line."""
    from app.services.relationship_service import RelationshipService

    room = uuid4()
    d1 = _stub_dweller(room)
    d2 = _stub_dweller(room)
    rel = Relationship(dweller_1_id=d1.id, dweller_2_id=d2.id, affinity=40)
    monkeypatch.setattr(relationship_crud, "get_by_vault", mock_return([rel]))
    monkeypatch.setattr(crud.dweller, "get_living_quarters_dwellers", mock_return([d1, d2]))
    monkeypatch.setattr(crud.dweller, "get_by_ids_in_vault", mock_return([d1, d2]))
    monkeypatch.setattr(
        social_event_crud,
        "get_latest_by_vault",
        mock_return({canonical_pair(d1.id, d2.id): SimpleNamespace(kind="bonding",
                                                                  created_at=None,
                                                                  voice_line="Bunks of a feather.")}),
    )

    progress = await RelationshipService.get_vault_relationships_with_progress(async_session, uuid4())

    assert progress[0].ambient_line == "Bunks of a feather."
    assert progress[0].ambient_last_kind == "bonding"


async def test_read_reports_null_when_no_line(async_session, monkeypatch):
    """A journal row without a voice_line surfaces ambient_line None."""
    from app.services.relationship_service import RelationshipService

    room = uuid4()
    d1 = _stub_dweller(room)
    d2 = _stub_dweller(room)
    rel = Relationship(dweller_1_id=d1.id, dweller_2_id=d2.id, affinity=40)
    monkeypatch.setattr(relationship_crud, "get_by_vault", mock_return([rel]))
    monkeypatch.setattr(crud.dweller, "get_living_quarters_dwellers", mock_return([d1, d2]))
    monkeypatch.setattr(crud.dweller, "get_by_ids_in_vault", mock_return([d1, d2]))
    monkeypatch.setattr(social_event_crud, "get_latest_by_vault", mock_return({}))

    progress = await RelationshipService.get_vault_relationships_with_progress(async_session, uuid4())

    assert progress[0].ambient_line is None
