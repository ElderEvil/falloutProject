"""Tests for app.services.item_service — the canonical item-sell flow.

Uses AsyncMock to avoid hitting a real database.
"""

import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy.exc import SQLAlchemyError

from app.models.outfit import Outfit
from app.models.vault import Vault
from app.models.weapon import Weapon
from app.services.item_service import item_service
from app.utils.exceptions import ResourceConflictException, ResourceNotFoundException


def _setup_execute_scalar_one_or_none(session_mock: MagicMock, *values) -> None:
    """Configure successive session.execute → .scalar_one_or_none() results."""
    results = []
    for value in values:
        result_mock = MagicMock()
        result_mock.scalar_one_or_none = MagicMock(return_value=value)
        results.append(result_mock)
    session_mock.execute = AsyncMock(side_effect=results)


def _make_mock_item(model_class, *, item_id="00000000-0000-0000-0000-000000000001", **overrides) -> MagicMock:
    """Build a mock Weapon or Outfit with explicit attributes."""
    m = MagicMock(spec=model_class)
    m.id = item_id
    m.name = "Test Item"
    m.value = 10
    m.storage_id = None
    m.dweller_id = None
    for key, val in overrides.items():
        setattr(m, key, val)
    return m


def _new_session() -> MagicMock:
    """Create a base session mock with commit/refresh/delete/rollback as AsyncMock."""
    s = MagicMock()
    s.commit = AsyncMock()
    s.refresh = AsyncMock()
    s.delete = AsyncMock()
    s.rollback = AsyncMock()
    return s


async def test_sell_item_not_found() -> None:
    session = _new_session()
    _setup_execute_scalar_one_or_none(session, None)
    with pytest.raises(ResourceNotFoundException) as exc:
        await item_service.sell_item(session, item_id="missing", model=Weapon)
    assert "Weapon" in exc.value.detail


async def test_sell_from_storage() -> None:
    session = _new_session()
    item = _make_mock_item(Weapon, item_id="w-sell", storage_id="st-1", value=75)
    _setup_execute_scalar_one_or_none(session, item, "v-2")
    with patch.object(item_service, "_credit_caps", new=AsyncMock()) as mock_credit:
        await item_service.sell_item(session, item_id="w-sell", model=Weapon)
    mock_credit.assert_called_once_with(session, "v-2", 75)
    session.delete.assert_called_once_with(item)
    session.commit.assert_called_once()


async def test_sell_equipped_item_rejected() -> None:
    session = _new_session()
    item = _make_mock_item(Outfit, item_id="o-sell", dweller_id="d-1", storage_id=None, value=75)
    _setup_execute_scalar_one_or_none(session, item)
    with pytest.raises(ResourceConflictException, match="equipped"):
        await item_service.sell_item(session, item_id="o-sell", model=Outfit)
    session.delete.assert_not_called()
    session.commit.assert_not_called()


async def test_scrap_equipped_item_rejected() -> None:
    session = _new_session()
    weapon_id = uuid.uuid4()
    item = _make_mock_item(Weapon, item_id=weapon_id, dweller_id="d-1", storage_id=None)
    _setup_execute_scalar_one_or_none(session, item)
    with pytest.raises(ResourceConflictException, match="equipped"):
        await item_service.scrap_item(session, item_id=weapon_id, model=Weapon)
    session.delete.assert_not_called()
    session.commit.assert_not_called()


async def test_sell_no_vault_raises() -> None:
    session = _new_session()
    item = _make_mock_item(Weapon, item_id="w-orphan", storage_id=None, dweller_id=None)
    _setup_execute_scalar_one_or_none(session, item, None)
    with pytest.raises(ResourceNotFoundException) as exc:
        await item_service.sell_item(session, item_id="w-orphan", model=Weapon)
    assert "Vault" in exc.value.detail


async def test_sell_rollback_on_sqlalchemy_error() -> None:
    session = _new_session()
    item = _make_mock_item(Weapon, item_id="w-err", storage_id="st-1", value=10)
    _setup_execute_scalar_one_or_none(session, item, "v-1")
    with (
        patch.object(item_service, "_credit_caps", new=AsyncMock(side_effect=SQLAlchemyError)),
        pytest.raises(SQLAlchemyError),
    ):
        await item_service.sell_item(session, item_id="w-err", model=Weapon)
    session.rollback.assert_called_once()


async def test_credit_caps_deposits_via_vault_service_without_commit_or_emit() -> None:
    session = _new_session()
    mock_vault = MagicMock(spec=Vault, id="v-1")
    _setup_execute_scalar_one_or_none(session, mock_vault)
    with patch("app.services.item_service.vault_service.deposit_caps", new=AsyncMock(return_value=500)) as mock_deposit:
        credited = await item_service._credit_caps(session, "v-1", 500)
    assert credited == 500
    mock_deposit.assert_called_once_with(
        db_session=session, vault_obj=mock_vault, amount=500, commit=False, emit_event=False
    )
    session.commit.assert_not_called()


async def test_credit_caps_vault_not_found() -> None:
    session = _new_session()
    _setup_execute_scalar_one_or_none(session, None)
    with pytest.raises(ResourceNotFoundException) as exc:
        await item_service._credit_caps(session, "bad", 100)
    assert "Vault" in exc.value.detail


async def test_sell_emits_resource_collected_only_after_commit() -> None:
    """RESOURCE_COLLECTED must not escape a sale that later rolls back (separate-session consumer)."""
    from app.core.event_bus import GameEvent

    session = _new_session()
    item = _make_mock_item(Weapon, item_id="w-sell", storage_id="st-1", value=75)
    _setup_execute_scalar_one_or_none(session, item, "v-2", MagicMock(spec=Vault, id="v-2"))
    order: list[str] = []

    async def fake_deposit(**kwargs) -> int:
        order.append("deposit")
        assert kwargs["emit_event"] is False
        return 75

    async def fake_commit() -> None:
        order.append("commit")

    async def fake_emit(*args, **kwargs) -> None:
        order.append("emit")

    session.commit = AsyncMock(side_effect=fake_commit)
    with (
        patch("app.services.item_service.vault_service.deposit_caps", new=AsyncMock(side_effect=fake_deposit)),
        patch("app.core.event_bus.event_bus.emit", new=AsyncMock(side_effect=fake_emit)) as mock_emit,
    ):
        await item_service.sell_item(session, item_id="w-sell", model=Weapon)
    mock_emit.assert_called_once_with(GameEvent.RESOURCE_COLLECTED, "v-2", {"resource_type": "caps", "amount": 75})
    assert order == ["deposit", "commit", "emit"]
