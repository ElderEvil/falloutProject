#!/usr/bin/env python3
# ruff: noqa: BLE001, S112
"""Extract Fallout Shelter dweller work-tool attachment metadata.

Reads the local Android APK data bundle and writes
``frontend/packages/rigby2d/assets/rigby/toolMetadata.json``. The metadata
combines the four source tables the game uses to place held work props:

- ``DwellerTool`` assets (grip anchor, rotation, hand pose, muzzle point, FX
  pool/angle and sound event) from ``sharedassets261.assets``.
- The ``DwellerToolList`` asset (``tool_list``) mapped by controller state.
- The left/right ``L_Tool_Root`` / ``R_Tool_Root`` prefab anchors under both
  dweller hands, plus their hand-relative Rigby-space offsets and rotations.
- Controller state clips, durations and tool-related FX events.

The source ``AnimationClip`` objects have no tool curves or tool visibility
events, so each mapped tool is visible for the whole controller state clip;
its window is exported as ``[0, duration]`` and ``invisible_tool`` is marked
``visible: false``. Example::

    uv run --with UnityPy --with pillow --with numpy python \\
        scripts/extract_tool_metadata.py \\
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \\
        --out frontend/packages/rigby2d/assets/rigby
"""

from __future__ import annotations

import argparse
import json
import math
import re
import struct
import sys
from pathlib import Path
from typing import Any

import UnityPy
from UnityPy.files import BundleFile

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import extract_fallout_dweller_motion as motion

PIECES_PREFIX = "Assets/01_Characters/Dwellers/Textures/Pieces/"
RIG_PIXELS_PER_PELVIS = 160.0
HAND_POSE = {0: "open", 1: "fist"}
TOOL_EVENTS = {
    "PlayToolFx",
    "OnPlayToolSfxEvent",
    "OnWeaponShootAnimationEvent",
    "OnWeaponShootStopAnimationEvent",
    "TriggerNukaQuantumBottle",
}


def tool_key(name: str) -> str:
    """Match ``build_dweller_assets.tool_key`` for the manifest keys."""
    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "tool"
    return base


def align4(value: int) -> int:
    return (value + 3) & ~3


def rounded(value: float, places: int = 6) -> float:
    result = round(float(value), places)
    return 0.0 if result == 0 else result


def read_string(raw: bytes, off: int) -> tuple[str | None, int]:
    size = struct.unpack_from("<i", raw, off)[0]
    if size <= 0:
        return None, off + 4
    text = raw[off + 4 : off + 4 + size].decode("utf-8", "replace")
    return text, align4(off + 4 + size)


def script_classes(data_dir: Path) -> dict[int, str]:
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
        except Exception:
            continue
        classes[oid] = getattr(data, "m_ClassName", "")
    return classes


def load_bundle(path: Path) -> dict[str, Any]:
    env = UnityPy.load(str(path))
    outer = next(iter(env.files.values()))
    if not isinstance(outer, BundleFile):
        raise TypeError(f"Expected a Unity asset bundle at {path}")
    return outer.files


def object_name(sf: Any, path_id: int) -> str | None:
    if not path_id:
        return None
    obj = sf.objects.get(path_id)
    if obj is None:
        return None
    try:
        if obj.type.name == "GameObject":
            return obj.read().m_Name
        return getattr(obj.read(), "m_Name", None)
    except Exception:
        return None


