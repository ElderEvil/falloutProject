"""The Overseer seat migration: one nullable FK column, its index, and a working downgrade."""

from pathlib import Path

from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory

from app.tests.test_alembic._support import BASELINE_VERSIONS, column_names, load_migration, sqlite_db

BACKEND = Path(__file__).resolve().parents[3]
REVISION = "d5b7c1e4a2f9"
PARENT = "c8a4e2f6b1d3"
MIGRATION = load_migration(REVISION, "add_vault_overseer", BASELINE_VERSIONS)


def _install(connection) -> None:
    MIGRATION.op = Operations(MigrationContext.configure(connection))


def test_revision_chain_and_single_head() -> None:
    assert MIGRATION.revision == REVISION
    assert MIGRATION.down_revision == PARENT
    script = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini")))
    heads = script.get_heads()
    assert len(heads) == 1, f"expected one head, got {heads}"
    assert REVISION in {rev.revision for rev in script.walk_revisions()}


def test_upgrade_adds_the_seat_and_downgrade_removes_it() -> None:
    with sqlite_db(
        "CREATE TABLE dweller (id CHAR(32) PRIMARY KEY)",
        "CREATE TABLE vault (id CHAR(32) PRIMARY KEY, number INTEGER NOT NULL)",
    ) as connection:
        _install(connection)
        MIGRATION.upgrade()
        assert {"id", "number", "overseer_id"} <= set(column_names(connection, "vault")), "batch keeps old columns"
        indexes = {row[1] for row in connection.exec_driver_sql("PRAGMA index_list(vault)")}
        assert "ix_vault_overseer_id" in indexes

        targets = {row[2] for row in connection.exec_driver_sql("PRAGMA foreign_key_list(vault)")}
        assert targets == {"dweller"}, "the seat points at dweller.id"

        MIGRATION.downgrade()
        assert "overseer_id" not in column_names(connection, "vault")


def test_hard_deleting_a_seated_dweller_succeeds_and_vacates_the_chair() -> None:
    """ON DELETE SET NULL, not NO ACTION: deleting the holder must not be rejected by the FK."""
    with sqlite_db(
        "CREATE TABLE dweller (id CHAR(32) PRIMARY KEY)",
        "CREATE TABLE vault (id CHAR(32) PRIMARY KEY, number INTEGER NOT NULL)",
        foreign_keys=True,
    ) as connection:
        _install(connection)
        MIGRATION.upgrade()
        on_deletes = {row[6] for row in connection.exec_driver_sql("PRAGMA foreign_key_list(vault)")}
        assert on_deletes == {"SET NULL"}

        connection.exec_driver_sql("INSERT INTO dweller (id) VALUES ('d1')")
        connection.exec_driver_sql("INSERT INTO vault (id, number, overseer_id) VALUES ('v1', 1, 'd1')")
        connection.exec_driver_sql("DELETE FROM dweller WHERE id = 'd1'")
        assert connection.exec_driver_sql("SELECT overseer_id FROM vault WHERE id = 'v1'").scalar() is None
