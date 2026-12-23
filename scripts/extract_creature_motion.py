"""Extract creature skeleton, clips, skinned mesh and texture data from the APK.

Reads the supplied Fallout Shelter 2.8.0 Unity bundle and projects each animated
creature's Mecanim clips, skinned quad mesh and material texture into a compact
Rigby2D rig. The extracted textures are written beside ``creatures.json`` so the
creatures can render with the APK's own artwork.

    uv run --with UnityPy --with numpy --with pillow python scripts/extract_creature_motion.py
    cd frontend && pnpm exec vp fmt packages/rigby2d/assets/creatures/creatures.json
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import zlib
from collections import defaultdict
from contextlib import suppress
from pathlib import Path
from typing import Any

import numpy as np
from build_dweller_assets import load_bundle
from extract_fallout_dweller_motion import q_norm, q_rotate
from UnityPy.helpers.MeshHelper import MeshHandler

FPS = 30
OUT = Path("frontend/packages/rigby2d/assets/creatures")

SPECIES: dict[str, dict[str, Any]] = {
    "deathclaw": {
        "file": "sharedassets265.assets",
        "renderer": 6050,
        "controller": ("sharedassets267.assets", 96),
        "facing": -1,
        "clips": {
            "idle": "Boss_DeathClaw_Idle",
            "run": "DeathClow_Run",
            "attack": "DeathClow_Attack",
            "attack2": "DeathClow_Attack_02",
            "attack3": "DeathClow_Attack_03",
            "attack4": "DeathClow_Attack_04",
            "attackJump": "DeathClow_Attack_jump",
            "hit": "DeathClow_Reaction",
            "death": "DeathClow_Death",
            "death2": "DeathClow_Death_02",
            "bossDeath": "Boss_DeathClaw_Death",
            "special": "Boss_DeathClaw_Special_Roar",
        },
    },
    "feral-ghoul": {
        "file": "sharedassets265.assets",
        "renderer": 6047,
        "controller": ("sharedassets267.assets", 99),
        "facing": -1,
        "clips": {
            "idle": "Ghoul_Idle",
            "run": "Ghoul_Run",
            "attack": "Ghoul_Attack",
            "attack2": "Ghoul_Attack_02",
            "attack3": "Ghoul_Attack_03",
            "attack4": "Ghoul_Attack_04",
            "attack5": "Ghoul_Attack_05",
            "hit": "Ghoul_Reaction",
            "death": "Ghoul_Death",
            "death2": "Ghoul_Death_02",
            "death3": "Ghoul_Death_03",
            "special": "Boss_Ghoul_Special",
        },
    },
    "mole-rat": {
        "file": "sharedassets265.assets",
        "renderer": 6044,
        "controller": ("sharedassets267.assets", 101),
        "facing": -1,
        "clips": {
            "idle": "Boss_MoleRat_Idle",
            "run": "MoleRat_Walk",
            "attack": "MoleRat_Attack",
            "attack2": "MoleRat_Attack_03",
            "attack3": "MoleRat_Attack_02",
            "attack4": "MoleRat_Attack_04",
            "hit": "ANI_MoleRat_Reaction",
            "death": "MoleRat_Death",
            "digIn": "MoleRat_DigIN",
            "digOut": "MoleRat_DigOUT",
            "special": "Boss_MoleRat_Special",
        },
    },
    "radscorpion": {
        "file": "sharedassets265.assets",
        "renderer": 6056,
        "controller": ("sharedassets267.assets", 107),
        "facing": -1,
        "clips": {
            "idle": "Radscorpion_Idle",
            "run": "Radscorpion_Run",
            "attack": "Radscorpion_Attack",
            "attack2": "Radscorpion_Attack_02",
            "attack3": "Radscorpion_Attack_03",
            "attack4": "Radscorpion_Attack_04",
            "attack5": "Radscorpion_Attack_05",
            "hit": "Radscorpion_Reaction",
            "death": "Radscorpion_Death",
            "death2": "Radscorpion_Death_02",
            "digIn": "Radscorpion_DigIN",
            "digOut": "Radscorpion_DigOUT",
            "special": "Radscorpion_Boss_Special_Attack",
        },
    },
    "radroach": {
        "file": "sharedassets265.assets",
        "renderer": 6041,
        "controller": ("sharedassets267.assets", 105),
        "facing": -1,
        "clips": {
            "idle": "RadRouch_Idle_01",
            "run": "RadRouch_Run",
            "attack": "RadRouch_Run",
            "hit": "ANI_RadRouch_Reaction",
            "death": "RadRouch_Death",
            "death2": "RadRouch_Death_02",
            "digIn": "RadRouch_DigIn",
            "digOut": "RadRouch_DigOut",
            "special": "Boss_RadRouch_Special",
        },
        "ground_pin": ["idle", "run", "attack"],
        "root_clamp_x": 100,
        "root_clamp_y": 100,
    },
    "protectron": {
        "file": "sharedassets267.assets",
        "renderer": 1288,
        "controller": ("sharedassets267.assets", 103),
        "facing": -1,
        "clips": {
            "idle": "Protectron_Idle",
            "run": "Protectron_Run",
            "attack": "Protectron_Attack",
            "hit": "Protectron_Reaction",
            "death": "Protectron_Death",
            "death2": "Protectron_Death2",
        },
    },
    "mr-handy": {
        "file": "sharedassets265.assets",
        "renderer": 6052,
        "controller": ("sharedassets254.assets", 505),
        "facing": -1,
        "clips": {
            "idle": "ANI_MRHandy_IDLE",
            "run": "MRHandy_Go_Right",
            "goLeft": "MRHandy_Go_Left",
            "attack": "MRHandy_AttackFire",
            "hit": "MRHandy_Lf_Reaction",
            "hit2": "MRHandy_Rt_Reaction",
            "death": "MRHandy_Death",
            "revive": "MRHandy_Revive",
            "turnOn": "MRHandy_TurnOn",
            "extinguish": "MRHandy_incident_Extinguish",
            "special": "MRHandy_Saw",
            "working": "MRHandy_Working",
        },
    },
    "eyebot": {
        "file": "sharedassets267.assets",
        "renderer": 1287,
        "controller": ("sharedassets267.assets", 98),
        "facing": -1,
        "clips": {
            "idle": "Eyebot_Idle",
            "run": "Eyebot_Run",
            "attack": "Eyebot_Attack",
            "hit": "Eyebot_Reaction",
            "death": "Eyebot_Death",
        },
    },
    "securitron": {
        "file": "sharedassets254.assets",
        "renderer": 831,
        "controller": ("sharedassets254.assets", 504),
        "facing": -1,
        "clips": {
            "idle": "Idle",
            "run": "Run",
            "goRight": "Go_Right",
            "attack": "Attack",
            "attack2": "Attack_2",
            "hit": "Rt_Reaction",
            "hit2": "Lf_Reaction",
            "death": "Death",
            "turnOn": "Turn on",
            "turnOff": "Turn off",
            "extinguish": "Extginguish",
            "revive": "Revive",
            "special": "Working",
        },
    },
}


def f32(value: int) -> float:
    return struct.unpack("<f", struct.pack("<I", value & 0xFFFFFFFF))[0]


def i32(value: int) -> int:
    return struct.unpack("<i", struct.pack("<I", value & 0xFFFFFFFF))[0]


def parse_streamed(streamed: Any) -> list[tuple[float, dict[int, list[float]]]]:
    """Decode Unity's streamed cubic-polynomial clip samples."""
    data = streamed.data
    pos = 0
    frames: list[tuple[float, dict[int, list[float]]]] = []
    while pos < len(data):
        time = f32(data[pos])
        count = i32(data[pos + 1])
        pos += 2
        keys: dict[int, list[float]] = {}
        for k in range(count):
            index = i32(data[pos + 5 * k])
            keys[index] = [f32(data[pos + 5 * k + 1 + j]) for j in range(4)]
        pos += count * 5
        frames.append((time, keys))
    if pos != len(data):
        raise ValueError(f"Malformed streamed clip data at {pos}/{len(data)}")
    return frames


