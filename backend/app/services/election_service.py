"""Vault 70: the residents elect the Overseer every term, and the player cannot overrule them.

The vote is deterministic, so the same vault state always yields the same result. Every present
adult votes for the other adult they score highest: charisma times ``ELECTION_CHARISMA_WEIGHT``,
plus their affinity with that candidate, plus ``ELECTION_INCUMBENT_BONUS`` for the sitting
Overseer. Ties fall to the higher charisma, then the lower id. The most votes take the seat. A tied
count goes to the incumbent, then to the higher charisma, then to the lower id. A lone adult wins
unopposed. The last ballot lives on ``vault.overseer_ballot`` so the board can show how it fell.
"""

import logging
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import AWAY_STATUSES
from app.crud import dweller as dweller_crud
from app.crud import room as room_crud
from app.crud import vault as vault_crud
from app.crud.relationship import relationship_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.options.petitions import ELECTION_CHARISMA_WEIGHT, ELECTION_INCUMBENT_BONUS, ELECTION_TERM_HOURS
from app.schemas.overseer import ElectionTallyRead, OverseerElectionRead
from app.services.dweller_assignment_service import OVERSEERS_OFFICE_ROOM_TYPE
from app.services.notification_service import NotificationService
from app.services.overseer_service import authority, get_overseer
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


def next_election_at(vault: Vault) -> datetime | None:
    """When the next ballot is due; None before the first one, which waits for the Office."""
    if not vault.overseer_ballot:
        return None
    return datetime.fromisoformat(vault.overseer_ballot["held_at"]) + TERM


def election_state(vault: Vault) -> OverseerElectionRead | None:
    """The board's election block, or None outside Vault 70."""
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


def _due(vault: Vault, now: datetime) -> bool:
    following = next_election_at(vault)
    return following is None or now >= following


async def _has_office(db_session: AsyncSession, vault_id: UUID) -> bool:
    names = await room_crud.get_names_by_vault(db_session, vault_id)
    return any(normalize_room_type(name) == OVERSEERS_OFFICE_ROOM_TYPE for name in names)


def _electorate(dwellers: Iterable[Dweller]) -> list[Dweller]:
    """Living adults inside the vault; dwellers out exploring, questing or raiding cannot vote."""
    return [dweller for dweller in dwellers if dweller.is_mature and dweller.status not in AWAY_STATUSES]


async def hold_due_election(db_session: AsyncSession, vault_id: UUID) -> bool:
    """Run the vault's election if one is due; commits on its own and returns whether it ran.

    The vault row lock makes this idempotent: a retried or concurrent tick that waited on the lock
    re-reads the ballot and finds it no longer due.
    """
    vault = await vault_crud.get(db_session, vault_id)
    if not vault_scenario_service.elects_overseer(vault) or not _due(vault, utcnow()):
        return False
    if not await _has_office(db_session, vault.id):
        return False
    return await _hold_election_transaction(db_session, vault.id)


async def _hold_election_transaction(db_session: AsyncSession, vault_id: UUID) -> bool:
    vault = await vault_crud.get_for_update(db_session, vault_id)
    now = utcnow()
    if vault is None or not _due(vault, now):
        await db_session.commit()  # release the lock; nothing was staged
        return False

    incumbent = await get_overseer(db_session, vault)
    electorate = _electorate(await dweller_crud.get_living_with_equipment(db_session, vault_id))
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
    await db_session.commit()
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
