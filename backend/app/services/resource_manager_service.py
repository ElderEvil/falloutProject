"""Enhanced resource management system for vault resources."""

import logging
import math
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RelationshipTypeEnum, RoomTypeEnum, SPECIALEnum
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.core.tick_profiling import tick_phase
from app.crud.relationship import relationship_crud
from app.crud.resource import resource as resource_crud
from app.models import Dweller, Room, Storage, Vault
from app.models.game_state import GameState
from app.options.identity_modifiers import effective_stat, identity_modifiers_for
from app.options.races import DISCOMFORT_EFFECTS, DISCOMFORT_PRODUCTION_FLOOR, discomfort_between
from app.schemas.vault import (
    PrimaryResourceAmounts,
    ResourceProduction,
    ResourceTickEvents,
    VaultUpdate,
)
from app.services.collectible_service import collectible_service
from app.services.game_tick.deprivation import output_multiplier
from app.services.overseer_order_service import StandingOrder, standing_order
from app.services.vault.scenario_service import vault_scenario_service
from app.utils.collectibles import PRODUCTION_PCT
from app.utils.happiness import (
    DwellerSituation,
    advance_happiness,
    contentment_target,
    production_efficiency,
    resource_state_from_ratios,
)
from app.utils.resource_warnings import get_resource_warnings
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

# Medical room production mapping (room name lowercase → product type)
MEDICAL_ROOM_PRODUCTION: dict[str, str] = {
    "medbay": "stimpack",
    "science lab": "radaway",
}


async def load_rival_pairs(db_session: AsyncSession, dweller_ids: set[UUID] | list[UUID]) -> set[frozenset[UUID]]:
    """Rival pairs among the given dwellers, shared by tick and rush production."""
    if not dweller_ids:
        return set()
    return {
        frozenset((relationship.dweller_1_id, relationship.dweller_2_id))
        for relationship in await relationship_crud.get_involving_any(db_session, dweller_ids)
        if relationship.relationship_type == RelationshipTypeEnum.RIVAL
    }


def compute_medical_capacity(rooms: Sequence[Room]) -> dict[str, int]:
    """Compute max stimpack/radaway capacity from Medbay/Science Lab rooms."""
    capacities: dict[str, int] = {"stimpack": 0, "radaway": 0}
    for room in rooms:
        product = MEDICAL_ROOM_PRODUCTION.get(room.name.lower())
        if product and room.capacity is not None:
            capacities[product] += room.capacity
    return capacities


