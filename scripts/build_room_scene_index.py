#!/usr/bin/env python3
"""Build the frontend lookup index from the extracted APK room-art manifest.

The browser bundle cannot import a file from ``public/`` without a Vite warning,
so this derived JSON keeps only the room/tier/size scene URLs and room icons.
Run after changing ``frontend/public/assets/room-scenes/apk/manifest.json``::

    python scripts/build_room_scene_index.py
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "frontend/public/assets/room-scenes/apk/manifest.json"
OUT = ROOT / "frontend/src/modules/rooms/models/apkRoomScenes.json"
# Their pack scenes lose what makes them readable at a glance: the round door, the lit shaft
# and the cyan monitors. These rooms keep the current sprites; only their icons are used.
KEEP_SPRITE = {"vault door", "elevator", "overseer's office"}


def main() -> None:
    """Write the compact room scene and icon lookup index."""
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    rooms: dict[str, dict[str, dict[str, str]]] = {}
    aspects: dict[str, float] = {}
    motion: dict[str, dict[str, object]] = {}
    for room in manifest["rooms"]:
        if room["room"].strip().lower() in KEEP_SPRITE:
            continue
        tiers: dict[str, dict[str, str]] = {}
        for asset in room["assets"]:
            tiers.setdefault(str(asset["tier"]), {})[str(asset["size"])] = asset["file"]
            aspects[asset["file"]] = round(asset["width"] / asset["height"], 5)
            if "motion" in asset:
                entry = asset["motion"]
                motion[asset["file"]] = {
                    "file": entry["file"],
                    "x": entry["x"],
                    "y": entry["y"],
                    "width": entry["width"],
                    "height": entry["height"],
                    "duration_ms": entry["duration_ms"],
                }
        rooms[room["room"].strip().lower()] = {
            tier: dict(sorted(sizes.items(), key=lambda item: int(item[0])))
            for tier, sizes in sorted(tiers.items(), key=lambda item: int(item[0]))
        }
    room_names = set(rooms) | KEEP_SPRITE
    icons: dict[str, str] = {}
    for icon in manifest["icons"]:
        room_name = (icon.get("room") or "").strip().lower()
        if room_name in room_names and room_name not in icons:
            icons[room_name] = icon["file"]
    index = {
        "source": manifest.get("source", "Fallout Shelter APK room art manifest"),
        "rooms": dict(sorted(rooms.items())),
        "icons": dict(sorted(icons.items())),
        "aspects": dict(sorted(aspects.items())),
        "motion": dict(sorted(motion.items())),
    }
    OUT.write_text(
        json.dumps(index, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(
        f"{len(rooms)} rooms, {len(icons)} icons, {len(aspects)} aspects and "
        f"{len(motion)} motion overlays -> {OUT.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
