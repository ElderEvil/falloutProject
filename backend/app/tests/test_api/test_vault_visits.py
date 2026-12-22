from uuid import uuid4


async def test_only_owner_can_manage_pass_and_guest_sees_only_layout(
    async_client, vault, radio_room, superuser_token_headers, normal_user_token_headers, _shared_fake_redis
):
    path = f"/vaults/{vault.id}"
    guest = normal_user_token_headers
    assert (await async_client.post(f"{path}/guest-pass", headers=guest)).status_code == 404
    response = await async_client.post(f"{path}/guest-pass", headers=superuser_token_headers)
    assert response.status_code == 200
    ticket = response.json()
    assert 0 < await _shared_fake_redis.ttl(f"vault:visit:{vault.id}") <= 3600
    assert (await async_client.delete(f"{path}/guest-pass", headers=guest)).status_code == 404
    assert (await async_client.post(f"{path}/visit", json=ticket)).status_code == 401
    response = await async_client.post(f"{path}/visit", headers=guest, json=ticket)
    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"number", "rooms"}
    assert data["number"] == vault.number
    (room,) = data["rooms"]
    assert room["name"] == radio_room.name
    assert set(room) == {"name", "category", "tier", "coordinate_x", "coordinate_y", "size", "room_style", "image_url"}
    # The pass burns on the first successful read; a replay is the same answer as an expired link.
    replay = await async_client.post(f"{path}/visit", headers=guest, json=ticket)
    assert replay.status_code == 404
    assert replay.json()["detail"] == "This vault invitation is invalid or has expired."
    assert await _shared_fake_redis.get(f"vault:visit:{vault.id}") is None
    assert (await async_client.get(path, headers=guest)).status_code == 404


async def test_guest_pass_is_vault_bound_rotatable_revocable_and_expires(
    async_client, vault, superuser_token_headers, normal_user_token_headers, _shared_fake_redis
):
    path = f"/vaults/{vault.id}"
    owner = superuser_token_headers

    async def visit(ticket, target=path):
        return (await async_client.post(f"{target}/visit", headers=normal_user_token_headers, json=ticket)).status_code

    first = (await async_client.post(f"{path}/guest-pass", headers=owner)).json()
    assert await visit(first, f"/vaults/{uuid4()}") == 404
    assert await visit({"token": "a" * 43}) == 404
    # A wrong guess must not destroy the owner's live link.
    assert await visit(first) == 200
    second = (await async_client.post(f"{path}/guest-pass", headers=owner)).json()
    assert await visit(first) == 404
    assert await visit(second) == 200
    assert await visit(second) == 404
    third = (await async_client.post(f"{path}/guest-pass", headers=owner)).json()
    assert (await async_client.delete(f"{path}/guest-pass", headers=owner)).status_code == 204
    assert await visit(third) == 404
    fourth = (await async_client.post(f"{path}/guest-pass", headers=owner)).json()
    await _shared_fake_redis.expire(f"vault:visit:{vault.id}", 0)
    assert await visit(fourth) == 404
