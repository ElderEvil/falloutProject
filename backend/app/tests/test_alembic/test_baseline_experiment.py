"""The frozen baseline is the only migration base; these tests guard it.

The pre-baseline history is gone. One revision creates the whole schema and the
migration-owned seeds, and everything written since chains onto it, so the tests
that replayed the old chain, adopted a legacy marker or asserted a folded
revision's data effect were retired with it. What remains pins the invariants
that still protect live databases: a graph with no history before the baseline,
a fresh upgrade that equals the frozen manifest, models that agree with the head,
and operator commands that refuse anything else.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine
from typer.testing import CliRunner

from app.alembic import baseline_tools
from app.core.config import settings
from app.core.security import verify_password
from app.tests.test_alembic.harness import BACKEND, MigrationHarness, _seed_vault

pytest_plugins = ["app.tests.test_alembic.harness"]

pytestmark = pytest.mark.integration

BASELINE_VERSIONS = BACKEND / "app/alembic/baseline_versions"


def _config() -> Config:
    return Config(str(BACKEND / "alembic.ini"))


def _manifest() -> dict:
    (path,) = BASELINE_VERSIONS.glob("baseline_*.json")
    return json.loads(path.read_text(encoding="utf-8"))


def _database(harness: MigrationHarness) -> str:
    database = make_url(harness.url).database
    assert database is not None
    return database


def schema_state(db: MigrationHarness) -> dict:
    async def read() -> dict:
        engine = create_async_engine(db.url)
        try:
            async with engine.connect() as connection:
                return await connection.run_sync(baseline_tools.schema_state)
        finally:
            await engine.dispose()

    return asyncio.run(read())


def test_graph_starts_at_the_manifest_baseline_and_has_no_history_before_it() -> None:
    script = ScriptDirectory.from_config(_config())
    baseline = _manifest()["baseline_revision"]
    assert script.get_bases() == [baseline]
    assert len(script.get_heads()) == 1
    assert _manifest()["replayed_head"] == script.get_current_head()
    for revision in script.walk_revisions():
        assert baseline in {ancestor.revision for ancestor in script.iterate_revisions(revision.revision, "base")}


def test_upgrade_keeps_application_loggers_enabled(harness: MigrationHarness) -> None:
    """A migration run must not disable app loggers for the rest of the process.

    ``fileConfig`` defaults to ``disable_existing_loggers=True``, which silenced every later
    caplog assertion in a test worker and made the suite intermittently red under xdist.
    The root logger's handlers and level are restored afterwards so this test stays hermetic.
    """
    logger = logging.getLogger("app.services.quest_service")
    root = logging.getLogger()
    original_level, original_handlers = root.level, list(root.handlers)
    logger.disabled = False
    try:
        command.upgrade(_config(), "head")
        assert logger.disabled is False
    finally:
        logger.disabled = False
        root.setLevel(original_level)
        for handler in list(root.handlers):
            if handler not in original_handlers:
                root.removeHandler(handler)
        for handler in original_handlers:
            if handler not in root.handlers:
                root.addHandler(handler)


def test_fresh_upgrade_matches_the_frozen_manifest(harness: MigrationHarness) -> None:
    manifest = _manifest()
    command.upgrade(_config(), manifest["baseline_revision"])
    produced = schema_state(harness)
    for category, rows in manifest["schema"].items():
        assert produced[category] == rows, f"{category} drifted from the manifest"
    assert harness.scalar("SELECT version_num FROM alembic_version") == manifest["baseline_revision"]
    # Later revisions chain onto the baseline, so a fresh database carries on past it.
    command.upgrade(_config(), "head")
    head = ScriptDirectory.from_config(_config()).get_current_head()
    assert harness.scalar("SELECT version_num FROM alembic_version") == head


def test_fresh_upgrade_seeds_migration_owned_content(harness: MigrationHarness) -> None:
    command.upgrade(_config(), _manifest()["baseline_revision"])
    assert harness.scalar("SELECT COUNT(*) FROM objective") > 0
    assert harness.scalar("SELECT COUNT(*) FROM prompt") > 0
    assert harness.scalar("SELECT COUNT(*) FROM vault WHERE number = 101") == 1
    assert harness.scalar("SELECT COUNT(*) FROM vaultslot") == 1
    for email, password in (
        (settings.FIRST_SUPERUSER_EMAIL, settings.FIRST_SUPERUSER_PASSWORD),
        (settings.EMAIL_TEST_USER, "testpassword"),
    ):
        hashed = harness.scalar('SELECT hashed_password FROM public."user" WHERE email = :email', email=email)
        assert verify_password(password, hashed)


def test_scenario_opt_in_schema_is_present_after_a_fresh_upgrade(harness: MigrationHarness) -> None:
    command.upgrade(_config(), _manifest()["baseline_revision"])
    vault_id = _seed_vault(harness, number=69)
    assert harness.fetch(
        "SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' "
        "AND table_name = 'vault' AND column_name = 'scenario_key'"
    ) == [("YES",)]
    assert harness.fetch("SELECT number, scenario_key FROM vault WHERE id = :id", id=vault_id) == [(69, None)]


def _config_with_probe_revision(tmp_path: Path) -> Config:
    config = _config()
    parent = ScriptDirectory.from_config(config).get_current_head()
    versions = tmp_path / "versions"
    versions.mkdir()
    (versions / "followup.py").write_text(
        "from alembic import op\nimport sqlalchemy as sa\n"
        'revision = "squash_followup"\n'
        f'down_revision = "{parent}"\n'
        'def upgrade():\n    op.create_table("squash_probe", sa.Column("id", sa.Integer(), primary_key=True))\n'
        'def downgrade():\n    op.drop_table("squash_probe")\n'
    )
    config.set_main_option("version_locations", os.pathsep.join((str(versions), str(BASELINE_VERSIONS))))
    return config


def test_followup_revision_upgrades_and_the_baseline_refuses_downgrade(
    harness: MigrationHarness, tmp_path: Path
) -> None:
    config = _config_with_probe_revision(tmp_path)
    baseline = _manifest()["baseline_revision"]
    command.upgrade(config, "head")
    assert harness.scalar("SELECT to_regclass('public.squash_probe')::text") == "squash_probe"
    command.downgrade(config, baseline)
    assert harness.scalar("SELECT to_regclass('public.squash_probe')::text") is None
    assert harness.scalar("SELECT version_num FROM alembic_version") == baseline
    with pytest.raises(RuntimeError, match="baseline cannot be downgraded"):
        command.downgrade(config, "base")
    assert harness.scalar("SELECT count(*) FROM objective") > 0


def test_prepare_classifies_fresh_baseline_and_unknown(harness: MigrationHarness) -> None:
    database = _database(harness)
    assert asyncio.run(baseline_tools.prepare_database(database))["state"] == "fresh"

    command.upgrade(_config(), _manifest()["baseline_revision"])
    result = asyncio.run(baseline_tools.prepare_database(database))
    assert result["state"] == "baseline"
    assert result["schema_matches"] is True

    command.upgrade(_config(), "head")
    result = asyncio.run(baseline_tools.prepare_database(database))
    assert result["state"] == "migrated"
    assert result["revision"] == ScriptDirectory.from_config(_config()).get_current_head()

    harness.execute("UPDATE alembic_version SET version_num = 'unsupported_revision'")
    with pytest.raises(RuntimeError, match="restore a supported release tag"):
        asyncio.run(baseline_tools.prepare_database(database))
    assert harness.scalar("SELECT version_num FROM alembic_version") == "unsupported_revision"


def test_check_refuses_schema_drift_without_touching_the_marker(harness: MigrationHarness) -> None:
    command.upgrade(_config(), _manifest()["baseline_revision"])
    harness.execute("ALTER TABLE exploration ALTER COLUMN unclaimed_loot DROP NOT NULL")
    database = _database(harness)
    with pytest.raises(RuntimeError, match="Schema drift"):
        asyncio.run(baseline_tools.inspect_database(database))
    assert harness.scalar("SELECT version_num FROM alembic_version") == _manifest()["baseline_revision"]


def test_cli_requires_matching_database_without_exposing_credentials() -> None:
    result = CliRunner().invoke(baseline_tools.app, ["check", "--database", "wrong_database"])
    assert result.exit_code == 1
    assert "does not match --database" in result.output
    assert settings.POSTGRES_PASSWORD not in result.output


def test_freeze_records_the_reference_and_refuses_to_overwrite(harness: MigrationHarness, tmp_path: Path) -> None:
    command.upgrade(_config(), "head")
    database = _database(harness)
    output = tmp_path / "reference.json"
    arguments = ["freeze", "--database", database, "--output", str(output)]
    runner = CliRunner()
    assert runner.invoke(baseline_tools.app, arguments).exit_code == 0
    frozen = json.loads(output.read_text())
    assert frozen["baseline_revision"] == _manifest()["baseline_revision"]
    assert frozen["replayed_head"] == ScriptDirectory.from_config(_config()).get_current_head()
    assert frozen["schema"] == schema_state(harness)
    assert runner.invoke(baseline_tools.app, arguments).exit_code == 1
    assert json.loads(output.read_text()) == frozen


def test_freeze_refuses_a_database_that_is_not_at_head(harness: MigrationHarness, tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="No Alembic version table"):
        asyncio.run(baseline_tools.inspect_database(_database(harness), freeze=True))

    command.upgrade(_config(), "head")
    harness.execute("UPDATE alembic_version SET version_num = 'squash_older'")
    with pytest.raises(RuntimeError, match="single current head"):
        asyncio.run(baseline_tools.inspect_database(_database(harness), freeze=True))


def test_baseline_graph_matches_models(harness: MigrationHarness) -> None:
    command.upgrade(_config(), "head")
    database = _database(harness)
    # Fresh interpreter: the session SQLite fixture rewrites JSONB to JSON in-process.
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "alembic.ini", "check"],
        cwd=BACKEND,
        env={**os.environ, "ASYNC_DATABASE_URI": harness.url, "POSTGRES_DB": database},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
