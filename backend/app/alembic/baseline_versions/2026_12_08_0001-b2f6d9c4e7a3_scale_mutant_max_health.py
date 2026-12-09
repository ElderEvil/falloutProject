"""Scale super mutant and behemoth health by the body multiplier they should have had.

Revision ID: b2f6d9c4e7a3
Revises: a7d3e9c2b4f1
Create Date: 2026-12-08 00:00:00.000000

Health is now a property of the body a race/state carries: a super mutant holds
1.5x the human curve and a behemoth 2.5x (absolute, not stacked). New rows get the
scaled value from generation and leveling, so this only rewrites rows still sitting
on the flat human curve.

Follows the repository backfill rule: match only rows still at the default, so running
``upgrade`` twice is a no-op and a row that already carries a template-supplied max
health keeps its shape. ``health`` is scaled by the same factor, so a full-health
mutant stays full and a wounded one keeps its proportion; the clamp only catches
rounding that lands a point over the new maximum. Rounding is half-up, like
``app.utils.dwellers.round_health``.

The curve constants are frozen here on purpose: a migration must not follow a config
knob that might be tuned later.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b2f6d9c4e7a3"
down_revision: str | None = "a7d3e9c2b4f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_MUTANT = "visual_attributes->>'race' = 'super_mutant'"
# The flat human curve every dweller used before this revision: 100 at level 1, plus 5 a level.
_AT_HUMAN_CURVE = "max_health = 100 + (level - 1) * 5"
_BODY = "CASE WHEN visual_attributes->>'state_of_being' = 'behemoth' THEN 2.5 ELSE 1.5 END"


def upgrade() -> None:
    """Rescale health and max health for mutants still on the human curve."""
    op.execute(
        sa.text(
            f"""
            UPDATE dweller
            SET max_health = CAST(ROUND(max_health * {_BODY}) AS integer),
                health = CAST(ROUND(health * {_BODY}) AS integer)
            WHERE {_MUTANT}
              AND {_AT_HUMAN_CURVE}
            """
        )
    )
    op.execute(
        sa.text(
            f"""
            UPDATE dweller
            SET health = CASE WHEN health > max_health THEN max_health ELSE health END
            WHERE {_MUTANT}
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
