"""Vault seeding: initialize a fresh vault with rooms, dwellers, items, and families.

Orchestrated by ``VaultService.initiate_vault`` (the sole transaction owner for
vault creation) in ``app.services.vault_service``; no function here commits on
its own except the multi-stage create initial rooms/junk boundaries that are
part of that operation.
"""

import logging
import random
from datetime import timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import (
    AgeGroupEnum,
    DwellerStatusEnum,
    GenderEnum,
    HazardTeam,
    RarityEnum,
    RoomTypeEnum,
    SPECIALEnum,
)
from app.core.game_config import game_config
from app.core.game_data import get_static_game_data
from app.core.grid_config import SHAFT_X
from app.crud import dweller as dweller_crud
from app.crud import outfit as outfit_crud
from app.crud import pet as pet_crud
from app.crud import room as room_crud
from app.crud import team_crud
from app.crud import weapon as weapon_crud
from app.crud.relationship import relationship_crud
from app.crud.storage import storage as storage_crud
from app.crud.vault_theme import vault_theme as vault_theme_crud
from app.models import Dweller, Room
from app.models.outfit import Outfit
from app.models.team import ACTIVE_STATUS, TeamMember
from app.models.vault import Vault
from app.models.weapon import Weapon
from app.schemas.dweller import DwellerCreateCommonOverride, DwellerUpdate
from app.schemas.room import RoomCreate, RoomCreateWithoutVaultID
from app.services.family.breeding_service import conception_potential
from app.services.room_assignment_policy import calculate_room_capacity
from app.services.training_service import training_service
from app.services.vault.seed_types import (
    BOOSTED_CRAFTING_ROOM_SPECS,
    BOOSTED_EQUIPPED_PETS,
    BOOSTED_LEGENDARY_DWELLER_COUNT,
    BOOSTED_MERGED_LIVING_ROOM,
    BOOSTED_SEED_JUNK,
    BOOSTED_SEED_OUTFITS,
    BOOSTED_SEED_PETS,
    BOOSTED_TRAINING_STATS,
    BOOSTED_WORKER_OUTFITS,
    SEED_OUTFITS,
    SEED_WEAPONS,
    SEEDED_CHILD_AGE_HOURS,
    SEEDED_COUPLE_AFFINITY,
    SEEDED_COUPLE_STAGE,
    SEEDED_FAMILIES_BOOSTED,
    SEEDED_FAMILIES_STANDARD,
    YOUTH_APPRENTICE_BIRTH_AGE_HOURS,
    CreatedRooms,
    PreparedRooms,
)
from app.utils.dweller_roster import group_dwellers_by_room
from app.utils.exceptions import (
    ResourceConflictException,
    ResourceNotFoundException,
    ValidationException,
    VaultOperationException,
)
from app.utils.happiness import clamp_happiness
from app.utils.item_factory import build_catalog_item, build_junk, build_outfit, build_pet, build_weapon
from app.utils.junk_assets import get_junk_image_url
from app.utils.room_assets import get_room_image_url
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


def build_room(
    rooms_by_name: dict[str, RoomCreateWithoutVaultID],
    name: str,
    vault_id: UUID,
    x: int,
    y: int,
    size: int | None = None,
    tier: int = 1,
) -> RoomCreate:
    template = rooms_by_name.get(name.lower())
    if template is None:
        raise ValidationException(detail=f"Room template '{name}' not found")
    data = template.model_dump()
    size = size if size is not None else data["size_min"]
    if size > data["size_max"]:
        raise ValidationException(detail=f"Room '{name}' cannot span {size} units (max {data['size_max']})")
    if data.get("capacity_formula"):
        data["capacity"] = room_crud.evaluate_capacity_formula(data["capacity_formula"], tier, size)
    if data.get("output_formula"):
        data["output"] = room_crud.evaluate_output_formula(data["output_formula"], tier, size)
    data.update(vault_id=vault_id, size=size, tier=tier, coordinate_x=x, coordinate_y=y)
    if size != data["size_min"]:
        data["image_url"] = get_room_image_url(data["name"], tier=tier, size=size)
    return RoomCreate(**data)


