from datetime import datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy import event, inspect
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, Relationship, SQLModel

from app.core.enums import (
    ADULT_AGE_GROUPS,
    AWAY_STATUSES,
    AgeGroupEnum,
    AvailabilityEnum,
    ContentProvenanceEnum,
    DeathCauseEnum,
    DwellerStatusEnum,
    GenderEnum,
    LifecycleEnum,
    RarityEnum,
    SPECIALEnum,
    WeaponSubtypeEnum,
    WeaponTypeEnum,
)
from app.models.base import BaseUUIDModel, SoftDeleteMixin, SPECIALModel, TimeStampMixin
from app.options.pet_modifiers import pet_modifiers_for
from app.utils.dweller_assets import is_default_dweller_image, resolve_dweller_image_urls
from app.utils.happiness import split_happiness
from app.utils.types import UTCDateTime
from app.utils.weapon_naming import family_key

BIO_MAX_CHARS = 2_048

if TYPE_CHECKING:
    from app.models.notification import Notification
    from app.models.outfit import Outfit
    from app.models.pet import Pet
    from app.models.room import Room
    from app.models.team import TeamMember
    from app.models.training import Training
    from app.models.vault import Vault
    from app.models.weapon import Weapon


class DwellerBaseWithoutStats(SQLModel):
    first_name: str = Field(min_length=2, max_length=32)
    last_name: str | None = Field(default=None, max_length=32)
    age_group: AgeGroupEnum = Field(default=AgeGroupEnum.ADULT)
    birth_date: datetime | None = Field(sa_type=UTCDateTime, default=None)
    gender: GenderEnum = Field()
    rarity: RarityEnum = Field()

    @property
    def is_mature(self) -> bool:
        """Adult or elder — children and teens can't take combat assignments."""
        return self.age_group in ADULT_AGE_GROUPS

    @property
    def display_name(self) -> str:
        """Full display name, tolerating a missing last name."""
        return f"{self.first_name} {self.last_name or ''}".strip()

    bio: str | None = Field(default=None, max_length=BIO_MAX_CHARS)
    bio_entries: list[dict[str, Any]] = Field(default_factory=list, sa_column=sa.Column(JSONB, nullable=False))
    image_url: str | None = Field(default=None, max_length=255)
    thumbnail_url: str | None = Field(default=None, max_length=255)

    # Trading Post: sale proceeds already collected; sold dwellers stay on the market for others but can no longer be
    # sold again by the original vault.
    is_traded: bool = Field(default=False)

    level: int = Field(default=1, ge=1, le=50)
    experience: int = Field(default=0, ge=0)
    max_health: int = Field(default=50, ge=1, le=1_500)  # ge=1: an elder's decline can reach the elder floor
    health: int = Field(default=50, ge=0, le=1_500)
    radiation: int = Field(default=0, ge=0, le=1_500)  # saturates at max_health
    happiness: int = Field(default=50, ge=0, le=100)
    # The sub-point part of a drift the int above cannot hold; added back on the next tick.
    happiness_remainder: float = Field(
        default=0.0, ge=0.0, lt=1.0, sa_column=sa.Column(sa.Float, nullable=False, server_default=sa.text("0"))
    )

    @property
    def effective_happiness(self) -> float:
        """The persisted int plus the sub-point carry the next tick must see."""
        return self.happiness + self.happiness_remainder

    def set_happiness(self, value: float) -> None:
        """Persist an effective value; the split clamps to the tick's floor/ceiling and drops a bound's carry."""
        self.happiness, self.happiness_remainder = split_happiness(value)

    @property
    def effective_max_health(self) -> int:
        """Maximum health available after radiation damage."""
        return max(1, self.max_health + pet_modifiers_for(self).max_health - self.radiation)

    stimpack: int = Field(default=0, ge=0, le=15)
    radaway: int = Field(default=0, ge=0, le=15)

    status: DwellerStatusEnum = Field(default=DwellerStatusEnum.IDLE, index=True)

    @property
    def is_in_vault(self) -> bool:
        """Whether the dweller's travel status places them inside the vault."""
        return self.status not in AWAY_STATUSES

    # Exit requests: a dweller in despair asks to leave once they have been unhappy long enough; the ask is resolved
    # by granting or refusing it, or withdrawn when their mood recovers.
    exit_requested_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    despair_since: datetime | None = Field(sa_type=UTCDateTime, default=None)

    is_dead: bool = Field(default=False)
    death_timestamp: datetime | None = Field(sa_type=UTCDateTime, default=None)
    death_cause: DeathCauseEnum | None = Field(default=None)
    is_permanently_dead: bool = Field(default=False)
    epitaph: str | None = Field(default=None, max_length=255)


