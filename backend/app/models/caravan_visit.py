"""The visiting caravan's window: the shelf it froze on arrival and what has sold.

A visit cannot be derived like the settlement rotation. The stock has to survive a retried
request and the sales have to be remembered, so the row owns both and the unique
``(vault_id, window_start)`` makes the window a single object.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

import sqlalchemy as sa
from sqlmodel import Field

from app.models.base import BaseUUIDModel
from app.utils.time import utcnow
from app.utils.types import UTCDateTime


class CaravanVisit(BaseUUIDModel, table=True):
    """One trader's stay at one vault: the frozen stock and the ``{item_name: qty}`` sold."""

    __tablename__ = "caravanvisit"

    vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    merchant_id: str = Field(max_length=32)
    window_start: datetime = Field(sa_type=UTCDateTime)
    window_end: datetime = Field(sa_type=UTCDateTime)
    # Portable JSON, not JSONB: the shelf is a small list and SQLite tests read it too.
    stock: list[dict[str, Any]] = Field(default_factory=list, sa_column=sa.Column(sa.JSON, nullable=False))
    sold: dict[str, int] = Field(default_factory=dict, sa_column=sa.Column(sa.JSON, nullable=False))
    created_at: datetime = Field(sa_type=UTCDateTime, default_factory=utcnow)

    __table_args__ = (sa.UniqueConstraint("vault_id", "window_start", name="uq_caravan_visit_window"),)
