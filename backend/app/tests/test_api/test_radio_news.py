from contextlib import contextmanager
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app import crud
from app.core.config import settings
from app.core.enums import RoomTypeEnum, SPECIALEnum
from app.crud.broadcast import get_today_broadcast
from app.schemas.room import RoomCreate
from app.services import broadcast_service
from app.tests.factory.vaults import random_vault_number

pytestmark = pytest.mark.asyncio(scope="module")


@pytest.fixture(autouse=True)
def _script_only_audio(monkeypatch):
    """Keep endpoint tests off the TTS providers; audio is not what they assert."""
    monkeypatch.setattr(broadcast_service, "_render_audio", AsyncMock(return_value=(None, None)))


RADIO_ROOM = {
    "name": "Radio Studio",
    "category": RoomTypeEnum.MISC,
    "ability": SPECIALEnum.CHARISMA,
    "base_cost": 100,
    "incremental_cost": 50,
    "t2_upgrade_cost": 500,
    "t3_upgrade_cost": 1500,
    "capacity": 2,
    "size_min": 1,
    "size_max": 3,
    "size": 2,
    "tier": 1,
    "coordinate_x": 1,
    "coordinate_y": 1,
}


async def _vault(async_session: AsyncSession, *, with_radio: bool):
    user = await crud.user.get_by_email(async_session, email=settings.FIRST_SUPERUSER_EMAIL)
    vault = await crud.vault.create_with_user_id(
        db_session=async_session,
        obj_in={"number": random_vault_number()},
        user_id=user.id,
    )
    if with_radio:
        await crud.room.create(db_session=async_session, obj_in=RoomCreate(**RADIO_ROOM, vault_id=vault.id))
    return vault


async def test_radio_news_airs_when_the_vault_has_a_radio_room(async_client, async_session, superuser_token_headers):
    vault = await _vault(async_session, with_radio=True)

    response = await async_client.get(f"/vaults/{vault.id}/radio-news", headers=superuser_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["trigger"] == "daily"
    assert body["script"]


async def test_radio_news_regenerate_with_a_radio_room_is_not_a_conflict(
    async_client, async_session, superuser_token_headers
):
    vault = await _vault(async_session, with_radio=True)

    response = await async_client.post(f"/vaults/{vault.id}/radio-news/regenerate", headers=superuser_token_headers)

    assert response.status_code == 200
    assert response.json()["trigger"] == "manual"


@contextmanager
def _demolish_mid_render(session, room):
    """Delete the room inside ``_prepare``, standing in for a demolition committing during the TTS wait."""
    real_prepare = broadcast_service._prepare

    async def prepare_after_demolition(*args, **kwargs):
        await crud.room.delete(session, id=room.id, soft=False)
        return await real_prepare(*args, **kwargs)

    with patch.object(broadcast_service, "_prepare", prepare_after_demolition):
        yield


@pytest.mark.parametrize("method", ["get", "post"])
async def test_radio_news_is_404_when_the_room_is_demolished_mid_render(
    async_client, async_session, superuser_token_headers, method
):
    vault = await _vault(async_session, with_radio=True)
    room = (await crud.room.get_all_by_vault(async_session, vault.id))[0]
    path = f"/vaults/{vault.id}/radio-news" + ("/regenerate" if method == "post" else "")

    with _demolish_mid_render(async_session, room):
        response = await getattr(async_client, method)(path, headers=superuser_token_headers)

    assert response.status_code == 404
    assert await get_today_broadcast(async_session, vault.id) is None


@pytest.mark.parametrize("method", ["get", "post"])
async def test_radio_news_is_404_without_a_radio_room(async_client, async_session, superuser_token_headers, method):
    vault = await _vault(async_session, with_radio=False)
    path = f"/vaults/{vault.id}/radio-news" + ("/regenerate" if method == "post" else "")

    response = await getattr(async_client, method)(path, headers=superuser_token_headers)

    assert response.status_code == 404
    assert "Radio Studio" in response.json()["detail"]
    assert await get_today_broadcast(async_session, vault.id) is None