class ClipSampler:
    """Samples one Mecanim clip's streamed, dense and constant curve channels."""

    def __init__(self, clip: Any) -> None:
        data = clip.m_MuscleClip.m_Clip.data
        self.stop = float(clip.m_MuscleClip.m_StopTime)
        self.loop = bool(clip.m_MuscleClip.m_LoopTime)
        streamed = data.m_StreamedClip
        dense = data.m_DenseClip
        constant = data.m_ConstantClip
        self.n_stream = streamed.curveCount
        self.stream = parse_streamed(streamed) if self.n_stream else []
        self.n_dense = dense.m_CurveCount if dense else 0
        self.dense = dense
        self.const = list(constant.data) if constant else []
        self.keys: dict[int, list[tuple[float, list[float]]]] = defaultdict(list)
        for time, keys in self.stream:
            for index, coeff in keys.items():
                self.keys[index].append((time, coeff))

    def value(self, curve: int, time: float) -> float:
        if curve < self.n_stream:
            keys = self.keys[curve]
            if not keys:
                return 0.0
            low, high, found = 0, len(keys) - 1, -1
            while low <= high:
                mid = (low + high) // 2
                if keys[mid][0] <= time:
                    found = mid
                    low = mid + 1
                else:
                    high = mid - 1
            if found < 0:
                return keys[0][1][3]
            key_time, coeff = keys[found]
            dt = time - key_time
            if not (math.isfinite(dt) and all(math.isfinite(v) for v in coeff)):
                return coeff[3]
            return ((coeff[0] * dt + coeff[1]) * dt + coeff[2]) * dt + coeff[3]
        local = curve - self.n_stream
        dense = self.dense
        if local < self.n_dense:
            frame_count = dense.m_FrameCount
            x = (time - dense.m_BeginTime) * dense.m_SampleRate
            index = math.floor(x)
            frac = x - index
            if index < 0:
                index = 0
                frac = 0.0
            if index >= frame_count - 1:
                index = frame_count - 1
                frac = 0.0
            n = self.n_dense
            a = dense.m_SampleArray[index * n + local]
            b = dense.m_SampleArray[(index + 1) * n + local]
            return a + (b - a) * frac
        local -= self.n_dense
        if local < len(self.const):
            return self.const[local]
        return 0.0


