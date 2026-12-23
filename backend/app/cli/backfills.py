"""CLI commands for retroactive backfills; thin wrappers over the service layer."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Annotated
from uuid import UUID

import typer

from app import crud
from app.cli.backfill_common import (
    AllActiveOption,
    MaxVaultsOption,
    VaultOption,
    echo_apply_status,
    fetch_vault_id,
    require_vault_scope,
    resolve_vault_ids,
    run_backfill_command,
    validate_vault_uuid,
)
from app.db.session import async_session_maker
from app.schemas.world_snapshot import WorldImport, WorldRoadConnectionsResult
from app.services.bio_place_backfill_service import bio_place_backfill_service
from app.services.discovery_backfill_service import discovery_backfill_service
from app.services.dweller_name_backfill_service import dweller_name_backfill_service
from app.services.quest_state_objective_backfill_service import quest_state_objective_backfill_service
from app.services.room_service import room_service
from app.services.world_placement_service import placement_report
from app.services.world_snapshot_service import world_snapshot_service
from app.utils.exceptions import ResourceNotFoundException

app = typer.Typer(
    name="backfill",
    help="Retroactive backfill commands for bios, places, and discovery unlocks.",
    no_args_is_help=True,
)

logger = logging.getLogger(__name__)


@app.command(name="connect-world-places")
def connect_world_places(
    refresh: Annotated[
        bool, typer.Option(help="Replace access spurs only, including orphaned or overlong connections")
    ] = False,
) -> None:
    """Connect nearby seeded public places to the existing road network."""

    async def _run() -> WorldRoadConnectionsResult:
        async with async_session_maker() as session:
            return await world_snapshot_service.connect_places(session, refresh=refresh)

    typer.echo(str(asyncio.run(_run()).model_dump()))


@app.command(name="world-roads")
def world_roads(
    upgrade: Annotated[bool, typer.Option(help="Replace an older road recipe on the same terrain")] = False,
    version: Annotated[
        int | None, typer.Option(min=1, help="The world generator version; the active one if omitted")
    ] = None,
) -> None:
    """Add roads to the existing shared world once, preserving terrain and placements."""

    async def _run() -> int:
        async with async_session_maker() as session:
            snapshot = await world_snapshot_service.backfill_roads(session, generator_version=version, upgrade=upgrade)
            return len(snapshot.roads["segments"]) if snapshot.roads is not None else 0

    count = asyncio.run(_run())
    typer.echo(f"World roads ready: {count} segments (terrain and placements preserved).")


@app.command(name="build-world")
def build_world(
    version: Annotated[int, typer.Option(help="The world generator version to build")] = 2,
) -> None:
    """Build a later world version once, around every vault slot and place; switch to it with ATLAS_WORLD_VERSION."""

    async def _run() -> str:
        async with async_session_maker() as session:
            snapshot = await world_snapshot_service.build(session, version)
            return snapshot.snapshot_checksum

    checksum = asyncio.run(_run())
    typer.echo(f"World v{version} ready (checksum {checksum}); set ATLAS_WORLD_VERSION={version} to switch to it.")


@app.command(name="import-world")
def import_world(
    file: Annotated[Path, typer.Argument(help="Map data written by export_terrain_prototype.py --game-map")],
    version: Annotated[int, typer.Option(help="The world version to store it as")] = 3,
) -> None:
    """Store a world from packages/terrain-atlas next to the current one. The game keeps using the current one."""
    data = WorldImport.model_validate_json(file.read_text())

    async def _run() -> str:
        async with async_session_maker() as session:
            return (await world_snapshot_service.import_world(session, data, version)).snapshot_checksum

    typer.echo(f"World v{version} stored (checksum {asyncio.run(_run())}). It is not active.")


@app.command(name="placement-report")
def world_placement_report(
    version: Annotated[int, typer.Option(min=1, help="Stored inactive world version")],
) -> None:
    """List blocked positions and nearest free land without writing any changes."""

    async def _run() -> str:
        async with async_session_maker() as session:
            return await placement_report(session, version)

    typer.echo(run_backfill_command(_run, errors=(ValueError, ResourceNotFoundException)))


@app.command(name="export-world")
def export_world(
    out: Annotated[Path, typer.Option(help="Where to write the snapshot JSON")],
    version: Annotated[int, typer.Option(help="The world generator version to export")] = 2,
) -> None:
    """Write a built world as the map API serves it, even before it is active (the plate is painted from it)."""

    async def _run() -> str:
        async with async_session_maker() as session:
            return (await world_snapshot_service.read(session, version)).model_dump_json()

    out.write_text(asyncio.run(_run()))
    typer.echo(f"World v{version} written to {out}.")


@app.command(name="backfill-state-objectives")
def backfill_state_objectives() -> None:
    """Convert legacy timed state objectives to immediate claimable objectives."""

    async def _run() -> int:
        async with async_session_maker() as session:
            return await quest_state_objective_backfill_service.backfill_started_state_objectives(session)

    fixed = asyncio.run(_run())
    typer.echo(f"Backfill complete: {fixed} state objective(s) repaired.")


@app.command(name="backfill-bio-places")
def backfill_bio_places(
    vault: VaultOption = None,
    max_dwellers: Annotated[
        int,
        typer.Option(help="Maximum dwellers to process per vault"),
    ] = 100,
    all_active: Annotated[
        bool,
        typer.Option(help="Process all active (non-deleted) vaults"),
    ] = False,
    max_vaults: MaxVaultsOption = None,
) -> None:
    """Extract origin/visited places from dweller bios and register them on the world map."""
    if vault and not all_active:
        validate_vault_uuid(vault)

    async def _run() -> int | dict[UUID, int]:
        require_vault_scope(vault, all_active)

        async with async_session_maker() as session:
            if all_active:
                return await bio_place_backfill_service.backfill_bio_places_for_active_vaults(
                    session,
                    max_dwellers_per_vault=max_dwellers,
                    max_vaults=max_vaults,
                )

            try:
                vault_obj = await crud.vault.get(session, UUID(vault))
            except ResourceNotFoundException as exc:
                raise ValueError(f"Vault {vault} not found") from exc

            return await bio_place_backfill_service.backfill_bio_places_for_vault(
                session,
                vault_obj.id,
                max_dwellers=max_dwellers,
            )

    result = run_backfill_command(_run, errors=(ValueError,))

    if isinstance(result, dict):
        total = sum(result.values())
        typer.echo(f"Backfill complete: {total} dweller bio places registered across {len(result)} vaults.")
        for vault_id, count in sorted(result.items()):
            typer.echo(f"  {vault_id}: {count}")
    else:
        typer.echo(f"Backfill complete: {result} dweller bio places registered.")


@app.command(name="backfill-unlock-discoveries")
def backfill_unlock_discoveries(
    vault: VaultOption = None,
    all_active: AllActiveOption = False,
    max_vaults: MaxVaultsOption = None,
) -> None:
    """Link DISCOVERY locations to their finding dweller and mark them unlocked."""
    if vault and not all_active:
        validate_vault_uuid(vault)

    async def _run() -> int | dict[UUID, int]:
        require_vault_scope(vault, all_active)

        async with async_session_maker() as session:
            if all_active:
                return await discovery_backfill_service.unlock_discoveries_for_active_vaults(
                    session,
                    max_vaults=max_vaults,
                )

            # --all-active returned above, so a vault id must be present here.
            if vault is None:
                raise ValueError("Either --vault or --all-active must be provided")
            vault_id = await fetch_vault_id(session, vault, not_found_message=f"Vault {vault} not found")
            return await discovery_backfill_service.unlock_discoveries_for_vault(session, vault_id)

    result = run_backfill_command(_run, errors=(ValueError,))

    if isinstance(result, dict):
        total = sum(result.values())
        typer.echo(f"Backfill complete: {total} discovery location(s) unlocked across {len(result)} vaults.")
        for vault_id, count in sorted(result.items()):
            typer.echo(f"  {vault_id}: {count}")
    else:
        typer.echo(f"Backfill complete: {result} discovery location(s) unlocked.")


@app.command(name="backfill-vault-layout")
def backfill_vault_layout(
    vault: VaultOption = None,
    all_active: AllActiveOption = False,
    apply: Annotated[
        bool,
        typer.Option(help="Persist the re-lay; without it the command is a dry run"),
    ] = False,
) -> None:
    """Re-lay vaults onto the unit grid: elevator shaft beside the door, one elevator per
    floor, resource rooms left of the shaft, all others right.
    """

    async def _run() -> dict[UUID, dict]:
        from app.services.vault_layout_backfill_service import vault_layout_backfill_service

        async with async_session_maker() as session:
            vault_ids = await resolve_vault_ids(session, vault, all_active)

            summaries = {
                vault_id: await vault_layout_backfill_service.relayout(session, vault_id, dry_run=not apply)
                for vault_id in vault_ids
            }
            if apply:
                invalid = sorted(
                    str(vault_id)
                    for vault_id, summary in summaries.items()
                    if summary["overlaps"] or summary["floating"] or not summary["floor_width_ok"]
                )
                if invalid:
                    await session.rollback()
                    raise ValueError(f"Refusing to persist invalid layouts for: {', '.join(invalid)}")
                await session.commit()
            return summaries

    summaries = run_backfill_command(_run)

    for vault_id, summary in summaries.items():
        typer.echo(
            f"  {vault_id}: rooms={summary['rooms']} moved={summary['moved']} "
            f"elevators_to_add={summary['elevators_to_add']} "
            f"overlaps={summary['overlaps']} floating={summary['floating']} "
            f"floor_width_ok={summary['floor_width_ok']}"
        )
    echo_apply_status(apply)


@app.command(name="merge-rooms")
def backfill_merge_rooms(
    vault: VaultOption = None,
    all_active: AllActiveOption = False,
    apply: Annotated[
        bool,
        typer.Option(help="Persist merges; without it the command is a dry run"),
    ] = False,
) -> None:
    """Merge adjacent same-name/same-tier rooms in active vaults."""
    if vault and not all_active:
        validate_vault_uuid(vault)

    async def _run() -> dict[UUID, dict[str, int]]:
        async with async_session_maker() as session:
            vault_ids = await resolve_vault_ids(session, vault, all_active)

            summaries = {
                vault_id: await room_service.backfill_merge_rooms_for_vault(session, vault_id, dry_run=not apply)
                for vault_id in vault_ids
            }
            if apply:
                await session.commit()
            return summaries

    summaries = run_backfill_command(_run)

    for vault_id, summary in summaries.items():
        typer.echo(f"  {vault_id}: merged={summary['merged']}")
    echo_apply_status(apply)


@app.command(name="backfill-dweller-names")
def backfill_dweller_names(
    vault: VaultOption = None,
    all_active: AllActiveOption = False,
    apply: Annotated[
        bool,
        typer.Option(help="Persist renames; without it the command is a dry run"),
    ] = False,
    max_vaults: MaxVaultsOption = None,
    sample_limit: Annotated[
        int,
        typer.Option(help="Planned renames to print per vault"),
    ] = 10,
) -> None:
    """Rename legacy super-mutant and visible-synth dwellers deterministically."""
    if vault and not all_active:
        validate_vault_uuid(vault)

    if max_vaults is not None and max_vaults < 1:
        raise typer.BadParameter("--max-vaults must be at least 1")

    async def _run() -> tuple[dict[UUID, dict], int]:
        require_vault_scope(vault, all_active)

        async with async_session_maker() as session:
            if all_active:
                result = await dweller_name_backfill_service.backfill_names_for_active_vaults(
                    session,
                    dry_run=not apply,
                    max_vaults=max_vaults,
                    sample_limit=sample_limit,
                )
                return result.summaries, result.omitted

            # --all-active returned above, so a vault id must be present here.
            if vault is None:
                raise ValueError("Either --vault or --all-active must be provided")
            vault_id = await fetch_vault_id(session, vault, not_found_message=f"Vault {vault} not found or deleted")
            return (
                {
                    vault_id: await dweller_name_backfill_service.backfill_names_for_vault(
                        session,
                        vault_id,
                        dry_run=not apply,
                        sample_limit=sample_limit,
                    )
                },
                0,
            )

    summaries, omitted = run_backfill_command(_run)

    for vault_id, summary in summaries.items():
        typer.echo(
            f"  {vault_id}: scanned={summary['scanned']} renamed={summary['renamed']} "
            f"skipped_curated={summary['skipped_curated']} "
            f"skipped_already_shaped={summary['skipped_already_shaped']} "
            f"skipped_other_synth={summary['skipped_other_synth']}"
        )
        for sample in summary["samples"]:
            typer.echo(f"    {sample}")
    if omitted:
        typer.echo(f"  {omitted} active vault(s) left unprocessed because --max-vaults={max_vaults}.")
    echo_apply_status(apply)


if __name__ == "__main__":
    app()
