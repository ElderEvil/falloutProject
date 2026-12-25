"""An upgraded vault door weakens an attack and keeps it outside while defenders gather."""

from datetime import timedelta

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, IncidentType
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.models.incident import Incident
from app.models.room import Room
from app.models.vault import Vault
from app.services.combat import incident_spawning
from app.services.combat.incident_service import incident_service
from app.services.game_loop_service import game_loop_service
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.test_services._hazard_team_helpers import empty_room
from app.utils.time import utcnow

ROLLED = 5
HOLD = game_config.incident.door_hold_seconds_per_tier


async def _attack(
    session: AsyncSession,
    vault: Vault,
    monkeypatch: pytest.MonkeyPatch,
    *,
    tier: int,
    kind: IncidentType = IncidentType.RAIDER_ATTACK,
    room_name: str = "Vault Door",
    rolled: int = ROLLED,
) -> Incident:
    room = await empty_room(session, vault.id, name=room_name, x=0)
    room.coordinate_y = 0
    room.tier = tier
    session.add(room)
    await session.commit()
    monkeypatch.setattr(incident_spawning.random, "randint", lambda *_: rolled)
    incident = await incident_spawning.spawn_incident(session, vault.id, kind, target_room_id=room.id)
    assert incident is not None
    return incident


async def _dweller(session: AsyncSession, vault: Vault, room: Room | None = None) -> Dweller:
    data = create_fake_dweller() | {
        "health": 1000,
        "max_health": 1000,
        "age_group": AgeGroupEnum.ADULT,
        "status": DwellerStatusEnum.IDLE,
    }
    dweller = Dweller(**data, vault_id=vault.id, room_id=room.id if room else None)
    session.add(dweller)
    await session.commit()
    return dweller


@pytest.mark.parametrize(("tier", "difficulty", "hold"), [(1, 5, 0), (2, 4, HOLD), (3, 3, 2 * HOLD)])
async def test_each_door_upgrade_weakens_and_delays_the_attack(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch, tier: int, difficulty: int, hold: int
) -> None:
    raid = await _attack(async_session, vault, monkeypatch, tier=tier)
    assert raid.difficulty == difficulty
    assert hold - 2 <= raid.hold_seconds() <= hold


@pytest.mark.parametrize(
    ("kind", "room_name"),
    [(IncidentType.RADROACH_INFESTATION, "Vault Door"), (IncidentType.RAIDER_ATTACK, "Diner")],
)
async def test_the_door_only_stops_what_comes_through_it(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch, kind: IncidentType, room_name: str
) -> None:
    incident = await _attack(async_session, vault, monkeypatch, tier=3, kind=kind, room_name=room_name)
    assert (incident.difficulty, incident.hold_seconds()) == (ROLLED, 0)


async def test_a_strong_door_never_erases_an_attack(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert (await _attack(async_session, vault, monkeypatch, tier=3, rolled=1)).difficulty == 1


async def test_defenders_take_their_places_before_the_fight_starts(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    raid = await _attack(async_session, vault, monkeypatch, tier=2)
    defender = await _dweller(async_session, vault)

    listed = await incident_service.get_active_incident_list(async_session, vault.id)
    assert listed.incident_count == 1
    assert await incident_service.assign_responders(async_session, raid, [defender.id]) == [defender.id]
    assert (await incident_service.process_incident(async_session, raid, 2)).skipped

    raid.start_time = utcnow() - timedelta(seconds=1)
    async_session.add(raid)
    await async_session.commit()
    assert not (await incident_service.process_incident(async_session, raid, 2)).skipped


async def test_pausing_stops_the_countdown(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    raid = await _attack(async_session, vault, monkeypatch, tier=3)
    raid.created_at = utcnow() - timedelta(seconds=20)
    raid.start_time = utcnow() + timedelta(seconds=10)
    async_session.add(raid)
    state = await game_loop_service.pause_vault(async_session, vault.id)
    state.paused_at = utcnow() - timedelta(seconds=8)
    async_session.add(state)
    await async_session.commit()

    await game_loop_service.resume_vault(async_session, vault.id)
    await async_session.refresh(raid)

    # Ten seconds were left on the clock now, eighteen when the pause began.
    assert 17 <= raid.hold_seconds() <= 18


async def test_the_warning_says_how_long_the_door_holds(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    raid = await _attack(async_session, vault, monkeypatch, tier=2)
    events = await crud.incident_crud.get_recent_events(async_session, raid.id)
    assert "The vault door holds for" in events[0].message


async def test_the_vault_status_says_when_the_pause_began(async_session: AsyncSession, vault: Vault) -> None:
    state = await game_loop_service.pause_vault(async_session, vault.id)
    assert (await game_loop_service.get_vault_status(async_session, vault.id))["paused_at"] == state.paused_at
    await game_loop_service.resume_vault(async_session, vault.id)
    assert (await game_loop_service.get_vault_status(async_session, vault.id))["paused_at"] is None