def parse_tools(
    sf: Any, classes: dict[int, str]
) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    tools: dict[str, dict[str, Any]] = {}
    names_to_keys: dict[str, str] = {}
    for oid, obj in sorted(sf.objects.items()):
        if obj.type.name != "MonoBehaviour":
            continue
        try:
            script_id = obj.read(check_read=False).m_Script.m_PathID
        except Exception:
            continue
        if classes.get(script_id) != "DwellerTool":
            continue
        raw = obj.get_raw_data()
        name, off = read_string(raw, 28)
        path, off = read_string(raw, off)
        if name is None or path is None or not path.startswith(PIECES_PREFIX):
            continue
        _, off = read_string(raw, off)  # asset guid/hash
        off += 4  # m_isUsedByDwellerDefaultSpawnCycle
        atlas_fid = struct.unpack_from("<i", raw, off)[0]
        atlas_pid = struct.unpack_from("<q", raw, off + 4)[0]
        off += 12
        if atlas_fid != 3 or atlas_pid == 0:
            raise ValueError(f"{name}: unexpected atlas reference")
        bounds = struct.unpack_from("<4f", raw, off)
        uv = struct.unpack_from("<6f", raw, off + 16)
        rest = raw[off + 40 :]
        grip = struct.unpack_from("<2f", rest, 0)
        pose_type = struct.unpack_from("<i", rest, 8)[0]
        angle = struct.unpack_from("<f", rest, 12)[0]
        fx_point = struct.unpack_from("<2f", rest, 16)
        sound_fid = struct.unpack_from("<i", rest, 24)[0]
        sound_pid = struct.unpack_from("<q", rest, 28)[0]
        if sound_fid not in (0,):
            raise ValueError(f"{name}: unexpected sound file id {sound_fid}")
        pool_len = struct.unpack_from("<i", rest, 36)[0]
        pool = (
            rest[40 : 40 + pool_len].decode("utf-8", "replace")
            if pool_len > 0
            else None
        )
        fx_angle_off = align4(40 + pool_len)
        if len(rest) < fx_angle_off + 4:
            raise ValueError(f"{name}: truncated DwellerTool FX fields")
        fx_angle = struct.unpack_from("<f", rest, fx_angle_off)[0]
        if pose_type not in HAND_POSE:
            raise ValueError(f"{name}: unknown hand pose type {pose_type}")
        key = tool_key(name)
        if key in tools:
            raise ValueError(f"Duplicate tool key {key}")
        names_to_keys[name] = key
        tools[key] = {
            "label": name.replace("_", " ").strip(),
            "path": path.removeprefix(PIECES_PREFIX),
            "sourceRect": [round(v) for v in bounds],
            "sourceUv": [rounded(v) for v in uv],
            "grip": [rounded(grip[0]), rounded(grip[1])],
            "angle": rounded(angle, 4),
            "handPose": HAND_POSE[pose_type],
            "fxPoint": [rounded(fx_point[0]), rounded(fx_point[1])],
            "fxPool": pool,
            "fxAngle": rounded(fx_angle, 4),
            "sound": object_name(sf, sound_pid),
        }
    if not tools:
        raise SystemExit("No DwellerTool assets found")
    return tools, names_to_keys


def parse_tool_list(
    sf: Any, classes: dict[int, str], names_to_keys: dict[str, str]
) -> dict[str, dict[str, str | None]]:
    target = None
    for obj in sf.objects.values():
        if obj.type.name != "MonoBehaviour":
            continue
        try:
            script_id = obj.read(check_read=False).m_Script.m_PathID
        except Exception:
            continue
        if classes.get(script_id) == "DwellerToolList":
            target = obj
            break
    if target is None:
        raise SystemExit("No DwellerToolList asset found")
    raw = target.get_raw_data()
    name, off = read_string(raw, 28)
    if name != "tool_list":
        raise ValueError(f"Unexpected DwellerToolList name {name!r}")
    referenced = struct.unpack_from("<i", raw, off)[0]
    off += 4 + referenced * 12
    count = struct.unpack_from("<i", raw, off)[0]
    off += 4
    entries: dict[str, dict[str, str | None]] = {}
    for _ in range(count):
        state, off = read_string(raw, off)
        left, off = read_string(raw, off)
        right, off = read_string(raw, off)
        if state is None:
            raise ValueError("tool_list entry without a state name")
        key = state.strip()
        if key in entries:
            raise ValueError(f"Duplicate tool_list state {key}")
        entries[key] = {
            "left": names_to_keys.get(left.strip()) if left else None,
            "right": names_to_keys.get(right.strip()) if right else None,
        }
        for hand, tool_name in (("left", left), ("right", right)):
            if tool_name and entries[key][hand] is None:
                raise ValueError(f"Unknown tool {tool_name!r} for {key} ({hand})")
    if off != len(raw):
        raise ValueError(f"tool_list parse ended at {off}, expected {len(raw)}")
    return entries


