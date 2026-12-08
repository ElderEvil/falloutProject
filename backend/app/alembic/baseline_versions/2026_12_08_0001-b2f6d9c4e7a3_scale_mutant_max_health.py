"""Scale stored max health for super mutants and behemoths.

Revision ID: b2f6d9c4e7a3
Revises: a7d3e9c2b4f1
Create Date: 2026-12-08 00:00:00.000000

Health is now a property of the body a race/state carries: a super mutant holds
1.5x the human curve and a behemoth 2.5x (absolute, not stacked). New rows get the
scaled value from generation and leveling, so this only rewrites rows already
stored at the flat human curve. It scales the stored value rather than recomputing
it from ``level``, so a template that deliberately supplied its own max health
keeps its shape; rounding is half-up, like ``app.utils.dwellers.round_health``.

``health`` is scaled by the same factor, so a full-health mutant stays full and a wounded
one keeps its proportion; the clamp only catches rounding that lands a point over the
new maximum.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b2f6d9c4e7a3"
down_revision: str | None = "a7d3e9c2b4f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Rescale stored health and max health for super mutants by their race/state body multiplier."""
    body = "CASE WHEN visual_attributes->>'state_of_being' = 'behemoth' THEN 2.5 ELSE 1.5 END"
    op.execute(
        sa.text(
            f"""
            UPDATE dweller
            SET max_health = ROUND(max_health * {body})::int,
                health = ROUND(health * {body})::int
            WHERE visual_attributes->>'race' = 'super_mutant'
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE dweller
            SET health = LEAST(health, max_health)
            WHERE visual_attributes->>'race' = 'super_mutant'
              AND health > max_health
            """
        )
    )


def downgrade() -> None:
    """No-op: the flat-curve value each row held before the backfill was not recorded.

    Rows created after this revision already carry a scaled body, and the game keeps
    scaling health as a dweller levels, so there is no honest way to tell a migrated
    row from a native one. Rolling the schema back only means new rows again start at
    the flat human curve; every stored ``max_health`` is left untouched.
    """