def prepare_initial_rooms(
    rooms: list[RoomCreateWithoutVaultID],
    vault_id: UUID,
    is_boosted: bool,
    scenario_start: bool = False,
) -> PreparedRooms:
    rooms_by_name = {r.name.lower(): r for r in rooms}

    def mk(specs: list[tuple[str, int, int]]) -> list[RoomCreate]:
        return [build_room(rooms_by_name, n, vault_id, x, y) for n, x, y in specs]

    def mk_sized(specs: list[tuple[str, int, int, int]]) -> list[RoomCreate]:
        return [build_room(rooms_by_name, n, vault_id, x, y, size=s) for n, x, y, s in specs]

    elevator_levels = 5 if is_boosted else 4
    infrastructure = mk([("vault door", 0, 0), *[("elevator", SHAFT_X, level) for level in range(elevator_levels)]])
    if is_boosted:
        # Boosted blocks read top to bottom: level 1 is the training block, level 2 holds the storage row with medbay
        # and science lab side by side, level 3 the living block; the storage row fuses at seed time.
        capacity_specs = [
            ("living room", 22, 3, 3),
            ("storage room", 7, 2, 3),
            ("storage room", 10, 2, 3),
            ("storage room", 13, 2, 3),
        ]
    else:
        # The retired Radio Studio slot becomes living space. The adjacent second segment keeps the capacity row
        # contiguous and lets the pair merge.
        capacity_specs = [
            ("living room", 7, 1, 3),
            ("storage room", 7, 2, 3),
            ("living room", 7, 3, 3),
            ("living room", 10, 3, 3),
        ]
    capacity = mk_sized(capacity_specs)
    if scenario_start and not is_boosted:
        # Scenario starts add one more segment to the same living-room row.
        capacity.extend(mk_sized([("living room", 13, 3, 3)]))
    if is_boosted:
        # Keep the size-9 living room between the two base rooms: the housing row stays contiguous without merging
        # away a seeded household's room.
        merged_name, merged_x, merged_y, merged_size = BOOSTED_MERGED_LIVING_ROOM
        capacity.append(build_room(rooms_by_name, merged_name, vault_id, merged_x, merged_y, size=merged_size))
        capacity.append(build_room(rooms_by_name, "living room", vault_id, 10, 3))
    if is_boosted:
        # The boosted room set draws ~51.5 power/min, so the generator seeds at its final size-6 footprint at (0, 1):
        # same footprint, capacity (300), output (58) and art as a fused pair, without the seed-time merge round-trip.
        production = [build_room(rooms_by_name, "power generator", vault_id, 0, 1, size=6, tier=2)]
        production += mk_sized([("diner", 3, 2, 3), ("water treatment", 3, 3, 3)])
        production += mk([("science lab", 19, 2), ("medbay", 16, 2)])
    else:
        production = mk([("power generator", 3, 1), ("diner", 3, 2), ("water treatment", 3, 3)])
    # Only boosted starts bypass the radio studio's population gate.
    misc = mk([("radio studio", 7, 3), ("overseer's office", 22, 2), ("response station", 13, 0)]) if is_boosted else []
    arena = mk([("arena", 7, 0)] if is_boosted else [])
    crafting = mk(list(BOOSTED_CRAFTING_ROOM_SPECS)) if is_boosted else []
    training = mk(
        [
            ("weight room", 7, 1),
            ("athletics room", 10, 1),
            ("game room", 13, 1),
            ("lounge", 16, 1),
            ("armory", 19, 1),
            ("classroom", 22, 1),
            ("fitness room", 25, 1),
        ]
        if is_boosted
        else []
    )
    return PreparedRooms(
        infrastructure=infrastructure,
        capacity=capacity,
        production=production,
        misc=misc,
        training=training,
        arena=arena,
        crafting=crafting,
    )


