from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import (
    AgeGroupEnum,
    DwellerStatusEnum,
    GenderEnum,
    IncidentStatus,
    IncidentType,
    NotificationType,
    RarityEnum,
    RoomTypeEnum,
    SPECIALEnum,
    WorldEventStatus,
)
from app.core.event_bus import event_bus
from app.core.game_config import game_config
from app.crud import game_state_crud
from app.crud.broadcast import get_today_broadcast
from app.crud.incident import incident_crud
from app.crud.notification import notification as notification_crud
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.vault import Vault
from app.options.factions import faction_restrictions
from app.options.races import RaceOption
from app.schemas.dweller import DwellerCreate, DwellerCreateCommonOverride
from app.schemas.room import RoomCreate
from app.services import broadcast_service
from app.services.broadcast_service import get_or_create_daily
from app.services.catalog_service import load_world_weeks
from app.services.combat import incident_spawning
from app.services.dweller_recycling_service import dweller_recycling_service
from app.services.radio_service import RadioService
from app.services.world_event_service import _week_row
from app.tests.factory.dwellers import create_fake_dweller
from app.tests.utils.query_counter import count_sql_statements
from app.utils.exceptions import RadioRoomRequiredException, ResourceConflictException
from app.utils.static_data import game_data_store
from app.utils.time import utcnow

GHOST_BIO = "A survivor from the wastes who was lost to time."
GHOST_IMAGE = "https://s3-api.evillab.tech/dweller-images/ghost-signal.png"
GHOST_THUMB = "https://s3-api.evillab.tech/dweller-thumbnails/ghost-signal_thumbnail.png"
GHOST = {
    "first_name": "Ghost",
    "last_name": "Signal",
    "gender": GenderEnum.FEMALE,
    "rarity": RarityEnum.RARE,
    "bio": GHOST_BIO,
    "image_url": GHOST_IMAGE,
    "thumbnail_url": GHOST_THUMB,
    "visual_attributes": {"race": "ghoul", "faction": "none"},
}
COHOST = {
    "first_name": "Co-host",
    "last_name": "Radio",
    "gender": GenderEnum.FEMALE,
    "charisma": 5,
    "happiness": 80,
    "level": 5,
}
COST = game_config.radio.manual_recruitment_cost


RADIO_ROOM = {
    "category": RoomTypeEnum.MISC,
    "ability": SPECIALEnum.CHARISMA,
    "base_cost": 100,
    "incremental_cost": 50,
    "t2_upgrade_cost": 500,
    "t3_upgrade_cost": 1500,
    "capacity": 2,
    "size_min": 1,
    "size_max": 3,
    "size": 2,
}


async def _make_radio_room(session, vault, name="Radio Studio", *, x: int = 0) -> Room:
    room_in = RoomCreate(**RADIO_ROOM, name=name, coordinate_x=x, vault_id=vault.id)
    return await crud.room.create(db_session=session, obj_in=room_in)


async def _make_dweller(session: AsyncSession, vault, room: Room | None = None, **overrides) -> Dweller:
    payload = create_fake_dweller() | {"age_group": AgeGroupEnum.ADULT} | overrides
    dweller = await crud.dweller.create(db_session=session, obj_in=DwellerCreate(**payload, vault_id=vault.id))
    if room is not None:
        dweller.room_id = room.id
        session.add(dweller)
    await session.commit()
    return dweller


async def _commit(session: AsyncSession, vault, **fields) -> Vault:
    for name, value in fields.items():
        setattr(vault, name, value)
    session.add(vault)
    await session.commit()
    return vault


async def _recruit(session: AsyncSession, vault, roll: float = 0.0, **kwargs):
    with patch("random.random", return_value=roll):
        return await RadioService.recruit_dweller(session, vault.id, **kwargs)


def _rng(value: float) -> SimpleNamespace:
    return SimpleNamespace(random=lambda: value)


async def _make_room(session: AsyncSession, vault, name: str, *, x: int = 0, y: int = 0) -> Room:
    room_in = RoomCreate(**RADIO_ROOM, name=name, coordinate_x=x, coordinate_y=y, vault_id=vault.id)
    return await crud.room.create(db_session=session, obj_in=room_in)


