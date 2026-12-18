"""Road tollbooth stops: a routed run halts at a booth, the player pays, fights or detours, and an idle one detours."""

import math
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import event
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import DwellerLocationRelationEnum
from app.core.game_config import game_config
from app.crud.exploration import exploration as exploration_crud
from app.crud.vault_slot import vault_slot
from app.models.dweller import Dweller
from app.models.exploration import Exploration
from app.models.notification import Notification
from app.models.vault import Vault
from app.models.world_location import VaultLocationState, WorldLocation
from app.schemas.exploration import ExplorationRead
from app.services.exploration import combat_calculator as combat_module
from app.services.exploration.dispatch_resolution import resolve_dispatch_arrival
from app.services.exploration.expedition import expedition_service
from app.services.exploration.tollbooths import tollbooth_service
from app.services.exploration_service import exploration_service
from app.services.game_tick.dwellers_tick import process_explorations
from app.services.map import bio_registration
from app.services.world_snapshot_service import world_snapshot_service
from app.utils import road_routes
from app.utils.exceptions import ResourceConflictException, ValidationException
from app.utils.time import as_utc, utcnow
from app.utils.vault_slots import all_slot_coords

pytestmark = pytest.mark.usefixtures("default_world_snapshot")

STRONG = {
    **dict.fromkeys(("strength", "perception", "endurance", "charisma", "intelligence", "agility", "luck"), 10),
    "level": 30,
    "health": 100,
    "max_health": 100,
    "radiation": 0,
}
HIGHWAY_TOLL = game_config.exploration.road_tolls[2]


async def _commit(db: AsyncSession, *objects) -> None:
    db.add_all(list(objects))
    await db.commit()


async def _target(db: AsyncSession, vault: Vault, dweller: Dweller) -> WorldLocation:
    await vault_slot.claim_next(db_session=db, vault_id=vault.id)
    await db.commit()
    await bio_registration.register_bio_places(db, dweller, origin_place="Red Rocket", visited_places=[])
    state = (
        await db.execute(
            select(VaultLocationState)
            .join(WorldLocation, WorldLocation.id == VaultLocationState.location_id)
            .where(VaultLocationState.vault_id == vault.id, WorldLocation.name == "Red Rocket")
        )
    ).scalar_one()
    await crud.world_location.link_dweller(
        db, dweller.id, state.location_id, DwellerLocationRelationEnum.VISITED, is_unlocked=True
    )
    for key, value in STRONG.items():
        setattr(dweller, key, value)
    await _commit(db, dweller)
    return await crud.world_location.get_registry(db, state.location_id)


async def _highways_through_a_booth(db: AsyncSession, vault: Vault, target: tuple[float, float]) -> tuple:
    """Two highways from the vault's door to the place, meeting at a junction clear of every slot: a tier 3 booth."""
    origin = await exploration_service._vault_origin(db, vault.id)
    junction = next(
        point
        for f in (i / 20 for i in range(2, 19))
        if (
            point := (
                round(origin[0] + (target[0] - origin[0]) * f, 4),
                round(origin[1] + (target[1] - origin[1]) * f, 4),
            )
        )
        and min(math.dist(point, slot) for slot in all_slot_coords()) >= road_routes.BOOTH_CLEARANCE
    )
    snapshot = await world_snapshot_service.get_or_generate(db)
    snapshot.roads = {
        "checksum": f"road-{uuid4()}",
        "segments": [
            {"id": "in", "kind": "highway", "points": [list(origin), list(junction)]},
            {"id": "out", "kind": "highway", "points": [list(junction), list(target)]},
        ],
    }
    await _commit(db, snapshot)
    return origin, junction


def _booth(junction: tuple) -> str:
    return f"booth-{junction[0]:.2f}-{junction[1]:.2f}"


async def _dispatched(db: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch) -> tuple[Exploration, tuple]:
    monkeypatch.setattr(game_config.features, "road_tollbooths", True)
    location = await _target(db, vault, dweller)
    target = (location.coord_x, location.coord_y)
    origin, junction = await _highways_through_a_booth(db, vault, target)
    run = await exploration_service.dispatch(db, vault.id, [dweller.id], location.id)
    return run, junction