async def create_initial_rooms(
    db_session: AsyncSession,
    vault: Vault,
    prepared: PreparedRooms,
    *,
    commit: bool = True,
) -> tuple[Vault, CreatedRooms]:
    """Create the starter rooms; ``commit=False`` stages every row for the caller's commit."""

    async def create_batch(rooms: list[RoomCreate]) -> list[Room]:
        return [await room_crud.create(db_session, r, commit=commit) for r in rooms]

    for r in prepared.infrastructure:
        await room_crud.create(db_session, r, commit=commit)

    created_capacity = await create_batch(prepared.capacity)
    for room in created_capacity:
        if room.category == RoomTypeEnum.CAPACITY:
            if room.ability == SPECIALEnum.CHARISMA:
                vault.population_max = (vault.population_max or 0) + (room.capacity or 0)
            elif room.ability == SPECIALEnum.ENDURANCE and room.capacity:
                await storage_crud.adjust_max_space(db_session, vault.id, room.capacity, commit=commit)

    if commit:
        await db_session.commit()
    else:
        await db_session.flush()
    await db_session.refresh(vault)

    created_production = await create_batch(prepared.production)
    for room in created_production:
        if room.ability and room.capacity:
            match room.ability.value.lower():
                case "strength":
                    vault.power_max += room.capacity
                case "agility":
                    vault.food_max += room.capacity
                case "perception":
                    vault.water_max += room.capacity

    created_misc = await create_batch(prepared.misc)
    created_training = await create_batch(prepared.training)
    created_arena = await create_batch(prepared.arena)
    created_crafting = await create_batch(prepared.crafting)

    if commit:
        await db_session.commit()
    else:
        await db_session.flush()
    await db_session.refresh(vault)
    for room in (
        created_production + created_training + created_misc + created_capacity + created_arena + created_crafting
    ):
        await db_session.refresh(room)

    await merge_adjacent_seed_rooms(db_session, vault.id, commit=commit)

    return vault, CreatedRooms(
        production=created_production,
        training=created_training,
        misc=created_misc,
        capacity=created_capacity,
        arena=created_arena,
        crafting=created_crafting,
    )


async def merge_adjacent_seed_rooms(db_session: AsyncSession, vault_id: UUID, *, commit: bool = True) -> None:
    """Fuse adjacent same-name seed rooms (the boosted storage row) via the merge flow."""
    from app.services.room_service import room_service

    await room_service.backfill_merge_rooms_for_vault(db_session, vault_id, dry_run=False, commit=commit)


def roll_initial_rarity(is_boosted: bool) -> RarityEnum:
    """Roll RARE for initial seeded dwellers; boosted vaults use the higher chance."""
    vault_start = game_config.vault_start
    chance = vault_start.boosted_rare_chance if is_boosted else vault_start.standard_rare_chance
    return RarityEnum.RARE if random.random() < chance else RarityEnum.COMMON


async def _room_has_worker_slot(db_session: AsyncSession, room: Room) -> bool:
    """Whether a room still has a seeded worker slot under the assignment policy's own count.

    Seeding runs before any player exists, so it takes no advisory lock; it only has to agree with
    ``validate_room_worker_capacity`` about the slot count, counting apprentices the same way.
    """
    capacity = calculate_room_capacity(room.size if room.size is not None else room.size_min)
    if capacity <= 0:
        return True
    occupants = await dweller_crud.count_in_room(
        db_session, room.id, include_apprentices=room.category != RoomTypeEnum.PRODUCTION
    )
    return occupants < capacity


async def seed_working_dweller(
    db_session: AsyncSession,
    vault_id: UUID,
    room: Room,
    boosted_stat: SPECIALEnum,
    is_boosted: bool,
    *,
    gender: GenderEnum | None = None,
) -> Dweller:
    from app.services.dweller_service import dweller_service

    dweller_obj = await dweller_service.create_random_dweller(
        db_session,
        vault_id,
        DwellerCreateCommonOverride(special_boost=boosted_stat, gender=gender),
        rarity=RarityEnum.COMMON if gender else roll_initial_rarity(is_boosted),
        enforce_capacity=False,
        commit=False,
    )
    if not await _room_has_worker_slot(db_session, room):
        # The crew formulas count a boosted segment as three workers while the assignment policy allows two
        # per three size units, so a multi-segment production room used to seed one worker past its cap and
        # no move path could ever undo it. The dweller is still created: it joins the vault unassigned and
        # the assignment pass posts it once a room opens up.
        logger.warning("Room %s is at worker capacity; dweller %s seeded unassigned", room.name, dweller_obj.id)
        return dweller_obj
    await dweller_crud.update(
        db_session=db_session,
        id=dweller_obj.id,
        obj_in=DwellerUpdate(room_id=room.id, status=DwellerStatusEnum.WORKING),
        commit=False,
    )
    dweller_obj.room_id = room.id
    logger.info("Dweller %s assigned to %s", dweller_obj.id, room.name)
    return dweller_obj