def local_basis(
    hand: tuple[float, ...], elbow: tuple[float, ...]
) -> tuple[tuple[float, float], tuple[float, float]]:
    dx, dy = hand[0] - elbow[0], hand[1] - elbow[1]
    length = math.hypot(dx, dy)
    if not length:
        raise ValueError("Zero-length hand segment")
    down_x, down_y = dx / length, dy / length
    return (-down_y, down_x), (-down_x, -down_y)


def normalize2(vector: tuple[float, float]) -> tuple[float, float]:
    length = math.hypot(vector[0], vector[1])
    if not length:
        return (1.0, 0.0)
    return (vector[0] / length, vector[1] / length)


def to_hand_basis(
    vector: tuple[float, ...],
    bx: tuple[float, float],
    by: tuple[float, float],
) -> tuple[float, float]:
    return normalize2(
        (
            vector[0] * bx[0] + vector[1] * bx[1],
            vector[0] * by[0] + vector[1] * by[1],
        )
    )


def parse_hands(sf: Any, tools_root: str, prefabs: dict[str, int]) -> dict[str, Any]:
    objects = {oid: obj for oid, obj in sf.objects.items()}
    hands: dict[str, Any] = {}
    for sex, go_id in prefabs.items():
        tree, root = motion.build_tree(objects, go_id)
        rig = motion.PrefabRig(tree, root)
        pelvis_height = rig.world_at(f"{root}/Root", 0, None)[0][1]
        if pelvis_height <= 0:
            raise ValueError(f"Invalid pelvis height for {root}")
        hands[sex] = {}
        for side, prefix, rig_bone in (
            ("left", "L", "frontHand"),
            ("right", "R", "backHand"),
        ):
            hand_path = f"{root}/Root/Chest/{prefix}_Arm/{prefix}_Elbow/{prefix}_Hand"
            anchor_path = f"{hand_path}/{prefix}_Tool_Root"
            hook_path = f"{anchor_path}/{prefix}_Tool"
            if anchor_path not in tree or hook_path not in tree:
                raise ValueError(f"Missing {prefix}_Tool_Root under {hand_path}")
            hand_pos, _ = rig.world_at(hand_path, 0, None)
            elbow_pos, _ = rig.world_at(f"{hand_path.rsplit('/', 1)[0]}", 0, None)
            anchor_pos, anchor_rot = rig.world_at(anchor_path, 0, None)
            bx, by = local_basis(hand_pos, elbow_pos)
            delta = (anchor_pos[0] - hand_pos[0], anchor_pos[1] - hand_pos[1])
            scale = RIG_PIXELS_PER_PELVIS / pelvis_height
            offset = [
                rounded((delta[0] * bx[0] + delta[1] * bx[1]) * scale, 3),
                rounded((delta[0] * by[0] + delta[1] * by[1]) * scale, 3),
            ]
            x_axis = motion.q_rotate(anchor_rot, (1.0, 0.0, 0.0))
            y_axis = motion.q_rotate(anchor_rot, (0.0, 1.0, 0.0))
            local_x = to_hand_basis(x_axis, bx, by)
            local_y = to_hand_basis(y_axis, bx, by)
            rotation = math.degrees(math.atan2(local_x[1], local_x[0]))
            determinant = local_x[0] * local_y[1] - local_x[1] * local_y[0]
            flip_y = determinant < 0
            expected_y = (
                (math.sin(math.radians(rotation)), -math.cos(math.radians(rotation)))
                if flip_y
                else (
                    -math.sin(math.radians(rotation)),
                    math.cos(math.radians(rotation)),
                )
            )
            if (
                math.hypot(local_y[0] - expected_y[0], local_y[1] - expected_y[1])
                > 0.01
            ):
                raise ValueError(
                    f"{root}/{prefix}: non-orthogonal tool anchor orientation"
                )
            node = tree[anchor_path]
            hands[sex][side] = {
                "sourceBone": f"{prefix}_Hand",
                "rigBone": rig_bone,
                "node": f"{prefix}_Tool_Root",
                "hook": f"{prefix}_Tool",
                "path": anchor_path,
                "localPosition": [
                    rounded(node.m_LocalPosition.x),
                    rounded(node.m_LocalPosition.y),
                    rounded(node.m_LocalPosition.z),
                ],
                "localRotation": [
                    rounded(node.m_LocalRotation.x),
                    rounded(node.m_LocalRotation.y),
                    rounded(node.m_LocalRotation.z),
                    rounded(node.m_LocalRotation.w),
                ],
                "localScale": [
                    rounded(node.m_LocalScale.x),
                    rounded(node.m_LocalScale.y),
                    rounded(node.m_LocalScale.z),
                ],
                "rig": {
                    "offset": offset,
                    "rotation": rounded(rotation, 3),
                    "flipY": flip_y,
                    "axes": [
                        rounded(local_x[0]),
                        rounded(local_x[1]),
                        rounded(local_y[0]),
                        rounded(local_y[1]),
                    ],
                    "units": "px (160 px per pelvis height)",
                },
            }
    return hands