async def _raid_ready_vault(session: AsyncSession, vault, *, tier: int = 1, staffed: bool = True) -> tuple[Room, Room]:
    """Vault door at (0,0), a studio at x=3, a watching player and the minimum incident population."""
    door = await _make_room(session, vault, "Vault Door")
    studio = await _make_radio_room(session, vault, "Radio Studio", x=3)
    if tier != 1:
        studio.tier = tier
        session.add(studio)
        await session.commit()

    residents = game_config.incident.min_vault_population
    if staffed:
        dj = await _make_dweller(session, vault, studio, **DJ)
        dj.status = DwellerStatusEnum.WORKING
        session.add(dj)
        await session.commit()
        residents -= 1
    for _ in range(residents):
        await _make_dweller(session, vault)

    state = await game_state_crud.get_or_create(session, vault.id)
    state.last_activity_time = utcnow()
    state.last_presence_at = utcnow()
    session.add(state)
    await session.commit()
    return door, studio


@pytest_asyncio.fixture(name="radio_room")
async def radio_room_fixture(async_session, vault) -> Room:
    return await _make_radio_room(async_session, vault)


DJ = {
    "first_name": "DJ",
    "last_name": "Radio",
    "gender": GenderEnum.MALE,
    "rarity": RarityEnum.COMMON,
    "charisma": 10,
    "happiness": 80,
    "level": 5,
}


@pytest_asyncio.fixture(name="radio_dweller")
async def radio_dweller_fixture(async_session, vault, radio_room) -> Dweller:
    return await _make_dweller(async_session, vault, radio_room, **DJ)


@pytest_asyncio.fixture(name="deleted_dweller")
async def deleted_dweller_fixture(async_session, vault) -> Dweller:
    # Soft-deleted past the 7-day window, with AI assets and a RARE rarity: recycling must restore the
    # original identity instead of minting a blank dweller.
    dweller = await _make_dweller(async_session, vault, **GHOST)
    dweller.is_deleted = True
    dweller.deleted_at = datetime.now(UTC) - timedelta(days=10)
    async_session.add(dweller)
    await async_session.commit()
    await async_session.refresh(dweller)
    return dweller


async def test_calculate_recruitment_rate_no_radio(async_session, vault) -> None:
    assert await RadioService.calculate_recruitment_rate(async_session, vault, []) == 0.0


async def test_calculate_recruitment_rate_batches_room_dwellers(
    async_session, vault, radio_room, radio_dweller
) -> None:
    second_room = await _make_radio_room(async_session, vault, "Radio Studio Two", x=3)
    second_dweller = await _make_dweller(async_session, vault, second_room, **COHOST)
    with count_sql_statements(async_session) as single_room:
        await RadioService.calculate_recruitment_rate(async_session, vault, [radio_room])
    with count_sql_statements(async_session) as two_rooms:
        rate = await RadioService.calculate_recruitment_rate(async_session, vault, [radio_room, second_room])
    # Adding a room must not add a per-room dweller query.
    assert two_rooms.value <= single_room.value
    expected = game_config.radio.base_recruitment_rate
    for room, dwellers in ((radio_room, [radio_dweller]), (second_room, [second_dweller])):
        expected *= game_config.radio.get_tier_multiplier(room.tier)
        for dweller in dwellers:
            expected += (
                game_config.radio.base_recruitment_rate
                * dweller.charisma
                * (game_config.radio.charisma_rate_multiplier)
            )
    expected *= 1.0 + vault.happiness * game_config.radio.happiness_rate_multiplier
    assert rate == pytest.approx(expected)


async def test_check_for_recruitment_no_radio(async_session, vault) -> None:
    assert await RadioService.check_for_recruitment(async_session, vault.id) is None


async def test_check_for_recruitment_rolls_the_rate(async_session, vault, radio_room) -> None:
    # Pin the tier-1 rare chance to 0 so the rare roll cannot flip the fresh dweller to RARE.
    with (
        patch("random.random", return_value=0.0),
        patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 0.0}),
    ):
        dweller = await RadioService.check_for_recruitment(async_session, vault.id)
    assert dweller is not None
    assert (dweller.vault_id, dweller.rarity) == (vault.id, RarityEnum.COMMON)
    with patch("random.random", return_value=1.0):
        assert await RadioService.check_for_recruitment(async_session, vault.id) is None