async def equip_boosted_worker_outfit(db_session: AsyncSession, worker: Dweller, stat: SPECIALEnum) -> None:
    """Craft and equip the Common +3 outfit matching a boosted production worker's room stat."""
    from app.services.catalog_service import load_outfits

    name = BOOSTED_WORKER_OUTFITS.get(stat)
    if name is None:
        return
    entry = next((e for e in load_outfits() if str(e["name"]).strip().lower() == name.lower()), None)
    if entry is None:
        logger.warning("Boosted worker outfit %r missing from catalog, skipping", name)
        return
    item = await outfit_crud.create(db_session, build_outfit(entry, entry["rarity"]), commit=False)
    await outfit_crud.equip(db_session=db_session, item_id=item.id, dweller_id=worker.id, commit=False)


async def seed_boosted_theme_unlocks(db_session: AsyncSession, vault_id: UUID, *, commit: bool = True) -> None:
    """Seed every catalog theme as crafted so a boosted vault can theme eligible rooms immediately."""
    from app.services.catalog_service import load_themes

    for entry in load_themes():
        style = str(entry.get("style") or "")
        if style:
            await vault_theme_crud.mark_crafted(db_session, vault_id=vault_id, style=style, source="boosted")
    if commit:
        await db_session.commit()
    else:
        await db_session.flush()
    logger.info(f"Seeded boosted theme unlocks for vault {vault_id}")


async def seed_boosted_response_team(db_session: AsyncSession, vault_id: UUID, station_room: Room) -> None:
    """Station one fire and one radiation responder in a boosted vault's Response Station.

    Hazard membership is otherwise earned through service and gated on the station
    existing; a boosted vault seeds both so the room and its rosters are populated out
    of the box. Normal vaults still build the station as a progression sink.
    """
    from app.services.dweller_service import dweller_service

    for team, boosted_stat in (
        (HazardTeam.FIRE, SPECIALEnum.STRENGTH),
        (HazardTeam.RADIATION, SPECIALEnum.ENDURANCE),
    ):
        dweller = await dweller_service.create_random_dweller(
            db_session,
            vault_id,
            DwellerCreateCommonOverride(special_boost=boosted_stat),
            rarity=roll_initial_rarity(is_boosted=True),
            enforce_capacity=False,
            commit=False,
        )
        await dweller_crud.update(
            db_session=db_session,
            id=dweller.id,
            obj_in=DwellerUpdate(room_id=station_room.id, status=DwellerStatusEnum.WORKING),
            commit=False,
        )
        dweller.room_id = station_room.id
        hazard_team = await team_crud.get_or_create_hazard_team(db_session, vault_id, team)
        await team_crud.add_member(
            db_session,
            TeamMember(team_id=hazard_team.id, dweller_id=dweller.id, status=ACTIVE_STATUS, slot_number=1),
        )
        logger.info("Seeded %s responder %s in Response Station %s", team.value, dweller.id, station_room.id)


