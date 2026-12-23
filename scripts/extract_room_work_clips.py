#!/usr/bin/env python3
r"""Extract Fallout Shelter room work animation mappings from the APK.

Reads the local Android APK data bundle and writes
``frontend/src/modules/dwellers/models/roomWorkClips.json``. Every
``RoomDwellerPosition`` component attached to a room section prefab stores one
dweller work slot: its room visual ``Level`` (tier), its numbered ``Path``
(capacity slot), and the controller work state that plays there.

Room prefab names encode the footprint and tier layout:

- ``Section<Room><N>`` is the room with ``N`` merged sections (1/2/3 segments,
  capacity ``2 * N`` dwellers).
- Its ``Level01``/``Level02``/``Level03`` paths are the room's tier 1/2/3
  upgrades. Path numbers ``_Path1``..``_Path<2*N>`` order the worker slots.

The emitted JSON maps each canonical room name to sections -> tier -> ordered
clip keys (drawn from ``extract_fallout_dweller_motion.STATES``). ``BuildingGun``
is kept verbatim in the data; the frontend substitutes a fixed-room clip because
that source animation walks across the room. Format the output with
``cd frontend && pnpm exec vp fmt src/modules/dwellers/models/roomWorkClips.json``
after regeneration. Example::

    uv run --with UnityPy --with pillow --with numpy python \\
        scripts/extract_room_work_clips.py \\
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \\
        --out frontend/src/modules/dwellers/models/roomWorkClips.json
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import UnityPy
from UnityPy.files import BundleFile

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import extract_fallout_dweller_motion as motion

# Canonical room name -> (prefab prefix, merged-section counts present in the APK).
ROOM_PREFABS: dict[str, tuple[str, tuple[int, ...]]] = {
    "Power Generator": ("SectionGeothermal", (1, 2, 3)),
    "Nuclear reactor": ("SectionEnergy2", (1, 2, 3)),
    "Diner": ("SectionCafeteria", (1, 2, 3)),
    "Water Treatment": ("SectionWaterPlant", (1, 2, 3)),
    "Water purification": ("SectionWater2", (1, 2, 3)),
    "Medbay": ("SectionMedBay", (1, 2, 3)),
    "Science Lab": ("SectionScienceLab", (1, 2, 3)),
    "Radio studio": ("SectionRadio", (1, 2, 3)),
    "Garden": ("SectionHydroponic", (1, 2, 3)),
    "Nuka-Cola bottler": ("SectionNukaColaPlant", (1, 2, 3)),
    "Weapon workshop": ("SectionWeaponFactory", (3,)),
    "Outfit workshop": ("SectionOutfitFactory", (3,)),
    "Theme workshop": ("SectionDecorationFactory", (3,)),
    "Weight room": ("SectionGym", (1, 2, 3)),
    "Athletics room": ("SectionDojo", (1, 2, 3)),
    "Armory": ("SectionArmory", (1, 2, 3)),
    "Classroom": ("SectionClassroom", (1, 2, 3)),
    "Fitness room": ("SectionSuperRoom2", (1, 2, 3)),
    "Lounge": ("SectionBar", (1, 2, 3)),
    "Game room": ("SectionCasino", (1, 2, 3)),
    "Storage room": ("SectionStorage", (1, 2, 3)),
    "Barbershop": ("SectionBarberShop", (2,)),
}

PATH_RE = re.compile(r"^Level(\d+)_Path(\d+)$")
PRINTABLE_RE = re.compile(rb"[\x20-\x7e]{2,}")
WORK_STATES = {
    state
    for state, clip in motion.STATES.items()
    if clip.startswith("work") or clip in {"sit", "idle"}
}


def script_classes(data_dir: Path) -> dict[int, str]:
    """Return the Unity MonoScript class-name map from base.unity3d."""
    env = UnityPy.load(str(data_dir / "base.unity3d"))
    outer = next(iter(env.files.values()))
    if not isinstance(outer, BundleFile):
        raise TypeError("Expected base.unity3d asset bundle")
    manager = outer.files["globalgamemanagers.assets"]
    classes: dict[int, str] = {}
    for oid, obj in manager.objects.items():
        if obj.type.name != "MonoScript":
            continue
        try:
            data = obj.read()
        except AttributeError, KeyError, TypeError, ValueError, struct.error:
            data = None
        if data is not None:
            classes[oid] = getattr(data, "m_ClassName", "")
    return classes


def load_bundle(path: Path) -> dict[str, Any]:
    """Return the inner asset files from a Unity bundle."""
    env = UnityPy.load(str(path))
    outer = next(iter(env.files.values()))
    if not isinstance(outer, BundleFile):
        raise TypeError(f"Expected a Unity asset bundle at {path}")
    return outer.files


def extract(files: dict[str, Any], classes: dict[int, str]) -> dict[str, Any]:
    """Collect the per-room work clip table from RoomDwellerPosition components."""
    root_lookup = {
        f"{prefix}{sections}": (room, sections)
        for room, (prefix, counts) in ROOM_PREFABS.items()
        for sections in counts
    }
    # room -> sections -> tier -> path -> clip
    found: dict[str, dict[str, dict[str, dict[int, str]]]] = defaultdict(
        lambda: defaultdict(lambda: defaultdict(dict))
    )
    seen_roots: set[str] = set()
    for sf in files.values():
        if not hasattr(sf, "objects"):
            continue
        game_objects: dict[int, str] = {}
        for oid, obj in sf.objects.items():
            if obj.type.name != "GameObject":
                continue
            try:
                name = obj.read().m_Name
            except AttributeError, KeyError, TypeError, ValueError, struct.error:
                name = None
            if name:
                game_objects[oid] = name
        for obj in sf.objects.values():
            if obj.type.name != "MonoBehaviour":
                continue
            try:
                script_id = obj.read(check_read=False).m_Script.m_PathID
            except AttributeError, KeyError, TypeError, ValueError, struct.error:
                script_id = None
            if classes.get(script_id) != "RoomDwellerPosition":
                continue
            raw = obj.get_raw_data()
            if len(raw) < 12:
                continue
            go_id = struct.unpack_from("<q", raw, 4)[0]
            root_name = game_objects.get(go_id)
            if root_name not in root_lookup:
                continue
            strings = [m.group().decode("latin1") for m in PRINTABLE_RE.finditer(raw)]
            path_name = next((text for text in strings if PATH_RE.match(text)), None)
            if path_name is None:
                continue
            state = next((text for text in strings if text in WORK_STATES), None)
            if state is None:
                continue
            room, sections = root_lookup[root_name]
            seen_roots.add(root_name)
            match = PATH_RE.fullmatch(path_name)
            if match is None:
                continue
            tier, slot = (int(group) for group in match.groups())
            slots = found[room][str(sections)][str(tier)]
            if slot in slots:
                raise ValueError(f"{root_name} tier {tier} has duplicate slot {slot}")
            slots[slot] = motion.STATES[state]

    missing = sorted(set(root_lookup) - seen_roots)
    if missing:
        raise SystemExit(f"Missing APK room prefabs: {', '.join(missing)}")

    rooms: dict[str, Any] = {}
    for room in ROOM_PREFABS:
        sections_out: dict[str, Any] = {}
        for sections, tiers in sorted(
            found[room].items(), key=lambda item: int(item[0])
        ):
            tiers_out: dict[str, Any] = {}
            for tier, slots in sorted(tiers.items(), key=lambda item: int(item[0])):
                count = int(sections) * 2
                # Barbershop tier 1 ships three positions for its four capacity slots;
                # the fourth resolves through the slot cycle in the frontend.
                if len(slots) != count and not (room == "Barbershop" and tier == "1"):
                    raise ValueError(
                        f"{room} sections {sections} tier {tier}: {len(slots)} positions for capacity {count}"
                    )
                tiers_out[tier] = [slots[slot] for slot in sorted(slots)]
            sections_out[sections] = tiers_out
        rooms[room.lower()] = sections_out

    return {
        "source": (
            "Fallout Shelter 2.8.0 OBB data.unity3d RoomDwellerPosition components; "
            "keyed room -> merged sections -> tier -> ordered worker slots"
        ),
        "rooms": rooms,
    }


def main() -> None:
    """Read the APK bundle and write the room work clip table."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path(
            "/home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d"
        ),
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("frontend/src/modules/dwellers/models/roomWorkClips.json"),
    )
    args = parser.parse_args()
    classes = script_classes(args.bundle.parent)
    data = extract(load_bundle(args.bundle), classes)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(data, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
