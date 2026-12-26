from typing import Any
from uuid import UUID

from sqlalchemy import JSON, Column
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field

from app.models.base import BaseUUIDModel, TimeStampMixin


class BugReport(BaseUUIDModel, TimeStampMixin, table=True):
    __tablename__ = "bug_report"

    kind: str = Field(max_length=8)
    user_id: UUID | None = Field(default=None, foreign_key="user.id", ondelete="SET NULL")
    status: str = Field(default="new", max_length=16)
    fingerprint: str = Field(unique=True, max_length=64)
    occurrences: int = 1
    description: str
    context: dict[str, Any] = Field(sa_column=Column(JSON().with_variant(JSONB, "postgresql"), nullable=False))
    traceback: str | None = None
    triage: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON().with_variant(JSONB, "postgresql")))
