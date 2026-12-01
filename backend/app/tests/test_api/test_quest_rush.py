from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app import crud
from app.core.enums import DwellerStatusEnum, ItemTypeEnum, RarityEnum
from app.core.game_config import game_config
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.item import Item
from app.models.room import Room
from app.schemas.quest import QuestCreate
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services.progression.quests.service import quest_service
from app.services.team_service import team_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_overseers_office
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.tests.utils.user import user_authentication_headers
from app.utils.time import utcnow


async def _rushable_vault(async_session: AsyncSession, client, *, duration_minutes: int = 60, bottles: int = 5):
    """A vault with a started 60-minute quest, a questing party and stored bottles."""
    user_data = create_fake_user()
    user = await crud.user.create(async_session, obj_in=UserCreate(**user_data))
    vault = await crud.vault.create(async_session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))
    quest = await crud.quest_crud.create(
        async_session,
        obj_in=QuestCreate(
            title="Rushable Quest",
            short_description="Rush it",
            long_description="A quest the owner pays to finish.",
            requirements="None",
            rewards="50 caps",
            duration_minutes=duration_minutes,
        ),
    )
    await crud.quest_crud.assign_to_vault(async_session, quest.id, vault.id, is_visible=True)
    dweller = Dweller(**create_fake_adult_dweller(), vault_id=vault.id)
    async_session.add_all([Room(**create_overseers_office(), vault_id=vault.id), dweller])
    await async_session.commit()
    storage_obj = await storage_crud.create_for_vault(db_session=async_session, vault_id=vault.id)
    async_session.add_all(
        [
            Item(
                name="Nuka-Cola",
                item_type=ItemTypeEnum.CONSUMABLE,
                rarity=RarityEnum.COMMON,
                storage_id=storage_obj.id,
            )
            for _ in range(bottles)
        ]
    )
    await async_session.commit()
    await team_service.assign_quest_team(async_session, quest.id, vault.id, [dweller.id])
    await quest_service.start_quest(async_session, quest.id, vault.id)
    headers = await user_authentication_headers(client=client, email=user.email, password=user_data["password"])
    return vault.id, quest.id, dweller.id, headers


async def _bottle_count(async_session: AsyncSession, vault_id: UUID) -> int:
    storage_obj = await storage_crud.get_by_vault(async_session, vault_id)
    return len((await storage_crud.get_all_items(async_session, storage_obj.id))["items"])


async def _flip_to_the_trip_home(async_session: AsyncSession, quest_id: UUID, vault_id: UUID) -> None:
    """Play the worker: a 60-minute quest is over and the party has 25 minutes of road left."""
    link = await crud.quest_crud.get_link(async_session, quest_id=quest_id, vault_id=vault_id)
    assert link is not None
    link.started_at = utcnow() - timedelta(minutes=61)
    link.return_started_at = utcnow() - timedelta(minutes=5)
    link.return_completes_at = utcnow() + timedelta(minutes=25)
    await async_session.commit()


async def test_rush_returns_a_claimable_quest_and_the_bottle_ledger(async_client, async_session: AsyncSession) -> None:
    vault_id, quest_id, dweller_id, headers = await _rushable_vault(async_session, async_client)

    response = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"quest", "bottles_spent", "bottles_remaining"}
    assert (body["bottles_spent"], body["bottles_remaining"]) == (3, 2)
    assert (body["quest"]["is_reward_ready"], body["quest"]["id"]) == (True, str(quest_id))
    dweller = await crud.dweller.get(async_session, dweller_id)
    assert (dweller.status, await _bottle_count(async_session, vault_id)) == (DwellerStatusEnum.IDLE, 2)


async def test_rush_maps_an_already_claimable_quest_to_409(async_client, async_session: AsyncSession) -> None:
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(async_session, async_client)
    first = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)
    assert first.status_code == 200, first.text

    second = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    assert second.status_code == 409
    assert "already home" in second.json()["detail"]
    assert await _bottle_count(async_session, vault_id) == 2


async def test_rush_maps_insufficient_bottles_to_400(async_client, async_session: AsyncSession) -> None:
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(
        async_session, async_client, duration_minutes=240, bottles=1
    )

    response = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    assert response.status_code == 400
    assert "Nuka-Cola" in response.json()["detail"]
    assert await _bottle_count(async_session, vault_id) == 1


