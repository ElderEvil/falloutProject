import random
from uuid import uuid4

import pytest
from sqlalchemy import event

from app import crud
from app.core.enums import ExpeditionRunStatus
from app.models.team import Team, TeamMember
from app.schemas.dweller import DwellerCreate
from app.schemas.expedition import ExpeditionResolveRequest
from app.services import catalog_service as data_loader
from app.services.exploration.expedition import ALL_SITES_SCENARIO_EVENT, expedition_service
from app.services.exploration_service import exploration_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.utils.time import utcnow

SITES = [
    "red_rocket",
    "super_duper_mart",
    "abandoned_campsite",
    "roadside_supply_truck",
    "forgotten_shack",
    "collapsed_subway",
    "rusted_midway",
    "frozen_research_outpost",
    "raider_tollbooth",
    "gloomwater_bog",
    "gloomwater_bog_night",
    "outskirts_interchange",
]


async def _start(session, vault, dweller, level=10):
    await crud.dweller.update(session, dweller.id, {"level": level}, commit=True)
    return await exploration_service.send_dweller(session, vault.id, dweller.id, duration=4)


async def _enter(client, headers, exploration, site_id="red_rocket"):
    return await client.post(f"/explorations/{exploration.id}/site/enter", json={"site_id": site_id}, headers=headers)


async def _resolve(client, headers, exploration, payload):
    return await client.post(f"/explorations/{exploration.id}/site/resolve", json=payload, headers=headers)


async def _enter_raider_tollbooth(client, headers, session, vault, dweller):
    """Enter the trivia site and return the run's pinned question, not the served answer key."""
    exploration = await _start(session, vault, dweller)
    entered = await _enter(client, headers, exploration, "raider_tollbooth")
    assert entered.status_code == 200
    run = await crud.expedition_run.get_open_for_exploration(session, exploration.id)
    assert run is not None
    pinned = next(iter(run.flags["trivia_questions"].values()))
    question_id = pinned[0] if isinstance(pinned, list) else pinned
    site = data_loader.get_expedition_site("raider_tollbooth")
    assert site is not None
    assert site.encounter is not None
    question = next(q for q in site.encounter.node.trivia_questions if q.id == question_id)
    return exploration, question, entered


async def test_site_enter_and_current(async_client, superuser_token_headers, async_session, vault, dweller):
    exploration = await _start(async_session, vault, dweller)
    enter = await _enter(async_client, superuser_token_headers, exploration)
    assert enter.status_code == 200
    body = enter.json()
    assert body["site_id"] == "red_rocket"
    assert body["room_index"] == 0
    assert body["room_names"] == ["Forecourt", "Garage", "Bunker Cache"]
    assert body["node"]["kind"] == "trap"
    assert body["can_retreat"] is True
    current = await async_client.get(f"/explorations/{exploration.id}/site", headers=superuser_token_headers)
    assert current.status_code == 200
    assert current.json()["site_id"] == "red_rocket"


async def test_site_enter_unknown_site_rejected(async_client, superuser_token_headers, async_session, vault, dweller):
    exploration = await _start(async_session, vault, dweller)
    assert (await _enter(async_client, superuser_token_headers, exploration, "no_such_site")).status_code == 400


async def test_site_resolve_and_retreat(async_client, superuser_token_headers, async_session, vault, dweller):
    random.seed(11)
    exploration = await _start(async_session, vault, dweller)
    await _enter(async_client, superuser_token_headers, exploration)
    resolved = await _resolve(async_client, superuser_token_headers, exploration, {"choice_id": "detour"})
    assert resolved.status_code == 200
    assert resolved.json()["room_index"] == 1
    retreated = await async_client.post(f"/explorations/{exploration.id}/site/retreat", headers=superuser_token_headers)
    assert retreated.status_code == 200
    body = retreated.json()
    assert body["status"] == "retreated"
    assert body["can_retreat"] is False
    current = await async_client.get(f"/explorations/{exploration.id}/site", headers=superuser_token_headers)
    assert current.status_code == 200
    assert current.json() is None


