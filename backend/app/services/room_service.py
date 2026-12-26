"""Service for room operations: build, destroy, upgrade, and queries."""

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid7

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import DwellerStatusEnum, RoomActionEnum, RoomTypeEnum, SPECIALEnum
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.core.grid_config import GRID_X_MAX, GRID_X_MIN, GRID_Y_MAX, GRID_Y_MIN
from app.crud.incident import incident_crud
from app.crud.training import training as training_crud
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.dweller import DwellerUpdate
from app.schemas.room import RoomBuild, RoomCreate, RoomUpdate
from app.services.overseer_service import resume_order, vault_clock
from app.services.room_assignment_policy import vault_placement_guard
from app.services.room_remodel_service import refuse_rooms_under_attack
from app.services.training_service import training_service
from app.services.user_service import user_service
from app.services.vault.economy import production_capacity_fields
from app.services.vault_service import vault_service
from app.utils import room_rules
from app.utils.exceptions import (
    InsufficientResourcesException,
    NoLivingSpaceError,
    NoSpaceAvailableException,
    UniqueRoomViolationException,
    VaultOperationException,
)
from app.utils.objective_constants import OVERSEERS_OFFICE_ROOM_TYPE, normalize_room_type
from app.utils.room_assets import ROOM_STYLE_IMAGES, get_room_image_url
from app.utils.static_data import game_data_store

logger = logging.getLogger(__name__)


@dataclass
class MergeResult:
    """Result of an attempted adjacent-room merge."""

    room: Room | None
    absorbed_ids: list[UUID]
    merged: bool
    created: bool = False
    # Capacity the vault already counts for the rooms this merge absorbs, so the survivor's total replaces it instead
    # of being added on top.
    previous_capacity: int = 0


def _survivor_field_values(
    source: RoomCreate | Room,
    *,
    vault_id: UUID,
    name: str,
    tier: int,
    coordinate_y: int,
    size: int,
    size_max: int,
    capacity: int | None,
    output: int | None,
    image_url: str | None,
) -> dict[str, Any]:
    """Survivor fields shared by the merge preview and the created ``RoomCreate``."""
    return {
        "vault_id": vault_id,
        "name": name,
        "category": source.category,
        "ability": source.ability,
        "population_required": source.population_required,
        "base_cost": source.base_cost,
        "incremental_cost": source.incremental_cost,
        "t2_upgrade_cost": source.t2_upgrade_cost,
        "t3_upgrade_cost": source.t3_upgrade_cost,
        "capacity": capacity,
        "output": output,
        "size_min": source.size_min,
        "size_max": size_max,
        "size": size,
        "tier": tier,
        "coordinate_y": coordinate_y,
        "image_url": image_url,
        "room_style": getattr(source, "room_style", "default"),
    }


def _segment_upgrade_cost(room_in: RoomCreate, target_tier: int) -> int | None:
    """Caps to raise the built segment to ``target_tier``; mirrors the per-segment pricing of ``upgrade_room``."""
    per_segment = 0
    for tier in range(room_in.tier, target_tier):
        step = room_in.t2_upgrade_cost if tier == 1 else room_in.t3_upgrade_cost
        if not step:
            return None
        per_segment += step
    return per_segment * room_in.segment_count


async def _apply_merged_size(
    db_session: AsyncSession,
    room_id: UUID,
    *,
    size: int,
    capacity: int | None,
    output: int | None,
    image_url: str | None,
    commit: bool = True,
) -> Room:
    return await crud.room.update(
        db_session=db_session,
        id=room_id,
        obj_in=RoomUpdate(size=size, capacity=capacity, output=output, image_url=image_url),
        commit=commit,
    )


