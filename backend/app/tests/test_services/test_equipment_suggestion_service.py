"""Storage gear suggestions rank each unassigned item by its best recipient.

Weapons are scored in average damage over the recipient's current weapon, outfits in
the stat the recipient's room works at (total SPECIAL when there is no ability).
Every test pins exact numbers: a range would let a metric drift from "damage" to
"combat power" or from "room ability" to "total SPECIAL" unnoticed.
"""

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
from app.models.outfit import Outfit
from app.models.room import Room
from app.models.storage import Storage
from app.models.weapon import Weapon
from app.schemas.dweller import DwellerCreate
from app.services.equipment_suggestion_service import suggest_gear


async def _storage(session, vault, max_space: int = 200) -> Storage:
    storage = Storage(vault_id=vault.id, max_space=max_space)
    session.add(storage)
    await session.flush()
    return storage


async def _room(session, vault, ability: SPECIALEnum | None = SPECIALEnum.STRENGTH) -> Room:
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
    room: Room | None = None,
):
    dweller = await crud.dweller.create(
        session,
        obj_in=DwellerCreate(
            first_name=name,
            last_name="Tester",
            gender=gender,
            rarity=RarityEnum.COMMON,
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


async def test_weapon_upgrade_goes_to_the_dweller_with_the_biggest_damage_delta(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    armed = await _dweller(async_session, vault, name="Alice")
    unarmed = await _dweller(async_session, vault, name="Bob")
    async_session.add_all(
        [
            _weapon(storage, name="Pipe pistol", damage_min=10, damage_max=10, dweller_id=armed.id),
            _weapon(storage, name="Hunting rifle", damage_min=20, damage_max=36),
        ]
    )
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 1
    (suggestion,) = suggestions
    assert suggestion.kind == "weapon"
    assert suggestion.item_name == "Hunting rifle"
    assert suggestion.dweller_id == unarmed.id
    assert suggestion.gain_value == 28.0
    assert suggestion.gain_label == "+28 damage"


async def test_sideways_and_downgrade_weapons_yield_nothing(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    dweller = await _dweller(async_session, vault, name="Alice")
    async_session.add(_weapon(storage, name="Current gun", damage_min=10, damage_max=30, dweller_id=dweller.id))
    async_session.add_all(
        [
            _weapon(storage, name="Equal gun", damage_min=20, damage_max=20),
            _weapon(storage, name="Worse gun", damage_min=5, damage_max=5),
        ]
    )
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 0
    assert suggestions == []


async def test_outfit_gain_is_measured_in_the_recipients_room_ability(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    room = await _room(async_session, vault, ability=SPECIALEnum.STRENGTH)
    dweller = await _dweller(async_session, vault, name="Alice", room=room)
    # Current suit is worth more SPECIAL in total (+5) than the candidate (+3), but the
    # candidate is the better Strength suit — the room-ability metric must pick it.
    async_session.add(_outfit(storage, name="Work suit", strength=2, luck=3, dweller_id=dweller.id))
    async_session.add(_outfit(storage, name="Strong suit", strength=3, luck=0))
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 1
    (suggestion,) = suggestions
    assert suggestion.kind == "outfit"
    assert suggestion.item_name == "Strong suit"
    assert suggestion.dweller_id == dweller.id
    assert suggestion.gain_value == 1.0
    assert suggestion.gain_label == "+1 STR"


async def test_dweller_without_a_room_falls_back_to_total_special(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    dweller = await _dweller(async_session, vault, name="Alice")
    async_session.add(_outfit(storage, name="Old shirt", luck=1, dweller_id=dweller.id))
    async_session.add(_outfit(storage, name="Lucky shirt", luck=4))
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 1
    (suggestion,) = suggestions
    assert suggestion.gain_value == 3.0
    assert suggestion.gain_label == "+3 SPECIAL"


async def test_low_tier_outfit_that_only_beats_nothing_still_counts(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    dweller = await _dweller(async_session, vault, name="Alice")
    async_session.add(_outfit(storage, name="Plain shirt", strength=1))
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 1
    (suggestion,) = suggestions
    assert suggestion.dweller_id == dweller.id
    assert suggestion.gain_value == 1.0
    assert suggestion.gain_label == "+1 SPECIAL"


async def test_away_dead_and_immature_dwellers_never_appear(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    await _dweller(async_session, vault, name="Away", status=DwellerStatusEnum.QUESTING)
    await _dweller(async_session, vault, name="Dead", is_dead=True)
    await _dweller(async_session, vault, name="Child", age_group=AgeGroupEnum.CHILD)
    eligible = await _dweller(async_session, vault, name="Adult")
    async_session.add(_weapon(storage, name="Hunting rifle", damage_min=20, damage_max=40))
    async_session.add(_outfit(storage, name="Strong suit", strength=5))
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 2
    assert {suggestion.dweller_id for suggestion in suggestions} == {eligible.id}


async def test_gender_incompatible_outfits_never_appear(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    await _dweller(async_session, vault, name="Adam", gender=GenderEnum.MALE)
    async_session.add(_outfit(storage, name="Ladies suit", gender=GenderEnum.FEMALE, strength=5))
    await async_session.flush()

    assert await suggest_gear(async_session, vault.id) == (0, [])

    woman = await _dweller(async_session, vault, name="Zoe", gender=GenderEnum.FEMALE)
    count, suggestions = await suggest_gear(async_session, vault.id)

    assert count == 1
    (suggestion,) = suggestions
    assert suggestion.dweller_id == woman.id


async def test_total_count_counts_items_beyond_the_truncated_list(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    await _dweller(async_session, vault, name="Alice")
    for name, damage in (("Weak gun", 10), ("Fine gun", 20), ("Great gun", 30)):
        async_session.add(_weapon(storage, name=name, damage_min=damage, damage_max=damage))
    await async_session.flush()

    count, suggestions = await suggest_gear(async_session, vault.id, limit=2)

    assert count == 3
    assert [suggestion.item_name for suggestion in suggestions] == ["Great gun", "Fine gun"]


async def test_suggestions_are_deterministic(async_session, vault) -> None:
    storage = await _storage(async_session, vault)
    room = await _room(async_session, vault, ability=SPECIALEnum.STRENGTH)
    await _dweller(async_session, vault, name="Alice", room=room)
    await _dweller(async_session, vault, name="Bob")
    async_session.add_all(
        [
            _weapon(storage, name="Hunting rifle", damage_min=20, damage_max=36),
            _weapon(storage, name="Pipe pistol", damage_min=10, damage_max=10),
            _outfit(storage, name="Strong suit", strength=2),
            _outfit(storage, name="Lucky shirt", luck=2),
        ]
    )
    await async_session.flush()

    first_count, first_suggestions = await suggest_gear(async_session, vault.id)
    second_count, second_suggestions = await suggest_gear(async_session, vault.id)

    def snapshot(suggestions):
        return [(s.item_name, s.kind, s.dweller_id, s.gain_value, s.gain_label) for s in suggestions]

    assert first_count == second_count
    assert snapshot(first_suggestions) == snapshot(second_suggestions)
    assert {s.item_id for s in first_suggestions} == {s.item_id for s in second_suggestions}
    assert len({s.item_id for s in first_suggestions}) == len(first_suggestions), "one suggestion per item"