def parse_controllers(
    sf265: Any, files: dict[str, Any], prefabs: dict[str, int]
) -> dict[str, Any]:
    exts = sf265.externals
    controllers: dict[str, Any] = {}
    for obj in sf265.objects.values():
        if obj.type.name != "MonoBehaviour":
            continue
        raw = obj.get_raw_data()
        _, script_id = struct.unpack_from("<iq", raw, 16)
        if script_id != motion.ANIMATION_CONTROLLER_SCRIPT_PATH_ID:
            continue
        go_id = struct.unpack_from("<q", raw, 4)[0]
        for sex, wanted in prefabs.items():
            if go_id == wanted:
                controllers[sex] = motion.parse_controller(raw, exts, files)
    if set(controllers) != set(prefabs):
        raise SystemExit(
            "Could not find both man and woman AnimationController components"
        )
    return controllers


def clip_lookup(files: dict[str, Any], wanted: set[str]) -> dict[str, Any]:
    clips: dict[str, Any] = {}
    for sf in files.values():
        if not hasattr(sf, "objects"):
            continue
        for obj in sf.objects.values():
            if obj.type.name != "AnimationClip":
                continue
            try:
                data = obj.read()
            except Exception:
                continue
            name = getattr(data, "m_Name", None)
            if name in wanted and name not in clips:
                clips[name] = data
    missing = wanted - set(clips)
    if missing:
        raise SystemExit(f"Missing AnimationClip objects: {sorted(missing)[:5]}")
    return clips


def duration_of(clip: Any, cache: dict[str, float], name: str) -> float:
    if name in cache:
        return cache[name]
    curves = motion.finite_curves(clip)
    times = [
        key[0]
        for channels in curves.values()
        for _, keys in channels.values()
        for key in keys
        if math.isfinite(key[0])
    ]
    if not times:
        raise ValueError(f"Clip {name} has no animation curves")
    frames = round(max(times) * motion.FPS)
    duration = round(frames / motion.FPS, 4)
    cache[name] = duration
    return duration