async def test_check_for_recruitment_skips_full_vault_before_the_roll(async_session, vault, radio_room) -> None:
    await _commit(async_session, vault, population_max=0)
    rng = MagicMock()
    dweller = await RadioService.check_for_recruitment(async_session, vault.id, rng=rng)
    assert dweller is None
    rng.random.assert_not_called()
    await async_session.refresh(vault)
    assert vault.radio_mode == "happiness"
    assert await crud.dweller.count_living_in_vault(async_session, vault.id) == 0
    notifications = await notification_crud.get_user_notifications(async_session, vault.user_id)
    assert notifications[0].notification_type == NotificationType.RADIO_AUTO_SWITCHED_TO_HAPPINESS


async def test_recruit_dweller_returns_tuple(async_session, vault) -> None:
    result = await RadioService.recruit_dweller(async_session, vault.id)
    assert isinstance(result, tuple)
    assert len(result) == 2
    dweller, recycled = result
    assert isinstance(dweller, Dweller)
    assert isinstance(recycled, bool)


@pytest.mark.parametrize("race", [RaceOption.HUMAN, RaceOption.SUPER_MUTANT])
async def test_recruit_dweller_fresh_when_pool_empty(async_session, vault, race) -> None:
    # A zero rare chance pins the rarity roll to COMMON (0.04 would give RARE at random=0.0)
    with (
        patch("random.random", return_value=0.0),
        patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 0.0}),
        patch.object(
            game_config.dweller, "race_weights", new={option.value: int(option == race) for option in RaceOption}
        ),
    ):
        dweller, recycled = await RadioService.recruit_dweller(async_session, vault.id)
    assert recycled is False
    assert (dweller.vault_id, dweller.rarity) == (vault.id, RarityEnum.COMMON)
    assert dweller.first_name is not None
    assert dweller.visual_attributes["race"] == race.value
    if race == RaceOption.HUMAN:
        assert dweller.last_name is not None
    else:
        assert dweller.last_name is None


async def test_a_ghoul_week_recruit_is_a_ghoul_despite_human_only_weights(async_session, vault) -> None:
    event = _week_row(load_world_weeks()["GHOUL_WEEK"], datetime.now(UTC) - timedelta(hours=1))
    event.status = WorldEventStatus.ACTIVE
    async_session.add(event)
    await async_session.commit()
    with (
        patch("random.random", return_value=0.0),
        patch.object(game_config.features, "world_events", new=True),
        patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 0.0}),
        patch.object(game_config.radio, "recycle_enabled", new=False),
        patch.object(
            game_config.dweller, "race_weights", new={option.value: int(option == "human") for option in RaceOption}
        ),
    ):
        dweller, _ = await RadioService.recruit_dweller(async_session, vault.id)
    assert dweller.visual_attributes["race"] == RaceOption.GHOUL.value
    assert dweller.visual_attributes["faction"] in faction_restrictions[RaceOption.GHOUL]


@pytest.mark.parametrize(
    ("scenario_key", "majority", "minority"),
    [
        ("vault_68_test", GenderEnum.MALE, GenderEnum.FEMALE),
        ("vault_69_test", GenderEnum.FEMALE, GenderEnum.MALE),
    ],
)
async def test_ratio_vault_rolls_gender_for_fresh_rare_and_recycled_radio_recruits(
    async_session,
    vault,
    radio_dweller,
    deleted_dweller,
    scenario_key,
    majority,
    minority,
) -> None:
    vault.scenario_key = scenario_key
    deleted_dweller.gender = minority
    await async_session.commit()
    with (
        patch("random.random", return_value=0.0),
        patch("random.randrange", return_value=7) as gender_roll,
        patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 1.0}),
    ):
        recruit = await RadioService.check_for_recruitment(async_session, vault.id)
    gender_roll.assert_called_once_with(9)
    assert recruit is not None
    assert (recruit.gender, recruit.rarity) == (majority, RarityEnum.RARE)
    assert recruit.id != deleted_dweller.id
    with patch("random.random", return_value=0.0), patch("random.randrange", return_value=8):
        recruit, recycled, _ = await RadioService.manual_recruit(async_session, vault.id, caps_cost=0)
    assert recycled
    assert (recruit.id, recruit.gender) == (deleted_dweller.id, minority)


