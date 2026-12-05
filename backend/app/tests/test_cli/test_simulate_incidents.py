"""Incident balance simulator CLI: determinism, responder-cap regression, and smoke."""

import random
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from click import unstyle
from typer.testing import CliRunner

from app.cli import simulate_incidents as sim_cli
from app.cli.main import cli
from app.cli.simulate_common import run_sweep
from app.cli.simulate_incidents import IncidentConfig, IncidentSimulator
from app.core.enums import HazardTeam, IncidentType, VaultModeEnum
from app.services.combat.incident_sim import DefenderProfile, IncidentOutcome, SimDefender
from app.utils.damage_reductions import DamageReductions


def _profile(label: str, power: float) -> DefenderProfile:
    return DefenderProfile(
        label=label,
        power=power,
        max_health=100,
        reductions_physical=DamageReductions(),
        reductions_fire=DamageReductions(),
    )


def _defender(label: str, power: float = 10.0, health: int = 100) -> SimDefender:
    return SimDefender(profile=_profile(label, power), health=health)


def _invoke(*args: str):
    return CliRunner().invoke(cli, ["simulate-incidents", *args])


def _outcome() -> IncidentOutcome:
    return IncidentOutcome(resolved=True, failed=False, ticks=1, progress=1.0, damage_taken=0, deaths=0)


def _total_damage(run: list[IncidentOutcome]) -> int:
    return sum(outcome.damage_taken for outcome in run)


def _total_ticks(run: list[IncidentOutcome]) -> int:
    return sum(outcome.ticks for outcome in run)


def test_regen_respects_radiation_ceiling():
    cfg = IncidentConfig(heal_per_tick=5)
    sim = IncidentSimulator(cfg)
    defender = SimDefender(profile=_profile("rad", 10.0), health=30, radiation=70)
    vault = sim_cli.VaultState(population=1, adults=1, roster=[defender])
    sim._regen_defenders(vault)
    assert defender.health == 30


def test_simulator_is_deterministic_with_seed_and_differs_across_seeds():
    sim = IncidentSimulator(IncidentConfig(spawn_chance_per_hour=0.8))
    first = sim.run(48, seed=42)
    second = sim.run(48, seed=42)
    assert first.total_incidents == second.total_incidents
    assert first.total_deaths == second.total_deaths
    assert first.incidents_resolved == second.incidents_resolved
    assert first.population_by_hour == second.population_by_hour

    other = sim.run(48, seed=1)
    third = sim.run(48, seed=2)
    assert (other.total_incidents, other.total_deaths) != (third.total_incidents, third.total_deaths)


@pytest.mark.parametrize("resolved", [False, True])
def test_spawn_preserves_active_wave_below_deathclaw_gate(resolved: bool):
    sim = IncidentSimulator(IncidentConfig(spawn_chance_per_hour=3600, max_active_incidents=2))
    vault = sim_cli.VaultState(population=59)
    vault.incidents.append(
        sim_cli.Incident(start_time=0, incident_type=IncidentType.DEATHCLAW_ATTACK, difficulty=4, resolved=resolved)
    )

    assert sim._spawn_incidents(vault, now=3600, last_spawn_time=0, rng=random.Random(0))
    assert (vault.incidents[-1].incident_type == IncidentType.DEATHCLAW_ATTACK) is not resolved


def test_defenders_per_incident_caps_responders():
    cfg = IncidentConfig(spawn_chance_per_hour=1.0, defenders_per_incident=6)
    sim = IncidentSimulator(cfg)
    roster = [_defender(f"d{i}") for i in range(100)]
    vault = sim_cli.VaultState(population=100, adults=100, roster=roster)
    vault.incidents.append(sim_cli.Incident(start_time=0, incident_type=IncidentType.RAIDER_ATTACK, difficulty=2))

    with patch("app.cli.simulate_incidents.resolve_incident", return_value=_outcome()) as mock_resolve:
        sim._resolve_incidents(vault, [], random.Random(0))

    assert mock_resolve.call_count == 1
    responders = mock_resolve.call_args.args[2]
    assert len(responders) == 6


def test_cli_runs_and_prints_report():
    result = _invoke("--days", "1", "--runs", "2")
    assert result.exit_code == 0, result.output
    assert "Incident Simulation" in result.output
    assert "Balance assessment" in result.output