async def _stopped(db: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch) -> tuple[Exploration, tuple]:
    """A dispatch whose whole road leg is due: the walk ends at the booth, not at the place."""
    run, junction = await _dispatched(db, vault, dweller, monkeypatch)
    shift = timedelta(hours=run.route[-1][2])
    run.start_time -= shift
    run.position_as_of -= shift
    run.trail[0]["t"] = run.start_time.isoformat()
    await _commit(db, run)
    return await exploration_service.advance(db, run.id), junction


async def test_a_routed_dispatch_notes_the_booth_on_its_road_and_stops_there(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _dispatched(async_session, vault, dweller, monkeypatch)
    booth_id = f"booth-{junction[0]:.2f}-{junction[1]:.2f}"
    assert run.tolls == {
        "ahead": [{"id": booth_id, "x": junction[0], "y": junction[1], "tier": 3}],
        "passed": [],
        "pending": None,
    }
    arrives = run.start_time + timedelta(hours=road_routes.hours_at(run.route, junction))

    shift = timedelta(hours=run.route[-1][2])
    run.start_time -= shift
    run.position_as_of -= shift
    run.trail[0]["t"] = run.start_time.isoformat()
    await _commit(async_session, run)
    run = await exploration_service.advance(async_session, run.id)

    assert (run.pos_x, run.pos_y) == pytest.approx(junction)
    assert as_utc(run.paused_at) == pytest.approx(arrives - shift, abs=timedelta(seconds=1))
    assert run.pending_toll["id"] == booth_id
    assert (run.pending_toll["toll"], run.pending_toll["notified"]) == (HIGHWAY_TOLL, False)
    # Held at the booth: later ticks burn the clock without moving.
    later = await exploration_service.advance(async_session, run.id, now=utcnow() + timedelta(hours=1))
    assert (later.pos_x, later.pos_y) == pytest.approx(junction)
    assert not await exploration_service.has_arrived(async_session, later)


async def test_the_tick_reports_a_stop_once(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)

    await process_explorations(async_session, vault.id)
    await process_explorations(async_session, vault.id)

    notes = (await async_session.execute(select(Notification).where(Notification.vault_id == vault.id))).scalars()
    reports = [n for n in notes if (n.meta_data or {}).get("event") == "tollbooth"]
    assert len(reports) == 1
    assert reports[0].meta_data["toll"] == HIGHWAY_TOLL
    await async_session.refresh(run)
    assert run.pending_toll["notified"] is True


async def test_paying_the_toll_spends_caps_and_walks_on_past_the_booth(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    caps = vault.bottle_caps

    run = await tollbooth_service.answer(async_session, vault.id, run.id, _booth(junction), "pay")

    await async_session.refresh(vault)
    assert vault.bottle_caps == caps - HIGHWAY_TOLL
    assert run.paused_at is None
    assert run.pending_toll is None
    assert run.tolls["passed"] == [f"booth-{junction[0]:.2f}-{junction[1]:.2f}"]
    assert "Paid" in run.events[-1]["description"]
    # The rest of the road is walked; the paid booth never stops the run again.
    run = await exploration_service.advance(async_session, run.id, now=utcnow() + timedelta(hours=24))
    assert await exploration_service.has_arrived(async_session, run)


async def test_a_vault_short_of_the_toll_cannot_pay_and_stays_stopped(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    run_id = run.id
    vault.bottle_caps = HIGHWAY_TOLL - 1
    await _commit(async_session, vault)

    with pytest.raises(ValidationException, match="toll"):
        await tollbooth_service.answer(async_session, vault.id, run_id, _booth(junction), "pay")
    await async_session.rollback()

    run = await exploration_crud.get(async_session, run_id)
    await async_session.refresh(run)
    await async_session.refresh(vault)
    assert vault.bottle_caps == HIGHWAY_TOLL - 1
    assert run.pending_toll is not None
    assert run.paused_at is not None


async def test_a_toll_payment_that_fails_late_keeps_the_caps_and_the_stop(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    run_id, caps = run.id, vault.bottle_caps
    connection = (await async_session.connection()).sync_connection

    def fail_run_update(_conn, _cursor, statement, _params, _context, _executemany):
        if statement.startswith("UPDATE exploration"):
            raise RuntimeError("run update failed")

    event.listen(connection, "before_cursor_execute", fail_run_update)
    try:
        with pytest.raises(RuntimeError, match="run update failed"):
            await tollbooth_service.answer(async_session, vault.id, run_id, _booth(junction), "pay")
    finally:
        event.remove(connection, "before_cursor_execute", fail_run_update)
    await async_session.rollback()

    run = await exploration_crud.get(async_session, run_id)
    await async_session.refresh(run)
    await async_session.refresh(vault)
    assert vault.bottle_caps == caps
    assert run.pending_toll is not None
    assert not [e for e in run.events if "Paid" in e.get("description", "")]


async def test_winning_the_fight_costs_health_but_no_caps(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    caps = vault.bottle_caps
    monkeypatch.setattr(combat_module.random, "random", lambda: 0.0)

    run = await tollbooth_service.answer(async_session, vault.id, run.id, _booth(junction), "fight")

    await async_session.refresh(vault)
    await async_session.refresh(dweller)
    assert vault.bottle_caps == caps
    assert dweller.health < 100
    assert "Fought through" in run.events[-1]["description"]
    assert not run.is_redirected()
    assert run.pending_toll is None


async def test_losing_the_fight_wounds_but_never_kills_and_detours(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    dweller.health = 2
    await _commit(async_session, dweller)
    monkeypatch.setattr(combat_module.random, "random", lambda: 0.999)

    run = await tollbooth_service.answer(async_session, vault.id, run.id, _booth(junction), "fight")

    await async_session.refresh(dweller)
    assert (dweller.health, dweller.is_dead) == (1, False)
    assert "Beaten back" in run.events[-1]["description"]
    assert run.is_redirected()


async def test_a_detour_replans_around_the_booth_and_stretches_the_deadline(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    duration = run.duration

    run = await tollbooth_service.answer(async_session, vault.id, run.id, _booth(junction), "detour")

    assert run.is_redirected()
    assert run.route[0][:2] == pytest.approx(list(junction))
    # The only road runs through the booth, so the way around is the straight walk from it.
    assert [tuple(p[:2]) for p in run.route[1:]].count(tuple(junction)) == 0
    assert run.duration >= duration
    assert run.pending_toll is None
    run = await exploration_service.advance(async_session, run.id, now=utcnow() + timedelta(hours=24))
    assert await exploration_service.has_arrived(async_session, run)


async def test_an_unanswered_stop_detours_on_its_own_at_the_deadline(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    caps = vault.bottle_caps
    deadline = datetime.fromisoformat(run.pending_toll["deadline"])
    assert as_utc(deadline) - utcnow() == pytest.approx(
        timedelta(minutes=game_config.exploration.toll_answer_minutes), abs=timedelta(minutes=1)
    )
    await process_explorations(async_session, vault.id)  # the first tick reports the stop
    await async_session.refresh(run)
    run.tolls = {
        **run.tolls,
        "pending": {**run.pending_toll, "deadline": (utcnow() - timedelta(minutes=1)).isoformat()},
    }
    await _commit(async_session, run)

    await process_explorations(async_session, vault.id)

    await async_session.refresh(run)
    await async_session.refresh(vault)
    assert run.pending_toll is None
    assert run.is_redirected()
    assert "No answer came" in run.events[-1]["description"]
    assert vault.bottle_caps == caps


async def test_recalling_a_stopped_explorer_drops_the_stop(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)

    run = await exploration_service.start_return(async_session, run.id, recalled=True)

    assert run.is_returning()
    assert run.pending_toll is None
    assert run.paused_at is None
    with pytest.raises(ResourceConflictException, match="not stopped"):
        await tollbooth_service.answer(async_session, vault.id, run.id, _booth(junction), "pay")


async def test_a_stopped_explorer_cannot_be_steered_until_it_answers(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)

    assert await expedition_service.list_available_sites(async_session, run.id) == []
    with pytest.raises(ValidationException, match="Answer the tollbooth first"):
        await exploration_service.redirect(async_session, run.id, location_id=run.target_location_id)


async def test_with_the_feature_dark_no_booth_is_noted_or_stops_a_run(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    location = await _target(async_session, vault, dweller)
    await _highways_through_a_booth(async_session, vault, (location.coord_x, location.coord_y))

    run = await exploration_service.dispatch(async_session, vault.id, [dweller.id], location.id)
    shift = timedelta(hours=run.route[-1][2])
    run.start_time -= shift
    run.position_as_of -= shift
    run.trail[0]["t"] = run.start_time.isoformat()
    await _commit(async_session, run)
    run = await exploration_service.advance(async_session, run.id)

    assert run.tolls is None
    assert run.paused_at is None
    assert await exploration_service.has_arrived(async_session, run)


async def test_turning_the_feature_off_lets_a_run_already_out_walk_on_free(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    caps = vault.bottle_caps
    monkeypatch.setattr(game_config.features, "road_tollbooths", False)

    await process_explorations(async_session, vault.id)

    await async_session.refresh(run)
    await async_session.refresh(vault)
    assert (run.pending_toll, run.paused_at, run.is_redirected()) == (None, None, False)
    assert vault.bottle_caps == caps
    # Booths noted while the flag was on stop nobody once it is off.
    run.tolls = {**run.tolls, "passed": []}
    await _commit(async_session, run)
    run = await exploration_service.advance(async_session, run.id, now=utcnow() + timedelta(hours=24))
    assert run.pending_toll is None
    assert await exploration_service.has_arrived(async_session, run)


async def test_a_detour_that_cannot_fit_the_trip_turns_the_dispatch_home(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _stopped(async_session, vault, dweller, monkeypatch)
    # Twenty-three hours already gone: no way around fits the 24-hour trip.
    shift = timedelta(hours=23)
    run.start_time -= shift
    run.position_as_of -= shift
    await _commit(async_session, run)

    run = await tollbooth_service.answer(async_session, vault.id, run.id, _booth(junction), "detour")

    assert run.duration <= 24
    assert run.is_returning()
    ExplorationRead.model_validate(run)


async def test_an_answer_for_another_booth_is_refused(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    """A replayed answer from an earlier stop names that booth, so it cannot settle (or charge for) this one."""
    run, _ = await _stopped(async_session, vault, dweller, monkeypatch)
    caps = vault.bottle_caps

    with pytest.raises(ResourceConflictException, match="not stopped at that tollbooth"):
        await tollbooth_service.answer(async_session, vault.id, run.id, "booth-0.00-0.00", "pay")

    await async_session.refresh(vault)
    assert vault.bottle_caps == caps


async def test_a_stop_reached_on_the_way_to_a_redirect_is_kept_and_blocks_it(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, junction = await _dispatched(async_session, vault, dweller, monkeypatch)
    shift = timedelta(hours=run.route[-1][2])
    run.start_time -= shift
    run.position_as_of -= shift
    run.trail[0]["t"] = run.start_time.isoformat()
    await _commit(async_session, run)
    run_id = run.id

    with pytest.raises(ValidationException, match="Answer the tollbooth first"):
        await exploration_service.redirect(async_session, run_id, location_id=run.target_location_id)

    run = await exploration_crud.get(async_session, run_id)
    await async_session.refresh(run)
    assert run.pending_toll["id"] == _booth(junction)
    assert (run.pos_x, run.pos_y) == pytest.approx(junction)


async def test_a_stopped_dispatch_neither_arrives_nor_expires(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, _ = await _stopped(async_session, vault, dweller, monkeypatch)

    await resolve_dispatch_arrival(async_session, run.id, arrived=True)
    run.duration = 0  # long out of time too
    await _commit(async_session, run)
    await resolve_dispatch_arrival(async_session, run.id)

    await async_session.refresh(run)
    assert run.is_active()
    assert run.pending_toll is not None
    assert not await exploration_service.has_arrived(async_session, run)


async def test_a_late_tick_reports_first_and_gives_the_whole_window(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    run, _ = await _stopped(async_session, vault, dweller, monkeypatch)
    run.tolls = {**run.tolls, "pending": {**run.pending_toll, "deadline": (utcnow() - timedelta(hours=1)).isoformat()}}
    await _commit(async_session, run)

    await process_explorations(async_session, vault.id)

    await async_session.refresh(run)
    assert run.pending_toll["notified"] is True
    assert as_utc(datetime.fromisoformat(run.pending_toll["deadline"])) > utcnow() + timedelta(minutes=29)


async def test_a_site_pause_that_settles_into_a_booth_is_refused(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch
) -> None:
    """One pause at a time: walking up to a site entry that first reaches a booth leaves the booth to answer."""
    run, _ = await _dispatched(async_session, vault, dweller, monkeypatch)
    shift = timedelta(hours=run.route[-1][2])
    run.start_time -= shift
    run.position_as_of -= shift
    run.trail[0]["t"] = run.start_time.isoformat()
    await _commit(async_session, run)

    with pytest.raises(ValidationException, match="Answer the tollbooth first"):
        await exploration_service.pause_for_encounter(async_session, run)
