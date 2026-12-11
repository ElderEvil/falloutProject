"""drop the caps rewards the official quests never paid

Revision ID: e3f4a5b6c7d8
Revises: d2e3f4a5b6c7
Create Date: 2026-12-11 20:15:00.000000

The quest seeder reconciles rewards it finds but never deletes ones removed from the JSON, so
a shipped vault kept paying caps on these nine quests after the data dropped them. Completion
still grants every stored reward.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e3f4a5b6c7d8"
down_revision: str | Sequence[str] | None = "d2e3f4a5b6c7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Quests the official reward tables list with items only; our import had invented a caps line.
CAPS_FREE = [
    "A Poorly Thought-Out Plan",
    "Queen of the Deathclaws!",
    "Too Good to be True",
    "Welcome to Paradise",
    "With Friends Like These",
    "Robot Retrieval",
    "The Secret of (REDACTED)",
    "Divide and Conquer",
    "Death and Denial",
]


def upgrade() -> None:
    connection = op.get_bind()
    connection.execute(
        sa.text(
            "DELETE FROM questreward AS reward USING quest "
            "WHERE reward.quest_id = quest.id "
            "AND reward.reward_type = 'CAPS' "
            "AND quest.title = ANY(:titles)"
        ),
        {"titles": CAPS_FREE},
    )


def downgrade() -> None:
    # No-op by design: re-creating the invented caps rewards would re-introduce the income the
    # band pass and the wiki audit removed.
    pass
