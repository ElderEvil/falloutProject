"""Add the nullable Overseer seat to vaults.

One nullable FK and its index; no enum. ON DELETE SET NULL lets a seated dweller be
hard-deleted without clearing the seat first; a dead holder is vacancy the read path
derives. Metadata-only in PostgreSQL.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d5b7c1e4a2f9"
down_revision: str | None = "c8a4e2f6b1d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Batch mode: direct ALTER on PostgreSQL, copy-and-move on SQLite (no ALTER ADD CONSTRAINT).
    with op.batch_alter_table("vault") as batch_op:
        batch_op.add_column(sa.Column("overseer_id", sa.Uuid(), nullable=True))
        batch_op.create_foreign_key(
            "vault_overseer_id_fkey", "dweller", ["overseer_id"], ["id"], ondelete="SET NULL"
        )
    op.create_index(op.f("ix_vault_overseer_id"), "vault", ["overseer_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_vault_overseer_id"), table_name="vault")
    with op.batch_alter_table("vault") as batch_op:
        batch_op.drop_constraint("vault_overseer_id_fkey", type_="foreignkey")
        batch_op.drop_column("overseer_id")
