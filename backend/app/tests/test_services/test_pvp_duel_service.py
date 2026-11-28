from datetime import timedelta

import pytest
from sqlalchemy import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import NotificationType, PvpDuelStatus
from app.crud import pvp_duel as pvp_duel_crud
from app.models.dweller import Dweller
from app.models.notification import Notification
from app.models.vault import Vault
from app.services.pvp_duel_service import pvp_duel_service
from app.utils.exceptions import ResourceConflictException, ValidationException
from app.utils.time import utcnow

COMBAT_TYPES = [NotificationType.COMBAT_VICTORY, NotificationType.COMBAT_DEFEAT]


async def _dweller_rows(db_session: AsyncSession, vault_ids: list) -> list[tuple]:
    columns = list(Dweller.__table__.columns)
    result = await db_session.execute(select(*columns).where(Dweller.vault_id.in_(vault_ids)).order_by(Dweller.id))
    return [tuple(row) for row in result.all()]


async def _expire(db_session: AsyncSession, duel_id) -> None:
    duel = await pvp_duel_crud.get_duel(db_session, duel_id)
    assert duel is not None
    duel.expires_at = utcnow() - timedelta(minutes=1)
    db_session.add(duel)
    await db_session.commit()


async def test_accept_after_expires_at_is_rejected_and_marks_expired(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender_vault = user_with_vault
    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    await _expire(async_session, read.duel_id)
    with pytest.raises(ValidationException):
        await pvp_duel_service.accept(async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id])
    duel = await pvp_duel_crud.get_duel(async_session, read.duel_id)
    assert duel is not None
    assert PvpDuelStatus(duel.status) == PvpDuelStatus.EXPIRED
    assert duel.defender_snapshot is None
    assert duel.outcome is None


async def test_one_open_duel_per_challenger_and_lazy_slot_release(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    first = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    with pytest.raises(ResourceConflictException):
        await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    await _expire(async_session, first.duel_id)
    second = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    expired = await pvp_duel_crud.get_duel(async_session, first.duel_id)
    assert expired is not None
    assert PvpDuelStatus(expired.status) == PvpDuelStatus.EXPIRED
    assert PvpDuelStatus(second.status) == PvpDuelStatus.OPEN


async def test_settlement_writes_one_notification_and_leaves_dwellers_identical(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender_vault = user_with_vault
    vault_ids = [vault.id, defender_vault.id]
    before = await _dweller_rows(async_session, vault_ids)
    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    settled = await pvp_duel_service.accept(
        async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id]
    )
    assert PvpDuelStatus(settled.status) == PvpDuelStatus.ACCEPTED
    assert settled.outcome in {"challenger", "defender"}
    assert settled.journal
    assert settled.defender_party is not None
    result = await async_session.execute(
        select(Notification).where(
            Notification.user_id == vault.user_id,
            Notification.notification_type.in_(COMBAT_TYPES),
        )
    )
    notifications = list(result.scalars().all())
    assert len(notifications) == 1
    expected = NotificationType.COMBAT_VICTORY if settled.outcome == "challenger" else NotificationType.COMBAT_DEFEAT
    assert notifications[0].notification_type == expected
    assert notifications[0].meta_data == {"duel_id": str(read.duel_id)}
    assert await _dweller_rows(async_session, vault_ids) == before


async def test_replay_is_stable_after_settlement(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender_vault = user_with_vault
    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    await pvp_duel_service.accept(async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id])
    first = await pvp_duel_service.get(async_session, vault.id, read.duel_id)
    second = await pvp_duel_service.get(async_session, vault.id, read.duel_id)
    assert first.journal == second.journal
    assert first.outcome == second.outcome


async def test_party_is_explicit_and_capped_at_three(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """Same contract as an expedition dispatch: the player names the party, 1-3, never the server."""
    with pytest.raises(ValidationException):
        await pvp_duel_service.post(async_session, vault.id, dweller_ids=[])
    with pytest.raises(ValidationException):
        await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id] * 4)
    # One dweller repeated is not a party of three.
    with pytest.raises(ValidationException):
        await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id] * 3)


