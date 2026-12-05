"""Service for managing dweller happiness system."""

import logging
from collections.abc import Sequence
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
from app.services.radio_service import RadioService
from app.utils.exceptions import ResourceNotFoundException
from app.utils.happiness import (
    RESOURCE_CRITICAL,
    RESOURCE_LOW,
    RESOURCE_OK,
    DwellerSituation,
    clamp_happiness,
    contentment_target,
    drift_share,
)

logger = logging.getLogger(__name__)


class HappinessService:
    """Service for managing dweller happiness."""

    @staticmethod
    async def update_vault_happiness(
        db_session: AsyncSession,
        vault_id: UUID,
        seconds_passed: int = 60,
    ) -> dict:
        """Update happiness for all dwellers in a vault based on conditions."""
        try:
            vault = await vault_crud.get(db_session, vault_id)
        except ResourceNotFoundException:
            return {"error": "Vault not found"}

        # Get all dwellers via CRUD
        dwellers = await dweller_crud.get_multi_by_vault(db_session, vault_id)

        if not dwellers:
            return {"dwellers_processed": 0, "happiness_changes": 0}

        # Get active incidents via CRUD
        active_incidents = await incident_crud.get_active_by_vault(db_session, vault_id)

        # Get radio rooms for happiness bonus calculation
        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)

        # Calculate vault-wide factors
        vault_factors = await HappinessService._calculate_vault_factors(
            db_session, vault, active_incidents, radio_rooms
        )

        room_ids = {dweller.room_id for dweller in dwellers if dweller.room_id is not None}
        rooms_by_id = (
            {room.id: room for room in await room_crud.get_by_ids(list(room_ids), db_session)} if room_ids else {}
        )
        partner_ids = {dweller.partner_id for dweller in dwellers if dweller.partner_id is not None}
        partners_by_id = (
            {partner.id: partner for partner in await dweller_crud.get_by_ids(list(partner_ids), db_session)}
            if partner_ids
            else {}
        )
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

        stats = {
            "dwellers_processed": 0,
            "happiness_increased": 0,
            "happiness_decreased": 0,
            "total_change": 0,
            "average_happiness": 0,
        }

        total_happiness_change = 0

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
                vault_factors,
                seconds_passed,
                rooms_by_id=rooms_by_id,
                partners_by_id=partners_by_id,
                dwellers_by_room=dwellers_by_room,
                rivals_by_dweller=rivals_by_dweller,
            )

            # Apply change
            old_happiness = dweller.happiness
            dweller.sqlmodel_update({"happiness": clamp_happiness(dweller.happiness + change)})
            actual_change = dweller.happiness - old_happiness

            # Update stats
            stats["dwellers_processed"] += 1
            if actual_change > 0:
                stats["happiness_increased"] += 1
            elif actual_change < 0:
                stats["happiness_decreased"] += 1

            total_happiness_change += actual_change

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
        radio_happiness_bonus = await RadioService.calculate_happiness_bonus(db_session, vault, radio_rooms)

        return {
            "has_low_resources": has_low_resources,
            "has_critical_resources": has_critical_resources,
            "active_incident_count": len(active_incidents),
            "power_ratio": power_ratio,
            "food_ratio": food_ratio,
            "water_ratio": water_ratio,
            "radio_happiness_bonus": radio_happiness_bonus,
            "happiness_broadcast_active": radio_happiness_bonus > 0,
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
        if vault_factors["has_critical_resources"]:
            resources = RESOURCE_CRITICAL
        elif vault_factors["has_low_resources"]:
            resources = RESOURCE_LOW
        else:
            resources = RESOURCE_OK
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
            broadcast_active=vault_factors.get("happiness_broadcast_active", False) and dweller.is_in_vault,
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
        )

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
        """One tick of drift toward the dweller's contentment target."""
        room = rooms_by_id.get(dweller.room_id) if rooms_by_id and dweller.room_id else None
        partner = partners_by_id.get(dweller.partner_id) if partners_by_id and dweller.partner_id else None
        same_room = dwellers_by_room.get(dweller.room_id, []) if dwellers_by_room and dweller.room_id else []
        coworkers = [coworker for coworker in same_room if coworker.id != dweller.id]
        rival_ids = rivals_by_dweller.get(dweller.id, set()) if rivals_by_dweller else None
        target, _parts = contentment_target(
            HappinessService._situation(
                dweller, vault_factors, room=room, partner=partner, coworkers=coworkers, rival_ids=rival_ids
            )
        )
        return (target - dweller.happiness) * drift_share(tick_multiplier)

    @staticmethod
    async def _calculate_happiness_change(
        _db_session: AsyncSession,
        dweller: Dweller,
        vault_factors: dict,
        seconds_passed: int,
        *,
        rooms_by_id: dict[UUID, Room] | None = None,
        partners_by_id: dict[UUID, Dweller] | None = None,
        dwellers_by_room: dict[UUID, list[Dweller]] | None = None,
        rivals_by_dweller: dict[UUID, set[UUID]] | None = None,
    ) -> float:
        """Calculate happiness change for a single dweller."""
        # Normalize to 60-second ticks
        tick_multiplier = seconds_passed / 60.0

        # A soft-deleted partner must be cleared whichever model runs, so clean up before dispatch.
        if dweller.partner_id and partners_by_id is not None and dweller.partner_id not in partners_by_id:
            logger.warning("Clearing stale partner reference for dweller %s", dweller.id)
            dweller.partner_id = None

        return HappinessService._target_delta(
            dweller,
            vault_factors,
            tick_multiplier,
            rooms_by_id=rooms_by_id,
            partners_by_id=partners_by_id,
            dwellers_by_room=dwellers_by_room,
            rivals_by_dweller=rivals_by_dweller,
        )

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
        target, parts = contentment_target(
            HappinessService._situation(
                dweller, vault_factors, room=room, partner=partner, coworkers=coworkers, rival_ids=rival_ids
            )
        )
        # The tick skips idle children and teens, so report no drift for them either.
        skipped = dweller.status == "idle" and dweller.age_group in {AgeGroupEnum.CHILD, AgeGroupEnum.TEEN}
        return {
            "current_happiness": dweller.happiness,
            "target": target,
            "drift_per_tick": 0.0 if skipped else (target - dweller.happiness) * game_config.happiness.target_drift,
            "positive": [{"name": name, "value": value} for name, value in parts.items() if value > 0],
            "negative": [{"name": name, "value": value} for name, value in parts.items() if value < 0],
        }


happiness_service = HappinessService()
