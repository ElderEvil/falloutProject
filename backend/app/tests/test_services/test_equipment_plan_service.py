"""The gear plan hands each spare item to one dweller, best people first.

Weapons are scored in average damage over the recipient's current weapon, outfits in
the stat the recipient's room works at (total SPECIAL when there is no ability). Every
test pins exact numbers: a range would let a metric drift from "damage" to "combat
power" or from "room ability" to "total SPECIAL" unnoticed.

The rows are an allocation, not a ranking: an item handed out is consumed, so a plan of
N rows names N different dwellers. Each test that could pass with a ranking asserts the
distinctness explicitly.
"""

import pytest

from app import crud
from app.core.enums import (
    AgeGroupEnum,
    DwellerStatusEnum,
    GenderEnum,
    OutfitTypeEnum,
    RarityEnum,
    RoomTypeEnum,
    SPECIALEnum,
    WeaponSubtypeEnum,
    WeaponTypeEnum,
)
from app.models.dweller import Dweller
from app.models.outfit import Outfit
from app.models.room import Room
from app.models.storage import Storage
from app.models.weapon import Weapon
from app.schemas.dweller import DwellerCreate
from app.services.equipment_plan_service import build_gear_plan


async def _storage(session, vault, max_space: int = 200) -> Storage:
    storage = Storage(vault_id=vault.id, max_space=max_space)
    session.add(storage)
    await session.flush()
    return storage


async def _room(session, vault, ability: SPECIALEnum | None = SPECIALEnum.STRENGTH, tier: int = 3) -> Room:
    room = Room(
        name="Power Generator",
        category=RoomTypeEnum.PRODUCTION,
        ability=ability,
        base_cost=100,
        incremental_cost=50,
        t2_upgrade_cost=500,
        t3_upgrade_cost=1_500,
        size_min=1,
        size_max=1,
        size=1,
        tier=tier,
        vault_id=vault.id,
    )
    session.add(room)
    await session.flush()
    return room


async def _dweller(
    session,
    vault,
    *,
    name: str,
    gender: GenderEnum = GenderEnum.MALE,
    age_group: AgeGroupEnum = AgeGroupEnum.ADULT,
    status: DwellerStatusEnum = DwellerStatusEnum.IDLE,
    is_dead: bool = False,
    level: int = 1,
    room: Room | None = None,
):
    dweller = await crud.dweller.create(
        session,
        obj_in=DwellerCreate(
            first_name=name,
            last_name="Tester",
            gender=gender,
            rarity=RarityEnum.COMMON,
            level=level,
            vault_id=vault.id,
        ),
    )
    dweller.age_group = age_group
    dweller.status = status
    dweller.is_dead = is_dead
    dweller.room_id = room.id if room is not None else None
    session.add(dweller)
    await session.flush()
    return dweller


def _bulk_dwellers(session, vault, *, count: int, level_for) -> None:
    """Insert many dwellers without a per-row commit; ``level_for`` maps index to level."""
    session.add_all(
        [
            Dweller(
                **DwellerCreate(
                    first_name=f"Dweller{index:04d}",
                    last_name="Tester",
                    gender=GenderEnum.MALE,
                    rarity=RarityEnum.COMMON,
                    level=level_for(index),
                    vault_id=vault.id,
                ).model_dump()
            )
            for index in range(count)
        ]
    )


def _weapon(
    storage: Storage,
    *,
    name: str,
    damage_min: int,
    damage_max: int,
    dweller_id=None,
) -> Weapon:
    return Weapon(
        name=name,
        rarity=RarityEnum.COMMON,
        value=10,
        weapon_type=WeaponTypeEnum.GUN,
        weapon_subtype=WeaponSubtypeEnum.PISTOL,
        stat="perception",
        damage_min=damage_min,
        damage_max=damage_max,
        storage_id=None if dweller_id else storage.id,
        dweller_id=dweller_id,
    )


def _outfit(
    storage: Storage,
    *,
    name: str,
    gender: GenderEnum | None = None,
    dweller_id=None,
    **bonuses: int,
) -> Outfit:
    return Outfit(
        name=name,
        rarity=RarityEnum.COMMON,
        value=10,
        outfit_type=OutfitTypeEnum.COMMON,
        gender=gender,
        strength=bonuses.get("strength", 0),
        perception=bonuses.get("perception", 0),
        endurance=bonuses.get("endurance", 0),
        charisma=bonuses.get("charisma", 0),
        intelligence=bonuses.get("intelligence", 0),
        agility=bonuses.get("agility", 0),
        luck=bonuses.get("luck", 0),
        storage_id=None if dweller_id else storage.id,
        dweller_id=dweller_id,
    )


