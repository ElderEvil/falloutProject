import logging
from collections.abc import Awaitable, Callable
from typing import Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import NotificationPriority, NotificationType
from app.core.game_data import get_static_game_data
from app.core.notification_preferences import should_deliver_notification
from app.core.stream_manager import sse_manager
from app.core.websocket_manager import manager
from app.crud.dweller import dweller as dweller_crud
from app.crud.notification import notification as notification_crud
from app.crud.room import room as room_crud
from app.crud.user_profile import profile_crud
from app.models.notification import Notification, NotificationCreate
from app.utils.serialize import serialize_utc_datetime

logger = logging.getLogger(__name__)


# A busy vault produced hundreds of these a day, mostly unread: a new one folds the vault's unread
# entry of the same type in, so the bell keeps one row per type instead of a pile.
_FOLDED_TYPES = frozenset({NotificationType.LEVEL_UP, NotificationType.OBJECTIVES_REFRESHED})
_DIGEST_NAMES = 3


def _fold(
    previous: Notification,
    title: str,
    message: str,
    meta_data: dict[str, Any] | None,
    from_dweller_id: UUID | None,
) -> tuple[str, str, dict[str, Any] | None, UUID | None]:
    """Merge ``previous`` into the incoming row; a refresh simply replaces, a level-up joins the roster."""
    if previous.notification_type != NotificationType.LEVEL_UP:
        return title, message, meta_data, from_dweller_id
    incoming = (meta_data or {}).get("dwellers", [])
    ids = {entry["id"] for entry in incoming}
    earlier = [entry for entry in (previous.meta_data or {}).get("dwellers", []) if entry["id"] not in ids]
    dwellers = incoming + earlier
    if len(dwellers) == 1:
        return title, message, {**(meta_data or {}), "dwellers": dwellers}, from_dweller_id
    named = ", ".join(f"{entry['name']} ({entry['level']})" for entry in dwellers[:_DIGEST_NAMES])
    rest = len(dwellers) - _DIGEST_NAMES
    summary = f"{named} and {rest} more" if rest > 0 else named
    return f"{len(dwellers)} dwellers leveled up", f"New levels: {summary}.", {"dwellers": dwellers}, None


