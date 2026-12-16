from datetime import timedelta

import pytest
from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app import crud
from app.core.enums import IncidentType, NotificationType, WorldEventStatus
from app.core.game_config import game_config
from app.crud import game_state_crud
from app.models.notification import Notification
from app.models.vault import Vault
from app.models.world_event import WorldEvent, WorldEventParticipation
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services import world_event_service as module
from app.services.catalog_service import load_world_weeks
from app.services.rewards import settlement
from app.services.world_event_service import world_event_service as svc
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.utils.time import utcnow

GHOUL = "GHOUL_WEEK"


@pytest.fixture(autouse=True)
def _world_events_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "world_events", True)


async def _create_vault(async_session: AsyncSession) -> Vault:
    user = await crud.user.create(async_session, obj_in=UserCreate(**create_fake_user()))
    return await crud.vault.create(async_session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))


async def _seed_week(
    async_session: AsyncSession,
    key: str = GHOUL,
    *,
    status: WorldEventStatus = WorldEventStatus.ACTIVE,
    progress: int = 0,
    ends_in: timedelta = timedelta(days=3),
) -> WorldEvent:
    event = module._week_row(load_world_weeks()[key], utcnow() + ends_in - module.WEEK)
    event.status = status
    event.progress_amount = progress
    async_session.add(event)
    await async_session.commit()
    await async_session.refresh(event)
    return event


async def _seed_legacy(async_session: AsyncSession, *, status: WorldEventStatus, progress: int) -> WorldEvent:
    """A pre-week relay row: untiered reward, personal minimum of 5."""
    now = utcnow()
    event = WorldEvent(
        kind="WASTELAND_RELAY",
        title="Wasteland Relay",
        description="Every expedition strengthens the relay.",
        target_amount=100,
        progress_amount=progress,
        personal_min=5,
        reward=[{"reward_type": "caps", "amount": 250}],
        starts_at=now - timedelta(days=2),
        ends_at=now + timedelta(days=5),
        status=status,
    )
    async_session.add(event)
    await async_session.commit()
    await async_session.refresh(event)
    return event


async def _join(async_session: AsyncSession, event: WorldEvent, vault_id, contribution: int) -> None:
    async_session.add(WorldEventParticipation(world_event_id=event.id, vault_id=vault_id, contribution=contribution))
    await async_session.commit()


async def _credit(async_session: AsyncSession, vault_id, amount: int, **kwargs) -> None:
    kwargs.setdefault("kind", "incident")
    kwargs.setdefault("incident_type", IncidentType.FERAL_GHOUL_ATTACK)
    await svc.record_contribution(async_session, vault_id, amount, **kwargs)
    await async_session.commit()


async def _notified(async_session: AsyncSession, notification_type: NotificationType) -> list:
    result = await async_session.execute(
        select(Notification.vault_id).where(Notification.notification_type == notification_type)
    )
    return list(result.scalars().all())


async def _caps(async_session: AsyncSession, vault: Vault) -> int:
    await async_session.refresh(vault)
    return vault.bottle_caps


async def test_contribution_counts_the_weeks_creature_only(async_session: AsyncSession, vault: Vault) -> None:
    event = await _seed_week(async_session)
    await _credit(async_session, vault.id, 1)
    await _credit(async_session, vault.id, 2)
    await async_session.refresh(event)
    participation = await crud.world_event.get_participation(async_session, event.id, vault.id)
    assert participation is not None
    assert (participation.contribution, event.progress_amount) == (3, 3)


@pytest.mark.parametrize(
    ("status", "kwargs", "amount"),
    [
        (None, {}, 1),
        (WorldEventStatus.SCHEDULED, {}, 1),
        (WorldEventStatus.ACTIVE, {"incident_type": IncidentType.RADROACH_INFESTATION}, 1),
        (WorldEventStatus.ACTIVE, {"kind": "caravan", "incident_type": None}, 1),
        (WorldEventStatus.ACTIVE, {}, 0),
        (WorldEventStatus.ACTIVE, {}, -5),
    ],
    ids=["no-week", "not-started", "other-creature", "other-source", "zero", "negative"],
)
async def test_contribution_is_noop(
    async_session: AsyncSession, vault: Vault, status: WorldEventStatus | None, kwargs: dict, amount: int
) -> None:
    event = None if status is None else await _seed_week(async_session, status=status)
    await _credit(async_session, vault.id, amount, **kwargs)
    assert (await async_session.execute(select(func.count()).select_from(WorldEventParticipation))).scalar_one() == 0
    if event is not None:
        await async_session.refresh(event)
        assert event.progress_amount == 0


