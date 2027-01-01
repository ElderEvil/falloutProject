from datetime import timedelta
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from sqlalchemy import event

from app import crud
from app.core.enums import DwellerStatusEnum, ItemTypeEnum, RarityEnum, RewardType
from app.core.event_bus import event_bus
from app.core.game_config import game_config
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.item import Item
from app.models.quest_reward import QuestReward
from app.models.room import Room
from app.models.vault_quest import QuestDungeonRun
from app.schemas.quest import DungeonAction, QuestCreate, QuestSupplies
from app.services.progression.quests import dungeon
from app.services.progression.quests.service import quest_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_overseers_office
from app.utils.time import utcnow


async def _prepare(session, vault, title, size, monkeypatch):
    monkeypatch.setattr(game_config.features, "quest_dungeons", True)
    vault.bottle_caps = 100
    quest = await crud.quest_crud.create(
        session,
        obj_in=QuestCreate(
            title=title,
            short_description="Test",
            long_description="Test party",
            requirements="None",
            rewards="50 caps",
            duration_minutes=60,
        ),
    )
    party = [Dweller(**create_fake_adult_dweller(), vault_id=vault.id) for _ in range(size)]
    for actor in party:
        actor.radiation = 0
        actor.health = actor.max_health = 100
    session.add_all(
        [
            Room(**create_overseers_office(tier=2), vault_id=vault.id),
            *party,
            QuestReward(quest_id=quest.id, reward_type=RewardType.CAPS, reward_data={"amount": 50}),
        ]
    )
    link = await crud.quest_crud.assign_to_vault(session, quest.id, vault.id)
    return f"/quests/{vault.id}/{quest.id}", link, party


async def _arrive(session, link):
    link.started_at = utcnow() - timedelta(hours=2)
    await session.commit()
    assert await quest_service.check_and_complete_quests(session, link.vault_id) == 0
    await session.refresh(link)
    assert link.return_completes_at is None
    assert link.encounter_snapshot is None


def _action(view, action="resolve", **kw):
    return {
        "run_id": view["run_id"],
        "expected_room": view["room_index"],
        "expected_turn": view["turn"],
        "action": action,
        **kw,
    }


@pytest.mark.parametrize(
    ("title", "size"),
    [
        ("Wonders of Science", 1),
        ("Wonders of Nature", 2),
        ("Wonders of Technology", 3),
        ("Can't Stop the Signal", 1),
        ("The De-Buggers", 2),
        ("Vault 789", 3),
    ],
)
async def test_dungeon_round_trip(
    async_session, async_client, superuser_token_headers, vault, monkeypatch, title, size
):
    db, headers = async_session, superuser_token_headers
    base, link, party = await _prepare(db, vault, title, size, monkeypatch)
    path = f"{base}/dungeon"
    ids = [str(d.id) for d in party]
    response = await async_client.post(f"{base}/start", headers=headers, json={"dweller_ids": ids})
    assert response.status_code == 200, response.text
    assert response.json()["started_at"]
    assert response.json()["party_dweller_ids"] == ids
    monkeypatch.setattr(game_config.features, "quest_dungeons", False)
    outbound = (await async_client.get(path, headers=headers)).json()
    assert outbound["status"] == "outbound"
    assert outbound["party_ids"] == ids
    await _arrive(db, link)
    current = (await async_client.get(path, headers=headers)).json()
    assert current["status"] == "waiting"
    assert await quest_service.check_and_complete_quests(db, vault.id) == 0
    notices = await crud.notification.get_user_notifications(db, vault.user_id, vault_id=vault.id)
    assert sum((notice.meta_data or {}).get("run_id") == current["run_id"] for notice in notices) == 1
    request = _action(current, "enter")
    response = await async_client.post(path, headers=headers, json=request)
    assert response.status_code == 200, response.text
    assert (await async_client.post(path, headers=headers, json=request)).status_code == 409
    current = response.json()
    for _ in range(50):
        assert current == (await async_client.get(path, headers=headers)).json()
        if current["status"] != "playing":
            break
        node = current["node"]
        assert current["room_flavor"]
        if node["kind"] == "trivia":
            assert "correct_option_id" not in node
        option = node["options"][0]["id"] if node["options"] else None
        response = await async_client.post(path, headers=headers, json=_action(current, choice_id=option))
        assert response.status_code == 200, response.text
        current = response.json()
    assert current["status"] == "cleared"
    assert (await async_client.post(f"{base}/claim-rewards", headers=headers)).status_code == 400
    await db.refresh(link)
    assert link.return_completes_at
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await db.commit()
    assert await quest_service.check_and_complete_quests(db, vault.id) == 1
    await db.refresh(vault)
    assert vault.bottle_caps == 100
    if size == 1:
        await _failed_claim(db, link, UUID(current["run_id"]), monkeypatch)
    result = await async_client.post(f"{base}/claim-rewards", headers=headers)
    assert result.status_code == 200, result.text
    assert (await async_client.post(f"{base}/claim-rewards", headers=headers)).status_code in (400, 409)
    await db.refresh(vault)
    assert vault.bottle_caps == 150


