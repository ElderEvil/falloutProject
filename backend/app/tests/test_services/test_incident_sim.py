from dataclasses import replace
from uuid import uuid4

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, GenderEnum, HazardTeam, IncidentType, RarityEnum
from app.core.game_config import game_config
from app.schemas.dweller import DwellerCreate
from app.services.combat import incident_math
from app.services.combat.incident_service import incident_service
from app.services.combat.incident_sim import DefenderProfile, IncidentOutcome, SimDefender, resolve_incident
from app.services.combat.incident_sim_roster import snapshot_vault_defenders, synthetic_defenders
from app.tests.factory.dwellers import create_random_common_dweller
from app.tests.test_services._hazard_team_helpers import raise_incident
from app.utils.combat import combat_power
from app.utils.damage_reductions import DamageReductions
from app.utils.exceptions import ResourceNotFoundException


def _defender(power: float, health: int = 100) -> SimDefender:
    profile = DefenderProfile(
        label="d",
        power=power,
        max_health=health,
        reductions_physical=DamageReductions(),
        reductions_fire=DamageReductions(),
    )
    return SimDefender(profile=profile, health=health)


def _profiled(
    power: float,
    *,
    health: int = 100,
    radiation: int = 0,
    teams: frozenset[HazardTeam] = frozenset(),
    reductions_physical: DamageReductions | None = None,
    reductions_fire: DamageReductions | None = None,
    reductions_radiation: DamageReductions | None = None,
) -> SimDefender:
    """A defender with explicit team membership and per-channel reductions."""
    profile = DefenderProfile(
        label="d",
        power=power,
        max_health=health,
        reductions_physical=reductions_physical or DamageReductions(),
        reductions_fire=reductions_fire or DamageReductions(),
        reductions_radiation=reductions_radiation or DamageReductions(),
        teams=teams,
    )
    return SimDefender(profile=profile, health=health, radiation=radiation)


def _synth(count: int, *, hazard_team: HazardTeam | None = None, team_size: int = 0, outfit_count=None):
    return synthetic_defenders(
        count,
        avg_special=4.0,
        avg_weapon_damage=10.0,
        avg_level=5,
        hazard_team=hazard_team,
        team_size=team_size,
        outfit_count=outfit_count,
    )


def _fixed_crew(count: int, *, team: HazardTeam | None = None, outfit_count: int | None = None) -> list[SimDefender]:
    return [
        SimDefender(profile=profile, health=profile.max_health)
        for profile in _synth(
            count, hazard_team=team, team_size=count if team is not None else 0, outfit_count=outfit_count
        )
    ]


def test_team_response_bonus_shortens_containment():
    plain = resolve_incident(IncidentType.FIRE, 2, [_profiled(12), _profiled(12)], dt=2)
    fire = frozenset({HazardTeam.FIRE})
    team = resolve_incident(IncidentType.FIRE, 2, [_profiled(12, teams=fire), _profiled(12, teams=fire)], dt=2)
    assert plain.resolved
    assert team.resolved
    # 24 power -> 0.048 containment/tick (21 ticks); int(24 * 1.4) = 33 power -> 0.066/tick (16 ticks).
    assert plain.ticks == 21
    assert team.ticks == 16


def test_team_hazard_resist_reduces_damage():
    plain = resolve_incident(IncidentType.FIRE, 4, [_profiled(1000), _profiled(1000)], dt=2)
    team = resolve_incident(
        IncidentType.FIRE, 4, [_profiled(1000, teams=frozenset({HazardTeam.FIRE})), _profiled(1000)], dt=2
    )
    assert plain.resolved
    assert team.resolved
    # The responder-relative containment floor keeps even this crew at ten rounds.
    assert plain.ticks == 11
    assert team.ticks == 11
    # 2 containment damage split 1/1 per round: the active member resists 1 -> int(1 * 0.8) = 0.
    assert plain.damage_taken == 22
    assert team.damage_taken == 11


