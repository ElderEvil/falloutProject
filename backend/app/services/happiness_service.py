"""Service for managing dweller happiness system."""

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AgeGroupEnum, RelationshipTypeEnum
from app.core.game_config import game_config
from app.crud import dweller as dweller_crud
from app.crud import room as room_crud
from app.crud.incident import incident_crud
from app.crud.relationship import relationship_crud
from app.crud.vault import vault as vault_crud
from app.models.dweller import Dweller
from app.models.incident import Incident
from app.models.room import Room
from app.models.vault import Vault
from app.options.pet_modifiers import pet_modifiers_for
from app.options.races import discomfort_between
from app.services.overseer_order_service import current_order, standing_order
from app.services.overseer_service import deployed_dweller_id
from app.services.radio_service import RadioService
from app.utils.exceptions import ResourceNotFoundException
from app.utils.happiness import (
    DwellerSituation,
    advance_happiness,
    contentment_target,
    resource_state_from_ratios,
    split_happiness,
)
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ContentmentContext:
    """Every input to one vault's contentment targets, resolved once per tick.

    The resource window and the happiness phase both price the same tick, so they read one set of targets
    instead of each recomputing the situation.
    """

    vault: Vault
    dwellers: list[Dweller]
    vault_factors: dict
    rooms_by_id: dict[UUID, Room]
    partners_by_id: dict[UUID, Dweller]
    dwellers_by_room: dict[UUID, list[Dweller]]
    rivals_by_dweller: dict[UUID, set[UUID]]
    targets: dict[UUID, float]
    # Kept so the resource window can re-derive a target when a slice moves the stock ratios.
    situations: dict[UUID, DwellerSituation]


