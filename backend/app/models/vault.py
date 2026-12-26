from datetime import datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID

from pydantic import field_serializer
from sqlalchemy import JSON, Column, String
from sqlmodel import Field, Relationship, SQLModel

from app.core.enums import VaultModeEnum
from app.models.base import BaseUUIDModel, SoftDeleteMixin, TimeStampMixin
from app.models.broadcast import Broadcast
from app.models.vault_objective import VaultObjectiveProgressLink
from app.models.vault_quest import (
    VaultQuestCompletionLink,
)
from app.utils.serialize import serialize_optional_utc_datetime
from app.utils.types import UTCDateTime

if TYPE_CHECKING:
    from app.models.dweller import Dweller
    from app.models.objective import Objective
    from app.models.quest import Quest
    from app.models.room import Room
    from app.models.storage import Storage
    from app.models.team import Team
    from app.models.user import User


class VaultBase(SQLModel):
    number: int = Field(index=True, gt=0, lt=1_000)
    bottle_caps: int = Field(default=1_000, ge=0, lt=1_000_000)
    happiness: int = Field(default=50, ge=0, le=100)

    power: int = Field(1, ge=0, le=10_000)
    power_max: int = Field(0, ge=0, le=10_000)
    food: int = Field(1, ge=0, le=10_000)
    food_max: int = Field(0, ge=0, le=10_000)
    water: int = Field(1, ge=0, le=10_000)
    water_max: int = Field(0, ge=0, le=10_000)
    # Medical supplies moved to Storage model - stimpack/radaway live in storage table

    population_max: int | None = Field(default=0, ge=0, le=200, nullable=True)

    # Radio settings
    # Store as string in database to avoid enum type issues
    # The baseline column is nullable, so rows predating the setting must serialise.
    radio_mode: str | None = Field(default="recruitment", sa_column=Column(String(50), nullable=True))

    # String column, not a PG enum, mirroring radio_mode: avoids the enum-type/migration trap.
    vault_mode: str = Field(
        default=VaultModeEnum.STANDARD.value,
        sa_column=Column(String(50), nullable=False),
        description="Difficulty mode chosen at creation; immutable thereafter",
    )

    # Incident control (e.g. a test playground vault)
    incidents_disabled: bool = Field(default=False, description="Suppresses incident spawns and processing")

    continuous_training: bool = Field(
        default=False, description="Repeat training rounds until each dweller reaches their training goal (default 10)"
    )

    def __str__(self):
        return f"Vault {self.number:03}"


class Vault(BaseUUIDModel, VaultBase, TimeStampMixin, SoftDeleteMixin, table=True):
    user_id: UUID = Field(default=None, foreign_key="user.id", index=True)
    # The Overseer seat. Deleting the holder nulls the chair (FK SET NULL); a dead or
    # soft-deleted holder is vacancy the read path derives.
    overseer_id: UUID | None = Field(
        default=None, foreign_key="dweller.id", ondelete="SET NULL", nullable=True, index=True
    )
    scenario_key: str | None = Field(default=None, max_length=64, exclude=True)
    last_exit_request_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    arena_morale_awarded_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    #: A raided vault is immune to further raids until this deadline; the atlas draws the shield.
    shielded_until: datetime | None = Field(sa_type=UTCDateTime, default=None)
    #: Vault 99's last election or Vault 66's last assembly; NULL until the first vote and elsewhere.
    overseer_ballot: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    #: The Overseer's latest order (key, issuer, time); NULL until the first one is given.
    overseer_order: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON, nullable=True))

    @field_serializer(
        "created_at",
        "updated_at",
        "deleted_at",
        "last_exit_request_at",
        "arena_morale_awarded_at",
        when_used="json",
        check_fields=False,
    )
    def _serialize_datetimes(self, value: datetime | None) -> str | None:
        return serialize_optional_utc_datetime(value)

    user: "User" = Relationship(back_populates="vaults")

    dwellers: list["Dweller"] = Relationship(
        back_populates="vault", cascade_delete=True, sa_relationship_kwargs={"foreign_keys": "Dweller.vault_id"}
    )
    rooms: list["Room"] = Relationship(back_populates="vault", cascade_delete=True)
    storage: "Storage" = Relationship(back_populates="vault", cascade_delete=True)

    quests: list["Quest"] = Relationship(
        back_populates="vaults",
        link_model=VaultQuestCompletionLink,
    )

    objectives: list["Objective"] = Relationship(
        back_populates="vaults",
        link_model=VaultObjectiveProgressLink,
    )
    teams: list["Team"] = Relationship(
        back_populates="vault",
        sa_relationship_kwargs={"cascade": "all"},
    )
    broadcasts: list["Broadcast"] = Relationship(
        back_populates="vault",
        cascade_delete=True,
    )
