"""Overseer orders: who may give which, the daily limit, and what an order does to the vault."""

from datetime import timedelta

import pytest
from sqlalchemy import event
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import (
    AgeGroupEnum,
    CombatZonePartyStatus,
    DwellerStatusEnum,
    GenderEnum,
    RaceEnum,
    RarityEnum,
    RoomTypeEnum,
    SPECIALEnum,
)
from app.crud import game_state_crud
from app.models.combat_zone import CombatZoneParty
from app.models.dweller import Dweller
from app.models.game_state import GameState
from app.models.room import Room
from app.models.vault import Vault
from app.options.overseer_orders import OVERSEER_ORDERS
from app.schemas.dweller import DwellerCreate
from app.services import election_service
from app.services import overseer_order_service as orders
from app.services.family.death_service import death_service
from app.services.game_loop_service import game_loop_service
from app.services.happiness_service import HappinessService
from app.services.overseer_service import appoint, recall
from app.services.resource_manager_service import ResourceManager
from app.services.room_service import room_service
from app.tests.factory.rooms import create_overseers_office
from app.utils.exceptions import InsufficientResourcesException, ResourceConflictException, ValidationException
from app.utils.time import utcnow


async def _dweller(session: AsyncSession, vault: Vault, name: str, **attrs) -> Dweller:
    dweller = await crud.dweller.create(
        session,
        DwellerCreate(
            first_name=name,
            last_name="Tester",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=AgeGroupEnum.ADULT,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )
    for key, value in attrs.items():
        setattr(dweller, key, value)
    session.add(dweller)
    await session.commit()
    return dweller


async def _office(session: AsyncSession, vault: Vault) -> Room:
    room = Room(**create_overseers_office(), vault_id=vault.id)
    session.add(room)
    await session.commit()
    return room


async def _seated(session: AsyncSession, vault: Vault, **attrs) -> Dweller:
    await _office(session, vault)
    ada = await _dweller(session, vault, "Ada", **attrs)
    await appoint(session, vault, ada.id)
    return ada


async def _age(session: AsyncSession, vault: Vault, hours: float) -> None:
    await session.refresh(vault)
    issued_at = utcnow() - timedelta(hours=hours)
    assert vault.overseer_order
    vault.overseer_order = {**vault.overseer_order, "issued_at": issued_at.isoformat()}
    session.add(vault)
    await session.commit()


def _locked(state) -> set[str]:
    return {option.key for option in state.options if option.locked_reason}


@pytest.mark.parametrize(
    ("race", "own"),
    [
        (RaceEnum.HUMAN, None),
        (RaceEnum.GHOUL, "old_world_rationing"),
        (RaceEnum.SUPER_MUTANT, "heavy_labour"),
        (RaceEnum.SYNTH, "optimised_rota"),
    ],
)
async def test_race_decides_which_orders_are_on_offer(async_session, vault, race, own) -> None:
    await _seated(async_session, vault, visual_attributes={"race": race.value})

    state = await orders.orders_state(async_session, vault)

    raced = {key for key, order in OVERSEER_ORDERS.items() if order.race is not None}
    assert _locked(state) == (raced - {own}) | {"family_hours"}


async def test_family_hours_needs_living_family_in_the_vault(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    child = await _dweller(async_session, vault, "Bea", parent_1_id=ada.id)
    assert "family_hours" not in _locked(await orders.orders_state(async_session, vault))

    child.is_dead = True
    async_session.add(child)
    await async_session.commit()
    assert "family_hours" in _locked(await orders.orders_state(async_session, vault))


def test_effects_state_the_numbers_the_rules_use() -> None:
    def said(key: str) -> list[tuple[bool, bool, str, str]]:
        return [(e.gain, e.rising, e.text, e.amount) for e in OVERSEER_ORDERS[key].effects]

    # Using less is a gain, and gains come first whatever the order they are computed in.
    assert said("old_world_rationing") == [
        (True, False, "Use less food and water", "-15%"),
        (False, False, "Happiness falls a little", "-5"),
    ]
    assert said("rest_day") == [
        (True, True, "Happiness rises", "+8"),
        (False, False, "Make fewer supplies", "-10%"),
    ]
    assert said("optimised_rota")[1] == (False, False, "Happiness falls a lot", "-10")
    assert all([e.gain for e in order.effects] == [True, False] for order in OVERSEER_ORDERS.values())


async def test_candidates_show_what_each_adult_would_bring(async_session, vault) -> None:
    partner = await _dweller(async_session, vault, "Bea")
    ghoul = await _dweller(
        async_session, vault, "Nora", visual_attributes={"race": "ghoul"}, partner_id=partner.id, charisma=10
    )
    partner.partner_id = ghoul.id
    async_session.add(partner)
    await async_session.commit()
    dead = await _dweller(async_session, vault, "Cid", is_dead=True)
    await _dweller(async_session, vault, "Ada", age_group=AgeGroupEnum.CHILD)
    await _dweller(async_session, vault, "Eve", parent_1_id=dead.id)

    offers = await orders.candidates(async_session, vault)

    assert [(o.name, o.race, o.order_keys, o.capacity) for o in offers] == [
        ("Nora Tester", "Ghoul", ["family_hours", "old_world_rationing"], 2),
        ("Bea Tester", "Human", ["family_hours"], offers[1].capacity),
        ("Eve Tester", "Human", [], offers[2].capacity),
    ]


async def test_an_order_runs_a_day_and_blocks_the_next_one(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    state = await orders.issue(async_session, vault.id, "rest_day", ada.id)
    assert state.active_key == "rest_day"
    assert state.next_order_at is not None

    with pytest.raises(ResourceConflictException):
        await orders.issue(async_session, vault.id, "double_shifts", ada.id)

    await _age(async_session, vault, 25)
    assert await orders.current_order(async_session, vault) is None
    assert (await orders.issue(async_session, vault.id, "double_shifts", ada.id)).active_key == "double_shifts"


async def test_reseating_the_issuer_does_not_revive_the_order_or_skip_the_wait(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)

    await recall(async_session, vault)
    await appoint(async_session, vault, ada.id)

    assert await orders.current_order(async_session, vault) is None
    with pytest.raises(ResourceConflictException):
        await orders.issue(async_session, vault.id, "rest_day", ada.id)


async def test_the_order_stops_when_its_issuer_dies_or_the_office_is_gone(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    ada.is_dead = True
    async_session.add(ada)
    await async_session.commit()
    assert await orders.current_order(async_session, vault) is None

    ada.is_dead = False
    async_session.add(ada)
    for room in await crud.room.get_all_by_vault(async_session, vault.id):
        await async_session.delete(room)
    await async_session.commit()
    assert await orders.current_order(async_session, vault) is None


async def test_refusals_leave_no_order_behind(async_session, vault) -> None:
    ada = await _dweller(async_session, vault, "Ada")
    bea = await _dweller(async_session, vault, "Bea")
    await appoint(async_session, vault, ada.id)
    with pytest.raises(ResourceConflictException, match="Office"):
        await orders.issue(async_session, vault.id, "rest_day", ada.id)

    await _office(async_session, vault)
    with pytest.raises(ResourceConflictException, match="changed"):
        await orders.issue(async_session, vault.id, "rest_day", bea.id)
    with pytest.raises(ValidationException, match="synth"):
        await orders.issue(async_session, vault.id, "optimised_rota", ada.id)
    with pytest.raises(ValidationException, match="Unknown"):
        await orders.issue(async_session, vault.id, "nonsense", ada.id)

    await async_session.refresh(vault)
    assert vault.overseer_order is None


async def test_a_pause_freezes_the_order_and_refuses_a_new_one(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    await _age(async_session, vault, 30)
    state = await game_state_crud.get_or_create(async_session, vault.id)
    state.is_paused = True
    state.paused_at = utcnow() - timedelta(hours=10)
    async_session.add(state)
    await async_session.commit()

    # Thirty hours by the wall clock, twenty by the vault's.
    desk = await orders.orders_state(async_session, vault)
    assert desk
    assert desk.active_key == "rest_day"
    with pytest.raises(ResourceConflictException, match="Resume"):
        await orders.issue(async_session, vault.id, "rest_day", ada.id)

    await game_loop_service.resume_vault(async_session, vault.id)
    await async_session.refresh(vault)
    active = await orders.current_order(async_session, vault)
    assert active
    assert active.key == "rest_day"


async def test_the_order_moves_the_happiness_target_and_names_itself(async_session, vault) -> None:
    for resource in ("power", "food", "water"):  # an empty vault already sits on the happiness floor
        setattr(vault, resource, 900)
        setattr(vault, f"{resource}_max", 1_000)
    async_session.add(vault)
    await async_session.commit()
    ada = await _seated(async_session, vault)
    before = await HappinessService.get_happiness_modifiers(async_session, ada.id)

    await orders.issue(async_session, vault.id, "rest_day", ada.id)

    after = await HappinessService.get_happiness_modifiers(async_session, ada.id)
    assert after["target"] - before["target"] == OVERSEER_ORDERS["rest_day"].contentment
    assert "Overseer's order" in {part["name"] for part in after["positive"]}


@pytest.mark.parametrize(("covered_from", "covered_minutes"), [(0, 60), (30, 30), (-1410, 30), (60, 0)])
def test_a_catch_up_prices_only_the_minutes_the_order_covered(covered_from, covered_minutes) -> None:
    start = utcnow() - timedelta(hours=1)
    order = OVERSEER_ORDERS["heavy_labour"]
    issued_at = start + timedelta(minutes=covered_from)
    room = Room(
        name="Diner",
        category=RoomTypeEnum.PRODUCTION,
        ability=SPECIALEnum.AGILITY,
        output=1,
        size=3,
        tier=1,
        base_cost=100,
        size_min=1,
        size_max=3,
    )
    crew = [(room, [Dweller(first_name="Ada", agility=5, happiness=50)])]

    def run(standing):
        vault = Vault(number=1, power=5000, food=5000, water=5000, power_max=10000, food_max=10000, water_max=10000)
        state = GameState(last_tick_time=start, last_activity_time=utcnow())
        _update, events = ResourceManager().calculate_resource_window(
            vault, [room], 10, crew, 3600, state=state, standing=standing
        )
        return events

    plain = run(None)
    ordered = run(orders.StandingOrder(order=order, issued_at=issued_at, ends_at=issued_at + orders.TERM))
    share = covered_minutes / 60

    assert plain.production.food > 0
    assert ordered.production.food == pytest.approx(plain.production.food * (1 + 0.15 * share), rel=1e-6)
    assert ordered.consumption.food == pytest.approx(plain.consumption.food * (1 + 0.15 * share), rel=1e-6)
    assert ordered.consumption.power == plain.consumption.power


async def test_a_seat_change_keeps_an_order_given_since_the_vault_was_read(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    bea = await _dweller(async_session, vault, "Bea")
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    stale = Vault(**vault.model_dump(exclude={"overseer_order"}), overseer_order=None)

    await appoint(async_session, stale, bea.id)

    # The wait survives, so the new Overseer cannot give a second order today.
    with pytest.raises(ResourceConflictException, match="one order"):
        await orders.issue(async_session, vault.id, "rest_day", bea.id)


async def test_recall_ends_the_window_at_the_recall(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    await _age(async_session, vault, 2)
    await recall(async_session, vault)

    standing = await orders.standing_order(async_session, vault)

    assert standing
    # The two hours before the recall still count for a catch-up; nothing after it does.
    assert standing.share(utcnow() - timedelta(hours=1), 1800) == 1.0
    assert not standing.covers(utcnow())


async def test_a_catch_up_never_backdates_happiness(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    before = (await HappinessService.load_contentment_context(async_session, vault.id)).situations[ada.id]
    assert before.order_contentment == 0
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    await async_session.refresh(vault)

    async def lift(start, seconds):
        context = await HappinessService.load_contentment_context(async_session, vault.id, window=(start, seconds))
        return context.situations[ada.id].order_contentment

    standing = await orders.standing_order(async_session, vault)
    assert standing
    issued_at = standing.issued_at
    assert await lift(issued_at - timedelta(hours=1), 3600) == 0
    assert await lift(issued_at - timedelta(minutes=30), 3600) == pytest.approx(4)
    assert await lift(issued_at, 3600) == 8


async def test_a_recall_during_a_pause_ends_the_order_at_the_pause(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    await _age(async_session, vault, 2)
    state = await game_state_crud.get_or_create(async_session, vault.id)
    state.is_paused = True
    state.paused_at = utcnow() - timedelta(hours=1)
    async_session.add(state)
    await async_session.commit()

    await recall(async_session, vault)
    await game_loop_service.resume_vault(async_session, vault.id)
    await async_session.refresh(vault)

    standing = await orders.standing_order(async_session, vault)
    assert standing
    assert not standing.covers(utcnow())


async def test_a_repeated_appointment_keeps_the_new_overseers_order(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    stale = Vault(**vault.model_dump(exclude={"overseer_id"}), overseer_id=None)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)

    await appoint(async_session, stale, ada.id)

    await async_session.refresh(vault)
    active = await orders.current_order(async_session, vault)
    assert active
    assert active.key == "rest_day"


async def test_only_fighters_at_home_get_order_contentment(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    home = await _dweller(async_session, vault, "Arena", status=DwellerStatusEnum.FIGHTING)
    away = await _dweller(async_session, vault, "Away", status=DwellerStatusEnum.FIGHTING)
    async_session.add(CombatZoneParty(vault_id=vault.id, dweller_id=away.id, status=CombatZonePartyStatus.TRAVELING))
    await async_session.commit()
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    context = await HappinessService.load_contentment_context(async_session, vault.id)
    assert context.situations[home.id].order_contentment == 8
    assert context.situations[away.id].order_contentment == 0


async def test_demolition_keeps_pre_destruction_hours_through_recall(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "double_shifts", ada.id)
    await _age(async_session, vault, 3)
    (office,) = await crud.room.get_all_by_vault(async_session, vault.id)
    await room_service.destroy_room(async_session, office.id)
    await async_session.refresh(vault)
    standing = await orders.standing_order(async_session, vault)
    assert standing
    assert standing.covers(utcnow() - timedelta(hours=1))
    assert await orders.current_order(async_session, vault) is None
    await recall(async_session, vault)
    ended = await orders.standing_order(async_session, vault)
    assert ended
    assert ended.ends_at == standing.ends_at


@pytest.mark.parametrize("elected", [False, True])
async def test_death_then_seat_change_only_prices_the_living_interval(async_session, vault, elected) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    await _age(async_session, vault, 3)
    start = utcnow() - timedelta(hours=2)
    ada.is_dead = True
    ada.death_timestamp = start + timedelta(hours=1)
    await async_session.commit()
    await recall(async_session, vault)
    await async_session.refresh(vault)
    standing = await orders.standing_order(async_session, vault)
    assert standing
    assert standing.share(start, 7200) == pytest.approx(0.5)


async def test_due_election_waits_while_paused(async_session, vault) -> None:
    vault.scenario_key = "vault_99_elected_overseer"
    await _office(async_session, vault)
    await _dweller(async_session, vault, "Ada")
    state = await game_state_crud.get_or_create(async_session, vault.id)
    state.is_paused = True
    state.paused_at = utcnow()
    await async_session.commit()
    assert not await election_service.hold_due_vote(async_session, vault.id)
    await async_session.refresh(vault)
    assert vault.overseer_id is None


@pytest.mark.parametrize("failure", [None, "insufficient caps", "late write"])
async def test_revival_restores_the_order_without_backdating_it(async_session, db_connection, vault, failure) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    await _age(async_session, vault, 3)
    caps = 0 if failure == "insufficient caps" else 10000
    vault.bottle_caps = caps
    ada.is_dead = True
    ada.status = DwellerStatusEnum.DEAD
    ada.death_timestamp = utcnow() - timedelta(hours=1)
    await async_session.commit()
    owner = await crud.user.get(async_session, vault.user_id)
    if failure:

        def fail_revival(_connection, _cursor, statement, _parameters, _context, _executemany):
            if statement.startswith("UPDATE dweller "):
                raise RuntimeError("late write")

        event.listen(db_connection.sync_connection, "before_cursor_execute", fail_revival)
        try:
            with pytest.raises(RuntimeError if caps else InsufficientResourcesException):
                await death_service.revive_dweller(async_session, ada.id, owner)
        finally:
            event.remove(db_connection.sync_connection, "before_cursor_execute", fail_revival)
            await async_session.rollback()
        await async_session.refresh(vault)
        await async_session.refresh(ada)
        assert ada.is_dead
        assert vault.bottle_caps == caps
        assert vault.overseer_order
        assert "gaps" not in vault.overseer_order
        assert not async_session.info.get("deferred_notification_deliveries")
        return

    await death_service.revive_dweller(async_session, ada.id, owner)
    await async_session.refresh(vault)
    order = await orders.standing_order(async_session, vault)
    assert order
    assert order.covers(utcnow())
    assert not order.covers(utcnow() - timedelta(minutes=30))
    assert order.share(utcnow() - timedelta(hours=2), 7200) == pytest.approx(0.5, abs=0.001)


async def test_failed_demolition_keeps_order_office_and_balance(async_session, vault) -> None:
    ada = await _seated(async_session, vault)
    await orders.issue(async_session, vault.id, "rest_day", ada.id)
    (office,) = await crud.room.get_all_by_vault(async_session, vault.id)
    room_id, caps = office.id, vault.bottle_caps

    def fail_commit(_session):
        raise RuntimeError("late demolition failure")

    event.listen(async_session.sync_session, "before_commit", fail_commit)
    try:
        with pytest.raises(RuntimeError, match="late demolition failure"):
            await room_service.destroy_room(async_session, room_id)
    finally:
        event.remove(async_session.sync_session, "before_commit", fail_commit)
        await async_session.rollback()

    await async_session.refresh(vault)
    assert vault.bottle_caps == caps
    assert await crud.room.get_or_none(async_session, room_id)
    assert await orders.current_order(async_session, vault)
    assert not async_session.info.get("deferred_notification_deliveries")
