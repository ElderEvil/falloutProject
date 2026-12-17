"""Vault 99: the deterministic ballot, the tick step that holds it, and the seat it locks."""

from datetime import datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app import crud
from app.core.enums import (
    AgeGroupEnum,
    CombatZonePartyStatus,
    DwellerStatusEnum,
    GenderEnum,
    NotificationType,
    RarityEnum,
    RoomTypeEnum,
)
from app.crud.game_state import game_state_crud
from app.crud.relationship import relationship_crud
from app.models.combat_zone import CombatZoneParty
from app.models.notification import Notification
from app.models.vault import Vault
from app.options.petitions import CASE_CAPACITY_WITH_OVERSEER, OVERSEER_AUTHORITY_THRESHOLD
from app.schemas.dweller import DwellerCreate
from app.schemas.room import RoomCreate
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services import election_service
from app.services.election_service import assembly_tally, tally
from app.services.game_loop_service import game_loop_service
from app.services.notification_service import NotificationService
from app.services.overseer_service import appoint, recall, seat
from app.services.petition_service import PetitionCase
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.utils.exceptions import ValidationException
from app.utils.time import utcnow

VAULT_99 = "vault_99_elected_overseer"
VAULT_66 = "vault_66_assembly"


def _voter(charisma: int, uid: int) -> SimpleNamespace:
    """A stand-in with what the pure tally reads: an id and charisma through effective_stat."""
    return SimpleNamespace(id=UUID(int=uid), charisma=charisma, outfit=None, pet=None, race=None)


def _pair(a: SimpleNamespace, b: SimpleNamespace) -> frozenset[UUID]:
    return frozenset((a.id, b.id))


async def _room(session: AsyncSession, vault: Vault, name: str = "Overseer's Office"):
    return await crud.room.create(
        session,
        RoomCreate(
            name=name,
            category=RoomTypeEnum.MISC,
            ability=None,
            base_cost=100,
            incremental_cost=50,
            t2_upgrade_cost=500,
            t3_upgrade_cost=1500,
            capacity=4,
            output=1,
            size_min=1,
            size_max=3,
            size=3,
            vault_id=vault.id,
        ),
    )


async def _vault(
    session: AsyncSession, *, elected: bool = True, office: bool = True, scenario: str = VAULT_99
) -> Vault:
    user = await crud.user.create(session, obj_in=UserCreate(**create_fake_user()))
    vault = await crud.vault.create(session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))
    vault.scenario_key = scenario if elected else None
    session.add(vault)
    await session.commit()
    if office:
        await _room(session, vault)
    return vault


async def _dweller(
    session: AsyncSession,
    vault: Vault,
    name: str,
    *,
    charisma: int = 5,
    age_group: AgeGroupEnum = AgeGroupEnum.ADULT,
    status: DwellerStatusEnum = DwellerStatusEnum.IDLE,
):
    dweller = await crud.dweller.create(
        session,
        DwellerCreate(
            first_name=name,
            last_name="Seventy",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            age_group=age_group,
            birth_date=utcnow(),
            vault_id=vault.id,
        ),
    )
    dweller.charisma = charisma
    dweller.status = status
    session.add(dweller)
    await session.commit()
    return dweller


async def _results(
    session: AsyncSession, vault: Vault, kind: NotificationType = NotificationType.OVERSEER_ELECTED
) -> list[Notification]:
    rows = await session.execute(
        select(Notification).where(Notification.vault_id == vault.id, Notification.notification_type == kind)
    )
    return list(rows.scalars().all())


# --- the ballot ---------------------------------------------------------------------------


def test_charisma_decides_a_vault_of_strangers() -> None:
    low, mid, high = _voter(3, 1), _voter(5, 2), _voter(9, 3)

    ballot = tally([low, mid, high], {}, None)

    assert ballot.winner is high
    # High votes for the best of the others; everyone else votes for High.
    assert ballot.votes[high.id] == 2
    assert ballot.votes[mid.id] == 1
    assert ballot.voters == 3