async def create_initial_dwellers(
    db_session: AsyncSession,
    vault_id: UUID,
    created_production_rooms: list[Room],
    created_training_rooms: list[Room],
    created_misc_rooms: list[Room],
    created_capacity_rooms: list[Room],
    is_boosted: bool,
    created_crafting_rooms: list[Room] | None = None,
    *,
    majority_gender: GenderEnum | None = None,
) -> None:
    from app.services.dweller_service import dweller_service

    try:
        # Boosted vaults staff production heavier so the population clears 32: production_crew per base segment keyed
        # to each room's SPECIAL; the size-6 generator holds a double crew, and the first two production rooms keep
        # one adult slot free for their family teen.
        production_crew = 3 if is_boosted else 2
        apprentice_rooms = [r for r in created_production_rooms[:2] if r.ability is not None]
        apprentice_ids = {r.id for r in apprentice_rooms} if is_boosted else frozenset()
        workers: list[Dweller] = []
        for room in created_production_rooms:
            if room.ability is None:
                continue
            count = production_crew * room.segment_count - (1 if room.id in apprentice_ids else 0)
            for _ in range(count):
                worker = await seed_working_dweller(
                    db_session, vault_id, room, room.ability, is_boosted, gender=majority_gender
                )
                if is_boosted:
                    await equip_boosted_worker_outfit(db_session, worker, room.ability)
                workers.append(worker)

        # Crafting crew (boosted only): two dwellers per workshop, keyed to the stats most craftable weapons and
        # outfits use so orders finish faster.
        crafting_rooms = created_crafting_rooms or []
        if is_boosted and len(crafting_rooms) >= 2:
            weapon_room, outfit_room = crafting_rooms[0], crafting_rooms[1]
            for room, boosted_stat in (
                (weapon_room, SPECIALEnum.STRENGTH),
                (weapon_room, SPECIALEnum.AGILITY),
                (outfit_room, SPECIALEnum.STRENGTH),
                (outfit_room, SPECIALEnum.PERCEPTION),
            ):
                workers.append(await seed_working_dweller(db_session, vault_id, room, boosted_stat, is_boosted))

        if is_boosted:
            for i, training_stat in enumerate(BOOSTED_TRAINING_STATS):
                if i < len(created_training_rooms):
                    room = created_training_rooms[i]
                    dweller_data = DwellerCreateCommonOverride(special_boost=training_stat)
                    dweller_obj = await dweller_service.create_random_dweller(
                        db_session,
                        vault_id,
                        dweller_data,
                        rarity=roll_initial_rarity(is_boosted),
                        enforce_capacity=False,
                        commit=False,
                    )

                    # Assign to training room with IDLE status (training service will update status)

                    await dweller_crud.update(
                        db_session=db_session,
                        id=dweller_obj.id,
                        obj_in=DwellerUpdate(room_id=room.id, status=DwellerStatusEnum.IDLE),
                        commit=False,
                    )
                    logger.info(f"Dweller {dweller_obj.id} assigned to training room {room.id}")

        if created_misc_rooms:
            radio_room = next((r for r in created_misc_rooms if "radio" in r.name.lower()), None)
            if radio_room:
                workers.append(
                    await seed_working_dweller(db_session, vault_id, radio_room, SPECIALEnum.CHARISMA, is_boosted)
                )

        if is_boosted:
            station_room = next((r for r in created_misc_rooms if r.category == RoomTypeEnum.RESPONSE), None)
            if station_room is not None:
                await seed_boosted_response_team(db_session, vault_id, station_room)

        living: list[Dweller] = []
        living_rooms = [r for r in created_capacity_rooms if "living" in r.name.lower()]
        if living_rooms:
            living_room = living_rooms[0]
            for gender in (GenderEnum.MALE, GenderEnum.FEMALE):
                dweller_data = DwellerCreateCommonOverride(
                    gender=gender,
                    special_boost=SPECIALEnum.CHARISMA if is_boosted else None,
                )
                dweller = await dweller_service.create_random_dweller(
                    db_session,
                    vault_id,
                    dweller_data,
                    rarity=RarityEnum.COMMON if majority_gender else roll_initial_rarity(is_boosted),
                    enforce_capacity=False,
                    commit=False,
                )
                if is_boosted and dweller.charisma != game_config.dweller.boosted_stat_value:
                    await dweller_crud.update(
                        db_session,
                        dweller.id,
                        {"charisma": game_config.dweller.boosted_stat_value},
                        commit=False,
                    )
                await dweller_crud.update(
                    db_session=db_session,
                    id=dweller.id,
                    obj_in=DwellerUpdate(room_id=living_room.id, status=DwellerStatusEnum.RESTING),
                    commit=False,
                )
                dweller.room_id = living_room.id
                living.append(dweller)
                logger.info("Dweller %s assigned to living quarters for socializing", dweller.id)

        await seed_seeded_families(
            db_session, vault_id, apprentice_rooms, workers, living, is_boosted, child_gender=majority_gender
        )

    except Exception:
        logger.exception("Failed to create dwellers")
        raise


async def seed_youth_apprentice(db_session: AsyncSession, youth_id: UUID, room: Room) -> None:
    """Mark a seeded teen as an apprentice of a production room."""
    await dweller_crud.update(
        db_session,
        youth_id,
        {
            "age_group": AgeGroupEnum.TEEN,
            "birth_date": utcnow() - timedelta(hours=YOUTH_APPRENTICE_BIRTH_AGE_HOURS),
            "room_id": room.id,
            "status": DwellerStatusEnum.WORKING,
            "apprentice_stat": room.ability,
            "apprentice_started_at": utcnow(),
        },
        commit=False,
    )


