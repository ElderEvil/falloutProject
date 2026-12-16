"""Atlas raid endpoints: launch declares the war, the list is participant-only, the flag hides all."""

from collections.abc import AsyncGenerator
from datetime import timedelta
from uuid import UUID

import pytest
import pytest_asyncio

from app.api.deps import get_current_active_user
from app.core.game_config import game_config
from app.crud.raid import raid as raid_crud
from app.models.user import User
from app.utils.time import utcnow
from main import app


@pytest.fixture(autouse=True)
def _rails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "vault_diplomacy", True)
    monkeypatch.setattr(game_config.diplomacy, "raid_new_vault_hours", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_min_dwellers", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_power_gap_pct", 0)


@pytest_asyncio.fixture(name="owner")
async def owner_fixture(user: User) -> AsyncGenerator[User]:
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


async def test_launch_declares_the_war_and_returns_the_raid(
    async_client, owner, vault, dweller, user_with_vault, dweller_in_vault
) -> None:
    _, defender = user_with_vault
    response = await async_client.post(
        f"/vaults/{vault.id}/raids",
        json={"target_vault_id": str(defender.id), "dweller_ids": [str(dweller.id)]},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["defender_vault_id"] == str(defender.id)
    assert body["status"] == "TRAVELLING"
    assert body["resolved_at"] is None
    assert body["xp_per_survivor"] == 0
    config = await async_client.get(f"/vaults/{vault.id}/envoy/config")
    assert config.json()["raid_base_xp"] == game_config.combat.xp_per_difficulty
    assert config.json()["raid_win_xp"] == 2 * game_config.combat.xp_per_difficulty
    active = await async_client.get(f"/vaults/{vault.id}/raids?active_only=true")
    assert [row["raid_id"] for row in active.json()] == [body["raid_id"]]


async def test_a_settled_raid_exposes_its_journal(
    async_client, async_session, owner, vault, dweller, user_with_vault, dweller_in_vault
) -> None:
    """The list is the replay door: a resolved raid carries the journal the UI renders."""
    _, defender = user_with_vault
    launched = await async_client.post(
        f"/vaults/{vault.id}/raids",
        json={"target_vault_id": str(defender.id), "dweller_ids": [str(dweller.id)]},
    )
    assert launched.status_code == 201, launched.text
    raid = await raid_crud.get_for_update(async_session, UUID(launched.json()["raid_id"]))
    assert raid is not None
    raid.resolves_at = utcnow() - timedelta(minutes=1)
    async_session.add(raid)
    await async_session.commit()

    active = await async_client.get(f"/vaults/{vault.id}/raids?active_only=true")
    assert active.json() == []
    listing = await async_client.get(f"/vaults/{vault.id}/raids")
    assert listing.status_code == 200, listing.text
    body = listing.json()[0]
    assert body["status"] == "RESOLVED"
    # Exposure over HTTP; the service test proves a fought raid fills it.
    assert "journal" in body, "the raid list exposes the replay field"
    assert isinstance(body["journal"], list)


async def test_the_list_is_participant_only(
    async_client, owner, vault, dweller, user_with_vault, dweller_in_vault
) -> None:
    defender_user, defender = user_with_vault
    launch = await async_client.post(
        f"/vaults/{vault.id}/raids",
        json={"target_vault_id": str(defender.id), "dweller_ids": [str(dweller.id)]},
    )
    assert launch.status_code == 201, launch.text

    attacker_view = await async_client.get(f"/vaults/{vault.id}/raids")
    assert attacker_view.status_code == 200
    assert [row["raid_id"] for row in attacker_view.json()] == [launch.json()["raid_id"]]

    app.dependency_overrides[get_current_active_user] = lambda: defender_user
    denied = await async_client.get(f"/vaults/{vault.id}/raids?active_only=true")
    assert denied.status_code == 404
    defender_view = await async_client.get(f"/vaults/{defender.id}/raids")
    active = await async_client.get(f"/vaults/{defender.id}/raids?active_only=true")
    assert active.json() == defender_view.json()
    assert defender_view.status_code == 200
    row = defender_view.json()[0]
    assert row["incoming"] is True
    assert row["attacker_vault_id"] == str(vault.id)


async def test_flag_off_hides_both_routes(async_client, owner, vault, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "vault_diplomacy", False)
    assert (await async_client.get(f"/vaults/{vault.id}/raids")).status_code == 404
    assert (
        await async_client.post(f"/vaults/{vault.id}/raids", json={"target_vault_id": str(vault.id), "dweller_ids": []})
    ).status_code == 404
