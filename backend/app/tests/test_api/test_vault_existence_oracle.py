"""A vault the caller does not own must answer exactly like an absent one.

A 403 on a real vault id and a 404 on a random one told an authenticated stranger which
ids exist. Every vault-scoped read now answers the same 404 shape.
"""

from uuid import uuid4

import pytest

pytestmark = pytest.mark.asyncio

VAULT_PATHS = [
    "/vaults/{vault}",
    "/objectives/{vault}/",
    "/storage/vault/{vault}/maintenance",
    "/vaults/{vault}/caravan",
    "/petition/vault/{vault}",
    "/rooms/vault/{vault}/",
]


@pytest.mark.parametrize("template", VAULT_PATHS)
async def test_a_foreign_vault_answers_like_an_absent_one(
    async_client, normal_user_token_headers, vault, template: str
) -> None:
    foreign = await async_client.get(template.format(vault=vault.id), headers=normal_user_token_headers)
    absent_id = uuid4()
    absent = await async_client.get(template.format(vault=absent_id), headers=normal_user_token_headers)

    assert foreign.status_code == absent.status_code == 404, foreign.text
    assert "privileg" not in foreign.text.lower()
    # Same body once the id itself is masked: the id is the only thing that may differ.
    assert foreign.json()["detail"].replace(str(vault.id), "<id>") == absent.json()["detail"].replace(
        str(absent_id), "<id>"
    )


@pytest.mark.parametrize(("path", "model"), [("/rooms/{id}", "Room"), ("/dwellers/{id}", "Dweller")])
async def test_a_foreign_sub_resource_names_itself_not_the_vault(
    async_client, normal_user_token_headers, room, dweller, path: str, model: str
) -> None:
    """The id the caller sent is the one the 404 names, so a foreign row looks absent."""
    foreign_id = room.id if model == "Room" else dweller.id
    foreign = await async_client.get(path.format(id=foreign_id), headers=normal_user_token_headers)
    absent = await async_client.get(path.format(id=uuid4()), headers=normal_user_token_headers)

    assert foreign.status_code == absent.status_code == 404
    assert foreign.json()["detail"].startswith(f"Unable to find the {model} with id ")
    assert absent.json()["detail"].startswith(f"Unable to find the {model} with id ")