def test_team_membership_ignored_for_incidents_without_a_team():
    def _run(teams: list[frozenset[HazardTeam]]) -> IncidentOutcome:
        return resolve_incident(IncidentType.RAIDER_ATTACK, 2, [_profiled(12, teams=team) for team in teams], dt=2)

    plain = _run([frozenset(), frozenset()])
    tagged = _run([frozenset({HazardTeam.FIRE}), frozenset({HazardTeam.RADIATION})])
    assert (plain.ticks, plain.damage_taken) == (tagged.ticks, tagged.damage_taken)


def test_radiation_accumulates_only_for_radioactive_hazards():
    # RAD = min(taken - 1, taken // 2): 3 damage -> 1, then 2 per tick over two ticks -> 2.
    fast = resolve_incident(IncidentType.RADSCORPION_ATTACK, 3, [_profiled(1000, health=1000)], dt=2)
    assert (fast.resolved, fast.ticks, fast.damage_taken, fast.radiation_gained) == (True, 1, 3, 1)
    slow = resolve_incident(IncidentType.RADSCORPION_ATTACK, 2, [_profiled(100, health=1000)], dt=2)
    assert (slow.resolved, slow.ticks, slow.damage_taken, slow.radiation_gained) == (True, 2, 4, 2)
    fire = resolve_incident(IncidentType.FIRE, 2, [_profiled(1000, health=1000)], dt=2)
    assert fire.radiation_gained == 0


def test_radiation_resist_blocks_radiation_gain():
    hazmat = DamageReductions(shares=(1.0,))
    outcome = resolve_incident(
        IncidentType.RADSCORPION_ATTACK,
        3,
        [_profiled(1000, health=1000, teams=frozenset({HazardTeam.RADIATION}), reductions_radiation=hazmat)],
        dt=2,
    )
    assert outcome.radiation_gained == 0


def test_radiation_ceiling_clamps_health():
    responder = _profiled(1000, health=100, radiation=80)
    outcome = resolve_incident(IncidentType.RADSCORPION_ATTACK, 3, [responder], dt=2)
    assert outcome.resolved
    # taken 3 -> 97, rad 80+1=81 -> ceiling max(1, 100-81) = 19.
    assert outcome.damage_taken == 3
    assert responder.radiation == 81
    assert responder.health == 19


def test_split_damage_distributes_base_and_remainder():
    assert incident_math.split_damage(5, 2) == [3, 2]
    assert incident_math.split_damage(10, 3) == [4, 3, 3]
    assert incident_math.split_damage(0, 3) == [0, 0, 0]
    assert incident_math.split_damage(-5, 2) == [0, 0]
    assert incident_math.split_damage(7, 0) == []
    assert incident_math.split_damage(7, -2) == []


def test_golden_non_fire_ticks_to_win():
    # difficulty 2 → raw threat 20, effective 40 after the 2.0 mid-tier health multiplier;
    # power 50 → 20 progress per 2s tick → win at int(progress) >= 4 on tick 8.
    outcome = resolve_incident(IncidentType.RAIDER_ATTACK, 2, [_defender(50.0, health=1000)], dt=2)
    assert outcome.resolved
    assert not outcome.failed
    assert outcome.ticks == 8
    assert outcome.progress == pytest.approx(4.0)


def test_golden_fire_ticks_to_win():
    # difficulty 2 → threat 20; power 25 → 0.05 containment per 2s tick → win at progress >= 1 (tick 20).
    outcome = resolve_incident(IncidentType.FIRE, 2, [_defender(25.0, health=1000)], dt=2)
    assert outcome.resolved
    assert not outcome.failed
    assert outcome.ticks == 20
    assert outcome.progress == pytest.approx(1.0)


def test_containment_floor_keeps_a_strong_crew_to_ten_rounds():
    # 1000 power vs threat 30 would contain in one tick; the responder-relative floor
    # raises effective threat to 400 so containment takes at least the configured ten rounds.
    outcome = resolve_incident(IncidentType.FIRE, 3, [_defender(1000.0, health=100_000)], dt=2)
    assert outcome.resolved
    assert outcome.ticks in (10, 11)
    assert outcome.ticks >= 10
    assert outcome.progress >= 1.0


