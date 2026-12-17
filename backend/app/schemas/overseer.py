"""Wire schemas for the Overseer seat."""

from uuid import UUID

from sqlmodel import SQLModel

from app.utils.serialize_types import OptionalUTCDateTimeJSON


class OverseerRead(SQLModel):
    """Who holds the chair and how many cases that opens."""

    dweller_id: UUID
    name: str
    authority: int


class OverseerAppointRequest(SQLModel):
    """The dweller to seat; the service refuses a foreign, dead or under-age pick."""

    dweller_id: UUID


class ElectionTallyRead(SQLModel):
    """One candidate's count in the last election."""

    dweller_id: UUID
    name: str
    votes: int


class OverseerElectionRead(SQLModel):
    """Vault 99's election clock and last result; both times are null until the Office stands."""

    held_at: OptionalUTCDateTimeJSON = None
    next_election_at: OptionalUTCDateTimeJSON = None
    voters: int = 0
    tally: list[ElectionTallyRead] = []
