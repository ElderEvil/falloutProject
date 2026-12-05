"""Incident spreading escalates once per duration, not once per 2s round.

`process_incident` runs every 2s, so the spread gate has to measure the current escalation
window rather than total elapsed time: with total elapsed, the first spread left the gate
permanently open and the incident spread every round until it ran out of rooms and failed
within a fraction of a second instead of at ``response_grace_seconds + duration * max_spread_count``.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import IncidentStatus, IncidentType
from app.core.game_config import game_config
from app.models.incident import Incident
from app.models.vault import Vault
from app.services.combat.incident_service import incident_service
from app.services.game_loop_service import game_loop_service
from app.tests.test_services._hazard_team_helpers import empty_room, raise_incident
from app.utils.time import utcnow


class Clock:
    """The incident clock, advanced one 2s round at a time."""

    def __init__(self) -> None:
        self.now: datetime = utcnow()

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: int) -> None:
        self.now += timedelta(seconds=seconds)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    """Drive incidents without waiting on wall time; only the spread path reads these clocks."""
    frozen = Clock()
    monkeypatch.setattr("app.models.incident.utcnow", frozen)
    monkeypatch.setattr("app.services.combat.incident_round.utcnow", frozen)
    return frozen


async def _rounds(session: AsyncSession, clock: Clock, incident, rounds: int) -> None:
    for _ in range(rounds):
        clock.advance(2)
        await incident_service.process_incident(session, incident, 2)


async def _rooms_with_incidents(session: AsyncSession, vault_id: UUID) -> set[UUID]:
    return {row.room_id for row in await crud.incident_crud.get_active_by_vault(session, vault_id)}


def _stamped(incident, clock: Clock) -> bool:
    return incident.last_spread_time is not None and abs((clock.now - incident.last_spread_time).total_seconds()) < 1


async def _incident(session: AsyncSession, clock: Clock, room) -> Incident:
    """A fresh incident spawned on the test clock, so each window lands on an exact round."""
    incident = await raise_incident(session, room, IncidentType.RADROACH_INFESTATION)
    incident.start_time = clock.now
    session.add(incident)
    await session.commit()
    return incident


@pytest.mark.asyncio
async def test_incident_spreads_once_per_duration_and_fails_after_the_last_window(
    async_session: AsyncSession, vault: Vault, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(game_config.incident, "max_spread_count", 2)
    monkeypatch.setattr(game_config.incident, "response_grace_seconds", 0)
    source = await empty_room(async_session, vault.id, name="Source", x=7)
    await empty_room(async_session, vault.id, name="Neighbour 8", x=8)
    await empty_room(async_session, vault.id, name="Neighbour 9", x=9)
    incident = await _incident(async_session, clock, source)
    duration = incident.duration

    spreads_at: list[int] = []
    failed_at: int | None = None
    for round_index in range(1, 4 * duration):  # 2s rounds, well past the failure window
        clock.advance(2)
        await incident_service.process_incident(async_session, incident, 2)
        await async_session.refresh(incident)
        if incident.spread_count > len(spreads_at):
            spreads_at.append(round_index * 2)
            assert _stamped(incident, clock)
        if incident.status == IncidentStatus.FAILED:
            failed_at = round_index * 2
            break

    assert spreads_at == [duration, 2 * duration]
    assert failed_at == duration * 3  # duration * (1 + max_spread_count)


@pytest.mark.asyncio
async def test_shipped_defaults_spread_from_the_grace_deadline_and_fail_at_three_hundred(
    async_session: AsyncSession, vault: Vault, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Pin the documented total to the engine at the config the game ships (grace 120, duration 60, cap 3).

    The first escalation window opens when the 120s response grace expires, so spreads land at 120/180/240 and the
    incident fails one window later, at 300s. Every spread also has to land on the incident's ledger, which a bare
    JSONB column silently dropped.
    """
    monkeypatch.setattr(game_config.incident, "response_grace_seconds", 120)
    monkeypatch.setattr(game_config.incident, "spread_duration", 60)
    monkeypatch.setattr(game_config.incident, "max_spread_count", 3)
    source = await empty_room(async_session, vault.id, name="Source", x=20)
    neighbours = [await empty_room(async_session, vault.id, name=f"Neighbour {x}", x=x) for x in (19, 21, 22)]
    incident = await _incident(async_session, clock, source)
    assert incident.duration == 60

    spreads_at: list[int] = []
    failed_at: int | None = None
    for round_index in range(1, 200):  # 2s rounds, well past the 300s failure window
        clock.advance(2)
        await incident_service.process_incident(async_session, incident, 2)
        await async_session.refresh(incident)
        if incident.spread_count > len(spreads_at):
            spreads_at.append(round_index * 2)
            assert _stamped(incident, clock)
        if incident.status == IncidentStatus.FAILED:
            failed_at = round_index * 2
            break

    assert spreads_at == [120, 180, 240]
    assert failed_at == 300
    assert sorted(incident.rooms_affected) == sorted([str(source.id), *(str(room.id) for room in neighbours)])