def parse_clips(
    controllers: dict[str, Any],
    tool_list: dict[str, dict[str, str | None]],
    files: dict[str, Any],
) -> dict[str, Any]:
    state_entries = {
        sex: {entry["state"]: entry for entry in controllers[sex]["states"]}
        for sex in ("m", "w")
    }
    # Resolve the rig clip key used by existing motion extraction so the
    # metadata can be joined directly with clips.json / sourceMotion.
    rig_clips_by_state: dict[tuple[str, str], set[str]] = {}
    for state_name, clip_key in motion.STATES.items():
        for sex in ("m", "w"):
            resolved = motion.STATE_OVERRIDES.get(clip_key, {}).get(sex, state_name)
            rig_clips_by_state.setdefault((sex, resolved), set()).add(clip_key)
    source_to_rig: dict[tuple[str, str], set[str]] = {}
    for sex in ("m", "w"):
        for state_name, clip_key in motion.STATES.items():
            resolved = motion.STATE_OVERRIDES.get(clip_key, {}).get(sex, state_name)
            entry = state_entries[sex].get(resolved)
            if entry:
                source_to_rig.setdefault((sex, entry["clip"]), set()).add(clip_key)

    wanted = set()
    for sex in ("m", "w"):
        for state in tool_list:
            entry = state_entries[sex].get(state)
            if entry is None:
                raise SystemExit(f"Missing controller state {state} for {sex}")
            wanted.add(entry["clip"])
    clips_by_name = clip_lookup(files, wanted)
    duration_cache: dict[str, float] = {}
    clips_out: dict[str, Any] = {}
    for state in sorted(tool_list):
        tools = tool_list[state]
        if not tools["left"] and not tools["right"]:
            continue
        per_sex: dict[str, Any] = {}
        for sex in ("m", "w"):
            entry = state_entries[sex][state]
            clip_name = entry["clip"]
            duration = duration_of(clips_by_name[clip_name], duration_cache, clip_name)
            rig_candidates = rig_clips_by_state.get(
                (sex, state), set()
            ) or source_to_rig.get((sex, clip_name), set())
            rig_clips = sorted(rig_candidates)
            hands_out = {}
            for hand in ("left", "right"):
                tool = tools[hand]
                if tool is None:
                    hands_out[hand] = None
                    continue
                hands_out[hand] = {
                    "tool": tool,
                    "visible": not tool.startswith("invisible_tool"),
                    "start": 0.0,
                    "end": duration,
                }
            events = [
                event for event in entry["events"] if event["function"] in TOOL_EVENTS
            ]
            per_sex[sex] = {
                "rigClips": rig_clips,
                "sourceClip": clip_name,
                "duration": duration,
                "wrapMode": entry["wrapMode"],
                "hands": hands_out,
                "fxEvents": events,
            }
        clips_out[state] = per_sex
    return clips_out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path(
            "/home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d"
        ),
    )
    parser.add_argument(
        "--out", type=Path, default=Path("frontend/packages/rigby2d/assets/rigby")
    )
    args = parser.parse_args()

    files = load_bundle(args.bundle)
    classes = script_classes(args.bundle.parent)
    sf261 = files["sharedassets261.assets"]
    sf265 = files["sharedassets265.assets"]

    tools, names_to_keys = parse_tools(sf261, classes)
    tool_list = parse_tool_list(sf261, classes, names_to_keys)
    hands = parse_hands(
        sf265,
        "sharedassets265.assets",
        {"m": motion.MAN_PREFAB, "w": motion.WOMAN_PREFAB},
    )
    controllers = parse_controllers(
        sf265, files, {"m": motion.MAN_PREFAB, "w": motion.WOMAN_PREFAB}
    )
    clips = parse_clips(controllers, tool_list, files)

    metadata = {
        "source": "Fallout Shelter 2.8.0 OBB data.unity3d (sharedassets261/265.assets)",
        "units": {
            "rigPixelsPerPelvis": RIG_PIXELS_PER_PELVIS,
            "toolGrip": "normalized [x, y] from the tool sprite bottom-left",
            "rigOffset": "px in the dweller hand bone local frame (Y toward the elbow)",
            "rotation": "degrees, counter-clockwise Rigby2D convention",
            "angle": "degrees, source DwellerTool.m_angle rotation offset",
        },
        "timing": (
            "AnimationClip assets contain no tool curve paths or tool visibility events. "
            "DwellerToolList maps tools to controller states, so each mapped tool is "
            "visible for the full state clip [0, duration]; invisible_tool is hidden."
        ),
        "handBones": {"left": "frontHand", "right": "backHand"},
        "hands": hands,
        "tools": dict(sorted(tools.items())),
        "clips": clips,
    }
    args.out.mkdir(parents=True, exist_ok=True)
    path = args.out / "toolMetadata.json"
    path.write_text(
        json.dumps(metadata, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )
    print(
        f"Wrote {path} ({len(tools)} tools, {len(clips)} tool states, "
        f"{sum(1 for entry in tool_list.values() if not entry['left'] and not entry['right'])} empty states skipped)"
    )


if __name__ == "__main__":
    main()
