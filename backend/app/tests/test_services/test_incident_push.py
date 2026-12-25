"""Door attackers push through the vault as one group instead of ending at the door."""

from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import event, update
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, IncidentStatus, IncidentType, RoomTypeEnum
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.models.incident import Incident
from app.models.room import Room
from app.models.vault import Vault
from app.services.combat import incident_publishing, incident_round, incident_spawning
from app.services.combat.incident_service import incident_service
from app.services.room_service import room_service
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.test_services._hazard_team_helpers import empty_room
from app.utils.exceptions import VaultOperationException
from app.utils.time import utcnow


async def _room(session: AsyncSession, vault: Vault, name: str, x: int, y: int = 0, category=None) -> Room:
    room = await empty_room(session, vault.id, name=name, x=x)
    room.coordinate_y = y
    if category:
        room.category = category
    session.add(room)
    await session.commit()
    return room


async def _guards(session: AsyncSession, room: Room, count: int) -> list[Dweller]:
    guards = []
    for _ in range(count):
        data = create_fake_dweller() | {
            "health": 1000,
            "max_health": 1000,
            "strength": 1,
            "age_group": AgeGroupEnum.ADULT,
            "status": DwellerStatusEnum.IDLE,
        }
        dweller = Dweller(**data, vault_id=room.vault_id, room_id=room.id)
        session.add(dweller)
        guards.append(dweller)
    await session.commit()
    return guards


async def _raid(
    session: AsyncSession, room: Room, *, age: int, kind: IncidentType = IncidentType.RAIDER_ATTACK
) -> Incident:
    incident = await crud.incident_crud.create(
        session, vault_id=room.vault_id, room_id=room.id, incident_type=kind, difficulty=10
    )
    incident.start_time = utcnow() - timedelta(seconds=age)
    incident.combat_progress = 3.5
    incident.enemies_defeated = 3
    session.add(incident)
    await session.commit()
    return incident


@pytest.mark.asyncio
async def test_a_contested_group_breaks_through_with_its_losses(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    await _guards(async_session, door, 2)
    await _guards(async_session, diner, 2)
    raid = await _raid(async_session, door, age=game_config.incident.door_push_seconds + 1)
    publish = AsyncMock()
    monkeypatch.setattr(incident_publishing, "publish_sse", publish)

    await incident_service.process_incident(async_session, raid, 2)
    await async_session.refresh(raid)

    assert raid.room_id == diner.id
    assert raid.rooms_affected == [str(door.id), str(diner.id)]
    assert (raid.enemies_defeated, raid.combat_progress, raid.difficulty) == (3, 3.5, 10)
    assert [i.id for i in await crud.incident_crud.get_active_by_vault(async_session, vault.id)] == [raid.id]
    publish.assert_awaited_once_with(raid, "incident_spreading", room_name="Diner")

    # Its defenders get the same time before the next push.
    await incident_service.process_incident(async_session, raid, 2)
    await async_session.refresh(raid)
    assert raid.room_id == diner.id
    assert raid.combat_progress > 3.5


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("age", "next_guards", "kind", "pushes"),
    [
        (5, 2, IncidentType.RAIDER_ATTACK, 0),  # defenders still have their time
        (60, 1, IncidentType.RAIDER_ATTACK, 0),  # never into a room that cannot hold
        (60, 2, IncidentType.DEATHCLAW_ATTACK, 0),
        (60, 2, IncidentType.RAIDER_ATTACK, 2),  # already as deep as it may go
    ],
)
async def test_a_contested_group_holds_its_room(
    async_session: AsyncSession, vault: Vault, age: int, next_guards: int, kind: IncidentType, pushes: int
) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    await _guards(async_session, door, 2)
    await _guards(async_session, diner, next_guards)
    raid = await _raid(async_session, door, age=age, kind=kind)
    raid.spread_count = pushes

    await incident_service.process_incident(async_session, raid, 2)

    assert raid.room_id == door.id


