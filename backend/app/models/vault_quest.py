from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.utils.time import utcnow
from app.utils.types import UTCDateTime


class VaultQuestCompletionLink(SQLModel, table=True):
    vault_id: UUID = Field(foreign_key="vault.id", primary_key=True)
    quest_id: UUID = Field(foreign_key="quest.id", primary_key=True)
    is_completed: bool = Field(default=False)
    is_reward_ready: bool = Field(default=False)
    is_visible: bool = Field(default=False)
    started_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    duration_minutes: int | None = Field(default=None)

    # Return leg: set when the finished party starts travelling home; NULL means
    # the party is not travelling (either still questing or already home).
    return_started_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    return_completes_at: datetime | None = Field(sa_type=UTCDateTime, default=None)

    # Completion details: stamped when the player claims the rewards. NULL means
    # the quest has not been claimed yet; granted_rewards records what was settled.
    completed_at: datetime | None = Field(sa_type=UTCDateTime, default=None)
    granted_rewards: list[dict[str, Any]] | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))
    # Danger snapshot taken at start; NULL means a legacy or non-combat quest (no band resolution).
    encounter_snapshot: dict[str, Any] | None = Field(default=None, sa_column=sa.Column(JSONB, nullable=True))

    def is_returning(self) -> bool:
        """Whether the party is on the way home and has not arrived yet."""
        return self.return_completes_at is not None and not self.is_reward_ready and not self.is_completed

    def return_time_remaining_seconds(self) -> int:
        """Seconds until the party arrives home; 0 unless travelling."""
        if not self.is_returning() or self.return_completes_at is None:
            return 0
        return max(0, int((self.return_completes_at - utcnow()).total_seconds()))

    def start_return(self, return_minutes: int) -> None:
        """Begin the trip home, arriving in ``return_minutes``."""
        now = utcnow()
        self.return_started_at = now
        self.return_completes_at = now + timedelta(minutes=return_minutes)