async def test_accept_adopts_the_challenger_tuning(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    user_with_vault: tuple,
    dweller_in_vault: Dweller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A deploy between post and accept changes TUNING; the duel must still settle."""
    from app.services.pvp import snapshots

    _, defender_vault = user_with_vault
    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    monkeypatch.setitem(snapshots.TUNING, "max_rounds", 3)
    settled = await pvp_duel_service.accept(
        async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id]
    )
    duel = await pvp_duel_crud.get_duel(async_session, read.duel_id)
    assert duel is not None
    assert duel.defender_snapshot is not None
    assert duel.defender_snapshot["tuning"] == duel.challenger_snapshot["tuning"]
    assert PvpDuelStatus(settled.status) == PvpDuelStatus.ACCEPTED


async def test_expiry_never_overwrites_a_settled_duel(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender_vault = user_with_vault
    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id])
    await pvp_duel_service.accept(async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id])
    await pvp_duel_crud.expire_open(async_session, [read.duel_id], utcnow() + timedelta(days=1))
    await async_session.commit()
    duel = await pvp_duel_crud.get_duel(async_session, read.duel_id)
    assert duel is not None
    assert PvpDuelStatus(duel.status) == PvpDuelStatus.ACCEPTED
    assert duel.outcome is not None


async def test_a_staked_duel_escrows_both_sides_and_pays_the_winner(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender_vault = user_with_vault
    vault.bottle_caps = 5_000
    defender_vault.bottle_caps = 5_000
    await async_session.commit()

    read = await pvp_duel_service.post(
        async_session, vault.id, defender_vault_id=defender_vault.id, dweller_ids=[dweller.id], stake_caps=500
    )
    await async_session.refresh(vault)
    assert vault.bottle_caps == 4_500, "the challenger posts its stake when the duel is created"

    settled = await pvp_duel_service.accept(
        async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id]
    )
    await async_session.refresh(vault)
    await async_session.refresh(defender_vault)
    duel = await pvp_duel_crud.get_duel(async_session, read.duel_id)
    assert duel is not None
    assert duel.stake_settled_at is not None, "a settled pot is never paid twice"
    winner = vault if settled.outcome == "challenger" else defender_vault
    loser = defender_vault if winner is vault else vault
    assert winner.bottle_caps == 5_500, "the winner takes both escrows"
    assert loser.bottle_caps == 4_500, "the loser's stake is gone"


async def test_an_insolvent_defender_cannot_accept_a_staked_duel(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, user_with_vault: tuple, dweller_in_vault: Dweller
) -> None:
    _, defender_vault = user_with_vault
    vault.bottle_caps = 5_000
    defender_vault.bottle_caps = 100
    await async_session.commit()

    read = await pvp_duel_service.post(
        async_session, vault.id, defender_vault_id=defender_vault.id, dweller_ids=[dweller.id], stake_caps=500
    )
    with pytest.raises(ValidationException):
        await pvp_duel_service.accept(async_session, defender_vault.id, read.duel_id, dweller_ids=[dweller_in_vault.id])

    await async_session.refresh(vault)
    await async_session.refresh(defender_vault)
    duel = await pvp_duel_crud.get_duel(async_session, read.duel_id)
    assert duel is not None
    assert PvpDuelStatus(duel.status) == PvpDuelStatus.OPEN, "a refused settle leaves the duel standing"
    assert vault.bottle_caps == 4_500
    assert defender_vault.bottle_caps == 100


async def test_an_expired_staked_duel_refunds_the_challenger_exactly_once(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    vault.bottle_caps = 5_000
    await async_session.commit()

    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id], stake_caps=500)
    await _expire(async_session, read.duel_id)

    # Two reads in a row: the first refunds, the second must find nothing left to pay.
    await pvp_duel_service.list_board(async_session, vault.id)
    await async_session.refresh(vault)
    assert vault.bottle_caps == 5_000

    await pvp_duel_service.list_board(async_session, vault.id)
    await async_session.refresh(vault)
    assert vault.bottle_caps == 5_000, "an expired stake is refunded once, not on every read"


async def test_a_refund_that_hits_the_caps_ceiling_stays_unsettled(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    """An unpaid remainder must stay visible: closing the marker would swallow the shortfall."""
    vault.bottle_caps = 999_990
    await async_session.commit()

    read = await pvp_duel_service.post(async_session, vault.id, dweller_ids=[dweller.id], stake_caps=500)
    await _expire(async_session, read.duel_id)

    # Other income fills the purse to the ceiling while the stake is out: the refund now cannot land.
    await pvp_duel_crud.get_vault(async_session, vault.id)
    await async_session.execute(Vault.__table__.update().where(Vault.id == vault.id).values(bottle_caps=999_999))
    await async_session.commit()

    await pvp_duel_service.list_board(async_session, vault.id)

    duel = await pvp_duel_crud.get_duel(async_session, read.duel_id)
    assert duel is not None
    assert duel.stake_settled_at is None, "an unpayable remainder keeps the escrow open"