async def test_each_spare_item_is_given_to_exactly_one_dweller(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    await _dweller(async_session, vault, name="Alice", level=50)
    await _dweller(async_session, vault, name="Bob", level=40)
    await _dweller(async_session, vault, name="Cara", level=30)
    async_session.add_all(
        [
            _weapon(storage, name="Hunting rifle", damage_min=30, damage_max=42),
            _weapon(storage, name="Pipe pistol", damage_min=8, damage_max=12),
            _weapon(storage, name="BB gun", damage_min=2, damage_max=4),
        ]
    )
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    assert len(plan.weapons) == 3
    assert len({row.item_id for row in plan.weapons}) == 3, "an item reached two dwellers"
    assert len({row.dweller_id for row in plan.weapons}) == 3, "a dweller filled two rows"
    assert [row.item_name for row in plan.weapons] == ["Hunting rifle", "Pipe pistol", "BB gun"]
    assert [row.dweller_name for row in plan.weapons] == ["Alice Tester", "Bob Tester", "Cara Tester"]
    assert plan.capacity.weapons_spare == 3
    assert plan.capacity.weapons_unarmed == 3


async def test_recipients_are_served_in_level_order_not_item_strength(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    veteran = await _dweller(async_session, vault, name="Veteran", level=50)
    rookie = await _dweller(async_session, vault, name="Rookie", level=10)
    async_session.add_all(
        [
            _weapon(storage, name="Scoped rifle", damage_min=38, damage_max=42, dweller_id=veteran.id),
            # The veteran only gains 1 damage from this, the rookie would gain 15; level still wins.
            _weapon(storage, name="Fine rifle", damage_min=40, damage_max=42),
            # And the last spare goes to the person ranked last, not to whoever gained most.
            _weapon(storage, name="Small pistol", damage_min=4, damage_max=6),
        ]
    )
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    assert [(row.dweller_name, row.item_name, row.gain_value) for row in plan.weapons] == [
        ("Veteran Tester", "Fine rifle", 1.0),
        ("Rookie Tester", "Small pistol", 5.0),
    ]
    assert rookie.id == plan.weapons[1].dweller_id


async def test_sideways_and_downgrade_swaps_stay_in_storage(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    dweller = await _dweller(async_session, vault, name="Alice", level=20)
    async_session.add_all(
        [
            _weapon(storage, name="Current gun", damage_min=10, damage_max=30, dweller_id=dweller.id),
            _weapon(storage, name="Equal gun", damage_min=20, damage_max=20),
            _weapon(storage, name="Worse gun", damage_min=5, damage_max=5),
            _outfit(storage, name="Worn suit", strength=2, dweller_id=dweller.id),
            _outfit(storage, name="Equal suit", strength=2),
        ]
    )
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    assert plan.weapons == []
    assert plan.outfits == []
    assert plan.capacity.weapons_spare == 2, "rejected spares are still in storage"
    assert plan.capacity.outfits_spare == 1


@pytest.mark.slow
async def test_live_vault_shape_yields_one_row_per_dweller_and_full_capacity(async_session, vault) -> None:
    # The live vault that motivated the plan: three thousand unarmed dwellers, seven
    # hundred spare weapons. A per-item ranking showed this same unarmed dweller 20 times.
    storage = await _storage(async_session, vault, max_space=5_000)
    _bulk_dwellers(async_session, vault, count=2_820, level_for=lambda index: index % 50 + 1)
    await async_session.flush()
    async_session.add_all(
        [_weapon(storage, name=f"Rifle {index:03d}", damage_min=index, damage_max=index + 2) for index in range(726)]
    )
    async_session.add_all([_outfit(storage, name=f"Suit {index:03d}", strength=index % 7) for index in range(915)])
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id, limit=20)

    assert len(plan.weapons) == 20
    assert len({row.dweller_id for row in plan.weapons}) == 20
    assert len({row.item_id for row in plan.weapons}) == 20
    assert len(plan.outfits) == 20
    assert len({row.dweller_id for row in plan.outfits}) == 20
    assert len({row.item_id for row in plan.outfits}) == 20
    assert [row.dweller_level for row in plan.weapons] == sorted(
        (row.dweller_level for row in plan.weapons), reverse=True
    )
    assert plan.capacity.weapons_spare == 726
    assert plan.capacity.weapons_unarmed == 2_820
    assert plan.capacity.outfits_spare == 915
    assert plan.capacity.outfits_without == 2_820


async def test_outfit_gain_is_measured_in_the_recipients_room_ability(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    room = await _room(async_session, vault, ability=SPECIALEnum.STRENGTH, tier=3)
    dweller = await _dweller(async_session, vault, name="Alice", level=12, room=room)
    # Current suit is worth more SPECIAL in total (+5) than the candidate (+3), but the
    # candidate is the better Strength suit — the room-ability metric must pick it.
    async_session.add(_outfit(storage, name="Work suit", strength=2, luck=3, dweller_id=dweller.id))
    async_session.add(_outfit(storage, name="Lucky suit", luck=5))
    async_session.add(_outfit(storage, name="Strong suit", strength=3, luck=0))
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    (row,) = plan.outfits
    assert (row.item_name, row.dweller_id) == ("Strong suit", dweller.id)
    assert (row.gain_value, row.gain_label) == (1.0, "+1 STR")
    assert (row.room_name, row.room_tier) == ("Power Generator", 3)
    assert row.dweller_level == 12


async def test_dweller_without_a_room_scores_total_special_and_reports_no_room(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    dweller = await _dweller(async_session, vault, name="Alice", level=5)
    async_session.add(_outfit(storage, name="Old shirt", luck=1, dweller_id=dweller.id))
    async_session.add(_outfit(storage, name="Lucky shirt", luck=4))
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    (row,) = plan.outfits
    assert (row.gain_value, row.gain_label) == (3.0, "+3 SPECIAL")
    assert (row.room_name, row.room_tier) == (None, None)


async def test_gender_incompatible_outfit_is_skipped_and_the_next_item_used(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    man = await _dweller(async_session, vault, name="Adam", gender=GenderEnum.MALE, level=10)
    async_session.add_all(
        [
            _outfit(storage, name="Ladies suit", gender=GenderEnum.FEMALE, strength=5),
            _outfit(storage, name="Plain shirt", strength=1),
        ]
    )
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    # The dweller is kept and given the best item he can actually wear; the suit is not consumed.
    (row,) = plan.outfits
    assert (row.dweller_id, row.item_name, row.gain_label) == (man.id, "Plain shirt", "+1 SPECIAL")
    assert plan.capacity.outfits_spare == 2, "a skipped item is still spare"


async def test_away_dead_and_immature_dwellers_are_neither_planned_nor_counted(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    await _dweller(async_session, vault, name="Away", status=DwellerStatusEnum.QUESTING, level=50)
    await _dweller(async_session, vault, name="Dead", is_dead=True, level=50)
    await _dweller(async_session, vault, name="Child", age_group=AgeGroupEnum.CHILD, level=50)
    eligible = await _dweller(async_session, vault, name="Adult", level=10)
    async_session.add(_weapon(storage, name="Hunting rifle", damage_min=20, damage_max=40))
    async_session.add(_outfit(storage, name="Strong suit", strength=5))
    await async_session.flush()

    plan = await build_gear_plan(async_session, vault.id)

    assert [row.dweller_id for row in plan.weapons] == [eligible.id]
    assert [row.dweller_id for row in plan.outfits] == [eligible.id]
    assert plan.capacity.weapons_unarmed == 1
    assert plan.capacity.outfits_without == 1


async def test_plan_is_deterministic(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    room = await _room(async_session, vault, ability=SPECIALEnum.STRENGTH)
    await _dweller(async_session, vault, name="Alice", level=30, room=room)
    await _dweller(async_session, vault, name="Bob", level=30)
    await _dweller(async_session, vault, name="Cara", level=30)
    async_session.add_all(
        [
            _weapon(storage, name="Hunting rifle", damage_min=20, damage_max=36),
            _weapon(storage, name="Pipe pistol", damage_min=20, damage_max=36),
            _outfit(storage, name="Strong suit", strength=2),
            _outfit(storage, name="Other strong suit", strength=2),
        ]
    )
    await async_session.flush()

    first = await build_gear_plan(async_session, vault.id)
    second = await build_gear_plan(async_session, vault.id)

    def snapshot(plan):
        return [
            (row.item_name, row.dweller_id, row.gain_value, row.gain_label, row.room_name, row.room_tier)
            for row in plan.weapons + plan.outfits
        ]

    assert first.capacity == second.capacity
    assert snapshot(first) == snapshot(second)
    assert len({row.dweller_id for row in first.weapons}) == len(first.weapons)
    assert len({row.item_id for row in first.outfits}) == len(first.outfits)
