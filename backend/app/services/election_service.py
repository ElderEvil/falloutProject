"""Self-governed vaults: Vault 99 elects its Overseer, Vault 66's assembly rules a petition.

Both vote at most once every ``ELECTION_TERM_HOURS`` once the Overseer's Office stands, from the
same electorate, and keep the last vote on ``vault.overseer_ballot``.

**Vault 99.** The residents elect the Overseer every term, and the player cannot overrule them.

The vote is deterministic, so the same vault state always yields the same result. Every present
adult votes for the other adult they score highest: charisma times ``ELECTION_CHARISMA_WEIGHT``,
plus their affinity with that candidate, plus ``ELECTION_INCUMBENT_BONUS`` for the sitting
Overseer. Ties fall to the higher charisma, then the lower id. The most votes take the seat. A tied
count goes to the incumbent, then to the higher charisma, then to the lower id. A lone adult wins
unopposed.

**Vault 66.** There is no Overseer. When a petition is open, the assembly votes on the worst one.
Each voter weighs their affinity with both parties: goodwill above zero votes to reconcile, anything
else to separate. A tie separates, and so does a reconcile vote the vault cannot pay for. The player
still rules the other open case.
"""

import logging
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AWAY_STATUSES, CombatZonePartyStatus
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
from app.schemas.overseer import AssemblySessionRead, ElectionTallyRead, OverseerElectionRead
from app.services.dweller_assignment_service import OVERSEERS_OFFICE_ROOM_TYPE
from app.services.notification_service import NotificationService
from app.services.overseer_service import authority, get_overseer
from app.services.petition_service import PetitionCase, petition_service
from app.services.vault.scenario_service import vault_scenario_service
from app.utils.objective_constants import normalize_room_type
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

TERM = timedelta(hours=ELECTION_TERM_HOURS)
#: Candidates kept in the stored tally; the board shows the race, not the whole roster.
TALLY_LIMIT = 5


@dataclass(frozen=True)
class Ballot:
    winner: Dweller | None
    votes: Counter[UUID]
    voters: int


def tally(electorate: Sequence[Dweller], affinity: Mapping[frozenset[UUID], int], incumbent_id: UUID | None) -> Ballot:
    """Count one vote per adult for the other adult they score highest; pure, no I/O."""
    # max() keeps the first of equal keys, so ordering by id makes the lower id win a full tie.
    electorate = sorted(electorate, key=lambda dweller: str(dweller.id))
    charisma = {dweller.id: authority(dweller) for dweller in electorate}

    def score(voter: Dweller, candidate: Dweller) -> tuple[int, int]:
        bonus = ELECTION_INCUMBENT_BONUS if candidate.id == incumbent_id else 0
        weight = charisma[candidate.id] * ELECTION_CHARISMA_WEIGHT
        mutual = affinity.get(frozenset((voter.id, candidate.id)), 0)
        return weight + mutual + bonus, charisma[candidate.id]

    votes: Counter[UUID] = Counter()
    for voter in electorate:
        rivals = [candidate for candidate in electorate if candidate.id != voter.id]
        if rivals:
            votes[max(rivals, key=lambda candidate: score(voter, candidate)).id] += 1

    def standing(candidate: Dweller) -> tuple[int, bool, int]:
        return votes[candidate.id], candidate.id == incumbent_id, charisma[candidate.id]

    winner = max(electorate, key=standing, default=None)
    return Ballot(winner=winner, votes=votes, voters=len(electorate))


def assembly_tally(
    electorate: Sequence[Dweller], affinity: Mapping[frozenset[UUID], int], case: PetitionCase
) -> tuple[int, int]:
    """(separate, reconcile) votes on one case; pure, no I/O.

    A voter's goodwill is their affinity with the requester plus their affinity with the subject; a
    party to the case counts only the pair's own (negative) affinity, so both parties vote to separate.
    """
    separate = reconcile = 0
    for voter in electorate:
        goodwill = sum(
            affinity.get(frozenset((voter.id, party)), 0)
            for party in (case.requester_id, case.subject_id)
            if party != voter.id
        )
        if goodwill > 0:
            reconcile += 1
        else:
            separate += 1
    return separate, reconcile


def next_election_at(vault: Vault) -> datetime | None:
    """When the next ballot is due; None before the first one, which waits for the Office."""
    if not vault.overseer_ballot:
        return None
    return datetime.fromisoformat(vault.overseer_ballot["held_at"]) + TERM