async def test_failed_ratio_recruit_preserves_caps_and_emits_no_success(
    async_session, db_connection, vault, radio_dweller
) -> None:
    await _commit(async_session, vault, scenario_key="vault_69_test", bottle_caps=1000)
    vault_id = vault.id
    initial_population = await crud.dweller.count_living_in_vault(async_session, vault_id)

    def fail_recruit_insert(_connection, _cursor, statement, _parameters, _context, _executemany):
        if statement.startswith("INSERT INTO dweller "):
            raise RuntimeError("recruit insert failed")

    event.listen(db_connection.sync_connection, "before_cursor_execute", fail_recruit_insert)
    try:
        with (
            patch.object(event_bus, "emit", wraps=event_bus.emit) as delivered,
            patch.object(game_config.radio, "recycle_enabled", new=False),
            pytest.raises(RuntimeError, match="recruit insert failed"),
        ):
            await RadioService.manual_recruit(async_session, vault_id, caps_cost=100)
    finally:
        event.remove(db_connection.sync_connection, "before_cursor_execute", fail_recruit_insert)
    await async_session.rollback()
    reloaded = await crud.vault.get(async_session, vault_id)
    assert reloaded.bottle_caps == 1000
    assert await crud.dweller.count_living_in_vault(async_session, vault_id) == initial_population
    delivered.assert_not_awaited()


async def test_manual_recruit_success(async_session, vault, radio_room, radio_dweller) -> None:
    await _commit(async_session, vault, bottle_caps=2000)
    initial_caps = vault.bottle_caps
    price = await RadioService.calculate_manual_recruit_price(async_session, vault.id)
    dweller, recycled, charged = await RadioService.manual_recruit(async_session, vault.id)
    assert dweller is not None
    assert dweller.vault_id == vault.id
    assert (charged, recycled) == (price, False)
    await async_session.refresh(vault)
    assert vault.bottle_caps == initial_caps - charged


async def test_manual_recruit_charges_the_price_quoted_under_the_lock(
    async_session, vault, radio_room, radio_dweller, monkeypatch
) -> None:
    await _commit(async_session, vault, bottle_caps=100_000)
    stale_quote = await RadioService.calculate_manual_recruit_price(async_session, vault.id)
    real_lock = crud.vault.lock_population_for_update

    async def lock_after_concurrent_arrival(session, vault_id):
        await _make_dweller(session, vault)  # the racing recruit commits before our lock is granted
        return await real_lock(session, vault_id)

    monkeypatch.setattr(crud.vault, "lock_population_for_update", lock_after_concurrent_arrival)

    _, _, charged = await RadioService.manual_recruit(async_session, vault.id)

    assert charged > stale_quote
    await async_session.refresh(vault)
    assert vault.bottle_caps == 100_000 - charged


async def test_manual_recruit_honours_an_explicit_caps_override(
    async_session, vault, radio_room, radio_dweller
) -> None:
    await _commit(async_session, vault, bottle_caps=1000)
    _, _, charged = await RadioService.manual_recruit(async_session, vault.id, caps_cost=0)
    assert charged == 0
    await async_session.refresh(vault)
    assert vault.bottle_caps == 1000


@pytest.mark.parametrize(
    ("caps", "population_max", "match"), [(COST - 1, None, "Insufficient caps"), (COST + 500, 1, "population capacity")]
)
async def test_manual_recruit_rejects_without_spending_caps(
    async_session, vault, radio_room, radio_dweller, caps, population_max, match
) -> None:
    fields = {"bottle_caps": caps} | ({} if population_max is None else {"population_max": population_max})
    await _commit(async_session, vault, **fields)
    initial_caps = vault.bottle_caps
    with pytest.raises(ValueError, match=match):
        await RadioService.manual_recruit(async_session, vault.id)
    await async_session.refresh(vault)
    assert vault.bottle_caps == initial_caps
    if population_max is not None:
        assert await crud.dweller.count_living_in_vault(async_session, vault.id) == 1


async def test_manual_recruit_no_radio(async_session, vault) -> None:
    with pytest.raises(ValueError, match="No radio room available"):
        await RadioService.manual_recruit(async_session, vault.id)


async def test_get_recruitment_stats_track_the_radio_room(async_session, vault) -> None:
    stats = await RadioService.get_recruitment_stats(async_session, vault.id)
    assert stats["has_radio"] is False
    assert (stats["recruitment_rate"], stats["radio_rooms_count"]) == (0.0, 0)
    await _make_radio_room(async_session, vault)
    stats = await RadioService.get_recruitment_stats(async_session, vault.id)
    assert stats["has_radio"] is True
    assert stats["recruitment_rate"] > 0.0
    assert stats["rate_per_hour"] > 0.0
    assert stats["estimated_hours_per_recruit"] > 0.0
    assert (stats["radio_rooms_count"], stats["manual_cost_caps"]) == (1, COST)