def bone_channels(
    clip: Any, name_by_hash: dict[int, str]
) -> dict[str, dict[str, list[int]]]:
    bindings = clip.m_ClipBindingConstant.genericBindings
    channels: dict[str, dict[str, list[int]]] = {}
    curve = 0
    for binding in bindings:
        count = (
            4 if binding.attribute == 2 else 3 if binding.attribute in (1, 3, 4) else 1
        )
        ids = list(range(curve, curve + count))
        curve += count
        name = name_by_hash.get(binding.path)
        if name is None:
            continue
        entry = channels.setdefault(name, {})
        if binding.attribute == 1:
            entry["pos"] = ids
        elif binding.attribute == 2:
            entry["rot"] = ids
        elif binding.attribute == 3:
            entry["scale"] = ids
    return channels


def sample_bone(
    sampler: ClipSampler,
    channels: dict[str, list[int]],
    time: float,
    rest_position: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rest_rotation: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 1.0),
) -> tuple[tuple[float, float, float], tuple[float, float, float, float]]:
    position = (
        tuple(sampler.value(i, time) for i in channels["pos"])
        if "pos" in channels
        else rest_position
    )
    rotation = (
        q_norm(tuple(sampler.value(i, time) for i in channels["rot"]))
        if "rot" in channels
        else rest_rotation
    )
    return position, rotation


def unique_bone_names(names: list[str]) -> list[str]:
    """Give the APK root joint a name that cannot collide with Rigby's root."""
    renamed = []
    used: set[str] = {"root"}
    for name in names:
        candidate = name
        if candidate in used:
            candidate = (
                "Root"
                if candidate == "root" and "Root" not in names
                else f"{name}_joint"
            )
        while candidate in used:
            candidate += "_"
        used.add(candidate)
        renamed.append(candidate)
    return renamed


