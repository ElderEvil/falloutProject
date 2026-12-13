import pytest

from app import crud
from app.api.deps import get_current_active_user
from app.core.game_config import game_config
from app.crud.vault_slot import vault_slot
from app.schemas.vault import VaultCreate
from app.services.envoy_service import envoy_service
from app.tests.factory.vaults import random_vault_number
from app.utils.exceptions import ValidationException
from main import app


@pytest.fixture
def owner(user, monkeypatch):
    monkeypatch.setattr(game_config.features, "vault_diplomacy", True)
    app.dependency_overrides[get_current_active_user] = lambda: user
    yield user
    app.dependency_overrides.pop(get_current_active_user, None)


async def test_private_code_only_opens_a_pending_hail_for_its_owner(
    async_client, owner, vault, user_with_vault, async_session, _shared_fake_redis
) -> None:
    friend, other = user_with_vault
    number = random_vault_number(200, 999)
    while number == vault.number:
        number = random_vault_number(200, 999)
    third = await crud.vault.create_with_user_id(
        db_session=async_session, obj_in=VaultCreate(number=number), user_id=owner.id
    )
    for home in (vault, other, third):
        if await vault_slot.get_by_vault(async_session, home.id) is None:
            await vault_slot.claim_next(db_session=async_session, vault_id=home.id)
    me = f"/vaults/{vault.id}/envoy"
    them = f"/vaults/{other.id}/envoy"
    assert (await async_client.post(f"{them}/radio-code")).status_code == 403
    first = (await async_client.post(f"{me}/radio-code")).json()
    assert (await async_client.post(f"{me}/find", json=first)).status_code == 400
    second = (await async_client.post(f"{me}/radio-code")).json()
    app.dependency_overrides[get_current_active_user] = lambda: friend
    assert (await async_client.post(f"{them}/find", json=first)).status_code == 404
    result = await async_client.post(f"{them}/find", json=second)
    assert result.json() == {"vault_id": str(vault.id), "number": vault.number, "owner_username": owner.username}
    assert (await async_client.post(f"{them}/hail", json={"target_vault_id": str(vault.id)})).status_code == 400
    body = {"target_vault_id": str(vault.id), "radio_code": first["code"]}
    assert (await async_client.post(f"{them}/hail", json=body)).status_code == 404
    body["radio_code"] = second["code"]
    assert (await async_client.post(f"{them}/hail", json={**body, "target_vault_id": str(third.id)})).status_code == 400
    assert (await async_client.post(f"{them}/hail", json=body)).status_code == 201
    assert (await async_client.post(f"{them}/hail", json=body)).status_code == 409
    app.dependency_overrides[get_current_active_user] = lambda: owner

    async def signal():
        return next(row for row in (await async_client.get(f"{me}/signals")).json() if row["vault_id"] == str(other.id))

    waiting = await signal()
    assert waiting["incoming_hail"]
    assert waiting["status"] == "UNMET"
    filing = (await async_client.get(f"{me}/log")).json()[0]
    assert (
        await async_client.post(f"{me}/filings/{filing['filing_id']}/respond", json={"accept": True})
    ).status_code == 200
    assert (await signal())["status"] == "CONTACT"
    key = f"radio:code:{second['code']}"
    assert 0 < await _shared_fake_redis.ttl(key) <= 600
    await _shared_fake_redis.expire(key, 0)
    app.dependency_overrides[get_current_active_user] = lambda: friend
    assert (await async_client.post(f"{them}/find", json=second)).status_code == 404


async def test_a_vault_without_a_slot_cannot_issue_a_code(vault, async_session, _shared_fake_redis) -> None:
    """The atlas slot is what the code has to point at, so invite refuses before minting one."""
    assert await vault_slot.get_by_vault(async_session, vault.id) is None
    with pytest.raises(ValidationException, match="no radio slot"):
        await envoy_service.invite(async_session, _shared_fake_redis, vault.id)
    assert await _shared_fake_redis.keys("radio:*") == []
