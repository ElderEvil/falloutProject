"""Vaults 99 and 66: the deterministic votes, the tick step that holds them, and the seat they lock."""

from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app import crud
from app.core.enums import AgeGroupEnum, CombatZonePartyStatus, DwellerStatusEnum, NotificationType
from app.crud.game_state import game_state_crud
from app.crud.relationship import relationship_crud
from app.models.combat_zone import CombatZoneParty
from app.models.notification import Notification
from app.models.room import Room
from app.models.vault import Vault
from app.options.petitions import CASE_CAPACITY_WITH_OVERSEER
from app.schemas.dweller import DwellerCreate
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services import election_service
from app.services.election_service import assembly_tally, tally
from app.services.game_loop_service import game_loop_service
from app.services.notification_service import NotificationService
from app.services.overseer_service import appoint, recall, seat
from app.services.petition_service import PetitionCase, petition_service
from app.tests.factory.dwellers import create_fake_adult_dweller
from app.tests.factory.rooms import create_overseers_office
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.utils.exceptions import ValidationException
from app.utils.time import utcnow

VAULT_99 = "vault_99_elected_overseer"
VAULT_66 = "vault_66_assembly"


def _voters(*charisma: int) -> list[SimpleNamespace]:
    """Stand-ins with what the pure tallies read; index order is id order."""
    return [
        SimpleNamespace(id=UUID(int=i + 1), charisma=c, outfit=None, pet=None, race=None)
        for i, c in enumerate(charisma)
    ]


def _affinity(people: list[SimpleNamespace], pairs: dict[tuple[int, int], int]) -> dict[frozenset[UUID], int]:
    return {frozenset((people[a].id, people[b].id)): value for (a, b), value in pairs.items()}


async def _vault(session: AsyncSession, scenario: str | None = VAULT_99, *, office: bool = True) -> Vault:
    user = await crud.user.create(session, obj_in=UserCreate(**create_fake_user()))
    vault = await crud.vault.create(session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))
    vault.scenario_key = scenario
    session.add(vault)
    await session.commit()
    if office:
        session.add(Room(**create_overseers_office(), vault_id=vault.id))
        await session.commit()
    return vault


async def _dweller(session: AsyncSession, vault: Vault, name: str, charisma: int = 5, **attrs):
    """An adult (or ``age_group``) of this vault; other ``attrs`` such as status and room are set after create."""
    age = {"age_group": attrs.pop("age_group")} if "age_group" in attrs else {}
    payload = create_fake_adult_dweller() | {"first_name": name, "vault_id": vault.id} | age
    dweller = await crud.dweller.create(session, DwellerCreate(**payload))
    for field, value in {"charisma": charisma, **attrs}.items():
        setattr(dweller, field, value)
    session.add(dweller)
    await session.commit()
    return dweller


async def _results(session: AsyncSession, vault: Vault, kind=NotificationType.OVERSEER_ELECTED) -> list[Notification]:
    query = select(Notification).where(Notification.vault_id == vault.id, Notification.notification_type == kind)
    return list((await session.execute(query)).scalars().all())


@asynccontextmanager
async def _bell_down(session: AsyncSession, monkeypatch: pytest.MonkeyPatch):
    """Fail the real notification INSERT, after the vote's other writes; yields (deliveries, statements)."""
    delivered: list[dict] = []
    statements: list[str] = []
    monkeypatch.setattr(
        NotificationService, "_deliver", staticmethod(lambda _user, payload: _append(delivered, payload))
    )
    connection = (await session.connection()).sync_connection

    def fail_notification_insert(_conn, _cursor, statement, *_args):
        statements.append(statement.lstrip().lower())
        if statements[-1].startswith("insert into notification"):
            raise RuntimeError("bell down")

    event.listen(connection, "before_cursor_execute", fail_notification_insert)
    try:
        yield delivered, statements
    finally:
        event.remove(connection, "before_cursor_execute", fail_notification_insert)


