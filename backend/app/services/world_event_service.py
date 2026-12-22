"""Server-wide "Week of ..." world events: rotation, bounty contributions, automatic payouts and reads."""

import logging
import random
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from operator import itemgetter
from typing import Any
from uuid import UUID

from sqlalchemy.exc import IntegrityError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import IncidentType, WorldEventStatus
from app.core.game_config import game_config
from app.crud import game_state_crud
from app.crud import world_event as world_event_crud
from app.crud.vault import vault as vault_crud
from app.models.world_event import WorldEvent, WorldEventParticipation
from app.schemas.world_event import WorldEventRead, WorldWeek, WorldWeekTeaser
from app.services.catalog_service import load_world_weeks
from app.services.notification_service import NotificationService
from app.services.rewards import settlement
from app.utils.reward_delivery import defer_reward_delivery
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

WEEK = timedelta(days=7)
# A week cannot come back until this many others (the current one included) have run since.
NO_REPEAT = 4


def _earned(event: WorldEvent) -> list[dict[str, Any]]:
    """What a qualifying vault is paid: the highest tier the server reached.

    Pre-week events stored untiered rewards that a COMPLETED event paid in full.
    """
    rewards = list(event.reward or [])
    tiered = [reward for reward in rewards if "at" in reward]
    if not tiered:
        return rewards
    reached = [reward for reward in tiered if reward["at"] <= event.progress_amount]
    return [max(reached, key=itemgetter("at"))] if reached else []


def _caps(rewards: list[dict[str, Any]]) -> int:
    return sum(int(reward.get("amount", 0)) for reward in rewards if reward.get("reward_type") == "caps")


def _counts(week: WorldWeek | None, kind: str, incident_type: IncidentType | None) -> bool:
    """Whether this week's bounty counts a contribution from ``kind``."""
    if week is None or week.bounty_source != kind:
        return False
    return kind != "incident" or incident_type == week.win_type


def _week_row(week: WorldWeek, starts_at: datetime) -> WorldEvent:
    return WorldEvent(
        kind=week.key,
        title=week.title,
        description=week.description,
        target_amount=max(tier.at for tier in week.tiers),
        personal_min=1,
        reward=[{"at": tier.at, "reward_type": "caps", "amount": tier.caps} for tier in week.tiers],
        starts_at=starts_at,
        ends_at=starts_at + WEEK,
        status=WorldEventStatus.SCHEDULED,
    )


