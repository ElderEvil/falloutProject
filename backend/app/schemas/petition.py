"""Wire schemas for the derived petition case and its rulings."""

from uuid import UUID

from sqlmodel import SQLModel
from sqlmodel.main import SQLModelConfig

from app.core.enums import RelationshipTypeEnum
from app.options.petitions import PetitionOptionKey
from app.options.tensions import TensionTierKey
from app.schemas.overseer import AssemblySessionRead, OverseerElectionRead, OverseerOrdersRead, OverseerRead


class PetitionOptionRead(SQLModel):
    """One ruling and its price, so the client never re-derives the cost."""

    key: PetitionOptionKey
    label: str
    detail: str
    cost_caps: int


class PetitionCaseRead(SQLModel):
    """One open case on the board."""

    relationship_id: UUID
    requester_id: UUID
    subject_id: UUID
    tier: TensionTierKey
    quote: str
    options: list[PetitionOptionRead]
    neglected_ticks: int


class PetitionBoardRead(SQLModel):
    """The board envelope: how many cases fit, who holds the chair, and the cases themselves."""

    capacity: int
    grace_ticks: int
    #: Whether an ignored case actually loses affinity; the counter climbs even when it does not.
    souring_decays_affinity: bool
    overseer: OverseerRead | None
    cases: list[PetitionCaseRead]
    election: OverseerElectionRead | None = None  # Vault 99 only
    assembly: AssemblySessionRead | None = None  # Vault 66 only
    orders: OverseerOrdersRead | None = None  # everywhere but Vault 66


class PetitionRuleRequest(SQLModel):
    """A ruling; an unknown ``option_key`` is rejected by the service with 400."""

    relationship_id: UUID
    option_key: str


class PetitionRulingRead(SQLModel):
    """What the ruling changed, so the client can refresh and toast it."""

    option_key: PetitionOptionKey
    caps_spent: int
    affinity: int
    relationship_type: RelationshipTypeEnum

    model_config = SQLModelConfig(from_attributes=True, use_enum_values=True)
