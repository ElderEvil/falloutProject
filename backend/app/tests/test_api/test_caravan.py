"""Visiting-caravan endpoints: the page, a purchase, and a refusal for another vault."""

from datetime import UTC, datetime, timedelta

import pytest

from app import crud
from app.core.config import settings
from app.core.game_config import game_config
from app.crud.vault import vault as vault_crud
from app.schemas.vault import VaultCreateWithUserID
from app.services.caravan import visit_service
from app.services.exploration.caravan_merchants import CARAVAN_ORDER, merchants
from app.tests.factory.vaults import create_fake_vault
from app.utils.time import utcnow

pytestmark = pytest.mark.asyncio(scope="module")

CONFIG = game_config.caravan


def _in_town_now() -> datetime:
    """The middle of the last possible arrival offset: inside the window for every vault id."""
    now = utcnow()
    hours = CONFIG.arrival_period_hours
    period_start = datetime.fromtimestamp(int(now.timestamp()) // (hours * 3600) * hours * 3600, tz=UTC)
    return period_start + timedelta(hours=hours - CONFIG.stay_hours - 1, minutes=30)


async def _vault_with_storage(async_session):
    """A superuser-owned vault with room for a purchase and a fixed wallet."""
    user = await crud.user.get_by_email(async_session, email=settings.FIRST_SUPERUSER_EMAIL)
    assert user is not None
    vault = await crud.vault.create(
        async_session, obj_in=VaultCreateWithUserID(**{**create_fake_vault(), "user_id": str(user.id)})
    )
    storage = await vault_crud.create_storage(db_session=async_session, vault_id=vault.id)
    # create_storage leaves the model default (0 slots); a real vault has room for a purchase.
    storage.max_space = 100
    async_session.add(storage)
    vault.bottle_caps = 5_000
    async_session.add(vault)
    await async_session.commit()
    return vault


def _pin_gear_merchant(monkeypatch) -> None:
    """Hold the circuit on a merchant with a shelf: chems go to a dweller and a fresh vault has none."""
    merchant = next(entry for entry in merchants() if entry.specialty != "chems")
    original = visit_service._window

    def pinned(vault_id, period_index):
        _, arrival, departure = original(vault_id, period_index)
        return merchant, arrival, departure

    monkeypatch.setattr(visit_service, "_window", pinned)


async def test_caravan_page_and_a_purchase(async_client, async_session, superuser_token_headers, monkeypatch) -> None:
    vault = await _vault_with_storage(async_session)
    monkeypatch.setattr(visit_service, "utcnow", lambda: _in_town_now())
    _pin_gear_merchant(monkeypatch)

    page = await async_client.get(f"/vaults/{vault.id}/caravan", headers=superuser_token_headers)

    assert page.status_code == 200
    body = page.json()
    assert body["status"] == "in_town"
    assert body["merchant"]["id"] in CARAVAN_ORDER
    assert body["departure_at"] is not None
    assert body["stock"]
    line = body["stock"][0]

    receipt = await async_client.post(
        f"/vaults/{vault.id}/caravan/buy",
        json={"item_name": line["item_name"], "quantity": 1},
        headers=superuser_token_headers,
    )

    assert receipt.status_code == 200, receipt.json()
    bought = receipt.json()
    assert bought["caps_spent"] == line["unit_price"]
    assert bought["remaining"] == line["remaining"] - 1
    assert bought["bottle_caps"] == body["bottle_caps"] - line["unit_price"]


async def test_caravan_page_refuses_another_players_vault(async_client, normal_user_token_headers, vault) -> None:
    response = await async_client.get(f"/vaults/{vault.id}/caravan", headers=normal_user_token_headers)

    assert response.status_code == 403