class RoomService:
    async def list_rooms(self, db_session: AsyncSession, *, skip: int = 0, limit: int = 100) -> Sequence[Room]:
        return await crud.room.get_multi(db_session, skip=skip, limit=limit)

    async def list_vault_rooms(
        self, db_session: AsyncSession, vault_id: UUID, *, skip: int = 0, limit: int = 100
    ) -> Sequence[Room]:
        return await crud.room.get_multy_by_vault(db_session=db_session, vault_id=vault_id, skip=skip, limit=limit)

    """Service for room operations."""

    async def merge_adjacent_rooms(
        self,
        db_session: AsyncSession,
        *,
        candidate: RoomCreate | Room,
        dry_run: bool = False,
        commit: bool = True,
    ) -> MergeResult:
        """Merge a candidate footprint with directly adjacent identical rooms.

        The survivor is always the lowest-coordinate_x room; absorbed rooms are deleted and dwellers reassigned.
        Pass commit=False when composing into a larger transaction (a build charges caps in the same one).
        """
        vault_id = candidate.vault_id
        name = candidate.name
        tier = candidate.tier
        coordinate_x = candidate.coordinate_x
        coordinate_y = candidate.coordinate_y
        size = candidate.size if candidate.size is not None else candidate.size_min
        size_max = candidate.size_max
        style = getattr(candidate, "room_style", "default")
        capacity_formula = getattr(candidate, "capacity_formula", None)
        output_formula = getattr(candidate, "output_formula", None)

        # A Room row carries no formulas, so a merge driven from stored rooms — the seed and the backfill command —
        # must look them up, or the survivor is left with no capacity at all and the vault's totals cannot follow.
        if not capacity_formula or not output_formula:
            template = game_data_store.get_room(name)
            if template:
                capacity_formula = capacity_formula or template.capacity_formula
                output_formula = output_formula or template.output_formula
        candidate_id = getattr(candidate, "id", None)

        if coordinate_x is None or coordinate_y is None:
            return MergeResult(room=None, absorbed_ids=[], merged=False)

        adjacent = await crud.room.get_adjacent_mergeable_rooms(
            db_session=db_session,
            vault_id=vault_id,
            name=name,
            tier=tier,
            coordinate_x=coordinate_x,
            coordinate_y=coordinate_y,
            size=size,
        )
        adjacent = [
            room for room in adjacent if room.id != candidate_id and getattr(room, "room_style", "default") == style
        ]

        same_coordinate_room = await crud.room.get_room_by_coordinates(
            db_session=db_session, vault_id=vault_id, x_coord=coordinate_x, y_coord=coordinate_y
        )
        if (
            same_coordinate_room
            and same_coordinate_room.id != candidate_id
            and same_coordinate_room.name == name
            and same_coordinate_room.tier == tier
            and getattr(same_coordinate_room, "room_style", "default") == style
        ):
            group = [*adjacent, same_coordinate_room]
        else:
            group = adjacent

        if not group:
            return MergeResult(room=None, absorbed_ids=[], merged=False)

        leftmost_existing_x = min(
            (room.coordinate_x for room in group if room.coordinate_x is not None),
            default=coordinate_x + 1,
        )
        survivor_is_candidate = coordinate_x < leftmost_existing_x

        if survivor_is_candidate:
            survivor_room = None
            absorbed = group
            source_for_preview: RoomCreate | Room = candidate
        else:
            survivor_room = next(room for room in group if room.coordinate_x == leftmost_existing_x)
            absorbed = [room for room in group if room.id != survivor_room.id]
            source_for_preview = survivor_room

        if candidate_id is not None and not survivor_is_candidate and isinstance(candidate, Room):
            # A stored candidate on the right joins the left survivor: its own row must be absorbed too, or it lingers
            # overlapping the survivor.
            absorbed = [*absorbed, candidate]

        absorbed_ids = [room.id for room in absorbed]
        total_size = size + sum((room.size if room.size is not None else room.size_min) for room in group)
        counted_capacity = sum((room.capacity or 0) for room in group)
        if candidate_id is not None:
            # A stored candidate is already counted in the vault and survives the merge, so its own capacity belongs
            # in what the survivor replaces.
            counted_capacity += getattr(candidate, "capacity", None) or 0

        if total_size > size_max:
            return MergeResult(room=None, absorbed_ids=[], merged=False)

        new_capacity = None
        new_output = None
        if capacity_formula:
            new_capacity = crud.room.evaluate_capacity_formula(capacity_formula, tier, total_size)
        if output_formula:
            new_output = crud.room.evaluate_output_formula(output_formula, tier, total_size)
        new_image_url = get_room_image_url(name, tier=tier, size=total_size, style=style)

        # The preview and the created segment take the same survivor fields; only the coordinate_x differs (the
        # preview follows the survivor, the created segment sits where the candidate was).
        survivor_fields = _survivor_field_values(
            source_for_preview,
            vault_id=vault_id,
            name=name,
            tier=tier,
            coordinate_y=coordinate_y,
            size=total_size,
            size_max=size_max,
            capacity=new_capacity,
            output=new_output,
            image_url=new_image_url,
        )

        if dry_run:
            preview_id = candidate_id or uuid7()
            preview = Room.model_construct(
                id=preview_id,
                coordinate_x=coordinate_x if survivor_is_candidate else leftmost_existing_x,
                **survivor_fields,
            )
            return MergeResult(
                room=preview,
                absorbed_ids=absorbed_ids,
                merged=True,
                created=survivor_is_candidate and candidate_id is None,
                previous_capacity=counted_capacity,
            )

        if absorbed_ids:
            await refuse_rooms_under_attack(db_session, vault_id, set(absorbed_ids))

        # Preserve allocated rounding when remodeled segments enter an automatic merge.
        allocated_refund = (
            sum(room_rules.room_refund(room) for room in [candidate, *group])
            if any(getattr(room, "refund_caps", None) is not None for room in [candidate, *group])
            else None
        )
        created = False
        if survivor_is_candidate and candidate_id is None:
            survivor_room = await crud.room.create(
                db_session,
                obj_in=RoomCreate(
                    coordinate_x=coordinate_x,
                    **survivor_fields,
                    capacity_formula=capacity_formula,
                    output_formula=output_formula,
                ),
                commit=False,
            )
            created = True
        else:
            survivor_id = candidate_id
            if not survivor_is_candidate:
                survivor_id = survivor_room.id if survivor_room is not None else None
            if survivor_id is None:
                return MergeResult(room=None, absorbed_ids=[], merged=False)
            survivor_room = await _apply_merged_size(
                db_session,
                survivor_id,
                size=total_size,
                capacity=new_capacity,
                output=new_output,
                image_url=new_image_url,
                commit=False,
            )

        survivor_room.refund_caps = allocated_refund
        db_session.add(survivor_room)
        if absorbed_ids:
            await crud.dweller.reassign_dwellers_between_rooms(
                db_session=db_session,
                vault_id=vault_id,
                from_room_ids=absorbed_ids,
                to_room_id=survivor_room.id,
            )
            await training_crud.reassign_room_training(
                db_session=db_session,
                vault_id=vault_id,
                from_room_ids=absorbed_ids,
                to_room_id=survivor_room.id,
            )
            await incident_crud.move_to_room(db_session, absorbed_ids, survivor_room.id)
            # Flush the moves before the rooms go away: deleting an absorbed Room makes the ORM null its children's
            # room_id, which would undo the reassignment for dwellers still listed on that Room's collection.
            await db_session.flush()
            for room in absorbed:
                await crud.room.delete(db_session=db_session, id=room.id, soft=False, commit=False)

        if commit:
            await db_session.commit()
        return MergeResult(
            room=survivor_room,
            absorbed_ids=absorbed_ids,
            merged=True,
            created=created,
            previous_capacity=counted_capacity,
        )

    async def backfill_merge_rooms_for_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        dry_run: bool = True,
        commit: bool = True,
    ) -> dict[str, int]:
        """Merge existing adjacent duplicate rooms in one vault.

        Apply mode holds the placement lock; a dry run is lock-free, and commit=False
        stages the merges for a composing caller such as vault bootstrap.
        """
        if dry_run:
            return await self._merge_adjacent_vault_rooms(db_session, vault_id, dry_run=True)

        async with vault_placement_guard(
            db_session,
            vault_id,
            conflict_detail=f"Vault {vault_id} is already being built in — try again",
        ):
            return await self._merge_adjacent_vault_rooms(db_session, vault_id, dry_run=False, commit=commit)

    async def _merge_adjacent_vault_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        dry_run: bool,
        commit: bool = True,
    ) -> dict[str, int]:
        """Run the vault-wide adjacent-room merge scan; caller owns the placement lock."""
        rooms = await crud.room.get_all_by_vault(db_session, vault_id)
        vault = await crud.vault.get(db_session, id=vault_id)
        absorbed_ids: set[UUID] = set()
        merged_count = 0

        positioned = [room for room in rooms if room.coordinate_x is not None and room.coordinate_y is not None]
        for room in sorted(positioned, key=lambda room: (room.coordinate_y, room.coordinate_x)):
            if room.id in absorbed_ids or room.name.lower() in {"elevator", "vault door"}:
                continue

            current: Room = room
            while True:
                result = await self.merge_adjacent_rooms(
                    db_session,
                    candidate=current,
                    dry_run=dry_run,
                    commit=commit,
                )
                if not result.merged:
                    break
                if result.room is None:
                    break
                current = result.room
                absorbed_ids.update(result.absorbed_ids)
                merged_count += len(result.absorbed_ids)

                # A merge swaps the absorbed rooms' contribution for the survivor's, so vault totals must follow even
                # though no build action occurred.
                if not dry_run and vault and crud.room.requires_recalculation(current):
                    await vault_service.recalculate_vault_attributes(
                        db_session=db_session,
                        vault_obj=vault,
                        room_obj=current,
                        action=RoomActionEnum.BUILD,
                        previous_capacity=result.previous_capacity,
                        commit=commit,
                    )

        return {"merged": merged_count}

    async def build_room(
        self,
        db_session: AsyncSession,
        room_request: RoomBuild,
    ) -> Room:
        try:
            room_template = game_data_store.get_room(room_request.room_name)
            if room_template is None or room_template.name.lower() == "vault door":
                raise VaultOperationException(detail=f"Room cannot be built: {room_request.room_name}")
            capacity = room_template.capacity
            if room_template.capacity_formula:
                capacity = crud.room.evaluate_capacity_formula(
                    room_template.capacity_formula, room_template.tier, room_template.size_min
                )
            if room_rules.is_corridor(room_template.name):
                capacity = 0
            room_data = RoomCreate(
                vault_id=room_request.vault_id,
                name=room_template.name,
                category=room_template.category,
                ability=room_template.ability,
                population_required=room_template.population_required,
                base_cost=room_template.base_cost,
                incremental_cost=room_template.incremental_cost,
                t2_upgrade_cost=room_template.t2_upgrade_cost,
                t3_upgrade_cost=room_template.t3_upgrade_cost,
                capacity=capacity,
                output=room_template.output,
                size_min=room_template.size_min,
                size_max=room_template.size_max,
                size=room_template.size_min,
                tier=room_template.tier,
                coordinate_x=room_request.coordinate_x,
                coordinate_y=room_request.coordinate_y,
                image_url=room_template.image_url,
                capacity_formula=room_template.capacity_formula,
                output_formula=room_template.output_formula,
            )
            room, created = await self._build(db_session=db_session, obj_in=room_data)
        except InsufficientResourcesException, NoSpaceAvailableException, UniqueRoomViolationException:
            raise
        except ValueError as e:
            raise VaultOperationException(detail=str(e)) from e
        else:
            if created:
                await user_service.record_vault_statistic(db_session, room.vault_id, "total_rooms_built")
            return room

    async def _build(self, *, db_session: AsyncSession, obj_in: RoomCreate) -> tuple[Room, bool]:
        """Build a room under the vault's placement lock, merging into an adjacent identical room."""
        async with vault_placement_guard(
            db_session,
            obj_in.vault_id,
            conflict_detail=f"Vault {obj_in.vault_id} is already being built in — try again",
        ):
            return await self._build_locked_transaction(db_session=db_session, obj_in=obj_in)

    async def _build_locked_transaction(self, *, db_session: AsyncSession, obj_in: RoomCreate) -> tuple[Room, bool]:
        """Build a room from a full create payload, merging into an adjacent identical room."""
        vault = await crud.vault.lock_for_update(db_session, obj_in.vault_id)

        if obj_in.size_min is None or obj_in.size_min < 1:
            msg = f"Invalid room size: {obj_in.size_min}. Size must be at least 1."
            raise ValueError(msg)

        if obj_in.size_max is None or obj_in.size_min > obj_in.size_max:
            msg = f"Invalid room size: {obj_in.size_min} exceeds maximum size {obj_in.size_max}."
            raise ValueError(msg)

        if obj_in.coordinate_x is None or obj_in.coordinate_y is None:
            msg = "Room coordinates must be specified."
            raise ValueError(msg)

        if obj_in.coordinate_x < GRID_X_MIN or obj_in.coordinate_x > GRID_X_MAX:
            msg = f"Invalid X coordinate: {obj_in.coordinate_x}. Must be between {GRID_X_MIN} and {GRID_X_MAX}."
            raise ValueError(msg)

        max_x = obj_in.coordinate_x + obj_in.size_min - 1
        if max_x > GRID_X_MAX:
            msg = f"Room exceeds grid width: max X {max_x} > {GRID_X_MAX}"
            raise ValueError(msg)

        if obj_in.coordinate_y < GRID_Y_MIN or obj_in.coordinate_y > GRID_Y_MAX:
            msg = f"Invalid Y coordinate: {obj_in.coordinate_y}. Must be between {GRID_Y_MIN} and {GRID_Y_MAX}."
            raise ValueError(msg)

        if crud.room.requires_recalculation(obj_in) and obj_in.category == RoomTypeEnum.PRODUCTION:
            # An ability the vault totals cannot place is rejected before caps are charged.
            production_capacity_fields(obj_in.ability)

        await room_rules.validate_build_placement(
            db_session,
            vault.id,
            obj_in.name,
            obj_in.coordinate_x,
            obj_in.coordinate_y,
            obj_in.size if obj_in.size is not None else obj_in.size_min,
            tier=obj_in.tier,
        )

        if obj_in.name.lower() == "vault door":
            existing_names = await crud.room.get_existing_room_names(db_session=db_session, vault_id=vault.id)
            if "vault door" in existing_names:
                raise UniqueRoomViolationException(room_name="Vault Door")

        if not await vault_service.is_enough_dwellers(
            db_session=db_session, vault_id=vault.id, population_required=obj_in.population_required
        ):
            raise InsufficientResourcesException(resource_name="dwellers", resource_amount=obj_in.population_required)

        room_template = game_data_store.get_room(obj_in.name)
        if room_template:
            obj_in.capacity_formula = room_template.capacity_formula
            obj_in.output_formula = room_template.output_formula

        price = await crud.room.get_room_build_price(db_session=db_session, room_in=obj_in)
        merge_preview = await self.merge_adjacent_rooms(db_session=db_session, candidate=obj_in, dry_run=True)
        if obj_in.name == room_rules.RADIO_STUDIO:
            # Adopt a touching studio's tier only when the re-run preview proves the merge succeeds;
            # try touching tiers from the highest down so a maxed studio cannot block a growable one.
            # Evaluate these even when the initial preview merges: a lower-tier neighbour must not win
            # over a higher-tier one that also touches the placement.
            adjacent_tiers = await crud.room.get_adjacent_room_tiers(
                db_session=db_session,
                vault_id=vault.id,
                name=obj_in.name,
                coordinate_x=obj_in.coordinate_x,
                coordinate_y=obj_in.coordinate_y,
                size=obj_in.size or obj_in.size_min,
            )
            original_tier = obj_in.tier
            for studio_tier in sorted(set(adjacent_tiers), reverse=True):
                if studio_tier <= original_tier:
                    continue
                upgrade_cost = _segment_upgrade_cost(obj_in, studio_tier)
                if upgrade_cost is None:
                    continue
                obj_in.tier = studio_tier
                retiered_preview = await self.merge_adjacent_rooms(
                    db_session=db_session, candidate=obj_in, dry_run=True
                )
                if retiered_preview.merged:
                    merge_preview = retiered_preview
                    price += upgrade_cost
                    break
                obj_in.tier = original_tier
        if not merge_preview.merged:
            if obj_in.name == room_rules.RADIO_STUDIO and await crud.room.has_room_type(
                db_session, vault.id, room_rules.RADIO_STUDIO
            ):
                raise UniqueRoomViolationException(
                    room_name=room_rules.RADIO_STUDIO,
                    detail=(
                        "You already have a Radio studio. "
                        "Extend it by placing adjacent segments instead of building another one."
                    ),
                )
            await crud.room.check_is_unique_room(db_session=db_session, obj_in=obj_in)

        await vault_service.withdraw_caps(db_session=db_session, vault_obj=vault, amount=price, commit=False)

        if merge_preview.merged:
            merge_result = await self.merge_adjacent_rooms(db_session=db_session, candidate=obj_in, commit=False)
            survivor = merge_result.room
            if merge_result.merged and survivor is not None:
                if crud.room.requires_recalculation(survivor):
                    await vault_service.recalculate_vault_attributes(
                        db_session=db_session,
                        vault_obj=vault,
                        room_obj=survivor,
                        action=RoomActionEnum.BUILD,
                        previous_capacity=merge_result.previous_capacity,
                        commit=False,
                    )

                await db_session.commit()
                await db_session.refresh(survivor)
                await event_bus.emit(
                    GameEvent.ROOM_BUILT,
                    vault.id,
                    {"room_type": survivor.name, "tier": survivor.tier, "room_id": str(survivor.id)},
                )
                return survivor, merge_result.created

            # Preview and write disagree only if the placement lock was lost; re-check before creating.
            await crud.room.check_is_unique_room(db_session=db_session, obj_in=obj_in)

        if obj_in.capacity_formula:
            room_size = obj_in.size if obj_in.size is not None else obj_in.size_min
            obj_in.capacity = crud.room.evaluate_capacity_formula(obj_in.capacity_formula, obj_in.tier, room_size)

        if obj_in.output_formula:
            room_size = obj_in.size if obj_in.size is not None else obj_in.size_min
            obj_in.output = crud.room.evaluate_output_formula(obj_in.output_formula, obj_in.tier, room_size)

        room_size = obj_in.size if obj_in.size is not None else obj_in.size_min
        obj_in.image_url = get_room_image_url(obj_in.name, tier=obj_in.tier, size=room_size, style=obj_in.room_style)

        obj_in_db: Room = await crud.room.create(db_session, obj_in=obj_in, commit=False)

        if vault.overseer_order and normalize_room_type(obj_in_db.name) == OVERSEERS_OFFICE_ROOM_TYPE:
            await resume_order(db_session, vault, "missing_at")
        if crud.room.requires_recalculation(obj_in_db):
            await vault_service.recalculate_vault_attributes(
                db_session=db_session, vault_obj=vault, room_obj=obj_in_db, action=RoomActionEnum.BUILD, commit=False
            )

        await db_session.commit()
        await db_session.refresh(obj_in_db)

        await event_bus.emit(
            GameEvent.ROOM_BUILT,
            vault.id,
            {"room_type": obj_in_db.name, "tier": obj_in_db.tier, "room_id": str(obj_in_db.id)},
        )

        return obj_in_db, True

    async def destroy_room(
        self,
        db_session: AsyncSession,
        room_id: UUID,
    ) -> Room:
        """Destroy a room and refund a portion of its cost."""
        try:
            room = await crud.room.get(db_session, room_id)
            async with vault_placement_guard(
                db_session,
                room.vault_id,
                conflict_detail=f"Vault {room.vault_id} is already being built in — try again",
            ):
                # The fight, its journal and its team would be deleted along with the room.
                await refuse_rooms_under_attack(db_session, room.vault_id, {room_id})
                return await self._destroy_transaction(db_session, room_id)
        except ValueError as e:
            raise VaultOperationException(detail=str(e)) from e

    async def _destroy_transaction(self, db_session: AsyncSession, room_id: UUID) -> Room:
        room = await crud.room.get(db_session, room_id)
        vault = await crud.vault.lock_for_update(db_session, room.vault_id)

        if room.name.lower() == "vault door":
            msg = "Cannot destroy the vault door. It is a critical structure and must remain in place."
            raise ValueError(msg)

        rooms = await crud.room.get_all_by_vault(db_session, room.vault_id)
        room_rules.validate_row_end_destroy(room, rooms)
        await room_rules.validate_elevator_destroy(db_session, room)
        if room.category == RoomTypeEnum.CAPACITY and room.ability == SPECIALEnum.CHARISMA:
            beds_left = (vault.population_max or 0) - (room.capacity or 0)
            occupied = await crud.vault.get_occupied_beds(db_session=db_session, vault_id=vault.id)
            if occupied > beds_left:
                raise NoLivingSpaceError(
                    f"Residents need these beds: {occupied} in use, {beds_left} left without this room. "
                    "Build more living space first."
                )

        # A demolished room must leave no dangling dispatch origin behind: clear the provenance pointing here before
        # the row goes, so the incident return pass reads "no posting to restore" instead of a room that no longer
        # exists.
        await crud.room.clear_origin_room_references(db_session, room_id)
        for training in await training_crud.get_active_by_room(db_session, room_id):
            await training_service.cancel_training(db_session, training.id, commit=False)
        # Release the crew before the row goes: the FK's SET NULL alone would leave them `working` with no
        # room, a state happiness_service reads as employed. Same release as the manual unassign path.
        for occupant in await crud.dweller.get_by_room(db_session, room_id):
            await crud.dweller.update(
                db_session,
                occupant.id,
                DwellerUpdate(room_id=None, status=DwellerStatusEnum.IDLE),
                commit=False,
            )
        await training_crud.detach_room_history(db_session, room_id)
        # Finished fights may still hold loot or owe helpers their way home; the vault door always stays.
        door = next((other for other in rooms if other.name.lower() == "vault door"), None)
        if door is not None:
            await incident_crud.move_to_room(db_session, [room_id], door.id)
        db_obj = await crud.room.delete(db_session, id=room_id, commit=False)

        if vault.overseer_order and normalize_room_type(db_obj.name) == OVERSEERS_OFFICE_ROOM_TYPE:
            now, _ = await vault_clock(db_session, vault.id)
            vault.overseer_order = {**vault.overseer_order, "missing_at": now.isoformat()}

        refund = room_rules.room_refund(db_obj)

        # The refund is written inside this transaction, but its RESOURCE_COLLECTED listeners open their own
        # session and lock the vault row for update. Emitting here would deadlock them against our own
        # uncommitted caps UPDATE, so the event waits until the transaction closes (the rush payout does the same).
        credited = await vault_service.deposit_caps(
            db_session=db_session,
            vault_obj=vault,
            amount=refund,
            track_earnings=False,
            commit=False,
            emit_event=False,
        )

        if crud.room.requires_recalculation(db_obj):
            await vault_service.recalculate_vault_attributes(
                db_session=db_session, vault_obj=vault, room_obj=db_obj, action=RoomActionEnum.DESTROY, commit=False
            )

        await db_session.commit()

        if credited > 0:
            await event_bus.emit(
                GameEvent.RESOURCE_COLLECTED,
                vault.id,
                {"resource_type": "caps", "amount": credited},
            )

        return db_obj

    async def upgrade_room(
        self,
        db_session: AsyncSession,
        room_id: UUID,
    ) -> Room:
        """Upgrade a room to the next tier."""
        try:
            return await self._upgrade(db_session, room_id)
        except ValueError as e:
            raise VaultOperationException(detail=str(e)) from e

    async def _upgrade(self, db_session: AsyncSession, room_id: UUID) -> Room:
        """Upgrade a room under the vault's placement lock, merging into an adjacent identical room."""
        room = await crud.room.get(db_session, room_id)
        async with vault_placement_guard(
            db_session,
            room.vault_id,
            conflict_detail=f"Vault {room.vault_id} is already being built in — try again",
        ):
            await db_session.refresh(room)
            return await self._upgrade_locked_transaction(db_session, room)

    async def apply_room_style(self, db_session: AsyncSession, room_id: UUID, style: str) -> Room:
        room = await crud.room.get(db_session, room_id)
        async with vault_placement_guard(
            db_session,
            room.vault_id,
            conflict_detail=f"Vault {room.vault_id} is already being built in — try again",
        ):
            await db_session.refresh(room)
            if style != "default":
                if style not in ROOM_STYLE_IMAGES.get(room.name, {}):
                    raise VaultOperationException(detail=f"{room.name} does not support the {style} theme")
                if room.tier < 3:
                    raise VaultOperationException(
                        detail=f"{room.name} must reach tier 3 before the {style} theme can be applied"
                    )
                if not await crud.vault_theme.is_crafted(db_session, room.vault_id, style):
                    raise VaultOperationException(
                        detail=f"Craft the {style} theme at the Theme workshop before applying it"
                    )
            room_size = room.size if room.size is not None else room.size_min
            image_url = get_room_image_url(room.name, tier=room.tier, size=room_size, style=style)
            return await crud.room.update(
                db_session,
                id=room.id,
                obj_in=RoomUpdate(room_style=style, image_url=image_url),
            )

    async def convert_room(self, db_session: AsyncSession, room_id: UUID, target_name: str) -> Room:
        """Turn a corridor into the room it reserved the slot for, in place."""
        try:
            room = await crud.room.get(db_session, room_id)
            async with vault_placement_guard(
                db_session,
                room.vault_id,
                conflict_detail=f"Vault {room.vault_id} is already being built in — try again",
            ):
                await db_session.refresh(room)
                return await self._convert_locked_transaction(db_session, room, target_name)
        except ValueError as e:
            raise VaultOperationException(detail=str(e)) from e

    async def _convert_locked_transaction(self, db_session: AsyncSession, room: Room, target_name: str) -> Room:
        """Validate the target at the corridor's anchor, charge the difference and merge like a build."""
        if not room_rules.is_corridor(room.name):
            raise VaultOperationException(detail="Only a corridor can be converted.")

        template = game_data_store.get_room(target_name)
        if template is None or template.name.lower() in {"vault door", "corridor"}:
            raise VaultOperationException(detail=f"Room cannot be built: {target_name}")
        if room.coordinate_x is None or room.coordinate_y is None:
            raise VaultOperationException(detail="This corridor has no grid position.")
        coordinate_x, coordinate_y = room.coordinate_x, room.coordinate_y

        vault = await crud.vault.lock_for_update(db_session, room.vault_id)
        target_size = template.size_min
        capacity = template.capacity
        if template.capacity_formula:
            capacity = crud.room.evaluate_capacity_formula(template.capacity_formula, template.tier, target_size)
        output = template.output
        if template.output_formula:
            output = crud.room.evaluate_output_formula(template.output_formula, template.tier, target_size)
        target = RoomCreate(
            vault_id=vault.id,
            name=template.name,
            category=template.category,
            ability=template.ability,
            population_required=template.population_required,
            base_cost=template.base_cost,
            incremental_cost=template.incremental_cost,
            t2_upgrade_cost=template.t2_upgrade_cost,
            t3_upgrade_cost=template.t3_upgrade_cost,
            capacity=capacity,
            output=output,
            size_min=template.size_min,
            size_max=template.size_max,
            size=target_size,
            tier=template.tier,
            coordinate_x=coordinate_x,
            coordinate_y=coordinate_y,
            image_url=get_room_image_url(template.name, tier=template.tier, size=target_size),
            capacity_formula=template.capacity_formula,
            output_formula=template.output_formula,
        )

        if target.category == RoomTypeEnum.PRODUCTION and crud.room.requires_recalculation(target):
            production_capacity_fields(target.ability)
        if not await vault_service.is_enough_dwellers(
            db_session=db_session, vault_id=vault.id, population_required=target.population_required
        ):
            raise InsufficientResourcesException(resource_name="dwellers", resource_amount=target.population_required)

        await room_rules.validate_build_placement(
            db_session,
            vault.id,
            target.name,
            coordinate_x,
            coordinate_y,
            target_size,
            tier=target.tier,
            exclude_room_id=room.id,
            require_adjacency=False,
        )

        merge_preview = await self.merge_adjacent_rooms(db_session=db_session, candidate=target, dry_run=True)
        if not merge_preview.merged:
            await crud.room.check_is_unique_room(db_session=db_session, obj_in=target)

        price = await crud.room.get_room_build_price(db_session=db_session, room_in=target)
        refund = room_rules.room_refund(room)
        credited = 0
        if price >= refund:
            await vault_service.withdraw_caps(
                db_session=db_session, vault_obj=vault, amount=price - refund, commit=False
            )
        else:
            credited = await vault_service.deposit_caps(
                db_session=db_session,
                vault_obj=vault,
                amount=refund - price,
                track_earnings=False,
                commit=False,
                emit_event=False,
            )

        converted = await crud.room.update(
            db_session,
            id=room.id,
            obj_in=RoomUpdate(
                name=target.name,
                category=target.category,
                ability=target.ability,
                population_required=target.population_required,
                base_cost=target.base_cost,
                incremental_cost=target.incremental_cost,
                t2_upgrade_cost=target.t2_upgrade_cost,
                t3_upgrade_cost=target.t3_upgrade_cost,
                capacity=capacity,
                output=output,
                size_min=target.size_min,
                size_max=target.size_max,
                size=target_size,
                tier=target.tier,
                image_url=target.image_url,
                room_style="default",
            ),
            commit=False,
        )
        converted.refund_caps = None
        converted.rush_stacks = 0
        converted.last_rush_at = None
        db_session.add(converted)

        if crud.room.requires_recalculation(converted):
            await vault_service.recalculate_vault_attributes(
                db_session=db_session,
                vault_obj=vault,
                room_obj=converted,
                action=RoomActionEnum.BUILD,
                previous_capacity=0,
                commit=False,
            )

        result = await self._join_neighbours(db_session, vault, converted)
        await db_session.commit()
        await db_session.refresh(result)
        if credited > 0:
            await event_bus.emit(
                GameEvent.RESOURCE_COLLECTED,
                vault.id,
                {"resource_type": "caps", "amount": credited},
            )

        await event_bus.emit(
            GameEvent.ROOM_BUILT,
            vault.id,
            {"room_type": result.name, "tier": result.tier, "room_id": str(result.id)},
        )
        return result

    async def _upgrade_locked_transaction(self, db_session: AsyncSession, room: Room) -> Room:
        """Apply the tier change and fuse any adjacent identical room while the lock is held."""
        max_tier = room.max_tier

        if room.tier >= max_tier:
            msg = f"Room {room.name} is already at maximum tier {max_tier}"
            raise ValueError(msg)

        if room.tier == 1 and room.t2_upgrade_cost:
            upgrade_cost = room.t2_upgrade_cost * room.segment_count
        elif room.tier == 2 and room.t3_upgrade_cost:
            upgrade_cost = room.t3_upgrade_cost * room.segment_count
        else:
            msg = f"No upgrade cost defined for room {room.name} at tier {room.tier}"
            raise ValueError(msg)

        vault = await crud.vault.lock_for_update(db_session, room.vault_id)
        await vault_service.withdraw_caps(db_session=db_session, vault_obj=vault, amount=upgrade_cost, commit=False)

        if room.refund_caps is not None:
            room.refund_caps += int(upgrade_cost * game_config.resource.destroy_room_refund_rate)
        old_tier = room.tier
        old_capacity = room.capacity
        room.tier += 1

        room_size = room.size if room.size is not None else room.size_min
        template = game_data_store.get_room(room.name)

        new_capacity = None
        new_output = None

        # Re-evaluate the template's own formula. The (tier + 4) ratio below only matches rooms whose capacity happens
        # to be proportional to it — storage scales with (tier + 1), so the ratio silently understates it.
        if template and template.capacity_formula:
            new_capacity = crud.room.evaluate_capacity_formula(template.capacity_formula, room.tier, room_size)
        elif room.capacity is not None:
            new_capacity = int(room.capacity * (room.tier + 4) / (old_tier + 4))

        if template and template.output_formula:
            new_output = crud.room.evaluate_output_formula(template.output_formula, room.tier, room_size)
        elif room.output is not None:
            new_output = int(room.output * (room.tier + 4) / (old_tier + 4))

        new_image_url = get_room_image_url(room.name, tier=room.tier, size=room_size, style=room.room_style)

        await crud.room.update(
            db_session=db_session,
            obj_in=RoomUpdate(tier=room.tier, capacity=new_capacity, output=new_output, image_url=new_image_url),
            id=room.id,
            commit=False,
        )

        room.capacity = new_capacity
        room.output = new_output

        if crud.room.requires_recalculation(room):
            await vault_service.recalculate_vault_attributes(
                db_session=db_session,
                vault_obj=vault,
                room_obj=room,
                action=RoomActionEnum.UPGRADE,
                previous_capacity=old_capacity,
                commit=False,
            )

        upgraded = {"room_type": room.name, "from_tier": old_tier, "to_tier": room.tier, "room_id": str(room.id)}
        # An upgrade can make this room identical to an adjacent one (same name and tier), so fuse them exactly like a
        # build does — otherwise same-tier neighbours built at different times never merge.
        result = await self._join_neighbours(db_session, vault, room)
        await db_session.commit()
        await db_session.refresh(result)

        await event_bus.emit(GameEvent.ROOM_UPGRADED, vault.id, upgraded)
        return result

    async def _join_neighbours(self, db_session: AsyncSession, vault: Vault, room: Room) -> Room:
        """Stage the merge with identical neighbours, so a refused merge undoes the caller's charge as well."""
        merge_result = await self.merge_adjacent_rooms(db_session, candidate=room, commit=False)
        if not merge_result.merged or merge_result.room is None:
            return room
        if crud.room.requires_recalculation(merge_result.room):
            await vault_service.recalculate_vault_attributes(
                db_session=db_session,
                vault_obj=vault,
                room_obj=merge_result.room,
                action=RoomActionEnum.BUILD,
                previous_capacity=merge_result.previous_capacity,
                commit=False,
            )
        return merge_result.room

    async def get_buildable_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
    ) -> list:
        """Get list of rooms that can be built in a vault.

        Excludes vault doors and unique rooms at their maximum footprint; a unique room below size_max stays
        buildable because a new segment merges into it.
        """
        from app.core.game_data import get_static_game_data

        data_store = await get_static_game_data()
        blocked_names = await crud.room.get_maxed_unique_room_names(db_session=db_session, vault_id=vault_id)
        return data_store.get_buildable_rooms(blocked_names)

    async def get_rooms_by_name_pattern(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        pattern: str,
    ) -> "list[Room]":
        """Rooms of a vault whose name matches a LIKE pattern (e.g. ``%radio%``)."""
        return await crud.room.get_by_name_pattern(db_session, vault_id, pattern)


# Singleton instance
room_service = RoomService()
