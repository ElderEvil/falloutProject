"""One entry point for every balance scenario: ``python -m app.cli.simulate --scenario happiness``.

The per-simulator commands (``simulate-happiness``, ``simulate-exploration``,
``simulate-incidents``) remain the documented invocations and their option sets are unchanged;
this module is the generic door for running a scenario by name, with ``--param KEY=VALUE``
for the knobs a specific simulator exposes.
"""

from __future__ import annotations

import dataclasses
import importlib
from typing import Annotated, Any

import typer

from app.cli.simulate_common import Scenario, run_lifecycle

# Imported on demand: the incident simulator pulls in app.services, which needs settings an
# operator running a standalone happiness check may not have.
SCENARIO_MODULES: dict[str, str] = {
    "exploration": "app.cli.simulate_exploration",
    "happiness": "app.cli.simulate_happiness",
    "incidents": "app.cli.simulate_incidents",
}


def load_scenario(name: str) -> Scenario:
    """The scenario object declared by the module registered under ``name``."""
    module = importlib.import_module(SCENARIO_MODULES[name])
    return module.SCENARIO


def _coerce(current: Any, raw: str) -> Any:
    """Read a ``KEY=VALUE`` override as the type the config field already holds."""
    if isinstance(current, bool):
        return raw.strip().lower() in {"1", "true", "yes", "on"}
    if isinstance(current, int):
        return int(raw)
    if isinstance(current, float):
        return float(raw)
    return raw.strip()


def config_from(scenario: Scenario, overrides: list[str] | None) -> Any:
    """The scenario's default config with every ``KEY=VALUE`` override applied."""
    config = scenario.config_type()
    fields = {field.name for field in dataclasses.fields(config)}
    for item in overrides or ():
        key, _, raw = item.partition("=")
        key = key.strip()
        if key not in fields:
            typer.echo(f"Unknown parameter '{key}'. Available: {sorted(fields)}", err=True)
            raise typer.Exit(code=2)
        config = dataclasses.replace(config, **{key: _coerce(getattr(config, key), raw)})
    if scenario.normalise_config is not None:
        config = scenario.normalise_config(config)
    return config


app = typer.Typer(help="Run any balance simulation scenario through the shared harness.")


@app.command()
def simulate(
    scenario: Annotated[str, typer.Option(help=f"Scenario to run: {', '.join(sorted(SCENARIO_MODULES))}")],
    days: Annotated[int, typer.Option(help="Simulation length in days")] = 3,
    runs: Annotated[int, typer.Option(help="Monte Carlo runs (higher = smoother)", min=1)] = 50,
    sweep: Annotated[str | None, typer.Option(help="Parameter to sweep")] = None,
    seed: Annotated[int | None, typer.Option(help="Fix random seed for reproducibility")] = None,
    detailed: Annotated[bool, typer.Option(help="Show hourly cumulative curves")] = False,
    param: Annotated[
        list[str] | None,
        typer.Option("--param", help="Scenario parameter override as KEY=VALUE; repeatable"),
    ] = None,
) -> None:
    if scenario not in SCENARIO_MODULES:
        typer.echo(f"Unknown scenario '{scenario}'. Available: {sorted(SCENARIO_MODULES)}", err=True)
        raise typer.Exit(code=2)
    chosen = load_scenario(scenario)
    run_lifecycle(
        chosen,
        config_from(chosen, param),
        hours=days * 24,
        runs=runs,
        sweep=sweep,
        seed=seed,
        detailed=detailed,
    )


def main() -> None:
    app()


if __name__ == "__main__":
    main()