@pytest.mark.asyncio
async def test_no_spread_before_the_spread_window_closes(
    async_session: AsyncSession, vault: Vault, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(game_config.incident, "max_spread_count", 1)
    monkeypatch.setattr(game_config.incident, "response_grace_seconds", 0)
    source = await empty_room(async_session, vault.id, name="Source", x=7)
    await empty_room(async_session, vault.id, name="Neighbour", x=8)
    incident = await _incident(async_session, clock, source)

    await _rounds(async_session, clock, incident, incident.duration // 2 - 1)

    assert incident.spread_count == 0
    assert incident.status == IncidentStatus.ACTIVE
    assert await _rooms_with_incidents(async_session, vault.id) == {source.id}


@pytest.mark.asyncio
async def test_incident_with_nowhere_to_spread_fails_when_the_window_closes(
    async_session: AsyncSession, vault: Vault, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Cap reached or no adjacent room: the incident still clears, but only once the window is up."""
    monkeypatch.setattr(game_config.incident, "max_spread_count", 2)
    monkeypatch.setattr(game_config.incident, "response_grace_seconds", 0)
    source = await empty_room(async_session, vault.id, name="Source", x=7)
    incident = await _incident(async_session, clock, source)

    await _rounds(async_session, clock, incident, incident.duration // 2 - 1)
    assert incident.status == IncidentStatus.ACTIVE

    await _rounds(async_session, clock, incident, 1)
    assert incident.status == IncidentStatus.FAILED
    assert incident.spread_count == 0


@pytest.mark.asyncio
async def test_pause_resume_preserves_the_remaining_spread_window(async_session: AsyncSession, room_in_vault) -> None:
    """Pause shifts every incident clock, so a spread window keeps its remaining time and does not expire on resume."""
    incident = await crud.incident_crud.create(
        async_session,
        vault_id=room_in_vault.vault_id,
        room_id=room_in_vault.id,
        incident_type=IncidentType.FIRE,
        difficulty=1,
    )
    state = await game_loop_service.pause_vault(async_session, room_in_vault.vault_id)
    state.paused_at = utcnow() - timedelta(minutes=10)
    incident.start_time = state.paused_at - timedelta(minutes=5)
    incident.last_spread_time = state.paused_at - timedelta(seconds=30)
    async_session.add_all([state, incident])
    await async_session.commit()

    await game_loop_service.resume_vault(async_session, room_in_vault.vault_id)
    await async_session.refresh(incident)

    assert incident.time_since_spread() == pytest.approx(30, abs=2)


@pytest.mark.asyncio
async def test_contained_incident_clears_without_spreading(
    async_session: AsyncSession, vault: Vault, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(game_config.incident, "max_spread_count", 2)
    monkeypatch.setattr(game_config.incident, "response_grace_seconds", 0)
    source = await empty_room(async_session, vault.id, name="Source", x=7)
    await empty_room(async_session, vault.id, name="Neighbour", x=8)
    incident = await _incident(async_session, clock, source)
    incident.resolve(success=True)
    async_session.add(incident)
    await async_session.commit()

    await _rounds(async_session, clock, incident, incident.duration // 2)

    assert incident.status == IncidentStatus.RESOLVED
    assert incident.spread_count == 0
    assert await _rooms_with_incidents(async_session, vault.id) == set()
