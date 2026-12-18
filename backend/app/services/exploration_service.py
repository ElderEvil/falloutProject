"""Exploration service for managing wasteland explorations.

This service provides a clean API for exploration operations and delegates to
the modular exploration system in services/exploration/ modules.
"""

import logging
import math
import operator
import random
from collections.abc import Sequence
from datetime import datetime, timedelta
from uuid import UUID, uuid7

from sqlalchemy import orm
from sqlalchemy.exc import IntegrityError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import DwellerStatusEnum, ExplorationPurpose, ExplorationStatus, TrainingStatus
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud import exploration as crud_exploration
from app.crud import team_crud
from app.crud import training as training_crud
from app.crud import world_location as crud_world_location
from app.crud.dweller import dweller as dweller_crud
from app.crud.storage import storage as crud_storage
from app.crud.vault import vault as vault_crud
from app.crud.vault_slot import vault_slot as vault_slot_crud
from app.models.dweller import Dweller
from app.models.exploration import Exploration
from app.models.storage import Storage
from app.models.team import Team, TeamMember
from app.models.world_location import VaultLocationState, WorldLocation
from app.options.races import can_use_radaway
from app.schemas.dweller import DwellerUpdate
from app.schemas.exploration import ExplorationPartyMemberRead, ExplorationProgress, RoutePreview
from app.schemas.exploration_event import ExplorationEvent, RewardsSchema
from app.services.exploration.coordinator import ERROR_NOT_ACTIVE, exploration_coordinator
from app.services.exploration.event_generator import event_generator
from app.services.exploration.event_service import event_service
from app.services.exploration.locking import lock_exploration_with_vault_claim
from app.services.exploration.loot_calculator import loot_calculator
from app.services.map import discovery
from app.services.user_service import user_service
from app.services.world_snapshot_service import world_snapshot_service
from app.utils import road_routes, world_terrain
from app.utils.collectibles import collectible_for_location, salvage_ready
from app.utils.combat import total_combat_power
from app.utils.dweller_availability import DwellerAction, availability_error
from app.utils.encounter import band_damage, profile_for
from app.utils.exceptions import ResourceNotFoundException, ValidationException, ensure_found
from app.utils.place_groups import effective_place_group, location_xp_for, trade_entry, trade_terms
from app.utils.place_loot import loot_table
from app.utils.serialize import serialize_naive_utc_datetime, serialize_optional_utc_datetime
from app.utils.time import as_utc, utcnow
from app.utils.vault_slots import all_slot_coords, slot_coords

logger = logging.getLogger(__name__)


def dispatch_travel_hours(distance: float) -> int:
    """Whole-hour travel time for a dispatch to a map point (issue 772).

    Travel is quantized to whole hours: the base travel time plus a per-unit
    distance cost, rounded up, and clamped to the exploration duration bounds.
    """
    cfg = game_config.exploration.dispatch
    total_hours = cfg.base_travel_hours + cfg.travel_hours_per_unit * distance
    return max(1, min(24, math.ceil(total_hours)))


def _to_exploration_party_member_read(
    member: TeamMember, exploration_id: UUID, vault_id: UUID
) -> ExplorationPartyMemberRead:
    """Map a dispatch team member into the exploration wire contract (exploration/vault come from the run)."""
    slot_number = member.slot_number
    if slot_number is None:
        raise ValidationException("Exploration team member is missing a slot number")
    return ExplorationPartyMemberRead(
        id=member.id,
        exploration_id=exploration_id,
        vault_id=vault_id,
        dweller_id=member.dweller_id,
        slot_number=slot_number,
        status=member.status,
        created_at=serialize_optional_utc_datetime(member.created_at),
        updated_at=serialize_optional_utc_datetime(member.updated_at),
    )


