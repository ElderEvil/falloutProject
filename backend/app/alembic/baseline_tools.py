"""Verify a database against the frozen baseline; independent of application startup."""

import asyncio
import json
import logging
from pathlib import Path
from typing import Annotated, Any

import typer
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import settings

BACKEND = Path(__file__).resolve().parents[2]
MANIFEST = Path(__file__).with_name("baseline_versions") / "baseline_a3f5c7d9e1b2.json"
app = typer.Typer(no_args_is_help=True, pretty_exceptions_show_locals=False)
logger = logging.getLogger(__name__)


def schema_state(connection: Connection) -> dict[str, list[list[Any]]]:
    """Read PostgreSQL details that Alembic autogenerate may omit."""
    queries = {
        "columns": (
            "SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod), "
            "a.attnotnull, pg_get_expr(d.adbin, d.adrelid) "
            "FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum "
            "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') "
            "AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.relname, a.attnum"
        ),
        "constraints": (
            "SELECT c.relname, con.conname, pg_get_constraintdef(con.oid) "
            "FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'public' ORDER BY c.relname, con.conname"
        ),
        "indexes": (
            "SELECT tablename, indexname, indexdef FROM pg_indexes "
            "WHERE schemaname = 'public' ORDER BY tablename, indexname"
        ),
        "enums": (
            "SELECT t.typname, e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid "
            "JOIN pg_namespace n ON n.oid = t.typnamespace "
            "WHERE n.nspname = 'public' ORDER BY t.typname, e.enumsortorder"
        ),
    }
    return {name: [list(row) for row in connection.execute(text(query))] for name, query in queries.items()}


def _config(config_name: str) -> Config:
    config = Config(str(BACKEND / config_name))
    config.set_main_option("script_location", str(BACKEND / "app/alembic"))
    return config


def _head_for(config: Config) -> str:
    revision = ScriptDirectory.from_config(config).get_current_head()
    if revision is None:
        raise RuntimeError("No head in the configured graph")
    return revision


def _base_for(config: Config) -> str:
    bases = ScriptDirectory.from_config(config).get_bases()
    if len(bases) != 1:
        raise RuntimeError(f"Expected one base revision, found {len(bases)}")
    return bases[0]


def _head(config_name: str) -> str:
    return _head_for(_config(config_name))


async def inspect_database(
    database: str,
    *,
    apply: bool = False,
    freeze: bool = False,
    baseline_config: Config | None = None,
) -> dict[str, Any]:
    """Verify the named target against the frozen baseline; never writes."""
    url = make_url(str(settings.ASYNC_DATABASE_URI))
    if url.database != database:
        raise RuntimeError("Configured database does not match --database; check POSTGRES_DB and ASYNC_DATABASE_URI.")
    engine = create_async_engine(url)
    try:
        async with engine.begin() as connection:
            await connection.execute(text("SET TRANSACTION READ ONLY"))
            await connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            await connection.execute(text("SET LOCAL statement_timeout = '30s'"))
            exists = await connection.scalar(text("SELECT to_regclass('public.alembic_version') IS NOT NULL"))
            if not exists:
                raise RuntimeError("No Alembic version table; initialize an empty database with upgrade.")
            revisions = list(await connection.scalars(text("SELECT version_num FROM public.alembic_version")))
            major = int(await connection.scalar(text("SHOW server_version_num")) or 0) // 10000
            schema = await connection.run_sync(schema_state)
            if freeze:
                graph = baseline_config or _config("alembic.ini")
                head = _head_for(graph)
                if revisions != [head]:
                    raise RuntimeError("Reference database must be at the single current head.")
                return {
                    "baseline_revision": _base_for(graph),
                    "replayed_head": head,
                    "postgres_major": major,
                    "schema": schema,
                }
            manifest = json.loads(MANIFEST.read_text())
            baseline = manifest["baseline_revision"]
            graph = baseline_config or _config("alembic.ini")
            if baseline != _base_for(graph):
                raise RuntimeError(
                    "Manifest and baseline graph base differ; regenerate and rehearse the release artifacts."
                )
            if major != manifest["postgres_major"]:
                raise RuntimeError("PostgreSQL major differs from the rehearsed reference.")
            known = {revision.revision for revision in ScriptDirectory.from_config(graph).walk_revisions()}
            if len(revisions) != 1 or revisions[0] not in known:
                raise RuntimeError(
                    "Database is at no revision this release knows; restore a supported release tag and upgrade from there."
                )
            if revisions[0] != baseline:
                # Later migrations have run since the freeze; the manifest covers the baseline only.
                return {"database": database, "baseline": baseline, "revision": revisions[0], "schema_matches": None}
            changed = [name for name, rows in manifest["schema"].items() if schema[name] != rows]
            if changed:
                raise RuntimeError(
                    f"Schema drift in {', '.join(changed)}; reconcile against the baseline manifest first."
                )
            return {"database": database, "baseline": baseline, "revision": baseline, "schema_matches": True}
    finally:
        await engine.dispose()