async def test_rush_is_422_when_the_switch_is_off(
    async_client, async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(async_session, async_client)
    monkeypatch.setattr(game_config.nuka_rush, "enabled", False)

    response = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    assert response.status_code == 422
    assert await _bottle_count(async_session, vault_id) == 5


async def test_rush_denies_another_users_vault(async_client, async_session: AsyncSession) -> None:
    vault_id, quest_id, _dweller_id, _headers = await _rushable_vault(async_session, async_client)
    outsider_data = create_fake_user()
    await crud.user.create(async_session, obj_in=UserCreate(**outsider_data))
    outsider_headers = await user_authentication_headers(
        client=async_client, email=outsider_data["email"], password=outsider_data["password"]
    )

    response = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=outsider_headers)

    assert response.status_code == 403
    assert await _bottle_count(async_session, vault_id) == 5


async def test_rush_prices_the_return_leg_through_the_api(async_client, async_session: AsyncSession) -> None:
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(async_session, async_client)
    link = await crud.quest_crud.get_link(async_session, quest_id=quest_id, vault_id=vault_id)
    assert link is not None
    link.started_at = utcnow() - timedelta(minutes=61)
    await async_session.commit()

    departed = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    # Already-due party: the floor price still applies, and the party comes home claimable.
    assert departed.status_code == 200, departed.text
    assert departed.json()["bottles_spent"] == 1


async def test_the_quest_payload_quotes_the_price_the_rush_charges(async_client, async_session: AsyncSession) -> None:
    """The list the player sees carries the quote; the POST takes exactly that many bottles."""
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(async_session, async_client)

    listed = await async_client.get(f"/quests/{vault_id}/", headers=headers)
    assert listed.status_code == 200, listed.text
    quote = next(q["rush_price_bottles"] for q in listed.json() if q["id"] == str(quest_id))
    assert quote == 3

    response = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    assert response.status_code == 200, response.text
    assert response.json()["bottles_spent"] == quote


async def test_a_stale_quote_is_409_price_changed_and_charges_nothing(
    async_client, async_session: AsyncSession
) -> None:
    """The dialog's quote was the expedition; the party has since flipped to the trip home."""
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(async_session, async_client)

    listed = await async_client.get(f"/quests/{vault_id}/", headers=headers)
    assert listed.status_code == 200, listed.text
    quote = next(q["rush_price_bottles"] for q in listed.json() if q["id"] == str(quest_id))
    assert quote == 3  # a fresh 60-minute quest

    await _flip_to_the_trip_home(async_session, quest_id, vault_id)

    response = await async_client.post(
        f"/quests/{vault_id}/{quest_id}/rush", headers=headers, json={"expected_price": quote}
    )

    assert response.status_code == 409, response.text
    assert response.json()["detail"] == {"code": "price_changed", "expected": 3, "actual": 2}
    assert await _bottle_count(async_session, vault_id) == 5
    link = await crud.quest_crud.get_link(async_session, quest_id=quest_id, vault_id=vault_id)
    assert link is not None
    assert (link.is_reward_ready, link.return_completes_at is not None) == (False, True)


async def test_a_confirmed_quote_is_charged_exactly_through_the_api(async_client, async_session: AsyncSession) -> None:
    """Re-quoting after the 409 and confirming the new price succeeds and spends exactly it."""
    vault_id, quest_id, dweller_id, headers = await _rushable_vault(async_session, async_client)
    await _flip_to_the_trip_home(async_session, quest_id, vault_id)

    response = await async_client.post(
        f"/quests/{vault_id}/{quest_id}/rush", headers=headers, json={"expected_price": 2}
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["bottles_spent"], body["bottles_remaining"]) == (2, 3)
    assert body["quest"]["is_reward_ready"] is True
    assert await _bottle_count(async_session, vault_id) == 3
    assert (await crud.dweller.get(async_session, dweller_id)).status == DwellerStatusEnum.IDLE


async def test_a_bodyless_rush_keeps_charging_the_live_price(async_client, async_session: AsyncSession) -> None:
    """Backwards compatibility: callers that send no body get today's behaviour."""
    vault_id, quest_id, _dweller_id, headers = await _rushable_vault(async_session, async_client)

    response = await async_client.post(f"/quests/{vault_id}/{quest_id}/rush", headers=headers)

    assert response.status_code == 200, response.text
    assert (response.json()["bottles_spent"], response.json()["bottles_remaining"]) == (3, 2)
