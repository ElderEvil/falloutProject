"""Overseer endpoints: appointment, its refusals, recall and vault access."""

from collections.abc import AsyncGenerator
from uuid import uuid4

import pytest_asyncio

from app import crud
from app.api.deps import get_current_active_user
from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
from app.models.room import Room
from app.models.user import User
from app.options.petitions import OVERSEER_AUTHORITY_THRESHOLD
from app.schemas.dweller import DwellerCreate
from app.tests.factory.rooms import create_overseers_office
from app.utils.time import utcnow
from main import app


@pytest_asyncio.fixture(name="owner")
async def owner_fixture(user: User) -> AsyncGenerator[User]:
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


async def _dweller(
    session, vault, first_name: str, *, age_group=AgeGroupEnum.ADULT, charisma: int = 5, dead: bool = False
):
    dweller = await crud.dweller.create(
        session,
        DwellerCreate(
            first_name=first_name,
            last_name="Tester",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=age_group,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )
    dweller.charisma = charisma
    dweller.is_dead = dead
    session.add(dweller)
    await session.commit()
    return dweller


async def test_appoint_returns_the_seat_and_opening_the_board(async_client, owner, vault, async_session) -> None:
    dweller = await _dweller(async_session, vault, "Ada", charisma=OVERSEER_AUTHORITY_THRESHOLD + 1)

    response = await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(dweller.id)})

    assert response.status_code == 200
    assert response.json() == {
        "dweller_id": str(dweller.id),
        "name": "Ada Tester",
        "authority": OVERSEER_AUTHORITY_THRESHOLD + 1,
    }


async def test_appoint_refuses_a_child_and_a_dead_dweller(async_client, owner, vault, async_session) -> None:
    child = await _dweller(async_session, vault, "Ada", age_group=AgeGroupEnum.CHILD)
    dead = await _dweller(async_session, vault, "Bea", dead=True)
    deleted = await _dweller(async_session, vault, "Cid")
    await crud.dweller.delete(async_session, deleted.id)

    for dweller in (child, dead, deleted):
        response = await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(dweller.id)})
        assert response.status_code == 400


async def test_appoint_refuses_a_foreign_vault_and_an_unknown_dweller(
    async_client, owner, vault, async_session, user_with_vault
) -> None:
    _other_user, other_vault = user_with_vault
    stranger = await _dweller(async_session, other_vault, "Cid")

    response = await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(stranger.id)})
    assert response.status_code == 404

    unknown = await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(uuid4())})
    assert unknown.status_code == 404

    forbidden = await async_client.post(f"/overseer/vault/{other_vault.id}", json={"dweller_id": str(stranger.id)})
    assert forbidden.status_code == 404


async def test_recall_clears_the_seat(async_client, owner, vault, async_session) -> None:
    dweller = await _dweller(async_session, vault, "Ada")
    await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(dweller.id)})

    response = await async_client.delete(f"/overseer/vault/{vault.id}")

    assert response.status_code == 204
    await async_session.refresh(vault)
    assert vault.overseer_id is None
    assert (await async_client.delete(f"/overseer/vault/{vault.id}")).status_code == 204


async def test_vault_99_refuses_the_player_and_shows_the_election(async_client, owner, vault, async_session) -> None:
    dweller = await _dweller(async_session, vault, "Ada")
    vault.scenario_key = "vault_99_elected_overseer"
    async_session.add(vault)
    await async_session.commit()
    try:
        appointed = await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(dweller.id)})
        recalled = await async_client.delete(f"/overseer/vault/{vault.id}")
        candidates = await async_client.get(f"/overseer/vault/{vault.id}/candidates")
        board = (await async_client.get(f"/petition/vault/{vault.id}")).json()
    finally:
        vault.scenario_key = None
        async_session.add(vault)
        await async_session.commit()

    assert appointed.status_code == 400
    assert "elect" in appointed.json()["detail"]
    assert recalled.status_code == 400
    assert candidates.status_code == 400
    # No Office yet, so no ballot has run and no clock is set.
    assert board["election"] == {"held_at": None, "next_election_at": None, "voters": 0, "tally": []}


async def test_candidates_lists_the_adults_of_the_owners_vault(
    async_client, owner, vault, async_session, user_with_vault
) -> None:
    ada = await _dweller(async_session, vault, "Ada", charisma=1)
    response = await async_client.get(f"/overseer/vault/{vault.id}/candidates")
    assert response.json() == [
        {"dweller_id": str(ada.id), "name": "Ada Tester", "race": "Human", "order_keys": [], "capacity": 1}
    ]

    _other_user, other_vault = user_with_vault
    assert (await async_client.get(f"/overseer/vault/{other_vault.id}/candidates")).status_code == 404


async def test_order_answers_the_desk_and_maps_refusals(async_client, owner, vault, async_session) -> None:
    dweller = await _dweller(async_session, vault, "Ada")
    await async_client.post(f"/overseer/vault/{vault.id}", json={"dweller_id": str(dweller.id)})
    url, payload = f"/overseer/vault/{vault.id}/order", {"order_key": "rest_day", "overseer_id": str(dweller.id)}
    assert (await async_client.post(url, json=payload)).status_code == 409  # no Office yet

    async_session.add(Room(**create_overseers_office(), vault_id=vault.id))
    await async_session.commit()
    given = await async_client.post(url, json=payload)
    assert given.status_code == 200
    assert given.json()["active_key"] == "rest_day"
    assert (await async_client.post(url, json=payload)).status_code == 409  # one a day


async def test_order_refuses_another_users_vault(async_client, owner, user_with_vault) -> None:
    _other_user, other_vault = user_with_vault
    payload = {"order_key": "rest_day", "overseer_id": str(uuid4())}
    assert (await async_client.post(f"/overseer/vault/{other_vault.id}/order", json=payload)).status_code == 404
