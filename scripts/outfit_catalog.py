"""Link the outfit names of the item catalog to the original game's clothes.

The game stores a display name per outfit, an item list that points at one clothing piece per sex, and the pieces
themselves. Following those pointers dresses a dweller in the art their item really has.
"""

from __future__ import annotations

import json
import struct
from itertools import pairwise
from pathlib import Path

import UnityPy

CATALOG = Path("backend/app/data/items/outfits")
NAME_KEY = "Outfit_Name_"


def strings(raw: bytes) -> list[tuple[int, str]]:
    """Every aligned, length-prefixed string of a serialized object with its offset."""
    found, at = [], 0
    while at + 4 <= len(raw):
        size = struct.unpack_from("<i", raw, at)[0]
        text = raw[at + 4 : at + 4 + size] if 0 < size < 400 else b""
        try:
            value = text.decode() if len(text) == size else ""
        except UnicodeDecodeError:
            value = ""
        if value and all(char.isprintable() or char in "\n\t" for char in value):
            found.append((at, value))
            at += 4 + (size + 3 & ~3)
        else:
            at += 4
    return found


def linked_outfits(bundle: Path, outfits: set[int]) -> dict[str, list[int]]:
    """Lower-case display names and the clothing pieces of their item."""
    names: dict[str, str] = {}
    items = b""
    for obj in UnityPy.load(str(bundle)).objects:
        if obj.type.name != "MonoBehaviour":
            continue
        raw = bytes(obj.get_raw_data())
        count = raw.count(NAME_KEY.encode())
        if count < 100:
            continue
        if b"Tunnel Snakes" in raw:
            rows = [text for _, text in strings(raw)]
            names |= {
                key: value for key, value in pairwise(rows) if key.startswith(NAME_KEY)
            }
        elif not items:
            items = raw
    result: dict[str, list[int]] = {}
    start = 4
    for at, text in strings(items):
        if not text.startswith(NAME_KEY):
            continue
        # An item lists its clothes before its name; a pointer is a zero file id and an object id.
        found = [
            struct.unpack_from("<i", items, pos)[0]
            for pos in range(start, at, 4)
            if struct.unpack_from("<i", items, pos - 4)[0] == 0
        ]
        pieces = list(dict.fromkeys(pid for pid in found if pid in outfits))
        if text in names and pieces:
            result.setdefault(names[text].lower(), pieces)
        start = at
    return result


def catalog_names() -> list[str]:
    return [
        item["name"]
        for path in sorted(CATALOG.glob("*.json"))
        for item in json.loads(path.read_text())
    ]


# Seasonal items carry internal names, so these are matched by their catalog icon. The original game has no
# firefighter or hazmat suit; its yellow radiation suit is the closest.
ALIASES: dict[str, tuple[str | None, str | None]] = {
    "courser uniform": ("Courser", "Courser"),
    "enclave officer uniform": ("EnclaveOfficerUniform", "EnclaveOfficerUniform"),
    "enclave power armor": ("EnclavePowerArmor", "EnclavePowerArmor"),
    "firefighter suit": ("environment", "environment"),
    "firefighter suit, rad helmet": ("environment", "environment"),
    "hank's power armor": ("PowerArmor_60", "PowerArmor_60"),
    "hazmat suit": ("environment", "environment"),
    "jailhouse rocker": ("GhoulKing", "costume_05"),
    "kellogg's armor": ("Kellogg_Armor", None),
    "legate armor": ("Legate", None),
    "maximus's jacket": ("Maximus Coat", "piper"),
    "mojave wasteland survivor": ("wanderer", "LucyNewVegas"),
    "ncr power armor": ("NCRPowerArmor", "NCRPowerArmor"),
    "orion's explorer gear": ("OrionMoreno_Outfit", "riot"),
    "pioneer overseer suit": ("Claff_Armor", "utility_jump_suit"),
    "regs' dirty black suit": ("SleekSuit_Male", "SleekSuit_Female"),
    "valentine's trench coat": ("NickValentine_TrenchCoat", None),
    # Worn without an item.
    "blue vault suit": ("jumpsuit", "jumpsuit"),
    "vault jumpsuit": ("jumpsuit", "jumpsuit"),
    "vault suit": ("jumpsuit", "jumpsuit"),
    "maternity": (None, "pregnant"),
    "child clothes": ("child_costume", "child_costume"),
}

# The original game draws these for one sex only, but any dweller can equip them. The other sex wears the closest cut
# and colour. Several clothes can share a sheet name; add the piece name after a colon to tell them apart.
STAND_INS = {
    "female": {
        "abraham's relaxedwear": "costume_04",
        "accountant outfit": "costume_03",
        "autumn's uniform": "EnclaveOfficerUniform",
        "bespoke attire": "SleekSuit_Female",
        "business suit": "SleekSuit_Female",
        "clergy outfit": "empress",
        "comedian outfit": "costume_04",
        "confessor cromwell's rags": "hazmat",
        "drag racer": "costume_05",
        "eulogy jones' suit": "SleazySuit",
        "greaser outfit": "costume_05",
        "horror fan outfit": "handyman",
        "kellogg's armor": "wanderer",
        "knight armor": "wanderer",
        "legate armor": "MetalArmor-Female",
        "mayor outfit": "SleekSuit_Female",
        "mechanic jumpsuit": "handyman",
        "medieval ruler outfit": "scribe:ScribeRobe",
        "minuteman uniform": "PrewarCowboyOutfit",
        "mr. house's suit": "SleekSuit_Female",
        "ninja outfit": "Courser",
        "nobility outfit": "scribe:ScribeRobeLegen",
        "paladin danse's power armor": "PowerArmor_60",
        "post-war casanova": "SleazySuit",
        "pre-war suburbanite": "costume_04",
        "professor outfit": "lab",
        "sci-fi fan outfit": "institute_jumpsuit",
        "scribe rothchild's robe": "scribe",
        "sheriff's duster": "RottedDuster",
        "sports fan outfit": "battle_armor",
        "spring casualwear": "costume_04",
        "survivor armor": "wanderer",
        "tattered longcoat": "RottedDuster",
        "tenpenny's suit": "piper",
        "three dog's outfit": "costume_05",
        "tunnel snakes' outfit": "costume_05",
        "valentine's trench coat": "RottedDuster",
        "wrestler outfit": "raider",
    },
    "male": {
        "action wedding dress": "costume_09",
        "agent provocateur": "SleekSuit_Male",
        "bittercup's outfit": "GhoulKing",
        "country girl": "costume_02",
        "doo-wop singer": "costume_05:BowlingShirt",
        "engineer outfit": "battle_armor",
        "librarian outfit": "costume_03",
        "movie fan outfit": "costume_04",
        "piper's outfit": "Maximus Coat",
        "polka dot sundress": "costume_02",
        "republic robes": "king",
        "rural schoolmarm": "costume_03",
        "soda fountain dress": "costume_01:AbrahamSpecial",
        "soldier uniform": "military",
        "surgeon outfit": "surgeon",
        "swing dress": "Mr House",
        "vault socialite": "eulogy",
        "waitress uniform": "costume_04",
        "wedding dress": "costume_09",
    },
}
