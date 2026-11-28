import pytest

from app import crud
from app.core.enums import VaultRelationStatus
from app.core.game_config import game_config
from app.crud.vault_relation import ordered_pair
from app.models.vault_relation import VaultRelation
from app.schemas.dweller import DwellerCreate
from app.schemas.vault import VaultCreateWithUserID
from app.tests.factory.vaults import create_fake_vault

pytestmark = pytest.mark.asyncio(scope="module")


async def _make_vault(async_session, superuser):
    vault_data = create_fake_vault()
    vault_data["user_id"] = str(superuser.id)
    vault_data["bottle_caps"] = 1000
    return await crud.vault.create(async_session, VaultCreateWithUserID(**vault_data))


async def _listed_dweller(async_session, vault_id, level: int = 5):
    dweller = await crud.dweller.create(
        async_session,
        DwellerCreate(
            first_name="Trade",
            last_name="Fodder",
            vault_id=vault_id,
            gender="male",
            rarity="common",
            strength=5,
            perception=3,
            endurance=3,
            charisma=3,
            intelligence=3,
            agility=3,
            luck=3,
            level=level,
        ),
    )
    return await crud.dweller.soft_delete(async_session, dweller.id)


async def test_buy_with_insufficient_caps_fails(async_client, async_session, superuser_token_headers, superuser):
    seller_vault = await _make_vault(async_session, superuser)
    buyer_vault = await _make_vault(async_session, superuser)
    await crud.vault.update(async_session, buyer_vault.id, {"bottle_caps": 0})
    listed = await _listed_dweller(async_session, seller_vault.id)
    response = await async_client.post(
        f"/vaults/{buyer_vault.id}/trading-post/buy",
        params={"dweller_id": str(listed.id)},
        headers=superuser_token_headers,
    )
    assert response.status_code == 400
    await async_session.refresh(listed)
    assert str(listed.vault_id) == str(seller_vault.id)  # unchanged


async def _pair(async_session, first, second, status: VaultRelationStatus):
    low, high = ordered_pair(first.id, second.id)
    relation = await crud.vault_relation.get_pair(async_session, vault_id=first.id, other_vault_id=second.id)
    if relation is None:
        relation = VaultRelation(vault_a_id=low, vault_b_id=high)
        async_session.add(relation)
    relation.status = status
    await async_session.commit()
    return relation


async def test_buy_is_refused_below_the_configured_trade_gate(
    async_client, async_session, superuser_token_headers, superuser, monkeypatch
):
    monkeypatch.setattr(game_config.diplomacy, "trade_gate", "accord")
    seller_vault = await _make_vault(async_session, superuser)
    buyer_vault = await _make_vault(async_session, superuser)
    listed = await _listed_dweller(async_session, seller_vault.id)
    await _pair(async_session, buyer_vault, seller_vault, VaultRelationStatus.CONTACT)

    refused = await async_client.post(
        f"/vaults/{buyer_vault.id}/trading-post/buy",
        params={"dweller_id": str(listed.id)},
        headers=superuser_token_headers,
    )
    assert refused.status_code == 400, refused.text
    await async_session.refresh(listed)
    assert listed.vault_id == seller_vault.id

    await _pair(async_session, buyer_vault, seller_vault, VaultRelationStatus.ACCORD)
    allowed = await async_client.post(
        f"/vaults/{buyer_vault.id}/trading-post/buy",
        params={"dweller_id": str(listed.id)},
        headers=superuser_token_headers,
    )
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["price"] == 100


async def test_the_default_standoff_gate_locks_no_offer(
    async_client, async_session, superuser_token_headers, superuser
):
    seller_vault = await _make_vault(async_session, superuser)
    buyer_vault = await _make_vault(async_session, superuser)
    listed = await _listed_dweller(async_session, seller_vault.id)

    market = await async_client.get(f"/vaults/{buyer_vault.id}/trading-post/market", headers=superuser_token_headers)
    assert market.status_code == 200, market.text
    offers = market.json()["market_offers"]
    offer = next(row for row in offers if row["dweller"]["id"] == str(listed.id))
    assert offer["trade_locked"] is False

    bought = await async_client.post(
        f"/vaults/{buyer_vault.id}/trading-post/buy",
        params={"dweller_id": str(listed.id)},
        headers=superuser_token_headers,
    )
    assert bought.status_code == 200, bought.text
