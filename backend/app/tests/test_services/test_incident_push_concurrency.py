"""Pushes, demolitions and finished fights against real PostgreSQL locks and foreign keys."""

import asyncio
from datetime import timedelta
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core import db_locks
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, IncidentStatus, IncidentType
from app.models.dweller import Dweller
from app.models.incident import Incident
from app.models.vault import Vault
from app.schemas.user import UserCreate
from app.services.combat.incident_service import incident_service
from app.services.room_service import room_service
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.factory.vaults import create_fake_vault
from app.tests.test_services._hazard_team_helpers import empty_room
from app.utils.exceptions import ResourceConflictException, VaultOperationException
from app.utils.time import utcnow

pytest_plugins = ["app.tests.test_alembic._support"]

pytestmark = pytest.mark.integration


@pytest_asyncio.fixture
async def raid(live_pg_engine):
    """Raiders at a guarded door for a minute, one helper sent from the garden, a defended diner next."""
    maker = async_sessionmaker(live_pg_engine, class_=AsyncSession, expire_on_commit=False)
    name = f"push-{uuid4().hex[:8]}"
    async with maker() as session:
        user = await crud.user.create(
            session, obj_in=UserCreate(username=name, email=f"{name}@example.com", password="secret-password-123")
        )
        vault = Vault(**create_fake_vault(), user_id=user.id)
        session.add(vault)
        await session.commit()
        rooms = {}
        for room_name, x, y in (("Vault Door", 0, 0), ("Diner", 3, 1), ("Garden", 3, 2)):
            room = await empty_room(session, vault.id, name=room_name, x=x)
            room.coordinate_y = y
            rooms[room_name] = room
        people = {}
        for room_name, count in (("Vault Door", 2), ("Diner", 2), ("Garden", 1)):
            people[room_name] = [
                Dweller(
                    **create_fake_dweller()
                    | {
                        "health": 1000,
                        "max_health": 1000,
                        "strength": 1,
                        "age_group": AgeGroupEnum.ADULT,
                        "status": DwellerStatusEnum.IDLE,
                    },
                    vault_id=vault.id,
                    room_id=rooms[room_name].id,
                )
                for _ in range(count)
            ]
            session.add_all(people[room_name])
        await session.commit()
        incident = await crud.incident_crud.create(
            session,
            vault_id=vault.id,
            room_id=rooms["Vault Door"].id,
            incident_type=IncidentType.RAIDER_ATTACK,
            difficulty=10,
        )
        incident.start_time = utcnow() - timedelta(seconds=60)
        await session.commit()
        helper = people["Garden"][0]
        await incident_service.assign_responders(session, incident, [helper.id])
        ids = {
            "maker": maker,
            "vault": vault.id,
            "raid": incident.id,
            "helper": helper.id,
            **{room_name: room.id for room_name, room in rooms.items()},
        }
    yield ids
    async with maker() as session:
        for table in ("incident", "notification", "team", "room", "dweller"):
            await session.execute(text(f"DELETE FROM {table} WHERE vault_id = :id"), {"id": vault.id})  # ruff: ignore[suspicious-sql-string-construction]
        await session.execute(text("DELETE FROM vault WHERE id = :id"), {"id": vault.id})
        await session.execute(text('DELETE FROM "user" WHERE id = :id'), {"id": user.id})
        await session.commit()


async def _round(raid: dict) -> None:
    async with raid["maker"]() as session:
        incident = await crud.incident_crud.get(session, raid["raid"])
        await incident_service.process_incident(session, incident, 2)


async def _state(raid: dict) -> tuple[Incident | None, Dweller]:
    async with raid["maker"]() as session:
        return await crud.incident_crud.get(session, raid["raid"]), await crud.dweller.get(session, raid["helper"])


async def test_two_ticks_at_once_move_the_group_one_room(raid: dict) -> None:
    await asyncio.gather(_round(raid), _round(raid))
    stored, helper = await _state(raid)
    assert (stored.room_id, stored.spread_count, helper.room_id) == (raid["Diner"], 1, raid["Diner"])


async def test_a_room_cannot_go_while_attackers_are_moving_or_in_it(raid: dict) -> None:
    async with raid["maker"]() as mover, raid["maker"]() as builder:
        assert await db_locks.try_advisory_xact_lock(mover, f"incident-spawn:{raid['vault']}")
        with pytest.raises(ResourceConflictException):
            await room_service.destroy_room(builder, raid["Diner"])
        await builder.rollback()
        await mover.rollback()
    await _round(raid)
    async with raid["maker"]() as builder:
        with pytest.raises(VaultOperationException, match="Resolve the incident"):
            await room_service.destroy_room(builder, raid["Diner"])
    stored, _ = await _state(raid)
    assert stored.room_id == raid["Diner"]


async def test_demolishing_after_the_fight_keeps_its_loot_and_team(raid: dict) -> None:
    await _round(raid)
    async with raid["maker"]() as session:
        incident = await crud.incident_crud.get(session, raid["raid"])
        incident.status = IncidentStatus.RESOLVED
        incident.unclaimed_loot = [{"name": "Pistol"}]
        session.add(incident)
        await session.commit()
        await room_service.destroy_room(session, raid["Diner"])
    stored, _ = await _state(raid)
    assert (stored.room_id, stored.unclaimed_loot) == (raid["Vault Door"], [{"name": "Pistol"}])
    async with raid["maker"]() as session:
        [member] = await crud.team_crud.get_incident_team(session, raid["raid"], raid["vault"])
        assert (member.dweller_id, member.origin_room_id) == (raid["helper"], raid["Garden"])