def load_rig(
    files: dict[str, Any],
    key: str,
    config: dict[str, Any],
) -> tuple[
    list[dict[str, str]],
    dict[str, dict[str, Any]],
    dict[str, int],
    list[str],
    dict[str, str],
]:
    """Read bones and clip tracks for one creature, normalized for Rigby2D."""
    sf = files[config["file"]]
    trs: dict[int, Any] = {}
    tr_of_go: dict[int, int] = {}
    for oid, obj in sf.objects.items():
        if obj.type.name != "Transform":
            continue
        with suppress(AttributeError, KeyError, TypeError, ValueError):
            transform = obj.read()
            trs[oid] = transform
            tr_of_go[transform.m_GameObject.path_id] = oid
    renderer = sf.objects[config["renderer"]].read()
    joints = [ref.read() for ref in renderer.m_Bones]
    raw_names = [j.m_GameObject.read().m_Name for j in joints]
    names = unique_bone_names(raw_names)
    by_raw = dict(zip(raw_names, names, strict=True))
    fallback: dict[
        str, tuple[tuple[float, float, float], tuple[float, float, float, float]]
    ] = {}
    for joint, raw_name in zip(joints, raw_names, strict=True):
        local = joint.m_LocalPosition
        quat = joint.m_LocalRotation
        fallback[by_raw[raw_name]] = (
            (float(local.x), float(local.y), float(local.z)),
            q_norm((float(quat.x), float(quat.y), float(quat.z), float(quat.w))),
        )
    order: list[dict[str, str]] = []
    added = {"root"}
    pending = []
    for joint, raw_name in zip(joints, raw_names, strict=True):
        name = by_raw[raw_name]
        father = joint.m_Father
        parent = "root"
        if father and father.path_id:
            with suppress(AttributeError, KeyError, TypeError, ValueError):
                parent = by_raw.get(father.read().m_GameObject.read().m_Name, "root")
        pending.append({"name": name, "parent": parent if parent in names else "root"})
    while len(order) < len(pending):
        progressed = False
        for bone in pending:
            if bone not in order and bone["parent"] in added:
                order.append(bone)
                added.add(bone["name"])
                progressed = True
        if not progressed:
            for bone in pending:
                if bone not in order:
                    order.append(bone)
                    added.add(bone["name"])
    paths: dict[str, str] = {}
    for joint, raw_name in zip(joints, raw_names, strict=True):
        parts = []
        current = trs.get(tr_of_go.get(joint.m_GameObject.path_id, 0))
        seen: set[int] = set()
        while current is not None:
            game_object = current.m_GameObject
            if not game_object.path_id or game_object.path_id in seen:
                break
            seen.add(game_object.path_id)
            with suppress(AttributeError, KeyError, TypeError, ValueError):
                parts.append(game_object.read().m_Name)
            if not parts:
                break
            father = current.m_Father
            current = trs.get(father.path_id) if father and father.path_id else None
        paths[by_raw[raw_name]] = "/".join(reversed(parts))
    hashes: dict[int, str] = {}
    conflicts: dict[int, tuple[str, str]] = {}
    for name, path in paths.items():
        parts = path.split("/")
        for start in range(len(parts)):
            digest = zlib.crc32("/".join(parts[start:]).encode()) & 0xFFFFFFFF
            existing = hashes.get(digest)
            if existing is not None and existing != name:
                conflicts[digest] = (existing, name)
            hashes.setdefault(digest, name)
    if conflicts:
        print(f"  {key}: hash conflicts {conflicts}")
    controller_file, controller_id = config["controller"]
    controller = files[controller_file].objects[controller_id].read()
    clip_objects: dict[str, Any] = {}
    for ref in controller.m_AnimationClips:
        clip = ref.read()
        clip_objects.setdefault(clip.m_Name, clip)
    selected: dict[str, tuple[Any, ClipSampler, dict[str, dict[str, list[int]]]]] = {}
    for canonical, source in config["clips"].items():
        if source not in clip_objects:
            raise ValueError(f"{key}: missing clip {source}")
        clip = clip_objects[source]
        selected[canonical] = (clip, ClipSampler(clip), bone_channels(clip, hashes))
    scale = float(config.get("scale", 100))
    facing = int(config["facing"])
    _, idle_sampler, idle_channels = selected["idle"]
    rest: dict[
        str, tuple[tuple[float, float, float], tuple[float, float, float, float]]
    ] = {}
    for bone in order:
        name = bone["name"]
        rest_position, rest_rotation = fallback[name]
        rest[name] = sample_bone(
            idle_sampler,
            idle_channels.get(name, {}),
            0.0,
            rest_position,
            rest_rotation,
        )
    signs = {"root": facing}
    for bone in order:
        name = bone["name"]
        _, rotation = rest[name]
        parent = signs[bone["parent"]]
        signs[name] = parent * (1 if q_rotate(rotation, (0.0, 0.0, 1.0))[2] > 0 else -1)
    motions: dict[str, dict[str, Any]] = {}
    for canonical, (clip, sampler, channels) in selected.items():
        frames = max(1, round(FPS * sampler.stop))
        tracks = []
        for bone in order:
            name = bone["name"]
            parent_sign = signs[bone["parent"]]
            mirror = facing if bone["parent"] == "root" else 1
            xs: list[float] = []
            ys: list[float] = []
            angles: list[float] = []
            for index in range(frames + 1):
                time = min(index / FPS, sampler.stop)
                rest_position, rest_rotation = fallback[name]
                position, rotation = sample_bone(
                    sampler,
                    channels.get(name, {}),
                    time,
                    rest_position,
                    rest_rotation,
                )
                axis = q_rotate(rotation, (1.0, 0.0, 0.0))
                xs.append(round(position[0] * scale * mirror, 3))
                ys.append(round(position[1] * scale * parent_sign * mirror, 3))
                angles.append(
                    math.atan2(axis[1] * parent_sign * mirror, axis[0] * mirror)
                )
            unwrapped = np.degrees(np.unwrap(angles)).round(3).tolist()
            tracks.append(
                [v[:1] if min(v) == max(v) else v for v in (xs, ys, unwrapped)]
            )
        motions[canonical] = {
            "source": clip.m_Name,
            "frames": frames,
            "loop": sampler.loop,
            "tracks": tracks,
        }
    root_index = next(i for i, bone in enumerate(order) if bone["parent"] == "root")
    idle_root_x = motions["idle"]["tracks"][root_index][0][0]
    idle_root_y = motions["idle"]["tracks"][root_index][1][0]
    for motion in motions.values():
        xs, ys = motion["tracks"][root_index][0], motion["tracks"][root_index][1]
        dx = idle_root_x - xs[0]
        dy = idle_root_y - ys[0]
        motion["tracks"][root_index][0] = [round(x + dx, 3) for x in xs]
        motion["tracks"][root_index][1] = [round(y + dy, 3) for y in ys]
    for motion in motions.values():
        for track in motion["tracks"]:
            for axis, values in enumerate(track):
                track[axis] = values if min(values) != max(values) else values[:1]
    # Re-run constant compression after root translation normalization.
    return order, motions, signs, raw_names, by_raw


