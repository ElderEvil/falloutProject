"""Petition endpoints: null case, foreign-vault refusal and stale rulings."""

from collections.abc import AsyncGenerator

import pytest_asyncio

from app import crud
from app.api.deps import get_current_active_user
from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum, RoomTypeEnum, SPECIALEnum
from app.core.game_config import game_config
from app.models.relationship import Relationship
from app.models.user import User
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.services import overseer_service
from app.utils.time import utcnow
from main import app


@pytest_asyncio.fixture(name="owner")
async def owner_fixture(user: User) -> AsyncGenerator[User]:
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


async def _case(async_session, vault, *, first_name: str = "Ada", second_name: str = "Bea"):
    room = await crud.room.create(
        async_session,
        RoomCreate(
            name="Weight room",
            category=RoomTypeEnum.TRAINING,
            ability=SPECIALEnum.ENDURANCE,
            base_cost=100,
            incremental_cost=50,
            t2_upgrade_cost=500,
            t3_upgrade_cost=1500,
            capacity=4,
            output=1,
            size_min=1,
            size_max=3,
            size=3,
            vault_id=vault.id,
        ),
    )
    dwellers = [
        await crud.dweller.create(
            async_session,
            DwellerCreate(
                first_name=name,
                last_name="Tester",
                gender=GenderEnum.FEMALE,
                rarity=RarityEnum.COMMON,
                age_group=AgeGroupEnum.ADULT,
                birth_date=utcnow(),
                vault_id=vault.id,
            ),
        )
        for name in (first_name, second_name)
    ]
    for dweller in dwellers:
        dweller.room_id = room.id
        async_session.add(dweller)
    pair = Relationship(dweller_1_id=dwellers[0].id, dweller_2_id=dwellers[1].id, affinity=-90)
    async_session.add(pair)
    await async_session.commit()
    return pair


async def _overseer(session, vault, first_name: str, *, charisma: int):
    dweller = await crud.dweller.create(
        session,
        DwellerCreate(
            first_name=first_name,
            last_name="Tester",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=AgeGroupEnum.ADULT,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )
    dweller.charisma = charisma
    session.add(dweller)
    await session.commit()
    return dweller


async def test_board_is_vacant_without_a_case(async_client, owner, vault) -> None:
    response = await async_client.get(f"/petition/vault/{vault.id}")

    assert response.status_code == 200
    body = response.json()
    orders = body.pop("orders")
    assert orders["active_key"] is None
    assert {option["locked_reason"] for option in orders["options"]} == {"Appoint an Overseer first"}
    assert body == {
        "capacity": 1,
        "grace_ticks": game_config.relationship.petition_grace_ticks,
        "souring_decays_affinity": True,
        "overseer": None,
        "cases": [],
        "election": None,
        "assembly": None,
    }


async def test_board_reports_when_souring_does_not_decay_affinity(async_client, owner, vault, monkeypatch) -> None:
    monkeypatch.setattr(game_config.relationship, "neglected_case_affinity_decay", 0)

    board = (await async_client.get(f"/petition/vault/{vault.id}")).json()

    assert board["souring_decays_affinity"] is False, "the client must not warn when nothing decays"


async def test_get_refuses_another_users_vault(async_client, owner, user_with_vault) -> None:
    _other_user, other_vault = user_with_vault

    response = await async_client.get(f"/petition/vault/{other_vault.id}")

    assert response.status_code == 404


async def test_rule_endpoint_returns_the_ruling(async_client, owner, vault, async_session) -> None:
    pair = await _case(async_session, vault)

    response = await async_client.post(
        f"/petition/vault/{vault.id}/rule",
        json={"relationship_id": str(pair.id), "option_key": "reconcile"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "option_key": "reconcile",
        "caps_spent": 50,
        "affinity": -75,
        "relationship_type": "acquaintance",
    }


async def test_open_case_prices_both_options_and_rejects_a_stale_rule(
    async_client, owner, vault, async_session
) -> None:
    pair = await _case(async_session, vault)

    case = await async_client.get(f"/petition/vault/{vault.id}")
    assert case.status_code == 200
    body = case.json()["cases"]
    assert [open_case["relationship_id"] for open_case in body] == [str(pair.id)]
    assert body[0]["tier"] == "feud"
    assert body[0]["neglected_ticks"] == 0, "a fresh case has not been ignored yet"
    assert [option["cost_caps"] for option in body[0]["options"]] == [0, 50]
    assert "Ada" in body[0]["quote"]

    pair.affinity = 0
    async_session.add(pair)
    await async_session.commit()

    stale = await async_client.post(
        f"/petition/vault/{vault.id}/rule",
        json={"relationship_id": str(pair.id), "option_key": "reconcile"},
    )
    assert stale.status_code == 409


async def test_capacity_opens_a_second_case_only_with_an_authoritative_overseer(
    async_client, owner, vault, async_session
) -> None:
    pairs = [await _case(async_session, vault, first_name=name, second_name=f"{name}b") for name in ("Ada", "Cid")]

    vacant = (await async_client.get(f"/petition/vault/{vault.id}")).json()
    assert vacant["capacity"] == 1
    assert vacant["overseer"] is None
    assert len(vacant["cases"]) == 1, "base capacity hides the second case"

    overseer = await _overseer(async_session, vault, "Eve", charisma=9)
    await overseer_service.appoint(async_session, vault, overseer.id)

    board = (await async_client.get(f"/petition/vault/{vault.id}")).json()
    assert board["capacity"] == 2
    assert board["overseer"] == {"dweller_id": str(overseer.id), "name": "Eve Tester", "authority": 9}
    assert {case["relationship_id"] for case in board["cases"]} == {str(pair.id) for pair in pairs}


async def test_a_plain_overseer_keeps_capacity_at_one(async_client, owner, vault, async_session) -> None:
    await _case(async_session, vault)
    await _case(async_session, vault, first_name="Cid", second_name="Dee")

    overseer = await _overseer(async_session, vault, "Eve", charisma=8)
    await overseer_service.appoint(async_session, vault, overseer.id)

    board = (await async_client.get(f"/petition/vault/{vault.id}")).json()
    assert board["capacity"] == 1
    assert len(board["cases"]) == 1
