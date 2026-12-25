"""Vault population summary: who lives in the vault, counted per dimension."""

from pydantic import BaseModel, Field


class PopulationBucket(BaseModel):
    """One slice of a dimension, never omitted so the legend order is stable."""

    key: str = Field(description="Enum value, or 'unknown' when the record predates it.")
    count: int = Field(ge=0)


class PopulationSummary(BaseModel):
    """Living dwellers of one vault, sliced by the dimensions the roster filters use."""

    total: int = Field(ge=0)
    capacity: int = Field(ge=0)
    awaiting_revival: int = Field(ge=0, description="Dead but revivable dwellers, who keep their bed.")
    by_age_group: list[PopulationBucket]
    by_gender: list[PopulationBucket]
    by_race: list[PopulationBucket]
    by_rarity: list[PopulationBucket]
    by_status: list[PopulationBucket]