# --- Vault 99: the ballot -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("charisma", "pairs", "incumbent", "winner"),
    [
        pytest.param((3, 5, 9), {}, None, 2, id="charisma decides among strangers"),
        pytest.param((7, 5, 4, 4), {(2, 1): 40, (3, 1): 40}, None, 1, id="friendship outweighs a little charisma"),
        pytest.param((8, 6, 4), {(2, 0): -50}, None, 1, id="a feud costs votes"),
        pytest.param((6, 6, 3), {}, 1, 1, id="the incumbent wins a close race"),
        pytest.param((5, 5), {}, None, 0, id="a full tie goes to the lower id"),
        pytest.param((2,), {}, None, 0, id="a lone adult wins unopposed"),
    ],
)
def test_tally(charisma, pairs, incumbent, winner) -> None:
    people = _voters(*charisma)
    incumbent_id = None if incumbent is None else people[incumbent].id
    for order in (people, people[::-1]):  # the result never depends on roster order
        assert tally(order, _affinity(people, pairs), incumbent_id)[0] is people[winner]
    assert tally([], {}, None)[0] is None


# --- Vault 99: the tick step --------------------------------------------------------------


@pytest.mark.parametrize(("scenario", "office"), [(None, True), (VAULT_99, False)])
async def test_no_vote_without_the_scenario_or_the_office(async_session: AsyncSession, scenario, office) -> None:
    vault = await _vault(async_session, scenario, office=office)
    await _dweller(async_session, vault, "Ada")

    assert await election_service.hold_due_vote(async_session, vault.id) is False
    await async_session.refresh(vault)
    assert vault.overseer_ballot is None


