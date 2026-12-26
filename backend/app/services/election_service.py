"""Self-governed vaults: Vault 99 elects its Overseer, Vault 66's assembly rules a petition.

Both vote deterministically, at most once a term once the Office stands, and keep the last vote on
``vault.overseer_ballot``. The rules are in ``docs/backend/GAME_MECHANICS.md``.
"""

from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel import SQLModel
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AWAY_STATUSES, CombatZonePartyStatus, NotificationType
from app.crud import dweller as dweller_crud
from app.crud import room as room_crud
from app.crud import vault as vault_crud
from app.crud.combat_zone import combat_zone_crud
from app.crud.relationship import relationship_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.options.petitions import (
    ELECTION_CHARISMA_WEIGHT,
    ELECTION_INCUMBENT_BONUS,
    ELECTION_TERM_HOURS,
    RECONCILE_CAPS,
    PetitionOptionKey,
)
from app.schemas.overseer import AssemblySessionRead, OverseerElectionRead
from app.services.notification_service import NotificationService
from app.services.overseer_service import authority, ended_order, get_overseer
from app.services.petition_service import PetitionCase, petition_service
from app.services.vault.scenario_service import vault_scenario_service
from app.utils.objective_constants import OVERSEERS_OFFICE_ROOM_TYPE, normalize_room_type
from app.utils.time import utcnow

TERM = timedelta(hours=ELECTION_TERM_HOURS)
TALLY_LIMIT = 5
Affinity = Mapping[frozenset[UUID], int]


def tally(
    electorate: Sequence[Dweller], affinity: Affinity, incumbent_id: UUID | None
) -> tuple[Dweller | None, Counter]:
    """(winner, votes): each adult backs the other adult they score highest; pure, no I/O."""
    # max() keeps the first of equal keys, so ordering by id makes the lower id win a full tie.
    electorate = sorted(electorate, key=lambda dweller: str(dweller.id))
    charisma = {dweller.id: authority(dweller) for dweller in electorate}
    votes: Counter[UUID] = Counter()
    for voter in electorate:
        rivals = [candidate for candidate in electorate if candidate.id != voter.id]
        if rivals:
            best = max(
                rivals,
                key=lambda c: (
                    charisma[c.id] * ELECTION_CHARISMA_WEIGHT
                    + affinity.get(frozenset((voter.id, c.id)), 0)
                    + (ELECTION_INCUMBENT_BONUS if c.id == incumbent_id else 0),
                    charisma[c.id],
                ),
            )
            votes[best.id] += 1
    winner = max(electorate, key=lambda c: (votes[c.id], c.id == incumbent_id, charisma[c.id]), default=None)
    return winner, votes


def assembly_tally(electorate: Sequence[Dweller], affinity: Affinity, case: PetitionCase) -> tuple[int, int]:
    """(separate, reconcile): goodwill toward both parties above zero votes to reconcile; pure, no I/O."""
    reconcile = sum(
        sum(affinity.get(frozenset((voter.id, party)), 0) for party in (case.requester_id, case.subject_id)) > 0
        for voter in electorate
    )
    return len(electorate) - reconcile, reconcile


def next_election_at(vault: Vault) -> datetime | None:
    """When the next vote is due; None before the first one."""
    ballot = vault.overseer_ballot
    return datetime.fromisoformat(ballot["held_at"]) + TERM if ballot else None


def _state[T: SQLModel](vault: Vault, governed: bool, schema: type[T], next_field: str) -> T | None:
    if not governed:
        return None
    return schema.model_validate({**(vault.overseer_ballot or {}), next_field: next_election_at(vault)})


def election_state(vault: Vault) -> OverseerElectionRead | None:
    """The board's election block, or None outside Vault 99."""
    elects = vault_scenario_service.government(vault) == "elected"
    return _state(vault, elects, OverseerElectionRead, "next_election_at")


def assembly_state(vault: Vault) -> AssemblySessionRead | None:
    """The board's assembly block, or None outside Vault 66."""
    governs = vault_scenario_service.government(vault) == "assembly"
    return _state(vault, governs, AssemblySessionRead, "next_session_at")


def _due(vault: Vault) -> bool:
    following = next_election_at(vault)
    return following is None or utcnow() >= following


async def shift_election_clock(db_session: AsyncSession, vault_id: UUID, paused_for: timedelta) -> None:
    """Move a held ballot forward by the paused span, as the other timed subsystems do on resume."""
    vault = await vault_crud.get(db_session, vault_id)
    if vault is None or not vault.overseer_ballot:
        return
    held_at = datetime.fromisoformat(vault.overseer_ballot["held_at"]) + paused_for
    vault.overseer_ballot = {**vault.overseer_ballot, "held_at": held_at.isoformat()}
    db_session.add(vault)


async def hold_due_vote(db_session: AsyncSession, vault_id: UUID) -> bool:
    """Run Vault 99's election or Vault 66's assembly if due; commits on its own, returns whether it ran.

    The vault row lock makes this idempotent: a retried or concurrent tick that waited on the lock
    re-reads the ballot and finds it no longer due.
    """
    vault = await vault_crud.get(db_session, vault_id)
    government = vault_scenario_service.government(vault)
    if government is None or not _due(vault):
        return False
    locked = await vault_crud.get_for_update(db_session, vault_id)
    # The Office is checked under the lock, so a demolition that commits first stops the vote.
    rooms = await room_crud.get_names_by_vault(db_session, vault_id)
    office = any(normalize_room_type(name) == OVERSEERS_OFFICE_ROOM_TYPE for name in rooms)
    held = locked is not None and office and _due(locked)
    if held:
        held = await (_elect_transaction if government == "elected" else _assembly_transaction)(db_session, locked)
    if held:
        await NotificationService.commit_and_deliver_transaction(db_session)
    else:
        await db_session.commit()  # release the lock; nothing was staged
    return held


