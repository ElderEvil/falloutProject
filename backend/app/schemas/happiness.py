"""Pydantic schemas for happiness-related responses."""

from enum import StrEnum

from pydantic import BaseModel, Field


class HappinessModifierItem(BaseModel):
    """Individual happiness modifier with name and value."""

    name: str
    value: float


class HappinessModifiersResponse(BaseModel):
    """Detailed breakdown of happiness modifiers for a dweller."""

    current_happiness: int
    positive: list[HappinessModifierItem]
    negative: list[HappinessModifierItem]
    # Contentment-target mode only: where the dweller settles and how fast, so the panel can explain it.
    target: float | None = None
    drift_per_tick: float | None = None


class HappinessReasonCode(StrEnum):
    """Reason codes for happiness changes from chat interactions."""

    CHAT_POSITIVE = "chat_positive"
    CHAT_NEUTRAL = "chat_neutral"
    CHAT_NEGATIVE = "chat_negative"


class HappinessImpact(BaseModel):
    """Happiness impact of a chat interaction: delta plus reason."""

    delta: int = Field(
        ...,
        ge=-10,
        le=10,
        description="Happiness change applied to dweller (-10 to +10)",
    )
    reason_code: HappinessReasonCode = Field(
        ...,
        description="Machine-readable reason code for the happiness change",
    )
    reason_text: str = Field(
        ...,
        max_length=200,
        description="Human-readable explanation of why happiness changed",
    )
    happiness_after: int = Field(
        ...,
        ge=0,
        le=100,
        description="Dweller's happiness value after applying the delta (clamped 0-100)",
    )