async def test_recruit_dweller_recycles_the_pooled_identity(async_session, vault, deleted_dweller) -> None:
    deleted_dweller_id = deleted_dweller.id
    original_race = deleted_dweller.visual_attributes.get("race")
    dweller, recycled = await _recruit(async_session, vault)
    assert recycled is True
    assert (dweller.id, dweller.vault_id) == (deleted_dweller_id, vault.id)
    assert dweller.is_deleted is False
    assert (dweller.rarity, dweller.bio) == (RarityEnum.RARE, GHOST_BIO)
    assert (dweller.image_url, dweller.thumbnail_url) == (GHOST_IMAGE, GHOST_THUMB)
    # Recycling restores the original race; it is never re-rolled.
    assert dweller.visual_attributes.get("race") == original_race


async def test_recruit_dweller_recycled_resets_stats(async_session, vault, deleted_dweller) -> None:
    partner = await _make_dweller(async_session, vault)
    deleted_dweller.level = 12
    deleted_dweller.experience = 500
    deleted_dweller.radiation = 75
    deleted_dweller.partner_id = partner.id
    async_session.add(deleted_dweller)
    await async_session.commit()
    dweller, recycled = await _recruit(async_session, vault)
    assert recycled is True
    assert (dweller.level, dweller.experience) == (1, 0)
    assert dweller.radiation == 0
    assert dweller.partner_id is None


@pytest.mark.parametrize(("recycle", "roll"), [(False, 0.0), (True, 0.99)])
async def test_recruit_dweller_falls_back_to_a_fresh_dweller(
    async_session, vault, deleted_dweller, recycle, roll
) -> None:
    # A zero rare chance pins the rarity roll to COMMON (0.04 would give RARE at random=0.0).
    with (
        patch.object(game_config.radio, "recycle_enabled", new=recycle),
        patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 0.0}),
    ):
        dweller, recycled = await _recruit(async_session, vault, roll=roll)
    assert recycled is False
    assert dweller.id != deleted_dweller.id
    assert dweller.rarity == RarityEnum.COMMON


async def test_recruit_dweller_rare_chance_rolls_rare(async_session, vault) -> None:
    # 0.5 < 1.0 → RARE; 0.5 < 0.0 is False → COMMON. Both rolls use the same mocked value.
    with patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 1.0}):
        dweller, recycled = await _recruit(async_session, vault, roll=0.5)
    assert recycled is False
    assert dweller.rarity == RarityEnum.RARE
    with patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 0.0}):
        dweller, recycled = await _recruit(async_session, vault, roll=0.5)
    assert recycled is False
    assert dweller.rarity == RarityEnum.COMMON


async def test_recruit_dweller_fresh_recruit_inherits_race_weights(async_session, vault) -> None:
    with patch.object(game_config.radio, "recycle_enabled", new=False):
        dweller, recycled = await _recruit(async_session, vault, roll=0.99)
    assert recycled is False
    race = dweller.visual_attributes.get("race")
    faction = dweller.visual_attributes.get("faction")
    assert race in {r.value for r in RaceOption}
    assert faction in faction_restrictions[RaceOption(race)]


async def test_recruit_dweller_skips_recycling_when_override_provided(async_session, vault, deleted_dweller) -> None:
    override = DwellerCreateCommonOverride(first_name="Custom", last_name="Name")
    dweller, recycled = await _recruit(async_session, vault, override=override)
    assert recycled is False
    assert (dweller.first_name, dweller.last_name) == ("Custom", "Name")
    assert dweller.id != deleted_dweller.id


async def test_a_named_recruit_cannot_claim_a_pool_rarity(async_session, vault) -> None:
    override = DwellerCreateCommonOverride(first_name="Named", last_name="Legend")
    with (
        patch.object(game_config.radio, "legendary_chance_by_tier", new={"1": 1.0}),
        patch.object(game_config.radio, "rare_chance_by_tier", new={"1": 0.0}),
    ):
        dweller, recycled = await _recruit(async_session, vault, roll=0.0, override=override)
    assert recycled is False
    assert (dweller.first_name, dweller.rarity) == ("Named", RarityEnum.COMMON)