async def _voters(db_session: AsyncSession, vault_id: UUID) -> tuple[list[Dweller], list[Dweller], Affinity]:
    """(living, electorate, affinity): adults at home vote; a deployed Combat Zone fighter does not.

    Combat Zone reuses ``FIGHTING`` for an off-vault dweller, so it is excluded by its party row; an
    in-vault arena fighter still votes.
    """
    living = list(await dweller_crud.get_living_with_equipment(db_session, vault_id))
    party = await combat_zone_crud.get_party_by_vault(db_session, vault_id)
    deployed = party.dweller_id if party is not None and party.status != CombatZonePartyStatus.HOME else None
    electorate = [d for d in living if d.is_mature and d.status not in AWAY_STATUSES and d.id != deployed]
    pairs = await relationship_crud.get_by_vault(db_session, vault_id)
    return living, electorate, {frozenset((p.dweller_1_id, p.dweller_2_id)): p.affinity for p in pairs}


async def _elect_transaction(db_session: AsyncSession, vault: Vault) -> bool:
    incumbent = await get_overseer(db_session, vault)
    _living, electorate, affinity = await _voters(db_session, vault.id)
    winner, votes = tally(electorate, affinity, None if incumbent is None else incumbent.id)
    if winner is None and incumbent is not None and incumbent.is_mature:
        winner = incumbent  # nobody is home to vote: a living incumbent away from the vault keeps the chair
    names = {dweller.id: dweller.display_name for dweller in electorate}
    standings = sorted(votes.items(), key=lambda item: (-item[1], str(item[0])))[:TALLY_LIMIT]
    winner_id = None if winner is None else winner.id
    if winner_id != vault.overseer_id:
        vault.overseer_order = ended_order(vault, utcnow())
    vault.overseer_id = winner_id
    vault.overseer_ballot = {
        "held_at": utcnow().isoformat(),
        "voters": len(electorate),
        "tally": [{"name": names[dweller_id], "votes": count} for dweller_id, count in standings],
    }
    db_session.add(vault)
    message = _announcement(winner, incumbent, votes, len(electorate))
    # No dweller link when nobody voted: a kept incumbent may be fighting in the Combat Zone, and the
    # link's foreign-key check would wait on the row the engine locks before this vault (#1932).
    from_id = None if winner is None or not electorate else winner.id
    await NotificationService.notify_vote(
        db_session, vault, NotificationType.OVERSEER_ELECTED, from_dweller_id=from_id, message=message
    )
    return True


def _announcement(winner: Dweller | None, incumbent: Dweller | None, votes: Counter, voters: int) -> str:
    if winner is None:
        return "No resident could stand for election. The Overseer's chair stays empty until the next vote."
    name = winner.display_name
    if voters == 0:
        return f"Nobody was home to vote. {name} keeps the Overseer's chair for another term."
    if voters == 1:
        return f"{name} is the only adult at home and takes the Overseer's chair unopposed."
    again = "re-" if incumbent is not None and incumbent.id == winner.id else ""
    return f"{name} is {again}elected Overseer with {votes[winner.id]} of {voters} votes."


async def _assembly_transaction(db_session: AsyncSession, vault: Vault) -> bool:
    cases = await petition_service.get_open_cases(db_session, vault.id, limit=1)
    if not cases:
        return False  # the clock waits for the next petition instead of spending a session
    case = cases[0]
    living, electorate, affinity = await _voters(db_session, vault.id)
    separate, reconcile = assembly_tally(electorate, affinity, case)
    unaffordable = reconcile > separate and vault.bottle_caps < RECONCILE_CAPS
    ruling: PetitionOptionKey = "reconcile" if reconcile > separate and not unaffordable else "separate"
    names = {dweller.id: dweller.display_name for dweller in living}
    if case.requester_id not in names or case.subject_id not in names:
        return False  # a party died after the case was read; the next tick derives a fresh board
    parties = f"{names[case.requester_id]} and {names[case.subject_id]}"
    await petition_service.rule(db_session, vault.id, case.relationship_id, ruling, commit=False)
    vault.overseer_ballot = {
        "held_at": utcnow().isoformat(),
        "voters": len(electorate),
        "ruling": ruling,
        "case": parties,
        "separate": separate,
        "reconcile": reconcile,
        "unaffordable": unaffordable,
    }
    db_session.add(vault)
    if unaffordable:
        message = f"reconcile {parties}, but the vault could not pay {RECONCILE_CAPS} caps, so they were separated"
    elif ruling == "reconcile":
        message = f"reconcile {parties} for {RECONCILE_CAPS} caps"
    else:
        message = f"separate {parties}"
    won, lost = (reconcile, separate) if reconcile > separate else (separate, reconcile)
    await NotificationService.notify_vote(
        db_session,
        vault,
        NotificationType.ASSEMBLY_RULED,
        from_dweller_id=case.requester_id,
        message=f"The assembly voted {won}-{lost} to {message}.",
    )
    return True