class WorldEventService:
    """Lifecycle, bounty and payout rules for the weekly rotation."""

    async def active_week(self, db_session: AsyncSession) -> WorldWeek | None:
        """The running week's effects, or None when the feature is off or no week runs."""
        if not game_config.features.world_events:
            return None
        event = await world_event_crud.get_active(db_session)
        return load_world_weeks().get(event.kind) if event is not None else None

    async def week_at(self, db_session: AsyncSession, at: datetime) -> WorldWeek | None:
        """The week whose window contains ``at`` (a caravan's arrival), whether or not it still runs."""
        if not game_config.features.world_events:
            return None
        event = await world_event_crud.get_covering(db_session, at)
        return load_world_weeks().get(event.kind) if event is not None else None

    async def record_contribution(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        amount: int,
        *,
        kind: str,
        incident_type: IncidentType | None = None,
    ) -> None:
        """Credit the running week's bounty from ordinary play; stages changes, never raises into the caller.

        No-op without a running week, for a source the week does not count, or for a non-positive
        amount. A first-time insert that loses a race drops one contribution, which beats a 500.
        """
        if amount <= 0:
            return
        try:
            if not _counts(await self.active_week(db_session), kind, incident_type):
                return

            # Sessions run with autoflush off; flush pending work so the row-locked reload below
            # sees this caller's earlier contributions instead of overwriting them.
            await db_session.flush()
            current = await world_event_crud.get_active(db_session)
            event = await world_event_crud.get_for_update(db_session, current.id) if current else None
            # Re-check under the lock: the week may have rotated since the unlocked check above.
            if event is None or event.status != WorldEventStatus.ACTIVE:
                return
            if not _counts(load_world_weeks().get(event.kind), kind, incident_type):
                return

            participation = await world_event_crud.get_participation_for_update(db_session, event.id, vault_id)
            if participation is None:
                participation = await self._insert_participation(db_session, event.id, vault_id)
                if participation is None:
                    logger.warning("Lost world event contribution for vault %s (%s): insert raced", vault_id, kind)
                    return

            participation.contribution += amount
            event.progress_amount += amount
            db_session.add(participation)
            db_session.add(event)
        except Exception:
            logger.exception("Failed to record world event contribution for vault %s (%s)", vault_id, kind)

    async def advance(self, db_session: AsyncSession) -> str | None:
        """Rotate the weeks, then pay what is owed; called by the actor, owns both transactions.

        Payouts commit separately, after the rotation: they lock wallets, and a purchase locks its
        wallet before the running week, so paying under the week's row lock could deadlock.
        """
        changes = [
            await self._step_transaction(db_session, self._rotate),
            await self._step_transaction(db_session, self._pay_owed),
        ]
        return ",".join(change for change in changes if change) or None

    async def _step_transaction(
        self, db_session: AsyncSession, step: Callable[[AsyncSession], Awaitable[str | None]]
    ) -> str | None:
        """Run one step in its own transaction; its staged notifications go out only after the commit."""
        try:
            change = await step(db_session)
            await db_session.commit()
        except Exception:
            NotificationService.discard_deferred_notifications(db_session)
            await db_session.rollback()
            raise
        await NotificationService.deliver_deferred_notifications(db_session)
        return change

    async def get_state(self, db_session: AsyncSession, vault_id: UUID) -> WorldEventRead:
        """Read-only snapshot of the running (or latest) week, this vault's standing and next week."""
        weeks = load_world_weeks()
        event = await world_event_crud.get_current(db_session)
        scheduled = await world_event_crud.get_scheduled(db_session)
        # A rotation committing between the two reads can return the same row twice: drop the teaser.
        upcoming = weeks.get(scheduled.kind) if scheduled is not None and scheduled != event else None
        next_week = (
            WorldWeekTeaser(kind=upcoming.key, title=upcoming.title, starts_at=scheduled.starts_at)
            if upcoming is not None and scheduled is not None
            else None
        )
        if event is None:
            return WorldEventRead(next_week=next_week)

        week = weeks.get(event.kind)
        participation = await world_event_crud.get_participation(db_session, event.id, vault_id)
        paid = participation is not None and participation.reward_claimed_at is not None
        return WorldEventRead(
            event_id=event.id,
            kind=event.kind,
            title=event.title,
            description=event.description,
            bane=week.bane if week else None,
            boon=week.boon if week else None,
            bounty_label=week.bounty_label if week else None,
            target_amount=event.target_amount,
            progress_amount=event.progress_amount,
            participant_count=await world_event_crud.participant_count(db_session, event.id),
            contribution=participation.contribution if participation is not None else 0,
            status=event.status,
            starts_at=event.starts_at,
            ends_at=event.ends_at,
            reward=list(event.reward or []),
            paid_caps=_caps(_earned(event)) if paid else None,
            next_week=next_week,
        )

    async def _rotate(self, db_session: AsyncSession) -> str | None:
        now = utcnow()
        weeks = load_world_weeks()
        changes: list[str] = []

        active = await world_event_crud.get_active(db_session)
        if active is not None:
            active = await world_event_crud.get_for_update(db_session, active.id)
        if active is not None and active.status == WorldEventStatus.ACTIVE:
            # A kind outside the catalog is a retired pre-week event: end it now so the rotation starts.
            if now >= active.ends_at or active.kind not in weeks:
                changes.append(self._finish(db_session, active, now))
                # Flush before another row turns ACTIVE: the partial unique index allows only one.
                await db_session.flush()
                active = None
        else:
            active = None

        if game_config.features.world_events:
            if active is None:
                active = await self._start_next(db_session, weeks, now)
                changes.append("started")
            if await world_event_crud.get_scheduled(db_session) is None:
                db_session.add(_week_row(await self._pick_next(db_session, weeks), active.ends_at))
                changes.append("scheduled")

        return ",".join(changes) or None

    async def _pay_owed(self, db_session: AsyncSession) -> str | None:
        owing = await world_event_crud.list_owing(db_session)
        for event in owing:
            await self._pay(db_session, event, utcnow())
        return "paid" if owing else None

    def _finish(self, db_session: AsyncSession, event: WorldEvent, now: datetime) -> str:
        tiered = any("at" in reward for reward in event.reward or [])
        reached = bool(_earned(event)) if tiered else event.progress_amount >= event.target_amount
        event.status = WorldEventStatus.COMPLETED if reached else WorldEventStatus.EXPIRED
        event.finished_at = now
        db_session.add(event)
        return event.status.value.lower()

    async def _start_next(self, db_session: AsyncSession, weeks: dict[str, WorldWeek], now: datetime) -> WorldEvent:
        """Activate the teased week (or a fresh pick) for a full week from now, and announce it."""
        event = await world_event_crud.get_scheduled(db_session)
        if event is not None:
            event = await world_event_crud.get_for_update(db_session, event.id)
        if event is None or event.kind not in weeks:
            if event is not None:
                event.status = WorldEventStatus.EXPIRED
                event.finished_at = now
                db_session.add(event)
            event = _week_row(await self._pick_next(db_session, weeks), now)
        event.status = WorldEventStatus.ACTIVE
        event.starts_at = now
        event.ends_at = now + WEEK
        db_session.add(event)
        await db_session.flush()
        await self._announce(db_session, event, weeks[event.kind])
        return event

    async def _pick_next(self, db_session: AsyncSession, weeks: dict[str, WorldWeek]) -> WorldWeek:
        recent = set(await world_event_crud.list_recent_kinds(db_session, NO_REPEAT))
        return random.choice([week for key, week in weeks.items() if key not in recent] or list(weeks.values()))

    async def _announce(self, db_session: AsyncSession, event: WorldEvent, week: WorldWeek) -> None:
        """Stage one start notification per active, unpaused vault; ``advance`` delivers them after commit."""
        for vault_id in {state.vault_id for state in await game_state_crud.get_all_active(db_session)}:
            await NotificationService.notify_owner(
                db_session,
                vault_id,
                context=f"world week started vault={vault_id} event={event.id}",
                sender=lambda user_id, vault_id=vault_id: NotificationService.notify_world_event_started(
                    db_session,
                    user_id=user_id,
                    vault_id=vault_id,
                    event_id=event.id,
                    event_title=event.title,
                    boon=week.boon,
                ),
            )

    async def _pay(self, db_session: AsyncSession, event: WorldEvent, now: datetime) -> None:
        """Pay every qualifying, unpaid vault the tier the server reached, exactly once."""
        earned = _earned(event)
        for participation in await world_event_crud.list_unpaid_for_update(db_session, event):
            participation.reward_claimed_at = now
            db_session.add(participation)
            # Lock the wallet: the deferred credit writes an absolute balance. A deleted vault forfeits
            # its share instead of blocking every other payout.
            vault = await vault_crud.get_for_update(db_session, participation.vault_id) if earned else None
            if vault is None or vault.is_deleted:
                continue
            before = vault.bottle_caps
            async with defer_reward_delivery(db_session):
                for reward in earned:
                    await settlement.grant_reward(
                        db_session, participation.vault_id, {k: v for k, v in reward.items() if k != "at"}
                    )
            credited = vault.bottle_caps - before
            await NotificationService.notify_owner(
                db_session,
                participation.vault_id,
                context=f"world week paid vault={participation.vault_id} event={event.id}",
                sender=lambda user_id, vault_id=participation.vault_id, credited=credited: (
                    NotificationService.notify_world_event_completed(
                        db_session,
                        user_id=user_id,
                        vault_id=vault_id,
                        event_id=event.id,
                        event_title=event.title,
                        caps=credited,
                    )
                ),
            )

    async def _insert_participation(
        self, db_session: AsyncSession, event_id: UUID, vault_id: UUID
    ) -> WorldEventParticipation | None:
        """Insert an empty participation, retrying once with a row-locked read on a race."""
        participation = WorldEventParticipation(world_event_id=event_id, vault_id=vault_id, contribution=0)
        try:
            # Savepoint: an IntegrityError would otherwise poison the caller's transaction.
            async with db_session.begin_nested():
                db_session.add(participation)
                await db_session.flush()
        except IntegrityError:
            return await world_event_crud.get_participation_for_update(db_session, event_id, vault_id)
        return participation


world_event_service = WorldEventService()
