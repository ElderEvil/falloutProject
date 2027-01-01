#!/usr/bin/env python3
# ruff: noqa: BLE001, S112
r"""Extract APK quest room cutaway scenes.

The APK ships quest-specific room prefabs (``MSH_Quest*_L<tier>_R<bays>_optimized``)
alongside the vault room prefabs. This script renders every quest room with the
shared room cutaway camera and writes:

- ``frontend/public/assets/quest-rooms/<scene-id>.webp``
- ``frontend/public/assets/quest-rooms/manifest.json``
- ``frontend/src/modules/progression/models/questRoomScenes.json``

Requires UnityPy, Pillow and NumPy::

    uv run --with UnityPy --with pillow --with numpy python \
        scripts/extract_quest_rooms.py \
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
        --out frontend/public/assets/quest-rooms
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import extract_room_art as room_art

ROOT = SCRIPT_DIR.parent
DEFAULT_OUT = ROOT / "frontend/public/assets/quest-rooms"
DEFAULT_INDEX = ROOT / "frontend/src/modules/progression/models/questRoomScenes.json"
ASSET_PREFIX = "/assets/quest-rooms"
SOURCE = "Fallout Shelter 2.8.0 Android APK quest room prefabs"

ROOT_RE = re.compile(r"^MSH_(Quest\w+?)_L(\d+)_R(\d+)_optimized$", re.IGNORECASE)
# The APK's QuestUFO_L4_R2 prefab has no loadable mesh renderables (sprite-only root).
SKIP_SCENES = {"ufo-l4-r2"}
FAMILIES: dict[str, tuple[str, str]] = {
    "queststandard": ("standard", "Standard interior"),
    "questindustrial": ("industrial", "Industrial"),
    "questvault": ("vault", "Vault"),
    "questcave": ("cave", "Cave"),
    "questredrocket": ("red-rocket", "Red Rocket"),
    "questrobco": ("robco", "RobCo"),
    "questufo": ("ufo", "UFO"),
    "questbospowerarmor": ("bos-power-armor", "Brotherhood of Steel"),
    "questfilly": ("filly", "Filly"),
    "questmausoleum": ("mausoleum", "Mausoleum"),
    "questobservatory": ("observatory", "Observatory"),
    "questobservatorymain": ("observatory-main", "Observatory"),
    "questenclave": ("enclave", "Enclave"),
    "questenclaveboss": ("enclave-boss", "Enclave"),
}


def find_quest_roots(
    bundle: room_art.ApkBundle,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Load every shared-asset candidate and keep renderable quest room roots."""
    candidates: dict[str, list[tuple[str, str, int, int, str]]] = {}
    files = sorted(
        (
            (name, sf)
            for name, sf in bundle.files.items()
            if re.fullmatch(r"sharedassets\d+\.assets", name) and hasattr(sf, "objects")
        ),
        key=lambda item: int(re.search(r"\d+", item[0]).group()),
    )
    for fname, sf in files:
        for obj in sf.objects.values():
            if obj.type.name != "GameObject":
                continue
            try:
                name = obj.read().m_Name
            except Exception:
                continue
            match = ROOT_RE.match(name or "")
            if match is None:
                continue
            family_key = match.group(1).lower()
            if family_key not in FAMILIES:
                continue
            family, label = FAMILIES[family_key]
            level = int(match.group(2))
            bays = int(match.group(3))
            scene_id = f"{family}-l{level}-r{bays}"
            candidates.setdefault(scene_id, []).append(
                (fname, name, level, bays, label)
            )
    roots: list[dict[str, Any]] = []
    failures: list[str] = []
    for scene_id in sorted(candidates):
        loaded = False
        for fname, root_name, level, bays, label in candidates[scene_id]:
            try:
                renderables = bundle.load_room(
                    fname, root_name, include_inactive_root=True
                )
            except Exception:
                continue
            if not renderables:
                continue
            family = scene_id.split("-l")[0]
            roots.append(
                {
                    "id": scene_id,
                    "family": family,
                    "label": label,
                    "level": level,
                    "bays": bays,
                    "size": bays * 3,
                    "file": f"{ASSET_PREFIX}/{scene_id}.webp",
                    "source_prefab": fname,
                    "source_root": root_name,
                    "renderables": renderables,
                }
            )
            loaded = True
            break
        if not loaded and scene_id not in SKIP_SCENES:
            failures.append(scene_id)
    return roots, failures