async def _failed_claim(db, link, run_id, monkeypatch):
    vid, qid = link.vault_id, link.quest_id

    before = await crud.vault.get(db, vid)

    def fail(session):
        assert before.bottle_caps == 150
        raise RuntimeError("late claim failure")

    with monkeypatch.context() as patch:
        emitted = AsyncMock()
        patch.setattr(event_bus, "emit", emitted)
        event.listen(db.sync_session, "before_commit", fail, once=True)
        with pytest.raises(RuntimeError, match="late claim failure"):
            await quest_service.claim_quest_rewards(db, qid, vid)
        emitted.assert_not_awaited()
    await db.refresh(link)
    assert link.is_reward_ready
    assert not link.is_completed
    assert (await crud.vault.get(db, vid)).bottle_caps == 100
    saved = await db.get(QuestDungeonRun, run_id)
    assert saved.pending_loot[0]["reward_data"]["amount"] == 50


async def test_no_party_then_retreat(async_session, async_client, superuser_token_headers, vault, monkeypatch):
    db, headers = async_session, superuser_token_headers
    base, link, party = await _prepare(db, vault, "Wonders of Science", 1, monkeypatch)
    assert (await async_client.post(f"{base}/start", headers=headers)).status_code == 400
    await db.refresh(link)
    assert link.started_at is None
    await quest_service.start_quest(db, link.quest_id, vault.id, dweller_ids=[party[0].id])
    await _arrive(db, link)
    path = f"{base}/dungeon"
    current = (await async_client.get(path, headers=headers)).json()
    result = await async_client.post(path, headers=headers, json=_action(current, "retreat"))
    assert result.json()["status"] == "retreated"
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await db.commit()
    assert await quest_service.check_and_complete_quests(db, vault.id) == 0
    await db.refresh(link)
    assert link.started_at is None
    assert not link.is_reward_ready
    await db.refresh(party[0])
    assert party[0].status == DwellerStatusEnum.IDLE


async def test_quest_rush_stops_at_door_and_wipe_returns_injured(
    async_session, async_client, superuser_token_headers, vault, monkeypatch
):
    db, headers = async_session, superuser_token_headers
    base, link, party = await _prepare(db, vault, "Wonders of Science", 1, monkeypatch)
    storage = await storage_crud.create_for_vault(db_session=db, vault_id=vault.id)
    db.add_all(
        [
            Item(name="Nuka-Cola", item_type=ItemTypeEnum.CONSUMABLE, rarity=RarityEnum.COMMON, storage_id=storage.id)
            for _ in range(6)
        ]
    )
    await db.commit()
    await quest_service.start_quest(db, link.quest_id, vault.id, dweller_ids=[party[0].id])
    rushed = await async_client.post(f"{base}/rush", headers=headers)
    assert rushed.status_code == 200, rushed.text
    assert not rushed.json()["quest"]["is_reward_ready"]
    path = f"{base}/dungeon"
    waiting = (await async_client.get(path, headers=headers)).json()
    assert waiting["status"] == "waiting"
    assert (await async_client.post(f"{base}/rush", headers=headers)).status_code == 400
    await db.refresh(storage)
    await db.refresh(vault)
    assert len((await storage_crud.get_all_items(db, storage.id))["items"]) == rushed.json()["bottles_remaining"]
    room = (await async_client.post(path, headers=headers, json=_action(waiting, "enter"))).json()
    fight = (await async_client.post(path, headers=headers, json=_action(room, choice_id="proton"))).json()
    assert fight["combat_state"]
    run = await db.get(QuestDungeonRun, UUID(waiting["run_id"]))
    combat = run.flags["combat"]
    run.flags = {
        **run.flags,
        "combat": {
            **combat,
            "next_attack_team": "B",
            "opponents": [{**enemy, "power": 100} for enemy in combat["opponents"]],
        },
    }
    party[0].health = 1
    await db.commit()
    result = await async_client.post(path, headers=headers, json=_action(fight))
    assert result.json()["status"] == "defeated"
    await db.refresh(link)
    assert link.return_completes_at
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await db.commit()
    assert await quest_service.check_and_complete_quests(db, vault.id) == 0
    await db.refresh(party[0])
    assert party[0].health == 1
    assert party[0].status == DwellerStatusEnum.IDLE
    assert not party[0].is_dead
    assert (await async_client.post(f"{base}/claim-rewards", headers=headers)).status_code == 400


