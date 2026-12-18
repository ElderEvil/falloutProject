"""Road tollbooth stops: report them, take the player's answer, and detour for a player who does not answer.

A routed run stops at a booth in ``exploration_service._advance_route`` (EXPEDITION_MAP_CONTRACT.md DD3, exposure);
this module owns everything after the stop. Each operation locks the vault, then the run, and owns its commit.
"""

from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import NotificationType
from app.core.game_config import game_config
from app.crud import dweller as dweller_crud
from app.models.exploration import Exploration
from app.schemas.exploration_event import EnemySchema
from app.services.exploration.combat_calculator import combat_calculator
from app.services.exploration.event_service import apply_exploration_damage
from app.services.exploration.locking import lock_exploration_with_vault_claim
from app.services.notification_service import notification_service
from app.services.vault_service import vault_service
from app.utils.combat import expedition_combat_profile
from app.utils.exceptions import ResourceConflictException, ResourceNotFoundException, ValidationException
from app.utils.time import as_utc, utcnow

TollChoice = Literal["pay", "fight", "detour"]


def _gang(tier: int) -> EnemySchema:
    """The gang holding a booth: a highway junction's crew hits three times as hard as a country road's."""
    return EnemySchema(name="the toll gang", difficulty=tier, min_damage=5 * tier, max_damage=15 * tier)


class TollboothService:
    async def attend(self, db_session: AsyncSession, exploration_id: UUID) -> None:
        """Tick follow-up once movement has committed: report a new stop once, detour one left unanswered."""
        try:
            exploration = await lock_exploration_with_vault_claim(db_session, exploration_id, missing_ok=True)
            if exploration is None or exploration.pending_toll is None or not exploration.is_active():
                return
            stop = exploration.pending_toll
            now = utcnow()
            if not game_config.features.road_tollbooths:
                # The feature went dark with this run stopped: wave it through, free.
                self._release(exploration, stop, now)
            elif not stop["notified"]:
                await self._report(db_session, exploration, stop)
            elif now >= as_utc(datetime.fromisoformat(stop["deadline"])):
                await self._settle(db_session, exploration, "detour", now, answered=False)
            else:
                return
            await db_session.commit()
            await notification_service.deliver_deferred_notifications(db_session)
        finally:
            notification_service.discard_deferred_notifications(db_session)

    async def answer(
        self, db_session: AsyncSession, vault_id: UUID, exploration_id: UUID, booth_id: str, choice: TollChoice
    ) -> Exploration:
        """The player's answer to a stop. Pay spends the toll; fight risks wounds (never death) and detours on a loss.

        The answer names its booth, so a replay of an earlier answer cannot settle the next stop. An answer that
        arrives after the deadline but before the tick's detour still counts: the player is there.
        """
        try:
            exploration = await lock_exploration_with_vault_claim(db_session, exploration_id, vault_id=vault_id)
            if exploration.vault_id != vault_id:
                raise ResourceNotFoundException(Exploration, identifier=exploration_id)
            if (
                exploration.pending_toll is None
                or not exploration.is_active()
                or exploration.pending_toll["id"] != booth_id
            ):
                raise ResourceConflictException("This explorer is not stopped at that tollbooth")
            await self._settle(db_session, exploration, choice, utcnow(), answered=True)
            await db_session.commit()
            await notification_service.deliver_deferred_notifications(db_session)
        finally:
            notification_service.discard_deferred_notifications(db_session)
        await db_session.refresh(exploration)
        return exploration

    @staticmethod
    async def _report(db_session: AsyncSession, exploration: Exploration, stop: dict) -> None:
        # The answer window runs from the report, whenever the tick that saw the stop got to it.
        window = utcnow() + timedelta(minutes=game_config.exploration.toll_answer_minutes)
        stop = {**stop, "deadline": max(as_utc(datetime.fromisoformat(stop["deadline"])), window).isoformat()}
        dweller = await dweller_crud.get(db_session, exploration.dweller_id)
        vault = await crud.vault.get(db_session, exploration.vault_id)
        message = (
            f"{dweller.first_name} is stopped at a raider tollbooth: {stop['toll']} caps to pass. "
            "Pay, fight or detour, or the dweller detours on their own."
        )
        await notification_service.create_and_send(
            db_session,
            vault.user_id,
            NotificationType.EXPLORATION_UPDATE,
            "Tollbooth ahead",
            message,
            vault_id=exploration.vault_id,
            from_dweller_id=exploration.dweller_id,
            meta_data={
                "event": "tollbooth",
                "exploration_id": str(exploration.id),
                "booth_id": stop["id"],
                "toll": stop["toll"],
                "deadline": stop["deadline"],
            },
            commit=False,
        )
        exploration.add_event(event_type="tollbooth", description=message)
        exploration.tolls = {**(exploration.tolls or {}), "pending": {**stop, "notified": True}}

    @staticmethod
    def _release(exploration: Exploration, stop: dict, now: datetime) -> None:
        """Mark the booth dealt with and let the run walk on."""
        from app.services.exploration_service import exploration_service

        exploration.tolls = {
            **(exploration.tolls or {}),
            "passed": [*(exploration.tolls or {}).get("passed", []), stop["id"]],
            "pending": None,
        }
        exploration_service.resume_from_encounter(exploration, now=now)

    async def _settle(
        self, db_session: AsyncSession, exploration: Exploration, choice: TollChoice, now: datetime, *, answered: bool
    ) -> None:
        from app.services.exploration_service import exploration_service

        stop = exploration.pending_toll or {}
        if choice == "pay":
            vault = await crud.vault.get(db_session, exploration.vault_id)
            if vault.bottle_caps < stop["toll"]:
                raise ValidationException(f"The toll is {stop['toll']} caps; the vault has {vault.bottle_caps}")
            await vault_service.withdraw_caps(db_session=db_session, vault_obj=vault, amount=stop["toll"], commit=False)
            outcome = f"Paid {stop['toll']} caps at the tollbooth and walked on."
        elif choice == "fight":
            dweller = await dweller_crud.get_with_equipment(db_session, exploration.dweller_id)
            fight = combat_calculator.calculate_combat_outcome(
                exploration, _gang(stop["tier"]), expedition_combat_profile(dweller) if dweller is not None else None
            )
            await apply_exploration_damage(db_session, exploration, fight.health_loss, lethal=False)
            if fight.victory:
                outcome = f"Fought through the tollbooth. Took {fight.health_loss} damage."
            else:
                choice = "detour"
                outcome = f"Beaten back at the tollbooth, took {fight.health_loss} damage, and went around."
        else:
            outcome = "Went around the tollbooth." if answered else "No answer came: went around the tollbooth."
        exploration.add_event(event_type="tollbooth", description=outcome)
        self._release(exploration, stop, now)
        if choice == "detour":
            await exploration_service.detour(db_session, exploration, stop, now)


tollbooth_service = TollboothService()
