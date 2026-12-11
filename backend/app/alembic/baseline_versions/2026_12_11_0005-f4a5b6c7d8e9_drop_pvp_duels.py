"""drop the retired exhibition-duel table

Revision ID: f4a5b6c7d8e9
Revises: e3f4a5b6c7d8
Create Date: 2026-12-11 21:10:00.000000

Duels duplicated the raid engine without a world consequence, so the product keeps one PvP loop:
raids. The flag never shipped, so the table is expected to be empty; IF EXISTS keeps fresh
databases (whose frozen baseline still creates it) and shipped ones on the same path.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "f4a5b6c7d8e9"
down_revision: str | Sequence[str] | None = "e3f4a5b6c7d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("DROP TABLE IF EXISTS pvpduel")


def downgrade() -> None:
    # No-op by design: recreating an empty table would advertise a feature that no longer has
    # endpoints, a model or a UI. Recovering the code is a git revert, not a schema rollback.
    pass