async def test_pack_treat_and_return_unused_medicine(
    async_session, async_client, superuser_token_headers, vault, monkeypatch
):
    db, headers = async_session, superuser_token_headers
    base, link, party = await _prepare(db, vault, "Wonders of Science", 1, monkeypatch)
    actor = party[0]
    stock = await storage_crud.create_for_vault(db_session=db, vault_id=vault.id)
    actor.health = 50
    stock.stimpack = 2
    stock.radaway = 1
    await db.commit()
    vid, qid, did = vault.id, link.quest_id, actor.id
    assert (await async_client.get(base, headers=headers)).json()["can_pack_supplies"]
    data = {"dweller_ids": [str(did)], "supplies": {"stimpaks": 3}}
    assert (await async_client.post(f"{base}/start", headers=headers, json=data)).status_code == 400
    await db.refresh(stock)
    await db.refresh(link)
    assert stock.stimpack == 2
    assert not link.started_at

    def fail_departure(session):
        assert stock.stimpack == 0
        assert actor.status == DwellerStatusEnum.QUESTING
        raise RuntimeError("late departure failure")

    event.listen(db.sync_session, "before_commit", fail_departure, once=True)
    with pytest.raises(RuntimeError, match="late departure failure"):
        await quest_service.start_quest_for_vault(db, vid, qid, dweller_ids=[did], supplies=QuestSupplies(stimpaks=2))
    await db.rollback()
    for row in (link, stock, actor):
        await db.refresh(row)
    assert stock.stimpack == 2
    assert link.started_at is None
    assert actor.status != DwellerStatusEnum.QUESTING
    assert not await crud.team_crud.get_quest_team(db, qid, vid)
    assert not await crud.quest_crud.dungeon_statuses(db, vid)

    data["supplies"] = {"stimpaks": 2, "radaways": 1}
    response = await async_client.post(f"{base}/start", headers=headers, json=data)
    assert response.json()["dungeon_status"] == "outbound", response.text
    await db.refresh(stock)
    assert (stock.stimpack, stock.radaway) == (0, 0)
    await _arrive(db, link)
    board = (await async_client.get(f"/quests/{vid}/", headers=headers)).json()
    assert next(q for q in board if q["id"] == str(qid))["dungeon_status"] == "waiting"
    assert next(q for q in board if q["id"] == str(qid))["party_dweller_ids"] == [str(did)]
    path = f"{base}/dungeon"
    waiting = (await async_client.get(path, headers=headers)).json()
    room = (await async_client.post(path, headers=headers, json=_action(waiting, "enter"))).json()
    dose = _action(room, "stimpak", fighter_id=str(did))

    def fail(session):
        assert actor.health > 50
        raise RuntimeError("late treatment failure")

    event.listen(db.sync_session, "before_commit", fail, once=True)
    with pytest.raises(RuntimeError, match="late treatment failure"):
        await dungeon.play(db, vid, qid, DungeonAction.model_validate(dose))
    await db.rollback()
    await db.refresh(actor)
    await db.refresh(link)
    assert actor.health == 50
    assert (await async_client.get(path, headers=headers)).json() == room
    treated = (await async_client.post(path, headers=headers, json=dose)).json()
    assert treated["members"][0]["health"] > 50
    assert treated["supplies"] == {"stimpaks": 1, "radaways": 1}
    assert (await async_client.post(path, headers=headers, json=dose)).status_code == 409
    assert (await async_client.post(path, headers=headers, json=_action(treated, "retreat"))).status_code == 200
    await db.refresh(link)
    link.return_completes_at = utcnow() - timedelta(seconds=1)
    await db.commit()
    await quest_service.check_and_complete_quests(db, vid)
    await db.refresh(stock)
    assert (stock.stimpack, stock.radaway) == (1, 1)