def test_spawn_roll_uses_the_configured_vault_mode(monkeypatch):
    """The sim must hand the vault's mode to the gate; omitting it silently applied the 60-dweller standard floor.

    The spy delegates to the real ``get_spawn_weights`` so the genuine 60/35 thresholds are what decides
    whether deathclaw is in the roll, and only the observation is stubbed.
    """
    seen: list[tuple[int | None, str, bool]] = []
    real_config = sim_cli.game_config.incident
    real_weights = real_config.get_spawn_weights

    def spy_weights(population: int | None = None, mode: str = VaultModeEnum.STANDARD.value) -> dict:
        weights = real_weights(population, mode)
        seen.append((population, mode, IncidentType.DEATHCLAW_ATTACK in weights))
        return weights

    class _IncidentConfigProxy(SimpleNamespace):
        def __getattr__(self, name: str):
            return getattr(real_config, name)

    proxy = _IncidentConfigProxy(get_spawn_weights=spy_weights)
    monkeypatch.setattr(sim_cli, "game_config", SimpleNamespace(incident=proxy))

    for mode in (VaultModeEnum.SURVIVAL.value, VaultModeEnum.STANDARD.value):
        sim = IncidentSimulator(IncidentConfig(spawn_chance_per_hour=3600, vault_mode=mode))
        vault = sim_cli.VaultState(population=40, adults=40, children=0)
        sim._spawn_incidents(vault, now=3600, last_spawn_time=0, rng=random.Random(0))

    assert seen == [
        (40, VaultModeEnum.SURVIVAL.value, True),
        (40, VaultModeEnum.STANDARD.value, False),
    ]


def test_cli_accepts_a_vault_mode_flag():
    result = _invoke("--days", "1", "--runs", "2", "--vault-mode", VaultModeEnum.SURVIVAL.value)
    assert result.exit_code == 0, result.output


def test_empty_real_roster_stays_empty():
    result = IncidentSimulator(IncidentConfig(spawn_chance_per_hour=0)).run(1, seed=7, base_roster=[])
    assert result.population_by_hour == [0]


def test_population_sweep_changes_actual_starting_population():
    results = run_sweep(sim_cli.SCENARIO, "starting_dwellers", IncidentConfig(spawn_chance_per_hour=0), 1, 1)
    assert [result["pop_curve"][0] for result in results] == sim_cli.SWEEP_RANGES["starting_dwellers"]


def test_matchup_is_deterministic_with_seed():
    first = sim_cli.run_matchup(IncidentConfig(), IncidentType.FIRE, 2, 50, seed=11)
    second = sim_cli.run_matchup(IncidentConfig(), IncidentType.FIRE, 2, 50, seed=11)
    assert [(o.resolved, o.ticks, o.damage_taken) for o in first] == [
        (o.resolved, o.ticks, o.damage_taken) for o in second
    ]


def test_matchup_fire_team_responds_stronger_than_unassigned_roster():
    plain = sim_cli.run_matchup(IncidentConfig(), IncidentType.FIRE, 4, 200, seed=3)
    team = sim_cli.run_matchup(
        IncidentConfig(hazard_team=HazardTeam.FIRE, team_size=3), IncidentType.FIRE, 4, 200, seed=3
    )
    assert sum(o.damage_taken for o in team) < sum(o.damage_taken for o in plain)


def test_matchup_cli_prints_report():
    result = _invoke("--matchup", "RADSCORPION_ATTACK:4", "--runs", "100", "--seed", "7")
    assert result.exit_code == 0, result.output
    assert "Matchup: RADSCORPION_ATTACK difficulty 4" in result.output


@pytest.mark.parametrize(
    ("args", "expected_code", "expected_text"),
    [
        (("--matchup", "NOT_A_TYPE:2", "--runs", "1"), None, None),
        (
            ("--matchup", "FIRE:2", "--runs", "1", "--vault-id", "00000000-0000-0000-0000-000000000000"),
            2,
            "--vault-id",
        ),
        (("--runs", "0"), 2, "--runs"),
    ],
)
def test_matchup_cli_rejects_invalid_invocations(args, expected_code, expected_text):
    result = _invoke(*args)
    if expected_code is None:
        assert result.exit_code != 0
        return
    assert result.exit_code == expected_code
    assert expected_text in unstyle(result.output)


@pytest.mark.parametrize("runs", [10, 3])
def test_matchup_zero_responders_reports_unopposed_instead_of_crashing(runs: int):
    cfg = IncidentConfig(defenders_per_incident=0)
    run = sim_cli.run_matchup(cfg, IncidentType.RAIDER_ATTACK, 2, runs, seed=3)
    expected_ticks = cfg.response_grace_seconds // cfg.incident_dt + 1
    assert len(run) == runs
    assert all(outcome.failed and not outcome.resolved for outcome in run)
    # Unopposed matchup runs wait out the configured grace, like the live engine.
    assert all(outcome.ticks == expected_ticks for outcome in run)
    assert sum(outcome.damage_taken for outcome in run) == 0
    assert sum(outcome.deaths for outcome in run) == 0


