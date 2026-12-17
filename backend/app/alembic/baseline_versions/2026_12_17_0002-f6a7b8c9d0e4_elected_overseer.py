"""self-governed vaults: the last ballot and its announcements

Revision ID: f6a7b8c9d0e4
Revises: e5f6a7b8c9d3
Create Date: 2026-12-17 18:00:00.000000

Vaults 99 and 66 keep their last vote in ``vault.overseer_ballot``. NULL is correct for every existing vault
(none runs these scenarios), so there is no backfill. Enum labels are added by hand.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e4"
down_revision: str | Sequence[str] | None = "e5f6a7b8c9d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("vault", sa.Column("overseer_ballot", sa.JSON(), nullable=True))
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'OVERSEER_ELECTED'")
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'ASSEMBLY_RULED'")


def downgrade() -> None:
    """Drop the column; the enum label stays because PostgreSQL cannot drop an enum value."""
    op.drop_column("vault", "overseer_ballot")
