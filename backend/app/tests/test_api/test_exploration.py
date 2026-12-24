import math
from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import update
from sqlmodel import select

from app import crud
from app.core.config import settings
from app.core.enums import DwellerLocationRelationEnum, ExplorationStatus
from app.crud.vault_slot import vault_slot
from app.models.dweller import Dweller
from app.models.exploration import Exploration
from app.models.team import Team, TeamMember
from app.models.world_location import VaultLocationState, WorldLocation
from app.schemas.vault import VaultCreateWithUserID
from app.services.exploration_service import dispatch_travel_hours, exploration_service
from app.services.map import bio_registration
from app.tests.factory.dwellers import create_fake_dweller
from app.utils.time import utcnow

SPECIAL = ("strength", "perception", "endurance", "charisma", "intelligence", "agility", "luck")


async def _claim_slot(session, vault) -> None:
    # Dispatches originate from the vault's slot placement; claim one.
    await vault_slot.claim_next(db_session=session, vault_id=vault.id)
    await session.commit()


async def _send(session, vault, dweller, **kwargs) -> Exploration:
    return await exploration_service.send_dweller(session, vault.id, dweller.id, duration=4, **kwargs)


async def _red_rock_state(session, vault, dweller) -> VaultLocationState:
    await bio_registration.register_bio_places(session, dweller, origin_place="Red Rocket", visited_places=[])
    result = await session.execute(
        select(VaultLocationState)
        .join(WorldLocation, WorldLocation.id == VaultLocationState.location_id)
        .where(VaultLocationState.vault_id == vault.id, WorldLocation.name == "Red Rocket")
    )
    return result.scalar_one()


async def _target_ready(session, vault, dweller) -> VaultLocationState:
    await _claim_slot(session, vault)
    state = await _red_rock_state(session, vault, dweller)
    await crud.world_location.link_dweller(
        session, dweller.id, state.location_id, DwellerLocationRelationEnum.VISITED, is_unlocked=True
    )
    return state


async def _arrived(session, run) -> None:
    # Arrival finalizes the return leg; pretend the travel time elapsed.
    run.return_completes_at = utcnow() - timedelta(seconds=1)
    session.add(run)
    await session.commit()


async def _make_exploration(session, vault, anchor) -> Exploration:
    run = Exploration(
        dweller_id=anchor.id,
        vault_id=vault.id,
        duration=4,
        **{f"dweller_{stat}": 5 for stat in SPECIAL},
    )
    session.add(run)
    await session.commit()
    return run


async def _attach_dispatch_team(session, vault, run, dwellers) -> Team:
    team = Team(vault_id=vault.id, exploration_id=run.id)
    session.add(team)
    await session.flush()
    session.add_all(
        [
            TeamMember(team_id=team.id, dweller_id=dweller.id, slot_number=slot, status="assigned")
            for slot, dweller in enumerate(dwellers, start=1)
        ]
    )
    run.team_id = team.id
    session.add(run)
    await session.commit()
    return team


