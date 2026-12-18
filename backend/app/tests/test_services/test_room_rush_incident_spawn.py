from datetime import datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app import crud
from app.core.enums import IncidentType, NotificationType
from app.models.notification import Notification
from app.models.room import Room
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services import incident_triage_service
from app.services.combat import incident_publishing
from app.services.combat.incident_service import incident_service
from app.services.combat.incident_spawning import spawn_incident
from app.services.incident_triage_service import IncidentTriageResult
from app.tests.factory.dwellers import create_rush_dweller_payload
from app.tests.factory.rooms import create_rush_room_payload
from app.utils.exceptions import ValidationException
from app.utils.time import utcnow


async def _room(async_session: AsyncSession, vault_id: Any, name: str, x: int) -> Room:
    return await crud.room.create(
        async_session,
        RoomCreate(
            vault_id=vault_id,
            **create_rush_room_payload(name=name, output=10, coordinate_x=x, coordinate_y=1),
        ),
    )


@pytest_asyncio.fixture
async def rooms(async_session: AsyncSession, user_with_vault: tuple) -> dict[str, Any]:
    _, vault = user_with_vault
    target = await _room(async_session, vault.id, "Power Generator", 1)
    other = await _room(async_session, vault.id, "Diner", 2)
    elevator = await _room(async_session, vault.id, "Elevator", 3)
    return {"vault": vault, "target": target, "other": other, "elevator": elevator}


async def _spawn(session, rooms: dict[str, Any], room_key: str = "target", **kwargs):
    """Spawn a fire in one named fixture room; cases differ only by target and delay."""
    return await spawn_incident(
        session, rooms["vault"].id, IncidentType.FIRE, target_room_id=rooms[room_key].id, **kwargs
    )


async def test_spawn_incident_uses_target_room_and_difficulty_bonus(
    async_session: AsyncSession, rooms: dict[str, Any]
) -> None:
    incident = await _spawn(async_session, rooms, difficulty_bonus=4)
    assert incident is not None
    assert incident.room_id == rooms["target"].id
    assert incident.difficulty <= 10
    assert incident.difficulty >= 5


async def test_spawn_incident_rejects_target_elevator(async_session: AsyncSession, rooms: dict[str, Any]) -> None:
    incident = await _spawn(async_session, rooms, "elevator")
    assert incident is None


async def test_spawn_incident_rejects_target_with_active_incident(
    async_session: AsyncSession, rooms: dict[str, Any]
) -> None:
    first = await _spawn(async_session, rooms)
    assert first is not None
    second = await _spawn(async_session, rooms)
    assert second is None


async def test_delayed_incident_activates_after_a_newer_event(
    async_session: AsyncSession, rooms: dict[str, Any]
) -> None:
    vault = rooms["vault"]
    incident = await _spawn(async_session, rooms, start_delay_seconds=5)
    assert incident is not None
    incident_publishing.record_event(async_session, incident, "responders_assigned", "Responders assigned.")
    await async_session.commit()
    incident.start_time = utcnow() - timedelta(seconds=1)
    async_session.add(incident)
    await async_session.commit()
    await incident_service.process_vault_incidents(async_session, vault.id, 2)
    visible = await incident_service.get_active_incident_list(async_session, vault.id)
    assert visible.incident_count == 1
    events = await crud.incident_crud.get_recent_events(async_session, incident.id)
    assert all(event.kind != "pending" for event in events)


async def test_assign_responders_rejects_incident_before_its_start(
    async_session: AsyncSession, rooms: dict[str, Any]
) -> None:
    vault = rooms["vault"]
    incident = await _spawn(async_session, rooms, start_delay_seconds=5)
    assert incident is not None
    dweller = await crud.dweller.create(
        async_session,
        DwellerCreate(vault_id=vault.id, **create_rush_dweller_payload()),
    )
    with pytest.raises(ValidationException):
        await incident_service.assign_responders(async_session, incident, [dweller.id])


async def _spawn_notification(async_session: AsyncSession, rooms: dict[str, Any]) -> Notification:
    await _spawn(async_session, rooms)
    rows = await async_session.exec(
        select(Notification).where(
            Notification.user_id == rooms["vault"].user_id,
            Notification.notification_type == NotificationType.COMBAT_STARTED,
        )
    )
    return rows.one()


@pytest.mark.parametrize(
    ("advice", "expected_triage", "expected_hint"),
    [
        (
            IncidentTriageResult(
                status="confident", pick="reinforce", probability=0.91234, offered=(), model="jev-1.13.0"
            ),
            {
                "status": "confident",
                "recommended": "reinforce",
                "offered": [],
                "probability": 0.912,
                "model": "jev-1.13.0",
            },
            " Suggested response: reinforce.",
        ),
        (
            IncidentTriageResult(
                status="unsure",
                pick="hold",
                probability=0.45,
                offered=("hold", "reinforce"),
                model="jev-1.13.0",
            ),
            {
                "status": "unsure",
                "recommended": None,
                "offered": ["hold", "reinforce"],
                "probability": 0.45,
                "model": "jev-1.13.0",
            },
            " Likely responses: hold, reinforce.",
        ),
    ],
    ids=["confident", "unsure"],
)
async def test_spawn_notification_carries_triage_advice(
    async_session: AsyncSession,
    rooms: dict[str, Any],
    advice: IncidentTriageResult,
    expected_triage: dict[str, Any],
    expected_hint: str,
) -> None:
    with patch.object(incident_triage_service, "advise", new=AsyncMock(return_value=advice)):
        notice = await _spawn_notification(async_session, rooms)
    assert notice.meta_data is not None
    assert notice.meta_data["triage"] == expected_triage
    assert notice.message.endswith(expected_hint)


async def test_spawn_notification_fails_open_when_triage_raises(
    async_session: AsyncSession, rooms: dict[str, Any]
) -> None:
    with patch.object(incident_triage_service, "advise", new=AsyncMock(side_effect=RuntimeError("jev down"))):
        notice = await _spawn_notification(async_session, rooms)
    assert notice.meta_data is not None
    assert "triage" not in notice.meta_data
    assert notice.message.endswith("Send dwellers to defend.")