def test_friendship_outweighs_a_little_charisma() -> None:
    charmer, friend, a, b = _voter(7, 1), _voter(5, 2), _voter(4, 3), _voter(4, 4)
    # 20 charisma points against 30+ affinity: both swing voters back their friend.
    affinity = {_pair(a, friend): 40, _pair(b, friend): 40}

    ballot = tally([charmer, friend, a, b], affinity, None)

    assert ballot.winner is friend
    assert ballot.votes[friend.id] == 3


def test_a_feud_costs_votes() -> None:
    charmer, rival, a = _voter(8, 1), _voter(6, 2), _voter(4, 3)

    ballot = tally([charmer, rival, a], {_pair(a, charmer): -50}, None)

    assert ballot.votes[rival.id] == 2
    assert ballot.winner is rival


def test_the_incumbent_wins_a_close_race_and_a_tied_count() -> None:
    challenger, incumbent, voter = _voter(6, 1), _voter(6, 2), _voter(3, 3)

    ballot = tally([challenger, incumbent, voter], {}, incumbent.id)

    # Equal charisma: the bonus swings the third vote, and the 1-1 head-to-head stays a tie.
    assert ballot.votes[incumbent.id] == 2
    assert ballot.winner is incumbent


def test_a_full_tie_goes_to_the_lower_id_whatever_the_order() -> None:
    a, b = _voter(5, 2), _voter(5, 1)

    assert tally([a, b], {}, None).winner is b
    assert tally([b, a], {}, None).winner is b


def test_a_lone_adult_wins_unopposed_and_nobody_means_no_winner() -> None:
    only = _voter(2, 1)

    lone = tally([only], {}, None)
    assert lone.winner is only
    assert lone.votes[only.id] == 0

    assert tally([], {}, None).winner is None


# --- the tick step ------------------------------------------------------------------------


async def test_a_standard_vault_never_votes(async_session: AsyncSession) -> None:
    vault = await _vault(async_session, elected=False)
    await _dweller(async_session, vault, "Ada")

    assert await election_service.hold_due_vote(async_session, vault.id) is False
    await async_session.refresh(vault)
    assert vault.overseer_ballot is None
    assert election_service.election_state(vault) is None


async def test_the_first_vote_waits_for_the_office(async_session: AsyncSession) -> None:
    vault = await _vault(async_session, office=False)
    await _dweller(async_session, vault, "Ada")

    assert await election_service.hold_due_vote(async_session, vault.id) is False
    await async_session.refresh(vault)
    assert vault.overseer_ballot is None
    state = election_service.election_state(vault)
    assert state is not None
    assert state.next_election_at is None


