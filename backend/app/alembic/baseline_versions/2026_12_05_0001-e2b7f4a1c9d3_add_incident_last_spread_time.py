"""Add the per-spread escalation clock to incidents.

``last_spread_time`` restarts the spread window when an incident grows, so escalation runs
once per ``duration`` instead of once per 2s round. NULL is correct for every existing row:
no incident has spread yet under the new clock, so its first window starts at ``start_time``,
which is exactly the pre-spread behaviour. Metadata-only in PostgreSQL.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e2b7f4a1c9d3"
down_revision: str | None = "a3f7d2c9e5b1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("incident", sa.Column("last_spread_time", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("incident", "last_spread_time")