class ExplorationService:
    async def list_for_vault(
        self, db_session: AsyncSession, vault_id: UUID, *, active_only: bool = True
    ) -> Sequence[Exploration]:
        return await crud_exploration.get_by_vault(db_session, vault_id=vault_id, active_only=active_only)

    async def get_exploration(self, db_session: AsyncSession, exploration_id: UUID) -> Exploration:
        return await crud_exploration.get(db_session, exploration_id)

    """Exploration service for managing wasteland explorations.

    This class provides a unified API for exploration operations and delegates
    to the modular exploration system in services/exploration/.
    """

    def generate_event(self, exploration: Exploration) -> ExplorationEvent | None:
        """Generate a random wasteland event."""
        return event_generator.generate_event(exploration)

    async def get_party(
        self, db_session: AsyncSession, vault_id: UUID, exploration_id: UUID
    ) -> list[ExplorationPartyMemberRead]:
        """Read the slot-ordered party for a run belonging to the requested vault."""
        exploration = await crud_exploration.get(db_session, exploration_id)
        if exploration.vault_id != vault_id:
            raise ResourceNotFoundException(Exploration, identifier=exploration_id)
        members = await team_crud.get_exploration_team_members(db_session, exploration_id)
        return [_to_exploration_party_member_read(member, exploration_id, vault_id) for member in members]

    async def process_event(self, db_session: AsyncSession, exploration: Exploration) -> Exploration:
        """Process and add a generated event to an exploration."""
        return await event_service.process_event(db_session, exploration)

    async def start_return(
        self, db_session: AsyncSession, exploration_id: UUID, *, recalled: bool = False
    ) -> Exploration:
        """Send a dweller home; rewards and loot wait until the return leg finishes."""
        return await exploration_coordinator.start_return(db_session, exploration_id, recalled=recalled)

    async def finalize_return(self, db_session: AsyncSession, exploration_id: UUID) -> RewardsSchema:
        """Finalize an exploration whose dweller has arrived home."""
        return await exploration_coordinator.finalize_return(db_session, exploration_id)

    async def send_dweller(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        dweller_id: UUID,
        duration: int,
        stimpaks: int = 0,
        radaways: int = 0,
        heading_degrees: float | None = None,
    ) -> Exploration:
        """Send a dweller into wasteland exploration.

        `heading_degrees` (0=N, 90=E) starts a spatial roam; None keeps legacy free-roam.
        ValueError if already exploring or lacking the requested supplies.
        """
        existing = await crud_exploration.get_by_dweller(db_session, dweller_id=dweller_id)
        if existing:
            msg = "Dweller is already on an exploration"
            raise ValidationException(detail=msg)

        # Validate that stimpaks and radaways are non-negative
        if stimpaks < 0:
            msg = f"Stimpaks cannot be negative. Provided: {stimpaks}"
            raise ValidationException(detail=msg)
        if radaways < 0:
            msg = f"Radaways cannot be negative. Provided: {radaways}"
            raise ValidationException(detail=msg)

        # Resolve origin/world before staging: snapshot generation commits, so resolving later would split the
        # departure transaction.
        exploration_id = uuid7()
        origin: tuple[float, float] | None = await self._vault_origin(db_session, vault_id)
        world_version: int | None = None
        route: list[list[float]] | None = None
        roads: dict | None = None
        if heading_degrees is not None and not 0 <= heading_degrees < 360:
            raise ValidationException(detail="heading_degrees must be in [0, 360)")
        if origin is not None:
            snapshot = await world_snapshot_service.get_or_generate(db_session)
            world_version = snapshot.generator_version
            if heading_degrees is None:
                heading_degrees = self.choose_heading(snapshot, origin, duration, seed=exploration_id)
            route = await self._plan_roam(db_session, vault_id, snapshot, origin, heading_degrees, duration / 2)
            roads = snapshot.roads
        elif heading_degrees is not None:
            raise ValidationException(detail="Vault has no map placement; cannot depart spatially")

        # Check vault storage first, then fall back to dweller inventory
        storage = await crud_storage.get_by_vault_for_update(db_session, vault_id)
        vault_stimpaks = storage.stimpack if storage else 0
        vault_radaways = storage.radaway if storage else 0

        # Get total available (vault + dweller)
        dweller = await dweller_crud.get(db_session, dweller_id)
        if dweller.vault_id != vault_id:
            raise ValidationException(detail="Dweller does not belong to this vault")
        if radaways > 0 and not can_use_radaway(dweller):
            raise ValidationException(detail="This dweller cannot carry RadAway")
        reason = availability_error(dweller, action=DwellerAction.EXPLORE, require_healthy=True)
        if reason is not None:
            raise ValidationException(detail=reason)
        dweller_stimpaks = dweller.stimpack or 0
        dweller_radaways = dweller.radaway or 0
        total_stimpaks = vault_stimpaks + dweller_stimpaks
        total_radaways = vault_radaways + dweller_radaways

        shortfall = self._supply_shortfall(total_stimpaks, total_radaways, stimpaks, radaways)
        if shortfall is not None:
            raise ValidationException(detail=shortfall)

        # Departure and room removal commit together so a failed dispatch never leaves the dweller unassigned.
        # Leaving also ends active training, staged without committing so dispatch stays atomic.
        active_training = await training_crud.training.get_active_by_dweller(db_session, dweller_id)
        if active_training is not None:
            active_training.status = TrainingStatus.CANCELLED
            active_training.completed_at = utcnow()
            db_session.add(active_training)

        # Calculate how much to take from vault vs dweller
        stimpaks_from_vault = min(stimpaks, vault_stimpaks)
        stimpaks_from_dweller = stimpaks - stimpaks_from_vault

        radaways_from_vault = min(radaways, vault_radaways)
        radaways_from_dweller = radaways - radaways_from_vault

        # Deduct from vault storage
        self._deduct_storage_supplies(db_session, storage, stimpaks_from_vault, radaways_from_vault)

        # Deduct from dweller inventory
        if stimpaks_from_dweller > 0 or radaways_from_dweller > 0:
            new_dweller_stimpaks = (dweller.stimpack or 0) - stimpaks_from_dweller
            new_dweller_radaways = (dweller.radaway or 0) - radaways_from_dweller
            await dweller_crud.update(
                db_session,
                dweller_id,
                obj_in={"stimpack": new_dweller_stimpaks, "radaway": new_dweller_radaways},
                commit=False,
            )

        start_time = utcnow()
        exploration = Exploration(
            id=exploration_id,
            vault_id=vault_id,
            dweller_id=dweller_id,
            duration=duration,
            stimpaks=stimpaks,
            radaways=radaways,
            start_time=start_time,
            status=ExplorationStatus.ACTIVE,
        )
        self._stage_special_snapshot(exploration, dweller)
        self._init_spatial_movement(exploration, origin, heading_degrees, world_version, start_time)
        self._set_route(exploration, route, roads)
        return await self._persist_departure_transaction(
            db_session, vault_id=vault_id, dwellers=[dweller], exploration=exploration
        )

    @staticmethod
    def _stage_special_snapshot(exploration: Exploration, dweller: Dweller) -> None:
        """Copy a departing dweller's SPECIAL values onto the run.

        Shared by roam and dispatch so a new SPECIAL stat is staged in one place.
        """
        exploration.dweller_strength = dweller.strength
        exploration.dweller_perception = dweller.perception
        exploration.dweller_endurance = dweller.endurance
        exploration.dweller_charisma = dweller.charisma
        exploration.dweller_intelligence = dweller.intelligence
        exploration.dweller_agility = dweller.agility
        exploration.dweller_luck = dweller.luck

    @staticmethod
    def _init_spatial_movement(
        exploration: Exploration,
        origin: tuple[float, float] | None,
        heading_degrees: float | None,
        world_version: int | None,
        start_time: datetime,
    ) -> None:
        """Stage movement fields on a departure; legacy runs keep every column NULL."""
        exploration.world_version = world_version
        exploration.origin_x = origin[0] if origin else None
        exploration.origin_y = origin[1] if origin else None
        exploration.heading_degrees = heading_degrees
        exploration.pos_x = origin[0] if origin else None
        exploration.pos_y = origin[1] if origin else None
        exploration.trail = (
            [{"x": origin[0], "y": origin[1], "t": serialize_naive_utc_datetime(start_time)}] if origin else []
        )
        exploration.position_as_of = start_time if origin else None

    @staticmethod
    def _deduct_storage_supplies(
        db_session: AsyncSession, storage: Storage | None, stimpaks: int, radaways: int
    ) -> None:
        if storage is not None and (stimpaks or radaways):
            storage.stimpack = (storage.stimpack or 0) - stimpaks
            storage.radaway = (storage.radaway or 0) - radaways
            db_session.add(storage)

    async def _persist_departure_transaction(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        dwellers: Sequence[Dweller],
        exploration: Exploration,
    ) -> Exploration:
        """Shared departure tail: clear rooms, mark EXPLORING, commit, record statistic.

        Caller stages the exploration (and any team roster) first; this commits everything once.
        """
        # Room clearing goes through CRUD: direct assignment trips the ORM type contract.
        for dweller in dwellers:
            await dweller_crud.update(db_session, dweller.id, {"room_id": None}, commit=False)
        db_session.add(exploration)

        for dweller in dwellers:
            await dweller_crud.update(
                db_session,
                dweller.id,
                DwellerUpdate(status=DwellerStatusEnum.EXPLORING),
                commit=False,
            )

        await db_session.commit()
        await db_session.refresh(exploration)
        await user_service.record_vault_statistic(db_session, vault_id, "total_explorations")
        await event_bus.emit(
            GameEvent.DWELLER_DEPARTED,
            vault_id,
            {"dweller_ids": [str(dweller.id) for dweller in dwellers]},
        )
        return exploration

    async def _vault_origin(self, db_session: AsyncSession, vault_id: UUID) -> tuple[float, float] | None:
        """Travel origin: the vault's slot placement, or None when the vault has no slot.

        No fallback to map centre: slotless vaults are grandfathered but cannot start new spatial runs or dispatches.
        """
        slot = await vault_slot_crud.get_by_vault(db_session, vault_id)
        return slot_coords(slot.slot_index) if slot is not None else None

    async def depart(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        dweller_ids: list[UUID],
        target_location_id: UUID | None = None,
        duration: int = 4,
        stimpaks: int = 0,
        radaways: int = 0,
        heading_degrees: float | None = None,
    ) -> Exploration:
        """The single departure entry point: roam (no target) or clear (target).

        Roster and target validation live here so every caller shares one rule set;
        the roam and clear resolution engines stay separate.
        """
        if not dweller_ids:
            raise ValidationException("Provide at least one dweller")
        if target_location_id is None:
            if len(dweller_ids) != 1:
                raise ValidationException("Roaming runs send exactly one dweller")
            try:
                return await self.send_dweller(
                    db_session,
                    vault_id=vault_id,
                    dweller_id=dweller_ids[0],
                    duration=duration,
                    stimpaks=stimpaks,
                    radaways=radaways,
                    heading_degrees=heading_degrees,
                )
            except ValueError as e:
                raise ValidationException(str(e)) from e
        return await self.dispatch(
            db_session,
            vault_id=vault_id,
            dweller_ids=dweller_ids,
            location_id=target_location_id,
            stimpaks=stimpaks,
            radaways=radaways,
        )

    async def dispatch(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        dweller_ids: list[UUID],
        location_id: UUID,
        stimpaks: int = 0,
        radaways: int = 0,
        purpose: ExplorationPurpose = ExplorationPurpose.CLEAR,
    ) -> Exploration:
        """Send a party to a specific map point: clear a site, or trade with a settlement.

        Travels whole hours by distance from the vault slot, suppresses random events, resolves once on
        arrival. No leader: dweller_ids[0] only anchors the non-nullable Exploration.dweller_id FK. A trade
        run shares this whole tail and pays a flat caps fee inside the departure transaction.
        """
        max_party_size = game_config.exploration.dispatch.max_party_size
        if not dweller_ids:
            raise ValidationException("Party must include at least one dweller")
        if len(set(dweller_ids)) != len(dweller_ids):
            raise ValidationException("Choose each dweller only once")
        if len(dweller_ids) > max_party_size:
            raise ValidationException(f"Party size must be 1-{max_party_size}")

        in_progress = await crud_exploration.get_in_progress_for_dwellers(db_session, dweller_ids)
        if in_progress:
            raise ValidationException("Dweller is already on an exploration")

        dwellers: list[Dweller] = []
        for dweller_id in dweller_ids:
            dweller = ensure_found(
                await dweller_crud.get_with_equipment(db_session, dweller_id),
                Dweller,
                identifier=dweller_id,
            )
            if dweller.vault_id != vault_id:
                raise ValidationException("Dweller does not belong to this vault")
            reason = availability_error(dweller, action=DwellerAction.EXPLORE, require_healthy=True)
            if reason is not None:
                raise ValidationException(reason)
            dwellers.append(dweller)

        pair = await crud_world_location.get_state_with_location(db_session, vault_id, location_id)
        pair = ensure_found(pair, WorldLocation, identifier=location_id)
        location, state = pair

        group = effective_place_group(location.group_key, location.kind)
        fee = 0
        if purpose == ExplorationPurpose.TRADE:
            fee = await self._require_trade(db_session, vault_id, location, state, group)
        elif group is not None and group.get("clearable"):
            await self._require_clearable(db_session, vault_id, location_id, state, group)
        else:
            entry = collectible_for_location(location.name, action="salvage")
            if (
                group is None
                or not game_config.features.collectibles
                or entry is None
                or not salvage_ready(searched_at=state.searched_at)
            ):
                raise ValidationException("This location cannot be cleared")
            if len(dweller_ids) != 1:
                raise ValidationException("Salvage needs exactly one dweller")

        if not await crud_world_location.is_location_unlocked(db_session, vault_id, location_id):
            raise ValidationException("This location is not known to the vault")

        origin = await self._vault_origin(db_session, vault_id)
        if origin is None:
            raise ValidationException("Vault has no map placement; cannot dispatch")
        tier = self._clear_tier(state)
        difficulty: int | None = None
        if purpose == ExplorationPurpose.CLEAR and group is not None and group.get("clearable"):
            difficulty = self._difficulty(group, tier)
            required = profile_for(difficulty).min_party
            if len(dweller_ids) < required:
                raise ValidationException(f"This site needs at least {required} dwellers")
        if stimpaks < 0 or radaways < 0:
            raise ValidationException("Supplies cannot be negative")
        storage = await crud_storage.get_by_vault(db_session, vault_id)
        self._require_supplies(storage, stimpaks, radaways)
        # Snapshot generation commits on row creation; resolve it before staging the storage deduction so supplies,
        # team, and exploration persist in the single departure commit (staging first could strand it).
        snapshot = await world_snapshot_service.get_or_generate(db_session)
        route, distance = await self._plan_leg(
            db_session, vault_id, snapshot, origin, (location.coord_x, location.coord_y)
        )
        duration = dispatch_travel_hours(distance)
        # One lock order, vault then storage. Settling a return claims the vault and only later takes the
        # storage row while moving loot, so a departure that locked storage first could wait on that return
        # in the opposite order and be aborted by Postgres as a deadlock.
        if fee:
            await self._charge_shopping_fee(db_session, vault_id, fee, location=location, state=state, group=group)
        # The snapshot commit can stale the pre-read: re-read under FOR UPDATE so a supply spend committed in the
        # window is not overwritten. The row lock holds until the departure commit, keeping re-check and deduction
        # atomic.
        storage = await crud_storage.get_by_vault_for_update(db_session, vault_id)
        if storage is not None:
            await db_session.refresh(storage)
        self._require_supplies(storage, stimpaks, radaways)
        self._deduct_storage_supplies(db_session, storage, stimpaks, radaways)
        encounter_snapshot: dict | None = None
        if difficulty is not None and group is not None:
            locked = await dweller_crud.get_many_for_update(db_session, dweller_ids)
            if len(locked) != len(dweller_ids):
                raise ValidationException("A selected dweller is no longer available")
            by_id = {member.id: member for member in locked}
            dwellers = []
            for dweller_id in dweller_ids:
                member = by_id[dweller_id]
                reason = availability_error(member, action=DwellerAction.EXPLORE, require_healthy=True)
                if reason is not None:
                    raise ValidationException(reason)
                dwellers.append(member)
            encounter_snapshot = self._encounter_snapshot(dwellers, group, tier, difficulty)
        anchor = dwellers[0]

        exploration = Exploration(
            vault_id=vault_id,
            dweller_id=anchor.id,
            duration=duration,
            stimpaks=stimpaks,
            radaways=radaways,
            target_location_id=location_id,
            purpose=purpose,
            clear_tier=tier if purpose == ExplorationPurpose.CLEAR else None,
            encounter_snapshot=encounter_snapshot,
            start_time=utcnow(),
            status=ExplorationStatus.ACTIVE,
        )
        self._stage_special_snapshot(exploration, anchor)
        self._init_spatial_movement(
            exploration,
            origin,
            world_terrain.heading_to(origin, (location.coord_x, location.coord_y)),
            snapshot.generator_version,
            exploration.start_time,
        )
        self._set_route(exploration, route, snapshot.roads)
        db_session.add(exploration)
        try:
            await db_session.flush()
        except IntegrityError:
            # The partial unique index catches a race the pre-check above cannot see.
            await db_session.rollback()
            raise ValidationException("A party is already on its way to this location") from None

        team = Team(vault_id=vault_id, exploration_id=exploration.id)
        team.members = []
        db_session.add(team)
        await db_session.flush()
        for slot, dweller in enumerate(dwellers, start=1):
            db_session.add(TeamMember(team_id=team.id, dweller_id=dweller.id, slot_number=slot, status="assigned"))
        exploration.team_id = team.id
        try:
            return await self._persist_departure_transaction(
                db_session, vault_id=vault_id, dwellers=dwellers, exploration=exploration
            )
        except IntegrityError:
            # The partial unique index catches a race the pre-check above cannot see.
            await db_session.rollback()
            raise ValidationException("A party is already on its way to this location") from None

    async def redirect(
        self,
        db_session: AsyncSession,
        exploration_id: UUID,
        *,
        location_id: UUID | None = None,
        heading_degrees: float | None = None,
    ) -> Exploration:
        """Steer a solo explorer under way: toward a known clearable map point, or a roamer onto a new heading.

        A point turns the run into a targeted dispatch from where the dweller stands (issue 1840): a new leg,
        the encounter frozen now, random events off, loot in the pack kept. A heading keeps a roam roaming on
        the same deadline. Redirects are unlimited. The way home is a straight line from wherever the run
        turns back, not a retrace through the turns.
        """
        if (location_id is None) == (heading_degrees is None):
            raise ValidationException("Redirect to either a location or a heading")
        exploration = await lock_exploration_with_vault_claim(db_session, exploration_id)
        if not exploration.is_active() or exploration.heading_degrees is None:
            raise ValidationException("Only an explorer under way can be redirected")
        if exploration.team_id is not None:
            team = await team_crud.get_exploration_team(db_session, exploration.id)
            if team is not None and len(team.members) > 1:
                raise ValidationException("A party cannot be redirected yet")
        if exploration.paused_at is not None:
            raise ValidationException(
                "Answer the tollbooth first" if exploration.pending_toll else "Finish the expedition site first"
            )
        now = utcnow()
        await self._settle_movement(db_session, exploration, now)
        if not exploration.is_active():
            await db_session.commit()
            raise ValidationException("The explorer has already turned for home")
        if exploration.pending_toll is not None:
            # Walking up to now reached a tollbooth: keep the stop, and let the player answer it first.
            await db_session.commit()
            raise ValidationException("Answer the tollbooth first")
        if exploration.is_dispatch_run() and await self.has_arrived(db_session, exploration):
            raise ValidationException("The explorer has already arrived")
        turn = self._position(exploration)
        if location_id is None:
            await self._steer(db_session, exploration, turn, heading_degrees, now)
        else:
            await self._retarget(db_session, exploration, turn, location_id, now)
        db_session.add(exploration)
        await db_session.commit()
        await db_session.refresh(exploration)
        return exploration

    async def _retarget(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        turn: tuple[float, float],
        location_id: UUID,
        now: datetime,
    ) -> None:
        """Stage a new leg from where the explorer stands to a known clearable point (caller commits)."""
        if location_id == exploration.target_location_id:
            raise ValidationException("The explorer is already heading there")
        vault_id = exploration.vault_id
        # Fog first: an undiscovered point must not reveal whether it could be cleared.
        if not await crud_world_location.is_location_unlocked(db_session, vault_id, location_id):
            raise ValidationException("This location is not known to the vault")
        location, state = ensure_found(
            await crud_world_location.get_state_with_location(db_session, vault_id, location_id),
            WorldLocation,
            identifier=location_id,
        )
        group = effective_place_group(location.group_key, location.kind)
        if group is None or not group.get("clearable"):
            raise ValidationException("This location cannot be cleared")
        await self._require_clearable(db_session, vault_id, location_id, state, group)
        tier = self._clear_tier(state)
        difficulty = self._difficulty(group, tier)
        if (required := profile_for(difficulty).min_party) > 1:
            raise ValidationException(f"This site needs at least {required} dwellers")
        dweller = ensure_found(
            await dweller_crud.get_with_equipment(db_session, exploration.dweller_id),
            Dweller,
            identifier=exploration.dweller_id,
        )
        target = (location.coord_x, location.coord_y)
        snapshot = await self._routing_snapshot(db_session, exploration)
        route, distance = await self._plan_leg(db_session, vault_id, snapshot, turn, target)
        duration = math.ceil(exploration.elapsed_time_seconds() / 3600) + dispatch_travel_hours(distance)
        if duration > 24:
            raise ValidationException(f"{location.name} is too far to reach on this trip")
        exploration.target_location_id = location_id
        exploration.purpose = ExplorationPurpose.CLEAR
        exploration.clear_tier = tier
        exploration.encounter_snapshot = self._encounter_snapshot([dweller], group, tier, difficulty)
        exploration.duration = duration
        exploration.heading_degrees = world_terrain.heading_to(turn, target)
        self._set_route(exploration, route, snapshot.roads if snapshot is not None else None)
        self._append_trail(exploration, turn[0], turn[1], now)
        exploration.trail[-1]["redirect"] = True
        # A run redirected before keeps its one-member team.
        team = None if exploration.team_id is not None else Team(vault_id=vault_id, exploration_id=exploration.id)
        if team is not None:
            db_session.add(team)
        try:
            await db_session.flush()
        except IntegrityError:
            # The partial unique index catches a race the pre-check above cannot see.
            await db_session.rollback()
            raise ValidationException("A party is already on its way to this location") from None
        if team is not None:
            db_session.add(TeamMember(team_id=team.id, dweller_id=dweller.id, slot_number=1, status="assigned"))
            exploration.team_id = team.id

    async def _steer(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        turn: tuple[float, float],
        heading_degrees: float | None,
        now: datetime,
    ) -> None:
        """Stage a roam's turn onto a new heading from where the dweller stands; the deadline stays (caller commits)."""
        if exploration.is_dispatch_run():
            raise ValidationException("An explorer bound for a location can only be sent to another location")
        if heading_degrees is None or not 0 <= heading_degrees < 360:
            raise ValidationException(detail="heading_degrees must be in [0, 360)")
        snapshot = await self._load_snapshot(db_session, exploration)
        # The terrain march accumulates float error: a clear unit can measure 0.999999999999999.
        if self._clear_distance(snapshot, turn, heading_degrees, 1.0) < 1.0 - 1e-6:
            raise ValidationException("That way is blocked")
        exploration.heading_degrees = heading_degrees
        outbound_left = exploration.start_time + timedelta(hours=exploration.duration / 2) - now
        routing = await self._routing_snapshot(db_session, exploration)
        route = await self._plan_roam(
            db_session,
            exploration.vault_id,
            routing,
            turn,
            heading_degrees,
            max(0.0, outbound_left.total_seconds() / 3600),
        )
        self._set_route(exploration, route, routing.roads if routing is not None else None)
        self._append_trail(exploration, turn[0], turn[1], now)
        exploration.trail[-1]["redirect"] = True

    async def preview_route(
        self, db_session: AsyncSession, vault_id: UUID, location_id: UUID, exploration_id: UUID | None = None
    ) -> RoutePreview:
        """How a dispatch from the vault, or a redirect of a run under way, would reach a known place."""
        if not await crud_world_location.is_location_unlocked(db_session, vault_id, location_id):
            raise ValidationException("This location is not known to the vault")
        location = ensure_found(
            await crud_world_location.get_registry(db_session, location_id), WorldLocation, identifier=location_id
        )
        if exploration_id is None:
            start = await self._vault_origin(db_session, vault_id)
            if start is None:
                raise ValidationException("Vault has no map placement; cannot dispatch")
            snapshot = await world_snapshot_service.get_or_generate(db_session)
        else:
            exploration = await crud_exploration.get(db_session, exploration_id)
            if exploration.vault_id != vault_id:
                raise ResourceNotFoundException(Exploration, identifier=exploration_id)
            if not exploration.is_active() or exploration.pos_x is None or exploration.pos_y is None:
                raise ValidationException("Only an explorer under way can be redirected")
            # A redirect settles movement to now first; project the same way on a detached copy, so this read
            # starts where the explorer stands without writing anything.
            db_session.expunge(exploration)
            await self._settle_movement(db_session, exploration, utcnow())
            start = self._position(exploration)
            snapshot = await self._routing_snapshot(db_session, exploration)
        goal = (location.coord_x, location.coord_y)
        route, distance = await self._plan_leg(db_session, vault_id, snapshot, start, goal)
        points = [[x, y] for x, y, _ in route] if route else [list(start), list(goal)]
        explored, tiles = await discovery.vault_explored(db_session, vault_id)
        booths = road_routes.on_route(await discovery.visible_tollbooths(db_session, explored, tiles), route)
        return RoutePreview(
            points=points,
            hours=dispatch_travel_hours(distance),
            on_road=route is not None,
            tollbooths=[booth.id for booth in booths],
            toll=sum(game_config.exploration.road_tolls[booth.tier - 1] for booth in booths),
        )

    @staticmethod
    async def _routing_snapshot(db_session: AsyncSession, exploration: Exploration):
        """The snapshot, with roads, to route a run under way through; None once the world has moved on.

        Routed legs skip the terrain march, so a run may only follow roads of the world version it departed in.
        """
        snapshot = await world_snapshot_service.get_or_generate(db_session)
        return snapshot if snapshot.generator_version == exploration.world_version else None

    async def _plan_leg(
        self, db_session: AsyncSession, vault_id: UUID, snapshot, start: tuple[float, float], goal: tuple[float, float]
    ) -> tuple[list[list[float]] | None, float]:
        """A leg's path over the vault's found roads and its walking-equivalent distance; None walks straight."""
        if snapshot is None:
            return None, math.dist(start, goal)
        explored, tiles = await discovery.vault_explored(db_session, vault_id)
        planned = road_routes.plan(snapshot, snapshot.roads, explored, tiles, start, goal)
        if planned is None or len(planned[0]) == 2:
            return None, math.dist(start, goal)
        path, distance = planned
        return road_routes.timed(path, game_config.exploration.dispatch.travel_hours_per_unit), distance

    async def _plan_roam(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        snapshot,
        start: tuple[float, float],
        heading: float,
        hours: float,
    ) -> list[list[float]] | None:
        """A roam's path over found roads for *hours* of walking out along *heading*; None walks straight."""
        if snapshot is None:
            return None
        explored, tiles = await discovery.vault_explored(db_session, vault_id)
        path = road_routes.roam(snapshot, snapshot.roads, explored, tiles, start, heading, self._speed() * hours)
        return None if path is None else road_routes.timed(path, game_config.exploration.dispatch.travel_hours_per_unit)

    async def _require_clearable(
        self, db_session: AsyncSession, vault_id: UUID, location_id: UUID, state: VaultLocationState, group: dict
    ) -> None:
        """A clearable point takes a party now: not cleared, nobody en route, something to loot."""
        if not state.is_dispatchable(utcnow()):
            raise ValidationException("This location is currently cleared")
        if await crud_exploration.has_active_dispatch_to(db_session, vault_id=vault_id, location_id=location_id):
            raise ValidationException("A party is already on its way to this location")
        self._require_rollable_loot(group)

    @staticmethod
    def _clear_tier(state: VaultLocationState) -> int:
        return min(state.clear_count, game_config.exploration.dispatch.escalation_cap)

    @staticmethod
    def _difficulty(group: dict, tier: int) -> int:
        return min(5, (group.get("base_difficulty") or 1) + tier)

    @staticmethod
    def _encounter_snapshot(dwellers: list[Dweller], group: dict, tier: int, difficulty: int) -> dict:
        """The danger the party will face on arrival, frozen at departure (or at a redirect)."""
        profile = profile_for(difficulty)
        party_power = total_combat_power(dwellers)
        band = profile.band(party_power)
        return {
            "rules_version": 1,
            "danger": profile.danger,
            "min_party": profile.min_party,
            "ref_level": profile.ref_level,
            "required_power": profile.required_power,
            "complete_power": profile.complete_power,
            "party_power": party_power,
            "band": band.value,
            "lethal": tier >= game_config.exploration.dispatch.lethal_tier,
            "damage": {str(d.id): band_damage(d.max_health, band) for d in dwellers},
            "loot_table": group.get("loot_table"),
            "reclear_hours": group.get("reclear_hours"),
            "location_xp": location_xp_for(group, tier),
        }

    async def _require_trade(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        location: WorldLocation,
        state: VaultLocationState,
        group: dict | None,
    ) -> int:
        """Refuse a shopping trip the map would not offer, else return its fee.

        The unfinished-dispatch check is what keeps a settlement busy through the return leg: the partial
        unique index only sees ACTIVE runs. Knowledge of the place is checked later, by the shared tail.
        """
        fee, _cooldown = trade_terms(group)
        if fee == 0 or trade_entry(location.name) is None:
            raise ValidationException("Nothing to trade here")
        if await crud_exploration.has_unfinished_dispatch_to(db_session, vault_id=vault_id, location_id=location.id):
            raise ValidationException("A party is already on its way to this location")
        now = utcnow()
        if state.shopping_available_at is not None and now < state.shopping_available_at:
            raise ValidationException("This settlement has no shopping trip ready yet")
        return fee

    async def _charge_shopping_fee(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        fee: int,
        *,
        location: WorldLocation,
        state: VaultLocationState,
        group: dict | None,
    ) -> None:
        """Re-check eligibility and debit the fee under the vault row lock.

        Snapshot generation commits between the pre-check and here, and a recalled trip stamps no
        cooldown, so two parties could otherwise work one settlement. Any later failure rolls the debit back.
        """
        vault = await vault_crud.lock_for_update(db_session, vault_id)
        await db_session.refresh(state)
        await self._require_trade(db_session, vault_id, location, state, group)
        if vault.bottle_caps < fee:
            raise ValidationException(f"A shopping trip costs {fee} caps; the vault holds {vault.bottle_caps}")
        vault.bottle_caps -= fee
        db_session.add(vault)

    @staticmethod
    def _supply_shortfall(available_stimpaks: int, available_radaways: int, stimpaks: int, radaways: int) -> str | None:
        """The message for the first requested supply the stock cannot cover, else None.

        Shared by roam (vault + dweller carry) and dispatch (vault only) so the
        availability messages have a single source; the caller picks the exception type.
        """
        if stimpaks > available_stimpaks:
            return f"Total available stimpaks: {available_stimpaks}"
        if radaways > available_radaways:
            return f"Total available radaways: {available_radaways}"
        return None

    @staticmethod
    def _require_rollable_loot(group: dict) -> None:
        """Reject a destination whose table cannot produce a declared roll, before travel starts."""
        table = loot_table(group["loot_table"])
        for entry in (table or {}).get("items", []):
            if not loot_calculator.has_eligible(
                entry["type"],
                entry["rarity"],
                junk_types=entry.get("junk_types"),
                weapon_types=entry.get("weapon_types"),
            ):
                raise ValidationException("This location has nothing to loot right now")

    @classmethod
    def _require_supplies(cls, storage: Storage | None, stimpaks: int, radaways: int) -> None:
        """Reject a dispatch whose requested supplies exceed the storage row."""
        shortfall = cls._supply_shortfall(
            storage.stimpack if storage else 0,
            storage.radaway if storage else 0,
            stimpaks,
            radaways,
        )
        if shortfall is not None:
            raise ValidationException(shortfall)

    @staticmethod
    def _speed() -> float:
        """Registry-space units per hour (10 at current config)."""
        return 1 / game_config.exploration.dispatch.travel_hours_per_unit

    def choose_heading(self, snapshot, origin: tuple[float, float], duration: int, seed) -> float:
        """Deterministic, terrain-aware heading: the candidate with the most clear ground."""
        outbound = self._speed() * duration / 2
        winners: list[float] = []
        best = -1.0
        for heading in range(0, 360, 15):
            score = min(self._clear_distance(snapshot, origin, heading, outbound), outbound)
            if score > best:
                best = score
                winners = [float(heading)]
            elif score == best:
                winners.append(float(heading))
        return random.Random(str(seed)).choice(winners)

    def _clear_distance(self, snapshot, origin: tuple[float, float], heading: float, max_distance: float) -> float:
        """Distance travelable along *heading* before water or a map bound blocks it."""
        if snapshot is None:
            return max_distance
        radians = math.radians(heading)
        end = (origin[0] + math.sin(radians) * max_distance, origin[1] - math.cos(radians) * max_distance)
        last = self._last_valid_point(snapshot, origin[0], origin[1], end[0], end[1])
        return math.dist(origin, last)

    async def suggest_heading(self, db_session: AsyncSession, vault_id: UUID, duration: int, seed: str) -> float | None:
        """Suggest a deterministic, terrain-aware heading; null when the vault has no placement."""
        origin = await self._vault_origin(db_session, vault_id)
        if origin is None:
            return None
        snapshot = await world_snapshot_service.get_or_generate(db_session)
        return self.choose_heading(snapshot, origin, duration, seed=seed)

    async def _load_snapshot(self, db_session: AsyncSession, exploration: Exploration):
        """The world snapshot the run moves through, or None when unavailable."""
        if exploration.world_version is None:
            return None
        snapshot = await world_snapshot_service.geography(db_session, exploration.world_version)
        if snapshot is None:
            logger.warning(
                "No world snapshot for version %s; terrain checks disabled for exploration %s",
                exploration.world_version,
                exploration.id,
            )
        return snapshot

    @staticmethod
    def _is_blocked(snapshot, x: float, y: float) -> bool:
        """True when the registry-space position is out of bounds or on water."""
        return snapshot is not None and world_terrain.is_blocked(snapshot, x, y)

    @classmethod
    def _last_valid_point(cls, snapshot, x0: float, y0: float, x1: float, y1: float) -> tuple[float, float]:
        """The last point along the segment that is not blocked (water/bounds).

        Marches the whole newly traveled segment so offline catch-up cannot jump
        over a water tile between ticks.
        """
        distance = math.dist((x0, y0), (x1, y1))
        steps = max(1, int(distance / 0.5))
        last_valid = (x0, y0)
        for i in range(1, steps + 1):
            t = i / steps
            x = x0 + (x1 - x0) * t
            y = y0 + (y1 - y0) * t
            if cls._is_blocked(snapshot, x, y):
                break
            last_valid = (x, y)
        return last_valid

    @classmethod
    def _path_clear(cls, snapshot, a: tuple[float, float], b: tuple[float, float]) -> bool:
        """True when the straight segment between two points is fully traversable.

        Uses the same segment march as movement, so a target across water is never
        treated as reached merely because it sits within the arrival radius.
        """
        last = cls._last_valid_point(snapshot, a[0], a[1], b[0], b[1])
        return math.dist(last, b) < 0.01

    def _obstruction_time(
        self, position_as_of: datetime, start: tuple[float, float], blocked_at: tuple[float, float]
    ) -> datetime:
        """When, within the processed interval, the party actually reached the obstruction.

        Dating a blocked return at the interval start would let it expire before the
        party could have traveled to the obstruction; derive it from the distance moved.
        """
        return position_as_of + timedelta(hours=math.dist(start, blocked_at) / self._speed())

    @staticmethod
    def _origin(exploration: Exploration) -> tuple[float, float]:
        """The departure origin; spatial runs always carry one."""
        origin_x = exploration.origin_x
        origin_y = exploration.origin_y
        if origin_x is None or origin_y is None:
            raise ValidationException("Spatial run is missing an origin")
        return (origin_x, origin_y)

    @staticmethod
    def _position(exploration: Exploration) -> tuple[float, float]:
        """The dweller's current position; spatial runs always carry one."""
        pos_x = exploration.pos_x
        pos_y = exploration.pos_y
        if pos_x is None or pos_y is None:
            raise ValidationException("Spatial run is missing a position")
        return (pos_x, pos_y)

    @staticmethod
    def _heading(exploration: Exploration) -> float:
        """The run's compass heading; spatial runs always carry one."""
        heading = exploration.heading_degrees
        if heading is None:
            raise ValidationException("Spatial run is missing a heading")
        return heading

    @staticmethod
    def _return_started_at(exploration: Exploration) -> datetime:
        """When the return leg started; returning spatial runs always carry one."""
        return_started_at = exploration.return_started_at
        if return_started_at is None:
            raise ValidationException("Spatial run is missing a return start")
        return return_started_at

    @staticmethod
    def _leg_start(exploration: Exploration) -> tuple[tuple[float, float], datetime] | None:
        """Where and when a redirected run's current leg began; None for a straight run."""
        for step in reversed(exploration.trail):
            if step.get("redirect"):
                return (float(step["x"]), float(step["y"])), as_utc(datetime.fromisoformat(step["t"]))
        return None

    def _forward_position(self, exploration: Exploration, now: datetime) -> tuple[float, float]:
        """Analytic position along the heading at time *now* (registry space), from the current leg's start."""
        origin, started = self._leg_start(exploration) or (self._origin(exploration), exploration.start_time)
        t_hours = (now - started).total_seconds() / 3600
        if exploration.route:
            return road_routes.position(exploration.route, t_hours)
        heading = math.radians(self._heading(exploration))
        dx, dy = math.sin(heading), -math.cos(heading)
        return (origin[0] + dx * self._speed() * t_hours, origin[1] + dy * self._speed() * t_hours)

    @staticmethod
    def _append_trail(exploration: Exploration, x: float, y: float, t: datetime) -> None:
        exploration.trail.append({"x": round(x, 4), "y": round(y, 4), "t": serialize_naive_utc_datetime(t)})
        orm.attributes.flag_modified(exploration, "trail")

    @staticmethod
    def _begin_spatial_return(exploration: Exploration, return_started_at: datetime) -> None:
        """Start the physical return leg: retrace the traveled path at the same speed."""
        exploration.aim_home()
        exploration.return_started_at = return_started_at
        exploration.return_completes_at = return_started_at + timedelta(hours=exploration.return_hours())
        exploration.status = ExplorationStatus.RETURNING

    async def _advance_forward_to(
        self, exploration: Exploration, at_time: datetime, snapshot, position_as_of: datetime
    ) -> None:
        """Move the dweller forward along the heading; block on water and map bounds."""
        new_x, new_y = self._forward_position(exploration, at_time)
        pos_x, pos_y = self._position(exploration)
        valid_x, valid_y = self._last_valid_point(snapshot, pos_x, pos_y, new_x, new_y)
        if (valid_x, valid_y) != (new_x, new_y):
            exploration.pos_x, exploration.pos_y = valid_x, valid_y
            self._append_trail(exploration, valid_x, valid_y, at_time)
            self._begin_spatial_return(
                exploration, self._obstruction_time(position_as_of, (pos_x, pos_y), (valid_x, valid_y))
            )
            return
        exploration.pos_x, exploration.pos_y = new_x, new_y
        self._append_trail(exploration, new_x, new_y, at_time)

    async def _advance_forward(
        self, db_session: AsyncSession, exploration: Exploration, now: datetime, snapshot, position_as_of: datetime
    ) -> None:
        """Move the dweller forward along the heading; block on water and map bounds."""
        await self._advance_forward_to(exploration, now, snapshot, position_as_of)

    async def _snap_to_forward_end(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        forward_end: datetime,
        snapshot,
        position_as_of: datetime,
    ) -> None:
        """Set the position to the outbound budget point, unless blocked earlier."""
        await self._advance_forward_to(exploration, forward_end, snapshot, position_as_of)

    async def _advance_dispatch(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        now: datetime,
        snapshot,
        position_as_of: datetime,
    ) -> None:
        """Move a targeted run toward its location; hold on arrival, return when blocked.

        No outbound budget: arrival is detected on the traveled segment so offline catch-ups cannot leapfrog it.
        Unreached runs fall back to legacy timer expiry; blocked paths return early.
        """
        target_location_id = exploration.target_location_id
        if target_location_id is None:
            self._begin_spatial_return(exploration, now)
            return
        location = await crud_world_location.get_registry(db_session, target_location_id)
        if location is None:
            self._begin_spatial_return(exploration, now)
            return
        target = (location.coord_x, location.coord_y)
        pos = self._position(exploration)
        if exploration.route:
            self._advance_route(exploration, now, position_as_of)
            return
        if math.dist(pos, target) <= world_terrain.ARRIVAL_RADIUS and self._path_clear(snapshot, pos, target):
            self._append_trail(exploration, pos[0], pos[1], now)
            return
        new_x, new_y = self._forward_position(exploration, now)
        valid_x, valid_y = self._last_valid_point(snapshot, pos[0], pos[1], new_x, new_y)
        if world_terrain.segment_passes_near(
            pos, (valid_x, valid_y), target, world_terrain.ARRIVAL_RADIUS
        ) and self._path_clear(snapshot, (valid_x, valid_y), target):
            exploration.pos_x, exploration.pos_y = target
            self._append_trail(exploration, target[0], target[1], now)
            return
        if (valid_x, valid_y) != (new_x, new_y):
            exploration.pos_x, exploration.pos_y = valid_x, valid_y
            self._append_trail(exploration, valid_x, valid_y, now)
            self._begin_spatial_return(exploration, self._obstruction_time(position_as_of, pos, (valid_x, valid_y)))
            return
        exploration.pos_x, exploration.pos_y = new_x, new_y
        self._append_trail(exploration, new_x, new_y, now)

    @staticmethod
    def _set_route(exploration: Exploration, route: list[list[float]] | None, roads: dict | None) -> None:
        """Give a leg its route and note the tollbooths on it; booths already dealt with this run stay dealt with."""
        exploration.route = route
        booths = (
            road_routes.on_route(list(road_routes.booths(roads, list(all_slot_coords()))), route)
            if game_config.features.road_tollbooths
            else []
        )
        passed = (exploration.tolls or {}).get("passed", [])
        if not booths and not passed:
            exploration.tolls = None
            return
        exploration.tolls = {
            "ahead": [{"id": b.id, "x": b.point[0], "y": b.point[1], "tier": b.tier} for b in booths],
            "passed": passed,
            "pending": None,
        }

    async def detour(self, db_session: AsyncSession, exploration: Exploration, booth: dict, now: datetime) -> None:
        """Replan the leg from a tollbooth around it; turn the run home when no way around exists (caller commits).

        The detour starts a new leg where the dweller stands, as a redirect does; a dispatch's deadline stretches to
        cover the longer way.
        """
        here = self._position(exploration)
        if exploration.target_location_id is not None:
            location = await crud_world_location.get_registry(db_session, exploration.target_location_id)
            goal = (location.coord_x, location.coord_y) if location is not None else None
        else:
            goal = (exploration.route[-1][0], exploration.route[-1][1]) if exploration.route else None
        snapshot = await self._routing_snapshot(db_session, exploration)
        planned = None
        if snapshot is not None and goal is not None:
            explored, tiles = await discovery.vault_explored(db_session, exploration.vault_id)
            planned = road_routes.plan(
                snapshot, snapshot.roads, explored, tiles, here, goal, held=(booth["x"], booth["y"])
            )
        needed = None
        if planned is not None and exploration.target_location_id is not None:
            needed = math.ceil(exploration.elapsed_time_seconds() / 3600) + dispatch_travel_hours(planned[1])
        # No way around, or none that fits the 24-hour trip (as a redirect refuses): head home instead.
        if planned is None or (needed is not None and needed > 24):
            self._begin_spatial_return(exploration, now)
            return
        path, _ = planned
        self._set_route(
            exploration,
            road_routes.timed(path, game_config.exploration.dispatch.travel_hours_per_unit),
            snapshot.roads if snapshot is not None else None,
        )
        exploration.heading_degrees = world_terrain.heading_to(here, path[-1])
        self._append_trail(exploration, here[0], here[1], now)
        exploration.trail[-1]["redirect"] = True
        if needed is not None:
            exploration.duration = max(exploration.duration, needed)

    @staticmethod
    def _booth_ahead(exploration: Exploration, before: float, after: float) -> tuple[dict, float] | None:
        """The first booth this leg reaches between *before* and *after* hours in, unless the run already dealt with it.

        Booths are found by position, not stored hours, so a leg re-timed after a pause or a redirect still meets them.
        """
        if (
            not game_config.features.road_tollbooths
            or not exploration.route
            or not exploration.tolls
            or not exploration.is_active()
        ):
            return None
        passed = set(exploration.tolls.get("passed", []))
        reached = [
            (booth, hours)
            for booth in exploration.tolls.get("ahead", [])
            if booth["id"] not in passed
            and before <= (hours := road_routes.hours_at(exploration.route, (booth["x"], booth["y"]))) <= after
            and math.dist(road_routes.position(exploration.route, hours), (booth["x"], booth["y"])) < 1e-6
        ]
        return min(reached, key=operator.itemgetter(1), default=None)

    def _advance_route(
        self, exploration: Exploration, now: datetime, position_as_of: datetime, seen: datetime | None = None
    ) -> None:
        """Walk a routed leg: the planned path is land-checked, so it never blocks. Corners join the trail.

        A tollbooth on the way stops the walk on it: the run pauses there, from the moment it arrived, until the
        player answers (app/services/exploration/tollbooths.py).
        """
        route = exploration.route or []
        _, started = self._leg_start(exploration) or (self._origin(exploration), exploration.start_time)
        before = (position_as_of - started).total_seconds() / 3600
        after = (now - started).total_seconds() / 3600
        stop = self._booth_ahead(exploration, before, after)
        # The player gets the full answer window from when the run is seen to stop (*seen*, the real settle time,
        # which a roam's capped *now* may lag), even after a long catch-up.
        seen = seen or now
        if stop is not None:
            after = stop[1]
            now = started + timedelta(hours=after)
        for x, y, hours in route:
            if before < hours < after:
                self._append_trail(exploration, x, y, started + timedelta(hours=hours))
        exploration.pos_x, exploration.pos_y = road_routes.position(route, after)
        self._append_trail(exploration, exploration.pos_x, exploration.pos_y, now)
        if stop is not None:
            booth = stop[0]
            exploration.paused_at = now
            exploration.tolls = {
                **(exploration.tolls or {}),
                "pending": {
                    **booth,
                    "toll": game_config.exploration.road_tolls[booth["tier"] - 1],
                    "deadline": (seen + timedelta(minutes=game_config.exploration.toll_answer_minutes)).isoformat(),
                    "notified": False,
                },
            }

    def _advance_return(self, exploration: Exploration, now: datetime) -> None:
        """Move the dweller back along the traveled path at the same speed."""
        if exploration.route:
            elapsed = (now - self._return_started_at(exploration)).total_seconds() / 3600
            exploration.pos_x, exploration.pos_y = road_routes.position(exploration.route, elapsed)
            return
        origin = self._origin(exploration)
        heading = math.radians(self._heading(exploration))
        dx, dy = math.sin(heading), -math.cos(heading)
        if exploration.trail:
            last = exploration.trail[-1]
            max_x, max_y = float(last["x"]), float(last["y"])
        else:
            max_x, max_y = origin
        forward_distance = math.dist(origin, (max_x, max_y))
        return_elapsed_hours = (now - self._return_started_at(exploration)).total_seconds() / 3600
        retraced = self._speed() * return_elapsed_hours
        if retraced >= forward_distance:
            exploration.pos_x, exploration.pos_y = origin
        else:
            exploration.pos_x = max_x - dx * retraced
            exploration.pos_y = max_y - dy * retraced

    async def has_arrived(self, db_session: AsyncSession, exploration: Exploration) -> bool:
        """True when a spatial dispatch run reaches its target over traversable terrain; never while it is paused."""
        if (
            exploration.target_location_id is None
            or exploration.pos_x is None
            or exploration.pos_y is None
            or exploration.paused_at is not None
        ):
            return False
        location = await crud_world_location.get_registry(db_session, exploration.target_location_id)
        if location is None:
            return False
        target = (location.coord_x, location.coord_y)
        pos = (exploration.pos_x, exploration.pos_y)
        if math.dist(pos, target) > world_terrain.ARRIVAL_RADIUS:
            return False
        snapshot = await self._load_snapshot(db_session, exploration)
        return self._path_clear(snapshot, pos, target)

    async def _settle_movement(self, db_session: AsyncSession, exploration: Exploration, now: datetime) -> None:
        """Apply movement up to *now* on the in-memory exploration (no commit).

        Shared by the tick-owned ``advance`` and the boundary settles so the clock
        arithmetic has one implementation while each caller owns its transaction.
        """
        position_as_of = exploration.position_as_of
        if position_as_of is None or exploration.heading_degrees is None:
            return
        if not exploration.is_in_progress():
            return
        if (now - position_as_of).total_seconds() <= 0:
            return

        # An encounter in progress freezes the journey: burn the interval without moving. The clock shift is applied
        # once at the exit boundary (resume_from_encounter), so a pause with no inside tick is still counted.
        if exploration.paused_at is not None:
            exploration.position_as_of = max(position_as_of, now)
            return

        snapshot = await self._load_snapshot(db_session, exploration)
        forward_budget = timedelta(hours=exploration.duration / 2)
        forward_end = exploration.start_time + forward_budget

        if exploration.is_active():
            if exploration.target_location_id is not None:
                await self._advance_dispatch(db_session, exploration, now, snapshot, position_as_of)
            elif exploration.route:
                # A roam on roads holds at its aim, if it gets there early, until the outbound half is spent.
                self._advance_route(exploration, min(now, forward_end), position_as_of, seen=now)
                if now > forward_end and exploration.paused_at is None:
                    self._begin_spatial_return(exploration, forward_end)
            elif now <= forward_end:
                await self._advance_forward(db_session, exploration, now, snapshot, position_as_of)
            else:
                await self._snap_to_forward_end(db_session, exploration, forward_end, snapshot, position_as_of)
                if exploration.is_active():
                    self._begin_spatial_return(exploration, forward_end)
        elif exploration.is_returning():
            self._advance_return(exploration, now)

        exploration.position_as_of = now

    async def advance(
        self,
        db_session: AsyncSession,
        exploration_id: UUID,
        *,
        now: datetime | None = None,
        exploration: Exploration | None = None,
    ) -> Exploration:
        """Advance a spatial exploration by elapsed time; legacy runs (heading NULL) are untouched.

        Speed 1/travel_hours_per_unit; forward phase is half the duration, then retraces home at the same speed.
        Water/bounds force early return; position_as_of makes reprocessed intervals a no-op; tick owns the commit.
        """
        if exploration is None:
            exploration = await crud_exploration.get(db_session, exploration_id)
        now = now or utcnow()
        await self._settle_movement(db_session, exploration, now)
        db_session.add(exploration)
        await db_session.commit()
        await db_session.refresh(exploration)
        return exploration

    async def pause_for_encounter(
        self, db_session: AsyncSession, exploration: Exploration, *, now: datetime | None = None
    ) -> Exploration:
        """Stage the journey freeze while a site encounter is open (caller commits).

        Settle the pre-entry segment to the boundary before marking the pause; resume_from_encounter shifts the clock.
        """
        now = now or utcnow()
        await self._settle_movement(db_session, exploration, now)
        if exploration.pending_toll is not None:
            # The walk up to the entry reached a tollbooth first: one pause at a time, and the booth comes first.
            raise ValidationException("Answer the tollbooth first")
        if exploration.paused_at is None:
            exploration.paused_at = now
        if exploration.position_as_of is not None:
            exploration.position_as_of = max(exploration.position_as_of, now)
        db_session.add(exploration)
        return exploration

    def resume_from_encounter(self, exploration: Exploration, *, now: datetime | None = None) -> Exploration:
        """Stage the clock shift past a pause (caller commits)."""
        now = now or utcnow()
        paused_at = exploration.paused_at
        if paused_at is None:
            return exploration
        paused = now - paused_at
        if paused > timedelta(0):
            if exploration.is_active():
                exploration.start_time += paused
                # A turned run measures movement from its latest turn, which the shift above does not move:
                # restart the leg where the dweller stands, so time inside the site never counts as walking.
                if exploration.is_redirected() and exploration.pos_x is not None and exploration.pos_y is not None:
                    here = (exploration.pos_x, exploration.pos_y)
                    if exploration.route:
                        exploration.route = road_routes.rest(
                            exploration.route, road_routes.hours_at(exploration.route, here)
                        )
                    self._append_trail(exploration, here[0], here[1], now)
                    exploration.trail[-1]["redirect"] = True
            elif exploration.is_returning():
                exploration.start_time += paused
                if exploration.return_started_at is not None:
                    exploration.return_started_at += paused
                if exploration.return_completes_at is not None:
                    exploration.return_completes_at += paused
        exploration.paused_at = None
        if exploration.position_as_of is not None:
            exploration.position_as_of = max(exploration.position_as_of, now)
        return exploration

    async def get_exploration_progress(self, db_session: AsyncSession, exploration_id: UUID) -> ExplorationProgress:
        """Get current progress of an exploration."""
        exploration = await crud_exploration.get(db_session, exploration_id)

        return ExplorationProgress(
            id=exploration.id,
            status=exploration.status,
            progress_percentage=exploration.progress_percentage(),
            time_remaining_seconds=exploration.time_remaining_seconds(),
            elapsed_time_seconds=exploration.elapsed_time_seconds(),
            return_completes_at=exploration.return_completes_at,
            return_time_remaining_seconds=exploration.return_time_remaining_seconds(),
            events=exploration.events,
            loot_collected=exploration.loot_collected,
            stimpaks=exploration.stimpaks,
            radaways=exploration.radaways,
        )

    async def complete_exploration_with_data(
        self, db_session: AsyncSession, exploration_id: UUID
    ) -> tuple[Exploration, RewardsSchema | None]:
        """Advance a finished exploration: start the return leg, or finalize once home."""
        exploration = await crud_exploration.get(db_session, exploration_id)

        if exploration.is_active():
            if exploration.is_dispatch_run() and exploration.time_remaining_seconds() <= 0:
                exploration = await self._resolve_expired_dispatch(db_session, exploration)
                return exploration, None
            return await exploration_coordinator.start_return(db_session, exploration_id), None

        if exploration.is_returning():
            if exploration.return_time_remaining_seconds() > 0:
                return exploration, None
            rewards = await exploration_coordinator.finalize_return(db_session, exploration_id)
            return await crud_exploration.get(db_session, exploration_id), rewards

        raise ValidationException(detail=ERROR_NOT_ACTIVE)

    async def recall_exploration_with_data(
        self, db_session: AsyncSession, exploration_id: UUID
    ) -> tuple[Exploration, RewardsSchema | None]:
        """Recall dweller early: the run enters its return leg, rewards wait for arrival."""
        exploration = await exploration_coordinator.start_return(db_session, exploration_id, recalled=True)
        return exploration, None

    async def _resolve_expired_dispatch(self, db_session: AsyncSession, exploration: Exploration) -> Exploration:
        """Resolve an expired dispatch the way the tick would: settle movement before any arrival claim.

        Spatial runs move through the world, so the timer alone is not proof of arrival; ``advance`` owns
        the movement clock and the forward-to-return transition. Legacy timed runs (heading NULL) are
        untouched by ``advance`` and resolve directly.
        """
        from app.services.exploration.dispatch_resolution import resolve_dispatch_arrival

        if exploration.heading_degrees is None:
            await resolve_dispatch_arrival(db_session, exploration.id)
            return await crud_exploration.get(db_session, exploration.id)

        exploration = await self.advance(db_session, exploration.id, exploration=exploration)
        if exploration.is_active() and await self.has_arrived(db_session, exploration):
            await resolve_dispatch_arrival(db_session, exploration.id, arrived=True)
        return await crud_exploration.get(db_session, exploration.id)

    async def process_event_for_exploration(self, db_session: AsyncSession, exploration_id: UUID) -> Exploration:
        """Generate and process an event for an exploration."""
        exploration = await crud_exploration.get(db_session, exploration_id)

        if not exploration.is_active():
            msg = "Exploration is not active"
            raise ValidationException(detail=msg)

        if exploration.paused_at is not None:
            msg = "Exploration is paused for an encounter"
            raise ValidationException(detail=msg)

        return await event_service.process_event(db_session, exploration)


exploration_service = ExplorationService()