def election_state(vault: Vault) -> OverseerElectionRead | None:
    """The board's election block, or None outside Vault 99."""
    if not vault_scenario_service.elects_overseer(vault):
        return None
    ballot = vault.overseer_ballot
    if not ballot:
        return OverseerElectionRead()
    return OverseerElectionRead(
        held_at=datetime.fromisoformat(ballot["held_at"]),
        next_election_at=next_election_at(vault),
        voters=ballot["voters"],
        tally=[ElectionTallyRead.model_validate(row) for row in ballot["tally"]],
    )


def assembly_state(vault: Vault) -> AssemblySessionRead | None:
    """The board's assembly block, or None outside Vault 66."""
    if not vault_scenario_service.assembly_governs(vault):
        return None
    ballot = vault.overseer_ballot
    if not ballot:
        return AssemblySessionRead()
    return AssemblySessionRead(
        held_at=datetime.fromisoformat(ballot["held_at"]),
        next_session_at=next_election_at(vault),
        voters=ballot["voters"],
        ruling=ballot["ruling"],
        case=ballot["case"],
        separate=ballot["separate"],
        reconcile=ballot["reconcile"],
        unaffordable=ballot["unaffordable"],
    )


def _due(vault: Vault, now: datetime) -> bool:
    following = next_election_at(vault)
    return following is None or now >= following


async def shift_election_clock(db_session: AsyncSession, vault_id: UUID, paused_for: timedelta) -> None:
    """Move a held ballot forward by the paused span, as the other timed subsystems do on resume."""
    vault = await vault_crud.get(db_session, vault_id)
    if vault is None or not vault.overseer_ballot:
        return
    held_at = datetime.fromisoformat(vault.overseer_ballot["held_at"]) + paused_for
    vault.overseer_ballot = {**vault.overseer_ballot, "held_at": held_at.isoformat()}
    db_session.add(vault)


async def _has_office(db_session: AsyncSession, vault_id: UUID) -> bool:
    names = await room_crud.get_names_by_vault(db_session, vault_id)
    return any(normalize_room_type(name) == OVERSEERS_OFFICE_ROOM_TYPE for name in names)


def _electorate(dwellers: Iterable[Dweller], deployed: frozenset[UUID] = frozenset()) -> list[Dweller]:
    """Living adults inside the vault; away dwellers and a deployed Combat Zone party cannot vote.

    Combat Zone reuses ``FIGHTING`` for a dweller that is off-vault, so that dweller is excluded by
    its party row rather than its status; an in-vault ``FIGHTING`` dweller (an arena fighter) still votes.
    """
    return [
        dweller
        for dweller in dwellers
        if dweller.is_mature and dweller.status not in AWAY_STATUSES and dweller.id not in deployed
    ]


async def _deployed_dweller(db_session: AsyncSession, vault_id: UUID) -> frozenset[UUID]:
    """The dweller a Combat Zone party currently has off-vault, if any (HOME is not deployed)."""
    party = await combat_zone_crud.get_party_by_vault(db_session, vault_id)
    if party is None or party.status == CombatZonePartyStatus.HOME:
        return frozenset()
    return frozenset({party.dweller_id})


async def hold_due_vote(db_session: AsyncSession, vault_id: UUID) -> bool:
    """Run Vault 99's election or Vault 66's assembly if one is due; commits on its own.

    Returns whether a vote ran. The vault row lock makes this idempotent: a retried or concurrent
    tick that waited on the lock re-reads the ballot and finds it no longer due.
    """
    vault = await vault_crud.get(db_session, vault_id)
    elects = vault_scenario_service.elects_overseer(vault)
    if not (elects or vault_scenario_service.assembly_governs(vault)) or not _due(vault, utcnow()):
        return False
    if not await _has_office(db_session, vault.id):
        return False
    if elects:
        return await _hold_election_transaction(db_session, vault.id)
    return await _hold_assembly_transaction(db_session, vault.id)