async def pair_seeded_couple(db_session: AsyncSession, first: Dweller, second: Dweller) -> None:
    """Link a seeded couple both ways with a staged relationship row and spouse lore."""
    from app.services.bio_service import bio_service

    first.partner_id, second.partner_id = second.id, first.id
    db_session.add_all([first, second])
    await relationship_crud.create_with_defaults(
        db_session,
        first.id,
        second.id,
        relationship_type=SEEDED_COUPLE_STAGE,
        affinity=SEEDED_COUPLE_AFFINITY,
        commit=False,
    )
    bonus = game_config.relationship.partner_happiness_bonus + game_config.relationship.married_happiness_bonus
    for dweller in (first, second):
        await dweller_crud.update(
            db_session,
            dweller.id,
            {"happiness": clamp_happiness(dweller.happiness + bonus)},
            commit=False,
        )
    first_name = f"{first.first_name} {first.last_name or ''}".strip()
    second_name = f"{second.first_name} {second.last_name or ''}".strip()
    await bio_service.append_entry(
        db_session,
        first.id,
        "family",
        f"Married {second_name}.",
        ref={"partner_id": str(second.id)},
        commit=False,
    )
    await bio_service.append_entry(
        db_session,
        second.id,
        "family",
        f"Married {first_name}.",
        ref={"partner_id": str(first.id)},
        commit=False,
    )


async def seed_family_child(
    db_session: AsyncSession,
    vault_id: UUID,
    mother: Dweller,
    father: Dweller,
    room: Room | None,
    is_boosted: bool,
    *,
    child_gender: GenderEnum | None = None,
) -> Dweller:
    """Create a child linked to both parents; teens apprentice at the working parent's production room."""
    from app.services.bio_service import bio_service, make_entry
    from app.services.dweller_service import dweller_service
    from app.utils.bios import render_adopted_child_bio, render_newborn_bio

    child = await dweller_service.create_random_dweller(
        db_session,
        vault_id,
        DwellerCreateCommonOverride(special_boost=room.ability if room else None, gender=child_gender),
        rarity=RarityEnum.COMMON if child_gender else roll_initial_rarity(is_boosted),
        enforce_capacity=False,
        commit=False,
    )
    surname = father.last_name or child.last_name
    child_name = f"{child.first_name} {surname or ''}".strip()
    mother_name = f"{mother.first_name} {mother.last_name or ''}".strip()
    father_name = f"{father.first_name} {father.last_name or ''}".strip()
    biological = conception_potential(mother, father) == "possible"
    origin = (
        render_newborn_bio(mother_name, father_name, str(mother.id), str(father.id), str(vault_id))
        if biological
        else render_adopted_child_bio(mother_name, father_name, str(mother.id), str(father.id), str(vault_id))
    )
    origin_ref = (
        {"mother_id": str(mother.id), "father_id": str(father.id)}
        if biological
        else {"parent_1_id": str(mother.id), "parent_2_id": str(father.id), "adopted": True}
    )
    await dweller_crud.update(
        db_session,
        child.id,
        {
            "parent_1_id": mother.id,
            "parent_2_id": father.id,
            "last_name": surname,
            "age_group": AgeGroupEnum.TEEN if room else AgeGroupEnum.CHILD,
            "birth_date": utcnow()
            - timedelta(hours=YOUTH_APPRENTICE_BIRTH_AGE_HOURS if room else SEEDED_CHILD_AGE_HOURS),
            "bio": origin,
            "bio_entries": [
                make_entry(
                    "template",
                    origin,
                    origin_ref,
                )
            ],
        },
        commit=False,
    )
    if room:
        await seed_youth_apprentice(db_session, child.id, room)
    for parent, partner, partner_name in (
        (mother, father, father_name),
        (father, mother, mother_name),
    ):
        await bio_service.append_entry(
            db_session,
            parent.id,
            "family",
            f"Became a parent: {child_name} was born." if biological else f"Adopted {child_name}.",
            ref={
                "child_id": str(child.id),
                "partner_id": str(partner.id),
                "partner_name": partner_name,
                **({"adopted": True} if not biological else {}),
            },
            commit=False,
        )
    return child