class HappinessService:
    """Service for managing dweller happiness."""

    @staticmethod
    async def load_contentment_context(
        db_session: AsyncSession, vault_id: UUID, *, window: tuple[datetime, int] | None = None
    ) -> ContentmentContext:
        """Resolve the vault-wide happiness inputs and every dweller's target once.

        ``window`` (start, seconds) weighs the Overseer's order by the part of that span it covered, so a
        catch-up never backdates it; without one the order in force right now counts in full.

        Raises:
            ResourceNotFoundException: when the vault no longer exists.
        """
        vault = await vault_crud.get(db_session, vault_id)
        dwellers = list(await dweller_crud.get_multi_by_vault(db_session, vault_id))
        active_incidents = await incident_crud.get_active_by_vault(db_session, vault_id)
        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)
        vault_factors = await HappinessService._calculate_vault_factors(
            db_session, vault, active_incidents, radio_rooms
        )
        if window is not None:
            standing = await standing_order(db_session, vault)
            vault_factors["order_contentment"] = (
                standing.order.contentment * standing.share(*window) if standing else 0.0
            )

        room_ids = {dweller.room_id for dweller in dwellers if dweller.room_id is not None}
        rooms_by_id = (
            {room.id: room for room in await room_crud.get_by_ids(list(room_ids), db_session)} if room_ids else {}
        )
        partner_ids = {dweller.partner_id for dweller in dwellers if dweller.partner_id is not None}
        # Partners nearly always live in the same vault, so only the ones missing from the roster need a query.
        partners_by_id = {dweller.id: dweller for dweller in dwellers if dweller.id in partner_ids}
        if missing_ids := partner_ids - partners_by_id.keys():
            partners_by_id |= {
                partner.id: partner for partner in await dweller_crud.get_by_ids(list(missing_ids), db_session)
            }
        dwellers_by_room: dict[UUID, list[Dweller]] = {}
        for dweller in dwellers:
            if dweller.room_id is not None:
                dwellers_by_room.setdefault(dweller.room_id, []).append(dweller)
        rivals_by_dweller: dict[UUID, set[UUID]] = {}
        for relationship in await relationship_crud.get_involving_any(db_session, {dweller.id for dweller in dwellers}):
            if relationship.relationship_type != RelationshipTypeEnum.RIVAL:
                continue
            rivals_by_dweller.setdefault(relationship.dweller_1_id, set()).add(relationship.dweller_2_id)
            rivals_by_dweller.setdefault(relationship.dweller_2_id, set()).add(relationship.dweller_1_id)

        situations = {
            dweller.id: HappinessService._resolve_situation(
                dweller,
                vault_factors,
                rooms_by_id=rooms_by_id,
                partners_by_id=partners_by_id,
                dwellers_by_room=dwellers_by_room,
                rivals_by_dweller=rivals_by_dweller,
            )
            for dweller in dwellers
        }
        targets = {dweller_id: contentment_target(situation)[0] for dweller_id, situation in situations.items()}
        return ContentmentContext(
            vault=vault,
            dwellers=dwellers,
            vault_factors=vault_factors,
            rooms_by_id=rooms_by_id,
            partners_by_id=partners_by_id,
            dwellers_by_room=dwellers_by_room,
            rivals_by_dweller=rivals_by_dweller,
            targets=targets,
            situations=situations,
        )

    @staticmethod
    async def get_contentment_targets(db_session: AsyncSession, vault_id: UUID) -> dict[UUID, float]:
        """Dweller id → the happiness they drift toward, for pricing a window of drifted output."""
        return (await HappinessService.load_contentment_context(db_session, vault_id)).targets

    @staticmethod
    async def get_contentment_situations(db_session: AsyncSession, vault_id: UUID) -> dict[UUID, DwellerSituation]:
        """Dweller id → the resolved situation its target is built from.

        The window needs the inputs, not just the answer: a slice that changes the stock ratios changes
        ``resource_state``, and the happiness it advances toward has to follow.
        """
        return (await HappinessService.load_contentment_context(db_session, vault_id)).situations

    @staticmethod
    async def update_vault_happiness(
        db_session: AsyncSession,
        vault_id: UUID,
        seconds_passed: int = 60,
        *,
        window_start: datetime | None = None,
    ) -> dict:
        """Update happiness for all dwellers in a vault based on conditions."""
        try:
            window = (window_start or utcnow() - timedelta(seconds=seconds_passed), seconds_passed)
            context = await HappinessService.load_contentment_context(db_session, vault_id, window=window)
        except ResourceNotFoundException:
            return {"error": "Vault not found"}

        vault = context.vault
        dwellers = context.dwellers

        if not dwellers:
            return {"dwellers_processed": 0, "happiness_changes": 0}

        stats = {
            "dwellers_processed": 0,
            "happiness_increased": 0,
            "happiness_decreased": 0,
            "total_change": 0,
            "average_happiness": 0,
        }

        total_happiness_change = 0
        moved: list[tuple[Dweller, float]] = []
        carry_only: list[tuple[Dweller, float]] = []

        for dweller in dwellers:
            # The additive path froze idle dwellers; a contentment target has to reach them.
            # Non-adults cannot hold a job, so idling is not their fault and they keep the old skip.
            if dweller.status == "idle" and dweller.age_group in {AgeGroupEnum.CHILD, AgeGroupEnum.TEEN}:
                stats["dwellers_processed"] += 1
                continue

            # Calculate happiness change for this dweller
            change = await HappinessService._calculate_happiness_change(
                db_session,
                dweller,
                context.vault_factors,
                seconds_passed,
                target=context.targets[dweller.id],
                partners_by_id=context.partners_by_id,
            )

            # The drift is a fraction of the gap, so the int alone would truncate it every tick.
            value = dweller.effective_happiness + change
            actual_change = split_happiness(value)[0] - dweller.happiness
            (moved if actual_change else carry_only).append((dweller, value))

            # Update stats
            stats["dwellers_processed"] += 1
            if actual_change > 0:
                stats["happiness_increased"] += 1
            elif actual_change < 0:
                stats["happiness_decreased"] += 1

            total_happiness_change += actual_change

        # A flush batches only consecutive rows that write the same columns, so interleaving the two shapes costs
        # an UPDATE per run. Flush them apart, leaving an unmoved int unwritten.
        for dweller, value in moved:
            dweller.set_happiness(value)
        await db_session.flush()
        for dweller, value in carry_only:
            dweller.set_happiness(value)

        # Calculate average happiness
        if dwellers:
            stats["average_happiness"] = sum(d.happiness for d in dwellers) / len(dwellers)
            stats["total_change"] = total_happiness_change

            # Update vault happiness (average of all dwellers)
            vault.happiness = int(stats["average_happiness"])
            db_session.add(vault)

        await db_session.commit()

        logger.info(
            "Vault %s happiness update: %d dwellers, avg happiness: %.1f, total change: %+.1f",
            vault_id,
            stats["dwellers_processed"],
            stats["average_happiness"],
            stats["total_change"],
        )

        return stats

    @staticmethod
    async def _calculate_vault_factors(
        db_session: AsyncSession, vault: Vault, active_incidents: list[Incident], radio_rooms: list[Room]
    ) -> dict:
        """Calculate vault-wide factors affecting happiness."""
        # Resource status
        power_ratio = vault.power / vault.power_max if vault.power_max > 0 else 0
        food_ratio = vault.food / vault.food_max if vault.food_max > 0 else 0
        water_ratio = vault.water / vault.water_max if vault.water_max > 0 else 0

        has_low_resources = (
            power_ratio < game_config.resource.low_threshold
            or food_ratio < game_config.resource.low_threshold
            or water_ratio < game_config.resource.low_threshold
        )

        has_critical_resources = (
            power_ratio < game_config.happiness.critical_resource_threshold
            or food_ratio < game_config.happiness.critical_resource_threshold
            or water_ratio < game_config.happiness.critical_resource_threshold
        )

        # A studio only broadcasts while a dweller works it; an unstaffed room adds nothing.
        order = await current_order(db_session, vault)
        radio_on_air, radio_happiness_rate = await RadioService.happiness_broadcast(db_session, vault, radio_rooms)

        return {
            "has_low_resources": has_low_resources,
            "has_critical_resources": has_critical_resources,
            "active_incident_count": len(active_incidents),
            "power_ratio": power_ratio,
            "food_ratio": food_ratio,
            "water_ratio": water_ratio,
            "radio_on_air": radio_on_air,
            "radio_happiness_rate": radio_happiness_rate,
            "deployed": await deployed_dweller_id(db_session, vault.id) if vault.overseer_order else None,
            "order_contentment": order.contentment if order else 0.0,
        }

    @staticmethod
    def _situation(
        dweller: Dweller,
        vault_factors: dict,
        *,
        room: Room | None = None,
        partner: Dweller | None = None,
        coworkers: Sequence[Dweller] = (),
        rival_ids: set[UUID] | None = None,
    ) -> DwellerSituation:
        """Resolve one dweller's happiness inputs into a contentment situation."""
        room_name = (room.name or "").lower() if room is not None else ""
        health_ratio = dweller.health / dweller.effective_max_health
        rival_ids = rival_ids or set()
        resources = resource_state_from_ratios(
            vault_factors["power_ratio"], vault_factors["food_ratio"], vault_factors["water_ratio"]
        )
        return DwellerSituation(
            working=dweller.status == "working",
            healthy=health_ratio > game_config.happiness.high_health_threshold,
            idle=dweller.status == "idle",
            training=dweller.status == "training",
            in_living_quarters=dweller.room_id is not None and ("living" in room_name or "quarters" in room_name),
            working_the_booth=dweller.status == "working" and "radio" in room_name,
            partner_in_room=partner is not None and dweller.room_id is not None and partner.room_id == dweller.room_id,
            irradiated=dweller.radiation > game_config.happiness.radiation_penalty_threshold,
            in_combat=dweller.status == "combat",
            resource_state=resources,
            incident_count=vault_factors["active_incident_count"],
            # Explorers and quest parties get no broadcast.
            radio_on_air=vault_factors.get("radio_on_air", False) and dweller.is_in_vault,
            radio_happiness_rate=HappinessService._dweller_radio_rate(dweller, vault_factors),
            has_happiness_pet=bool(pet_modifiers_for(dweller).happiness),
            discomfort_rank=max(
                (
                    discomfort.severity.rank + 1
                    for coworker in coworkers
                    if (discomfort := discomfort_between(dweller, coworker))
                ),
                default=0,
            ),
            rival_count=sum(1 for coworker in coworkers if coworker.id in rival_ids),
            order_contentment=vault_factors.get("order_contentment", 0.0)
            if dweller.is_in_vault and dweller.id != vault_factors.get("deployed")
            else 0.0,
        )

    @staticmethod
    def _resolve_situation(
        dweller: Dweller,
        vault_factors: dict,
        *,
        rooms_by_id: dict[UUID, Room] | None = None,
        partners_by_id: dict[UUID, Dweller] | None = None,
        dwellers_by_room: dict[UUID, list[Dweller]] | None = None,
        rivals_by_dweller: dict[UUID, set[UUID]] | None = None,
    ) -> DwellerSituation:
        """One dweller's situation from maps the caller loaded once."""
        room = rooms_by_id.get(dweller.room_id) if rooms_by_id and dweller.room_id else None
        partner = partners_by_id.get(dweller.partner_id) if partners_by_id and dweller.partner_id else None
        same_room = dwellers_by_room.get(dweller.room_id, []) if dwellers_by_room and dweller.room_id else []
        coworkers = [coworker for coworker in same_room if coworker.id != dweller.id]
        rival_ids = rivals_by_dweller.get(dweller.id, set()) if rivals_by_dweller else None
        return HappinessService._situation(
            dweller, vault_factors, room=room, partner=partner, coworkers=coworkers, rival_ids=rival_ids
        )

    @staticmethod
    def _dweller_radio_rate(dweller: Dweller, vault_factors: dict) -> float:
        """The vault's broadcast rate, only for dwellers inside the vault; explorers get nothing."""
        return vault_factors.get("radio_happiness_rate", 0.0) if dweller.is_in_vault else 0.0

    @staticmethod
    def _target_delta(
        dweller: Dweller,
        vault_factors: dict,
        tick_multiplier: float,
        *,
        rooms_by_id: dict[UUID, Room] | None = None,
        partners_by_id: dict[UUID, Dweller] | None = None,
        dwellers_by_room: dict[UUID, list[Dweller]] | None = None,
        rivals_by_dweller: dict[UUID, set[UUID]] | None = None,
    ) -> float:
        """One tick of drift toward the dweller's contentment target plus the radio top-up."""
        target, _parts = contentment_target(
            HappinessService._resolve_situation(
                dweller,
                vault_factors,
                rooms_by_id=rooms_by_id,
                partners_by_id=partners_by_id,
                dwellers_by_room=dwellers_by_room,
                rivals_by_dweller=rivals_by_dweller,
            )
        )
        return HappinessService._tick_delta(dweller, vault_factors, target, tick_multiplier)

    @staticmethod
    def _tick_delta(dweller: Dweller, vault_factors: dict, target: float, tick_multiplier: float) -> float:
        """Drift to ``target`` plus the broadcast top-up, measured from effective happiness."""
        before = dweller.effective_happiness
        after = advance_happiness(
            before,
            target,
            tick_multiplier,
            radio_rate=HappinessService._dweller_radio_rate(dweller, vault_factors),
        )
        return after - before

    @staticmethod
    async def _calculate_happiness_change(
        _db_session: AsyncSession,
        dweller: Dweller,
        vault_factors: dict,
        seconds_passed: int,
        *,
        target: float | None = None,
        rooms_by_id: dict[UUID, Room] | None = None,
        partners_by_id: dict[UUID, Dweller] | None = None,
        dwellers_by_room: dict[UUID, list[Dweller]] | None = None,
        rivals_by_dweller: dict[UUID, set[UUID]] | None = None,
    ) -> float:
        """Calculate happiness change for a single dweller.

        ``target`` comes from the caller's resolved contentment context; omitting it recomputes the
        situation from the passed maps, which is what tests and one-off callers do.
        """
        # Normalize to 60-second ticks
        tick_multiplier = seconds_passed / 60.0

        # A soft-deleted partner must be cleared whichever model runs, so clean up before dispatch.
        if dweller.partner_id and partners_by_id is not None and dweller.partner_id not in partners_by_id:
            logger.warning("Clearing stale partner reference for dweller %s", dweller.id)
            dweller.partner_id = None

        if target is None:
            return HappinessService._target_delta(
                dweller,
                vault_factors,
                tick_multiplier,
                rooms_by_id=rooms_by_id,
                partners_by_id=partners_by_id,
                dwellers_by_room=dwellers_by_room,
                rivals_by_dweller=rivals_by_dweller,
            )
        return HappinessService._tick_delta(dweller, vault_factors, target, tick_multiplier)

    @staticmethod
    async def get_happiness_modifiers(
        db_session: AsyncSession,
        dweller_id: UUID,
    ) -> dict:
        """Get detailed breakdown of happiness modifiers for a dweller."""
        dweller = await dweller_crud.get_or_none(db_session, dweller_id, include_deleted=True)
        if not dweller:
            return {"error": "Dweller not found"}
        if dweller.vault_id is None:
            return {"error": "Vault not found"}

        try:
            vault = await vault_crud.get(db_session, dweller.vault_id)
        except ResourceNotFoundException:
            return {"error": "Vault not found"}

        # The base fetch never eager-loads pets, and the panel must report the same target the tick computes.
        await db_session.refresh(dweller, ["pet"])

        active_incidents = await incident_crud.get_active_by_vault(db_session, dweller.vault_id)

        # Get radio rooms
        radio_rooms = await RadioService.get_radio_rooms(db_session, dweller.vault_id)

        vault_factors = await HappinessService._calculate_vault_factors(
            db_session, vault, active_incidents, radio_rooms
        )

        room = await room_crud.get_or_none(db_session, dweller.room_id) if dweller.room_id else None
        partner = await dweller_crud.get_or_none(db_session, dweller.partner_id) if dweller.partner_id else None
        same_room = await dweller_crud.get_by_room(db_session, dweller.room_id) if dweller.room_id is not None else []
        coworkers = [coworker for coworker in same_room if coworker.id != dweller.id]
        rival_ids = {
            other
            for relationship in await relationship_crud.get_involving_any(db_session, {dweller.id})
            if relationship.relationship_type == RelationshipTypeEnum.RIVAL
            for other in (relationship.dweller_1_id, relationship.dweller_2_id)
            if other != dweller.id
        }
        situation = HappinessService._situation(
            dweller, vault_factors, room=room, partner=partner, coworkers=coworkers, rival_ids=rival_ids
        )
        target, parts = contentment_target(situation)
        # The tick skips idle children and teens, so report no drift for them either.
        skipped = dweller.status == "idle" and dweller.age_group in {AgeGroupEnum.CHILD, AgeGroupEnum.TEEN}
        drift_per_tick = 0.0 if skipped else HappinessService._tick_delta(dweller, vault_factors, target, 1.0)
        return {
            "current_happiness": dweller.happiness,
            "target": target,
            "drift_per_tick": drift_per_tick,
            "positive": [{"name": name, "value": value} for name, value in parts.items() if value > 0],
            "negative": [{"name": name, "value": value} for name, value in parts.items() if value < 0],
        }


happiness_service = HappinessService()