def normalize_floor_y(renderables: list[dict[str, Any]]) -> float:
    """Drop a prefab authored above the cutaway floor into place.

    Geometry below the floor is left alone: a cave's backdrop dips under it, and
    lifting the whole room to fit would crop the ceiling.
    """
    min_y = min(float(renderable["verts"][:, 1].min()) for renderable in renderables)
    if min_y <= 1.0:
        return 0.0
    delta = -0.15 - min_y
    for renderable in renderables:
        renderable["verts"] = renderable["verts"].copy()
        renderable["verts"][:, 1] += delta
    return delta


def main() -> None:
    """Render and index every quest room prefab."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=room_art.DEFAULT_BUNDLE)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--index", type=Path, default=DEFAULT_INDEX)
    args = parser.parse_args()

    bundle = room_art.ApkBundle(args.bundle)
    roots, failures = find_quest_roots(bundle)
    if failures:
        print(f"Could not load renderables for: {', '.join(failures)}", file=sys.stderr)
        raise SystemExit(1)
    args.out.mkdir(parents=True, exist_ok=True)
    args.index.parent.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out / "manifest.json"
    previous: dict[str, Any] = {}
    if manifest_path.exists():
        try:
            previous = json.loads(manifest_path.read_text(encoding="utf-8")).get(
                "rooms", {}
            )
        except Exception:
            previous = {}
    manifest_rooms: dict[str, dict[str, Any]] = {}
    index_rooms: dict[str, dict[str, Any]] = {}
    rendered: list[str] = []
    for entry in roots:
        renderables = entry["renderables"]
        shift = normalize_floor_y(renderables)
        renderables = room_art.clean_renderables(entry["family"], renderables)
        room_art.apply_lightmap_shading(renderables)
        width = room_art.SCENE_WIDTH_PER_BAY * entry["bays"]
        image = room_art.render_scene(
            renderables,
            width,
            room_art.SCENE_HEIGHT,
            room_art.CAMERA_POSITION,
            room_art.CAMERA_PITCH_DEG,
            room_art.CAMERA_VFOV_DEG,
        )
        if image.getbbox() is None:
            print(f"Empty render for quest room {entry['id']}", file=sys.stderr)
            raise SystemExit(1)
        image.save(args.out / f"{entry['id']}.webp", "WEBP", quality=90, method=6)
        rendered.append(entry["id"])
        manifest_rooms[entry["id"]] = {
            **{key: value for key, value in entry.items() if key != "renderables"},
            "width": width,
            "height": room_art.SCENE_HEIGHT,
            **({"floor_shift_y": round(shift, 3)} if shift else {}),
        }
        index_rooms[entry["id"]] = {
            "id": entry["id"],
            "family": entry["family"],
            "label": entry["label"],
            "level": entry["level"],
            "bays": entry["bays"],
            "size": entry["size"],
            "width": width,
            "height": room_art.SCENE_HEIGHT,
            "file": entry["file"],
        }
        print(
            f"  {entry['id']}: {len(renderables)} renderables, {width}x{room_art.SCENE_HEIGHT}"
        )

    manifest = {
        "version": 1,
        "source": SOURCE,
        "generated_by": "scripts/extract_quest_rooms.py",
        "rooms": manifest_rooms,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    args.index.write_text(
        json.dumps({"source": SOURCE, "rooms": index_rooms}, indent=2) + "\n",
        encoding="utf-8",
    )
    live = {f"{scene_id}.webp" for scene_id in rendered}
    for scene_id in previous:
        stale = args.out / f"{scene_id}.webp"
        if stale.name not in live and stale.exists():
            stale.unlink()
    print(f"{len(manifest_rooms)} quest room scenes -> {args.out} and {args.index}")


if __name__ == "__main__":
    main()