def test_incident_math_reads_configured_pacing_divisors(monkeypatch):
    monkeypatch.setattr(game_config.combat, "incident_threat_damage_divisor", 5)
    monkeypatch.setattr(game_config.combat, "incident_containment_progress_divisor", 10)
    assert incident_math.damage_to_dwellers(50, 2) == pytest.approx(20.0)
    assert incident_math.containment_damage(50, 2) == pytest.approx(10.0)
    assert incident_math.containment_progress(50, 50, 2) == pytest.approx(0.2)


def test_containment_damage_is_half_of_combat_damage():
    assert incident_math.containment_damage(40, 2) == pytest.approx(incident_math.damage_to_dwellers(40, 2) / 2)


def test_lone_routine_defender_survives_a_difficulty_three_hazard():
    # Slice 3a softened threat damage: a lone level-5 defender now finishes — and lives
    # through — a difficulty-3 hazard, instead of dying at the escalation deadline.
    solo = _fixed_crew(1)[0]
    outcome = resolve_incident(IncidentType.RADSCORPION_ATTACK, 3, [solo], dt=2)
    assert outcome.resolved
    assert outcome.deaths == 0
    assert outcome.damage_taken < solo.profile.max_health


def test_fire_containment_takes_several_rounds_for_a_prepared_crew():
    # Slice 3a lengthened containment: even a trained fire crew needs several rounds to
    # contain a difficulty-4 fire, where it used to be over in one or two ticks.
    crew = _fixed_crew(3, team=HazardTeam.FIRE, outfit_count=3)
    outcome = resolve_incident(IncidentType.FIRE, 4, crew, dt=2)
    assert outcome.resolved
    assert outcome.deaths == 0
    assert outcome.ticks >= 4


def test_top_difficulty_intruder_still_overwhelms_a_lone_defender():
    # Hard encounters stay costly: a lone defender cannot stop a difficulty-10 deathclaw.
    outcome = resolve_incident(IncidentType.DEATHCLAW_ATTACK, 10, [_fixed_crew(1)[0]], dt=2)
    assert outcome.failed
    assert not outcome.resolved
    assert outcome.deaths == 1


@pytest.mark.asyncio
async def test_live_round_engine_matches_offline_kernel_fire_pacing(
    async_session: AsyncSession, room_with_dwellers: dict
) -> None:
    # Both paths call ``incident_math``, so the retuned containment pacing must land on the
    # same round count live (``process_incident``) as offline (``resolve_incident``).
    room = room_with_dwellers["room"]
    incident = await raise_incident(async_session, room, IncidentType.FIRE)
    profiles = await snapshot_vault_defenders(async_session, room.vault_id)
    offline = resolve_incident(
        IncidentType.FIRE,
        incident.difficulty,
        [SimDefender(profile=profile, health=profile.max_health) for profile in profiles],
        dt=2,
    )
    rounds = 0
    while rounds < offline.ticks + 5:
        await incident_service.process_incident(async_session, incident, 2)
        rounds += 1
        await async_session.refresh(incident)
        if incident.status.value in ("resolved", "failed"):
            break
    assert offline.resolved
    assert incident.status.value == "resolved"
    assert rounds == offline.ticks


def test_no_defenders_fails_on_first_round_without_spread():
    # With spread disabled production fails the first no-defender round — the
    # kernel must not burn sub-ticks to the duration (idle-time inflation).
    outcome = resolve_incident(IncidentType.RAIDER_ATTACK, 1, [], dt=2, duration=60)
    assert outcome.failed
    assert not outcome.resolved
    assert outcome.ticks == 1
    assert outcome.damage_taken == 0
    assert outcome.deaths == 0


def test_no_defenders_consumes_grace_and_one_window_per_allowed_spread():
    """An unopposed incident fails after the grace period plus one window per spread it was allowed.

    ``effective_duration`` is ``response_grace_seconds + duration * max_spread_count`` — the grace
    period is not a spread window, so it is added once, not multiplied.
    """
    no_spread = resolve_incident(
        IncidentType.FIRE, 1, [], dt=2, duration=30, max_spread_count=0, response_grace_seconds=40
    )
    one_spread = resolve_incident(
        IncidentType.FIRE, 1, [], dt=2, duration=30, max_spread_count=1, response_grace_seconds=40
    )
    assert no_spread.failed
    assert one_spread.failed
    assert no_spread.ticks == 21  # 40s grace, closed on the tick that crosses it
    assert one_spread.ticks == 35  # 40s grace + one 30s spread window


