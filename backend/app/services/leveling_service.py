"""Leveling service for handling dweller experience and level-ups."""

import logging
from typing import Any

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AgeGroupEnum
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.options.races import health_multiplier_for
from app.schemas.dweller import DwellerUpdate
from app.utils.dwellers import _max_health_for_level
from app.utils.leveling import calculate_xp_required
from app.utils.reward_delivery import reward_delivery_is_deferred

logger = logging.getLogger(__name__)

_DEFERRED_LEVEL_UP_DELIVERIES = "deferred_level_up_deliveries"


class LevelingService:
    """Service for handling dweller leveling and experience progression."""

    calculate_xp_required = staticmethod(calculate_xp_required)

    @staticmethod
    def calculate_xp_for_level_range(current_level: int, target_level: int) -> int:
        """Calculate XP needed to go from current_level to target_level."""
        if target_level <= current_level:
            return 0
        return LevelingService.calculate_xp_required(target_level) - LevelingService.calculate_xp_required(
            current_level
        )

    async def check_level_up(
        self, db_session: AsyncSession, dweller: Dweller, *, commit: bool = True
    ) -> tuple[bool, int]:
        """Check if dweller has enough XP to level up."""
        if dweller.level >= game_config.leveling.max_level:
            logger.debug(f"Dweller {dweller.id} already at max level {dweller.level}")
            return False, 0

        levels_gained = 0
        current_level = dweller.level

        # Check for multiple level-ups
        while current_level < game_config.leveling.max_level:
            next_level_xp = self.calculate_xp_required(current_level + 1)
            if dweller.experience >= next_level_xp:
                levels_gained += 1
                current_level += 1
            else:
                break

        if levels_gained > 0:
            logger.info(
                f"Dweller {dweller.id} eligible for {levels_gained} level-up(s) "
                f"(current: {dweller.level}, target: {current_level})"
            )
            await self.level_up_dweller(db_session, dweller, levels_gained, commit=commit)
            return True, levels_gained

        return False, 0

    async def level_up_dweller(
        self, db_session: AsyncSession, dweller: Dweller, levels: int = 1, *, commit: bool = True
    ) -> Dweller:
        """Level up a dweller.

        Max health grows by hp_gain_per_level per level, scaled by the dweller's race/state body
        (a behemoth gains 13 rather than 5); elders instead lose elder_hp_per_level per level, floored
        at elder_min_health. Current health tops up to the new max if below.
        commit=False lets a caller batch the write.
        """
        if dweller.level >= game_config.leveling.max_level:
            logger.debug(f"Dweller {dweller.id} already at max level, skipping level-up")
            return dweller

        # Calculate new level (cap at max_level)
        new_level = min(dweller.level + levels, game_config.leveling.max_level)
        actual_levels = new_level - dweller.level

        # Calculate health increase; a bigger body keeps its size as it levels. The gain is the
        # difference between two rounded curve points, not a rounded per-level increment, so a
        # dweller that levels up holds exactly the health generation would have given it. Elders
        # follow the senescence rule instead: a flat decline, floored.
        if dweller.age_group is AgeGroupEnum.ELDER:
            new_max_health = max(
                game_config.leveling.elder_min_health,
                dweller.max_health + game_config.leveling.elder_hp_per_level * actual_levels,
            )
        else:
            body = health_multiplier_for(dweller)
            health_increase = _max_health_for_level(new_level, body) - _max_health_for_level(dweller.level, body)
            new_max_health = dweller.max_health + health_increase

        # Always fully heal on level-up, up to the radiation-reduced maximum.
        new_health = max(1, new_max_health - dweller.radiation)

        # Update dweller
        from app.crud.dweller import dweller as dweller_crud

        logger.info(
            f"Leveling up dweller {dweller.id}: {dweller.level} → {new_level}, "
            f"health: {dweller.max_health} → {new_max_health}"
        )

        await dweller_crud.update(
            db_session,
            dweller.id,
            DwellerUpdate(level=new_level, max_health=new_max_health, health=new_health),
            commit=commit,
        )

        # Refresh to get updated values
        await db_session.refresh(dweller)

        return dweller

    async def settle_level_up(
        self,
        db_session: AsyncSession,
        dweller: Dweller,
        old_level: int,
        levels_gained: int,
        commit: bool = True,
        *,
        stage_notification: bool = False,
    ) -> None:
        """Emit DWELLER_LEVEL_UP and notify the owner; no-op when deferred or vaultless.

        Single surfacing point for every XP path. commit=False parks the event/notification until the caller's
        own commit. Owners draining deferred notifications can stage the bell row in that same transaction.
        """
        from app.crud import vault as crud_vault
        from app.services.notification_service import notification_service

        deferred = reward_delivery_is_deferred(db_session)
        if levels_gained <= 0 or deferred:
            logger.debug(
                "level-up surfacing skipped: dweller=%s levels_gained=%s deferred=%s",
                dweller.id,
                levels_gained,
                deferred,
            )
            return
        if not dweller.vault_id:
            return
        payload = {
            "dweller_id": str(dweller.id),
            "level": dweller.level,
            "old_level": old_level,
            "amount": levels_gained,
        }
        vault = await crud_vault.get(db_session, dweller.vault_id)
        notify_kwargs: dict[str, Any] | None = None
        if vault and vault.user_id:
            notify_kwargs = {
                "user_id": vault.user_id,
                "vault_id": dweller.vault_id,
                "dweller_id": dweller.id,
                "dweller_name": f"{dweller.first_name} {dweller.last_name or ''}".strip(),
                "new_level": dweller.level,
                "meta_data": {"old_level": old_level, "new_level": dweller.level},
            }
        if not commit:
            if stage_notification and notify_kwargs is not None:
                await notification_service.notify_level_up(db_session, **notify_kwargs, commit=False)
                notify_kwargs = None
            parked = db_session.info.setdefault(_DEFERRED_LEVEL_UP_DELIVERIES, [])
            parked.append({"vault_id": dweller.vault_id, "payload": payload, "notify": notify_kwargs})
            return
        await event_bus.emit(GameEvent.DWELLER_LEVEL_UP, dweller.vault_id, payload)
        if notify_kwargs is not None:
            await notification_service.notify_level_up(db_session, **notify_kwargs, commit=True)

    @staticmethod
    async def deliver_deferred_level_ups(db_session: AsyncSession) -> None:
        """Emit queued level-up events and send their notifications (post-commit)."""
        from app.services.notification_service import notification_service

        parked = db_session.info.pop(_DEFERRED_LEVEL_UP_DELIVERIES, [])
        for record in parked:
            await event_bus.emit(GameEvent.DWELLER_LEVEL_UP, record["vault_id"], record["payload"])
            if record["notify"] is not None:
                await notification_service.notify_level_up(db_session, **record["notify"], commit=True)

    @staticmethod
    def discard_deferred_level_ups(db_session: AsyncSession) -> None:
        """Drop queued level-up surfacing for a transaction that rolled back."""
        db_session.info.pop(_DEFERRED_LEVEL_UP_DELIVERIES, None)


# Singleton instance
leveling_service = LevelingService()
