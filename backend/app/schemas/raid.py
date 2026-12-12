"""Wire models for war raids."""

from uuid import UUID

from pydantic import BaseModel, Field

from app.core.enums import RaidStatus
from app.schemas.dweller import DwellerHealthRead
from app.utils.serialize_types import OptionalUTCDateTimeJSON, UTCDateTimeJSON


class RaidCreate(BaseModel):
    """Send a party against a belligerent; the server freezes the defence and the loot."""

    target_vault_id: UUID
    dweller_ids: list[UUID] = Field(min_length=1, max_length=3, description="1-3 adult raiders")


class RaidGuardRead(BaseModel):
    dweller_id: UUID
    name: str
    power: float


class RaidDefenceRead(BaseModel):
    """The guard detail a new raid would face at this instant."""

    room_name: str | None
    guards: list[RaidGuardRead]
    total_power: float


class RaidJournalEntry(BaseModel):
    """One line of the stored fight: a hit, the loot hand-off, or the outcome.

    Every line shares one shape so the wire type is declared once; `kind` says which
    fields carry meaning. Ids stay strings because snapshots froze them as strings.
    """

    kind: str
    round_seq: int = 1
    side: str | None = None
    damage: int = 0
    actor: str | None = None
    actor_id: str | None = None
    target: str | None = None
    target_id: str | None = None
    carrier: str | None = None
    message: str = ""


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
    xp_per_survivor: int = 0
    loot_item: str | None = None
    # Who carried the item home; only a survival win has one.
    loot_carrier: str | None = None
    casualties: list[str] = []
    # Live, viewer-only health for participants hit in this fight. The casualty record stays frozen.
    injured: list[DwellerHealthRead] = Field(default_factory=list)
    journal: list[RaidJournalEntry] | None = None
    created_at: OptionalUTCDateTimeJSON = None
    resolved_at: OptionalUTCDateTimeJSON = None


class RaidReconRead(BaseModel):
    """Public strength bracket only. The upper bound is exclusive."""

    band: str
    min_power: float | None
    max_power_exclusive: float | None
