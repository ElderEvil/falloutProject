"""Service for managing radio room recruitment system."""

import logging
import random
from datetime import timedelta
from types import ModuleType
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import GenderEnum, IncidentType, RarityEnum
from app.core.game_config import game_config
from app.models.dweller import Dweller
from app.models.incident import Incident
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreateCommonOverride
from app.services.notification_service import notification_service
from app.services.room_assignment_policy import calculate_room_capacity
from app.services.room_service import room_service
from app.services.vault.scenario_service import vault_scenario_service
from app.utils.dwellers import pick_recruit_rarity
from app.utils.exceptions import ValidationException, VaultOperationException
from app.utils.radio_happiness import room_happiness_rate, stacked_happiness_rate
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


class RadioService:
    """Service for managing radio room recruitment."""

    @staticmethod
    def _population_limit_message(vault: Vault, population: int) -> str:
        return f"Vault population capacity reached ({population}/{vault.population_max})"

    @staticmethod
    async def _switch_full_vault_to_happiness(
        db_session: AsyncSession,
        vault: Vault,
        population: int,
    ) -> None:
        """Redirect a full vault's radio broadcast and tell its overseer why."""
        vault.radio_mode = "happiness"
        db_session.add(vault)
        await db_session.commit()

        if vault.user_id and vault.population_max is not None:
            await notification_service.notify_radio_auto_switched_to_happiness(
                db_session,
                user_id=vault.user_id,
                vault_id=vault.id,
                population=population,
                population_max=vault.population_max,
            )

    @staticmethod
    async def get_radio_rooms(
        db_session: AsyncSession,
        vault_id: UUID,
    ) -> list[Room]:
        """Get all radio studio rooms for a vault."""
        # Radio rooms would have "Radio" in the name or a specific type
        # For now, we'll use name-based matching until a RADIO room type is added
        return await room_service.get_rooms_by_name_pattern(db_session, vault_id, "%radio%")

    @staticmethod
    async def calculate_recruitment_rate(
        db_session: AsyncSession,
        vault: Vault,
        radio_rooms: list[Room] | None = None,
    ) -> float:
        """Calculate recruitment rate based on radio rooms, charisma, and happiness."""
        if radio_rooms is None:
            radio_rooms = await RadioService.get_radio_rooms(db_session, vault.id)

        if not radio_rooms:
            return 0.0

        # Prefetch every radio room's assigned dwellers in one query. The radio tick runs for every vault, so a per-
        # room query is a per-vault N+1.
        dwellers_by_room: dict[UUID, list[Dweller]] = {}
        room_dwellers = await crud.dweller.get_by_room_ids(db_session, vault.id, [room.id for room in radio_rooms])
        for dweller in room_dwellers:
            if dweller.room_id is None:
                continue
            dwellers_by_room.setdefault(dweller.room_id, []).append(dweller)

        # Start with base rate
        rate = game_config.radio.base_recruitment_rate

        for room in radio_rooms:
            rate *= game_config.radio.get_tier_multiplier(room.tier)

            for dweller in dwellers_by_room.get(room.id, ()):
                charisma_bonus = dweller.charisma * game_config.radio.charisma_rate_multiplier
                rate += game_config.radio.base_recruitment_rate * charisma_bonus

        # Apply vault happiness multiplier
        happiness_multiplier = 1.0 + (vault.happiness * game_config.radio.happiness_rate_multiplier)
        rate *= happiness_multiplier

        return rate

    @staticmethod
    def _population_price_factor(population: int) -> float:
        """Price multiplier for vault size, flat at the floor and capped by config."""
        settings = game_config.radio
        raw = 1.0 + settings.recruit_cost_population_slope * (population - settings.recruit_cost_population_floor)
        return min(max(raw, 1.0), settings.recruit_cost_max_multiplier)

    @staticmethod
    async def calculate_manual_recruit_price(
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        population: int | None = None,
    ) -> int:
        """Caps for one manual recruit: the base price scaled by vault size and recent arrivals.

        ``get_joined_since`` does not filter soft-deleted or dead rows, so the join count is filtered here to
        mirror ``count_living_in_vault``. Rounded to the nearest 10 for legible prices, never below the base.
        """
        settings = game_config.radio
        if population is None:
            population = await crud.dweller.count_living_in_vault(db_session, vault_id)

        joined = await crud.dweller.get_joined_since(
            db_session,
            vault_id=vault_id,
            since=utcnow() - timedelta(hours=settings.recruit_cost_join_window_hours),
        )
        joins = sum(1 for dweller in joined if not dweller.is_deleted and not dweller.is_dead)

        population_factor = RadioService._population_price_factor(population)
        join_factor = 1.0 + settings.recruit_cost_join_step * joins
        price = round(settings.manual_recruitment_cost * population_factor * join_factor / 10.0) * 10
        return max(settings.manual_recruitment_cost, price)

    @staticmethod
    async def calculate_happiness_rate(
        db_session: AsyncSession,
        vault: Vault,
        radio_rooms: list[Room] | None = None,
    ) -> float:
        """Effective per-minute happiness top-up at zero happiness from staffed studios."""
        return (await RadioService.happiness_broadcast(db_session, vault, radio_rooms))[1]

    @staticmethod
    async def happiness_broadcast(
        db_session: AsyncSession,
        vault: Vault,
        radio_rooms: list[Room] | None = None,
    ) -> tuple[bool, float]:
        """Whether a staffed studio is on air in happiness mode, and its capped per-minute top-up rate.

        Only rooms with a dweller actively working the broadcast count: an unstaffed studio is silent, so
        building one is not a passive happiness source. Each dweller's share of the rate scales toward the
        contentment floor (see ``saturating_happiness_bonus``); being on air is what grants the target lift.
        """
        if vault.radio_mode != "happiness":
            return False, 0.0

        if radio_rooms is None:
            radio_rooms = await RadioService.get_radio_rooms(db_session, vault.id)

        if not radio_rooms:
            return False, 0.0

        room_dwellers = await crud.dweller.get_by_room_ids(db_session, vault.id, [room.id for room in radio_rooms])
        crew_by_room: dict[UUID, list[Dweller]] = {}
        for dweller in room_dwellers:
            if dweller.room_id is not None and dweller.status == "working":
                crew_by_room.setdefault(dweller.room_id, []).append(dweller)

        rates = []
        for room in radio_rooms:
            crew = crew_by_room.get(room.id)
            if not crew:
                continue
            size = room.size if room.size is not None else room.size_min
            capacity = calculate_room_capacity(size)
            rates.append(
                room_happiness_rate(
                    tier=room.tier,
                    crew=len(crew),
                    capacity=capacity,
                    avg_charisma=sum(dweller.charisma for dweller in crew) / len(crew),
                )
            )
        return bool(rates), stacked_happiness_rate(rates)

    @staticmethod
    async def _staffed_radio_tiers(db_session: AsyncSession, vault_id: UUID, radio_rooms: list[Room]) -> set[int]:
        """Tiers of the radio rooms with at least one dweller actively working the broadcast."""
        room_dwellers = await crud.dweller.get_by_room_ids(db_session, vault_id, [room.id for room in radio_rooms])
        staffed_rooms = {
            dweller.room_id for dweller in room_dwellers if dweller.room_id is not None and dweller.status == "working"
        }
        return {room.tier for room in radio_rooms if room.id in staffed_rooms}

    @staticmethod
    async def _recruitment_tier(db_session: AsyncSession, vault_id: UUID) -> int:
        """Best staffed studio tier, the same rule raid risk uses; 1 when nothing is staffed.

        Rarity is decided per vault, not per room: studios already multiply throughput, so a
        per-room roll would let a stack of tier-3 rooms raise legendary odds without raising the
        beacon's risk.
        """
        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)
        if not radio_rooms:
            return 1
        tiers = await RadioService._staffed_radio_tiers(db_session, vault_id, radio_rooms)
        return max(tiers) if tiers else 1

    @staticmethod
    async def calculate_raid_risk(
        db_session: AsyncSession,
        vault: Vault,
        radio_rooms: list[Room] | None = None,
    ) -> float:
        """Raider-attack chance per hour from the radio beacon.

        Broadcasting for recruits advertises the vault: a staffed studio adds risk, and a higher tier reaches
        farther. Happiness broadcasts draw nobody.
        """
        if vault.radio_mode != "recruitment":
            return 0.0

        if radio_rooms is None:
            radio_rooms = await RadioService.get_radio_rooms(db_session, vault.id)

        if not radio_rooms:
            return 0.0

        tiers = await RadioService._staffed_radio_tiers(db_session, vault.id, radio_rooms)
        if not tiers:
            return 0.0

        best_multiplier = max(game_config.radio.get_tier_multiplier(tier) for tier in tiers)
        return game_config.radio.raid_chance_per_hour * best_multiplier

    @staticmethod
    async def check_for_raid(
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        seconds_passed: int,
        rng: ModuleType = random,
    ) -> Incident | None:
        """Roll the beacon: a staffed recruitment broadcast can draw a raider attack.

        Gates mirror incident spawning (presence, population, cap) plus the radio-specific state: recruitment
        mode, a working DJ and a per-vault raider cooldown. Imports are local because incident_spawning reaches
        game_loop_service, which imports this module.
        """
        from sqlalchemy.exc import SQLAlchemyError

        from app.services.combat import incident_spawning
        from app.utils.exceptions import IncidentsDisabledException, ResourceConflictException

        vault = await crud.vault.get_or_none(db_session, id=vault_id, include_deleted=True)
        if vault is None or vault.is_deleted:
            return None
        if vault.radio_mode != "recruitment":
            return None
        if incident_spawning.is_spawning_disabled(vault):
            return None

        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)
        if not radio_rooms:
            return None

        tiers = await RadioService._staffed_radio_tiers(db_session, vault_id, radio_rooms)
        if not tiers:
            return None

        game_state = await crud.game_state_crud.get_by_vault_id(db_session, vault_id)
        presence_window = game_config.incident.spawn_presence_seconds
        if (
            game_state is None
            or game_state.is_paused
            or not game_state.is_user_online()
            or game_state.last_presence_at is None
            or (utcnow() - game_state.last_presence_at).total_seconds() > presence_window
        ):
            return None

        if await crud.dweller.count_living_in_vault(db_session, vault_id) < game_config.incident.min_vault_population:
            return None

        latest_raid = await crud.incident_crud.get_latest_of_type(db_session, vault_id, IncidentType.RAIDER_ATTACK)
        if (
            latest_raid is not None
            and (utcnow() - latest_raid.start_time).total_seconds() < game_config.radio.raid_cooldown_seconds
        ):
            return None

        active_incidents = await crud.incident_crud.get_active_by_vault(db_session, vault_id)
        if incident_spawning.is_at_incident_cap(active_incidents):
            return None

        best_tier = max(tiers)
        risk_per_hour = game_config.radio.raid_chance_per_hour * game_config.radio.get_tier_multiplier(best_tier)
        if rng.random() >= risk_per_hour * (seconds_passed / 3600):
            return None

        difficulty_bonus = (best_tier - 1) * game_config.radio.raid_difficulty_bonus_per_tier
        try:
            incident = await incident_spawning.spawn_incident(
                db_session,
                vault_id,
                IncidentType.RAIDER_ATTACK,
                difficulty_bonus=difficulty_bonus,
            )
        except (IncidentsDisabledException, ResourceConflictException) as e:
            logger.info("Radio raid skipped for vault %s: %s", vault_id, e)
            return None
        except SQLAlchemyError:
            await db_session.rollback()
            logger.exception("Radio raid spawn failed for vault %s", vault_id)
            return None

        if incident is not None:
            logger.info("Radio broadcast drew raiders to vault %s (tier %s)", vault_id, best_tier)
        return incident

    @staticmethod
    async def check_for_recruitment(
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        rng: ModuleType = random,
    ) -> Dweller | None:
        """Check if a new dweller should be recruited via radio."""
        # Get vault
        vault = await crud.vault.get_or_none(db_session, id=vault_id, include_deleted=True)

        if not vault:
            return None

        # Check the cheap mode gate before taking a row lock.
        if vault.radio_mode != "recruitment":
            return None

        # Get radio rooms
        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)

        if not radio_rooms:
            return None

        population = await crud.dweller.count_living_in_vault(db_session, vault_id)
        if crud.vault.population_limit_reached(vault.population_max, population):
            await RadioService._switch_full_vault_to_happiness(db_session, vault, population)
            return None

        # Calculate recruitment rate
        rate = await RadioService.calculate_recruitment_rate(db_session, vault, radio_rooms)

        # Roll for recruitment
        if rng.random() < rate:
            async with db_session.begin_nested() as capacity_check:
                vault, population = await crud.vault.lock_population_for_update(db_session, vault_id)
                if vault.radio_mode != "recruitment" or crud.vault.population_limit_reached(
                    vault.population_max, population
                ):
                    await capacity_check.rollback()
                    return None
            dweller, _ = await RadioService._recruit_dweller(db_session, vault)
            logger.info(
                "Radio recruitment successful: %s %s joined vault %s",
                dweller.first_name,
                dweller.last_name,
                vault_id,
            )
            return dweller

        return None

    @staticmethod
    async def recruit_dweller(
        db_session: AsyncSession,
        vault_id: UUID,
        override: DwellerCreateCommonOverride | None = None,
    ) -> tuple[Dweller, bool]:
        """Recruit a new dweller to the vault.

        Prefers restoring a soft-deleted dweller (reusing S3 assets) when the pool has candidates and config allows;
        falls back to a fresh random dweller when recycling is disabled, empty, or an override was supplied.
        """
        vault, population = await crud.vault.lock_population_for_update(db_session, vault_id)
        if crud.vault.population_limit_reached(vault.population_max, population):
            raise VaultOperationException(detail=RadioService._population_limit_message(vault, population))

        return await RadioService._recruit_dweller(db_session, vault, override)

    @staticmethod
    async def _recruit_dweller(
        db_session: AsyncSession,
        vault: Vault,
        override: DwellerCreateCommonOverride | None = None,
    ) -> tuple[Dweller, bool]:
        """Create or recycle a recruit after the caller has locked and checked capacity."""
        from app.services.dweller_recycling_service import dweller_recycling_service
        from app.services.dweller_service import dweller_service
        from app.utils.exceptions import ResourceConflictException

        vault_id = vault.id
        scenario = vault_scenario_service.get(vault.scenario_key)
        recruit_gender = None
        if scenario is not None and (majority := scenario.majority_gender) is not None:
            minority = GenderEnum.FEMALE if majority is GenderEnum.MALE else GenderEnum.MALE
            recruit_gender = majority if random.randrange(9) < 8 else minority

        recycled = False
        dweller: Dweller | None = None
        best_tier = await RadioService._recruitment_tier(db_session, vault_id)

        # Recycling restores the soft-deleted dweller as-is: race/faction/state_of_being and rarity are preserved,
        # never re-rolled; only the fresh-recruit path applies race_weights and the tier's rarity roll. A
        # caller-supplied override signals intentional customisation, so skip recycling and honour it.
        # Collected templates are excluded: a deleted legendary must not be laundered back at a tier that
        # could not have attracted it.
        if (
            game_config.radio.recycle_enabled
            and override is None
            and random.random() < game_config.radio.recycle_probability
        ):
            candidates = await dweller_recycling_service.get_recyclable_dwellers(
                db_session=db_session,
                gender=recruit_gender,
                exclude_rarity=RarityEnum.LEGENDARY,
                min_age_days=game_config.radio.recycle_min_age_days,
                limit=5,
            )
            if candidates:
                candidate = random.choice(candidates)
                try:
                    dweller = await dweller_recycling_service.recycle_dweller_for_vault(
                        db_session=db_session,
                        dweller_id=candidate.id,
                        target_vault_id=vault_id,
                        reset_stats=True,
                    )
                    recycled = True
                    logger.info(
                        "Radio recycled dweller %s (%s %s) into vault %s",
                        candidate.id,
                        dweller.first_name,
                        dweller.last_name,
                        vault_id,
                    )
                except ResourceConflictException:
                    logger.warning(
                        "Recycling candidate %s was no longer soft-deleted, falling back to create_random",
                        candidate.id,
                    )
                    dweller = None

        if dweller is None:
            if recruit_gender is not None:
                override = (override or DwellerCreateCommonOverride()).model_copy(update={"gender": recruit_gender})
            from app.services.world_event_service import world_event_service

            rarity = pick_recruit_rarity(best_tier)
            week = await world_event_service.active_week(db_session)
            dweller = await dweller_service.create_random_dweller(
                db_session=db_session,
                obj_in=override,
                vault_id=vault_id,
                rarity=rarity,
                race=week.recruit_race if week and random.random() < week.recruit_chance else None,
            )

        logger.info(
            "Radio recruited %s %s into vault %s (recycled=%s)",
            dweller.first_name,
            dweller.last_name,
            vault_id,
            recycled,
        )

        # Notification failures propagate (fail-fast, consistent with reward settlement)
        vault = await crud.vault.get(db_session, vault_id)
        if vault and vault.user_id:
            await notification_service.notify_radio_new_dweller(
                db_session,
                user_id=vault.user_id,
                vault_id=vault_id,
                dweller_name=f"{dweller.first_name} {dweller.last_name or ''}".strip(),
                meta_data={"dweller_id": str(dweller.id), "recycled": recycled},
            )

        return dweller, recycled

    @staticmethod
    async def manual_recruit(
        db_session: AsyncSession,
        vault_id: UUID,
        caps_cost: int | None = None,
        override: DwellerCreateCommonOverride | None = None,
    ) -> tuple[Dweller, bool, int]:
        """Manually recruit a dweller for caps.

        ``caps_cost`` is an internal/test override. When omitted, the price is recomputed after
        ``lock_population_for_update`` returns, from the locked population, so a recruit that committed first
        cannot leave the caller charged a quote that predates the lock.

        Returns:
            The new dweller, whether it was recycled, and the caps actually charged.
        """
        from app.crud import vault as crud_vault
        from app.services.vault_service import vault_service

        vault = await crud_vault.get(db_session, vault_id)

        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)
        if not radio_rooms:
            msg = "No radio room available"
            raise ValidationException(detail=msg)

        radio_room_ids = [room.id for room in radio_rooms]
        assigned_dwellers = await crud.dweller.get_by_room_ids(db_session, vault_id, radio_room_ids)

        if not assigned_dwellers:
            msg = "No residents assigned to radio room"
            raise ValidationException(detail=msg)

        vault, population = await crud.vault.lock_population_for_update(db_session, vault_id)
        if crud.vault.population_limit_reached(vault.population_max, population):
            raise ValidationException(detail=RadioService._population_limit_message(vault, population))

        if caps_cost is None:
            caps_cost = await RadioService.calculate_manual_recruit_price(db_session, vault_id, population=population)

        if vault.bottle_caps < caps_cost:
            msg = f"Insufficient caps ({vault.bottle_caps}/{caps_cost})"
            raise ValidationException(detail=msg)

        await vault_service.withdraw_caps(db_session=db_session, vault_obj=vault, amount=caps_cost, commit=False)

        dweller, recycled = await RadioService._recruit_dweller(db_session, vault, override)

        logger.info(
            "Manual recruitment: %s %s to vault %s for %d caps (recycled=%s)",
            dweller.first_name,
            dweller.last_name,
            vault_id,
            caps_cost,
            recycled,
        )

        return dweller, recycled, caps_cost

    @staticmethod
    async def get_recruitment_stats(
        db_session: AsyncSession,
        vault_id: UUID,
    ) -> dict:
        """Get recruitment statistics for a vault."""
        # Get vault
        vault = await crud.vault.get_or_none(db_session, id=vault_id, include_deleted=True)

        if not vault:
            return {
                "has_radio": False,
                "recruitment_rate": 0.0,
                "rate_per_hour": 0.0,
                "estimated_hours_per_recruit": 0.0,
                "radio_rooms_count": 0,
                "manual_cost_caps": game_config.radio.manual_recruitment_cost,
                "radio_mode": "recruitment",
                "radio_happiness_bonus": 0.0,
                "raid_risk_per_hour": 0.0,
                "rare_chance": 0.0,
                "legendary_chance": 0.0,
                "studio_tier": 0,
            }

        population = await crud.dweller.count_living_in_vault(db_session, vault_id)
        manual_cost_caps = await RadioService.calculate_manual_recruit_price(
            db_session, vault_id, population=population
        )

        # Get radio rooms
        radio_rooms = await RadioService.get_radio_rooms(db_session, vault_id)

        if not radio_rooms:
            return {
                "has_radio": False,
                "recruitment_rate": 0.0,
                "rate_per_hour": 0.0,
                "estimated_hours_per_recruit": 0.0,
                "radio_rooms_count": 0,
                "manual_cost_caps": manual_cost_caps,
                "radio_mode": vault.radio_mode,
                "radio_happiness_bonus": 0.0,
                "raid_risk_per_hour": 0.0,
                "rare_chance": 0.0,
                "legendary_chance": 0.0,
                "studio_tier": 0,
            }

        # Calculate rate (per minute)
        rate_per_minute = await RadioService.calculate_recruitment_rate(db_session, vault, radio_rooms)

        # Convert to hours
        rate_per_hour = rate_per_minute * 60
        hours_per_recruit = 1.0 / rate_per_hour if rate_per_hour > 0 else 0.0

        radio_happiness_bonus = await RadioService.calculate_happiness_rate(db_session, vault, radio_rooms)
        raid_risk_per_hour = await RadioService.calculate_raid_risk(db_session, vault, radio_rooms)
        # The odds the tier actually buys, from the same best-staffed-tier rule the recruit roll uses.
        tiers = await RadioService._staffed_radio_tiers(db_session, vault_id, radio_rooms)
        studio_tier = max(tiers) if tiers else 1
        rare_chance, legendary_chance = game_config.radio.rarity_chances(studio_tier)

        return {
            "has_radio": True,
            "recruitment_rate": rate_per_minute,
            "rate_per_hour": rate_per_hour,
            "estimated_hours_per_recruit": hours_per_recruit,
            "radio_rooms_count": len(radio_rooms),
            "manual_cost_caps": manual_cost_caps,
            "radio_mode": vault.radio_mode,
            "radio_happiness_bonus": radio_happiness_bonus,
            "raid_risk_per_hour": raid_risk_per_hour,
            "rare_chance": rare_chance,
            "legendary_chance": legendary_chance,
            "studio_tier": studio_tier,
        }

    @staticmethod
    async def set_radio_mode(
        db_session: AsyncSession,
        vault: Vault,
        mode: str,
    ) -> str:
        """Set the radio mode for a vault."""
        vault.radio_mode = mode
        db_session.add(vault)
        await db_session.commit()
        return mode


radio_service = RadioService()