async def test_recruit_dweller_falls_back_on_resource_conflict(async_session, vault, deleted_dweller) -> None:
    with patch.object(
        dweller_recycling_service,
        "recycle_dweller_for_vault",
        new_callable=AsyncMock,
        side_effect=ResourceConflictException(detail="already restored"),
    ):
        dweller, recycled = await _recruit(async_session, vault)
    assert recycled is False
    assert dweller is not None
    assert dweller.vault_id == vault.id


async def test_recruit_dweller_does_not_recycle_recently_deleted(async_session, vault) -> None:
    recent = await _make_dweller(async_session, vault, first_name="Fresh", last_name="Delete")
    recent.is_deleted = True
    recent.deleted_at = datetime.now(UTC) - timedelta(days=1)  # below the 7-day threshold
    async_session.add(recent)
    await async_session.commit()
    dweller, recycled = await _recruit(async_session, vault)
    assert recycled is False
    assert dweller.id != recent.id


async def test_daily_broadcast_requires_a_radio_room(async_session, vault) -> None:
    with pytest.raises(RadioRoomRequiredException):
        await get_or_create_daily(async_session, vault.id)
    assert await get_today_broadcast(async_session, vault.id) is None


async def test_daily_broadcast_airs_with_a_radio_room(async_session, vault, radio_room) -> None:
    with patch.object(broadcast_service, "_render_audio", new=AsyncMock(return_value=(None, None))):
        broadcast = await get_or_create_daily(async_session, vault.id)
    assert broadcast.trigger == "daily"
    assert broadcast.script


# --- dynamic manual-recruit pricing ---


async def test_manual_recruit_price_is_the_base_at_the_population_floor(async_session, vault) -> None:
    assert await RadioService.calculate_manual_recruit_price(async_session, vault.id) == COST
    assert await RadioService.calculate_manual_recruit_price(async_session, vault.id, population=10) == COST


async def test_manual_recruit_price_rises_with_population_and_clamps(async_session, vault) -> None:
    prices = [
        await RadioService.calculate_manual_recruit_price(async_session, vault.id, population=population)
        for population in (10, 25, 50, 110, 1000)
    ]
    assert prices == [500, 650, 900, 1500, 1500]


async def test_manual_recruit_price_rounds_to_ten_and_never_drops_below_base(async_session, vault) -> None:
    for population in range(120):
        price = await RadioService.calculate_manual_recruit_price(async_session, vault.id, population=population)
        assert price % 10 == 0
        assert price >= COST


async def test_each_recent_arrival_adds_a_price_step(async_session, vault) -> None:
    prices = []
    for _ in range(3):
        await _make_dweller(async_session, vault)
        prices.append(await RadioService.calculate_manual_recruit_price(async_session, vault.id, population=10))
    assert prices == [550, 600, 650]


async def test_stale_deleted_and_dead_arrivals_do_not_raise_the_price(async_session, vault) -> None:
    stale = await _make_dweller(async_session, vault)
    stale.created_at = utcnow() - timedelta(hours=game_config.radio.recruit_cost_join_window_hours + 1)
    ghost = await _make_dweller(async_session, vault)
    ghost.is_deleted = True
    dead = await _make_dweller(async_session, vault)
    dead.is_dead = True
    async_session.add_all([stale, ghost, dead])
    await async_session.commit()
    assert await RadioService.calculate_manual_recruit_price(async_session, vault.id, population=10) == COST


async def test_manual_recruit_rejects_caps_below_the_dynamic_price(
    async_session, vault, radio_room, radio_dweller
) -> None:
    price = await RadioService.calculate_manual_recruit_price(async_session, vault.id)
    await _commit(async_session, vault, bottle_caps=price - 10)
    with pytest.raises(ValueError, match=rf"Insufficient caps \({price - 10}/{price}\)"):
        await RadioService.manual_recruit(async_session, vault.id)
    await async_session.refresh(vault)
    assert vault.bottle_caps == price - 10


async def test_recruitment_stats_quote_the_dynamic_price(async_session, vault, radio_room, radio_dweller) -> None:
    price = await RadioService.calculate_manual_recruit_price(async_session, vault.id)
    stats = await RadioService.get_recruitment_stats(async_session, vault.id)
    assert stats["manual_cost_caps"] == price > COST