class NotificationService:
    """Service for creating and sending notifications."""

    @staticmethod
    async def get_notifications(
        db: AsyncSession,
        user_id: UUID,
        *,
        vault_id: UUID | None = None,
        is_read: bool | None = None,
        unread_only: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Notification]:
        return await notification_crud.get_user_notifications(
            db,
            user_id=user_id,
            vault_id=vault_id,
            is_read=is_read,
            unread_only=unread_only,
            limit=limit,
            offset=offset,
        )

    @staticmethod
    async def get_unread_count(db: AsyncSession, user_id: UUID) -> int:
        return await notification_crud.get_unread_count(db, user_id=user_id)

    @staticmethod
    async def mark_as_read(db: AsyncSession, notification_id: UUID, user_id: UUID) -> Notification | None:
        notification = await notification_crud.mark_as_read(
            db, notification_id=notification_id, user_id=user_id, commit=False
        )
        if notification is not None:
            await db.commit()
        return notification

    @staticmethod
    async def dismiss(db: AsyncSession, notification_id: UUID, user_id: UUID) -> Notification | None:
        notification = await notification_crud.dismiss(
            db, notification_id=notification_id, user_id=user_id, commit=False
        )
        if notification is not None:
            await db.commit()
        return notification

    @staticmethod
    async def mark_all_read(db: AsyncSession, user_id: UUID, *, vault_id: UUID | None = None) -> int:
        return await notification_crud.mark_all_as_read(db, user_id=user_id, vault_id=vault_id)

    @staticmethod
    async def _get_vault_prefix(db: AsyncSession, vault_id: UUID | None) -> str:
        if not vault_id:
            return ""

        from app.crud import vault as crud_vault

        vault = await crud_vault.get(db, vault_id)
        if vault and vault.number:
            return f"[Vault {vault.number}] "
        return ""

    @staticmethod
    async def create_and_send(
        db: AsyncSession,
        user_id: UUID,
        notification_type: NotificationType,
        title: str,
        message: str,
        *,
        vault_id: UUID | None = None,
        from_dweller_id: UUID | None = None,
        priority: NotificationPriority = NotificationPriority.NORMAL,
        meta_data: dict[str, Any] | None = None,
        commit: bool = True,
    ):
        profile = await profile_crud.get_by_user_id(db, user_id)
        if not should_deliver_notification(profile.preferences if profile else None, notification_type):
            logger.info("Suppressed %s notification for user %s by preference", notification_type, user_id)
            return None

        supersedes = None
        if notification_type in _FOLDED_TYPES and vault_id is not None:
            previous = await notification_crud.get_latest_unread_for_update(db, user_id, vault_id, notification_type)
            if previous is not None:
                title, message, meta_data, from_dweller_id = _fold(previous, title, message, meta_data, from_dweller_id)
                await notification_crud.dismiss(db, previous.id, user_id, commit=False)
                supersedes = str(previous.id)

        vault_prefix = await NotificationService._get_vault_prefix(db, vault_id)
        prefixed_message = f"{vault_prefix}{message}"

        notification = await notification_crud.create(
            db,
            obj_in=NotificationCreate(
                user_id=user_id,
                vault_id=vault_id,
                from_dweller_id=from_dweller_id,
                notification_type=notification_type,
                priority=priority,
                title=title,
                message=prefixed_message,
                meta_data=meta_data,
            ),
            commit=commit,
        )

        logger.info(
            f"Created notification {notification.id}: type={notification_type}, "
            f"priority={priority}, user={user_id}, vault={vault_id}"
        )

        payload = {
            "type": "notification",
            "notification": {
                "id": str(notification.id),
                "notification_type": notification.notification_type,
                "priority": notification.priority,
                "title": notification.title,
                "message": notification.message,
                "vault_id": str(notification.vault_id) if notification.vault_id else None,
                "from_dweller_id": str(notification.from_dweller_id) if notification.from_dweller_id else None,
                "meta_data": notification.meta_data,
                "created_at": serialize_utc_datetime(notification.created_at),
            },
            # The unread row this one folds in; the client drops it instead of counting a new unread.
            "supersedes": supersedes,
        }

        if commit:
            await NotificationService._deliver(user_id, payload)
        else:
            # Delivery deferred to the outer transaction: the caller must drain
            # via deliver_deferred_notifications() after its commit, or discard
            # the pendings on rollback (mirrors defer_reward_delivery).
            pending = db.info.setdefault("deferred_notification_deliveries", [])
            pending.append((user_id, payload))

        return notification

    @staticmethod
    async def _deliver(user_id: UUID, payload: dict[str, Any]) -> None:
        """Push one notification payload over WebSocket and SSE (best-effort, never raises)."""
        try:
            await manager.send_personal_message(payload, user_id=user_id)
        except Exception:
            logger.exception(f"Failed to send notification {payload['notification']['id']} to user {user_id}")

        try:
            await sse_manager.publish(
                user_id,
                "notifications",
                payload,
            )
        except Exception:
            logger.exception(f"Failed to send SSE notification {payload['notification']['id']} to user {user_id}")

    @staticmethod
    async def commit_and_deliver_transaction(db: AsyncSession) -> None:
        """Commit the staged notification rows once, then push every parked delivery."""
        try:
            await db.commit()
        except Exception:
            NotificationService.discard_deferred_notifications(db)
            await db.rollback()
            raise
        await NotificationService.deliver_deferred_notifications(db)

    @staticmethod
    def discard_deferred_notifications(db: AsyncSession) -> None:
        """Drop queued deliveries for a transaction that rolled back."""
        db.info.pop("deferred_notification_deliveries", None)

    @staticmethod
    async def deliver_deferred_notifications(db: AsyncSession) -> None:
        """Send notifications parked by create_and_send(commit=False) after the caller committed."""
        pending = db.info.pop("deferred_notification_deliveries", [])
        for user_id, payload in pending:
            await NotificationService._deliver(user_id, payload)

    @staticmethod
    async def notify_owner(
        db: AsyncSession,
        vault_id: UUID | None,
        *,
        sender: Callable[[UUID], Awaitable[Any]],
        context: str,
    ) -> None:
        """Best-effort: resolve ``vault_id``'s owner and run ``sender(user_id)``.

        No-ops when the vault is missing or unowned, and logs (never raises) on
        delivery failure so a broken notification cannot fail the gameplay
        action that triggered it.
        """
        if not vault_id:
            return
        from app.crud import vault as crud_vault

        try:
            vault = await crud_vault.get(db, vault_id)
            if not vault or not vault.user_id:
                return
            await sender(vault.user_id)
        except Exception:  # broad by design: caller-supplied sender may raise anything; must never fail the caller
            logger.exception("Failed to notify vault owner (%s)", context)

    @staticmethod
    async def notify_exploration_update(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        event_description: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify user about exploration event."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.EXPLORATION_UPDATE,
            priority=NotificationPriority.NORMAL,
            title=f"{dweller_name} - Exploration Update",
            message=event_description,
            meta_data=meta_data,
        )

    @staticmethod
    async def notify_exploration_complete(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify user that exploration is complete."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.EXPLORATION_COMPLETE,
            priority=NotificationPriority.NORMAL,
            title=f"{dweller_name} Returned",
            message=f"{dweller_name} has returned from the wasteland!",
            meta_data=meta_data,
        )

    @staticmethod
    async def notify_level_up(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        new_level: int,
        meta_data: dict[str, Any] | None = None,
        commit: bool = True,
    ):
        """Notify user that a dweller leveled up."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.LEVEL_UP,
            priority=NotificationPriority.HIGH,
            title=f"{dweller_name} Leveled Up!",
            message=f"{dweller_name} reached level {new_level}!",
            meta_data={
                **(meta_data or {}),
                "dwellers": [{"id": str(dweller_id), "name": dweller_name, "level": new_level}],
            },
            commit=commit,
        )

    @staticmethod
    async def notify_training_complete(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        stat_name: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Explain whether a finished round continues or reached its goal."""
        metadata = meta_data or {}
        outcome = "Training complete"
        explanation = "Training complete."
        if metadata.get("training_continues"):
            outcome = "Training continues"
            explanation = "Training continues toward the goal."
        elif metadata.get("goal_reached"):
            outcome = "Goal reached"
            explanation = "Goal reached, training finished."
        old_value, new_value = metadata.get("old_value"), metadata.get("new_value")
        message = f"{dweller_name} finished training {stat_name}!"
        if isinstance(old_value, int) and isinstance(new_value, int):
            # Spell the numbers out: "Strength +1 (5)" reads like a code to anyone who was not watching the bar.
            message = f"{stat_name.capitalize()} improved by {new_value - old_value}, now {new_value}. {explanation}"
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.TRAINING_COMPLETE,
            priority=NotificationPriority.NORMAL,
            title=f"{dweller_name} — {outcome}",
            message=message,
            meta_data=meta_data,
        )

    @staticmethod
    async def notify_crafting_complete(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        order_count: int = 1,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify user that one or more workshop orders are ready to collect."""
        title = "Workshop Order Ready" if order_count == 1 else f"{order_count} Workshop Orders Ready"
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.CRAFTING_COMPLETE,
            priority=NotificationPriority.NORMAL,
            title=title,
            message="Collect the finished item from the crafting panel.",
            meta_data=meta_data or {"order_count": order_count},
        )

    @staticmethod
    async def notify_room_unlocks(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        *,
        previous_population: int | None = None,
        commit: bool = True,
    ) -> None:
        """Summarize crossed room thresholds, or the current threshold for a single arrival.

        ``commit=False`` stages the row in the caller's transaction and parks its delivery, so a
        multi-row notification event (for example a recruit announcement plus this summary) can
        commit once and push afterwards.
        """
        population = await dweller_crud.count_alive_in_vault(db, vault_id)
        game_data = await get_static_game_data()
        built = {room.name.lower() for room in await room_crud.get_all_by_vault(db, vault_id)}
        lower_bound = population - 1 if previous_population is None else previous_population
        unlocked = [
            room
            for room in game_data.get_buildable_rooms(built)
            if room.population_required is not None and lower_bound < room.population_required <= population
        ]
        if not unlocked:
            return
        names = ", ".join(sorted(room.name for room in unlocked))
        await NotificationService.create_and_send(
            db,
            user_id,
            NotificationType.ROOM_UNLOCKED,
            "New rooms available",
            f"Population {population} unlocked: {names}.",
            vault_id=vault_id,
            priority=NotificationPriority.NORMAL,
            commit=False,
        )
        if commit:
            await NotificationService.commit_and_deliver_transaction(db)

    @staticmethod
    async def notify_baby_born(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        mother_id: UUID,
        mother_name: str,
        baby_name: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify user that a baby was born."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=mother_id,
            notification_type=NotificationType.BABY_BORN,
            priority=NotificationPriority.HIGH,
            title="New Arrival!",
            message=f"{mother_name} gave birth to {baby_name}!",
            meta_data=meta_data,
        )

    @staticmethod
    async def notify_arena_morale_boost(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        room_id: UUID | None = None,
        commit: bool = True,
    ):
        """Notify user that an arena show lifted vault morale."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.ARENA_MORALE_BOOST,
            priority=NotificationPriority.NORMAL,
            title="Arena morale boost",
            message="Arena show lifted vault morale",
            meta_data={"room_id": str(room_id)} if room_id is not None else None,
            commit=commit,
        )

    @staticmethod
    async def notify_radio_new_dweller(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_name: str,
        meta_data: dict[str, Any] | None = None,
        *,
        commit: bool = True,
    ):
        """Announce a recruit and the room thresholds it crossed in one transaction.

        Both rows are staged through CRUD, committed once, and only then pushed; any raise
        before the commit drops every parked delivery.
        """
        try:
            notification = await NotificationService.create_and_send(
                db,
                user_id=user_id,
                vault_id=vault_id,
                notification_type=NotificationType.RADIO_NEW_DWELLER,
                priority=NotificationPriority.HIGH,
                title="New Dweller Arrived!",
                message=f"{dweller_name} heard your radio broadcast and joined the vault!",
                meta_data=meta_data,
                commit=False,
            )
            await NotificationService.notify_room_unlocks(db, user_id, vault_id, commit=False)
            if commit:
                await NotificationService.commit_and_deliver_transaction(db)
        except BaseException:
            NotificationService.discard_deferred_notifications(db)
            if commit:
                # This call owns the transaction, so its staged rows must not survive the raise.
                await db.rollback()
            raise
        return notification

    @staticmethod
    async def notify_radio_auto_switched_to_happiness(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        population: int,
        population_max: int,
    ):
        """Notify the overseer that a full vault redirected its radio broadcast."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.RADIO_AUTO_SWITCHED_TO_HAPPINESS,
            priority=NotificationPriority.NORMAL,
            title="Radio Switched to Happiness",
            message="Vault population limit reached. Radio Studio has switched to happiness mode.",
            meta_data={"population": population, "population_max": population_max},
        )

    @staticmethod
    async def notify_dweller_died(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        cause: str,
        meta_data: dict[str, Any] | None = None,
        commit: bool = True,
    ):
        """Notify user that a dweller has died."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.DWELLER_DIED,
            priority=NotificationPriority.URGENT,
            title="Dweller Lost",
            message=f"{dweller_name} has died. Cause: {cause}",
            meta_data=meta_data,
            commit=commit,
        )

    @staticmethod
    async def notify_exit_requested(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        meta_data: dict[str, Any] | None = None,
        commit: bool = True,
    ):
        """Notify user that a dweller has asked to leave the vault."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.DWELLER_EXIT_REQUESTED,
            priority=NotificationPriority.HIGH,
            title="Dweller Wants Out",
            message=f"{dweller_name} has asked to leave the vault.",
            meta_data=meta_data,
            commit=commit,
        )

    @staticmethod
    async def notify_hazard_team_joined(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        dweller_id: UUID,
        dweller_name: str,
        team: str,
        status: str,
        promoted: bool,
        commit: bool = True,
    ):
        """Notify user that a dweller earned or stepped up to a hazard-team place."""
        label = "fire team" if team == "fire" else "radiation team"
        if promoted:
            message = f"{dweller_name} stepped up to a place on the vault's {label}."
        elif status == "active":
            message = f"{dweller_name} earned a place on the vault's {label}."
        else:
            message = f"{dweller_name} earned a bench place on the vault's {label}."
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            from_dweller_id=dweller_id,
            notification_type=NotificationType.HAZARD_TEAM_JOINED,
            priority=NotificationPriority.NORMAL,
            title="Hazard team",
            message=message,
            meta_data={
                "dweller_id": str(dweller_id),
                "dweller_name": dweller_name,
                "team": team,
                "status": status,
                "promoted": promoted,
                "vault_id": str(vault_id),
            },
            commit=commit,
        )

    @staticmethod
    async def notify_quest_party_returned(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        quest_id: UUID,
        quest_title: str,
        scene: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify user that a quest party has returned, telling its scene, and rewards are claimable."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.QUEST_COMPLETE,
            priority=NotificationPriority.HIGH,
            title="Quest Party Returned",
            message=f"'{quest_title}': {scene} Rewards are ready to claim.",
            meta_data={
                "quest_id": str(quest_id),
                "vault_id": str(vault_id),
                "quest_title": quest_title,
                "phase": "returned",
                "ready_to_claim": True,
                **(meta_data or {}),
            },
        )

    @staticmethod
    async def notify_world_event_completed(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        *,
        event_id: UUID,
        event_title: str,
        caps: int,
        commit: bool = False,
    ):
        """Tell the owner the week is over and what its bounty paid.

        commit=False: raised inside the lifecycle actor's transaction, which delivers after its commit.
        """
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.WORLD_EVENT_COMPLETED,
            priority=NotificationPriority.HIGH,
            title=f"{event_title} is over",
            message=f"{event_title} is over: the shared bounty paid your vault {caps} caps.",
            meta_data={"event_id": str(event_id), "vault_id": str(vault_id), "caps": caps},
            commit=commit,
        )

    @staticmethod
    async def notify_world_event_started(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        *,
        event_id: UUID,
        event_title: str,
        boon: str,
        commit: bool = False,
    ):
        """Announce a new week; staged inside the lifecycle actor's transaction like completion."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.WORLD_EVENT_STARTED,
            priority=NotificationPriority.NORMAL,
            title=f"{event_title} begins",
            message=f"{event_title} begins. {boon}",
            meta_data={"event_id": str(event_id), "vault_id": str(vault_id)},
            commit=commit,
        )

    @staticmethod
    async def notify_assembly_ruled(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        *,
        requester_id: UUID,
        message: str,
        commit: bool = False,
    ):
        """Announce Vault 66's ruling from the petitioner; staged inside the assembly's transaction."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.ASSEMBLY_RULED,
            priority=NotificationPriority.NORMAL,
            title="Assembly ruling",
            message=message,
            from_dweller_id=requester_id,
            meta_data={"vault_id": str(vault_id)},
            commit=commit,
        )

    @staticmethod
    async def notify_overseer_elected(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        *,
        winner_id: UUID | None,
        message: str,
        commit: bool = False,
    ):
        """Announce Vault 99's result from the winner; staged inside the election's transaction."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.OVERSEER_ELECTED,
            priority=NotificationPriority.NORMAL,
            title="Election results",
            message=message,
            from_dweller_id=winner_id,
            meta_data={"vault_id": str(vault_id)},
            commit=commit,
        )

    @staticmethod
    async def notify_recipe_unlocked(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        item_type: str,
        recipe_name: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify the owner that scrapping taught them a new crafting recipe."""
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.RECIPE_UNLOCKED,
            priority=NotificationPriority.NORMAL,
            title="Recipe Unlocked",
            message=f"You learned to craft {recipe_name}!",
            meta_data={"item_type": item_type, "recipe_name": recipe_name, **(meta_data or {})},
        )

    @staticmethod
    async def notify_objective_completed(
        db: AsyncSession,
        user_id: UUID,
        vault_id: UUID,
        objective_challenge: str,
        reward: str,
        meta_data: dict[str, Any] | None = None,
    ):
        """Notify user that an objective has been completed."""
        if (meta_data or {}).get("ready_to_claim"):
            title = "Objective Reward Ready"
            message = f"'{objective_challenge}' complete — claim {reward} in Objectives"
        else:
            title = "Objective Complete!"
            message = f"'{objective_challenge}' completed! Reward: {reward}"
        return await NotificationService.create_and_send(
            db,
            user_id=user_id,
            vault_id=vault_id,
            notification_type=NotificationType.OBJECTIVE_COMPLETED,
            priority=NotificationPriority.NORMAL,
            title=title,
            message=message,
            meta_data=meta_data,
        )


notification_service = NotificationService()