async def test_an_election_seats_the_winner_records_the_tally_and_announces_it(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    star = await _dweller(async_session, vault, "Star", charisma=9)
    await _dweller(async_session, vault, "Ada", charisma=4)
    await _dweller(async_session, vault, "Bea", charisma=3)
    # Away, under age: neither votes nor stands, whatever their charisma.
    await _dweller(async_session, vault, "Scout", charisma=10, status=DwellerStatusEnum.EXPLORING)
    await _dweller(async_session, vault, "Kid", charisma=10, age_group=AgeGroupEnum.CHILD)

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    assert vault.overseer_id == star.id
    ballot = vault.overseer_ballot
    assert ballot is not None
    assert ballot["voters"] == 3
    assert ballot["tally"][0] == {"dweller_id": str(star.id), "name": star.display_name, "votes": 2}
    state = election_service.election_state(vault)
    assert state is not None
    assert state.held_at is not None
    assert state.next_election_at == state.held_at + timedelta(hours=24)

    [result] = await _results(async_session, vault)
    assert result.from_dweller_id == star.id
    assert "Star" in result.message
    assert "2 of 3 votes" in result.message


async def test_a_retried_tick_does_not_vote_twice_until_the_term_ends(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    await _dweller(async_session, vault, "Ada", charisma=6)
    await _dweller(async_session, vault, "Bea", charisma=4)
    assert await election_service.hold_due_vote(async_session, vault.id) is True

    assert await election_service.hold_due_vote(async_session, vault.id) is False
    assert len(await _results(async_session, vault)) == 1

    await async_session.refresh(vault)
    assert vault.overseer_ballot is not None
    held = datetime.fromisoformat(vault.overseer_ballot["held_at"])
    vault.overseer_ballot = {**vault.overseer_ballot, "held_at": (held - timedelta(hours=25)).isoformat()}
    async_session.add(vault)
    await async_session.commit()

    assert await election_service.hold_due_vote(async_session, vault.id) is True
    results = await _results(async_session, vault)
    assert len(results) == 2
    assert any("re-elected" in row.message for row in results)


async def test_a_late_write_failure_rolls_back_the_seat_the_ballot_and_the_announcement(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault = await _vault(async_session)
    vault_id = vault.id
    await _dweller(async_session, vault, "Ada", charisma=6)
    await _dweller(async_session, vault, "Bea", charisma=4)
    delivered: list[dict] = []

    async def capture(_user_id, payload):
        delivered.append(payload)

    monkeypatch.setattr(NotificationService, "_deliver", staticmethod(capture))

    # The real notification service runs its INSERT after the seat and ballot are staged; failing
    # at the database write is the boundary this test needs, not a stubbed-out announcement.
    connection = (await async_session.connection()).sync_connection

    def fail_notification_insert(_conn, _cursor, statement, _parameters, _context, _many):
        if statement.lstrip().lower().startswith("insert into notification"):
            raise RuntimeError("bell down")

    event.listen(connection, "before_cursor_execute", fail_notification_insert)
    try:
        with pytest.raises(RuntimeError):
            await election_service.hold_due_vote(async_session, vault_id)
    finally:
        event.remove(connection, "before_cursor_execute", fail_notification_insert)
    await async_session.rollback()

    # The rollback expired the instance: refresh it before reading even its id.
    await async_session.refresh(vault)
    assert vault.overseer_id is None
    assert vault.overseer_ballot is None
    assert await _results(async_session, vault) == []
    assert delivered == []


async def test_the_election_toast_is_delivered_after_the_commit(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault = await _vault(async_session)
    await _dweller(async_session, vault, "Ada", charisma=6)
    await _dweller(async_session, vault, "Bea", charisma=4)
    delivered: list[dict] = []

    async def capture(_user_id, payload):
        delivered.append(payload)

    monkeypatch.setattr(NotificationService, "_deliver", staticmethod(capture))

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    assert [payload["notification"]["notification_type"] for payload in delivered] == [
        NotificationType.OVERSEER_ELECTED
    ]
    assert "deferred_notification_deliveries" not in async_session.info
    await async_session.refresh(vault)
    assert len(await _results(async_session, vault)) == 1


async def test_a_deployed_combat_zone_party_is_not_in_the_electorate(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    ada = await _dweller(async_session, vault, "Ada", charisma=4)
    await _dweller(async_session, vault, "Bea", charisma=3)
    champion = await _dweller(async_session, vault, "Champion", charisma=10, status=DwellerStatusEnum.FIGHTING)
    async_session.add(
        CombatZoneParty(vault_id=vault.id, dweller_id=champion.id, status=CombatZonePartyStatus.TRAVELING)
    )
    await async_session.commit()

    assert await election_service.hold_due_vote(async_session, vault.id) is True
    await async_session.refresh(vault)
    assert vault.overseer_id == ada.id
    assert vault.overseer_ballot is not None
    assert vault.overseer_ballot["voters"] == 2


async def test_an_in_vault_fighting_dweller_still_votes(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    await _dweller(async_session, vault, "Ada", charisma=4)
    champion = await _dweller(async_session, vault, "Champion", charisma=10, status=DwellerStatusEnum.FIGHTING)

    assert await election_service.hold_due_vote(async_session, vault.id) is True
    await async_session.refresh(vault)
    assert vault.overseer_id == champion.id
    assert vault.overseer_ballot is not None
    assert vault.overseer_ballot["voters"] == 2


async def test_resume_moves_the_election_clock_past_the_pause(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    await _dweller(async_session, vault, "Ada", charisma=6)
    await _dweller(async_session, vault, "Bea", charisma=4)
    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    assert vault.overseer_ballot is not None
    paused_at = utcnow() - timedelta(hours=4)
    vault.overseer_ballot = {**vault.overseer_ballot, "held_at": paused_at.isoformat()}
    state = await game_state_crud.get_or_create(async_session, vault.id)
    state.is_paused = True
    state.paused_at = paused_at
    state.last_tick_time = paused_at
    async_session.add(vault)
    async_session.add(state)
    await async_session.commit()

    await game_loop_service.resume_vault(async_session, vault.id)

    await async_session.refresh(vault)
    election = election_service.election_state(vault)
    assert election is not None
    assert election.next_election_at is not None
    assert timedelta(hours=23, minutes=59) < election.next_election_at - utcnow() <= timedelta(hours=24)
    assert await election_service.hold_due_vote(async_session, vault.id) is False


# --- the seat -----------------------------------------------------------------------------


async def test_the_player_cannot_appoint_or_recall_an_elected_overseer(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    holder = await _dweller(async_session, vault, "Ada", charisma=2)
    other = await _dweller(async_session, vault, "Bea", charisma=1)
    assert await election_service.hold_due_vote(async_session, vault.id) is True
    await async_session.refresh(vault)
    assert vault.overseer_id == holder.id

    with pytest.raises(ValidationException):
        await appoint(async_session, vault, other.id)
    with pytest.raises(ValidationException):
        await recall(async_session, vault)

    await async_session.refresh(vault)
    assert vault.overseer_id == holder.id
    # Charisma 2 is far below the gate, yet the elected seat still opens the second case.
    assert holder.charisma <= OVERSEER_AUTHORITY_THRESHOLD
    overseer, capacity = await seat(async_session, vault)
    assert overseer is not None
    assert overseer.id == holder.id
    assert capacity == CASE_CAPACITY_WITH_OVERSEER


async def test_a_friendship_wins_the_real_ballot(async_session: AsyncSession) -> None:
    vault = await _vault(async_session)
    charmer = await _dweller(async_session, vault, "Charmer", charisma=7)
    friend = await _dweller(async_session, vault, "Friend", charisma=5)
    a = await _dweller(async_session, vault, "Ada", charisma=4)
    b = await _dweller(async_session, vault, "Bea", charisma=4)
    await relationship_crud.create_with_defaults(async_session, a.id, friend.id, affinity=40)
    await relationship_crud.create_with_defaults(async_session, friend.id, b.id, affinity=40)

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    assert vault.overseer_id == friend.id
    assert vault.overseer_id != charmer.id


# --- Vault 66: the assembly -----------------------------------------------------------------


def _case(requester: SimpleNamespace, subject: SimpleNamespace) -> PetitionCase:
    return PetitionCase(
        relationship_id=UUID(int=999),
        requester_id=requester.id,
        subject_id=subject.id,
        tier="rivalry",
        quote="",
        options=(),
        neglected_ticks=0,
    )


def test_goodwill_toward_both_parties_votes_to_reconcile() -> None:
    req, sub, friend, stranger = _voter(5, 1), _voter(5, 2), _voter(5, 3), _voter(5, 4)
    affinity = {_pair(req, sub): -40, _pair(friend, req): 30, _pair(friend, sub): 10}

    # The parties count their own feud; the stranger has no goodwill; the friend does.
    assert assembly_tally([req, sub, friend, stranger], affinity, _case(req, sub)) == (3, 1)


def test_goodwill_must_cover_a_grudge_against_one_party() -> None:
    req, sub, voter = _voter(5, 1), _voter(5, 2), _voter(5, 3)

    assert assembly_tally([voter], {_pair(voter, req): 20, _pair(voter, sub): -20}, _case(req, sub)) == (1, 0)
    assert assembly_tally([voter], {_pair(voter, req): 20, _pair(voter, sub): -5}, _case(req, sub)) == (0, 1)


async def _assembly(session: AsyncSession, *, friends: int, caps: int = 1_000):
    """Vault 66 with one rivalry in a shared room and ``friends`` residents who like both parties."""
    vault = await _vault(session, scenario=VAULT_66)
    vault.bottle_caps = caps
    session.add(vault)
    await session.commit()
    room = await _room(session, vault, "Diner")
    ada = await _dweller(session, vault, "Ada")
    bea = await _dweller(session, vault, "Bea")
    for dweller in (ada, bea):
        dweller.room_id = room.id
        session.add(dweller)
    await session.commit()
    pair = await relationship_crud.create_with_defaults(session, ada.id, bea.id, affinity=-40)
    for index in range(friends):
        friend = await _dweller(session, vault, f"Friend{index}")
        await relationship_crud.create_with_defaults(session, friend.id, ada.id, affinity=30)
        await relationship_crud.create_with_defaults(session, friend.id, bea.id, affinity=30)
    return vault, pair


async def test_the_assembly_reconciles_when_the_vault_likes_both_parties(async_session: AsyncSession) -> None:
    vault, pair = await _assembly(async_session, friends=3)

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(vault)
    await async_session.refresh(pair)
    assert pair.last_ruling == "reconcile"
    assert vault.bottle_caps == 1_000 - 50
    assert vault.overseer_id is None
    state = election_service.assembly_state(vault)
    assert state is not None
    assert (state.ruling, state.separate, state.reconcile, state.voters) == ("reconcile", 2, 3, 5)
    assert state.next_session_at is not None
    [result] = await _results(async_session, vault, NotificationType.ASSEMBLY_RULED)
    assert "voted 3-2 to reconcile" in result.message
    # The session is spent: the next tick does not rule again.
    assert await election_service.hold_due_vote(async_session, vault.id) is False


async def test_the_assembly_separates_by_default(async_session: AsyncSession) -> None:
    vault, pair = await _assembly(async_session, friends=1)

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(pair)
    await async_session.refresh(vault)
    assert pair.last_ruling == "separate"
    assert vault.bottle_caps == 1_000
    [result] = await _results(async_session, vault, NotificationType.ASSEMBLY_RULED)
    assert "voted 2-1 to separate" in result.message


async def test_a_reconcile_vote_the_vault_cannot_pay_for_separates(async_session: AsyncSession) -> None:
    vault, pair = await _assembly(async_session, friends=3, caps=10)

    assert await election_service.hold_due_vote(async_session, vault.id) is True

    await async_session.refresh(pair)
    await async_session.refresh(vault)
    assert pair.last_ruling == "separate"
    assert vault.bottle_caps == 10
    state = election_service.assembly_state(vault)
    assert state is not None
    assert state.unaffordable is True


async def test_the_assembly_waits_for_a_petition(async_session: AsyncSession) -> None:
    vault = await _vault(async_session, scenario=VAULT_66)
    await _dweller(async_session, vault, "Ada")

    assert await election_service.hold_due_vote(async_session, vault.id) is False

    await async_session.refresh(vault)
    assert vault.overseer_ballot is None
    assert await _results(async_session, vault, NotificationType.ASSEMBLY_RULED) == []


async def test_a_failed_announcement_rolls_back_the_assembly_ruling(
    async_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault, pair = await _assembly(async_session, friends=3)
    vault_id = vault.id

    async def fail(*_args, **_kwargs):
        raise RuntimeError("bell down")

    monkeypatch.setattr(NotificationService, "notify_assembly_ruled", fail)
    with pytest.raises(RuntimeError):
        await election_service.hold_due_vote(async_session, vault_id)
    await async_session.rollback()

    await async_session.refresh(vault)
    await async_session.refresh(pair)
    assert vault.bottle_caps == 1_000
    assert vault.overseer_ballot is None
    assert pair.last_ruling is None


async def test_vault_66_has_no_seat_to_fill_but_opens_two_cases(async_session: AsyncSession) -> None:
    vault = await _vault(async_session, scenario=VAULT_66)
    ada = await _dweller(async_session, vault, "Ada", charisma=10)

    with pytest.raises(ValidationException, match="collectively"):
        await appoint(async_session, vault, ada.id)
    with pytest.raises(ValidationException, match="collectively"):
        await recall(async_session, vault)
    assert await seat(async_session, vault) == (None, CASE_CAPACITY_WITH_OVERSEER)
    assert election_service.election_state(vault) is None
