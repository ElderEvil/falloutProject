"""Barbershop release: its staff become free, everyone else keeps their place."""

import uuid

from app.tests.test_alembic._support import bind_op, load_migration, sqlite_db

DDL = (
    "CREATE TABLE room (id CHAR(32) PRIMARY KEY, name TEXT, vault_id CHAR(32))",
    "CREATE TABLE vault (id CHAR(32) PRIMARY KEY, user_id CHAR(32))",
    "CREATE TABLE dweller (id CHAR(32) PRIMARY KEY, room_id CHAR(32), first_name TEXT, is_deleted BOOLEAN, status TEXT)",
    (
        "CREATE TABLE notification (id CHAR(32) PRIMARY KEY, user_id CHAR(32), vault_id CHAR(32), notification_type TEXT, "
        "priority TEXT, title TEXT, message TEXT, is_read BOOLEAN, is_dismissed BOOLEAN, created_at TEXT)"
    ),
)


def test_releases_barbershop_staff_with_one_notice_per_vault() -> None:
    migration = load_migration("a4b5c6d7e8f1", "barbershop_without_worker")
    shop, diner, vault, user = (uuid.uuid4().hex for _ in range(4))
    with sqlite_db(*DDL) as connection:
        run = connection.exec_driver_sql
        run("INSERT INTO vault VALUES (?, ?)", (vault, user))
        run("INSERT INTO room VALUES (?, ?, ?)", (shop, " barbershop ", vault))
        run("INSERT INTO room VALUES (?, ?, ?)", (diner, "Diner", vault))
        for name, room, deleted, status in (
            ("Boris", shop, 0, "WORKING"),
            ("Ada", shop, 0, "WORKING"),
            ("Eve", shop, 0, "EXPLORING"),
            ("Gone", shop, 1, "WORKING"),
            ("Rita", diner, 0, "WORKING"),
        ):
            run("INSERT INTO dweller VALUES (?, ?, ?, ?, ?)", (uuid.uuid4().hex, room, name, deleted, status))
        bind_op(migration, connection)

        migration.upgrade()
        migration.upgrade()

        after = {row[0]: tuple(row[1:]) for row in run("SELECT first_name, room_id, status FROM dweller")}
        assert after == {
            "Boris": (None, "IDLE"),
            "Ada": (None, "IDLE"),
            "Eve": (None, "EXPLORING"),
            "Gone": (None, "IDLE"),
            "Rita": (diner, "WORKING"),
        }
        notices = run("SELECT user_id, vault_id, message FROM notification").all()
        assert len(notices) == 1
        assert notices[0][:2] == (user, vault)
        assert notices[0][2].startswith("Ada, Boris, Eve can take another job.")
