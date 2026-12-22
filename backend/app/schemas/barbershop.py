"""Barbershop appearance-change schemas."""

from typing import Literal
from uuid import UUID

from pydantic import Field
from sqlmodel import SQLModel
from sqlmodel.main import SQLModelConfig

from app.schemas.dweller import DwellerReadFull


class BarbershopStatus(SQLModel):
    """Availability, fee, and preset swatches for a vault's Barbershop."""

    room_id: UUID | None = None
    built: bool
    staffed: bool
    fee: int
    skin_fee: int
    hair_fee: int
    dye_surcharge: int
    vault_caps: int
    skin_tones: list[str]
    hair_colors: list[str]


class BarbershopChangeRequest(SQLModel):
    """A requested skin-tone / hair-color change."""

    skin_tone: str = Field(min_length=1, max_length=32)
    hair_color: str = Field(min_length=1, max_length=32)

    tint_hair: bool | None = None
    hair_cut: Literal["none", "spikes", "mohawk", "flat", "bearded"] | None = None

    model_config = SQLModelConfig(extra="forbid")


class BarbershopChangeResponse(SQLModel):
    """Result of a Barbershop appearance change."""

    dweller: DwellerReadFull
    portrait_updated: bool
    fee: int
    remaining_caps: int