# ---- rest pose, APK skinned mesh and texture ----------------------------------------------


def affine(x: float, y: float, degrees: float) -> tuple[float, ...]:
    r = math.radians(degrees)
    c, s = math.cos(r), math.sin(r)
    return (c, s, -s, c, x, y)


def multiply(left: tuple[float, ...], right: tuple[float, ...]) -> tuple[float, ...]:
    la, lb, lc, ld, ltx, lty = left
    ra, rb, rc, rd, rtx, rty = right
    return (
        la * ra + lc * rb,
        lb * ra + ld * rb,
        la * rc + lc * rd,
        lb * rc + ld * rd,
        la * rtx + lc * rty + ltx,
        lb * rtx + ld * rty + lty,
    )


def apply(m: tuple[float, ...], point: tuple[float, float]) -> tuple[float, float]:
    a, b, c, d, tx, ty = m
    x, y = point
    return (a * x + c * y + tx, b * x + d * y + ty)


def setup_from_tracks(
    motion: dict[str, Any], bones: list[dict[str, str]], frame: int = 0
) -> list[dict[str, Any]]:
    out = []
    for index, bone in enumerate(bones):
        xs, ys, angles = motion["tracks"][index]
        out.append(
            {
                "name": bone["name"],
                "parent": bone["parent"],
                "x": xs[frame % len(xs)],
                "y": ys[frame % len(ys)],
                "rot": angles[frame % len(angles)],
            }
        )
    return out


def setup_at_time(
    motion: dict[str, Any], bones: list[dict[str, str]], time: float
) -> list[dict[str, Any]]:
    """Sample linearly interpolated bone transforms at a fractional frame."""
    frames = motion["frames"]
    clamped = min(max(time, 0.0), float(frames))
    frame = math.floor(clamped)
    fraction = clamped - frame
    next_frame = min(frame + 1, frames)
    out = []
    for index, bone in enumerate(bones):
        xs, ys, angles = motion["tracks"][index]

        def sample(values: list[float]) -> float:
            if len(values) == 1:
                return values[0]
            return values[frame] + (values[next_frame] - values[frame]) * fraction

        out.append(
            {
                "name": bone["name"],
                "parent": bone["parent"],
                "x": sample(xs),
                "y": sample(ys),
                "rot": sample(angles),
            }
        )
    return out