class DwellerBase(DwellerBaseWithoutStats, SPECIALModel):
    def __str__(self):
        return f"{self.first_name} {self.last_name}"

    @property
    def current_level_xp(self) -> int:
        """Calculate total XP required for current level."""
        from app.utils.leveling import calculate_xp_required

        return calculate_xp_required(self.level)

    @property
    def next_level_xp(self) -> int:
        """Calculate total XP required for next level."""
        from app.core.game_config import game_config
        from app.utils.leveling import calculate_xp_required

        if self.level >= game_config.leveling.max_level:
            return self.current_level_xp  # Already at max

        return calculate_xp_required(self.level + 1)

    @property
    def xp_progress_percentage(self) -> float:
        """Calculate progress to next level as percentage (0-100)."""
        from app.core.game_config import game_config

        if self.level >= game_config.leveling.max_level:
            return 100.0

        current_xp_in_level = self.experience - self.current_level_xp
        xp_required_for_level = self.next_level_xp - self.current_level_xp

        if xp_required_for_level <= 0:
            return 0.0

        return min(100.0, (current_xp_in_level / xp_required_for_level) * 100)


class Dweller(BaseUUIDModel, DwellerBase, TimeStampMixin, SoftDeleteMixin, table=True):
    __table_args__ = (
        sa.Index(
            "uq_dweller_active_apprentice_room",
            "room_id",
            unique=True,
            postgresql_where=sa.text("apprentice_started_at IS NOT NULL AND is_deleted = false"),
            sqlite_where=sa.text("apprentice_started_at IS NOT NULL AND is_deleted = false"),
        ),
    )

    vault_id: UUID | None = Field(default=None, foreign_key="vault.id", ondelete="CASCADE", index=True)
    # When another vault's explorer met this fallen dweller in the wasteland (issue 1906); NULL until then.
    fallen_met_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    vault: "Vault" = Relationship(
        back_populates="dwellers", sa_relationship_kwargs={"foreign_keys": "Dweller.vault_id"}
    )

    room_id: UUID | None = Field(default=None, foreign_key="room.id", nullable=True, ondelete="SET NULL", index=True)
    room: "Room" = Relationship(
        back_populates="dwellers",
        sa_relationship_kwargs={"foreign_keys": "Dweller.room_id"},
    )

    # Kept off the non-table base so read/write schemas can narrow this type
    # (e.g. template load-time identity validation) without an inherited override.
    visual_attributes: dict | None = Field(default=None, sa_column=sa.Column(JSONB))

    # Derived from vaultcollectible claims; cleared on death and cross-vault recycling.
    collectible_bonus: dict[str, int] | None = Field(default=None, sa_column=sa.Column(JSONB))
    # The finder's permanent magazine boon: {"key", "stat", "amount"}, no clock and no expiry. A
    # magazine is a one-time find, so this is written once on the read that claims it.
    magazine_boon: dict | None = Field(default=None, sa_column=sa.Column(JSONB))

    # Youth apprenticeship in a production room.
    apprentice_stat: SPECIALEnum | None = Field(default=None)
    apprentice_started_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    apprentice_stat_gains: dict[str, int] = Field(
        default_factory=dict,
        sa_column=sa.Column(sa.JSON, nullable=False, server_default=sa.text("'{}'")),
    )

    # Canonical state; NULL = not yet classified (legacy readers fall back to the flags below).
    lifecycle: LifecycleEnum | None = Field(default=None, index=True)
    availability: AvailabilityEnum | None = Field(default=None, index=True)

    # Provenance stays separate from the active vault_id (the single membership authority).
    previous_vault_id: UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("vault.id", ondelete="SET NULL"), nullable=True),
    )
    content_provenance: ContentProvenanceEnum | None = Field(
        default=None,
        sa_column=sa.Column(sa.String(16), nullable=True),
    )
    sharing_consent: bool | None = Field(default=None)

    departed_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    departure_eligible_at: datetime | None = Field(sa_type=UTCDateTime, default=None)

    def restore(self):
        """Restore the dweller and clear any trade state."""
        super().restore()
        self.is_traded = False

    partner_id: UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("dweller.id", ondelete="SET NULL"), nullable=True),
    )
    parent_1_id: UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("dweller.id", ondelete="SET NULL"), nullable=True),
    )
    parent_2_id: UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("dweller.id", ondelete="SET NULL"), nullable=True),
    )

    weapon: "Weapon" = Relationship(back_populates="dweller", cascade_delete=True)
    outfit: "Outfit" = Relationship(back_populates="dweller", cascade_delete=True)
    pet: "Pet" = Relationship(back_populates="dweller", cascade_delete=True)

    @property
    def pet_loaded(self) -> "Pet | None":
        """The equipped pet if already loaded, else None (never triggers lazy IO)."""
        return self.__dict__.get("pet")

    @property
    def is_pregnant(self) -> bool:
        """Whether the roster query attached an active pregnancy to this dweller."""
        return bool(self.__dict__.get("_is_pregnant", False))

    @property
    def outfit_name(self) -> str | None:
        """The equipped outfit name if already loaded, else None (never triggers lazy IO)."""
        outfit = self.__dict__.get("outfit")
        return outfit.name if outfit is not None else None

    @property
    def weapon_type(self) -> WeaponTypeEnum | None:
        weapon = self.__dict__.get("weapon")
        return weapon.weapon_type if weapon is not None else None

    @property
    def weapon_subtype(self) -> WeaponSubtypeEnum | None:
        weapon = self.__dict__.get("weapon")
        return weapon.weapon_subtype if weapon is not None else None

    @property
    def weapon_family(self) -> str | None:
        weapon = self.__dict__.get("weapon")
        return family_key(weapon.name) if weapon is not None else None

    @property
    def combat_power(self) -> float:
        from app.utils.combat import combat_power as _combat_power

        return float(_combat_power(self))

    trainings: list["Training"] = Relationship(back_populates="dweller", cascade_delete=True)

    sent_notifications: list["Notification"] = Relationship(
        back_populates="from_dweller",
        sa_relationship_kwargs={"foreign_keys": "[Notification.from_dweller_id]"},
    )
    team_memberships: list["TeamMember"] = Relationship(
        back_populates="dweller",
        sa_relationship_kwargs={"cascade": "all"},
    )


@event.listens_for(Dweller, "before_insert")
def _apply_default_dweller_portrait(_mapper: object, _connection: object, target: Dweller) -> None:
    target.image_url, target.thumbnail_url = resolve_dweller_image_urls(target)


@event.listens_for(Dweller, "before_update")
def _refresh_default_dweller_portrait(_mapper: object, _connection: object, target: Dweller) -> None:
    state = inspect(target)
    if state is None:
        return
    identity_changed = (
        state.attrs.visual_attributes.history.has_changes()
        or state.attrs.gender.history.has_changes()
        or state.attrs.age_group.history.has_changes()
    )
    if not identity_changed:
        return
    custom_art = (target.image_url and not is_default_dweller_image(target.image_url)) or (
        target.thumbnail_url and not is_default_dweller_image(target.thumbnail_url)
    )
    if custom_art:
        return
    target.image_url = None
    target.thumbnail_url = None
    target.image_url, target.thumbnail_url = resolve_dweller_image_urls(target)
