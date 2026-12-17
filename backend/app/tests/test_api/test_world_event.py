from collections.abc import AsyncGenerator
from datetime import timedelta

import pytest
import pytest_asyncio

from app import crud
from app.api.deps import get_current_active_user
from app.core.enums import WorldEventStatus
from app.core.game_config import game_config
from app.models.user import User
from app.models.vault import Vault
from app.models.world_event import WorldEvent, WorldEventParticipation
from app.schemas.user import UserCreate
from app.schemas.world_event import WorldEventRead
from app.services.catalog_service import load_world_weeks
from app.services.world_event_service import _week_row
from app.tests.factory.users import create_fake_user
from app.utils.exceptions import ResourceNotFoundException
from app.utils.time import utcnow
from main import app


async def _add_week(async_session, *, progress_amount: int = 3) -> WorldEvent:
    event = _week_row(load_world_weeks()["RAIDER_WEEK"], utcnow() - timedelta(hours=1))
    event.status = WorldEventStatus.ACTIVE
    event.progress_amount = progress_amount
    async_session.add(event)
    await async_session.commit()
    return event


@pytest.fixture(autouse=True)
def _world_events_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    """The feature ships dark; these tests exercise the enabled surface."""
    monkeypatch.setattr(game_config.features, "world_events", True)


@pytest_asyncio.fixture(name="owner")
async def owner_fixture(user: User) -> AsyncGenerator[User]:
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


async def test_owner_reads_the_week_and_own_standing(async_client, async_session, owner, vault) -> None:
    event = await _add_week(async_session)
    async_session.add(WorldEventParticipation(world_event_id=event.id, vault_id=vault.id, contribution=2))
    await async_session.commit()
    response = await async_client.get(f"/vaults/{vault.id}/world-event")
    assert response.status_code == 200, response.text
    body = response.json()
    week = load_world_weeks()["RAIDER_WEEK"]
    assert set(body) == set(WorldEventRead.model_fields)
    assert (body["event_id"], body["kind"], body["title"]) == (str(event.id), week.key, week.title)
    assert (body["bane"], body["boon"], body["bounty_label"]) == (week.bane, week.boon, week.bounty_label)
    assert (body["progress_amount"], body["target_amount"]) == (3, week.tiers[-1].at)
    assert (body["participant_count"], body["contribution"], body["paid_caps"]) == (1, 2, None)
    assert body["status"] == WorldEventStatus.ACTIVE.value
    assert body["reward"] == [{"at": tier.at, "reward_type": "caps", "amount": tier.caps} for tier in week.tiers]


async def test_foreign_vault_is_forbidden(async_client, async_session, vault) -> None:
    await _add_week(async_session)
    foreign_user = await crud.user.create(async_session, obj_in=UserCreate(**create_fake_user()))
    app.dependency_overrides[get_current_active_user] = lambda: foreign_user
    try:
        response = await async_client.get(f"/vaults/{vault.id}/world-event")
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)
    assert response.status_code == 404
    assert response.json()["detail"] == str(ResourceNotFoundException(Vault, vault.id))


async def test_no_event_yields_well_formed_empty_payload(async_client, owner, vault) -> None:
    response = await async_client.get(f"/vaults/{vault.id}/world-event")
    assert response.status_code == 200, response.text
    assert response.json() == WorldEventRead().model_dump(mode="json")


async def test_endpoint_is_hidden_while_the_flag_is_off(async_client, async_session, owner, vault, monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "world_events", False)
    await _add_week(async_session)
    assert (await async_client.get(f"/vaults/{vault.id}/world-event")).status_code == 404
    assert (await async_client.post(f"/vaults/{vault.id}/world-event/claim")).status_code == 404
