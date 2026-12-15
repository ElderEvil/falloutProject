"""add the voice_line column to the social event journal

Revision ID: b2c3d4e5f6a0
Revises: a1b2c3d4e5f6
Create Date: 2026-12-14 12:00:00.000000

Tier 3 of the ambient social ladder: a nullable LLM-voiced line per journal
transition, filled asynchronously by a dramatiq actor and gated behind
SOCIAL_VOICE_LINES_ENABLED. A plain nullable Text column adds no UTC producer
and no table, so the UTC inventory and single-head checks are untouched; the
read mapper surfaces it as ``ambient_line`` only when present.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b2c3d4e5f6a0"
down_revision: str | Sequence[str] | None = "a1b2c3d4e5f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("social_event", sa.Column("voice_line", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("social_event", "voice_line")