async def seed_seeded_families(
    db_session: AsyncSession,
    vault_id: UUID,
    apprentice_rooms: list[Room],
    workers: list[Dweller],
    living: list[Dweller],
    is_boosted: bool,
    *,
    child_gender: GenderEnum | None = None,
) -> None:
    """Pair seeded adults into households; teens apprentice only in rooms with a reserved slot."""
    pool = [d for d in (*workers, *living) if d is not None]
    if len(pool) < 2:
        return
    rooms = [r for r in apprentice_rooms if r.ability is not None]
    rooms_by_id = {r.id: r for r in rooms}
    used_rooms: set[UUID] = set()
    families = SEEDED_FAMILIES_BOOSTED if is_boosted else SEEDED_FAMILIES_STANDARD
    for _ in range(min(families, len(pool) // 2)):
        first = pool.pop(0)
        second = pool.pop(next((j for j, d in enumerate(pool) if d.gender != first.gender), 0))
        await pair_seeded_couple(db_session, first, second)
        mother = first if first.gender == GenderEnum.FEMALE else second
        father = second if mother is first else first
        room = rooms_by_id.get(first.room_id) or rooms_by_id.get(second.room_id)
        if room is not None and room.id in used_rooms:
            room = next((r for r in rooms if r.id not in used_rooms), None)
        if room is not None:
            used_rooms.add(room.id)
        await seed_family_child(db_session, vault_id, mother, father, room, is_boosted, child_gender=child_gender)


async def start_dweller_training(
    db_session: AsyncSession, dweller: Dweller, room: Room, *, commit: bool = True
) -> None:
    """Start one training session; domain failures are logged, not raised."""
    try:
        await db_session.refresh(dweller)
        await training_service.start_training(db_session, dweller.id, room.id, commit=commit)
        logger.info(f"Started training for dweller {dweller.id} in room {room.id}")
    except (ResourceNotFoundException, ResourceConflictException, VaultOperationException, ValueError) as e:
        logger.warning(f"Failed to start training for dweller {dweller.id} in room {room.id}: {e}")


async def start_training_sessions(
    db_session: AsyncSession,
    vault_id: UUID,
    created_training_rooms: list[Room],
    is_boosted: bool,
    *,
    commit: bool = True,
) -> None:
    """Start training sessions for dwellers in training rooms (boosted only)."""
    if not is_boosted or not created_training_rooms:
        return

    try:
        # Batch-fetch all dwellers in training rooms via CRUD
        room_ids = [room.id for room in created_training_rooms]
        vault_dwellers = await dweller_crud.get_multi_by_vault(db_session, vault_id)
        all_dwellers = [d for d in vault_dwellers if d.room_id in room_ids]

        dwellers_by_room = group_dwellers_by_room(all_dwellers)

        for room in created_training_rooms:
            # Re-fetch room to ensure all fields are loaded
            await db_session.refresh(room)
            logger.info(f"Room {room.id} ({room.name}) - tier: {room.tier}, ability: {room.ability}")

            dwellers = dwellers_by_room.get(room.id, [])

            for dweller in dwellers:
                await start_dweller_training(db_session, dweller, room, commit=commit)
    except Exception:
        logger.exception("Failed to start training sessions")
        raise


async def seed_boosted_junk(db_session: AsyncSession, storage_id: UUID) -> None:
    """Drop craftable materials into a vault so item creation is testable."""
    from app.services.catalog_service import load_junk_items

    catalog = {(str(entry["junk_type"]).lower(), str(entry["rarity"]).lower()): entry for entry in load_junk_items()}
    seeded = 0
    for junk_type, rarity, count in BOOSTED_SEED_JUNK:
        entry = catalog.get((junk_type.value, rarity.value))
        if entry is None:
            continue
        for _ in range(count):
            db_session.add(
                build_junk(
                    str(entry["name"]),
                    rarity,
                    storage_id,
                    value=entry.get("value"),
                    description=str(entry.get("description") or entry["name"]),
                    junk_type=junk_type,
                    image_url=entry.get("image_url") or get_junk_image_url(str(entry["name"])),
                )
            )
            seeded += 1
    if seeded:
        await db_session.flush()
        logger.info(f"Seeded {seeded} crafting materials into storage {storage_id}")


async def seed_boosted_pets(db_session: AsyncSession, vault_id: UUID, storage_id: UUID) -> None:
    """Seed pets for a boosted vault, equipping the legendary pair on its legendary roster."""
    pets = [build_pet({"name": name}, rarity, storage_id) for name, rarity in BOOSTED_SEED_PETS]
    legendary_dwellers = await dweller_crud.get_multi_by_vault(
        db_session,
        vault_id,
        limit=len(BOOSTED_EQUIPPED_PETS),
        rarity=RarityEnum.LEGENDARY,
        sort_by="first_name",
        order="asc",
    )
    equipped = [pet for pet in pets if pet.name in BOOSTED_EQUIPPED_PETS]
    for pet, dweller in zip(equipped, legendary_dwellers, strict=False):
        pet.storage_id = None
        pet.dweller_id = dweller.id
    await pet_crud.create_many(db_session, pets, commit=False)
    logger.info(f"Seeded {len(pets)} pets for vault {vault_id} ({len(equipped)} equipped)")


def build_boosted_outfits(storage_id: UUID) -> list[Outfit]:
    """Spare hazard-team suits from the outfit catalog, so resists stay correct."""
    from app.services.catalog_service import load_outfits

    catalog = {str(entry["name"]).strip().lower(): entry for entry in load_outfits()}
    outfits: list[Outfit] = []
    for name, count in BOOSTED_SEED_OUTFITS:
        entry = catalog.get(name.strip().lower())
        if entry is None:
            logger.warning("Boosted outfit %r missing from catalog, skipping", name)
            continue
        outfits.extend(build_outfit(entry, entry["rarity"], storage_id) for _ in range(count))
    return outfits


async def create_initial_items(
    db_session: AsyncSession, vault_id: UUID, is_boosted: bool = False, *, commit: bool = True
) -> None:
    storage = await storage_crud.get_by_vault(db_session, vault_id)
    if not storage:
        return

    weapons = [build_weapon(data, data["rarity"], storage.id) for data in SEED_WEAPONS]
    outfits = [build_outfit(data, data["rarity"], storage.id) for data in SEED_OUTFITS]
    if is_boosted:
        outfits.extend(build_boosted_outfits(storage.id))
    # Stage every row before committing so ``commit`` covers the boosted seeds too.
    await weapon_crud.create_many(db_session, weapons, commit=False)
    await outfit_crud.create_many(db_session, outfits, commit=False)
    if is_boosted:
        await seed_boosted_junk(db_session, storage.id)
        await seed_boosted_pets(db_session, vault_id, storage.id)
    if commit:
        await db_session.commit()
    logger.info(f"Created initial items for vault {vault_id}")


async def create_boosted_legendary_dwellers(db_session: AsyncSession, vault_id: UUID, *, commit: bool = True) -> None:
    from app.services.catalog_service import load_outfits, load_weapons
    from app.services.dweller_service import dweller_service

    game_data = await get_static_game_data()
    weapons_data = load_weapons()
    outfits_data = load_outfits()
    weapon_names = {str(entry["name"]) for entry in weapons_data}
    outfit_names = {str(entry["name"]) for entry in outfits_data}
    candidates = [
        template
        for template in game_data.get_dwellers_by_rarity(RarityEnum.LEGENDARY.value)
        if template.weapon and template.outfit and template.weapon in weapon_names and template.outfit in outfit_names
    ]
    selected = random.sample(candidates, k=min(BOOSTED_LEGENDARY_DWELLER_COUNT, len(candidates)))
    legendary_weapons: list[Weapon] = []
    legendary_outfits: list[Outfit] = []
    for template in selected:
        if not template.weapon or not template.outfit:
            continue
        try:
            dweller = await dweller_service.create_dweller_from_template(
                db_session,
                vault_id,
                template.template_id,
                enforce_capacity=False,
                commit=commit,
            )
        except ResourceConflictException:
            logger.info("Boosted template %s already active in vault %s, skipping", template.template_id, vault_id)
            continue

        for item_type, name in (("weapon", template.weapon), ("outfit", template.outfit)):
            item = build_catalog_item(
                item_type,
                name,
                RarityEnum.LEGENDARY,
                weapons_data=weapons_data,
                outfits_data=outfits_data,
            )
            if item is None:
                logger.warning("Boosted %s %r missing from catalog, skipping", item_type, name)
                continue
            item.dweller_id = dweller.id
            if isinstance(item, Weapon):
                legendary_weapons.append(item)
            else:
                legendary_outfits.append(item)

    if legendary_weapons:
        await weapon_crud.create_many(db_session, legendary_weapons, commit=commit)
    if legendary_outfits:
        await outfit_crud.create_many(db_session, legendary_outfits, commit=commit)
