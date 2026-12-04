"""Wire schemas for the Overseer seat."""

from uuid import UUID

from sqlmodel import SQLModel


class OverseerRead(SQLModel):
    """Who holds the chair and how many cases that opens."""

    dweller_id: UUID
    name: str
    authority: int


class OverseerAppointRequest(SQLModel):
    """The dweller to seat; the service refuses a foreign, dead or under-age pick."""

    dweller_id: UUID