@pytest.mark.asyncio
async def test_an_unopposed_group_takes_two_rooms_and_then_wins(async_session: AsyncSession, vault: Vault) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    await _room(async_session, vault, "Diner", 0, y=1)
    await _room(async_session, vault, "Garden", 0, y=2)
    await _room(async_session, vault, "Water", 0, y=3)
    raid = await _raid(async_session, door, age=game_config.incident.response_grace_seconds + 1)

    for pushes in (1, 2):
        await incident_service.process_incident(async_session, raid, 2)
        await async_session.refresh(raid)
        assert (raid.spread_count, raid.status) == (pushes, IncidentStatus.SPREADING)
        await incident_service.process_incident(async_session, raid, 2)
        assert raid.spread_count == pushes  # a full window per room
        raid.last_spread_time = utcnow() - timedelta(seconds=raid.duration)
        async_session.add(raid)
        await async_session.commit()

    await incident_service.process_incident(async_session, raid, 2)
    assert raid.status == IncidentStatus.FAILED


@pytest.mark.asyncio
async def test_helpers_follow_the_group_and_still_know_their_posting(async_session: AsyncSession, vault: Vault) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    garden = await _room(async_session, vault, "Garden", 0, y=2)
    await _guards(async_session, diner, 2)
    resident, *_ = await _guards(async_session, door, 1)
    helper, *_ = await _guards(async_session, garden, 1)
    raid = await _raid(async_session, door, age=60)
    await incident_service.assign_responders(async_session, raid, [helper.id])

    await incident_service.process_incident(async_session, raid, 2)

    await async_session.refresh(helper)
    await async_session.refresh(resident)
    assert (helper.room_id, resident.room_id) == (diner.id, door.id)
    [member] = await crud.team_crud.get_incident_team(async_session, raid.id, vault.id)
    assert member.origin_room_id == garden.id


