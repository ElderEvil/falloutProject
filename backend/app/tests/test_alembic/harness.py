"""Live-PostgreSQL plumbing for the migration integration tests.

The historical replay of the pre-baseline graph is retired: this module gives a
scratch database per test, upgrades it through the graph in ``alembic.ini``, and
seeds the few rows a migration test needs. Tests that exercised a folded
migration file by revision id were retired with that graph; what remains pins
the baseline itself (see ``test_baseline_experiment.py``), the live schema, and
runtime guarantees that only a live database can show
(``test_storage_maintenance.py`` races two sessions on one trial).
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from app.alembic import baseline_tools
from app.core.config import settings

pytestmark = pytest.mark.integration

ALEMBIC_DIR = Path(__file__).resolve().parents[2] / "alembic"
BACKEND = ALEMBIC_DIR.parents[1]

#: Every dweller column that has no server default at the baseline revision, plus
#: the flags the assertions read. Plain literal so the statement stays parameterised.
_INSERT_DWELLER = (
    "INSERT INTO dweller ("
    "id, vault_id, first_name, is_adult, age_group, gender, rarity, level, experience, "
    "max_health, health, radiation, happiness, stimpack, radaway, status, is_deleted, "
    "strength, perception, endurance, charisma, intelligence, agility, luck"
    ") VALUES ("
    ":id, :vault_id, :first_name, true, 'ADULT', 'MALE', 'COMMON', 1, 0, "
    "100, 100, 0, 50, 0, 0, :status, false, "
    "1, 1, 1, 1, 1, 1, 1"
    ")"
)


async def _run_sql(url: str, sql: str) -> None:
    engine = create_async_engine(url, isolation_level="AUTOCOMMIT")
    try:
        async with engine.begin() as conn:
            await conn.execute(text(sql))
    finally:
        await engine.dispose()


class MigrationHarness:
    def __init__(self, url: str) -> None:
        self.url = url

    def upgrade(self, revision: str) -> None:
        self._alembic(command.upgrade, revision)

    def upgrade_current(self) -> None:
        database = make_url(self.url).database
        assert database is not None
        asyncio.run(baseline_tools.prepare_database(database))
        command.upgrade(Config(str(BACKEND / "alembic.ini")), "head")

    def downgrade(self, revision: str) -> None:
        self._alembic(command.downgrade, revision)

    def execute(self, sql: str, **params: object) -> None:
        asyncio.run(self._run(sql, params, fetch=False))

    def fetch(self, sql: str, **params: object) -> list[tuple]:
        return asyncio.run(self._run(sql, params, fetch=True))

    def scalar(self, sql: str, **params: object) -> object:
        rows = self.fetch(sql, **params)
        return rows[0][0] if rows else None

    @staticmethod
    def _alembic(action, revision: str) -> None:
        config = Config()
        config.set_main_option("script_location", str(ALEMBIC_DIR))
        action(config, revision)

    async def _run(self, sql: str, params: dict, *, fetch: bool):
        engine = create_async_engine(self.url, isolation_level="AUTOCOMMIT")
        try:
            async with engine.connect() as conn:
                result = await conn.execute(text(sql), params)
                return [tuple(row) for row in result] if fetch else []
        finally:
            await engine.dispose()


@pytest.fixture
def harness(monkeypatch: pytest.MonkeyPatch) -> Iterator[MigrationHarness]:
    if make_url(str(settings.ASYNC_DATABASE_URI)).get_backend_name() != "postgresql":
        pytest.skip("ASYNC_DATABASE_URI is not PostgreSQL; skipping the migration harness")
    app_url = str(settings.ASYNC_DATABASE_URI)
    base_url = make_url(app_url)
    name = f"fallout_migration_test_{uuid.uuid4().hex[:12]}"
    # str(URL) renders the password as ***, which authenticates as the literal password.
    scratch_url = base_url.set(database=name).render_as_string(hide_password=False)
    try:
        asyncio.run(_run_sql(app_url, f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        asyncio.run(_run_sql(app_url, f'CREATE DATABASE "{name}"'))
    except Exception as exc:  # broad by design: any connection problem means "no database here"
        pytest.skip(f"PostgreSQL unavailable: {exc}")
    monkeypatch.setattr(settings, "ASYNC_DATABASE_URI", scratch_url)
    try:
        yield MigrationHarness(scratch_url)
    finally:
        asyncio.run(_run_sql(app_url, f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


def _seed_vault(harness: MigrationHarness, *, number: int) -> str:
    user_id = str(uuid.uuid4())
    vault_id = str(uuid.uuid4())
    harness.execute(
        'INSERT INTO "user" (id, username, hashed_password, is_active, is_superuser, email_verified, is_deleted) '
        "VALUES (:id, :username, 'x', true, false, true, false)",
        id=user_id,
        username=f"migration-{user_id[:8]}",
    )
    harness.execute(
        "INSERT INTO vault (id, user_id, number, bottle_caps, happiness, power, power_max, food, food_max, water, water_max) "
        "VALUES (:id, :user_id, :number, 0, 50, 0, 100, 0, 100, 0, 100)",
        id=vault_id,
        user_id=user_id,
        number=number,
    )
    return vault_id


def _seed_dweller(harness: MigrationHarness, *, vault_id: str, first_name: str, is_dead: bool) -> str:
    dweller_id = str(uuid.uuid4())
    harness.execute(
        _INSERT_DWELLER,
        id=dweller_id,
        vault_id=vault_id,
        first_name=first_name,
        status="DEAD" if is_dead else "IDLE",
    )
    return dweller_id
