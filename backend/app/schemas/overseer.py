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


class OverseerOrderRequest(SQLModel):
    """The order to give and the Overseer the player saw in the chair."""

    order_key: str
    overseer_id: UUID


class OverseerOrderEffectRead(SQLModel):
    """One effect in plain words and exact numbers; ``rising`` is its direction, ``gain`` whether it helps."""

    gain: bool
    rising: bool
    text: str
    amount: str


class OverseerOrderOptionRead(SQLModel):
    key: str
    label: str
    effects: list[OverseerOrderEffectRead]
    for_anyone: bool  # whoever holds the job can give it
    locked_reason: str | None = None


class OverseerOrdersRead(SQLModel):
    """The order desk: what runs now, when the next order may be given, and what is on offer."""

    active_key: str | None = None
    next_order_at: OptionalUTCDateTimeJSON = None
    paused: bool = False
    options: list[OverseerOrderOptionRead] = []


class OverseerCandidateRead(SQLModel):
    """An adult who may take the chair and what they would bring to it."""

    dweller_id: UUID
    name: str
    race: str
    order_keys: list[str]  # the orders only this person adds, beyond what anyone can give
    capacity: int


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
