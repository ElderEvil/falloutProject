from typing import cast

import pytest

from app import crud
from app.core.combat_zone import COMBAT_ZONE_NAME, COMBAT_ZONE_NORMALIZED
from app.core.enums import DwellerLocationRelationEnum, LocationTypeEnum, PlaceKindEnum
from app.core.game_config import game_config
from app.crud.vault_slot import vault_slot
from app.crud.world_location import world_location as wl_crud
from app.models.user import User
from app.models.world_location import WorldLocation
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreate
from app.services.collectible_service import collectible_service
from app.services.dweller_service import dweller_service
from app.services.map import bio_registration
from app.services.world_snapshot_service import world_snapshot_service
from app.utils.world_terrain import wire_to_tile


async def test_get_vault_map_includes_bio_places(
    async_client, async_session, superuser_token_headers, vault, dweller
) -> None:
    await bio_registration.register_bio_places(
        async_session, dweller, origin_place="Megaton", visited_places=["Rivet City", "Tenpenny Tower"]
    )
    # Second dweller also from Megaton (use create_random for full defaults)
    dw2 = await dweller_service.create_random_dweller(async_session, vault.id)
    assert dw2.vault_id == vault.id
    await bio_registration.register_bio_places(
        async_session,
        cast("bio_registration._MapDwellerLike", dw2),
        origin_place="Megaton",
        visited_places=["Tenpenny Tower"],
    )

    response = await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)
    assert response.status_code == 200
    data = response.json()
    # The fog mask ships with the map: explored around the home vault, fogged around unknown places.
    explored = data["explored"]
    assert len(explored) == 80 * 80

    def at(loc: dict) -> str:
        return explored[wire_to_tile(loc["coord_y"], 80) * 80 + wire_to_tile(loc["coord_x"], 80)]

    home = next(loc for loc in data["locations"] if loc["type"] == LocationTypeEnum.HOME_VAULT)
    assert at(home) == "1"
    assert set(explored) == {"0", "1"}
    locations_with_dwellers = [loc for loc in data["locations"] if loc["dwellers"]]
    assert len(locations_with_dwellers) >= 1
    first_dwellers = locations_with_dwellers[0]["dwellers"]
    assert len(first_dwellers) >= 1
    ref = first_dwellers[0]
    assert "dweller_id" in ref
    assert "first_name" in ref
    assert "relation" in ref
    # The group taxonomy rides along: the catalog ships and known names resolve.
    assert data["place_groups"], "map payload carries the group catalog"
    assert "settlement" in {group["key"] for group in data["place_groups"]}
    megaton = next(loc for loc in data["locations"] if loc["name"] == "Megaton")
    assert megaton["group_key"] == "settlement"


async def test_get_vault_map_includes_discoverable_player_vaults(
    async_client, async_session, superuser_token_headers, vault
) -> None:
    await vault_slot.claim_next(db_session=async_session, vault_id=vault.id)
    await async_session.commit()
    response = await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)
    assert response.status_code == 200
    player_vaults = response.json()["player_vaults"]
    mine = next((pv for pv in player_vaults if pv["vault_id"] == str(vault.id)), None)
    assert mine is not None
    assert mine["number"] == vault.number
    assert mine["is_mine"] is True
    owner = await async_session.get(User, vault.user_id)
    assert mine["owner_username"] == owner.username
    assert all(0 < pv["coord_x"] < 160 and 0 < pv["coord_y"] < 160 for pv in player_vaults)


async def test_get_location_detail_with_dwellers(
    async_client, async_session, superuser_token_headers, vault, dweller
) -> None:
    await bio_registration.register_bio_places(async_session, dweller, origin_place="Rivet City", visited_places=[])
    loc = await wl_crud.get_registry_by_normalized(async_session, "rivet city")
    assert loc is not None
    response = await async_client.get(f"/map/vault/{vault.id}/locations/{loc.id}", headers=superuser_token_headers)
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == str(loc.id)
    assert data["type"] == LocationTypeEnum.ORIGIN
    assert len(data["dwellers"]) >= 1
    ref = data["dwellers"][0]
    assert ref["dweller_id"] == str(dweller.id)
    assert ref["first_name"] == dweller.first_name
    assert ref["relation"] == DwellerLocationRelationEnum.ORIGIN


async def test_world_roads_api_is_authenticated_and_reads_the_persisted_layer(
    async_client, async_session, superuser_token_headers
) -> None:
    assert (await async_client.get("/map/world")).status_code == 401
    snapshot = await world_snapshot_service.get_or_generate(async_session)
    response = await async_client.get("/map/world", headers=superuser_token_headers)
    assert response.status_code == 200
    data = response.json()
    assert data["roads"] == snapshot.roads
    assert data["terrain"] == snapshot.terrain
    assert data["roads"]["base_checksum"] == data["snapshot_checksum"]
    assert set(data["roads"]) == {"version", "base_checksum", "checksum", "segments"}
    assert data["roads"]["segments"]
    assert all("tunnel" not in segment for segment in data["roads"]["segments"])
    snapshot.roads = None
    await async_session.commit()
    response = await async_client.get("/map/world", headers=superuser_token_headers)
    assert response.json()["roads"] is None
    await async_session.refresh(snapshot)
    assert snapshot.roads is None  # reads do not backfill