async def test_site_resolve_without_choice_rejected(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    exploration = await _start(async_session, vault, dweller)
    await _enter(async_client, superuser_token_headers, exploration)
    assert (await _resolve(async_client, superuser_token_headers, exploration, {})).status_code == 400


async def test_site_available_lists_all_sites(async_client, superuser_token_headers, async_session, vault, dweller):
    """A level-appropriate dweller sees every site with its room count and level gate."""
    exploration = await _start(async_session, vault, dweller)
    response = await async_client.get(f"/explorations/{exploration.id}/site/available", headers=superuser_token_headers)
    assert response.status_code == 200
    sites = {site["id"]: site for site in response.json()}
    assert set(sites) == set(SITES)
    assert sites["red_rocket"]["min_dweller_level"] == 3
    assert sites["red_rocket"]["room_total"] == 3
    assert sites["super_duper_mart"]["min_dweller_level"] == 5
    assert sites["super_duper_mart"]["room_total"] == 4


async def test_site_available_level_gate_and_cooldown_exclude_sites(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    """A level gate and a recent clear must both remove the site from the picker."""
    exploration = await _start(async_session, vault, dweller, level=4)
    response = await async_client.get(f"/explorations/{exploration.id}/site/available", headers=superuser_token_headers)
    assert response.status_code == 200
    assert [site["id"] for site in response.json()] == [s for s in SITES if s != "super_duper_mart"]

    run = await crud.expedition_run.create_run(
        async_session, exploration_id=exploration.id, vault_id=vault.id, site_id="red_rocket"
    )
    run.status = ExpeditionRunStatus.CLEARED
    run.finished_at = utcnow()
    async_session.add(run)
    await async_session.commit()
    response = await async_client.get(f"/explorations/{exploration.id}/site/available", headers=superuser_token_headers)
    assert response.status_code == 200
    assert [site["id"] for site in response.json()] == [s for s in SITES if s not in ("super_duper_mart", "red_rocket")]


async def test_site_available_missing_exploration_404(async_client, superuser_token_headers):
    assert (
        await async_client.get(f"/explorations/{uuid4()}/site/available", headers=superuser_token_headers)
    ).status_code == 404


async def test_site_trivia_enter_hides_answer_key(async_client, superuser_token_headers, async_session, vault, dweller):
    _, _, entered = await _enter_raider_tollbooth(async_client, superuser_token_headers, async_session, vault, dweller)
    body = entered.json()
    assert body["node"]["kind"] == "trivia"
    assert body["node"]["question"]
    assert body["node"]["options"]
    assert body["combat_state"] is None
    assert "correct_option_id" not in entered.text
    assert all(
        option["stat"] is None and option["difficulty"] is None and option["success_odds"] is None
        for option in body["node"]["options"]
    )


async def test_site_trivia_correct_answer_pays_once(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    exploration, question, entered = await _enter_raider_tollbooth(
        async_client, superuser_token_headers, async_session, vault, dweller
    )
    before = (await crud.exploration.get(async_session, exploration.id)).total_caps_found
    body = None
    for _ in range(entered.json()["node"]["question_total"]):
        resolved = await _resolve(
            async_client,
            superuser_token_headers,
            exploration,
            {"choice_id": question.correct_option_id, "question_id": question.id},
        )
        assert resolved.status_code == 200
        body = resolved.json()
        if body["status"] != "in_room":
            break
        run = await crud.expedition_run.get_open_for_exploration(async_session, exploration.id)
        assert run is not None
        pinned = next(iter(run.flags["trivia_questions"].values()))
        answered = next(iter(run.flags.get("trivia_answered", {}).values()), 0)
        site = data_loader.get_expedition_site("raider_tollbooth")
        assert site is not None
        assert site.encounter is not None
        question = next(q for q in site.encounter.node.trivia_questions if q.id == pinned[answered])
    assert body is not None
    assert body["status"] == "cleared"
    assert body["finale_paid"] is True
    assert body["outcome"]["caps_gained"] >= 40
    assert body["node"]["options"] == []
    after = (await crud.exploration.get(async_session, exploration.id)).total_caps_found
    assert after > before
    duplicate = await _resolve(
        async_client,
        superuser_token_headers,
        exploration,
        {"choice_id": question.correct_option_id, "question_id": question.id},
    )
    assert duplicate.status_code == 400
    assert (await crud.exploration.get(async_session, exploration.id)).total_caps_found == after


async def test_site_trivia_invalid_answer_rejected(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    """An unknown answer id is rejected and leaves the pinned encounter untouched."""
    exploration, question, _ = await _enter_raider_tollbooth(
        async_client, superuser_token_headers, async_session, vault, dweller
    )
    before_run = await crud.expedition_run.get_open_for_exploration(async_session, exploration.id)
    assert before_run is not None
    before_questions = dict(before_run.flags["trivia_questions"])
    response = await _resolve(
        async_client, superuser_token_headers, exploration, {"choice_id": "not-an-option", "question_id": question.id}
    )
    assert response.status_code == 400
    run_after = await crud.expedition_run.get_open_for_exploration(async_session, exploration.id)
    assert run_after is not None
    assert run_after.status == ExpeditionRunStatus.IN_ROOM
    assert "combat" not in run_after.flags
    assert run_after.flags["trivia_questions"] == before_questions


async def test_site_trivia_wrong_answer_starts_combat(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    random.seed(11)
    exploration, question, _ = await _enter_raider_tollbooth(
        async_client, superuser_token_headers, async_session, vault, dweller
    )
    wrong_id = next(option.id for option in question.options if option.id != question.correct_option_id)
    resolved = await _resolve(
        async_client, superuser_token_headers, exploration, {"choice_id": wrong_id, "question_id": question.id}
    )
    assert resolved.status_code == 200
    body = resolved.json()
    assert body["status"] == "in_room"
    assert body["combat_state"] is not None
    assert body["node"]["options"] == []
    assert "Wrong answer" in body["outcome"]["text"]
    run_after = await crud.expedition_run.get_open_for_exploration(async_session, exploration.id)
    assert run_after is not None
    assert run_after.flags["combat"]
    strike = await _resolve(async_client, superuser_token_headers, exploration, {})
    assert strike.status_code == 200
    strike_body = strike.json()
    assert strike_body["status"] == "in_room"
    assert strike_body["combat_state"] is not None
    rejected = await _resolve(async_client, superuser_token_headers, exploration, {"choice_id": wrong_id})
    assert rejected.status_code == 400


async def _party_scene(session, vault, leader, size):
    """A server-provisioned combat scenario. Normal map dispatches stay outside sites."""
    exploration = await _start(session, vault, leader)
    party = [leader]
    for _ in range(size - 1):
        member = await crud.dweller.create(
            session, obj_in=DwellerCreate(**create_fake_adult_dweller(), vault_id=vault.id)
        )
        party.append(member)
    team = Team(vault_id=vault.id, exploration_id=exploration.id)
    session.add(team)
    await session.flush()
    for slot, member in enumerate(party, 1):
        member.health = member.max_health = 100
        member.radiation = 0
        session.add(TeamMember(team_id=team.id, dweller_id=member.id, slot_number=slot, status="assigned"))
    exploration.team_id = team.id
    exploration.events = [*exploration.events, {"event": ALL_SITES_SCENARIO_EVENT, "type": "scenario"}]
    await session.commit()
    return exploration, party


@pytest.mark.parametrize("size", [1, 2, 3])
async def test_party_scene_turn_and_retreat(async_client, superuser_token_headers, async_session, vault, dweller, size):
    exploration, party = await _party_scene(async_session, vault, dweller, size)
    headers = superuser_token_headers
    response = await _enter(async_client, headers, exploration, "super_duper_mart")
    assert response.status_code == 200, response.text
    ids = [str(member.id) for member in party]
    fighters = response.json()["combat_state"]["fighters"]
    assert [f["id"] for f in fighters if not f["is_creature"]] == ids
    response = await _resolve(async_client, headers, exploration, {"expected_round": 0})
    assert response.status_code == 200
    combat = response.json()["combat_state"]
    assert [e["action"]["actor_id"] for e in combat["events"] if e["action"]] == ids
    assert all(f["active_skill"]["charge"] > 0 for f in combat["fighters"][:size])
    path = f"/explorations/{exploration.id}/site"
    retreat = await async_client.post(f"{path}/retreat", headers=headers)
    assert retreat.json()["status"] == "retreated"
    assert retreat.json()["combat_state"] == combat
    assert not retreat.json()["finale_paid"]
    assert (await async_client.get(path, headers=headers)).json() is None


async def _enemy_turn(session, exploration, party):
    run = await crud.expedition_run.get_open_for_exploration(session, exploration.id)
    assert run is not None
    combat = run.flags["combat"]
    run.flags = {
        **run.flags,
        "combat": {
            **combat,
            "next_attack_team": "B",
            "charges": {str(d.id): 100 for d in party},
            "opponents": [{**enemy, "power": 100} for enemy in combat["opponents"]],
        },
    }
    await session.commit()
    return run


async def test_party_knockout_and_skill_survive_reconnect(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    exploration, party = await _party_scene(async_session, vault, dweller, 3)
    headers = superuser_token_headers
    entered = await _enter(async_client, headers, exploration, "super_duper_mart")
    assert entered.status_code == 200
    ids = [str(member.id) for member in party]
    party[0].health = 1
    await _enemy_turn(async_session, exploration, party)
    wrong_turn = await _resolve(async_client, headers, exploration, {"use_skill": True, "fighter_id": ids[1]})
    assert wrong_turn.status_code == 400
    response = await _resolve(async_client, headers, exploration, {"expected_round": 0})
    assert response.status_code == 200
    path = f"/explorations/{exploration.id}/site"
    current = (await async_client.get(path, headers=headers)).json()
    assert current["combat_state"] == response.json()["combat_state"]
    hp = [f["health"] for f in current["combat_state"]["fighters"][:3]]
    assert hp[0] == 0
    assert 0 < hp[1] < 100
    assert hp[2] == 100
    for member, health in zip(party, hp, strict=True):
        await async_session.refresh(member)
        assert member.health == max(1, health)
        assert not member.is_dead
    assert (await async_client.post(f"{path}/retreat", headers=headers)).status_code == 200
    resumed = await _enter(async_client, headers, exploration, "super_duper_mart")
    assert resumed.json()["combat_state"] == current["combat_state"]
    payload = {"expected_round": 1, "use_skill": True}
    for invalid in (ids[0], str(uuid4()), None):
        rejected = await _resolve(async_client, headers, exploration, {**payload, "fighter_id": invalid})
        assert rejected.status_code == 400
    payload["fighter_id"] = ids[2]
    resolved = await _resolve(async_client, headers, exploration, payload)
    assert resolved.status_code == 200
    state = resolved.json()["combat_state"]
    actions = [e["action"] for e in state["events"] if e["action"]]
    assert [a["actor_id"] for a in actions if a["skill"]] == [ids[2]]
    assert all(a["actor_id"] != ids[0] for a in actions)
    assert state["fighters"][1]["active_skill"]["charge"] == 100
    assert state["fighters"][2]["active_skill"]["charge"] < 100
    assert (await _resolve(async_client, headers, exploration, payload)).status_code == 409


async def test_all_down_resumes_without_payout(async_client, superuser_token_headers, async_session, vault, dweller):
    exploration, party = await _party_scene(async_session, vault, dweller, 2)
    for member in party:
        member.health = 1
    await async_session.commit()
    headers = superuser_token_headers
    assert (await _enter(async_client, headers, exploration, "super_duper_mart")).status_code == 200
    await _enemy_turn(async_session, exploration, party)
    defeat = (await _resolve(async_client, headers, exploration, {})).json()
    assert defeat["status"] == "defeated"
    assert not defeat["finale_paid"]
    assert all(f["health"] == 0 for f in defeat["combat_state"]["fighters"][:2])
    await async_session.refresh(exploration)
    assert exploration.paused_at is None
    assert exploration.total_caps_found == 0
    assert all(member.health == 1 and not member.is_dead for member in party)


async def test_party_turn_rollback(async_session, vault, dweller):
    exploration, party = await _party_scene(async_session, vault, dweller, 2)
    eid = exploration.id
    await expedition_service.enter_run(async_session, eid, "super_duper_mart")
    run = await _enemy_turn(async_session, exploration, party)
    ids = [member.id for member in party]
    before = (run.flags, exploration.events, exploration.paused_at, exploration.total_caps_found)

    def fail_commit(session):
        assert all(member.health < 100 for member in party)
        raise RuntimeError("late turn failure")

    event.listen(async_session.sync_session, "before_commit", fail_commit, once=True)
    with pytest.raises(RuntimeError, match="late turn failure"):
        await expedition_service.resolve_node(async_session, eid, ExpeditionResolveRequest())
    await async_session.rollback()
    saved = await crud.exploration.get(async_session, eid)
    current = await crud.expedition_run.get_open_for_exploration(async_session, eid)
    assert current is not None
    assert (current.flags, saved.events, saved.paused_at, saved.total_caps_found) == before
    for member_id in ids:
        assert (await crud.dweller.get(async_session, member_id)).health == 100
    assert not async_session.info.get("deferred_notification_deliveries")


async def test_three_fighters_clear_once(async_client, superuser_token_headers, async_session, vault, dweller):
    exploration, _ = await _party_scene(async_session, vault, dweller, 3)
    headers = superuser_token_headers
    offers = await async_client.get(f"/explorations/{exploration.id}/site/available", headers=headers)
    assert any(site["id"] == "super_duper_mart" and site["room_total"] == 1 for site in offers.json())
    assert (await _enter(async_client, headers, exploration, "super_duper_mart")).status_code == 200
    for turn in range(20):
        result = await _resolve(async_client, headers, exploration, {"expected_round": turn})
        assert result.status_code == 200, result.text
        if result.json()["status"] != "in_room":
            break
    assert result.json()["status"] == "cleared"
    assert result.json()["finale_paid"]
    await async_session.refresh(exploration)
    assert exploration.paused_at is None
    caps = exploration.total_caps_found
    assert caps > 0
    assert (await _resolve(async_client, headers, exploration, {})).status_code == 400
    await async_session.refresh(exploration)
    assert exploration.total_caps_found == caps


async def test_oversized_party_cannot_pause_journey(
    async_client, superuser_token_headers, async_session, vault, dweller
):
    exploration, _ = await _party_scene(async_session, vault, dweller, 4)
    rejected = await _enter(async_client, superuser_token_headers, exploration, "super_duper_mart")
    assert rejected.status_code == 400
    await async_session.refresh(exploration)
    assert exploration.paused_at is None
    assert await crud.expedition_run.get_open_for_exploration(async_session, exploration.id) is None
