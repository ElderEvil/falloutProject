"""Service for intelligent dweller assignment to rooms."""

from collections.abc import Sequence
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import ADULT_AGE_GROUPS, AgeGroupEnum, DwellerStatusEnum, RoomTypeEnum, SPECIALEnum
from app.core.game_config import game_config
from app.crud import training as training_crud
from app.crud.dweller import determine_status_for_room
from app.models.dweller import Dweller
from app.models.room import Room
from app.schemas.dweller import DwellerUpdate
from app.services.room_assignment_policy import (
    ABILITY_TO_STAT_MAP,
    calculate_room_capacity,
    validate_room_worker_capacity,
)
from app.services.training_service import training_service
from app.utils.dweller_availability import DwellerAction, purposeful_action_error
from app.utils.exceptions import OverseersOfficeRequiredException, ResourceConflictException, VaultOperationException
from app.utils.objective_constants import normalize_room_type
from app.utils.room_rules import is_barbershop
from app.utils.time import utcnow

PRODUCTION_ABILITIES = [
    SPECIALEnum.STRENGTH,
    SPECIALEnum.AGILITY,
    SPECIALEnum.PERCEPTION,
]

MEDSCI_ABILITIES = [SPECIALEnum.INTELLIGENCE]
RADIO_ABILITIES = [SPECIALEnum.CHARISMA]
OVERSEERS_OFFICE_ROOM_TYPE = "overseers_office"
RESPONSE_ABILITIES = [SPECIALEnum.ENDURANCE]
# CAPACITY + ENDURANCE is the storage room family; Living Quarters are CAPACITY + CHARISMA and stay out of
# every pass - auto-assignment would post dwellers there to rest, which is not a work posting.
STORAGE_ABILITIES = [SPECIALEnum.ENDURANCE]
TRAINING_ABILITIES = list(SPECIALEnum)