@pytest.mark.asyncio
async def test_a_push_respects_a_posting_the_player_just_changed(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    garden = await _room(async_session, vault, "Garden", 0, y=2)
    await _guards(async_session, diner, 2)
    await _guards(async_session, door, 1)
    helper, *_ = await _guards(async_session, garden, 1)
    raid = await _raid(async_session, door, age=60)
    await incident_service.assign_responders(async_session, raid, [helper.id])
    read_team = crud.team_crud.get_incident_team

    async def read_then_player_moves(*args):
        team = await read_team(*args)
        await async_session.execute(
            update(Dweller)
            .where(Dweller.id == helper.id)
            .values(room_id=garden.id)
            .execution_options(synchronize_session=False)
        )
        return team

    monkeypatch.setattr(crud.team_crud, "get_incident_team", read_then_player_moves)
    await incident_spawning.push_incident(async_session, raid, contested=True)
    await async_session.commit()

    await async_session.refresh(helper)
    assert (raid.room_id, helper.room_id) == (diner.id, garden.id)


@pytest.mark.asyncio
async def test_a_failed_push_leaves_the_fight_where_it_was(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    garden = await _room(async_session, vault, "Garden", 0, y=2)
    await _guards(async_session, diner, 2)
    helper, *_ = await _guards(async_session, garden, 1)
    raid = await _raid(async_session, door, age=60)
    await incident_service.assign_responders(async_session, raid, [helper.id])
    raid_id, helper_id, door_id = raid.id, helper.id, door.id
    publish = AsyncMock()
    monkeypatch.setattr(incident_publishing, "publish_sse", publish)

    helper_moved = False

    def fail_incident_write(_conn, _cursor, statement, *_args):
        nonlocal helper_moved
        helper_moved = helper_moved or statement.startswith("UPDATE dweller ")
        if statement.startswith("UPDATE incident "):
            raise RuntimeError("database down")

    connection = (await async_session.connection()).sync_connection
    event.listen(connection, "before_cursor_execute", fail_incident_write)
    try:
        with pytest.raises(RuntimeError, match="database down"):
            await incident_service.process_incident(async_session, raid, 2)
    finally:
        event.remove(connection, "before_cursor_execute", fail_incident_write)
    assert helper_moved
    await async_session.rollback()

    stored = await crud.incident_crud.get(async_session, raid_id)
    await async_session.refresh(stored)
    moved = await crud.dweller.get(async_session, helper_id)
    await async_session.refresh(moved)
    assert (stored.room_id, stored.spread_count, moved.room_id) == (door_id, 0, door_id)
    publish.assert_not_awaited()


@pytest.mark.asyncio
async def test_rooms_ahead_lead_deeper_and_skip_lifts_and_arenas(async_session: AsyncSession, vault: Vault) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    await _room(async_session, vault, "Elevator", 6)
    await _room(async_session, vault, "Arena", 7, category=RoomTypeEnum.ARENA)
    living = await _room(async_session, vault, "Living room", 13)
    far = await _room(async_session, vault, "Storage", 16)
    power = await _room(async_session, vault, "Power", 3, y=1)
    corner = await _room(async_session, vault, "Corner", 0, y=1)
    gym = await _room(async_session, vault, "Gym", 7, y=1)
    rooms = await crud.room.get_all_by_vault(async_session, vault.id)

    def names(room: Room) -> list[str]:
        return [ahead.name for ahead in incident_spawning.rooms_ahead(rooms, room)]

    assert names(door) == [living.name, power.name, gym.name]
    assert names(living) == [far.name, door.name, power.name, gym.name]
    assert names(far) == []
    assert names(power) == [corner.name, gym.name]


@pytest.mark.asyncio
async def test_the_rooms_the_group_left_behind_share_the_experience(async_session: AsyncSession, vault: Vault) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    guards = await _guards(async_session, door, 3)
    cooks = await _guards(async_session, diner, 2)
    fallen = guards.pop()
    raid = await _raid(async_session, diner, age=60)
    raid.rooms_affected = [str(door.id), str(diner.id)]
    raid.spread_count = game_config.incident.door_push_count
    raid.combat_progress = raid.difficulty * 2
    fallen.health = 0
    async_session.add_all([raid, fallen])
    await crud.incident_participant_crud.record(async_session, raid.id, [guard.id for guard in (*guards, fallen)])
    await async_session.commit()
    before = {dweller.id: dweller.experience for dweller in (*guards, *cooks, fallen)}

    await incident_service.process_incident(async_session, raid, 2)

    assert raid.status == IncidentStatus.RESOLVED
    gained = {}
    for dweller in (*guards, *cooks, fallen):
        await async_session.refresh(dweller)
        gained[dweller.id] = dweller.experience - before[dweller.id]
    assert all(gained[dweller.id] for dweller in (*guards, *cooks))
    assert fallen.experience == before[fallen.id]


@pytest.mark.asyncio
async def test_a_busy_vault_delays_an_unopposed_group_instead_of_losing(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    await _room(async_session, vault, "Diner", 0, y=1)
    raid = await _raid(async_session, door, age=game_config.incident.response_grace_seconds + 1)
    monkeypatch.setattr("app.core.db_locks.try_advisory_xact_lock", AsyncMock(return_value=False))

    await incident_service.process_incident(async_session, raid, 2)

    assert (raid.status, raid.room_id) == (IncidentStatus.ACTIVE, door.id)


@pytest.mark.asyncio
async def test_a_helper_who_just_arrived_stops_the_unopposed_push(async_session: AsyncSession, vault: Vault) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    await _room(async_session, vault, "Diner", 0, y=1)
    raid = await _raid(async_session, door, age=game_config.incident.response_grace_seconds + 1)
    await _guards(async_session, door, 1)

    result = await incident_round.no_defender_outcome(async_session, raid)

    assert result.no_defenders
    assert (raid.status, raid.room_id) == (IncidentStatus.ACTIVE, door.id)


@pytest.mark.asyncio
@pytest.mark.parametrize(("since_move", "rooms_taken"), [(30, 2), (61, 3)])
async def test_an_emptied_room_gets_its_own_window(
    async_session: AsyncSession, vault: Vault, since_move: int, rooms_taken: int
) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    await _room(async_session, vault, "Garden", 0, y=2)
    raid = await _raid(async_session, diner, age=since_move + 20)
    raid.rooms_affected = [str(door.id), str(diner.id)]
    raid.spread_count = 1
    raid.last_spread_time = utcnow() - timedelta(seconds=since_move)
    async_session.add(raid)
    await async_session.commit()

    await incident_service.process_incident(async_session, raid, 2)

    assert len(raid.rooms_affected) == rooms_taken


@pytest.mark.asyncio
async def test_a_room_the_fight_moved_into_cannot_be_demolished(async_session: AsyncSession, vault: Vault) -> None:
    door = await _room(async_session, vault, "Vault Door", 0)
    diner = await _room(async_session, vault, "Diner", 0, y=1)
    await _guards(async_session, diner, 2)
    raid = await _raid(async_session, door, age=60)
    await _guards(async_session, door, 1)
    await incident_service.process_incident(async_session, raid, 2)
    assert raid.room_id == diner.id
    raid_id, diner_id = raid.id, diner.id

    with pytest.raises(VaultOperationException, match="Resolve the incident"):
        await room_service.destroy_room(async_session, diner_id)

    assert (await crud.incident_crud.get(async_session, raid_id)).room_id == diner_id