def world_of(setup: list[dict[str, Any]]) -> dict[str, tuple[float, ...]]:
    worlds: dict[str, tuple[float, ...]] = {}
    for bone in setup:
        local = affine(bone["x"], bone["y"], bone["rot"])
        parent = worlds.get(bone["parent"], (1.0, 0.0, 0.0, 1.0, 0.0, 0.0))
        worlds[bone["name"]] = multiply(parent, local)
    return worlds


def skinned_mesh(
    renderer: Any,
    raw_names: list[str],
    raw_to_name: dict[str, str],
    signs: dict[str, int],
    scale: float,
) -> tuple[list[list[tuple[str, float, float, float]]], list[float], list[int]]:
    """Convert the APK's low-poly skinned mesh into Rigby2D weighted vertices."""
    mesh = renderer.m_Mesh.read()
    data = MeshHandler(mesh)
    data.process()
    if data.m_Vertices is None or data.m_UV0 is None or data.m_BoneIndices is None:
        raise ValueError("APK skinned mesh is missing vertices, UVs or bone indices")
    bindposes = [
        np.array([[getattr(p, f"e{r}{c}") for c in range(4)] for r in range(4)])
        for p in mesh.m_BindPose
    ]
    if len(bindposes) != len(raw_names):
        raise ValueError("Renderer bones and mesh bind poses disagree")
    packed: list[list[tuple[str, float, float, float]]] = []
    for index, point in enumerate(data.m_Vertices):
        bone_ids = data.m_BoneIndices[index]
        weights = (
            data.m_BoneWeights[index]
            if data.m_BoneWeights is not None
            else [1.0] * len(bone_ids)
        )
        active = [
            (bone, weight) for bone, weight in zip(bone_ids, weights) if weight > 1e-6
        ]
        total = sum(weight for _, weight in active)
        if total <= 0:
            raise ValueError("APK mesh vertex has no weights")
        entries = []
        for bone, weight in active:
            name = raw_to_name[raw_names[bone]]
            position = bindposes[bone] @ np.array([*point, 1.0])
            entries.append(
                (
                    name,
                    float(position[0]) * scale,
                    float(position[1]) * scale * signs[name],
                    float(weight) / total,
                )
            )
        packed.append(entries)
    uvs: list[float] = []
    for u, v in data.m_UV0:
        uvs.extend([round(float(u), 6), round(1.0 - float(v), 6)])
    triangles = [
        int(vertex)
        for submesh in data.get_triangles()
        for triangle in submesh
        for vertex in triangle
    ]
    return packed, uvs, triangles


def mesh_bounds(
    vertices: list[list[tuple[str, float, float, float]]],
    worlds: dict[str, tuple[float, ...]],
) -> tuple[float, float, float, float]:
    xs: list[float] = []
    ys: list[float] = []
    for entries in vertices:
        x = y = 0.0
        for name, lx, ly, weight in entries:
            wx, wy = apply(worlds[name], (lx, ly))
            x += wx * weight
            y += wy * weight
        xs.append(x)
        ys.append(y)
    return min(xs), min(ys), max(xs), max(ys)


def material_image(renderer: Any) -> Any:
    """Read the renderer's main material texture from the bundle."""
    for material_ref in renderer.m_Materials:
        material = material_ref.read()
        for name, value in material.m_SavedProperties.m_TexEnvs:
            if name == "_MainTex" and value.m_Texture.path_id:
                return value.m_Texture.read().image.convert("RGBA")
    raise ValueError("APK renderer has no _MainTex material texture")