class DwellerAssignmentService:
    def _calculate_room_capacity(self, room: Room) -> int:
        """Calculate room capacity (2 dwellers per 3 size units); the Barbershop takes no one."""
        if is_barbershop(room.name):
            return 0
        room_size = room.size if room.size is not None else room.size_min
        return calculate_room_capacity(room_size)

    async def _get_available_slots(self, room: Room, db_session: AsyncSession) -> int:
        """Get available slots in a room."""
        current_dwellers = await crud.dweller.count_in_room(
            db_session, room.id, include_apprentices=room.category != RoomTypeEnum.PRODUCTION
        )
        max_capacity = self._calculate_room_capacity(room)
        return max(0, max_capacity - current_dwellers)

    @staticmethod
    def _record_assignment(
        assignments: list[dict[str, str]],
        assigned_dweller_ids: set,
        dweller_id: UUID,
        room: Room,
    ) -> None:
        """Append one assignment row and mark the dweller as placed."""
        assignments.append({"dweller_id": str(dweller_id), "room_id": str(room.id), "room_name": room.name})
        assigned_dweller_ids.add(dweller_id)

    async def _try_claim_worker_slot(self, db_session: AsyncSession, room: Room) -> bool:
        """Take the room's occupancy lock and re-check capacity; False means skip this room."""
        try:
            await validate_room_worker_capacity(db_session, room)
        except ResourceConflictException:
            return False
        return True

    @staticmethod
    async def _ensure_overseers_office(db_session: AsyncSession, vault_id: UUID) -> None:
        """Refuse a vault-wide pass until the Overseer's Office exists.

        Weekly assignment is an Overseer decision, so it belongs to the office rather than to any single room.
        Names go through the objective room-type aliases so renamed and legacy rows still count.
        """
        room_names = await crud.room.get_names_by_vault(db_session, vault_id)
        if not any(normalize_room_type(name) == OVERSEERS_OFFICE_ROOM_TYPE for name in room_names):
            raise OverseersOfficeRequiredException

    async def _release_active_training(self, db_session: AsyncSession, dweller: Dweller) -> None:
        """Cancel a live training session before the dweller is posted elsewhere.

        `DwellerService.update_dweller` does this whenever `room_id` changes, but the assignment
        passes write the dweller row directly. Leaving the session ACTIVE keeps counting it against
        the training room's capacity, so ghost rows eventually make every room read full and refuse
        new trainees.
        """
        active_training = await training_crud.training.get_active_by_dweller(db_session, dweller.id)
        if active_training is not None:
            await training_service.cancel_training(
                db_session, active_training.id, dweller=dweller, commit=False, require_active=False
            )

    async def _persist_room_assignment(self, db_session: AsyncSession, dweller_id: UUID, room: Room) -> bool:
        """Persist a standard worker placement (room + derived status); False leaves it unassigned."""
        if not await self._try_claim_worker_slot(db_session, room):
            return False
        dweller = await crud.dweller.get(db_session, dweller_id)
        if dweller is not None:
            await self._release_active_training(db_session, dweller)
        await crud.dweller.update(
            db_session,
            dweller_id,
            DwellerUpdate(room_id=room.id, status=determine_status_for_room(room.category, room.name)),
            commit=False,
        )
        return True

    @staticmethod
    def _workers_only(dwellers: Sequence[Dweller]) -> list[Dweller]:
        """Drop dwellers whose age or state bars work postings."""
        return [d for d in dwellers if purposeful_action_error(d, DwellerAction.WORK) is None]

    @staticmethod
    def _sort_by_ability(
        dwellers: Sequence[Dweller],
        ability: SPECIALEnum,
        *,
        reverse: bool = True,
    ) -> list[Dweller]:
        """Order dwellers by the SPECIAL stat backing an ability, id breaking ties.

        Without the id tiebreak, equal stats leave the winner to row order, so which
        dweller takes a scarce slot changes between otherwise identical runs.
        """
        stat_name = ABILITY_TO_STAT_MAP[ability]
        return sorted(
            dwellers,
            key=lambda d: (getattr(d, stat_name), str(d.id)),
            reverse=reverse,
        )

    @staticmethod
    def _total_special(dweller: Dweller) -> int:
        """Sum of all 7 SPECIAL stats (crafting rooms have no fixed ability)."""
        return sum(int(getattr(dweller, name) or 0) for name in ABILITY_TO_STAT_MAP.values())

    @staticmethod
    def _result(
        assignments: list[dict[str, str]],
        eligible_workers: int,
        eligible_apprentices: int = 0,
    ) -> dict[str, int | list[dict[str, str]]]:
        """Build the auto-assign payload from the placements and the pool they drew on."""
        return {
            "assigned_count": len(assignments),
            "eligible_count": eligible_workers + eligible_apprentices,
            "assignments": assignments,
        }

    async def _assign_dweller_to_room(
        self,
        dweller: Dweller,
        room: Room,
        db_session: AsyncSession,
        assignments: list[dict[str, str]],
        assigned_dweller_ids: set,
    ) -> bool:
        """Assign a single dweller to a room and record the assignment; False leaves it unassigned."""
        if room.category == RoomTypeEnum.TRAINING:
            if not await self._try_claim_worker_slot(db_session, room):
                return False
            try:
                await training_service.start_training(db_session, dweller.id, room.id, commit=False)
            except ResourceConflictException, VaultOperationException:
                # Session capacity is counted from active trainings, not room occupancy, so a room can
                # pass the slot claim and still be full. Skip it instead of aborting the whole pass.
                return False
        elif not await self._persist_room_assignment(db_session, dweller.id, room):
            return False

        self._record_assignment(assignments, assigned_dweller_ids, dweller.id, room)
        return True

    def _filter_rooms_by_abilities(self, rooms: list[Room], abilities: list[SPECIALEnum]) -> list[Room]:
        """Filter rooms by a list of abilities."""
        ability_rooms = []
        for ability in abilities:
            ability_rooms.extend([r for r in rooms if r.ability == ability])
        return ability_rooms

    async def _calculate_total_slots(
        self,
        ability_rooms: list[Room],
        db_session: AsyncSession,
    ) -> tuple[list[tuple[Room, int]], int]:
        """Calculate total available slots across rooms. Returns room_slots list and total."""
        room_slots = []
        total_slots = 0
        for room in ability_rooms:
            slots = await self._get_available_slots(room, db_session)
            if slots > 0:
                room_slots.append((room, slots))
                total_slots += slots
        return room_slots, total_slots

    async def _assign_ability_dwellers(
        self,
        ability: SPECIALEnum,
        ability_rooms: list[Room],
        db_session: AsyncSession,
        unassigned_dwellers: Sequence[Dweller],
        assignments: list[dict[str, str]],
        assigned_dweller_ids: set,
        dwellers_for_tier: int,
        prefer_lowest_stat: bool = False,
    ) -> list[Dweller]:
        """Assign dwellers for a specific ability. Returns updated unassigned dwellers list."""
        ability_specific_rooms = [r for r in ability_rooms if r.ability == ability]
        if not ability_specific_rooms:
            return list(unassigned_dwellers)

        ability_slots, ability_total = await self._calculate_total_slots(ability_specific_rooms, db_session)

        if ability_total == 0:
            return list(unassigned_dwellers)

        eligible_dwellers = [d for d in unassigned_dwellers if d.id not in assigned_dweller_ids]
        if all(room.category == RoomTypeEnum.TRAINING for room in ability_specific_rooms):
            stat_name = ABILITY_TO_STAT_MAP[ability]
            eligible_dwellers = [
                dweller
                for dweller in eligible_dwellers
                if getattr(dweller, stat_name) < game_config.training.special_stat_max
            ]
        sorted_dwellers = self._sort_by_ability(eligible_dwellers, ability, reverse=not prefer_lowest_stat)

        for room, slots in ability_slots:
            if not sorted_dwellers:
                break

            proportion = slots / ability_total
            target_for_room = max(1, int(dwellers_for_tier * proportion))
            actual_for_room = min(target_for_room, slots, len(sorted_dwellers))

            for _ in range(actual_for_room):
                if not sorted_dwellers:
                    break
                dweller = sorted_dwellers[0]
                if not await self._assign_dweller_to_room(dweller, room, db_session, assignments, assigned_dweller_ids):
                    break
                sorted_dwellers.pop(0)

        return [d for d in unassigned_dwellers if d.id not in assigned_dweller_ids]

    async def _assign_to_rooms_proportional(
        self,
        rooms: list[Room],
        abilities: list[SPECIALEnum],
        db_session: AsyncSession,
        unassigned_dwellers: Sequence[Dweller],
        assignments: list[dict[str, str]],
        assigned_dweller_ids: set,
        prefer_lowest_stat: bool = False,
    ) -> list[Dweller]:
        """Assign dwellers to rooms with proportional fill within the tier."""
        if not unassigned_dwellers or not rooms:
            return list(unassigned_dwellers)

        ability_rooms = self._filter_rooms_by_abilities(rooms, abilities)
        if not ability_rooms:
            return list(unassigned_dwellers)

        _room_slots, total_slots = await self._calculate_total_slots(ability_rooms, db_session)
        if total_slots == 0:
            return list(unassigned_dwellers)

        dwellers_for_tier = min(len(unassigned_dwellers), total_slots)

        for ability in abilities:
            if not unassigned_dwellers:
                break

            unassigned_dwellers = await self._assign_ability_dwellers(
                ability,
                ability_rooms,
                db_session,
                unassigned_dwellers,
                assignments,
                assigned_dweller_ids,
                dwellers_for_tier,
                prefer_lowest_stat,
            )

        return list(unassigned_dwellers)

    async def _assign_crafting_rooms(
        self,
        db_session: AsyncSession,
        rooms: list[Room],
        unassigned_dwellers: Sequence[Dweller],
        assignments: list[dict[str, str]],
        assigned_dweller_ids: set,
    ) -> list[Dweller]:
        """Fill crafting rooms with unassigned adults ranked by total SPECIAL (highest first).

        Crafting rooms have no fixed SPECIAL ability (it varies per recipe), so the
        total SPECIAL sum is the ranking heuristic. Returns the still-unassigned dwellers.
        """
        if not rooms or not unassigned_dwellers:
            return list(unassigned_dwellers)

        ranked = sorted(
            (d for d in unassigned_dwellers if d.id not in assigned_dweller_ids),
            key=self._total_special,
            reverse=True,
        )

        for room in rooms:
            if not ranked:
                break
            available_slots = await self._get_available_slots(room, db_session)
            if available_slots <= 0:
                continue
            consumed = 0
            for dweller in ranked[:available_slots]:
                if not await self._persist_room_assignment(db_session, dweller.id, room):
                    break
                self._record_assignment(assignments, assigned_dweller_ids, dweller.id, room)
                consumed += 1
            ranked = ranked[consumed:]

        return [d for d in unassigned_dwellers if d.id not in assigned_dweller_ids]

    async def _assign_room_apprentices(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        rooms: list[Room],
        assignments: list[dict[str, str]],
        assigned_dweller_ids: set,
        age_group: AgeGroupEnum | None = None,
    ) -> int:
        """Fill one vacant apprentice slot per production room from unassigned youth.

        Outside worker capacity: max one youth per room, none where an apprentice trains; adult-only runs skip.
        Vault row locked for the whole pass and writes staged for the calling operation's commit;
        uq_dweller_active_apprentice_room backstops races.
        """
        if age_group in ADULT_AGE_GROUPS:
            return 0

        await crud.dweller.lock_vault(db_session, vault_id)

        candidates = [
            d
            for d in await crud.dweller.get_unassigned_youth(db_session, vault_id)
            if d.id not in assigned_dweller_ids and not d.is_mature and (age_group is None or d.age_group == age_group)
        ]
        eligible_apprentices = len(candidates)
        if not candidates:
            return 0

        for room in rooms:
            if not candidates:
                break
            if room.category != RoomTypeEnum.PRODUCTION or room.ability is None:
                continue
            occupants = await crud.dweller.count_in_room(db_session, room.id)
            workers = await crud.dweller.count_in_room(db_session, room.id, include_apprentices=False)
            if occupants > workers:
                continue

            stat_name = ABILITY_TO_STAT_MAP[room.ability]
            youth = max(candidates, key=lambda d: (getattr(d, stat_name), str(d.id)))
            await crud.dweller.update(
                db_session,
                youth.id,
                {
                    "room_id": room.id,
                    "status": determine_status_for_room(room.category, room.name),
                    "apprentice_stat": room.ability,
                    "apprentice_started_at": utcnow(),
                },
                commit=False,
            )
            self._record_assignment(assignments, assigned_dweller_ids, youth.id, room)
            candidates.remove(youth)

        return eligible_apprentices

    async def unassign_all_dwellers(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
    ) -> dict[str, int]:
        """Unassign all dwellers from their rooms in the specified vault."""
        dwellers = await crud.dweller.get_multi_by_vault(db_session, vault_id=vault_id, limit=10000)
        unassigned_count = 0
        from app.services.combat.arena_service import arena_service

        arena_room_ids = {room.id for room in await crud.room.get_by_category(db_session, vault_id, RoomTypeEnum.ARENA)}
        # One query beats a lookup per dweller, and the vault's session set is small by design.
        active_trainings = {
            training.dweller_id: training
            for training in await training_crud.training.get_active_by_vault(db_session, vault_id)
        }

        for dweller in dwellers:
            if dweller.room_id is not None:
                active_training = active_trainings.get(dweller.id)
                if active_training is not None:
                    # The snapshot is unlocked: a session may have finished before we got here.
                    await training_service.cancel_training(
                        db_session, active_training.id, dweller=dweller, commit=False, require_active=False
                    )
                if dweller.room_id in arena_room_ids:
                    await arena_service.clear_fighter_slots_for_dweller(db_session, dweller.id, commit=False)
                await crud.dweller.update(
                    db_session,
                    dweller.id,
                    DwellerUpdate(room_id=None, status=DwellerStatusEnum.IDLE),
                    commit=False,
                )
                unassigned_count += 1

        await db_session.commit()

        return {"unassigned_count": unassigned_count}

    async def auto_assign_production_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        age_group: AgeGroupEnum | None = None,
    ) -> dict[str, int | list[dict[str, str]]]:
        """Intelligently assign unassigned dwellers to production rooms based on SPECIAL stats.
        Priority order: Power Plant (Strength) -> Diner (Agility) -> Water Treatment (Perception).
        """
        # Vault row first: quest start takes vault-then-dweller, so every writer must match or deadlock.
        await crud.dweller.lock_vault(db_session, vault_id)
        await self._ensure_overseers_office(db_session, vault_id)
        all_production_rooms = [
            room
            for room in await crud.room.get_by_category(db_session, vault_id, RoomTypeEnum.PRODUCTION)
            if room.ability in PRODUCTION_ABILITIES
        ]

        unassigned_dwellers = self._workers_only(
            await crud.dweller.get_unassigned_adults(db_session, vault_id, age_group)
        )
        eligible_workers = len(unassigned_dwellers)

        assignments: list[dict[str, str]] = []
        assigned_dweller_ids: set = set()

        for ability in PRODUCTION_ABILITIES:
            if not unassigned_dwellers:
                break

            ability_rooms = [r for r in all_production_rooms if r.ability == ability]

            for room in ability_rooms:
                if not unassigned_dwellers:
                    break

                available_slots = await self._get_available_slots(room, db_session)
                if available_slots <= 0:
                    continue

                sorted_dwellers = self._sort_by_ability(
                    [d for d in unassigned_dwellers if d.id not in assigned_dweller_ids], ability
                )

                for dweller in sorted_dwellers[:available_slots]:
                    if not await self._persist_room_assignment(db_session, dweller.id, room):
                        break
                    self._record_assignment(assignments, assigned_dweller_ids, dweller.id, room)

            unassigned_dwellers = [d for d in unassigned_dwellers if d.id not in assigned_dweller_ids]

        eligible_apprentices = await self._assign_room_apprentices(
            db_session, vault_id, all_production_rooms, assignments, assigned_dweller_ids, age_group
        )
        # One transaction owner: every placement above staged its writes.
        await db_session.commit()
        return self._result(assignments, eligible_workers, eligible_apprentices)

    async def auto_assign_training_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        age_group: AgeGroupEnum | None = None,
    ) -> dict[str, int | list[dict[str, str]]]:
        """Assign idle dwellers to training rooms, prioritizing their lowest eligible SPECIAL stat."""
        await crud.dweller.lock_vault(db_session, vault_id)
        await self._ensure_overseers_office(db_session, vault_id)
        training_rooms = await crud.room.get_by_category(db_session, vault_id, RoomTypeEnum.TRAINING)
        unassigned_dwellers = self._workers_only(
            await crud.dweller.get_unassigned_adults(db_session, vault_id, age_group)
        )
        assignments: list[dict[str, str]] = []

        await self._assign_to_rooms_proportional(
            training_rooms,
            TRAINING_ABILITIES,
            db_session,
            unassigned_dwellers,
            assignments,
            set(),
            prefer_lowest_stat=True,
        )
        await db_session.commit()
        return self._result(assignments, len(unassigned_dwellers))

    async def auto_assign_crafting_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        age_group: AgeGroupEnum | None = None,
    ) -> dict[str, int | list[dict[str, str]]]:
        """Fill crafting rooms with unassigned adults ranked by total SPECIAL (highest first)."""
        await crud.dweller.lock_vault(db_session, vault_id)
        await self._ensure_overseers_office(db_session, vault_id)
        crafting_rooms = await crud.room.get_by_category(db_session, vault_id, RoomTypeEnum.CRAFTING)
        unassigned_dwellers = self._workers_only(
            await crud.dweller.get_unassigned_adults(db_session, vault_id, age_group)
        )
        assignments: list[dict[str, str]] = []

        await self._assign_crafting_rooms(db_session, crafting_rooms, unassigned_dwellers, assignments, set())
        await db_session.commit()
        return self._result(assignments, len(unassigned_dwellers))

    async def auto_assign_all_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        age_group: AgeGroupEnum | None = None,
    ) -> dict[str, int | list[dict[str, str]]]:
        """Intelligently assign unassigned dwellers to ALL room types based on SPECIAL stats.

        Priority: Production -> Med/Science -> Radio -> Training -> Response -> Storage -> Crafting.
        Utility rooms come after training so adding them cannot starve a vault's progression, and crafting
        stays last because its rooms have no SPECIAL of their own.
        """
        await crud.dweller.lock_vault(db_session, vault_id)
        await self._ensure_overseers_office(db_session, vault_id)
        all_rooms = await crud.room.get_by_categories(
            db_session,
            vault_id,
            [
                RoomTypeEnum.PRODUCTION,
                RoomTypeEnum.MISC,
                RoomTypeEnum.TRAINING,
                RoomTypeEnum.CRAFTING,
                RoomTypeEnum.CAPACITY,
                RoomTypeEnum.RESPONSE,
            ],
        )

        production_rooms = [r for r in all_rooms if r.category == RoomTypeEnum.PRODUCTION]
        medsci_rooms = [
            r for r in all_rooms if r.category == RoomTypeEnum.MISC and r.ability == SPECIALEnum.INTELLIGENCE
        ]
        # Radio studios are PRODUCTION + CHARISMA in the catalog; the MISC check keeps any older row working.
        radio_rooms = [
            r
            for r in all_rooms
            if r.ability == SPECIALEnum.CHARISMA and r.category in (RoomTypeEnum.PRODUCTION, RoomTypeEnum.MISC)
        ]
        response_rooms = [r for r in all_rooms if r.category == RoomTypeEnum.RESPONSE]
        storage_rooms = [
            r for r in all_rooms if r.category == RoomTypeEnum.CAPACITY and r.ability == SPECIALEnum.ENDURANCE
        ]
        training_rooms = [r for r in all_rooms if r.category == RoomTypeEnum.TRAINING]
        crafting_rooms = [r for r in all_rooms if r.category == RoomTypeEnum.CRAFTING]

        unassigned_dwellers = self._workers_only(
            await crud.dweller.get_unassigned_adults(db_session, vault_id, age_group)
        )
        eligible_workers = len(unassigned_dwellers)

        assignments: list[dict[str, str]] = []
        assigned_dweller_ids: set = set()

        for rooms, abilities, prefer_lowest_stat in (
            (production_rooms, PRODUCTION_ABILITIES, False),
            (medsci_rooms, MEDSCI_ABILITIES, False),
            (radio_rooms, RADIO_ABILITIES, False),
            (training_rooms, TRAINING_ABILITIES, True),
            (response_rooms, RESPONSE_ABILITIES, False),
            (storage_rooms, STORAGE_ABILITIES, False),
        ):
            unassigned_dwellers = await self._assign_to_rooms_proportional(
                rooms,
                abilities,
                db_session,
                unassigned_dwellers,
                assignments,
                assigned_dweller_ids,
                prefer_lowest_stat,
            )

        unassigned_dwellers = await self._assign_crafting_rooms(
            db_session, crafting_rooms, unassigned_dwellers, assignments, assigned_dweller_ids
        )

        eligible_apprentices = await self._assign_room_apprentices(
            db_session, vault_id, production_rooms, assignments, assigned_dweller_ids, age_group
        )
        await db_session.commit()
        return self._result(assignments, eligible_workers, eligible_apprentices)


dweller_assignment_service = DwellerAssignmentService()