async def test_an_election_seats_the_winner_records_the_tally_and_announces_it(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    delivered: list[dict] = []
    monkeypatch.setattr(
        NotificationService, "_deliver", staticmethod(lambda _user, payload: _append(delivered, payload))
    )
    vault = await _vault(async_session)
    # An in-vault arena fighter still stands; away, deployed and under-age dwellers neither vote nor stand.
    star = await _dweller(async_session, vault, "Star", 9, status=DwellerStatusEnum.FIGHTING)
    await _dweller(async_session, vault, "Ada", 4)
    await _dweller(async_session, vault, "Bea", 3)
    await _dweller(async_session, vault, "Scout", 10, status=DwellerStatusEnum.EXPLORING)
    await _dweller(async_session, vault, "Kid", 10, age_group=AgeGroupEnum.CHILD)
    champion = await _dweller(async_session, vault, "Champion", 10, status=DwellerStatusEnum.FIGHTING)
    async_session.add(
        CombatZoneParty(vault_id=vault.id, dweller_id=champion.id, status=CombatZonePartyStatus.TRAVELING)
    )
    await async_session.commit()

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    assert vault.overseer_id == star.id
    state = election_service.election_state(vault)
    assert state is not None
    assert (state.voters, state.tally[0].name, state.tally[0].votes) == (3, star.display_name, 2)
    assert state.held_at is not None
    assert state.next_election_at == state.held_at + timedelta(hours=24)
    [result] = await _results(async_session, vault)
    assert result.from_dweller_id == star.id
    assert f"{star.display_name} is elected Overseer with 2 of 3 votes" in result.message
    # Delivered once, after the commit.
    assert [payload["notification"]["notification_type"] for payload in delivered] == [
        NotificationType.OVERSEER_ELECTED
    ]
    assert "deferred_notification_deliveries" not in async_session.info


async def _append(sink: list, item) -> None:
    sink.append(item)


async def test_a_retried_tick_does_not_vote_twice_until_the_term_ends(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    await _dweller(async_session, vault, "Ada", 6)
    await _dweller(async_session, vault, "Bea", 4)
    assert await election_service.hold_due_vote(async_session, vault.id) is True
    assert await election_service.hold_due_vote(async_session, vault.id) is False

    await async_session.refresh(vault)
    assert vault.overseer_ballot is not None
    held = datetime.fromisoformat(vault.overseer_ballot["held_at"])
    vault.overseer_ballot = {**vault.overseer_ballot, "held_at": (held - timedelta(hours=25)).isoformat()}
    async_session.add(vault)
    await async_session.commit()

    assert await election_service.hold_due_vote(async_session, vault.id) is True
    assert any("re-elected" in row.message for row in await _results(async_session, vault))


async def test_a_late_write_failure_rolls_back_the_seat_the_ballot_and_the_announcement(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault = await _vault(async_session)
    vault_id = vault.id
    await _dweller(async_session, vault, "Ada", 6)
    await _dweller(async_session, vault, "Bea", 4)

    async with _bell_down(async_session, monkeypatch) as (delivered, _statements):
        with pytest.raises(RuntimeError):
            await election_service.hold_due_vote(async_session, vault_id)
    await async_session.rollback()

    await async_session.refresh(vault)  # the rollback expired it, id included
    assert (vault.overseer_id, vault.overseer_ballot) == (None, None)
    assert await _results(async_session, vault) == []
    assert delivered == []


async def test_resume_moves_the_election_clock_past_the_pause(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    await _dweller(async_session, vault, "Ada", 6)
    await _dweller(async_session, vault, "Bea", 4)
    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    assert vault.overseer_ballot is not None
    paused_at = utcnow() - timedelta(hours=4)
    vault.overseer_ballot = {**vault.overseer_ballot, "held_at": paused_at.isoformat()}
    state = await game_state_crud.get_or_create(async_session, vault.id)
    state.is_paused, state.paused_at, state.last_tick_time = True, paused_at, paused_at
    async_session.add_all([vault, state])
    await async_session.commit()

    await game_loop_service.resume_vault(async_session, vault.id)

    await async_session.refresh(vault)
    following = election_service.next_election_at(vault)
    assert following is not None
    assert timedelta(hours=23, minutes=59) < following - utcnow() <= timedelta(hours=24)
    assert await election_service.hold_due_vote(async_session, vault.id) is False


@pytest.mark.parametrize(("scenario", "refusal"), [(VAULT_99, "elect"), (VAULT_66, "collectively")])
async def test_the_player_cannot_appoint_or_recall_and_two_cases_open(
    async_session: AsyncSession, scenario, refusal
) -> None:
    vault = await _vault(async_session, scenario)
    holder = await _dweller(async_session, vault, "Ada", 2)  # far below the charisma gate
    await _dweller(async_session, vault, "Bea", 1)
    await election_service.hold_due_vote(async_session, vault.id)
    await async_session.refresh(vault)

    with pytest.raises(ValidationException, match=refusal):
        await appoint(async_session, vault, holder.id)
    with pytest.raises(ValidationException, match=refusal):
        await recall(async_session, vault)
    overseer, capacity = await seat(async_session, vault)
    assert capacity == CASE_CAPACITY_WITH_OVERSEER
    assert (overseer and overseer.id) == (holder.id if scenario == VAULT_99 else None)


# --- Vault 66: the assembly ---------------------------------------------------------------


def test_assembly_tally_needs_goodwill_toward_both_parties() -> None:
    req, sub, friend, stranger, grudge = people = _voters(5, 5, 5, 5, 5)
    case = PetitionCase(UUID(int=99), req.id, sub.id, "rivalry", "", (), 0)
    affinity = _affinity(people, {(0, 1): -40, (2, 0): 30, (2, 1): 10, (4, 0): 20, (4, 1): -20})

    # The parties count their own feud, the stranger has no goodwill, the grudge cancels out.
    assert assembly_tally([req, sub, friend, stranger, grudge], affinity, case) == (4, 1)


async def _assembly(session: AsyncSession, *, friends: int, caps: int = 1_000):
    """Vault 66 with one rivalry in a shared room and ``friends`` residents who like both parties."""
    vault = await _vault(session, VAULT_66)
    vault.bottle_caps = caps
    session.add(vault)
    room = Room(**create_overseers_office() | {"name": "Diner"}, vault_id=vault.id)
    session.add(room)
    await session.commit()
    ada = await _dweller(session, vault, "Ada", room_id=room.id)
    bea = await _dweller(session, vault, "Bea", room_id=room.id)
    pair = await relationship_crud.create_with_defaults(session, ada.id, bea.id, affinity=-40)
    for index in range(friends):
        friend = await _dweller(session, vault, f"Friend{index}")
        for party in (ada, bea):
            await relationship_crud.create_with_defaults(session, friend.id, party.id, affinity=30)
    return vault, pair


@pytest.mark.parametrize(
    ("friends", "caps", "ruling", "spent", "message"),
    [
        pytest.param(3, 1_000, "reconcile", 50, "voted 3-2 to reconcile", id="reconciles when liked"),
        pytest.param(1, 1_000, "separate", 0, "voted 2-1 to separate", id="separates by default"),
        pytest.param(3, 10, "separate", 0, "could not pay", id="separates when it cannot pay"),
    ],
)
async def test_the_assembly_rules_the_worst_case(
    async_session: AsyncSession, friends, caps, ruling, spent, message
) -> None:
    vault, pair = await _assembly(async_session, friends=friends, caps=caps)

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    await async_session.refresh(pair)
    assert pair.last_ruling == ruling
    assert vault.bottle_caps == caps - spent
    assert vault.overseer_id is None
    state = election_service.assembly_state(vault)
    assert state is not None
    assert (state.ruling, state.voters, state.unaffordable) == (ruling, friends + 2, caps < 50)
    [result] = await _results(async_session, vault, NotificationType.ASSEMBLY_RULED)
    assert message in result.message
    assert await election_service.hold_due_vote(async_session, vault.id) is False  # the session is spent


async def test_the_assembly_waits_for_a_petition(async_session: AsyncSession) -> None:
    vault = await _vault(async_session, VAULT_66)
    await _dweller(async_session, vault, "Ada")

    assert await election_service.hold_due_vote(async_session, vault.id) is False
    await async_session.refresh(vault)
    assert vault.overseer_ballot is None


async def test_a_failed_announcement_rolls_back_the_assembly_ruling(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault, pair = await _assembly(async_session, friends=3)
    vault_id = vault.id

    async with _bell_down(async_session, monkeypatch) as (delivered, statements):
        with pytest.raises(RuntimeError):
            await election_service.hold_due_vote(async_session, vault_id)
    assert any(statement.startswith("update relationship") for statement in statements)  # the ruling ran
    await async_session.rollback()

    await async_session.refresh(vault)
    await async_session.refresh(pair)
    assert (vault.bottle_caps, vault.overseer_ballot, pair.last_ruling) == (1_000, None, None)
    assert await _results(async_session, vault, NotificationType.ASSEMBLY_RULED) == []
    assert delivered == []


async def test_the_assembly_skips_a_case_whose_party_died_mid_session(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault, pair = await _assembly(async_session, friends=3)
    read_cases = petition_service.get_open_cases

    async def read_then_die(session, vault_id, **kwargs):
        cases = await read_cases(session, vault_id, **kwargs)
        requester = await crud.dweller.get(session, cases[0].requester_id)
        requester.is_dead = True  # a death commits between reading the case and loading voters
        session.add(requester)
        await session.flush()
        return cases

    monkeypatch.setattr(petition_service, "get_open_cases", read_then_die)

    assert await election_service.hold_due_vote(async_session, vault.id) is False
    await async_session.refresh(pair)
    assert pair.last_ruling is None
    assert await _results(async_session, vault, NotificationType.ASSEMBLY_RULED) == []
