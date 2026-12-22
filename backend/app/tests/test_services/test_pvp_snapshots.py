"""Snapshot freezing: a replay must not move when game_config or equipment changes."""

import hashlib
import json

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.game_config import game_config
from app.crud.dweller import dweller as dweller_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.services.pvp.resolver import resolve_fight
from app.services.pvp.snapshots import POWER_BANDS, build_snapshot, guard_report, power_band


def _hash(journal: list[dict]) -> str:
    return hashlib.sha256(json.dumps(journal, sort_keys=True).encode()).hexdigest()


def _opponent(snapshot: dict) -> dict:
    return {
        "vault_id": "rival",
        "vault_name": "Rival",
        "party_size": 1,
        "power_band": "steady",
        "members": [
            {
                "dweller_id": "rival-1",
                "name": "Rival",
                "power": 50.0,
                "damage_min": 20,
                "damage_max": 30,
                "level_bonus": 4,
            }
        ],
        "tuning": snapshot["tuning"],
    }


@pytest.mark.asyncio
async def test_snapshot_freezes_power_and_level_bonus(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, monkeypatch: pytest.MonkeyPatch
) -> None:
    loaded = await dweller_crud.get(async_session, dweller.id)
    snapshot = build_snapshot(vault, [loaded])
    expected_level_bonus = dweller.level * game_config.combat.level_bonus_multiplier
    before = resolve_fight(snapshot, _opponent(snapshot))

    monkeypatch.setattr(game_config.combat, "level_bonus_multiplier", 9)
    monkeypatch.setattr(
        game_config.combat,
        "weapon_stat_weights",
        {
            "unarmed": {"strength": 1.0},
            "melee": {"strength": 1.0},
            "gun": {"perception": 1.0},
            "energy": {"intelligence": 1.0},
            "heavy": {"endurance": 1.0},
        },
    )
    after = resolve_fight(snapshot, _opponent(snapshot))
    rebuilt = build_snapshot(vault, [loaded])

    assert _hash(before.journal) == _hash(after.journal)
    assert before.outcome == after.outcome
    assert rebuilt["members"][0]["level_bonus"] != snapshot["members"][0]["level_bonus"]
    assert snapshot["members"][0]["level_bonus"] == expected_level_bonus


def test_power_band_is_coarse() -> None:
    assert {band for _, band in POWER_BANDS} <= {"light", "steady", "strong", "elite"}
    assert power_band(0) == "light"
    assert power_band(74) == "light"
    assert power_band(75) == "steady"
    assert power_band(174) == "steady"
    assert power_band(175) == "strong"
    assert power_band(299) == "strong"
    assert power_band(300) == "elite"
    # The top band must be reachable by a legal party: 3 x 134 (Lv50, SPECIAL 10, best weapon).
    assert power_band(402) == "elite"


@pytest.mark.parametrize(
    ("power", "band", "floor", "ceiling"),
    [
        (None, "unguarded", None, None),
        (74, "light", None, 75),
        (75, "steady", 75, 175),
        (174, "steady", 75, 175),
        (175, "strong", 175, 300),
        (299, "strong", 175, 300),
        (300, "elite", 300, None),
    ],
)
async def test_guard_report_public_power_bounds(
    async_session: AsyncSession,
    vault: Vault,
    dweller: Dweller,
    monkeypatch: pytest.MonkeyPatch,
    power: int | None,
    band: str,
    floor: int | None,
    ceiling: int | None,
) -> None:
    # Isolate the level bonus so the real snapshot hits each boundary exactly.
    monkeypatch.setitem(game_config.combat.weapon_stat_weights, "unarmed", {})
    monkeypatch.setattr(game_config.combat, "unarmed_damage_per_strength", 0)
    monkeypatch.setattr(game_config.combat, "level_bonus_multiplier", power or 0)
    guard = await dweller_crud.get(async_session, dweller.id)
    guard.level = 1
    report = guard_report(vault, [guard] if power is not None else [])
    assert report.model_dump() == {"band": band, "min_power": floor, "max_power_exclusive": ceiling}
