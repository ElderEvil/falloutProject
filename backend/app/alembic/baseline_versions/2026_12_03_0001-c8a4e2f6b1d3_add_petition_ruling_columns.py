"""Add petition ruling state to relationships and the PETITION_OPENED notification type.

A petition is derived from the worst eligible tension pair, so the only stored state is the
last ruling: ``last_ruled_at`` enforces the cooldown and ``last_ruling`` records which option
was chosen. NULL is correct for every existing row — no pair has been ruled. The adds are
metadata-only in PostgreSQL.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c8a4e2f6b1d3"
down_revision: str | None = "b7e4c1a9d2f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("relationship", sa.Column("last_ruled_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("relationship", sa.Column("last_ruling", sa.String(length=16), nullable=True))
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'PETITION_OPENED'")


def downgrade() -> None:
    op.drop_column("relationship", "last_ruling")
    op.drop_column("relationship", "last_ruled_at")
    # PostgreSQL cannot drop a single enum value; a documented no-op like every add-a-value revision.
