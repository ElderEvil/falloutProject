"""Wire models for the Envoy Terminal: signals, filings and the effective knobs."""

import base64
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.core.enums import DiplomaticFilingKind, DiplomaticFilingStatus, VaultRelationStatus
from app.utils.serialize_types import OptionalUTCDateTimeJSON, UTCDateTimeJSON


class EnvoySignalRead(BaseModel):
    """One live vault on the atlas with this vault's relation to it."""

    vault_id: UUID
    number: int
    owner_username: str
    status: VaultRelationStatus
    standing: int
    distance: float | None = Field(
        default=None, description="Registry units between vault slots; null when this vault has no slot"
    )
    can_hail: bool = Field(description="In radio range, not locked, and still unmet")
    incoming_hail: bool = Field(description="A hail from that vault is waiting for an answer")
    trade_locked: bool = Field(description="A Trading Post purchase from that vault would be refused")
    upkeep_per_day: int = Field(description="Caps this vault pays each whole day for the current status")
    met_at: OptionalUTCDateTimeJSON = None
    locked_until: OptionalUTCDateTimeJSON = None
    status_since: OptionalUTCDateTimeJSON = None
    war_days: int | None = Field(default=None, description="Whole days at WAR; null unless at war")
    fatigue_reached: bool = Field(default=False, description="True once the war outlasts the fatigue clock")
    ceasefire_until: OptionalUTCDateTimeJSON = None
    last_activity: OptionalUTCDateTimeJSON = Field(
        default=None, description="Last filing either side sent or answered; null when never in touch"
    )


class EnvoyFilingRead(BaseModel):
    """One filing with its terms and answer."""

    filing_id: UUID
    kind: DiplomaticFilingKind
    status: DiplomaticFilingStatus
    from_vault_id: UUID
    to_vault_id: UUID
    terms: dict[str, Any]
    incoming: bool = Field(description="True when this vault is the recipient")
    created_at: OptionalUTCDateTimeJSON = None
    expires_at: UTCDateTimeJSON
    responded_at: OptionalUTCDateTimeJSON = None


Code = Annotated[str, Field(pattern="^[A-F0-9]{12}$")]


class RadioCode(BaseModel):
    code: Code


class RadioContact(BaseModel):
    vault_id: UUID
    number: int
    owner_username: str


class EnvoyHailCreate(BaseModel):
    """Request contact in range or with a private invitation."""

    radio_code: Code | None = None

    target_vault_id: UUID


class EnvoyFilingRespond(BaseModel):
    """Answer a filing: accepted opens the standoff, refused locks the line."""

    accept: bool


class EnvoyTreatyCreate(BaseModel):
    """Offer one rung of the ladder; the recipient's answer moves the pair."""

    target_vault_id: UUID
    kind: DiplomaticFilingKind


class EnvoyDeclareWar(BaseModel):
    """A declaration is an act, not an offer: nobody answers it."""

    target_vault_id: UUID


class EnvoyRelationRead(BaseModel):
    """The pair row a declaration returns: the new status and the clock it started."""

    vault_id: UUID
    status: VaultRelationStatus
    standing: int
    status_since: OptionalUTCDateTimeJSON = None
    war_started_at: OptionalUTCDateTimeJSON = None
    ceasefire_until: OptionalUTCDateTimeJSON = None


class EnvoyConfigRead(BaseModel):
    """The effective diplomacy knobs, so the terminal renders the server's actual rule."""

    enabled: bool
    trade_gate: Literal["standoff", "accord", "compact"]
    hail_radius: float
    filing_ttl_hours: int
    refusal_lock_hours: int
    repropose_hours: int
    ceasefire_days: int
    war_upkeep_per_level: int
    footing_penalty_pct: int
    fatigue_start_days: int
    fatigue_ramp_days: int
    arbitration_day: int
    accord_upkeep: int
    compact_upkeep: int
    unjust_war_multiplier: int
    stake_pct: int
    stake_min: int
    stake_max: int
    raid_duration_minutes: int
    raid_party_max: int
    raid_fallback_guard_max: int
    raid_loot_pct: int
    raid_loot_min: int
    raid_loot_max: int
    raid_item_name: str
    raid_base_xp: int
    raid_win_xp: int


class HolotapeAudio(BaseModel):
    """Unsigned 8-bit mono samples at 12 kHz. No uploaded file headers or codecs."""

    pcm: str = Field(min_length=4000, max_length=240000)

    @field_validator("pcm")
    @classmethod
    def validate_samples(cls, value: str) -> str:
        if not 3000 <= len(base64.b64decode(value, validate=True)) <= 180000:
            raise ValueError("Record between a quarter second and 15 seconds.")
        return value


class HolotapeCreate(HolotapeAudio):
    target_vault_id: UUID


class HolotapeRead(HolotapeAudio):
    id: UUID
    sender: str
    from_vault_id: UUID
    from_number: int
    recorded_at: UTCDateTimeJSON
