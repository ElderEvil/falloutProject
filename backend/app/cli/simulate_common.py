"""Shared harness for the Monte Carlo balance simulators: one lifecycle, one report shell.

A simulator is a :class:`Scenario`: its config type, how to run one seeded batch, which
per-run numbers become aggregates and averaged curves, and its ordered report sections.
Seeding, curve averaging, sweep dispatch, the banner and the sweep table live here, so a
new balance check is a scenario object instead of a fourth copy of the scaffolding.
"""

from __future__ import annotations

import dataclasses
import random
import statistics
from collections.abc import Callable, Mapping, Sequence
from typing import Any, Protocol

import typer

TERMINAL_WIDTH = 72
BatchResult = dict[str, Any]


class Collector(Protocol):
    """Extra per-run bookkeeping that is not a flat metric, e.g. per-type or keyed stats."""

    def collect(self, result: Any, run_index: int) -> None:
        """Fold one run's result into the accumulated samples."""
        ...

    def summary(self) -> dict[Any, Any]:
        """The report-ready summary, keyed by whatever the scenario's report expects."""
        ...


@dataclasses.dataclass(frozen=True)
class Metric:
    """One aggregate line in a :class:`BatchResult`: ``key`` <- ``extract(result)`` per run."""

    key: str
    extract: Callable[[Any], float | int]


@dataclasses.dataclass(frozen=True)
class Curve:
    """One averaged hourly series: ``key`` <- ``extract(result, hour)`` per run."""

    key: str
    extract: Callable[[Any, int], float]


@dataclasses.dataclass(frozen=True)
class Section:
    """One report section. Sections are pure functions of the batch, so they can be reordered."""

    render: Callable[[BatchResult], None]
    detailed_only: bool = False


@dataclasses.dataclass
class KeyedSeries:
    """Per-run ``name -> sample`` mapping, backfilled so every key has one sample per run."""

    extract: Callable[[Any], Mapping[Any, float]]
    keys: tuple[Any, ...] = ()
    samples: dict[Any, list[float]] = dataclasses.field(init=False, default_factory=dict)

    def __post_init__(self) -> None:
        self.samples = {key: [] for key in self.keys}

    def collect(self, result: Any, run_index: int) -> None:
        values = self.extract(result)
        for key in values:
            # Backfill runs that predate this component with zero, or the mean skews high.
            if key not in self.samples:
                self.samples[key] = [0.0] * run_index
        for key, samples in self.samples.items():
            samples.append(values.get(key, 0.0))

    def summary(self) -> dict[Any, dict[str, float]]:
        return {key: stats(samples) for key, samples in self.samples.items()}


def _seed_by_index(index: int, _seed: int | None) -> int | None:
    """Default seeding: every run is reproducible from its own index, --seed only warm-starts."""
    return index


def _no_collectors() -> tuple[tuple[str, Collector], ...]:
    return ()


@dataclasses.dataclass(frozen=True)
class Scenario:
    """One balance simulator, fully described for the shared lifecycle.

    ``simulate`` gets the seed the scenario's ``seed_for`` produced for that run index, so a
    scenario that chains from ``--seed`` and one that re-seeds per index share the loop.
    """

    name: str
    title: str
    config_type: type
    simulate: Callable[[Any, int, int | None], Any]
    metrics: tuple[Metric, ...]
    curves: tuple[Curve, ...]
    sections: tuple[Section, ...]
    sweep_ranges: Mapping[str, Sequence[Any]]
    sweep_header: str
    render_sweep_row: Callable[[str, BatchResult], str]
    seed_for: Callable[[int, int | None], int | None] = _seed_by_index
    collectors: Callable[[], tuple[tuple[str, Collector], ...]] = _no_collectors
    sweep_config: Callable[[Any, str, Any], Any] | None = None
    # Applied by the generic `--scenario` door, and by nothing else: run_batch and
    # run_sweep take the config they are handed. A caller driving the harness
    # directly must normalise first, as each simulator's own command already does.
    normalise_config: Callable[[Any], Any] | None = None


def banner(text: str) -> str:
    pad = (TERMINAL_WIDTH - len(text) - 4) // 2
    return "=" * pad + f"  {text}  " + "=" * pad


def fmt_stats(st: dict[str, float]) -> str:
    return f"mean={st['mean']:.1f}  median={st['median']:.1f}  std={st['stdev']:.1f}  range=[{st['min']}, {st['max']}]"


def stats(values: list[int] | list[float]) -> dict[str, float]:
    return {
        "mean": statistics.mean(values),
        "median": statistics.median(values),
        "stdev": statistics.stdev(values) if len(values) > 1 else 0.0,
        "min": min(values),
        "max": max(values),
    }


