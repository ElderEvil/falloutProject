"""Fragment tests for the super-mutant body backfill (b2f6d9c4e7a3).

The migration reads ``visual_attributes`` through the JSON ``->>`` operator, which SQLite
supports on a text column, and otherwise touches only plain integer columns. The statements
avoid PostgreSQL-only spellings (``::int``, ``LEAST``) so this test exercises the same SQL
that ships: ``CAST(... AS integer)`` and a ``CASE`` clamp are spelled out on purpose.
"""

import json

import sqlalchemy as sa

from app.tests.test_alembic._support import BASELINE_VERSIONS, bind_op, load_migration, sqlite_db

REVISION = "b2f6d9c4e7a3"
MIGRATION = load_migration(REVISION, "mutant_body_backfill_migration", BASELINE_VERSIONS)

DWELLER_DDL = (
    "CREATE TABLE dweller ("
    "id INTEGER PRIMARY KEY, "
    "level INTEGER NOT NULL, "
    "max_health INTEGER NOT NULL, "
    "health INTEGER NOT NULL, "
    "visual_attributes TEXT)"
)


def _seed(db: sa.Connection, rows: list[tuple[str, int, int, dict | None]]) -> dict[str, int]:
    ids: dict[str, int] = {}
    for identifier, (label, level, max_health, attributes) in enumerate(rows, start=1):
        health = max_health if label.endswith(":full") else max_health // 2
        db.execute(
            sa.text(
                "INSERT INTO dweller (id, level, max_health, health, visual_attributes) "
                "VALUES (:id, :level, :max_health, :health, :attributes)"
            ),
            {
                "id": identifier,
                "level": level,
                "max_health": max_health,
                "health": health,
                "attributes": json.dumps(attributes) if attributes is not None else None,
            },
        )
        ids[label] = identifier
    return ids


def _health(db: sa.Connection, dweller_id: int) -> tuple[int, int]:
    max_health, health = db.execute(
        sa.text("SELECT max_health, health FROM dweller WHERE id = :id"), {"id": dweller_id}
    ).one()
    return int(max_health), int(health)


def test_scales_mutants_on_the_curve_and_leaves_everything_else() -> None:
    rows: list[tuple[str, int, int, dict | None]] = [
        ("mutant", 1, 100, {"race": "super_mutant", "state_of_being": "average"}),
        ("mutant:full", 50, 345, {"race": "super_mutant", "state_of_being": "mild"}),
        ("behemoth", 1, 100, {"race": "super_mutant", "state_of_being": "behemoth"}),
        # A curated template that supplied its own numbers is not on the curve and keeps them.
        ("curated", 1, 120, {"race": "super_mutant", "state_of_being": "behemoth"}),
        ("human", 1, 100, {"race": "human"}),
        ("untyped", 1, 100, None),
    ]
    with sqlite_db(DWELLER_DDL) as db:
        ids = _seed(db, rows)
        bind_op(MIGRATION, db)
        MIGRATION.upgrade()

        assert _health(db, ids["mutant"]) == (150, 75)
        assert _health(db, ids["mutant:full"]) == (518, 518)
        assert _health(db, ids["behemoth"]) == (250, 125)
        assert _health(db, ids["curated"]) == (120, 60)
        assert _health(db, ids["human"]) == (100, 50)
        assert _health(db, ids["untyped"]) == (100, 50)


def test_a_wounded_mutant_keeps_its_proportion_not_a_heal() -> None:
    """Health is scaled with the body: 60 of 145 becomes 90 of 218, not a free top-up."""
    with sqlite_db(DWELLER_DDL) as db:
        db.execute(
            sa.text(
                "INSERT INTO dweller (id, level, max_health, health, visual_attributes) "
                "VALUES (1, 10, 145, 60, :attributes)"
            ),
            {"attributes": json.dumps({"race": "super_mutant", "state_of_being": "average"})},
        )
        bind_op(MIGRATION, db)
        MIGRATION.upgrade()

        assert _health(db, 1) == (218, 90)


def test_running_the_upgrade_twice_does_not_scale_twice() -> None:
    """The documented downgrade-then-upgrade workflow must not compound the multiplier."""
    with sqlite_db(DWELLER_DDL) as db:
        ids = _seed(db, [("behemoth", 1, 100, {"race": "super_mutant", "state_of_being": "behemoth"})])
        bind_op(MIGRATION, db)
        MIGRATION.upgrade()
        assert _health(db, ids["behemoth"]) == (250, 125)

        MIGRATION.upgrade()
        assert _health(db, ids["behemoth"]) == (250, 125)


def test_health_never_exceeds_max_after_the_backfill() -> None:
    with sqlite_db(DWELLER_DDL) as db:
        # Health above the maximum is invalid data; the clamp still leaves a honest pair.
        db.execute(
            sa.text(
                "INSERT INTO dweller (id, level, max_health, health, visual_attributes) "
                "VALUES (1, 1, 100, 130, :attributes)"
            ),
            {"attributes": json.dumps({"race": "super_mutant", "state_of_being": "average"})},
        )
        bind_op(MIGRATION, db)
        MIGRATION.upgrade()

        max_health, health = _health(db, 1)
        assert (max_health, health) == (150, 150)