async def test_two_vaults_first_contribution_both_land(async_session: AsyncSession, vault: Vault) -> None:
    event = await _seed_week(async_session)
    other = await _create_vault(async_session)
    await _credit(async_session, vault.id, 1)
    await _credit(async_session, other.id, 1)
    await async_session.refresh(event)
    assert await crud.world_event.participant_count(async_session, event.id) == 2
    assert event.progress_amount == 2


async def test_advance_starts_a_week_announces_it_and_teases_a_different_next(
    async_session: AsyncSession, vault: Vault
) -> None:
    await game_state_crud.get_or_create(async_session, vault.id)
    await async_session.commit()

    assert await svc.advance(async_session) == "started,scheduled"

    active = await crud.world_event.get_active(async_session)
    scheduled = await crud.world_event.get_scheduled(async_session)
    assert active is not None
    assert scheduled is not None
    assert active.kind in load_world_weeks()
    assert scheduled.kind != active.kind
    assert scheduled.starts_at == active.ends_at == active.starts_at + module.WEEK
    assert await _notified(async_session, NotificationType.WORLD_EVENT_STARTED) == [vault.id]
    assert await svc.advance(async_session) is None


async def test_advance_starts_nothing_while_disabled(async_session: AsyncSession, monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "world_events", False)
    assert await svc.advance(async_session) is None
    assert await crud.world_event.get_current(async_session) is None


async def test_rotation_skips_recent_weeks(async_session: AsyncSession) -> None:
    keys = list(load_world_weeks())
    for key in keys[: module.NO_REPEAT]:
        await _seed_week(async_session, key, status=WorldEventStatus.EXPIRED)
    for _ in range(20):
        assert (await svc._pick_next(async_session, load_world_weeks())).key not in keys[: module.NO_REPEAT]


async def test_week_end_pays_the_reached_tier_once_and_starts_the_teased_week(
    async_session: AsyncSession, vault: Vault
) -> None:
    week = load_world_weeks()[GHOUL]
    silver = week.tiers[1]
    event = await _seed_week(async_session, progress=silver.at, ends_in=timedelta(seconds=-1))
    teaser = await _seed_week(async_session, "MERCHANT_WEEK", status=WorldEventStatus.SCHEDULED)
    other = await _create_vault(async_session)
    await _join(async_session, event, vault.id, 1)
    await _join(async_session, event, other.id, silver.at - 1)
    before = await _caps(async_session, vault)

    assert await svc.advance(async_session) == "completed,started,scheduled,paid"

    await async_session.refresh(event)
    await async_session.refresh(teaser)
    assert event.status == WorldEventStatus.COMPLETED
    assert teaser.status == WorldEventStatus.ACTIVE
    assert await _caps(async_session, vault) == before + silver.caps
    assert sorted(await _notified(async_session, NotificationType.WORLD_EVENT_COMPLETED)) == sorted(
        [vault.id, other.id]
    )
    state = await svc.get_state(async_session, vault.id)
    assert state.event_id == teaser.id

    assert await svc.advance(async_session) is None
    assert await _caps(async_session, vault) == before + silver.caps


async def test_week_below_the_first_tier_expires_unpaid(async_session: AsyncSession, vault: Vault) -> None:
    event = await _seed_week(async_session, progress=1, ends_in=timedelta(seconds=-1))
    await _join(async_session, event, vault.id, 1)
    before = await _caps(async_session, vault)
    assert "expired" in (await svc.advance(async_session) or "")
    await async_session.refresh(event)
    assert event.status == WorldEventStatus.EXPIRED
    assert await _caps(async_session, vault) == before
    assert await _notified(async_session, NotificationType.WORLD_EVENT_COMPLETED) == []