class ResourceManager:
    """Manages vault resource production, consumption, and state."""

    def __init__(self):
        self.logger = logging.getLogger(__name__)

    async def process_vault_resources(
        self, db_session: AsyncSession, vault_id: UUID, seconds_passed: int
    ) -> tuple[VaultUpdate, ResourceTickEvents]:
        """Process resource changes for a vault over the given time period.

        Returns:
            tuple: Updated resource levels and typed tick events.
        """
        # Imported here: happiness reaches this module back through radio → room service → vault economy.
        from app.services.happiness_service import HappinessService

        with tick_phase("resources.load"):
            resource_data = await resource_crud.get_vault_resource_data(db_session, vault_id)

        dweller_ids = {dweller.id for _, dwellers in resource_data.rooms_with_dwellers for dweller in dwellers}
        rival_pairs = await load_rival_pairs(db_session, dweller_ids)

        with tick_phase("resources.calculate"):
            # Read once per window: the set bonus is a vault property, not a per-step one.
            production_multiplier = await collectible_service.bonus_multiplier(
                db_session, vault_id=vault_id, bonus_type=PRODUCTION_PCT
            )
            # One situation per dweller for the whole window: each slice prices the happiness the drift
            # before it would have left, and re-derives the target whenever the stocks change rung, the
            # way live ticks do. A window that fits in a single slice prices the rows' own happiness, so
            # the projection is a provable no-op there — skip the queries on the live path.
            happiness_situations = (
                await HappinessService.get_contentment_situations(db_session, vault_id) if seconds_passed > 60 else None
            )
            resource_update, events = self.calculate_resource_window(
                resource_data.vault,
                resource_data.rooms,
                resource_data.dweller_count,
                resource_data.rooms_with_dwellers,
                seconds_passed,
                state=resource_data.game_state,
                rival_pairs=rival_pairs,
                production_multiplier=production_multiplier,
                happiness_situations=happiness_situations,
                standing=await standing_order(db_session, resource_data.vault),
            )

        # Write medical production to Storage (separate from VaultUpdate)
        # Medical events must reflect the integer, capacity-limited amount that
        # actually reaches storage, rather than the fractional calculated output.
        production = events.production
        medical_production = {
            "stimpack": round(production.stimpack),
            "radaway": round(production.radaway),
        }
        events.production.stimpack = 0
        events.production.radaway = 0
        if resource_data.storage is not None and any(medical_production.values()):
            storage = resource_data.storage
            with tick_phase("resources.medical"):
                # Capacity gates deposits only: losing the producing room drops the cap to 0 but never
                # deletes stock, same as every other storage cap in the game.
                applied = self.apply_room_payout(
                    resource_data.vault,
                    storage,
                    compute_medical_capacity(resource_data.rooms),
                    medical_production,
                )
                for resource_type in ("stimpack", "radaway"):
                    setattr(events.production, resource_type, applied[resource_type])
                resource_crud.save_storage(db_session, storage)

        with tick_phase("resources.finalize"):
            if events.objective_production is not None:
                events.objective_production.stimpack = events.production.stimpack
                events.objective_production.radaway = events.production.radaway
        return resource_update, events

    def calculate_resource_window(
        self,
        vault: Vault,
        rooms: Sequence[Room],
        dweller_count: float,
        rooms_with_dwellers: list[tuple[Room, list[Dweller]]],
        seconds_passed: int,
        *,
        state: GameState | None = None,
        rival_pairs: set[frozenset[UUID]] | None = None,
        production_multiplier: float = 1.0,
        happiness_situations: Mapping[UUID, DwellerSituation] | None = None,
        standing: StandingOrder | None = None,
    ) -> tuple[VaultUpdate, ResourceTickEvents]:
        """Calculate net resource change considering production, consumption, and efficiency.

        ``happiness_situations`` projects each worker's happiness across the window: slice *k* is priced
        at the value *k-1* drift ticks would have left, which is what a live tick reads (resources run
        before the happiness phase). The target is re-derived whenever a slice moves the stock ratios,
        since a vault that refills mid-window stops being short and drifts back up. Omitted, every slice
        prices ``dweller.happiness`` as before.

        ``standing`` applies the Overseer's order only to the slices its window covers, so a long catch-up
        neither backdates a new order nor loses the hours of one that has just lapsed.

        Returns:
            tuple: Updated resource levels and typed tick events.
        """
        # Minute-sized steps use recovered power immediately on the following step.
        # Keep fractions outside the integer wire values, across worker restarts too.
        remainders = dict(state.resource_remainders) if state else {}
        stocks = {key: float(getattr(vault, key)) + remainders.get(key, 0.0) for key in ("power", "food", "water")}
        consumption = dict.fromkeys(stocks, 0.0)
        production = dict.fromkeys((*stocks, "stimpack", "radaway"), 0.0)
        # A step counts as dry when the resource ends it empty: a vault that refills inside the minute was not
        # starving for that minute. Only food and water feed the deprivation ladder.
        dry = dict.fromkeys(("food", "water"), 0)
        scenario = vault_scenario_service.get(vault.scenario_key)
        food_water_multiplier = scenario.food_water_multiplier if scenario else 1.0
        # Only workers the window prices matter; the projection never writes back to the ORM rows.
        projected: dict[UUID, float] = {}
        targets: dict[UUID, float] = {}
        if happiness_situations is not None:
            for _, dwellers in rooms_with_dwellers:
                for dweller in dwellers:
                    situation = happiness_situations.get(dweller.id)
                    if situation is None:
                        continue
                    projected[dweller.id] = dweller.happiness
                    targets[dweller.id] = contentment_target(situation)[0]
        # The rung the targets were built from; a slice that changes it rebuilds them.
        target_state: tuple[str, float] | None = None
        window_start = state.last_tick_time if state is not None else utcnow()
        elapsed = 0
        while elapsed < seconds_passed:
            step = min(60, seconds_passed - elapsed)
            covered = standing is not None and standing.covers(window_start + timedelta(seconds=elapsed))
            order = standing.order if standing is not None and covered else None
            used = self._calculate_consumption(rooms, dweller_count, step)
            if order is not None:
                self.apply_food_water_multiplier(used, order.food_water_use)
            made = self._calculate_production(
                rooms_with_dwellers,
                step,
                stocks["power"],
                rival_pairs=rival_pairs,
                production_multiplier=production_multiplier * (order.production if order is not None else 1.0),
                happiness_by_dweller=projected,
            )
            self.apply_food_water_multiplier(made, food_water_multiplier)
            deprivation_multiplier = output_multiplier(state)
            if deprivation_multiplier != 1.0:
                for key in stocks:
                    made[key] *= deprivation_multiplier
            offline = (
                state is not None
                and (state.last_tick_time + timedelta(seconds=elapsed) - state.last_activity_time).total_seconds() > 600
            )
            for key, stock in stocks.items():
                maximum = getattr(vault, f"{key}_max")
                floor = min(stock, math.ceil(maximum * game_config.resource.offline_reserve_fraction)) if offline else 0
                stocks[key] = max(floor, min(maximum, stock + made[key] - used[key]))
                consumption[key] += used[key]
                if key in dry and stocks[key] <= 0:
                    dry[key] += step
            if happiness_situations is not None:
                # The happiness phase reads the stocks this slice produced, so re-derive the rung first:
                # a vault that refilled inside the window stops being short the moment it does.
                contentment = order.contentment if order is not None else 0.0
                resource_state = resource_state_from_ratios(
                    stocks["power"] / vault.power_max if vault.power_max else 0.0,
                    stocks["food"] / vault.food_max if vault.food_max else 0.0,
                    stocks["water"] / vault.water_max if vault.water_max else 0.0,
                )
                if (resource_state, contentment) != target_state:
                    target_state = (resource_state, contentment)
                    for dweller_id, situation in happiness_situations.items():
                        if dweller_id in targets:
                            targets[dweller_id] = contentment_target(
                                replace(situation, resource_state=resource_state, order_contentment=contentment)
                            )[0]
                # Advance by this slice's share of a minute, so a short tail slice drifts less.
                for dweller_id, happiness in projected.items():
                    projected[dweller_id] = advance_happiness(
                        happiness,
                        targets[dweller_id],
                        step / 60.0,
                        radio_rate=happiness_situations[dweller_id].radio_happiness_rate,
                    )
            for key in production:
                production[key] += made[key]
            elapsed += step
        new_resources = stocks
        if state is not None:
            remainders.update({key: value - round(value) for key, value in stocks.items()})
        objective_production = dict(production)
        for key in stocks:
            counted = production[key] + remainders.get(f"produced_{key}", 0.0)
            objective_production[key] = math.floor(counted + 1e-9)
            remainders[f"produced_{key}"] = max(0.0, counted - objective_production[key])
        if state is not None:
            state.resource_remainders = remainders
        warnings = get_resource_warnings(vault, new_resources)

        self._log_resource_changes(vault, new_resources)

        return (
            VaultUpdate(
                power=round(new_resources["power"]),
                food=round(new_resources["food"]),
                water=round(new_resources["water"]),
            ),
            ResourceTickEvents(
                warnings=warnings,
                production=ResourceProduction(**production),
                objective_production=ResourceProduction(**objective_production),
                consumption=PrimaryResourceAmounts(**consumption),
                dry_seconds=dry,
            ),
        )

    def _calculate_consumption(
        self, rooms: Sequence[Room], dweller_count: float, seconds_passed: int
    ) -> dict[str, float]:
        """Calculate resource consumption for power, food, and water."""
        power_consumption = sum(
            game_config.resource.power_consumption_rate * room.size * room.tier * seconds_passed
            for room in rooms
            if room.size
        )
        food_consumption = dweller_count * game_config.resource.food_consumption_per_dweller * seconds_passed
        water_consumption = dweller_count * game_config.resource.water_consumption_per_dweller * seconds_passed

        return {
            "power": round(power_consumption, 2),
            "food": round(food_consumption, 2),
            "water": round(water_consumption, 2),
        }

    @staticmethod
    def apply_food_water_multiplier(amounts: dict[str, float], multiplier: float) -> None:
        amounts["food"] *= multiplier
        amounts["water"] *= multiplier

    def calculate_room_production(
        self,
        room: Room,
        dwellers: list[Dweller],
        seconds_passed: int,
        *,
        rival_pairs: set[frozenset[UUID]] | None = None,
        production_multiplier: float = 1.0,
        happiness_by_dweller: Mapping[UUID, float] | None = None,
    ) -> dict[str, float]:
        """Return this room's raw production split across resource keys."""
        totals = dict.fromkeys(("power", "food", "water", "stimpack", "radaway"), 0.0)
        if room.ability is None:
            return totals

        # The set bonus is vault-wide, so it scales the room's whole output once, after friction,
        # and never leaks into the rate that _apply_room_production prices per resource.
        production = (
            self._calculate_room_production(room, dwellers, seconds_passed, happiness_by_dweller=happiness_by_dweller)
            * self._friction_multiplier(dwellers, rival_pairs)
            * production_multiplier
        )
        self._apply_room_production(room.name, room.ability, production, totals)
        return totals

    def apply_room_payout(
        self,
        vault: Vault,
        storage: Storage | None,
        medical_capacity: dict[str, int],
        totals: Mapping[str, float | int],
        *,
        dry_run: bool = False,
    ) -> dict[str, int]:
        """Add a room payout to vault/storage stocks, clamped to capacity.

        A cap limits what a payout may add; stock already above a shrunken cap is
        kept, not trimmed. Returns the integer amount that actually landed in each
        resource. With ``dry_run`` the amounts are computed against the same
        capacity rules but the mapped stocks are left untouched, so a quote cannot
        dirty them.
        """
        applied = dict.fromkeys(("power", "food", "water", "stimpack", "radaway"), 0)
        for resource_type in ("power", "food", "water"):
            requested = max(0, round(totals.get(resource_type, 0.0)))
            if requested == 0:
                continue
            previous = getattr(vault, resource_type)
            headroom = max(0, getattr(vault, f"{resource_type}_max") - previous)
            updated = previous + min(requested, headroom)
            applied[resource_type] = updated - previous
            if not dry_run:
                setattr(vault, resource_type, updated)

        if storage is not None:
            for resource_type in ("stimpack", "radaway"):
                requested = max(0, round(totals.get(resource_type, 0.0)))
                if requested == 0:
                    continue
                previous = getattr(storage, resource_type)
                headroom = max(0, medical_capacity.get(resource_type, 0) - previous)
                updated = previous + min(requested, headroom)
                applied[resource_type] = updated - previous
                if not dry_run:
                    setattr(storage, resource_type, updated)

        return applied

    def _calculate_production(
        self,
        rooms_with_dwellers: list[tuple[Room, list[Dweller]]],
        seconds_passed: int,
        current_power: float,
        *,
        rival_pairs: set[frozenset[UUID]] | None = None,
        production_multiplier: float = 1.0,
        happiness_by_dweller: Mapping[UUID, float] | None = None,
    ) -> dict[str, float]:
        """Calculate resource production from all production rooms."""
        production_totals = {"power": 0.0, "food": 0.0, "water": 0.0, "stimpack": 0.0, "radaway": 0.0}

        for room, dwellers in rooms_with_dwellers:
            if room.category != RoomTypeEnum.PRODUCTION or not room.ability or not room.output:
                self.logger.debug(
                    f"Skipping room {room.name}: category={room.category}, ability={room.ability}, output={room.output}"
                )
                continue

            # Power outage effect: Only power generators work when power is 0
            if current_power <= 0 and room.ability != SPECIALEnum.STRENGTH:
                continue

            production = self.calculate_room_production(
                room,
                dwellers,
                seconds_passed,
                rival_pairs=rival_pairs,
                production_multiplier=production_multiplier,
                happiness_by_dweller=happiness_by_dweller,
            )
            for resource_type, amount in production.items():
                production_totals[resource_type] += amount

        return production_totals

    def _calculate_room_production(
        self,
        room: Room,
        dwellers: list[Dweller],
        seconds_passed: int,
        *,
        happiness_by_dweller: Mapping[UUID, float] | None = None,
    ) -> float:
        """Calculate a room's rate-free production from its workers.

        The per-resource rate is applied in ``_apply_room_production`` so a room whose
        output splits across resources (ENDURANCE) prices each share with its own rate
        instead of borrowing the cheapest one.

        Youth posted to a production room are junior workers: they assist at the
        ``junior_worker_output_multiplier`` rate while their apprenticeship trains the
        room's SPECIAL, so a room with a child/teen produces more than adults alone.

        ``happiness_by_dweller`` overrides a worker's happiness for this call, which the offline window
        uses to price a slice at the value the drift would have reached; without it the row's own value
        is used, so the live path is unchanged.
        """
        ability = room.ability
        if ability is None:
            return 0.0

        output = room.output
        if output is None:
            return 0.0

        junior_mult = game_config.resource.junior_worker_output_multiplier

        def contribution(dweller: Dweller) -> float:
            # Each worker contributes their own stats scaled by their own faction perk: a
            # production bonus is personal, so it must not inflate neutral coworkers.
            happiness = (
                dweller.happiness
                if happiness_by_dweller is None
                else happiness_by_dweller.get(dweller.id, dweller.happiness)
            )
            base = (
                effective_stat(dweller, ability.lower())
                * (1 + identity_modifiers_for(dweller).production_pct)
                * production_efficiency(happiness)
            )
            return base if dweller.apprentice_stat is None else base * junior_mult

        ability_sum = sum(contribution(dweller) for dweller in dwellers)
        tier_mult = game_config.resource.get_tier_multiplier(room.tier)
        production = output * ability_sum * tier_mult * seconds_passed

        juniors = sum(1 for dweller in dwellers if dweller.apprentice_stat is not None)
        self.logger.debug(
            f"Room {room.name} producing: output={room.output}, ability_sum={ability_sum}, "
            f"rate-free production={production:.2f} (tier={room.tier}, adults={len(dwellers) - juniors}, "
            f"juniors={juniors})"
        )

        return production

    @staticmethod
    def _friction_multiplier(dwellers: list[Dweller], rival_pairs: set[frozenset[UUID]] | None) -> float:
        """Room output multiplier from coworker discomfort and rival pairs."""
        multiplier = 1.0
        discomforts = [
            discomfort
            for index, first in enumerate(dwellers)
            for second in dwellers[index + 1 :]
            if (discomfort := discomfort_between(first, second))
        ]
        if discomforts:
            worst = max(discomforts, key=lambda item: item.severity.rank)
            multiplier *= DISCOMFORT_EFFECTS[worst.severity].production_multiplier
        if rival_pairs:
            dweller_ids = [dweller.id for dweller in dwellers]
            rival_count = sum(
                1
                for index, first_id in enumerate(dweller_ids)
                for second_id in dweller_ids[index + 1 :]
                if frozenset((first_id, second_id)) in rival_pairs
            )
            if rival_count:
                penalty = game_config.relationship.rival_production_penalty
                multiplier *= max(1 - 2 * penalty, 1 - rival_count * penalty)
        return max(DISCOMFORT_PRODUCTION_FLOOR, multiplier)

    @staticmethod
    def _production_rate_for(resource: str) -> float:
        """Production rate for one resource key, so power is tunable apart from food and water."""
        if resource == "power":
            return game_config.resource.power_production_rate
        if resource in ("stimpack", "radaway"):
            return game_config.resource.medical_production_rate
        return game_config.resource.base_production_rate

    @classmethod
    def _apply_room_production(
        cls, room_name: str, ability: SPECIALEnum, production: float, totals: dict[str, float]
    ) -> None:
        """Apply rate-free production to each produced resource at that resource's own rate."""

        def add(resource: str, amount: float) -> None:
            totals[resource] += amount * cls._production_rate_for(resource)

        match ability:
            case SPECIALEnum.STRENGTH:  # Power plants
                add("power", production)
            case SPECIALEnum.AGILITY:  # Gardens/Diners
                add("food", production)
            case SPECIALEnum.PERCEPTION:  # Water treatment
                add("water", production)
            case SPECIALEnum.INTELLIGENCE:  # Medbay and Science Lab
                product = MEDICAL_ROOM_PRODUCTION.get(room_name.lower())
                if product:
                    add(product, production)
            case SPECIALEnum.ENDURANCE:
                base_resources = ["power", "food", "water"]
                per_share = production / len(base_resources)
                for resource in base_resources:
                    add(resource, per_share)

    def _log_resource_changes(self, vault: Vault, new_resources: dict[str, float]) -> None:
        """Log resource changes for debugging."""
        self.logger.debug(
            f"Vault {vault.id}: Power {vault.power:.0f} -> {new_resources['power']:.0f}, "
            f"Food {vault.food:.0f} -> {new_resources['food']:.0f}, "
            f"Water {vault.water:.0f} -> {new_resources['water']:.0f}"
        )

    @staticmethod
    async def emit_production_events(vault_id: UUID, events: ResourceTickEvents) -> None:
        """Emit one batched objective event after the resource transaction has committed.

        One event per vault (not per resource) removes one handler session, vault
        lock, and objectives query per additional resource.
        """
        production = events.objective_production or events.production
        resources: dict[str, int] = {}
        for resource_type, amount in production.model_dump().items():
            int_amount = int(amount)
            if int_amount > 0:
                resources[resource_type] = int_amount

        if resources:
            await event_bus.emit(
                GameEvent.RESOURCE_COLLECTED,
                vault_id,
                {"resources": resources, "source": "production"},
            )
