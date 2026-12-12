"""Wire models for war raids."""

from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from app.core.enums import RaidStatus
from app.utils.serialize_types import OptionalUTCDateTimeJSON, UTCDateTimeJSON


class RaidCreate(BaseModel):
    """Send a party against a belligerent; the server freezes the defence and the loot."""

    target_vault_id: UUID
    dweller_ids: list[UUID] = Field(min_length=1, max_length=3, description="1-3 adult raiders")


class RaidRead(BaseModel):
    """One raid as one participant sees it; the other side's roster is never exposed."""

    raid_id: UUID
    attacker_vault_id: UUID
    defender_vault_id: UUID
    target_vault_id: UUID
    target_number: int
    target_name: str
    incoming: bool
    status: RaidStatus
    resolves_at: UTCDateTimeJSON
    outcome: str | None = None
    loot_caps: int = 0
    loot_item: str | None = None
    # Who carried the item home; only a survival win has one.
    loot_carrier: str | None = None
    casualties: list[str] = []
    journal: list[dict[str, Any]] | None = None
    created_at: OptionalUTCDateTimeJSON = None
    resolved_at: OptionalUTCDateTimeJSON = None
