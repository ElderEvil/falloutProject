"""Pydantic schemas for radio recruitment system."""

from pydantic import Field
from sqlmodel import SQLModel

from app.schemas.dweller import DwellerCreateCommonOverride, DwellerRead


class RadioStatsRead(SQLModel):
    """Radio recruitment statistics."""

    has_radio: bool
    recruitment_rate: float  # Per minute
    rate_per_hour: float
    estimated_hours_per_recruit: float
    radio_rooms_count: int
    manual_cost_caps: int
    radio_mode: str
    radio_happiness_bonus: float = Field(
        default=0.0,
        description="Effective per-minute happiness top-up rate at zero happiness; each dweller's share fades toward the contentment floor",
    )
    raid_risk_per_hour: float = Field(
        default=0.0,
        description="Raider-attack chance per hour from a staffed recruitment broadcast; 0 otherwise",
    )
    rare_chance: float = Field(
        default=0.0,
        description="Chance a fresh recruit is RARE, from the best staffed studio tier; 0 without a radio",
    )
    legendary_chance: float = Field(
        default=0.0,
        description="Chance a fresh recruit is LEGENDARY, from the best staffed studio tier; 0 without a radio",
    )
    studio_tier: int = Field(
        default=0,
        description="Best staffed studio tier the odds were read from; 0 when the vault has no radio",
    )


class ManualRecruitRequest(SQLModel):
    """Request to manually recruit a dweller for caps."""

    override: DwellerCreateCommonOverride | None = Field(
        default=None, description="Optional overrides for the recruited dweller attributes"
    )


class RecruitmentResponse(SQLModel):
    """Response after recruiting a dweller."""

    dweller: DwellerRead
    message: str
    caps_spent: int | None = Field(default=None, description="Caps spent if manual recruitment")
    recycled: bool = Field(default=False, description="True if the recruit was restored from a soft-deleted dweller")