async def test_recruitment_stats_without_a_vault_fall_back_to_the_base_price(async_session) -> None:
    stats = await RadioService.get_recruitment_stats(async_session, uuid4())
    assert (stats["manual_cost_caps"], stats["raid_risk_per_hour"]) == (COST, 0.0)


# --- radio beacon raid risk ---


async def test_raid_risk_is_zero_without_a_recruitment_broadcast(async_session, vault) -> None:
    await _raid_ready_vault(async_session, vault)
    await _commit(async_session, vault, radio_mode="happiness")
    assert await RadioService.calculate_raid_risk(async_session, vault) == 0.0


async def test_raid_risk_is_zero_for_an_unstaffed_studio(async_session, vault) -> None:
    await _raid_ready_vault(async_session, vault, staffed=False)
    assert await RadioService.calculate_raid_risk(async_session, vault) == 0.0


async def test_raid_risk_scales_with_the_studio_tier(async_session, vault) -> None:
    await _raid_ready_vault(async_session, vault, tier=2)
    expected = game_config.radio.raid_chance_per_hour * game_config.radio.tier_2_multiplier
    assert await RadioService.calculate_raid_risk(async_session, vault) == pytest.approx(expected)
    stats = await RadioService.get_recruitment_stats(async_session, vault.id)
    assert stats["raid_risk_per_hour"] == pytest.approx(expected)


@pytest.mark.parametrize(("mode", "staffed"), [("happiness", True), ("recruitment", False)])
async def test_check_for_raid_needs_a_staffed_recruitment_broadcast(async_session, vault, mode, staffed) -> None:
    await _raid_ready_vault(async_session, vault, staffed=staffed)
    await _commit(async_session, vault, radio_mode=mode)
    with patch.object(incident_spawning, "spawn_incident", new_callable=AsyncMock) as spawn:
        assert await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(0.0)) is None
    spawn.assert_not_awaited()


@pytest.mark.parametrize(
    ("activity_minutes", "presence_minutes", "state_exists"),
    [(0, 0, False), (30, 0, True), (0, 5, True), (0, None, True)],
)
async def test_check_for_raid_needs_a_present_player(
    async_session, vault, activity_minutes, presence_minutes, state_exists
) -> None:
    await _raid_ready_vault(async_session, vault)
    state = await game_state_crud.get_by_vault_id(async_session, vault.id)
    if state is None:
        raise AssertionError("raid setup must create game state")
    if not state_exists:
        await async_session.delete(state)
    else:
        state.last_activity_time = utcnow() - timedelta(minutes=activity_minutes)
        state.last_presence_at = None if presence_minutes is None else utcnow() - timedelta(minutes=presence_minutes)
        async_session.add(state)
    await async_session.commit()
    with patch.object(incident_spawning, "spawn_incident", new_callable=AsyncMock) as spawn:
        assert await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(0.0)) is None
    spawn.assert_not_awaited()


async def test_check_for_raid_does_not_spawn_when_the_roll_fails(async_session, vault) -> None:
    await _raid_ready_vault(async_session, vault)
    with patch.object(incident_spawning, "spawn_incident", new_callable=AsyncMock) as spawn:
        assert await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(1.0)) is None
    spawn.assert_not_awaited()


async def test_check_for_raid_spawns_a_raider_attack_at_the_vault_door(async_session, vault) -> None:
    door, _ = await _raid_ready_vault(async_session, vault)
    with patch("random.randint", return_value=1):
        incident = await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(0.0))
    assert incident is not None
    assert (incident.type, incident.room_id) == (IncidentType.RAIDER_ATTACK, door.id)


async def test_check_for_raid_respects_the_raider_cooldown(async_session, vault) -> None:
    door, _ = await _raid_ready_vault(async_session, vault)
    recent = await incident_crud.create(
        async_session, vault_id=vault.id, room_id=door.id, incident_type=IncidentType.RAIDER_ATTACK, difficulty=1
    )
    recent.status = IncidentStatus.RESOLVED
    recent.start_time = utcnow() - timedelta(seconds=game_config.radio.raid_cooldown_seconds // 2)
    async_session.add(recent)
    await async_session.commit()
    with patch.object(incident_spawning, "spawn_incident", new_callable=AsyncMock) as spawn:
        assert await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(0.0)) is None
    spawn.assert_not_awaited()


