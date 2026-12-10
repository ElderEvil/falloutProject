"""Carry the sub-point part of a happiness drift the int column cannot hold.

Revision ID: c4e1a7b93d20
Revises: b2f6d9c4e7a3
Create Date: 2026-12-09 00:00:00.000000

A tick moves happiness by a share of the gap to its target (0.05 at defaults), and the column is an
integer: a dweller five points short gained 0.25 a tick and truncated every one, so it sat below a
positive target forever. ``happiness_remainder`` keeps that fraction between ticks and is added back
on the next one.

Additive with a server default, so pods still running the previous image insert and update rows
without naming it; nothing reads it until the new image is live.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c4e1a7b93d20"
down_revision: str | None = "b2f6d9c4e7a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the dormant sub-point carry as zero for every existing dweller."""
    op.add_column(
        "dweller",
        sa.Column("happiness_remainder", sa.Float(), nullable=False, server_default=sa.text("0")),
    )


def downgrade() -> None:
    """Drop the carry: it never exceeded one point, and the int is the persisted happiness."""
    op.drop_column("dweller", "happiness_remainder")
