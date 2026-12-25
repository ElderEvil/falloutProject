from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator
from sqlmodel import SQLModel
from sqlmodel._compat import SQLModelConfig

from app.core.enums import RoomTypeEnum, VaultModeEnum
from app.models.vault import VaultBase
from app.utils.partial import optional
from app.utils.serialize_types import UTCDateTimeJSON


class VaultPass(BaseModel):
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


class VisitRoomRead(BaseModel):
    """Only the visible floor plan. Never include room IDs, assignments or production."""

    name: str
    category: RoomTypeEnum
    tier: int
    size: int
    coordinate_x: int
    coordinate_y: int
    room_style: str
    image_url: str | None


class VaultVisitRead(BaseModel):
    number: int
    rooms: list[VisitRoomRead]


class VaultCreate(VaultBase):
    vault_mode: VaultModeEnum = VaultModeEnum.STANDARD  # ty: ignore[incompatible-mutable-override]  # API narrows stored str


class VaultCreateWithUserID(VaultBase):
    user_id: UUID


class VaultNumber(SQLModel):
    number: int = Field(gt=0, lt=1_000)
    boosted: bool = False
    vault_mode: VaultModeEnum = VaultModeEnum.STANDARD
    scenario: str | None = None

    @model_validator(mode="after")
    def _reject_boosted_survival(self) -> Self:
        if self.boosted and self.vault_mode is VaultModeEnum.SURVIVAL:
            raise ValueError("Boosted Start is not supported in survival mode")
        return self


class VaultScenarioRead(SQLModel):
    number: int
    key: str
    title: str
    description: str
    requires_boosted: bool
    default_boosted: bool
    default_on: bool
    expedition: bool


class ResourceLevelWarning(SQLModel):
    """A resource level that requires player attention."""

    type: str
    message: str


class PrimaryResourceAmounts(SQLModel):
    """Power, food, and water amounts for one resource tick."""

    power: float = 0
    food: float = 0
    water: float = 0


class ResourceProduction(PrimaryResourceAmounts):
    """Production amounts, including medical supplies produced by INT rooms."""

    stimpack: float = 0
    radaway: float = 0


class ResourceTickEvents(SQLModel):
    """Typed production, consumption, and warning data emitted by a resource tick."""

    warnings: list[ResourceLevelWarning] = Field(default_factory=list)
    production: ResourceProduction = Field(default_factory=ResourceProduction)
    consumption: PrimaryResourceAmounts = Field(default_factory=PrimaryResourceAmounts)
    objective_production: ResourceProduction | None = Field(default=None, exclude=True)
    # Tick-internal like objective_production: the seconds each resource actually spent empty inside the window,
    # so deprivation charges dry time rather than the whole window. Excluded from the wire.
    dry_seconds: dict[str, int] = Field(default_factory=dict, exclude=True)


class VaultRead(VaultBase):
    id: UUID
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON
    resource_warnings: list[ResourceLevelWarning] = Field(default_factory=list)
    scenario_key: str | None = None


class UnassignResponse(BaseModel):
    """Response after unassigning all dwellers."""

    unassigned_count: int


class DwellerAssignmentItem(BaseModel):
    """Individual dweller-to-room assignment result."""

    dweller_id: str
    room_id: str
    room_name: str


class AutoAssignResponse(BaseModel):
    """Response after auto-assigning dwellers to rooms."""

    assigned_count: int
    eligible_count: int
    assignments: list[DwellerAssignmentItem]


class MedicalTransferRequest(BaseModel):
    """Request schema for medical supply transfer."""

    dweller_id: UUID
    stimpaks: int = Field(default=0, ge=0, le=15)
    radaways: int = Field(default=0, ge=0, le=15)

    @model_validator(mode="after")
    def check_at_least_one_item(self) -> Self:
        if self.stimpaks == 0 and self.radaways == 0:
            raise ValueError("At least one item (stimpaks or radaways) must be provided")
        return self


class MedicalTransferResponse(BaseModel):
    """Response schema for medical supply transfer."""

    vault_stimpaks: int
    vault_radaways: int
    dweller_stimpaks: int
    dweller_radaways: int


class MedicalDistributionResponse(BaseModel):
    """Response schema for the one-shot recovery treatment of irradiated dwellers."""

    dwellers_treated: int
    radaways_used: int
    stimpaks_used: int
    vault_radaways: int
    vault_stimpacks: int


class VaultReadWithUser(VaultRead):
    user_id: UUID


class VaultReadWithNumbers(VaultRead):
    # Required on purpose: a default of "online" would let a future read path that
    # forgets to populate it silently claim a paused vault is producing.
    runtime_state: Literal["online", "paused"]
    paused_at: UTCDateTimeJSON | None = None
    room_count: int
    dweller_count: int
    # Dead but revivable: they keep their bed, so occupied beds = dweller_count + this.
    awaiting_revival_count: int
    stimpack: int
    radaway: int


@optional()
class VaultUpdate(VaultBase):
    @model_validator(mode="after")
    def _reject_vault_mode_change(self) -> Self:
        if self.vault_mode is not None:
            raise ValueError("vault_mode is immutable and cannot be changed after creation")
        return self


class VaultUpdateRequest(SQLModel):
    """The only vault fields a player may write.

    Economy columns (caps, power/food/water and their maxima, storage, population cap) and
    happiness are server-derived: rejected via extra="forbid" rather than silently dropped.
    Economy writes are admin-only through `PUT /vaults/{id}/resources`; system callers use
    VaultUpdate internally.
    """

    continuous_training: bool | None = None

    model_config = SQLModelConfig(extra="forbid")