def test_outcome_depends_on_responder_power_not_population():
    six = [_defender(10.0, health=100) for _ in range(6)]
    three = [_defender(20.0, health=100) for _ in range(3)]
    a = resolve_incident(IncidentType.RAIDER_ATTACK, 2, six, dt=2)
    b = resolve_incident(IncidentType.RAIDER_ATTACK, 2, three, dt=2)
    assert a.resolved == b.resolved
    assert a.ticks == b.ticks
    assert a.progress == pytest.approx(b.progress)


def test_synthetic_defenders_are_formula_locked():
    profiles = _synth(3)
    assert len(profiles) == 3
    unarmed_weight_sum = sum(game_config.combat.weapon_stat_weights["unarmed"].values())
    for profile in profiles:
        # Unarmed stat weights (0.6 by default) plus weapon damage and the level bonus; the
        # synthetic defender is armed, so the unarmed fists damage does not apply.
        assert profile.power == pytest.approx(4.0 * unarmed_weight_sum + 10.0 + 5 * 2)
        assert (
            profile.max_health
            == game_config.leveling.base_max_health + (5 - 1) * game_config.leveling.hp_gain_per_level
        )
        assert profile.reductions_physical.apply(10) == 10
        assert profile.reductions_fire.apply(10) == 10


def test_synthetic_level_one_health_is_game_config_base() -> None:
    profile = synthetic_defenders(1, avg_special=4.0, avg_weapon_damage=10.0, avg_level=1)[0]
    assert profile.max_health == game_config.leveling.base_max_health


def test_synthetic_fire_team_wears_catalog_firefighter_suit():
    profiles = _synth(4, hazard_team=HazardTeam.FIRE, team_size=2)
    assert [profile.teams for profile in profiles] == [frozenset({HazardTeam.FIRE})] * 2 + [frozenset()] * 2
    assert profiles[0].reductions_fire.combined_share == pytest.approx(0.5)
    assert profiles[0].reductions_radiation.apply(4) == 4


def test_synthetic_radiation_team_wears_catalog_hazmat_suit():
    profiles = _synth(2, hazard_team=HazardTeam.RADIATION, team_size=1)
    assert profiles[0].teams == frozenset({HazardTeam.RADIATION})
    assert profiles[1].teams == frozenset()
    # Hazmat suit blocks catalog radiation entirely (share 1.0, capped at MAX_RESIST_PCT).
    assert profiles[0].reductions_radiation.apply(4) == 0


def test_synthetic_outfit_count_decouples_gear_from_team_places():
    # The four-condition balance playtest needs to isolate the team place from the matching
    # gear, so ``outfit_count`` sets who wears the catalog suit independently of ``team_size``.
    gear_only = _synth(3, hazard_team=HazardTeam.FIRE, team_size=0, outfit_count=3)
    assert [profile.teams for profile in gear_only] == [frozenset()] * 3
    assert all(profile.reductions_fire.combined_share == pytest.approx(0.5) for profile in gear_only)

    team_only = _synth(3, hazard_team=HazardTeam.FIRE, team_size=3, outfit_count=0)
    assert [profile.teams for profile in team_only] == [frozenset({HazardTeam.FIRE})] * 3
    assert all(profile.reductions_fire.combined_share == pytest.approx(0.0) for profile in team_only)

    # Omitting outfit_count keeps the Slice 1 default: places and gear go together.
    both = _synth(3, hazard_team=HazardTeam.FIRE, team_size=3)
    assert [profile.teams for profile in both] == [frozenset({HazardTeam.FIRE})] * 3
    assert all(profile.reductions_fire.combined_share == pytest.approx(0.5) for profile in both)


