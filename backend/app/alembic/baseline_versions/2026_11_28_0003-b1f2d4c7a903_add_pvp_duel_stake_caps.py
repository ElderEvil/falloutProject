"""add stake escrow to pvpduel

Revision ID: b1f2d4c7a903
Revises: a9d3b7c1e5f2
Create Date: 2026-11-28 00:03:00.000000

Slice 2b of the Envoy Terminal (docs/plans/2026-11-28-vault-diplomacy.md): a duel posted
at WAR may carry a stake, escrowed from each side as it joins and settled to the winner on
resolution.

* ``stake_caps`` — caps each side escrowed; ``0`` is an exhibition duel, which is the
  behaviour every existing row already has, so the column needs no backfill.
* ``stake_settled_at`` — when the pot left escrow: paid to the winner on accept, returned to
  the challenger on expiry. One marker covers both, and a NULL on a stake row means the caps
  are still held, so lazy settlement can run on every read without paying twice.

``server_default="0"`` keeps the migration safe on a table with live rows: PostgreSQL fills
existing rows during the ALTER, and the ORM default keeps new inserts explicit.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b1f2d4c7a903"
down_revision: str | Sequence[str] | None = "a9d3b7c1e5f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("pvpduel", sa.Column("stake_caps", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("pvpduel", sa.Column("stake_settled_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    # Escrow exists only in these columns: dropping them while a stake is still held would delete
    # caps from a vault's balance with no record that it is owed them.
    held = op.get_bind().execute(
        sa.text("SELECT count(*) FROM pvpduel WHERE stake_caps > 0 AND stake_settled_at IS NULL")
    )
    outstanding = held.scalar_one()
    if outstanding:
        raise RuntimeError(
            f"{outstanding} staked duel(s) still hold escrow; settle or expire them before downgrading"
        )
    op.drop_column("pvpduel", "stake_settled_at")
    op.drop_column("pvpduel", "stake_caps")
