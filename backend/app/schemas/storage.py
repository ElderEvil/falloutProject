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


class GearCapacityRead(BaseModel):
    """Vault-wide supply and demand behind the plan; counts cover the whole vault."""

    weapons_spare: int = Field(..., ge=0, description="Unassigned weapons in the vault")
    weapons_unarmed: int = Field(..., ge=0, description="Eligible dwellers with no weapon")
    outfits_spare: int = Field(..., ge=0, description="Unassigned outfits in the vault")
    outfits_without: int = Field(..., ge=0, description="Eligible dwellers with no outfit")

    model_config = {"from_attributes": True}


class WeaponPlanRead(BaseModel):
    """One spare weapon and the dweller the plan gives it to."""

    item_id: UUID
    item_name: str
    dweller_id: UUID
    dweller_name: str
    dweller_level: int
    gain_label: str = Field(..., description="Human-readable gain, e.g. '+16.5 damage'")
    gain_value: float

    model_config = {"from_attributes": True}


class OutfitPlanRead(BaseModel):
    """One spare outfit and the dweller the plan gives it to, plus the room its bonus serves."""

    item_id: UUID
    item_name: str
    dweller_id: UUID
    dweller_name: str
    dweller_level: int
    room_name: str | None = Field(default=None, description="Room the bonus was measured in; null without a room")
    room_tier: int | None = Field(default=None, description="Tier of that room; null without a room")
    gain_label: str = Field(..., description="Human-readable gain, e.g. '+2 STR' or '+3 SPECIAL'")
    gain_value: float

    model_config = {"from_attributes": True}


class GearPlanResponse(BaseModel):
    """Vault-scoped gear plan: whole-vault capacity counts plus one row per armed or dressed dweller.

    Weapons and outfits are allocated independently, so each list is capped on its own and
    the two are never sorted against each other — their gains are in different units.
    """

    capacity: GearCapacityRead
    weapons: list[WeaponPlanRead] = Field(default_factory=list)
    outfits: list[OutfitPlanRead] = Field(default_factory=list)

    model_config = {"from_attributes": True}
