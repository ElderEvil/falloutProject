"""add war raids

Revision ID: c3e5f7a9b1d2
Revises: b1f2d4c7a903
Create Date: 2026-11-28 00:04:00.000000

A war raid freezes both sides at launch and settles once. Status is VARCHAR, so there is no
PostgreSQL enum migration. Loot is recorded as quoted (snapshot), taken (defender debit) and
credited (attacker deposit): a caps ceiling or a spend between launch and settlement can make
the three differ, and the result must say which happened.
"""

from collections.abc import Sequence

import sqlalchemy as sa
import sqlmodel
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3e5f7a9b1d2"
down_revision: str | Sequence[str] | None = "b1f2d4c7a903"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TYPE dwellerstatusenum ADD VALUE IF NOT EXISTS 'RAIDING'")
    op.create_table(
        "raid",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("attacker_vault_id", sa.Uuid(), nullable=False),
        sa.Column("defender_vault_id", sa.Uuid(), nullable=False),
        sa.Column("status", sqlmodel.sql.sqltypes.AutoString(length=20), nullable=False),
        sa.Column("attacker_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("defender_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("defender_room_id", sa.Uuid(), nullable=True),
        sa.Column("loot_quoted", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("loot_taken", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("loot_credited", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("loot_item_name", sqlmodel.sql.sqltypes.AutoString(length=80), nullable=True),
        sa.Column("item_granted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("outcome", sqlmodel.sql.sqltypes.AutoString(length=20), nullable=True),
        sa.Column("journal", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("casualties", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("rules_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolves_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["attacker_vault_id"], ["vault.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["defender_vault_id"], ["vault.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["defender_room_id"], ["room.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_raid_id"), "raid", ["id"], unique=False)
    op.create_index(op.f("ix_raid_attacker_vault_id"), "raid", ["attacker_vault_id"], unique=False)
    op.create_index(op.f("ix_raid_defender_vault_id"), "raid", ["defender_vault_id"], unique=False)
    op.create_index("ix_raid_status_resolves_at", "raid", ["status", "resolves_at"], unique=False)


def downgrade() -> None:
    # PostgreSQL cannot drop an enum value; RAIDING is left in place (documented no-op).
    op.drop_index("ix_raid_status_resolves_at", table_name="raid")
    op.drop_index(op.f("ix_raid_defender_vault_id"), table_name="raid")
    op.drop_index(op.f("ix_raid_attacker_vault_id"), table_name="raid")
    op.drop_index(op.f("ix_raid_id"), table_name="raid")
    op.drop_table("raid")
