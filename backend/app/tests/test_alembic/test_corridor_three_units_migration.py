"""Corridor widening: only free, on-grid legacy slots grow to three units."""

from app.tests.test_alembic._support import bind_op, load_migration, sqlite_db

ROOM_DDL = (
    "CREATE TABLE room (id TEXT PRIMARY KEY, vault_id TEXT, name TEXT, size INTEGER, size_min INTEGER, "
    "size_max INTEGER, coordinate_x INTEGER, coordinate_y INTEGER)"
)
ROWS = [
    # id, vault, name, size, size_min, size_max, x, y
    ("free", "a", "Corridor", 1, 1, 1, 7, 1),
    ("null-size", "a", " corridor ", None, 1, 1, 10, 1),
    ("last-slot", "a", "Corridor", 1, 1, 1, 25, 1),
    ("off-grid", "a", "Corridor", 1, 1, 1, 26, 2),
    ("blocked", "a", "Corridor", 1, 1, 1, 7, 3),
    ("blocker", "a", "Diner", 3, 3, 9, 9, 3),
    ("covered", "a", "Corridor", 1, 1, 1, 9, 4),
    ("merged-left", "a", "Diner", 9, 3, 9, 1, 4),
    ("pair-left", "a", "Corridor", 1, 1, 1, 7, 5),
    ("pair-right", "a", "Corridor", 1, 1, 1, 8, 5),
    ("unplaced", "a", "Corridor", 1, 1, 1, None, None),
    ("elevator", "a", "Elevator", 1, 1, 1, 6, 1),
    ("other-vault", "b", "Diner", 3, 3, 9, 7, 1),
]


def test_widens_only_free_on_grid_legacy_corridors_and_is_idempotent() -> None:
    migration = load_migration("d0e1f2a3b4c8", "corridor_three_units")
    with sqlite_db(ROOM_DDL) as connection:
        for row in ROWS:
            connection.exec_driver_sql("INSERT INTO room VALUES (?, ?, ?, ?, ?, ?, ?, ?)", row)
        bind_op(migration, connection)

        def footprints() -> dict[str, tuple[int | None, int, int]]:
            result = connection.exec_driver_sql("SELECT id, size, size_min, size_max FROM room")
            return {row[0]: tuple(row[1:]) for row in result}

        before = footprints()
        migration.upgrade()
        after = footprints()

        widened = {room_id for room_id in after if after[room_id] != before[room_id]}
        assert widened == {"free", "null-size", "last-slot", "pair-right"}
        assert {after[room_id] for room_id in widened} == {(3, 3, 3)}

        migration.upgrade()
        assert footprints() == after
        migration.downgrade()
        assert footprints() == after
