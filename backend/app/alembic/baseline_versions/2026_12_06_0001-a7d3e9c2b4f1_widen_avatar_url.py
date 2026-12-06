"""Widen ``userprofile.avatar_url`` to 2048 characters.

Imported avatars are stored in RustFS and referenced by signed CDN URLs, which exceed the
old 255-character limit; a truncated URL returns 404 instead of rendering. The column is
already varchar, so this is a metadata-only change in PostgreSQL. The downgrade cannot
represent longer values — clear imported avatars before rolling back.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a7d3e9c2b4f1"
down_revision: str | None = "e2b7f4a1c9d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        "userprofile",
        "avatar_url",
        existing_type=sa.String(length=255),
        type_=sa.String(length=2048),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        "userprofile",
        "avatar_url",
        existing_type=sa.String(length=2048),
        type_=sa.String(length=255),
        existing_nullable=True,
    )