async def test_legacy_event_retires_and_completed_relays_are_back_paid(
    async_session: AsyncSession, vault: Vault
) -> None:
    owed = await _seed_legacy(async_session, status=WorldEventStatus.COMPLETED, progress=100)
    short = await _create_vault(async_session)
    await _join(async_session, owed, vault.id, 5)
    await _join(async_session, owed, short.id, 4)
    running = await _seed_legacy(async_session, status=WorldEventStatus.COMPLETED, progress=3)
    running.status = WorldEventStatus.ACTIVE
    async_session.add(running)
    await async_session.commit()
    before = (await _caps(async_session, vault), await _caps(async_session, short))

    await svc.advance(async_session)

    await async_session.refresh(running)
    assert running.status == WorldEventStatus.EXPIRED
    assert (await crud.world_event.get_active(async_session)).kind in load_world_weeks()
    assert (await _caps(async_session, vault), await _caps(async_session, short)) == (before[0] + 250, before[1])


async def test_late_payout_failure_rolls_back_every_payout(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    event = await _seed_week(async_session, progress=2, ends_in=timedelta(seconds=-1))
    other = await _create_vault(async_session)
    await _join(async_session, event, vault.id, 1)
    await _join(async_session, event, other.id, 1)
    before = (await _caps(async_session, vault), await _caps(async_session, other))
    real_grant = settlement.grant_reward
    calls = 0

    async def fail_second(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("grant failed")
        return await real_grant(*args, **kwargs)

    monkeypatch.setattr(settlement, "grant_reward", fail_second)
    with pytest.raises(RuntimeError, match="grant failed"):
        await svc.advance(async_session)

    # The rotation committed on its own; every payout rolled back and stays owed for the next tick.
    await async_session.refresh(event)
    assert event.status == WorldEventStatus.COMPLETED
    assert (await _caps(async_session, vault), await _caps(async_session, other)) == before
    assert [owed.id for owed in await crud.world_event.list_owing(async_session)] == [event.id]
    assert await _notified(async_session, NotificationType.WORLD_EVENT_COMPLETED) == []

    monkeypatch.setattr(settlement, "grant_reward", real_grant)
    assert await svc.advance(async_session) == "paid"
    assert await _caps(async_session, vault) == before[0] + load_world_weeks()[GHOUL].tiers[0].caps


async def test_payout_reports_the_caps_a_full_wallet_actually_took(async_session: AsyncSession) -> None:
    # A fresh vault: the suite shares one database, and a near-full shared wallet breaks other tests.
    vault = await _create_vault(async_session)
    event = await _seed_week(async_session, progress=2, ends_in=timedelta(seconds=-1))
    await _join(async_session, event, vault.id, 1)
    vault.bottle_caps = 999_950
    async_session.add(vault)
    await async_session.commit()

    await svc.advance(async_session)

    assert await _caps(async_session, vault) == 999_999
    result = await async_session.execute(
        select(Notification.message).where(Notification.notification_type == NotificationType.WORLD_EVENT_COMPLETED)
    )
    assert "paid your vault 49 caps" in result.scalar_one()


async def test_get_state_reports_the_week_standing_and_next_week(async_session: AsyncSession, vault: Vault) -> None:
    event = await _seed_week(async_session, progress=4)
    await _seed_week(async_session, "PET_WEEK", status=WorldEventStatus.SCHEDULED, ends_in=timedelta(days=10))
    await _join(async_session, event, vault.id, 3)

    state = await svc.get_state(async_session, vault.id)

    week = load_world_weeks()[GHOUL]
    assert (state.title, state.bane, state.boon) == (week.title, week.bane, week.boon)
    assert (state.progress_amount, state.target_amount, state.contribution) == (4, week.tiers[-1].at, 3)
    assert state.paid_caps is None
    assert state.next_week is not None
    assert state.next_week.title == load_world_weeks()["PET_WEEK"].title


async def test_get_state_without_any_event_returns_empty_state(async_session: AsyncSession, vault: Vault) -> None:
    state = await svc.get_state(async_session, vault.id)
    assert (state.event_id, state.next_week, state.contribution) == (None, None, 0)


async def test_get_state_never_teases_the_running_week(
    async_session: AsyncSession, vault: Vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A rotation committing between the two reads makes the teaser read return the running week."""
    event = await _seed_week(async_session)

    async def rotated_scheduled(_session):
        return event

    monkeypatch.setattr(crud.world_event, "get_scheduled", rotated_scheduled)
    state = await svc.get_state(async_session, vault.id)

    assert state.event_id == event.id
    assert state.next_week is None