async def test_check_for_raid_respects_the_active_incident_cap(async_session, vault) -> None:
    door, _ = await _raid_ready_vault(async_session, vault)
    for _ in range(game_config.incident.max_active_incidents):
        await incident_crud.create(
            async_session, vault_id=vault.id, room_id=door.id, incident_type=IncidentType.FIRE, difficulty=1
        )
    with patch.object(incident_spawning, "spawn_incident", new_callable=AsyncMock) as spawn:
        assert await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(0.0)) is None
    spawn.assert_not_awaited()


@pytest.mark.parametrize(("tier", "expected_difficulty"), [(1, 1), (3, 3)])
async def test_raid_difficulty_grows_with_the_studio_tier(async_session, vault, tier, expected_difficulty) -> None:
    await _raid_ready_vault(async_session, vault, tier=tier)
    with patch("random.randint", return_value=1):
        incident = await RadioService.check_for_raid(async_session, vault.id, seconds_passed=3600, rng=_rng(0.0))
    assert incident is not None
    assert incident.difficulty == expected_difficulty


# --- tier-gated recruit rarity ---


async def _staffed_studio(session: AsyncSession, vault, *, tier: int = 1) -> Room:
    """A radio studio at ``tier`` with one dweller actually working the broadcast."""
    studio = await _make_radio_room(session, vault)
    dj = await _make_dweller(session, vault, studio, **DJ)
    studio.tier = tier
    dj.status = DwellerStatusEnum.WORKING
    session.add_all([studio, dj])
    await session.commit()
    return studio


async def test_tier_one_studio_recruits_a_rare_never_a_legendary(async_session, vault) -> None:
    # roll=0.0 clears both thresholds at tier 2 and 3; tier 1's legendary chance is zero by design.
    await _staffed_studio(async_session, vault, tier=1)
    with patch.object(game_config.radio, "recycle_enabled", new=False):
        dweller, recycled = await _recruit(async_session, vault, roll=0.0)
    assert (recycled, dweller.rarity) == (False, RarityEnum.RARE)


async def test_tier_three_studio_recruits_a_collected_legendary(async_session, vault) -> None:
    await _staffed_studio(async_session, vault, tier=3)
    with patch.object(game_config.radio, "recycle_enabled", new=False):
        dweller, recycled = await _recruit(async_session, vault, roll=0.0)
    assert (recycled, dweller.rarity) == (False, RarityEnum.LEGENDARY)
    legendary_names = {
        f"{template.first_name} {template.last_name or ''}".strip()
        for template in game_data_store.get_dwellers_by_rarity(RarityEnum.LEGENDARY.value)
    }
    assert f"{dweller.first_name} {dweller.last_name or ''}".strip() in legendary_names


async def test_recycling_never_restores_a_collected_legendary(async_session, vault) -> None:
    await _staffed_studio(async_session, vault, tier=3)
    served = await _make_dweller(async_session, vault, **{**GHOST, "rarity": RarityEnum.LEGENDARY})
    served.is_deleted = True
    served.deleted_at = utcnow() - timedelta(days=10)
    async_session.add(served)
    await async_session.commit()

    dweller, recycled = await _recruit(async_session, vault, roll=0.0)

    # The pool it could have been laundered from is empty: the recruit is minted, not restored.
    assert recycled is False
    assert dweller.id != served.id


async def test_an_exhausted_legendary_pool_falls_back_to_rare(async_session, vault) -> None:
    with patch.object(game_data_store, "pick_template", return_value=None):
        payload = await crud.dweller.prepare_random_dweller(async_session, vault.id, rarity=RarityEnum.LEGENDARY)
    assert payload["rarity"] == RarityEnum.RARE


async def test_recruitment_stats_quote_the_tier_odds(async_session, vault) -> None:
    await _staffed_studio(async_session, vault, tier=3)
    stats = await RadioService.get_recruitment_stats(async_session, vault.id)
    assert (stats["rare_chance"], stats["legendary_chance"], stats["studio_tier"]) == (0.12, 0.015, 3)


async def test_recruitment_stats_report_no_rarity_odds_without_a_radio(async_session, vault) -> None:
    stats = await RadioService.get_recruitment_stats(async_session, vault.id)
    assert (stats["rare_chance"], stats["legendary_chance"], stats["studio_tier"]) == (0.0, 0.0, 0)
