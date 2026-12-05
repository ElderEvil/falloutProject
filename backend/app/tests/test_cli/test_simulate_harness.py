"""Shared simulation harness: the scenario contract, curve/sweep plumbing, and the generic entry."""

import random
from dataclasses import dataclass

import pytest
import typer
from typer.testing import CliRunner

from app.cli import simulate as simulate_cli
from app.cli.simulate_common import (
    Curve,
    KeyedSeries,
    Metric,
    Scenario,
    Section,
    print_report,
    run_batch,
    run_lifecycle,
    run_sweep,
)


@dataclass(frozen=True)
class _Config:
    n: int = 3
    scale: float = 1.0


@dataclass
class _Result:
    value: int
    hourly: list[float]


def _fake_simulate(config: _Config, hours: int, seed: int | None) -> _Result:
    rng = random.Random(seed)
    return _Result(value=config.n + rng.randint(0, 5), hourly=[h * config.scale for h in range(hours)])


def _scenario(**overrides) -> Scenario:
    fields = {
        "name": "fake",
        "title": "Fake Simulation",
        "config_type": _Config,
        "simulate": _fake_simulate,
        "metrics": (Metric("value", lambda r: r.value),),
        "curves": (Curve("value_curve", lambda r, h: r.hourly[h]),),
        "sections": (
            Section(lambda batch: print(f"VALUE={batch['value']['mean']:.1f}")),
            Section(lambda batch: print("DETAIL"), detailed_only=True),
        ),
        "sweep_ranges": {"n": [1, 2, 3]},
        "sweep_header": "Value",
        "render_sweep_row": lambda value, batch: f"{value} -> {batch['value']['mean']:.1f}",
    }
    fields.update(overrides)
    return Scenario(**fields)


def test_run_batch_means_one_value_per_run_in_seed_order():
    batch = run_batch(_scenario(), _Config(), 2, 5)

    assert (batch["runs"], batch["simulation_hours"]) == (5, 2)
    assert batch["value_curve"] == [0.0, 1.0]
    # Run i is seeded with i, so the mean is over exactly these five draws: (6+4+3+4+4)/5 = 4.2.
    per_run = [_Config().n + random.Random(i).randint(0, 5) for i in range(5)]
    assert per_run == [6, 4, 3, 4, 4]
    assert batch["value"]["mean"] == sum(per_run) / len(per_run)
    assert batch["value"]["min"] == min(per_run)


def test_run_batch_is_reproducible(capsys):
    scenario = _scenario()
    print_report(scenario, run_batch(scenario, _Config(), 2, 3))
    first = capsys.readouterr().out
    print_report(scenario, run_batch(scenario, _Config(), 2, 3))

    assert capsys.readouterr().out == first


def test_detailed_sections_only_print_when_asked(capsys):
    scenario = _scenario()
    batch = run_batch(scenario, _Config(), 1, 2)

    print_report(scenario, batch)
    assert "DETAIL" not in capsys.readouterr().out

    print_report(scenario, batch, detailed=True)
    assert "DETAIL" in capsys.readouterr().out


def test_sweep_runs_every_range_value_and_lets_a_scenario_adjust_each_config():
    seen: list[int] = []

    def adjust(baseline: _Config, param: str, config: _Config) -> _Config:
        seen.append(config.n)
        return config

    results = run_sweep(_scenario(sweep_config=adjust), "n", _Config(), 1, 1)

    assert [r["config"].n for r in results] == [1, 2, 3]
    assert seen == [1, 2, 3]


def test_unknown_sweep_parameter_names_the_alternatives(capsys):
    with pytest.raises(typer.Exit) as excinfo:
        run_sweep(_scenario(), "nope", _Config(), 1, 1)

    assert excinfo.value.exit_code == 1
    assert "Unknown parameter 'nope'. Available: ['n']" in capsys.readouterr().err


def test_keyed_series_backfills_a_late_key_with_zeros():
    series = KeyedSeries(lambda result: result, keys=("a",))
    series.collect({"a": 2.0}, 0)
    series.collect({"a": 4.0, "b": 10.0}, 1)

    assert series.summary()["a"]["mean"] == 3.0
    # One zero for the run that predates the key, or the mean would skew high.
    assert series.summary()["b"]["mean"] == 5.0


def test_lifecycle_reports_each_sweep_value(capsys):
    run_lifecycle(_scenario(), _Config(), hours=1, runs=1, sweep="n")

    out = capsys.readouterr().out
    assert out.count("Fake Simulation: 1h x 1 runs") == 3
    assert "Parameter sweep: n" in out


@pytest.mark.parametrize("name", sorted(simulate_cli.SCENARIO_MODULES))
def test_every_real_scenario_section_renders_from_its_own_batch(name, capsys):
    """A section may only read what the batch carries — this is the contract that keeps a fork out."""
    scenario = simulate_cli.load_scenario(name)
    assert scenario.name == name
    batch = run_batch(scenario, scenario.config_type(), 2, 1, seed=3)

    capsys.readouterr()
    for section in scenario.sections:
        section.render(batch)
        assert capsys.readouterr().out, f"{name} section printed nothing"


@pytest.mark.parametrize("name", sorted(simulate_cli.SCENARIO_MODULES))
def test_real_scenario_declares_a_metric_and_curve_for_every_reported_key(name):
    scenario = simulate_cli.load_scenario(name)
    batch = run_batch(scenario, scenario.config_type(), 2, 1)

    for metric in scenario.metrics:
        assert set(batch[metric.key]) == {"mean", "median", "stdev", "min", "max"}
    for curve in scenario.curves:
        assert len(batch[curve.key]) == 2


def test_generic_entry_runs_a_scenario_by_name():
    result = CliRunner().invoke(simulate_cli.app, ["--scenario", "happiness", "--days", "1", "--runs", "1"])

    assert result.exit_code == 0, result.output
    assert "Happiness Simulation: 24h x 1 runs" in result.output


def test_generic_entry_applies_param_overrides():
    result = CliRunner().invoke(
        simulate_cli.app,
        ["--scenario", "happiness", "--days", "1", "--runs", "1", "--param", "working_ratio=0.5"],
    )

    assert result.exit_code == 0, result.output
    assert "working_ratio       = 50% (9 working)" in result.output


def test_generic_entry_rejects_an_unknown_scenario_or_parameter():
    runner = CliRunner()

    unknown_scenario = runner.invoke(simulate_cli.app, ["--scenario", "nope"])
    assert unknown_scenario.exit_code == 2
    assert "Unknown scenario 'nope'" in unknown_scenario.stderr

    unknown_param = runner.invoke(simulate_cli.app, ["--scenario", "happiness", "--param", "bogus=1"])
    assert unknown_param.exit_code == 2
    assert "Unknown parameter 'bogus'" in unknown_param.stderr