@pytest.mark.smoke
async def test_send_dweller_to_wasteland_success(
    async_client, superuser_token_headers, async_session, vault, dweller, room
) -> None:
    dweller.room_id = room.id
    await async_session.commit()
    response = await async_client.post(
        f"/explorations/send?vault_id={vault.id}",
        json={"dweller_id": str(dweller.id), "duration": 4},
        headers=superuser_token_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["dweller_id"] == str(dweller.id)
    assert data["vault_id"] == str(vault.id)
    assert data["status"] == ExplorationStatus.ACTIVE
    assert data["duration"] == 4

    # SPECIAL stats are captured on the run.
    assert tuple(data[f"dweller_{stat}"] for stat in SPECIAL) == tuple(getattr(dweller, stat) for stat in SPECIAL)

    assert data["total_distance"] == 0
    assert data["total_caps_found"] == 0
    assert data["enemies_encountered"] == 0
    assert data["events"] == []
    assert data["loot_collected"] == []
    await async_session.refresh(dweller)
    assert dweller.room_id is None


async def test_send_routes_to_clear_when_target_given(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    state = await _target_ready(async_session, vault, dweller)
    response = await async_client.post(
        f"/explorations/send?vault_id={vault.id}",
        json={"dweller_ids": [str(dweller.id)], "target_location_id": str(state.location_id)},
        headers=superuser_token_headers,
    )
    assert response.status_code == 200
    assert response.json()["target_location_id"] == str(state.location_id)

    run = await crud.exploration.get_by_dweller(async_session, dweller_id=dweller.id)
    assert run is not None
    assert run.target_location_id == state.location_id
    assert run.team_id is not None


async def test_send_validates_roster(async_client, superuser_token_headers, vault, dweller) -> None:
    dweller_id = str(dweller.id)
    for payload, status in (
        ({"dweller_ids": [dweller_id, dweller_id]}, 400),
        ({"duration": 4}, 400),
        ({"dweller_id": dweller_id, "dweller_ids": [dweller_id]}, 422),
    ):
        response = await async_client.post(
            f"/explorations/send?vault_id={vault.id}", json=payload, headers=superuser_token_headers
        )
        assert response.status_code == status


async def test_send_rejects_locked_target(async_client, superuser_token_headers, async_session, vault, dweller) -> None:
    state = await _red_rock_state(async_session, vault, dweller)
    response = await async_client.post(
        f"/explorations/send?vault_id={vault.id}",
        json={"dweller_ids": [str(dweller.id)], "target_location_id": str(state.location_id)},
        headers=superuser_token_headers,
    )
    assert response.status_code == 400


async def test_list_explorations_empty(async_client, superuser_token_headers, vault) -> None:
    response = await async_client.get(
        f"/explorations/vault/{vault.id}?active_only=true", headers=superuser_token_headers
    )
    assert response.status_code == 200
    assert response.json() == []


async def test_dispatch_dweller_success_and_listing(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    state = await _target_ready(async_session, vault, dweller)
    response = await async_client.post(
        f"/explorations/dispatch?vault_id={vault.id}",
        json={"dweller_ids": [str(dweller.id)], "location_id": str(state.location_id)},
        headers=superuser_token_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["dweller_id"] == str(dweller.id)
    assert data["vault_id"] == str(vault.id)
    assert data["status"] == ExplorationStatus.ACTIVE
    assert data["target_location_id"] == str(state.location_id)

    run = await crud.exploration.get_by_dweller(async_session, dweller_id=dweller.id)
    assert run is not None
    assert run.target_location_id == state.location_id
    assert run.clear_tier == 0
    assert run.team_id is not None

    listed = await async_client.get(f"/explorations/vault/{vault.id}?active_only=true", headers=superuser_token_headers)
    assert listed.status_code == 200
    payload = listed.json()
    assert len(payload) == 1
    assert payload[0]["target_location_id"] == str(state.location_id)


async def test_list_explorations_includes_paused_at(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    run = await _send(async_session, vault, dweller)
    run.paused_at = utcnow()
    async_session.add(run)
    await async_session.commit()

    response = await async_client.get(
        f"/explorations/vault/{vault.id}?active_only=true", headers=superuser_token_headers
    )
    assert response.status_code == 200
    row = next(item for item in response.json() if item["id"] == str(run.id))
    assert row["paused_at"] is not None


async def test_get_exploration_details_reports_pack_capacity(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    run = await _send(async_session, vault, dweller)
    run.dweller_strength = 3
    run.add_loot(item_name="Desk Fan", quantity=2, rarity="Common", item_type="junk")
    run.add_loot(item_name="Stimpak", rarity="Common", item_type="stimpak")
    async_session.add(run)
    await async_session.commit()
    await crud.exploration.add_event(
        async_session,
        exploration_id=run.id,
        event_type="loot_found",
        description="Found a cool item",
        loot={"item": {"name": "Desk Fan", "rarity": "Common", "value": 10}, "caps": 15},
    )

    response = await async_client.get(f"/explorations/{run.id}", headers=superuser_token_headers)

    assert response.status_code == 200
    data = response.json()
    assert data["id"] == str(run.id)
    assert data["dweller_strength"] == 3
    # 15 + 2 * 3; the stimpak rides in the pouch and the Desk Fan stack takes two slots.
    assert data["carry_capacity"] == 21
    assert data["pack_slots_used"] == 2
    assert [event["description"] for event in data["events"]] == ["Found a cool item"]


async def test_list_explorations_reports_pack_and_activity(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    """The list payload feeds the explorer card; it must carry loot, events and pack figures."""
    run = await _send(async_session, vault, dweller)
    run.dweller_strength = 3
    run.add_loot(item_name="Desk Fan", quantity=2, rarity="Common", item_type="junk")
    run.add_loot(item_name="Stimpak", rarity="Common", item_type="stimpak")
    async_session.add(run)
    await async_session.commit()
    await crud.exploration.add_event(
        async_session,
        exploration_id=run.id,
        event_type="loot_found",
        description="Found a cool item",
        loot={"item": {"name": "Desk Fan", "rarity": "Common", "value": 10}, "caps": 15},
    )

    response = await async_client.get(
        f"/explorations/vault/{vault.id}?active_only=true", headers=superuser_token_headers
    )

    assert response.status_code == 200
    row = next(item for item in response.json() if item["id"] == str(run.id))
    assert row["dweller_strength"] == 3
    assert row["carry_capacity"] == 21
    assert row["pack_slots_used"] == 2
    assert [item["item_name"] for item in row["loot_collected"]] == ["Desk Fan", "Stimpak"]
    assert [event["description"] for event in row["events"]] == ["Found a cool item"]


async def test_get_exploration_details_serializes_legacy_null_trail(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    """Rows predating the trail column store NULL; the detail endpoint must still answer 200."""
    run = await _send(async_session, vault, dweller)
    await async_session.execute(update(Exploration).where(Exploration.id == run.id).values(trail=None))
    await async_session.commit()

    response = await async_client.get(f"/explorations/{run.id}", headers=superuser_token_headers)

    assert response.status_code == 200
    assert response.json()["trail"] == []


async def test_get_exploration_progress(async_client, superuser_token_headers, async_session, vault, dweller) -> None:
    run = await _send(async_session, vault, dweller)
    response = await async_client.get(f"/explorations/{run.id}/progress", headers=superuser_token_headers)
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == str(run.id)
    assert data["status"] == ExplorationStatus.ACTIVE
    for field in ("progress_percentage", "time_remaining_seconds", "elapsed_time_seconds", "events", "loot_collected"):
        assert field in data
    assert 0 <= data["progress_percentage"] <= 100


@pytest.mark.parametrize("paused", [False, True])
async def test_elapsed_time_stops_when_the_run_ends(
    async_client, superuser_token_headers, async_session, vault, dweller, paused
) -> None:
    run = await _send(async_session, vault, dweller)
    run.start_time = utcnow() - timedelta(days=100)
    run.complete()
    run.end_time = run.start_time + timedelta(hours=8)
    run.paused_at = run.start_time + timedelta(hours=2) if paused else None
    await async_session.commit()

    response = await async_client.get(f"/explorations/{run.id}/progress", headers=superuser_token_headers)

    assert response.json()["elapsed_time_seconds"] == 8 * 3600


@pytest.mark.parametrize(
    ("recalled", "distance", "enemies", "terminal"),
    [(True, 10, 2, ExplorationStatus.RECALLED), (False, 50, 5, ExplorationStatus.COMPLETED)],
)
async def test_recall_and_complete_pay_only_on_arrival(
    async_client, superuser_token_headers, async_session, vault, dweller, recalled, distance, enemies, terminal
) -> None:
    run = await _send(async_session, vault, dweller)
    await crud.exploration.add_loot(
        async_session, exploration_id=run.id, item_name="Desk Fan", quantity=1, rarity="Rare"
    )
    run = await crud.exploration.update_stats(
        async_session, exploration_id=run.id, caps=100, distance=distance, enemies=enemies
    )
    if not recalled:
        run.start_time = utcnow() - timedelta(hours=run.duration)
        async_session.add(run)
        await async_session.commit()
    initial_caps = vault.bottle_caps

    action = "recall" if recalled else "complete"
    response = await async_client.post(f"/explorations/{run.id}/{action}", json={}, headers=superuser_token_headers)
    assert response.status_code == 200
    data = response.json()
    # The action only starts the return leg: no rewards and no loot until arrival.
    assert data["exploration"]["status"] == ExplorationStatus.RETURNING
    assert data["exploration"]["return_completes_at"] is not None
    assert data["rewards_summary"] is None

    await async_session.refresh(vault)
    assert vault.bottle_caps == initial_caps

    await async_session.refresh(run)
    await _arrived(async_session, run)
    arrival = await async_client.post(f"/explorations/{run.id}/complete", json={}, headers=superuser_token_headers)
    assert arrival.status_code == 200
    arrival_data = arrival.json()
    assert arrival_data["exploration"]["status"] == terminal
    assert arrival_data["exploration"]["end_time"] is not None
    rewards = arrival_data["rewards_summary"]
    assert (rewards["caps"], rewards["distance"], rewards["enemies_defeated"]) == (100, distance, enemies)
    assert bool(rewards.get("recalled_early")) is recalled
    if recalled:
        assert "progress_percentage" in rewards
    else:
        assert rewards["experience"] > 0

    await async_session.refresh(vault)
    assert vault.bottle_caps == initial_caps + 100


async def test_generate_event_success(async_client, superuser_token_headers, async_session, vault, dweller) -> None:
    run = await _send(async_session, vault, dweller)
    response = await async_client.post(
        f"/explorations/{run.id}/generate_event", json={}, headers=superuser_token_headers
    )
    assert response.status_code == 200
    # Event generation is probabilistic; the run itself is always returned.
    assert response.json()["id"] == str(run.id)


async def test_generate_event_denies_a_vault_owner(
    async_client, async_session, normal_user_token_headers, vault_data
) -> None:
    """Forcing an event roll is a debugging hook; owning the exploration is not enough."""
    owner = await crud.user.get_by_email(async_session, email=settings.EMAIL_TEST_USER)
    assert owner is not None
    own_vault = await crud.vault.create(async_session, obj_in=VaultCreateWithUserID(**vault_data, user_id=owner.id))
    anchor = Dweller(**create_fake_dweller(), vault_id=own_vault.id)
    async_session.add(anchor)
    await async_session.commit()
    run = await _make_exploration(async_session, own_vault, anchor)

    response = await async_client.post(
        f"/explorations/{run.id}/generate_event", json={}, headers=normal_user_token_headers
    )

    assert response.status_code == 403
    # Proves the superuser gate fired, not merely the exploration-access check.
    assert "privileges" in str(response.json()).lower()


async def test_get_exploration_party_returns_slot_ordered_members(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    party = [
        dweller,
        Dweller(**create_fake_dweller(), vault_id=vault.id),
        Dweller(**create_fake_dweller(), vault_id=vault.id),
    ]
    async_session.add_all(party[1:])
    await async_session.commit()
    run = await _make_exploration(async_session, vault, dweller)
    await _attach_dispatch_team(async_session, vault, run, party)

    response = await async_client.get(f"/explorations/vault/{vault.id}/{run.id}/party", headers=superuser_token_headers)
    assert response.status_code == 200
    data = response.json()
    assert [member["slot_number"] for member in data] == [1, 2, 3]
    assert [member["dweller_id"] for member in data] == [str(d.id) for d in party]
    assert data[0]["exploration_id"] == str(run.id)
    assert data[0]["vault_id"] == str(vault.id)
    assert data[0]["status"] == "assigned"


async def test_get_exploration_party_answers_404_for_a_missing_run_or_a_foreign_vault(
    async_client,
    async_session,
    vault,
    dweller,
    vault_data,
    superuser,
    superuser_token_headers,
    normal_user_token_headers,
) -> None:
    run = await _make_exploration(async_session, vault, dweller)
    foreign_vault = await crud.vault.create(
        async_session, obj_in=VaultCreateWithUserID(**vault_data, user_id=superuser.id)
    )
    missing = await async_client.get(f"/explorations/vault/{vault.id}/{uuid4()}/party", headers=superuser_token_headers)
    elsewhere = await async_client.get(
        f"/explorations/vault/{foreign_vault.id}/{run.id}/party", headers=superuser_token_headers
    )
    foreign = await async_client.get(
        f"/explorations/vault/{vault.id}/{run.id}/party", headers=normal_user_token_headers
    )
    assert (missing.status_code, elsewhere.status_code, foreign.status_code) == (404, 404, 404)


async def test_get_exploration_party_empty_for_free_roam_run(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    run = await _make_exploration(async_session, vault, dweller)
    response = await async_client.get(f"/explorations/vault/{vault.id}/{run.id}/party", headers=superuser_token_headers)
    assert response.status_code == 200
    assert response.json() == []


async def test_complete_before_duration_returns_400(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    run = await _send(async_session, vault, dweller)
    response = await async_client.post(f"/explorations/{run.id}/complete", json={}, headers=superuser_token_headers)
    assert response.status_code == 400
    assert "has not finished yet" in response.json()["detail"].lower()
    await async_session.refresh(run)
    assert run.status == ExplorationStatus.ACTIVE


async def test_complete_and_recall_finished_exploration_returns_400(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    run = await _send(async_session, vault, dweller)
    await exploration_service.recall_exploration_with_data(async_session, run.id)
    await async_session.refresh(run)
    await _arrived(async_session, run)
    await exploration_service.complete_exploration_with_data(async_session, run.id)
    await async_session.refresh(run)
    assert run.status != ExplorationStatus.ACTIVE

    for action in ("recall", "complete"):
        response = await async_client.post(f"/explorations/{run.id}/{action}", json={}, headers=superuser_token_headers)
        assert response.status_code == 400
        assert "not active" in response.json()["detail"].lower()


@pytest.mark.parametrize(("missing_run", "headers", "expected"), [(True, "superuser", 404), (False, "owner", 404)])
async def test_sell_overflow_bulk_guards_missing_run_and_foreign_vault(
    async_client,
    async_session,
    vault,
    dweller,
    superuser_token_headers,
    normal_user_token_headers,
    missing_run,
    headers,
    expected,
) -> None:
    """The bulk sale shares the single-item access guard: an unknown run and a foreign vault both answer 404."""
    run = await _make_exploration(async_session, vault, dweller)
    run_id = uuid4() if missing_run else run.id
    response = await async_client.post(
        f"/explorations/{run_id}/overflow/sell-bulk",
        headers=superuser_token_headers if headers == "superuser" else normal_user_token_headers,
    )
    assert response.status_code == expected


async def test_redirect_refuses_a_run_that_is_not_a_roam_under_way(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    run = await _send(async_session, vault, dweller)
    response = await async_client.post(
        f"/explorations/{run.id}/redirect", json={"location_id": str(uuid4())}, headers=superuser_token_headers
    )
    assert response.status_code == 400
    assert "under way" in response.json()["detail"]


@pytest.mark.usefixtures("default_world_snapshot")
async def test_route_preview_takes_a_found_road_and_hides_unknown_places(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    from app.services.world_snapshot_service import world_snapshot_service
    from app.utils.road_routes import ROAD_TIME
    from app.utils.vault_slots import slot_coords

    state = await _target_ready(async_session, vault, dweller)
    location = await crud.world_location.get_registry(async_session, state.location_id)
    slot = await vault_slot.get_by_vault(async_session, vault.id)
    origin, target = slot_coords(slot.slot_index), (location.coord_x, location.coord_y)
    snapshot = await world_snapshot_service.get_or_generate(async_session)
    snapshot.roads = {
        "checksum": f"road-{uuid4()}",
        "segments": [{"id": "door-to-door", "kind": "highway", "points": [list(origin), list(target)]}],
    }
    async_session.add(snapshot)
    await async_session.commit()

    url = f"/explorations/route-preview?vault_id={vault.id}&location_id={state.location_id}"
    response = await async_client.get(url, headers=superuser_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["on_road"] is True
    assert body["points"][0] == pytest.approx(list(origin))
    assert body["points"][-1] == pytest.approx(list(target))
    assert body["hours"] == dispatch_travel_hours(math.dist(origin, target) * ROAD_TIME)

    # A place the vault has not found must not reveal a route, and a run can only be previewed by its own vault.
    other = await crud.world_location.get_or_create_location(async_session, "Nowhere Diner", coords=(10.0, 10.0))
    hidden = await async_client.get(
        f"/explorations/route-preview?vault_id={vault.id}&location_id={other.id}", headers=superuser_token_headers
    )
    missing = await async_client.get(f"{url}&exploration_id={uuid4()}", headers=superuser_token_headers)
    assert (hidden.status_code, missing.status_code) == (400, 404)


@pytest.mark.usefixtures("default_world_snapshot")
async def test_found_tollbooths_show_on_the_map_and_on_a_route_that_passes_them(
    async_client, superuser_token_headers, async_session, vault, dweller, monkeypatch
) -> None:
    from app.core.game_config import game_config
    from app.services.map import discovery
    from app.services.world_snapshot_service import world_snapshot_service
    from app.utils.places import WORLD_SCALE
    from app.utils.road_routes import BOOTH_CLEARANCE, _explored_at
    from app.utils.vault_slots import all_slot_coords, slot_coords

    state = await _target_ready(async_session, vault, dweller)
    location = await crud.world_location.get_registry(async_session, state.location_id)
    slot = await vault_slot.get_by_vault(async_session, vault.id)
    origin, target = slot_coords(slot.slot_index), (location.coord_x, location.coord_y)
    explored, tiles = await discovery.vault_explored(async_session, vault.id)
    # Two highways meet on the way: the first explored point along it clear of every slot (a tier 3 booth).
    junction = next(
        point
        for f in (i / 20 for i in range(1, 20))
        if (
            point := (
                round(origin[0] + (target[0] - origin[0]) * f, 4),
                round(origin[1] + (target[1] - origin[1]) * f, 4),
            )
        )
        and min(math.dist(point, s) for s in all_slot_coords()) >= BOOTH_CLEARANCE
        and _explored_at(point, explored, tiles)
    )
    snapshot = await world_snapshot_service.get_or_generate(async_session)
    snapshot.roads = {
        "checksum": f"road-{uuid4()}",
        "segments": [
            {"id": "in", "kind": "highway", "points": [list(origin), list(junction)]},
            {"id": "out", "kind": "highway", "points": [list(junction), list(target)]},
        ],
    }
    async_session.add(snapshot)
    await async_session.commit()
    url = f"/explorations/route-preview?vault_id={vault.id}&location_id={state.location_id}"
    booth_id = f"booth-{junction[0]:.2f}-{junction[1]:.2f}"

    dark_preview = (await async_client.get(url, headers=superuser_token_headers)).json()
    dark_map = (await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)).json()
    monkeypatch.setattr(game_config.features, "road_tollbooths", True)
    preview = (await async_client.get(url, headers=superuser_token_headers)).json()
    atlas = (await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)).json()

    assert (dark_preview["tollbooths"], dark_preview["toll"], dark_map["tollbooths"]) == ([], 0, [])
    assert preview["on_road"] is True
    assert (preview["tollbooths"], preview["toll"]) == ([booth_id], game_config.exploration.road_tolls[2])
    assert atlas["tollbooths"] == [
        {
            "id": booth_id,
            "coord_x": round(junction[0] * WORLD_SCALE, 1),
            "coord_y": round(junction[1] * WORLD_SCALE, 1),
            "tier": 3,
            "toll": game_config.exploration.road_tolls[2],
        }
    ]


@pytest.mark.usefixtures("default_world_snapshot")
async def test_route_preview_for_a_redirect_starts_where_the_explorer_stands(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    state = await _target_ready(async_session, vault, dweller)
    location = await crud.world_location.get_registry(async_session, state.location_id)
    run = await _send(async_session, vault, dweller, heading_degrees=90.0)
    # Last settled six minutes ago at the door: the explorer has walked on since (one unit at speed 10).
    run.start_time -= timedelta(minutes=6)
    run.position_as_of = run.start_time
    run.trail[0]["t"] = run.start_time.isoformat()
    async_session.add(run)
    await async_session.commit()
    saved = (run.pos_x, run.pos_y, run.position_as_of, len(run.trail))
    run_id, origin_x, origin_y = run.id, run.origin_x, run.origin_y

    response = await async_client.get(
        f"/explorations/route-preview?vault_id={vault.id}&location_id={state.location_id}&exploration_id={run_id}",
        headers=superuser_token_headers,
    )

    assert response.status_code == 200
    start = response.json()["points"][0]
    assert start[0] == pytest.approx(origin_x + 1, abs=0.05)
    assert start[1] == pytest.approx(origin_y)
    assert response.json()["points"][-1] == pytest.approx([location.coord_x, location.coord_y])
    # A preview is a read: the run itself has not moved.
    async_session.expunge_all()
    run = await crud.exploration.get(async_session, run_id)
    assert (run.pos_x, run.pos_y, run.position_as_of, len(run.trail)) == saved


@pytest.mark.usefixtures("default_world_snapshot")
async def test_answering_a_tollbooth_needs_a_stopped_explorer_and_a_known_choice(
    async_client, superuser_token_headers, async_session, vault, dweller
) -> None:
    await _claim_slot(async_session, vault)
    run = await _send(async_session, vault, dweller, heading_degrees=90.0)
    url = f"/explorations/{run.id}/tollbooth?vault_id={vault.id}"

    walking = await async_client.post(
        url, json={"booth_id": "booth-1.00-1.00", "choice": "pay"}, headers=superuser_token_headers
    )
    unknown = await async_client.post(
        url, json={"booth_id": "booth-1.00-1.00", "choice": "bribe"}, headers=superuser_token_headers
    )

    assert (walking.status_code, unknown.status_code) == (409, 422)
    assert "not stopped at that tollbooth" in walking.json()["detail"]
