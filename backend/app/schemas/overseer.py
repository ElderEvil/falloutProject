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
    name: str
    votes: int


class OverseerElectionRead(SQLModel):
    """Vault 99's election clock and last result; null times mean no vote yet."""

    held_at: OptionalUTCDateTimeJSON = None
    next_election_at: OptionalUTCDateTimeJSON = None
    voters: int = 0
    tally: list[ElectionTallyRead] = []


class AssemblySessionRead(SQLModel):
    """Vault 66's last assembly session; null times mean no session yet."""

    held_at: OptionalUTCDateTimeJSON = None
    next_session_at: OptionalUTCDateTimeJSON = None
    voters: int = 0
    ruling: str | None = None
    case: str | None = None  # "Ada Vance and Bea Cole"
    separate: int = 0
    reconcile: int = 0
    unaffordable: bool = False  # voted to reconcile, but the vault could not pay