def print_hourly_curves(batch: BatchResult, hours: int, *, deaths_key: str, incidents_key: str) -> None:
    """The shared hourly table; scenarios supply the key their death/incident curve lives under."""
    if hours > 24:
        return
    print("Hourly curves (average per run):")
    print("  hour | POP | DEATHS | INCIDENTS | POWER | FOOD | WATER | HAPPY")
    print("  " + "-" * 65)
    for h in range(hours):
        p = batch["pop_curve"][h]
        d = batch[deaths_key][h]
        i = batch[incidents_key][h]
        pw = batch["power_curve"][h]
        f = batch["food_curve"][h]
        w = batch["water_curve"][h]
        hp = batch["happiness_curve"][h]
        print(f"  {h:4} | {p:3.0f} | {d:6.1f} | {i:9.1f} | {pw:5.0f} | {f:4.0f} | {w:5.0f} | {hp:5.1f}")
    print()


def config_section(printer: Callable[[Any], None]) -> Section:
    """A report section that derives its output from the batch's configuration."""
    return Section(lambda batch: printer(batch["config"]))


def last(series: list[float]) -> float:
    """A run's closing level, or 0 for a series the run never wrote."""
    return series[-1] if series else 0


def run_batch(
    scenario: Scenario,
    config: Any,
    simulation_hours: int,
    runs: int,
    *,
    seed: int | None = None,
) -> BatchResult:
    """Run ``runs`` seeded batches and reduce them to one report-ready dict."""
    collectors = scenario.collectors()
    samples: dict[str, list[Any]] = {metric.key: [] for metric in scenario.metrics}
    curves: dict[str, list[float]] = {curve.key: [0.0] * simulation_hours for curve in scenario.curves}

    for index in range(runs):
        result = scenario.simulate(config, simulation_hours, scenario.seed_for(index, seed))
        for metric in scenario.metrics:
            samples[metric.key].append(metric.extract(result))
        for curve in scenario.curves:
            series = curves[curve.key]
            for hour in range(simulation_hours):
                series[hour] += curve.extract(result, hour)
        for _, collector in collectors:
            collector.collect(result, index)

    return {
        "config": config,
        "runs": runs,
        "simulation_hours": simulation_hours,
        **{key: stats(values) for key, values in samples.items()},
        **{key: collector.summary() for key, collector in collectors},
        **{key: [total / runs for total in series] for key, series in curves.items()},
    }


def print_report(scenario: Scenario, batch: BatchResult, *, detailed: bool = False) -> None:
    """Print the scenario's banner and every section it declares, in order."""
    hours = batch["simulation_hours"]
    print()
    print(banner(f"{scenario.title}: {hours}h x {batch['runs']} runs"))
    print()
    for section in scenario.sections:
        if section.detailed_only and not detailed:
            continue
        section.render(batch)


def print_sweep_report(scenario: Scenario, results: list[BatchResult], param_name: str) -> None:
    print()
    print(banner(f"Parameter sweep: {param_name}"))
    print()
    print(scenario.sweep_header)
    print("-" * TERMINAL_WIDTH)

    for result in results:
        value = getattr(result["config"], param_name)
        vstr = f"{value:.2f}" if isinstance(value, float) else str(value)
        print(scenario.render_sweep_row(vstr, result))
    print()


def run_sweep(
    scenario: Scenario,
    param_name: str,
    baseline: Any,
    simulation_hours: int,
    runs: int,
    *,
    seed: int | None = None,
) -> list[BatchResult]:
    """One batch per value in the scenario's range for ``param_name``."""
    if param_name not in scenario.sweep_ranges:
        typer.echo(f"Unknown parameter '{param_name}'. Available: {list(scenario.sweep_ranges)}", err=True)
        raise typer.Exit(code=1)

    results: list[BatchResult] = []
    for value in scenario.sweep_ranges[param_name]:
        config = dataclasses.replace(baseline, **{param_name: value})
        if scenario.sweep_config is not None:
            config = scenario.sweep_config(baseline, param_name, config)
        results.append(run_batch(scenario, config, simulation_hours, runs, seed=seed))
    return results


def run_lifecycle(
    scenario: Scenario,
    baseline: Any,
    *,
    hours: int,
    runs: int,
    sweep: str | None = None,
    seed: int | None = None,
    detailed: bool = False,
) -> None:
    """The whole CLI body: sweep every value, or run one batch, and report it."""
    if sweep:
        results = run_sweep(scenario, sweep, baseline, hours, runs, seed=seed)
        for result in results:
            print_report(scenario, result, detailed=detailed)
        print_sweep_report(scenario, results, sweep)
        return

    if seed is not None:
        random.seed(seed)
    print_report(scenario, run_batch(scenario, baseline, hours, runs, seed=seed), detailed=detailed)
