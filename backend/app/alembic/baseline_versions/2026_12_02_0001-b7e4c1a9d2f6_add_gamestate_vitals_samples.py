"""Add vault vitals sample series to game state.

The empty list is correct for existing rows: prior versions sampled no vitals,
so there is no historical series to backfill.
"""

import sqlalchemy as sa
from alembic import op

revision: str = "b7e4c1a9d2f6"
down_revision: str | None = "5d1c8a4b7e92"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column("gamestate", sa.Column("vitals_samples", sa.JSON(), nullable=False, server_default="[]"))


def downgrade() -> None:
    op.drop_column("gamestate", "vitals_samples")
