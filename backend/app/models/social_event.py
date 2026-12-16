"""Social event journal: the last thing that passed between a pair of dwellers.

Tier 1 of the ambient social ladder. Tier 0 derives an ambient kind from the affinity tick and
returns nothing the moment a pair stops sharing a room; this table keeps the transitions so the
read path can answer "what last passed between them" for a pair that is apart.

Rows are edge-triggered: written when a pair's ambient kind *changes*, never once per tick. A
1440-row-per-pair-per-day journal is not worth persisting; a transition is.
"""

from uuid import UUID

import sqlalchemy as sa
from sqlmodel import Field, SQLModel

from app.models.base import BaseUUIDModel, TimeStampMixin


class SocialEventBase(SQLModel):
    vault_id: UUID = Field(foreign_key="vault.id", index=True, ondelete="CASCADE")
    dweller_1_id: UUID = Field(foreign_key="dweller.id", index=True, ondelete="CASCADE")
    dweller_2_id: UUID = Field(foreign_key="dweller.id", index=True, ondelete="CASCADE")
    # The kind the pair moved *to*; nullable because moving to "nothing" is a transition too.
    kind: str | None = Field(default=None, sa_column=sa.Column(sa.String(16), nullable=True))
    delta: int = Field(default=0)
    affinity_after: int = Field(default=0)
    # Where they were when it happened, or None if they were apart.
    room_id: UUID | None = Field(default=None, foreign_key="room.id", ondelete="SET NULL", index=True)
    # Optional LLM-voiced line for this transition; null until the async actor fills it.
    voice_line: str | None = Field(default=None, sa_column=sa.Column(sa.Text(), nullable=True))


class SocialEvent(BaseUUIDModel, SocialEventBase, TimeStampMixin, table=True):
    """One recorded transition of a pair's ambient social state."""

    __tablename__ = "social_event"
    __table_args__ = (
        # The only read shape: the newest event per pair for one vault.
        sa.Index(
            "ix_social_event_pair_recent",
            "vault_id",
            "dweller_1_id",
            "dweller_2_id",
            sa.text("created_at DESC"),
        ),
    )
