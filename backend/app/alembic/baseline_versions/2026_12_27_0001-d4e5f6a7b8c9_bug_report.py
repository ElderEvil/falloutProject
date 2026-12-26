"""Store deduplicated player reports and unhandled API exceptions."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "d4e5f6a7b8c9"
down_revision = "f2a3b4c5d6e0"


def upgrade() -> None:
    op.create_table(
        "bug_report",
        sa.Column("id", sa.Uuid(), primary_key=True, index=True),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("user.id", ondelete="SET NULL")),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("fingerprint", sa.String(64), unique=True, nullable=False),
        sa.Column("occurrences", sa.Integer(), nullable=False),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column("context", JSONB(), nullable=False),
        sa.Column("traceback", sa.String()),
        sa.Column("triage", JSONB()),
    )


def downgrade() -> None:
    op.drop_table("bug_report")
