import pytest

from app.api.deps import get_current_active_user
from app.core.enums import VaultRelationStatus
from app.core.game_config import game_config
from app.crud.vault_relation import vault_relation
from main import app


@pytest.fixture(autouse=True)
def _relay(user, monkeypatch):
    monkeypatch.setattr(game_config.features, "vault_diplomacy", True)
    app.dependency_overrides[get_current_active_user] = lambda: user
    yield
    app.dependency_overrides.pop(get_current_active_user, None)


async def test_relay_requires_a_friendly_line_and_recipient_ownership(
    async_client, async_session, vault, user, user_with_vault, _shared_fake_redis, monkeypatch
):
    recipient, other = user_with_vault
    send = f"/vaults/{vault.id}/envoy/holotapes"
    inbox = f"/vaults/{other.id}/envoy/holotapes"
    tape = {"target_vault_id": str(other.id), "pcm": "gICA" * 1000}
    assert (await async_client.post(send, json=tape)).status_code == 409
    assert (await async_client.post(inbox, json=tape)).status_code == 404
    line = await vault_relation.get_or_create(async_session, vault_id=vault.id, other_vault_id=other.id)
    for status in (VaultRelationStatus.WAR, VaultRelationStatus.CEASEFIRE):
        line.status = status
        await async_session.commit()
        assert (await async_client.post(send, json=tape)).status_code == 409
    line.status = VaultRelationStatus.CONTACT
    await async_session.commit()
    for bad in ("abc", "!" * 4000, "gICA" * 60001):
        assert (await async_client.post(send, json={**tape, "pcm": bad})).status_code == 422
    assert (await async_client.post(send, json=tape)).status_code == 204
    assert (await async_client.post(send, json=tape)).status_code == 409
    assert (await async_client.get(inbox)).status_code == 404
    app.dependency_overrides[get_current_active_user] = lambda: recipient
    response = await async_client.get(inbox)
    assert "no-store" in response.headers["cache-control"]
    (received,) = response.json()
    assert received["pcm"] == tape["pcm"]
    assert received["sender"] == user.username
    assert received["from_vault_id"] == str(vault.id)
    assert 0 < await _shared_fake_redis.ttl(f"vault:tapes:{other.id}:0") <= 86400
    url = f"{inbox}/{received['id']}"
    app.dependency_overrides[get_current_active_user] = lambda: user
    assert (await async_client.delete(url)).status_code == 404
    app.dependency_overrides[get_current_active_user] = lambda: recipient
    assert (await async_client.delete(url)).status_code == 204
    assert (await async_client.get(inbox)).json() == []
    monkeypatch.setattr(game_config.features, "vault_diplomacy", False)
    assert (await async_client.get(inbox)).status_code == 404


async def test_full_inbox_preserves_tapes_and_does_not_consume_cooldown(
    async_client, async_session, vault, user_with_vault, _shared_fake_redis
):
    _, other = user_with_vault
    await vault_relation.get_or_create(
        async_session, vault_id=vault.id, other_vault_id=other.id, status=VaultRelationStatus.ACCORD
    )
    await async_session.commit()
    path = f"/vaults/{vault.id}/envoy/holotapes"
    tape = {"target_vault_id": str(other.id), "pcm": "gICA" * 60000}
    for i in range(5):
        await _shared_fake_redis.set(f"vault:tapes:{other.id}:{i}", "occupied", ex=100)
    assert (await async_client.post(path, json=tape)).status_code == 409
    await _shared_fake_redis.expire(f"vault:tapes:{other.id}:2", 0)
    assert (await async_client.post(path, json=tape)).status_code == 204
    assert await _shared_fake_redis.get(f"vault:tapes:{other.id}:0") == "occupied"
