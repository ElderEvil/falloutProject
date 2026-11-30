"""Fragment tests for the resource-room output backfill (5d1c8a4b7e92).

The migration only reads and writes plain columns (``name``, ``output``, ``size``,
``size_min``, ``tier``), so a SQLite table stands in for PostgreSQL: `LOWER` and `TRIM`
behave identically for these ASCII names.
"""

import sqlalchemy as sa

from app.tests.test_alembic._support import BASELINE_VERSIONS, bind_op, load_migration, sqlite_db

REVISION = "5d1c8a4b7e92"
MIGRATION = load_migration(REVISION, "resource_room_output_migration", BASELINE_VERSIONS)

ROOM_DDL = (
    "CREATE TABLE room ("
    "id INTEGER PRIMARY KEY, "
    "name TEXT NOT NULL, "
    "output INTEGER, "
    "size INTEGER, "
    "size_min INTEGER NOT NULL, "
    "tier INTEGER NOT NULL)"
)


def _seed(db: sa.Connection, rows: list[tuple[str, int | None, int | None, int, int]]) -> None:
    for identifier, (name, output, size, size_min, tier) in enumerate(rows, start=1):
        db.execute(
            sa.text(
                "INSERT INTO room (id, name, output, size, size_min, tier) "
                "VALUES (:id, :name, :output, :size, :size_min, :tier)"
            ),
            {"id": identifier, "name": name, "output": output, "size": size, "size_min": size_min, "tier": tier},
        )


def _outputs(db: sa.Connection) -> dict[int, int | None]:
    return {row[0]: row[1] for row in db.execute(sa.text("SELECT id, output FROM room"))}


def test_upgrade_matches_padded_and_mixed_case_names() -> None:
    """A row stored as ' Garden ' must match the canonical 'Garden' predicate."""
    migration = MIGRATION
    rows: list[tuple[str, int | None, int | None, int, int]] = [
        # Padded and mixed case, still at the default: both predicates must find these.
        (" Garden ", 0, 4, 2, 1),
        (" nuclear REACTOR ", None, None, 1, 1),
        ("  NUKA-COLA BOTTLER  ", 0, 3, 1, 2),
        # Canonical spelling keeps working after the normalisation.
        ("Water purification", None, 2, 2, 3),
        # A room outside the backfill's scope is never touched, even at zero output.
        ("Living quarters", 0, 2, 2, 1),
    ]
    with sqlite_db(ROOM_DDL) as db:
        _seed(db, rows)
        bind_op(migration, db)
        migration.upgrade()
        outputs = _outputs(db)

    # Four times the base producer: eight per segment at (tier plus four), less eight.
    assert outputs[1] == 8 * 4 * (1 + 4) - 8
    assert outputs[2] == 8 * 1 * (1 + 4) - 8
    # Twice the base producer: four per segment at (tier plus four), less four.
    assert outputs[3] == 4 * 3 * (2 + 4) - 4
    assert outputs[4] == 8 * 2 * (3 + 4) - 8
    assert outputs[5] == 0


def test_upgrade_leaves_non_default_output_alone() -> None:
    """Only rows still at the shipped default are recomputed; a real output survives."""
    migration = MIGRATION
    rows: list[tuple[str, int | None, int | None, int, int]] = [
        ("Garden", 30, 4, 2, 1),
        ("Nuka-Cola bottler", 12, 3, 1, 2),
        ("Nuclear reactor", 0, 1, 1, 1),
    ]
    with sqlite_db(ROOM_DDL) as db:
        _seed(db, rows)
        bind_op(migration, db)
        migration.upgrade()
        outputs = _outputs(db)

    assert outputs[1] == 30
    assert outputs[2] == 12
    # The guard is selective, not a blanket skip.
    assert outputs[3] == 8 * 1 * (1 + 4) - 8


def test_downgrade_leaves_every_output_unchanged() -> None:
    """downgrade() is a no-op: it cannot know which values the backfill wrote."""
    migration = MIGRATION
    rows: list[tuple[str, int | None, int | None, int, int]] = [
        ("Garden", None, 4, 2, 1),
        ("Nuclear reactor", 0, 1, 1, 1),
        # Padded spelling: the old downgrade matched names literally, this one must not run at all.
        (" Garden ", 0, 4, 2, 1),
        # A room built after deployment with a legitimate output of its own.
        ("Water purification", 77, 2, 2, 3),
        ("Living quarters", 0, 2, 2, 1),
    ]
    with sqlite_db(ROOM_DDL) as db:
        _seed(db, rows)
        bind_op(migration, db)
        migration.upgrade()
        after_upgrade = _outputs(db)
        migration.downgrade()
        after_downgrade = _outputs(db)

    assert after_downgrade == after_upgrade
    # And unchanged from what upgrade produced: the backfilled values are kept.
    assert after_downgrade[1] == 8 * 4 * (1 + 4) - 8
    assert after_downgrade[3] == 8 * 4 * (1 + 4) - 8
    assert after_downgrade[4] == 77