def test_resolve_incidents_passes_configured_grace():
    cfg = IncidentConfig(response_rate=0.0)
    sim = IncidentSimulator(cfg)
    vault = sim_cli.VaultState(population=1, adults=1, roster=[_defender("d0")])
    vault.incidents.append(sim_cli.Incident(start_time=0, incident_type=IncidentType.RAIDER_ATTACK, difficulty=2))
    resolution_times: list[int] = []

    with patch("app.cli.simulate_incidents.resolve_incident", wraps=sim_cli.resolve_incident) as spy_resolve:
        sim._resolve_incidents(vault, resolution_times, random.Random(0))

    assert spy_resolve.call_count == 1
    assert spy_resolve.call_args.kwargs["response_grace_seconds"] == cfg.response_grace_seconds
    assert vault.incidents[0].resolved is True
    assert vault.incidents_failed == 1
    assert resolution_times == [cfg.response_grace_seconds // cfg.incident_dt + 1]


def test_matchup_cli_accepts_team_size_and_outfit_count():
    result = _invoke(
        "--matchup",
        "FIRE:4",
        "--runs",
        "5",
        "--seed",
        "1",
        "--hazard-team",
        "fire",
        "--team-size",
        "0",
        "--outfit-count",
        "3",
    )
    assert result.exit_code == 0, result.output


def test_four_defender_conditions_isolate_team_place_from_matching_gear():
    seed = 20261012

    def run(incident_type: IncidentType, **config_overrides) -> list[IncidentOutcome]:
        return sim_cli.run_matchup(IncidentConfig(**config_overrides), incident_type, 4, 200, seed=seed)

    # Same seed and roster size across runs, so only the condition varies.
    plain = run(IncidentType.FIRE)
    gear_only = run(IncidentType.FIRE, hazard_team=HazardTeam.FIRE, team_size=0, outfit_count=3)
    team_only = run(IncidentType.FIRE, hazard_team=HazardTeam.FIRE, team_size=3, outfit_count=0)
    team_gear = run(IncidentType.FIRE, hazard_team=HazardTeam.FIRE, team_size=3, outfit_count=3)

    # Fire is not a guaranteed win after #1221; mitigation must not reduce wins.
    assert sum(outcome.resolved for outcome in team_gear) >= sum(outcome.resolved for outcome in plain)
    assert _total_damage(gear_only) < _total_damage(plain)
    assert _total_damage(team_only) < _total_damage(plain)
    assert _total_damage(team_gear) < _total_damage(plain)
    assert _total_damage(team_gear) <= _total_damage(gear_only)
    assert _total_damage(team_gear) <= _total_damage(team_only)
    assert _total_ticks(team_gear) <= _total_ticks(plain)


def test_benched_team_and_mismatched_team_earn_no_matching_bonus():
    seed = 20261012

    plain_fire = sim_cli.run_matchup(IncidentConfig(), IncidentType.FIRE, 4, 200, seed=seed)
    bench_fire = sim_cli.run_matchup(
        IncidentConfig(hazard_team=HazardTeam.FIRE, team_size=0, outfit_count=0), IncidentType.FIRE, 4, 200, seed=seed
    )
    assert (_total_damage(bench_fire), _total_ticks(bench_fire)) == (
        _total_damage(plain_fire),
        _total_ticks(plain_fire),
    )

    # A fire team in fire suits gains nothing against a radiation hazard: identical to
    # the same gear worn with no place, so the team tag itself is proven inert here.
    rad_gear = sim_cli.run_matchup(
        IncidentConfig(hazard_team=HazardTeam.FIRE, team_size=0, outfit_count=3),
        IncidentType.RADSCORPION_ATTACK,
        4,
        200,
        seed=seed,
    )
    rad_mismatched = sim_cli.run_matchup(
        IncidentConfig(hazard_team=HazardTeam.FIRE, team_size=3, outfit_count=3),
        IncidentType.RADSCORPION_ATTACK,
        4,
        200,
        seed=seed,
    )
    assert [(o.damage_taken, o.radiation_gained, o.ticks) for o in rad_mismatched] == [
        (o.damage_taken, o.radiation_gained, o.ticks) for o in rad_gear
    ]
