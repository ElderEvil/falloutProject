"""Service for managing dweller happiness system."""

import logging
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
from app.options.pet_modifiers import MAX_PCT_BONUS, pet_modifiers_for
from app.options.races import DISCOMFORT_EFFECTS, discomfort_between
from app.services.radio_service import RadioService
from app.utils.exceptions import ResourceNotFoundException
from app.utils.happiness import (
    RESOURCE_CRITICAL,
    RESOURCE_LOW,
    RESOURCE_OK,
    DwellerSituation,
    contentment_target,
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
            if dweller.status == "idle" and (
                not game_config.happiness.target_mode or dweller.age_group in {AgeGroupEnum.CHILD, AgeGroupEnum.TEEN}
            ):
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
            dweller.sqlmodel_update({"happiness": max(10, min(100, dweller.happiness + change))})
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
    ) -> DwellerSituation:
        """Resolve one dweller's happiness inputs into a contentment situation."""
        room_name = (room.name or "").lower() if room is not None else ""
        health_ratio = dweller.health / dweller.effective_max_health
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
            in_living_quarters=dweller.room_id is not None and ("living" in room_name or "quarters" in room_name),
            working_the_booth=dweller.status == "working" and "radio" in room_name,
            partner_in_room=partner is not None and dweller.room_id is not None and partner.room_id == dweller.room_id,
            irradiated=dweller.radiation > game_config.happiness.radiation_penalty_threshold,
            in_combat=dweller.status == "combat",
            resource_state=resources,
            incident_count=vault_factors["active_incident_count"],
            # Explorers and quest parties get no broadcast, exactly like the additive path.
            broadcast_active=vault_factors.get("happiness_broadcast_active", False) and dweller.is_in_vault,
        )

    @staticmethod
    def _target_delta(
        dweller: Dweller,
        vault_factors: dict,
        tick_multiplier: float,
        *,
        rooms_by_id: dict[UUID, Room] | None = None,
        partners_by_id: dict[UUID, Dweller] | None = None,
    ) -> float:
        """One tick of drift toward the dweller's contentment target."""
        room = rooms_by_id.get(dweller.room_id) if rooms_by_id and dweller.room_id else None
        partner = partners_by_id.get(dweller.partner_id) if partners_by_id and dweller.partner_id else None
        target, _parts = contentment_target(
            HappinessService._situation(dweller, vault_factors, room=room, partner=partner)
        )
        return (target - dweller.happiness) * game_config.happiness.target_drift * tick_multiplier

    @staticmethod
    async def _calculate_happiness_change(
        db_session: AsyncSession,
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

        if game_config.happiness.target_mode:
            return HappinessService._target_delta(
                dweller,
                vault_factors,
                tick_multiplier,
                rooms_by_id=rooms_by_id,
                partners_by_id=partners_by_id,
            )

        # Start with base decay
        change = -game_config.happiness.base_decay * tick_multiplier

        # === NEGATIVE FACTORS ===

        # Resource shortages
        if vault_factors["has_critical_resources"]:
            change -= game_config.happiness.critical_resource_decay * tick_multiplier
        elif vault_factors["has_low_resources"]:
            change -= game_config.happiness.resource_shortage_decay * tick_multiplier

        # Active incidents
        if vault_factors["active_incident_count"] > 0:
            change -= game_config.happiness.incident_penalty * vault_factors["active_incident_count"] * tick_multiplier

        # Idle dwellers
        if dweller.status == "idle":
            change -= game_config.happiness.idle_decay * tick_multiplier

        # Low health penalty
        health_ratio = dweller.health / dweller.effective_max_health
        if health_ratio < 0.3:  # Below 30% health
            change -= 2.0 * tick_multiplier
        elif health_ratio < 0.5:  # Below 50% health
            change -= 1.0 * tick_multiplier

        # Radiation penalty
        if dweller.radiation > game_config.happiness.radiation_penalty_threshold:
            change -= game_config.happiness.radiation_penalty * tick_multiplier

        # === POSITIVE FACTORS ===

        # Working dwellers gain happiness
        if dweller.status == "working" and dweller.room_id:
            change += game_config.happiness.working_gain * tick_multiplier

            # Bonus for high health while working
            if health_ratio > game_config.happiness.high_health_threshold:
                change += game_config.happiness.high_health_bonus * tick_multiplier

        # Room comfort reaches resting occupants too (#1454); working_gain stays working-only.
        if dweller.room_id and dweller.status in ("working", "resting"):
            room = (
                rooms_by_id.get(dweller.room_id)
                if rooms_by_id is not None
                else await room_crud.get_or_none(db_session, dweller.room_id)
            )
            if room:
                room_name_lower = (room.name or "").lower()
                # Living quarters bonus (romance, privacy, comfort)
                if "living" in room_name_lower or "quarters" in room_name_lower:
                    change += game_config.happiness.living_quarters_bonus * tick_multiplier
                # Radio room bonus (entertainment, music)
                elif dweller.status == "working" and "radio" in room_name_lower:
                    change += game_config.happiness.radio_room_bonus * tick_multiplier

        # Training gives happiness (learning, self-improvement, purpose)
        if dweller.status == "training":
            change += game_config.happiness.training_gain * tick_multiplier

        # Combat reduces happiness (stress, fear, danger)
        if dweller.status == "combat":
            change -= game_config.happiness.combat_penalty * tick_multiplier

        # Partner bonus
        if dweller.partner_id:
            if partners_by_id is None:
                try:
                    partner = await dweller_crud.get(db_session, dweller.partner_id)
                except ResourceNotFoundException:
                    partner = None
            else:
                partner = partners_by_id.get(dweller.partner_id)

            if partner is None:
                logger.warning("Clearing stale partner reference for dweller %s", dweller.id)
                dweller.partner_id = None
            else:
                # Base partner bonus
                change += game_config.happiness.partner_nearby_bonus * tick_multiplier / 60.0  # Normalize bonus

                # Extra bonus if in same room
                if dweller.room_id and dweller.room_id == partner.room_id:
                    change += game_config.happiness.partner_nearby_bonus * tick_multiplier

        # High vault resources bonus
        if (
            vault_factors["power_ratio"] > 0.8
            and vault_factors["food_ratio"] > 0.8
            and vault_factors["water_ratio"] > 0.8
        ):
            change += game_config.happiness.high_vault_resources_bonus * tick_multiplier

        # No incidents bonus
        if vault_factors["active_incident_count"] == 0:
            change += game_config.happiness.no_incidents_bonus * tick_multiplier

        # Radio happiness bonus (when in happiness mode)
        if dweller.is_in_vault:
            change += vault_factors["radio_happiness_bonus"] * tick_multiplier

        # Pet happiness bonus (additive fraction, capped)
        pet_effect = pet_modifiers_for(dweller)
        if pet_effect.happiness:
            change += min(pet_effect.happiness, MAX_PCT_BONUS) * tick_multiplier

        coworkers = (
            [coworker for coworker in dwellers_by_room.get(dweller.room_id, []) if coworker.id != dweller.id]
            if dwellers_by_room is not None and dweller.room_id is not None
            else []
        )
        if coworkers:
            discomforts = [
                discomfort for coworker in coworkers if (discomfort := discomfort_between(dweller, coworker))
            ]
            if discomforts:
                worst = max(discomforts, key=lambda item: item.severity.rank)
                change -= DISCOMFORT_EFFECTS[worst.severity].happiness_penalty * tick_multiplier
            if rivals_by_dweller is not None:
                rival_ids = rivals_by_dweller.get(dweller.id, set())
                rival_count = sum(1 for coworker in coworkers if coworker.id in rival_ids)
                if rival_count:
                    per_rival = game_config.relationship.rival_happiness_penalty
                    change -= min(rival_count * per_rival, 2 * per_rival) * tick_multiplier

        return round(change, 2)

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

        active_incidents = await incident_crud.get_active_by_vault(db_session, dweller.vault_id)

        # Get radio rooms
        radio_rooms = await RadioService.get_radio_rooms(db_session, dweller.vault_id)

        vault_factors = await HappinessService._calculate_vault_factors(
            db_session, vault, active_incidents, radio_rooms
        )

        modifiers = {
            "current_happiness": dweller.happiness,
            "positive": [],
            "negative": [],
        }

        if game_config.happiness.target_mode:
            room = await room_crud.get_or_none(db_session, dweller.room_id) if dweller.room_id else None
            partner = await dweller_crud.get_or_none(db_session, dweller.partner_id) if dweller.partner_id else None
            target, parts = contentment_target(
                HappinessService._situation(dweller, vault_factors, room=room, partner=partner)
            )
            return {
                "current_happiness": dweller.happiness,
                "target": target,
                # The tick skips idle children and teens, so report no drift for them either.
                "drift_per_tick": 0.0
                if dweller.status == "idle" and dweller.age_group in {AgeGroupEnum.CHILD, AgeGroupEnum.TEEN}
                else (target - dweller.happiness) * game_config.happiness.target_drift,
                "positive": [{"name": name, "value": value} for name, value in parts.items() if value > 0],
                "negative": [{"name": name, "value": value} for name, value in parts.items() if value < 0],
            }

        # Analyze factors
        if dweller.status == "working":
            modifiers["positive"].append({"name": "Working", "value": game_config.happiness.working_gain})

        if dweller.status == "training":
            modifiers["positive"].append({"name": "Training", "value": game_config.happiness.training_gain})

        if dweller.status == "combat":
            modifiers["negative"].append({"name": "Combat", "value": -game_config.happiness.combat_penalty})

        # Mirror the tick math: living-quarters comfort applies to working AND resting occupants.
        if dweller.room_id and dweller.status in ("working", "resting"):
            room = await room_crud.get_or_none(db_session, dweller.room_id)
            if room is not None:
                room_name_lower = (room.name or "").lower()
                if "living" in room_name_lower or "quarters" in room_name_lower:
                    modifiers["positive"].append(
                        {"name": "Living Quarters", "value": game_config.happiness.living_quarters_bonus}
                    )

        if dweller.partner_id:
            modifiers["positive"].append(
                {"name": "Has Partner", "value": game_config.happiness.partner_nearby_bonus / 60.0}
            )

        health_ratio = dweller.health / dweller.effective_max_health
        if health_ratio > game_config.happiness.high_health_threshold:
            modifiers["positive"].append({"name": "High Health", "value": game_config.happiness.high_health_bonus})
        elif health_ratio < 0.5:
            modifiers["negative"].append({"name": "Low Health", "value": -1.0 if health_ratio > 0.3 else -2.0})

        if vault_factors["has_critical_resources"]:
            modifiers["negative"].append(
                {"name": "Critical Resources", "value": -game_config.happiness.critical_resource_decay}
            )
        elif vault_factors["has_low_resources"]:
            modifiers["negative"].append(
                {"name": "Low Resources", "value": -game_config.happiness.resource_shortage_decay}
            )

        if vault_factors["active_incident_count"] > 0:
            modifiers["negative"].append(
                {
                    "name": f"Active Incidents ({vault_factors['active_incident_count']})",
                    "value": -game_config.happiness.incident_penalty * vault_factors["active_incident_count"],
                }
            )

        if dweller.status == "idle":
            modifiers["negative"].append({"name": "Idle", "value": -game_config.happiness.idle_decay})

        if dweller.radiation > game_config.happiness.radiation_penalty_threshold:
            modifiers["negative"].append({"name": "Radiation", "value": -game_config.happiness.radiation_penalty})

        modifiers["negative"].append({"name": "Base Decay", "value": -game_config.happiness.base_decay})

        # Radio happiness bonus
        if dweller.is_in_vault and vault_factors["radio_happiness_bonus"] > 0:
            modifiers["positive"].append(
                {
                    "name": "Radio (Happiness Mode)",
                    "value": vault_factors["radio_happiness_bonus"],
                }
            )

        return modifiers


happiness_service = HappinessService()