async def _hold_election_transaction(db_session: AsyncSession, vault_id: UUID) -> bool:
    vault = await vault_crud.get_for_update(db_session, vault_id)
    now = utcnow()
    if vault is None or not _due(vault, now):
        await db_session.commit()  # release the lock; nothing was staged
        return False

    incumbent = await get_overseer(db_session, vault)
    electorate = _electorate(
        await dweller_crud.get_living_with_equipment(db_session, vault_id),
        await _deployed_dweller(db_session, vault_id),
    )
    pairs = await relationship_crud.get_by_vault(db_session, vault_id)
    affinity = {frozenset((pair.dweller_1_id, pair.dweller_2_id)): pair.affinity for pair in pairs}
    ballot = tally(electorate, affinity, None if incumbent is None else incumbent.id)

    winner = ballot.winner
    if winner is None and incumbent is not None and incumbent.is_mature:
        # Nobody is home to vote: a living incumbent away from the vault keeps the chair.
        winner = incumbent
    names = {dweller.id: dweller.display_name for dweller in electorate}
    standings = sorted(ballot.votes.items(), key=lambda item: (-item[1], str(item[0])))[:TALLY_LIMIT]
    vault.overseer_id = None if winner is None else winner.id
    vault.overseer_ballot = {
        "held_at": now.isoformat(),
        "winner_id": None if winner is None else str(winner.id),
        "voters": ballot.voters,
        "tally": [
            {"dweller_id": str(dweller_id), "name": names[dweller_id], "votes": count}
            for dweller_id, count in standings
        ],
    }
    db_session.add(vault)
    await NotificationService.notify_overseer_elected(
        db_session,
        vault.user_id,
        vault.id,
        winner_id=None if winner is None else winner.id,
        message=_announcement(winner, incumbent, ballot),
    )
    await NotificationService.commit_and_deliver_transaction(db_session)
    logger.info("Vault %s elected %s with %s voters", vault_id, None if winner is None else winner.id, ballot.voters)
    return True


def _announcement(winner: Dweller | None, incumbent: Dweller | None, ballot: Ballot) -> str:
    if winner is None:
        return "No resident could stand for election. The Overseer's chair stays empty until the next vote."
    count = ballot.votes[winner.id]
    if ballot.voters == 0:
        return f"Nobody was home to vote. {winner.display_name} keeps the Overseer's chair for another term."
    if ballot.voters == 1:
        return f"{winner.display_name} is the only adult at home and takes the Overseer's chair unopposed."
    record = f"{count} of {ballot.voters} votes"
    if incumbent is not None and incumbent.id == winner.id:
        return f"{winner.display_name} is re-elected Overseer with {record}."
    return f"{winner.display_name} is elected Overseer with {record}."


async def _hold_assembly_transaction(db_session: AsyncSession, vault_id: UUID) -> bool:
    vault = await vault_crud.get_for_update(db_session, vault_id)
    now = utcnow()
    cases = [] if vault is None else await petition_service.get_open_cases(db_session, vault_id, limit=1)
    if vault is None or not _due(vault, now) or not cases:
        # Nothing to rule: the clock waits for the next petition instead of spending a session.
        await db_session.commit()
        return False

    case = cases[0]
    living = await dweller_crud.get_living_with_equipment(db_session, vault_id)
    electorate = _electorate(living, await _deployed_dweller(db_session, vault_id))
    pairs = await relationship_crud.get_by_vault(db_session, vault_id)
    affinity = {frozenset((pair.dweller_1_id, pair.dweller_2_id)): pair.affinity for pair in pairs}
    separate, reconcile = assembly_tally(electorate, affinity, case)
    wanted: PetitionOptionKey = "reconcile" if reconcile > separate else "separate"
    unaffordable = wanted == "reconcile" and vault.bottle_caps < RECONCILE_CAPS
    ruling: PetitionOptionKey = "separate" if unaffordable else wanted

    names = {dweller.id: dweller.display_name for dweller in living}
    parties = f"{names[case.requester_id]} and {names[case.subject_id]}"
    await petition_service.rule(db_session, vault_id, case.relationship_id, ruling, commit=False)
    vault.overseer_ballot = {
        "kind": "assembly",
        "held_at": now.isoformat(),
        "voters": len(electorate),
        "ruling": ruling,
        "case": parties,
        "separate": separate,
        "reconcile": reconcile,
        "unaffordable": unaffordable,
    }
    db_session.add(vault)
    await NotificationService.notify_assembly_ruled(
        db_session,
        vault.user_id,
        vault.id,
        requester_id=case.requester_id,
        message=_assembly_announcement(parties, ruling, separate, reconcile, unaffordable=unaffordable),
    )
    await NotificationService.commit_and_deliver_transaction(db_session)
    logger.info("Vault %s assembly ruled %s on %s (%s-%s)", vault_id, ruling, case.relationship_id, separate, reconcile)
    return True


def _assembly_announcement(
    parties: str, ruling: PetitionOptionKey, separate: int, reconcile: int, *, unaffordable: bool
) -> str:
    if unaffordable:
        return (
            f"The assembly voted {reconcile}-{separate} to reconcile {parties}, but the vault could not "
            f"pay {RECONCILE_CAPS} caps, so they were separated."
        )
    if ruling == "reconcile":
        return f"The assembly voted {reconcile}-{separate} to reconcile {parties} for {RECONCILE_CAPS} caps."
    return f"The assembly voted {separate}-{reconcile} to separate {parties}."