@pytest.mark.asyncio
async def test_snapshot_vault_defenders_only_healthy_adults(async_session: AsyncSession, vault):
    data = create_random_common_dweller()
    adult = await crud.dweller.create(async_session, obj_in=DwellerCreate(**{**data, "level": 5}, vault_id=vault.id))
    child = DwellerCreate(
        **{
            **data,
            "age_group": AgeGroupEnum.CHILD,
            "is_adult": False,
            "level": 1,
            "max_health": 50,
            "health": 50,
            "rarity": RarityEnum.COMMON,
        },
        vault_id=vault.id,
    )
    await crud.dweller.create(async_session, obj_in=child)
    await crud.dweller.create(async_session, obj_in=DwellerCreate(**{**data, "health": 0}, vault_id=vault.id))
    await async_session.commit()

    profiles = await snapshot_vault_defenders(async_session, vault.id)
    assert len(profiles) == 1
    assert profiles[0].label == adult.display_name
    assert profiles[0].max_health == adult.effective_max_health
    loaded = await crud.dweller.get(async_session, adult.id)
    assert profiles[0].power == pytest.approx(combat_power(loaded))


async def test_synthetic_and_snapshot_rosters_share_max_health_rule(async_session: AsyncSession, vault, dweller):
    # Same level, no radiation or pet: both roster sources report one max health (#1707).
    level = 5
    max_health = game_config.leveling.base_max_health + (level - 1) * game_config.leveling.hp_gain_per_level
    dweller.level = level
    dweller.radiation = 0
    dweller.max_health = max_health
    dweller.health = max_health
    async_session.add(dweller)
    await async_session.commit()

    snapshot = await snapshot_vault_defenders(async_session, vault.id)
    synthetic = _synth(1)
    assert [profile.max_health for profile in snapshot] == [profile.max_health for profile in synthetic] == [max_health]


def test_defended_fight_continues_past_no_responder_deadline():
    outcome = resolve_incident(IncidentType.RAIDER_ATTACK, 2, [_defender(1, health=10000)], dt=2, duration=2)
    assert outcome.resolved
    assert not outcome.failed
    assert outcome.ticks > 1


def test_threat_baseline_changes_combat_damage():
    normal = resolve_incident(IncidentType.RAIDER_ATTACK, 1, [_defender(1000)], dt=2, base_raider_power=10)
    stronger = resolve_incident(IncidentType.RAIDER_ATTACK, 1, [_defender(1000)], dt=2, base_raider_power=20)
    assert stronger.damage_taken > normal.damage_taken
    assert stronger.progress < normal.progress


async def test_snapshot_rejects_unknown_vault(async_session: AsyncSession):
    with pytest.raises(ResourceNotFoundException):
        await snapshot_vault_defenders(async_session, uuid4())


@pytest.mark.asyncio
async def test_snapshot_defender_pet_reduction_applied_once_per_round(async_session: AsyncSession, vault, dweller):
    # The snapshot precomputes the pet share once; a round applies it once, never twice.
    # Equipped through the real CRUD path, so the snapshot must eager-load the pet itself
    # (see ``test_pet_eager_loads``); the round engine then only applies the precomputed
    # ``DamageReductions`` — it must not fold the pet share in again.
    pet = await crud.pet.create(async_session, {"name": "Pallas's Cat", "rarity": RarityEnum.LEGENDARY, "value": 500})
    await crud.pet.equip(db_session=async_session, item_id=pet.id, dweller_id=dweller.id)
    profile = (await snapshot_vault_defenders(async_session, vault.id))[0]
    assert profile.reductions_physical.shares == (0.25,)
    # Keep the snapshot's precomputed reductions; raise power only so the round
    # resolves in one tick, making damage_taken exactly one application.
    responders = [SimDefender(profile=replace(profile, power=4000.0), health=100_000)]
    base_raider_power = 200.0
    outcome = resolve_incident(IncidentType.RAIDER_ATTACK, 1, responders, dt=2, base_raider_power=base_raider_power)
    assert outcome.resolved
    assert outcome.ticks == 1
    incoming = max(0, int(incident_math.damage_to_dwellers(1 * base_raider_power, 2)))
    share = incident_math.split_damage(incoming, 1)[0]
    applied_once = profile.reductions_physical.apply(share)
    applied_twice = int(share * (1.0 - 0.25) ** 2)
    assert applied_once != applied_twice, "shares must differ to make the single-application check meaningful"
    assert outcome.damage_taken == applied_once
    assert outcome.damage_taken != applied_twice