async def _combat_zone(async_client, vault, headers):
    payload = (await async_client.get(f"/map/vault/{vault.id}", headers=headers)).json()
    return payload["combat_zone"]


async def test_the_combat_zone_appears_only_after_a_dweller_unlocks_it(
    async_client, async_session, superuser_token_headers, vault, dweller
) -> None:
    """A fog entry is an anonymous hint; only an unlocked dweller reveals the pin."""
    poi = WorldLocation(
        name=COMBAT_ZONE_NAME,
        normalized_name=COMBAT_ZONE_NORMALIZED,
        kind=PlaceKindEnum.PLACE,
        coord_x=4.0,
        coord_y=4.0,
    )
    async_session.add(poi)
    await async_session.flush()
    assert await _combat_zone(async_client, vault, superuser_token_headers) is None

    # A fog entry alone is a hint, not identity: the pin stays hidden.
    await wl_crud.get_or_create_state(
        async_session, vault_id=vault.id, location_id=poi.id, location_type=LocationTypeEnum.DISCOVERY
    )
    await async_session.commit()
    assert await _combat_zone(async_client, vault, superuser_token_headers) is None

    # Another vault's discovery must not leak this vault's pin.
    other_user = await crud.user.create(
        db_session=async_session,
        obj_in=UserCreate(username="combat_zone_other", email="combat_zone_other@example.com", password="testpass123"),
    )
    other_vault = await crud.vault.create_with_user_id(
        db_session=async_session, obj_in=VaultCreate(number=901), user_id=other_user.id
    )
    other_vault.population_max = 10
    async_session.add(other_vault)
    await async_session.commit()
    other_dweller = await dweller_service.create_random_dweller(async_session, other_vault.id)
    await wl_crud.link_dweller(
        async_session, other_dweller.id, poi.id, DwellerLocationRelationEnum.VISITED, is_unlocked=True
    )
    await async_session.commit()
    assert await _combat_zone(async_client, vault, superuser_token_headers) is None

    # This vault's dweller unlocks it: the pin appears with its identity.
    await wl_crud.link_dweller(async_session, dweller.id, poi.id, DwellerLocationRelationEnum.VISITED, is_unlocked=True)
    await async_session.commit()
    after = await _combat_zone(async_client, vault, superuser_token_headers)
    assert after is not None
    assert after["id"] == str(poi.id)


async def test_get_vault_map_hides_collectible_sets_while_the_feature_is_dark(
    async_client, superuser_token_headers, vault, monkeypatch
) -> None:
    """The catalog stays unadvertised until collectibles are enabled; no empty rows leak."""
    monkeypatch.setattr(game_config.features, "collectibles", False)
    response = await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)

    assert response.status_code == 200
    assert response.json()["collectible_sets"] == []


async def test_get_vault_map_reports_collectible_set_progress(
    async_client, async_session, superuser_token_headers, vault, dweller, monkeypatch
) -> None:
    monkeypatch.setattr(game_config.features, "collectibles", True)
    site = WorldLocation(
        name="Poseidon Energy", normalized_name="poseidon energy", kind=PlaceKindEnum.PLACE, coord_x=4.0, coord_y=4.0
    )
    async_session.add(site)
    await async_session.flush()
    await wl_crud.get_or_create_state(
        async_session, vault_id=vault.id, location_id=site.id, location_type=LocationTypeEnum.DISCOVERY
    )
    for key in ("grognak_barbarian", "astounding_tales"):
        assert await collectible_service.award(async_session, vault_id=vault.id, dweller=dweller, collectible_key=key)
    await async_session.commit()
    response = await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)
    assert response.status_code == 200
    progress = {row["set"]: row for row in response.json()["collectible_sets"]}
    comics = progress["comics"].pop("items")
    assert {item["key"] for item in comics if item["found"]} == {"grognak_barbarian", "astounding_tales"}
    assert progress["comics"].pop("bonus_label") == "+10% expedition caps"
    pieces = progress["bobbleheads"].pop("items")
    assert len(pieces) == 7
    assert all(not piece["found"] and piece["location_id"] is None for piece in pieces)
    assert "Poseidon Energy" not in str(progress)
    assert progress["comics"] == {"set": "comics", "name": "The Full Run", "held": 2, "required": 3, "active": False}
    assert progress["bobbleheads"] == {
        "set": "bobbleheads",
        "name": "Full Cabinet",
        "bonus_label": "+5% production",
        "held": 0,
        "required": 7,
        "active": False,
    }

    await wl_crud.link_dweller(
        async_session, dweller.id, site.id, DwellerLocationRelationEnum.VISITED, is_unlocked=True
    )
    await async_session.commit()
    response = await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)
    cabinet = next(row for row in response.json()["collectible_sets"] if row["set"] == "bobbleheads")
    assert [item["key"] for item in cabinet["items"] if item["location_id"] == str(site.id)] == ["strength"]

    assert await collectible_service.award(
        async_session, vault_id=vault.id, dweller=dweller, collectible_key="strength"
    )
    await async_session.commit()
    response = await async_client.get(f"/map/vault/{vault.id}", headers=superuser_token_headers)
    cabinet = next(row for row in response.json()["collectible_sets"] if row["set"] == "bobbleheads")
    strength = next(item for item in cabinet["items"] if item["key"] == "strength")
    assert strength["found"]
    assert strength["location_id"] is None