def build_species(
    files: dict[str, Any], key: str, config: dict[str, Any]
) -> dict[str, Any]:
    bones, motions, signs, raw_names, raw_to_name = load_rig(files, key, config)
    renderer = files[config["file"]].objects[config["renderer"]].read()
    scale = float(config.get("scale", 100))
    vertices, uvs, triangles = skinned_mesh(
        renderer, raw_names, raw_to_name, signs, scale
    )
    texture = material_image(renderer)
    width, height = texture.size
    root_index = next(i for i, bone in enumerate(bones) if bone["parent"] == "root")
    setup = setup_from_tracks(motions["idle"], bones, 0)
    worlds = world_of(setup)
    min_x, min_y, max_x, max_y = mesh_bounds(vertices, worlds)
    mesh_w = max_x - min_x
    mesh_h = max_y - min_y
    view_size = max(mesh_w, mesh_h) * config.get("view_margin", 1.12)
    center_x = (min_x + max_x) / 2
    shift_x = -center_x
    shift_y = -min_y
    for motion in motions.values():
        tracks = motion["tracks"][root_index]
        tracks[0] = [round(v + shift_x, 3) for v in tracks[0]]
        tracks[1] = [round(v + shift_y, 3) for v in tracks[1]]
    for clip_name in config.get("ground_pin", []):
        motion = motions[clip_name]
        tracks = motion["tracks"][root_index]
        if len(tracks[1]) == 1:
            tracks[1] = tracks[1] * (motion["frames"] + 1)
        pinned_y = []
        for frame in range(motion["frames"] + 1):
            setup = setup_from_tracks(motion, bones, frame)
            min_y = mesh_bounds(vertices, world_of(setup))[1]
            pinned_y.append(round(tracks[1][frame] - min_y, 3))
        tracks[1] = pinned_y
    root_idle = motions["idle"]["tracks"][root_index]
    rx0, ry0 = root_idle[0][0], root_idle[1][0]
    clamp_x = config.get("root_clamp_x", mesh_w * 0.18)
    clamp_y = config.get("root_clamp_y", mesh_h * 0.18)
    for motion in motions.values():
        tracks = motion["tracks"][root_index]
        tracks[0] = [
            round(rx0 + max(-clamp_x, min(clamp_x, x - rx0)), 3) for x in tracks[0]
        ]
        tracks[1] = [
            round(ry0 + max(-clamp_y, min(clamp_y, y - ry0)), 3) for y in tracks[1]
        ]
        for axis, values in enumerate(tracks):
            tracks[axis] = values if min(values) != max(values) else values[:1]
    framing: dict[str, list[float]] = {}
    for name, motion in motions.items():
        clip_min_x = clip_min_y = math.inf
        clip_max_x = clip_max_y = -math.inf
        for step in range(motion["frames"] * 2 + 1):
            setup = setup_at_time(motion, bones, step / 2)
            worlds = world_of(setup)
            bx0, by0, bx1, by1 = mesh_bounds(vertices, worlds)
            clip_min_x = min(clip_min_x, bx0)
            clip_min_y = min(clip_min_y, by0)
            clip_max_x = max(clip_max_x, bx1)
            clip_max_y = max(clip_max_y, by1)
        framing[name] = [
            round(clip_min_x, 3),
            round(clip_min_y, 3),
            round(clip_max_x, 3),
            round(clip_max_y, 3),
        ]
    vertices_packed: list[float] = []
    bone_index_by_name = {bone["name"]: index for index, bone in enumerate(bones)}
    for entries in vertices:
        vertices_packed.append(len(entries))
        for name, lx, ly, weight in entries:
            vertices_packed.extend(
                [
                    bone_index_by_name[name] + 1,
                    round(lx, 3),
                    round(ly, 3),
                    round(weight, 6),
                ]
            )
    OUT.mkdir(parents=True, exist_ok=True)
    texture.save(OUT / f"{key}.webp", lossless=True)
    return {
        "texture": {"file": f"{key}.webp", "width": width, "height": height},
        "aspect": round(mesh_w / mesh_h, 6),
        "height": round(view_size, 3),
        "bones": bones,
        "clips": motions,
        "framing": framing,
        "mesh": {
            "type": "mesh",
            "width": width,
            "height": height,
            "vertices": vertices_packed,
            "uvs": uvs,
            "triangles": triangles,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path.home()
        / "Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    parser.add_argument("--only", action="append", choices=sorted(SPECIES))
    args = parser.parse_args()
    files = load_bundle(args.bundle).files
    keys = args.only or list(SPECIES)
    output: dict[str, Any] = {}
    for key in keys:
        output[key] = build_species(files, key, SPECIES[key])
        rig = output[key]
        print(
            f"{key}: {len(rig['bones'])} bones, {len(rig['clips'])} clips, "
            f"height={rig['height']}, texture={rig['texture']['width']}x{rig['texture']['height']}"
        )
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "creatures.json").write_text(
        json.dumps(output, separators=(",", ":"), allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    main()
