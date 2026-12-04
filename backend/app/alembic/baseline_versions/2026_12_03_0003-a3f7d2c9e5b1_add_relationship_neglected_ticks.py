"""Add the unruled-tick counter behind the petition deadline.

One non-negative int on ``relationship``, defaulted so live rows start with a clean
slate: 0 means the pair is not being ignored. Metadata-only in PostgreSQL.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a3f7d2c9e5b1"
down_revision: str | None = "d5b7c1e4a2f9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # server_default fills existing rows; dropped straight after so the column matches the model.
    op.add_column("relationship", sa.Column("neglected_ticks", sa.Integer(), nullable=False, server_default="0"))
    op.alter_column("relationship", "neglected_ticks", server_default=None)


def downgrade() -> None:
    op.drop_column("relationship", "neglected_ticks")
