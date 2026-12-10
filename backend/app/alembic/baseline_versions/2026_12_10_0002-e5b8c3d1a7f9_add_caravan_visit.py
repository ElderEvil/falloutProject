"""Create the visiting caravan's window table.

Revision ID: e5b8c3d1a7f9
Revises: d7a2f5c8e1b4
Create Date: 2026-12-10 00:01:00.000000

The visiting caravan arrives on a derived schedule, but what it brought and what has sold must
survive the request that first read it, so the window is persisted. One row per
``(vault_id, window_start)``: the unique key is what makes the shelf a single object when two
requests open the page at once. Stock and sold are portable JSON (the shape is a small list and a
name->count map), so no JSONB column type is needed.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "e5b8c3d1a7f9"
down_revision: str | None = "d7a2f5c8e1b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create ``caravanvisit`` with its window key and vault index."""
    op.create_table(
        "caravanvisit",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("vault_id", sa.Uuid(), nullable=False),
        sa.Column("merchant_id", sa.String(length=32), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("window_end", sa.DateTime(timezone=True), nullable=False),
        sa.Column("stock", sa.JSON(), nullable=False),
        sa.Column("sold", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["vault_id"], ["vault.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("vault_id", "window_start", name="uq_caravan_visit_window"),
    )
    op.create_index(op.f("ix_caravanvisit_id"), "caravanvisit", ["id"], unique=False)
    op.create_index(op.f("ix_caravanvisit_vault_id"), "caravanvisit", ["vault_id"], unique=False)


def downgrade() -> None:
    """Drop the window; a re-create starts every visit's shelf fresh."""
    op.drop_index(op.f("ix_caravanvisit_vault_id"), table_name="caravanvisit")
    op.drop_index(op.f("ix_caravanvisit_id"), table_name="caravanvisit")
    op.drop_table("caravanvisit")
