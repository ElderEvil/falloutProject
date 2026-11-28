"""Cross-vault war raids: frozen parties, one settlement, loot and real casualties."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy import Index
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field

from app.core.enums import RaidStatus
from app.models.base import BaseUUIDModel
from app.utils.time import utcnow
from app.utils.types import UTCDateTime


class Raid(BaseUUIDModel, table=True):
    """A war raid in flight; status is VARCHAR-backed, so no PostgreSQL enum migration."""

    __tablename__ = "raid"

    __table_args__ = (Index("ix_raid_status_resolves_at", "status", "resolves_at"),)

    attacker_vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    defender_vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    status: RaidStatus = Field(
        default=RaidStatus.TRAVELLING,
        sa_column=sa.Column(sa.String(20), nullable=False, default=RaidStatus.TRAVELLING.value),
    )
    attacker_snapshot: dict[str, Any] = Field(sa_column=sa.Column(JSONB, nullable=False))
    defender_snapshot: dict[str, Any] = Field(sa_column=sa.Column(JSONB, nullable=False))
    defender_room_id: UUID | None = Field(default=None, foreign_key="room.id", ondelete="SET NULL")
    loot_quoted: int = Field(default=0, ge=0)
    loot_taken: int = Field(default=0, ge=0)
    loot_credited: int = Field(default=0, ge=0)
    loot_item_name: str | None = Field(default=None, max_length=80)
    item_granted: bool = Field(default=False)
    outcome: str | None = Field(default=None, max_length=20)
    journal: list[dict[str, Any]] | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))
    casualties: dict[str, list[str]] | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))
    rules_version: int = Field(default=1, ge=1)
    created_at: datetime = Field(sa_type=UTCDateTime, default_factory=utcnow)
    resolves_at: datetime = Field(sa_type=UTCDateTime)
    resolved_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
