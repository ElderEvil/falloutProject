"""Storage schemas for API responses."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.item import ItemRead
from app.schemas.junk import JunkRead
from app.schemas.outfit import OutfitRead
from app.schemas.pet import PetRead
from app.schemas.weapon import WeaponRead


class StorageSpaceResponse(BaseModel):
    """Storage space information response."""

    used_space: int = Field(..., ge=0, description="Current number of items in storage")
    max_space: int = Field(..., ge=0, description="Maximum storage capacity")
    available_space: int = Field(..., ge=0, description="Available space for new items")
    utilization_pct: float = Field(
        ...,
        ge=0,
        description="Storage utilization percentage; exceeds 100 when items outnumber slots",
    )
    stimpack: int = Field(default=0, ge=0, description="Current stimpaks in vault storage")
    radaway: int = Field(default=0, ge=0, description="Current radaways in vault storage")

    model_config = {"from_attributes": True}


class StorageItemsResponse(BaseModel):
    """Storage items response with all item types."""

    weapons: list[WeaponRead] = Field(default_factory=list, description="Weapons in storage")
    outfits: list[OutfitRead] = Field(default_factory=list, description="Outfits in storage")
    junk: list[JunkRead] = Field(default_factory=list, description="Junk items in storage")
    items: list[ItemRead] = Field(default_factory=list, description="Generic items in storage")
    pets: list[PetRead] = Field(default_factory=list, description="Pets in storage")

    model_config = {"from_attributes": True}


class StorageMaintenanceRead(BaseModel):
    """Vault-wide protection from storage-room staffing; chance is per trial interval."""

    enabled: bool
    worker_count: int
    total_endurance: float
    protection_pct: float
    mode: Literal["disabled", "rusting", "stable", "improving"]
    hourly_chance: float
    trial_interval_seconds: int


class GearSuggestionRead(BaseModel):
    """One unassigned item and the dweller who would benefit most from equipping it."""

    item_id: UUID
    kind: Literal["weapon", "outfit"]
    item_name: str
    dweller_id: UUID
    dweller_name: str
    gain_label: str = Field(..., description="Human-readable gain, e.g. '+18 damage' or '+2 STR'")
    gain_value: float

    model_config = {"from_attributes": True}


class GearSuggestionsResponse(BaseModel):
    """Vault-scoped gear suggestions.

    ``count`` is every unassigned item that would improve someone; ``suggestions``
    is the sorted, capped list the client expands.
    """

    count: int = Field(..., ge=0, description="Unassigned items that would improve someone")
    suggestions: list[GearSuggestionRead] = Field(default_factory=list)
