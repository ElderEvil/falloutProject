#!/usr/bin/env python3
# ruff: noqa: BLE001, S112
"""Extract the complete Fallout Shelter 2.8.0 dweller animation clip library.

The motion lab's ``clips.json`` holds the 17 controller-mapped clips used by the
Rigby2D rig.  This script extracts every ``ANI_Dweller_*`` legacy clip in the
local Android APK bundle into a single searchable library:

- ``frontend/src/modules/dwellers/dev/assets/legendary/clipLibrary.json``

Each entry carries the original APK source file/object id, subject profile, rig
gender, family/action group, legacy flag, frame count/duration and the sampled
rows in the same 14-column format as ``clips.json`` (30 fps). Non-legacy modern
clips with no legacy curves remain in the manifest with ``animated: false`` and
their source duration when available.

Requires UnityPy and the local extracted APK directory containing
``merged/assets/bin/Data/data.unity3d``. Run the frontend formatter after
regenerating the asset so the committed JSON keeps the repository format::

    uv run --with UnityPy python scripts/extract_fallout_dweller_clip_library.py
    cd frontend && pnpm exec vp fmt src/modules/dwellers/dev/assets/legendary/clipLibrary.json
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_fallout_dweller_motion as motion

_RAW_EXTRACT_CURVES = motion.extract_curves


def finite_curves(clip: Any) -> dict[str, Any]:
    """Extract legacy curves after neutralizing non-finite source tangents.

    A few authored clips (e.g. Woman Working Cards) contain -inf position
    tangents. Hermite evaluation propagates those through every following
    point, so replace non-finite tangents/values with zero to keep the sampled
    rows finite while preserving the key values.
    """
    curves = _RAW_EXTRACT_CURVES(clip)
    for channels in curves.values():
        for name, (quat, keys) in channels.items():
            cleaned = []
            last = (0.0,) * (4 if quat else 3)
            for time, value, in_slope, out_slope in keys:
                if not math.isfinite(time):
                    continue
                value = tuple(v if math.isfinite(v) else 0.0 for v in value)
                if not all(math.isfinite(v) for v in value):
                    value = last
                last = value
                in_slope = tuple(v if math.isfinite(v) else 0.0 for v in in_slope)
                out_slope = tuple(v if math.isfinite(v) else 0.0 for v in out_slope)
                cleaned.append((time, value, in_slope, out_slope))
            channels[name] = (quat, cleaned)
    return curves


def classify(name: str) -> tuple[str, str | None, str, str]:
    """Return (profile, rig, family, action) for an ``ANI_Dweller_*`` clip name."""
    rest = name.removeprefix("ANI_Dweller_")
    low = rest.lower()
    if low.startswith("nuka_truck"):
        profile, rig, after = "truck", None, rest[len("Nuka_Truck") :]
    elif low.startswith("woman"):
        profile, rig, after = "woman", "w", rest[5:]
    elif low.startswith("man"):
        profile, rig, after = "man", "m", rest[3:]
    elif low.startswith("girl"):
        profile, rig, after = "girl", "w", rest[4:]
    elif low.startswith("boy"):
        profile, rig, after = "boy", "m", rest[3:]
    else:
        profile, rig, after = "unknown", None, rest

    after = re.sub(r"^[_\s]+", "", after)
    tokens = [token for token in re.split(r"[_\s]+", after) if token]
    head = tokens[0].lower() if tokens else ""
    rest_tokens = tokens[1:]

    if profile == "truck":
        family, action = "vehicle", "_".join(tokens).lower() or "default"
    elif head == "working":
        family, action = "work", "_".join(rest_tokens).lower() or "default"
    elif head == "fight":
        family, action = "fight", "_".join(rest_tokens).lower() or "default"
    elif head == "challenge":
        family, action = "challenge", "_".join(rest_tokens).lower() or "default"
    elif head == "death":
        family, action = "death", "_".join(rest_tokens).lower() or "default"
    elif head == "incident":
        family, action = "incident", "_".join(rest_tokens).lower() or "default"
    elif head in {"idle", "run", "walk", "walk02"}:
        family, action = "locomotion", "_".join(tokens).lower()
    elif head == "levelup":
        family, action = "level_up", "_".join(rest_tokens).lower() or "default"
    elif head == "hang":
        family, action = "hang", "_".join(rest_tokens).lower() or "default"
    elif head == "nukaquantum":
        family, action = "nuka_quantum", "_".join(tokens).lower()
    elif head == "combat":
        family, action = "combat", "_".join(tokens).lower()
    elif head in {"pregnant", "evict"}:
        family, action = "incident", "_".join(tokens).lower()
    elif head == "raider":
        family, action = "special", "_".join(tokens).lower()
    elif head == "mysterious":
        family, action = "mysterious", "_".join(tokens).lower()
    else:
        family, action = "other", "_".join(tokens).lower() or "default"
    return profile, rig, family, action


def clip_stop_time(clip: Any) -> float:
    """Best-effort clip duration for non-legacy modern clips."""
    muscle = getattr(clip, "m_MuscleClip", None)
    if muscle is None:
        return 0.0
    start = float(getattr(muscle, "m_StartTime", 0.0) or 0.0)
    stop = float(getattr(muscle, "m_StopTime", 0.0) or 0.0)
    return max(0.0, stop - start)


def extract_library(bundle: Path) -> dict[str, Any]:
    """Read ``bundle`` and return the clip library manifest."""
    env = UnityPy.load(str(bundle))
    outer = next(iter(env.files.values()))
    files = outer.files

    entries: list[tuple[str, int, str, Any]] = []
    for file_name, serialized in files.items():
        if not hasattr(serialized, "objects"):
            continue
        for oid, obj in serialized.objects.items():
            if obj.type.name != "AnimationClip":
                continue
            try:
                clip = obj.read()
            except Exception:
                continue
            name = getattr(clip, "m_Name", "")
            if name.startswith("ANI_Dweller_"):
                entries.append((file_name, oid, name, clip))

    # Route extract_rows through the non-finite tolerant reader without touching
    # the shared motion extraction module on disk.
    original_curves = motion.extract_curves
    motion.extract_curves = finite_curves
    try:
        return _build_library(entries, files)
    finally:
        motion.extract_curves = original_curves


def _build_library(
    entries: list[tuple[str, int, str, Any]], files: Any
) -> dict[str, Any]:
    sf265 = files["sharedassets265.assets"]
    prefab_objects = {oid: obj for oid, obj in sf265.objects.items()}
    rigs: dict[str, Any] = {}
    rig_roots: dict[str, str] = {}
    for sex, go_id in (("m", motion.MAN_PREFAB), ("w", motion.WOMAN_PREFAB)):
        tree, root_name = motion.build_tree(prefab_objects, go_id)
        rigs[sex] = motion.PrefabRig(tree, root_name)
        rig_roots[sex] = root_name

    names = [entry[2] for entry in entries]
    if len(names) != len(set(names)):
        duplicates = sorted(name for name, count in Counter(names).items() if count > 1)
        raise SystemExit(f"Duplicate dweller clip names: {duplicates[:10]}")

    clips: dict[str, Any] = {}
    families: Counter[str] = Counter()
    profiles: Counter[str] = Counter()
    for file_name, oid, name, clip in sorted(entries, key=lambda entry: entry[2]):
        profile, rig, family, action = classify(name)
        legacy = bool(getattr(clip, "m_Legacy", False))
        try:
            curves = motion.extract_curves(clip)
        except Exception:
            curves = {}
        if curves and rig is not None:
            rows, duration = motion.extract_rows(rigs[rig], clip, motion.FOOT_BIAS[rig])
            animated = True
            frames = len(rows)
        else:
            rows = []
            duration = clip_stop_time(clip)
            animated = False
            frames = 0
        clips[name] = {
            "profile": profile,
            "rig": rig,
            "family": family,
            "action": action,
            "legacy": legacy,
            "animated": animated,
            "frames": frames,
            "duration": round(float(duration), 4),
            "source": file_name,
            "oid": oid,
            "rows": rows,
        }
        families[family] += 1
        profiles[profile] += 1

    return {
        "source": "Fallout Shelter 2.8.0 OBB data.unity3d",
        "fps": motion.FPS,
        "rigs": {
            "m": {"prefab": rig_roots["m"]},
            "w": {"prefab": rig_roots["w"]},
        },
        "clipCount": len(clips),
        "animatedClipCount": sum(1 for clip in clips.values() if clip["animated"]),
        "nonLegacyClipCount": sum(1 for clip in clips.values() if not clip["legacy"]),
        "families": dict(sorted(families.items())),
        "profiles": dict(sorted(profiles.items())),
        "clips": clips,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        default="/home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    parser.add_argument(
        "--out",
        default="frontend/src/modules/dwellers/dev/assets/legendary",
    )
    args = parser.parse_args()

    library = extract_library(Path(args.bundle))
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    output_path = out_dir / "clipLibrary.json"
    output_path.write_text(
        json.dumps(library, separators=(",", ":"), allow_nan=False), encoding="utf-8"
    )
    print(
        f"Wrote {library['clipCount']} clips "
        f"({library['animatedClipCount']} animated, "
        f"{library['nonLegacyClipCount']} non-legacy) to {output_path}"
    )
    print("families:", library["families"])


if __name__ == "__main__":
    main()
