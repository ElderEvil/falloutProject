"""Presentation snapshots use actual catalog equipment and race without changing skills."""

import pytest

from app.models.dweller import Dweller
from app.services.catalog_service import load_outfits, load_weapons
from app.services.combat.weapon_skill import attack_effect, combat_body, weapon_skill
from app.utils.item_factory import build_outfit, build_weapon


@pytest.mark.parametrize(
    ("race", "state", "expected"),
    [
        ("human", None, "human"),
        (None, None, "human"),
        ("unknown", None, "human"),
        ("ghoul", "sane", "ghoul"),
        ("ghoul", "wild", "feral"),
        ("ghoul", "feral", "feral"),
        ("super_mutant", "mild", "mutant"),
        ("super_mutant", "average", "mutant"),
        ("super_mutant", "behemoth", "behemoth"),
        ("synth", "gen_1", "synth"),
        ("synth", "gen_2", "synth"),
        ("synth", "gen_3", "human"),
        ("synth", None, "human"),
        ("synth", "unknown", "human"),
    ],
)
def test_body_profiles_follow_identity_and_only_power_armor_overrides(race, state, expected):
    dweller = Dweller(visual_attributes={"race": race, "state_of_being": state})
    assert combat_body(dweller) == expected
    for data in load_outfits():
        dweller.outfit = build_outfit(data, data["rarity"])
        assert combat_body(dweller) == ("power-armor" if data["outfit_type"] == "power_armor" else expected)


def test_catalog_delivery_and_family_exceptions_preserve_skill_selection():
    expected = {
        "Power fist": "punch",
        "Pickaxe": "chop",
        "Pool cue": "thrust",
        "Ripper": "ripper",
        "Surgical Ripper": "ripper",
        "Gauss pistol": "gauss",
        "Gauss rifle": "gauss",
        "Railway rifle": "railway",
        "Tranq gun": "dart",
        "Assaultron head": "discharge",
        "Plasma rifle": "pulse",
        "Gatling laser": "beam",
        "Ultracite Gatling laser": "beam",
        "Junk Jet": "debris",
        "Laser rifle": "beam",
        "10mm pistol": "shot",
        "Flamer": "flame",
        "Fat Man": "arc",
        "Missile launcher": "missile",
    }
    seen = set()
    for data in load_weapons():
        dweller = Dweller()
        dweller.weapon = build_weapon(data, data["rarity"])
        skill = weapon_skill(dweller)
        assert attack_effect(dweller)
        assert attack_effect(dweller, skill)
        assert weapon_skill(dweller) == skill
        if data["name"] in expected:
            assert attack_effect(dweller) == expected[data["name"]]
            seen.add(data["name"])
    assert seen == set(expected)
    assert attack_effect(Dweller()) == "punch"


@pytest.mark.parametrize(("name", "effect"), [("Enhanced Gauss pistol", "gauss"), ("Rusty railway rifle", "railway")])
def test_variant_prefixes_inherit_family_presentation(name, effect):
    data = next(entry for entry in load_weapons() if entry["name"] == name)
    dweller = Dweller()
    dweller.weapon = build_weapon(data, data["rarity"])
    assert attack_effect(dweller) == effect


def test_ripper_cleave_uses_shared_sweep_while_normal_keeps_ripper():
    data = next(entry for entry in load_weapons() if entry["name"] == "Ripper")
    dweller = Dweller()
    dweller.weapon = build_weapon(data, data["rarity"])
    skill = weapon_skill(dweller)
    assert skill.name == "Cleave"
    assert skill.area
    assert attack_effect(dweller) == "ripper"
    assert attack_effect(dweller, skill) == "sweep"