async def _version_marker(url: str) -> tuple[bool, list[str]]:
    engine = create_async_engine(url)
    try:
        async with engine.connect() as connection:
            exists = await connection.scalar(text("SELECT to_regclass('public.alembic_version') IS NOT NULL"))
            if not exists:
                return False, []
            return True, list(await connection.scalars(text("SELECT version_num FROM public.alembic_version")))
    finally:
        await engine.dispose()


async def prepare_database(database: str) -> dict[str, Any]:
    """Classify the target as fresh, baseline-verified or migrated before upgrade."""
    url = make_url(str(settings.ASYNC_DATABASE_URI))
    if url.database != database:
        raise RuntimeError("Configured database does not match --database; check POSTGRES_DB and ASYNC_DATABASE_URI.")
    exists, revisions = await _version_marker(url)
    if not exists:
        return {"database": database, "state": "fresh"}
    config = _config("alembic.ini")
    baseline = _base_for(config)
    if revisions == [baseline]:
        return {**(await inspect_database(database)), "state": "baseline"}
    scripts = ScriptDirectory.from_config(config)
    if len(revisions) == 1 and any(revision.revision == revisions[0] for revision in scripts.walk_revisions()):
        return {"database": database, "state": "migrated", "revision": revisions[0]}
    raise RuntimeError(
        "Database is at no revision this release knows; restore a supported release tag and upgrade from there."
    )


def _run(
    database: str, *, freeze: bool = False, prepare: bool = False
) -> dict[str, Any]:
    try:
        if prepare:
            return asyncio.run(prepare_database(database))
        return asyncio.run(inspect_database(database, freeze=freeze))
    except (RuntimeError, SQLAlchemyError) as exc:
        if isinstance(exc, SQLAlchemyError):
            logger.exception("Baseline database operation failed")
            message = "Database operation failed; no stamp committed. See logs for details."
        else:
            message = str(exc)
        typer.echo(message, err=True)
        raise typer.Exit(code=1) from None


@app.command()
def check(database: Annotated[str, typer.Option(help="Must match the configured database name")]) -> None:
    """Read-only check against the frozen schema; never stamp or run backfills."""
    typer.echo(json.dumps(_run(database), indent=2))


@app.command()
def prepare(
    database: Annotated[str, typer.Option(help="Must match the configured database name")],
) -> None:
    """Confirm fresh, verified-baseline or already-migrated state before upgrade head."""
    typer.echo(json.dumps(_run(database, prepare=True), indent=2))


@app.command()
def freeze(
    database: Annotated[str, typer.Option(help="Empty reference database upgraded through the current graph")],
    output: Annotated[Path, typer.Option(help="New manifest file; refuses to overwrite an existing artifact")],
) -> None:
    """Write a release manifest after replaying the current graph to head."""
    result = _run(database, freeze=True)
    with output.open("x") as stream:
        stream.write(json.dumps(result, indent=2) + "\n")
    typer.echo(f"Wrote {output}")


if __name__ == "__main__":
    app()
