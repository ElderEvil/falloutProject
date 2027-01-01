#!/usr/bin/env python3
# ruff: noqa: BLE001, S112
r"""Extract original room scenes and room icons from the Fallout Shelter APK.

The room prefabs in ``data.unity3d`` are Unity scene models with their own
textures and ``LightMapLoader`` components. This script finds every buildable
room prefab, renders a consistent cutaway scene per tier and bay count, and
extracts the icon cells from the ``Rooms_HD`` atlas into:

- ``frontend/public/assets/room-scenes/apk/scenes/<slug>-t<tier>-s<size>.webp``
- ``frontend/public/assets/room-scenes/apk/icons/<slug>.png``
- ``frontend/public/assets/room-scenes/apk/icons/atlas-cells/rXcY.png``
- ``frontend/public/assets/room-scenes/apk/manifest.json``

Requires UnityPy, Pillow and NumPy. Example::

    uv run --with UnityPy --with pillow --with numpy python \
        scripts/extract_room_art.py \
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
        --out frontend/public/assets/room-scenes/apk
"""

from __future__ import annotations

import argparse
import json
import math
import operator
import re
import struct
from pathlib import Path
from typing import Any

import numpy as np
import UnityPy
from extract_fallout_dweller_motion import eval_keys, extract_curves
from PIL import Image
from UnityPy.files import BundleFile
from UnityPy.helpers.MeshHelper import MeshHandler

DEFAULT_BUNDLE = Path(
    "/home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d"
)
DEFAULT_OUT = Path("frontend/public/assets/room-scenes/apk")
ASSET_PREFIX = "/assets/room-scenes/apk"

ROOM_FAMILIES: tuple[tuple[str, str, str], ...] = (
    ("Armory", "Armory", "armory"),
    ("Lounge", "Bar_room", "lounge"),
    ("Diner", "Cafeteria", "diner"),
    ("Game room", "Game_room", "game-room"),
    ("Classroom", "Class_room", "classroom"),
    ("Athletics room", "Agility_room", "athletics-room"),
    ("Nuclear reactor", "Fusion_reactor_room", "nuclear-reactor"),
    ("Power Generator", "Power_Plant_room", "power-generator"),
    ("Weight room", "GYM_room", "weight-room"),
    ("Garden", "Hydroponic_farm_room", "garden"),
    ("Living room", "living_quarters", "living-quarters"),
    ("Medbay", "Med_room", "medbay"),
    ("Nuka-Cola bottler", "Nuka_room", "nuka-cola-bottler"),
    ("Outfit workshop", "Outfit_factory_room", "outfit-workshop"),
    ("Radio studio", "Radio_station_room", "radio-studio"),
    ("Science Lab", "Science_Lab_room", "science-lab"),
    ("Storage room", "Storage", "storage-room"),
    ("Fitness room", "endurance_room", "fitness-room"),
    ("Water purification", "Water_Purification_room", "water-purification"),
    ("Water Treatment", "Water_L", "water-treatment"),
    ("Weapon workshop", "Weapon_factory_room", "weapon-workshop"),
    ("Overseer's Office", "Overseer", "overseers-office"),
    ("Theme workshop", "DesignFactory", "theme-workshop"),
)

SPECIAL_SCENES: dict[str, tuple[str, list[tuple[str, str, int, int]]]] = {
    "Barbershop": (
        "barbershop",
        [
            ("sharedassets273.assets", "Babershop_room_l1_R2_optimized", 1, 2),
            ("sharedassets274.assets", "Babershop_room_l2_R2_optimized", 2, 2),
        ],
    ),
    "Elevator": (
        "elevator",
        [
            ("level253", "MSH_Elevator_Room_optimized", 1, 1),
        ],
    ),
}

ICON_METADATA: dict[str, dict[str, str | None]] = {
    "r1c1": {
        "room": "Theme workshop",
        "slug": "theme-workshop",
        "matched": "FOS Theme workshop icon.png",
    },
    "r1c2": {"room": "Garden", "slug": "garden", "matched": "FOS Garden icon.png"},
    "r1c3": {"room": None, "slug": "atlas-extra-r1c3", "matched": None},
    "r2c1": {"room": None, "slug": "atlas-extra-r2c1", "matched": None},
    "r2c2": {
        "room": "Weight room",
        "slug": "weight-room",
        "matched": "FOS Weight room icon.png",
    },
    "r2c3": {"room": None, "slug": "atlas-extra-r2c3", "matched": None},
    "r3c1": {
        "room": "Classroom",
        "slug": "classroom",
        "matched": "FOS Classroom icon.png",
    },
    "r3c2": {
        "room": "Power Generator",
        "slug": "power-generator",
        "matched": "FOS Power room icon.png",
    },
    "r3c3": {
        "room": "Fitness room",
        "slug": "fitness-room",
        "matched": "FOS Fitness room icon.png",
    },
    "r3c4": {
        "room": "Weapon workshop",
        "slug": "weapon-workshop",
        "matched": "FOS Weapon workshop icon.png",
    },
    "r4c1": {
        "room": "Game room",
        "slug": "game-room",
        "matched": "FOS Game room icon.png",
    },
    "r4c2": {
        "room": "Nuclear reactor",
        "slug": "nuclear-reactor",
        "matched": "FOS Nuclear reactor icon.png",
    },
    "r4c3": {
        "room": "Storage room",
        "slug": "storage-room",
        "matched": "FOS Storage icon.png",
    },
    "r4c4": {
        "room": "Water purification",
        "slug": "water-purification",
        "matched": "FOS Water purification icon.png",
    },
    "r4c5": {
        "room": "Water Treatment",
        "slug": "water-treatment",
        "matched": "FOS Water treatment icon.png",
    },
    "r5c1": {"room": "Diner", "slug": "diner", "matched": "FOS Diner icon.png"},
    "r5c2": {
        "room": "Elevator",
        "slug": "elevator",
        "matched": "FOS Elevator icon.png",
    },
    "r5c3": {
        "room": "Overseer's Office",
        "slug": "overseers-office",
        "matched": "FOS Overseer's office icon.png",
    },
    "r5c4": {
        "room": "Radio studio",
        "slug": "radio-studio",
        "matched": "FOS Radio studio icon.png",
    },
    "r5c5": {
        "room": "Science Lab",
        "slug": "science-lab",
        "matched": "FOS Science lab icon.png",
    },
    "r6c1": {
        "room": "Barbershop",
        "slug": "barbershop",
        "matched": "FOS Barber shop icon.png",
    },
    "r6c2": {
        "room": "Athletics room",
        "slug": "athletics-room",
        "matched": "FOS Athletics room icon.png",
    },
    "r6c3": {
        "room": "Living room",
        "slug": "living-quarters",
        "matched": "FOS Living quarters icon.png",
    },
    "r6c4": {"room": "Medbay", "slug": "medbay", "matched": "FOS Medbay icon.png"},
    "r6c5": {
        "room": "Nuka-Cola bottler",
        "slug": "nuka-cola-bottler",
        "matched": "FOS Nuka Cola bottler icon.png",
    },
    "r7c1": {
        "room": "Outfit workshop",
        "slug": "outfit-workshop",
        "matched": "FOS Outfit workshop icon.png",
    },
    "r7c2": {"room": "Lounge", "slug": "lounge", "matched": "FOS Lounge icon.png"},
    "r8c1": {
        "room": "Nuka-Cola bottler (Sunset Sarsaparilla theme)",
        "slug": "nuka-cola-bottler-sunset-sarsaparilla",
        "matched": None,
    },
    "r8c2": {"room": "Armory", "slug": "armory", "matched": "FOS Armory icon.png"},
}

ROOT_NAME_RE = re.compile(r"^m(?:sh|hs)_.+_optimized$", re.IGNORECASE)
TIER_SIZE_RE = re.compile(r"[Ll](\d+)_[Rr](\d+)_optimized$")
SCENE_WIDTH_PER_BAY = 612
SCENE_HEIGHT = 400
CAMERA_POSITION = (0.0, 3.15, 50.0)
CAMERA_PITCH_DEG = -0.26
CAMERA_VFOV_DEG = 7.8
SCENE_GAIN = 0.5
ROOM_EXPOSURE = {"classroom": 1.5, "nuclear-reactor": 1.5}
ROOM_CAMERA_OFFSET_X = {"vault-door": 0.725}
ENTRANCE_LIGHT_GAIN = 0.15
LIGHTMAP_GAIN = 1.5
LIGHTMAP_OFFSET = 0.4


def quat_matrix(q: tuple[float, float, float, float]) -> np.ndarray:
    """Convert a Unity quaternion to a 3x3 rotation matrix."""
    x, y, z, w = q
    n = math.sqrt(x * x + y * y + z * z + w * w)
    x, y, z, w = x / n, y / n, z / n, w / n
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ],
        dtype=np.float64,
    )


def local_matrix_from_trs(pos: Any, rot: Any, scale: Any) -> np.ndarray:
    """Build a 4x4 local matrix from translation, rotation and scale."""
    matrix = np.eye(4)
    matrix[:3, :3] = quat_matrix(tuple(rot)) @ np.diag(list(scale))
    matrix[:3, 3] = list(pos)
    return matrix


def local_matrix(transform: Any) -> np.ndarray:
    """Return the local transform matrix of a Unity transform."""
    pos = transform.m_LocalPosition
    rot = transform.m_LocalRotation
    scale = transform.m_LocalScale
    return local_matrix_from_trs(
        (pos.x, pos.y, pos.z),
        (rot.x, rot.y, rot.z, rot.w),
        (scale.x, scale.y, scale.z),
    )


class RoomScene:
    """Loaded room renderables with optional legacy Unity animation sampling."""

    def __init__(
        self,
        renderables: list[dict[str, Any]],
        parents: dict[int, int | None],
        rest_trs: dict[
            int,
            tuple[
                tuple[float, float, float],
                tuple[float, float, float, float],
                tuple[float, float, float],
            ],
        ],
        clips: list[dict[str, Any]],
    ) -> None:
        """Store the node tree, rest poses and resolved animation clips."""
        self.renderables = renderables
        self.parents = parents
        self.rest_trs = rest_trs
        self.clips = clips
        worlds = self._matrices_at(None)
        for renderable in renderables:
            matrix = worlds[renderable["node_id"]]
            renderable["verts"] = (matrix @ renderable["local_verts"].T).T[:, :3]

    @property
    def duration(self) -> float:
        """Longest resolved clip duration in seconds."""
        return max((clip["duration"] for clip in self.clips), default=0.0)

    def _matrices_at(
        self,
        time: float | None,
        clips: list[dict[str, Any]] | None = None,
        loop_duration: float | None = None,
    ) -> dict[int, np.ndarray]:
        channels_at: dict[int, dict[str, tuple[bool, list[Any], float]]] = {}
        if time is not None:
            for clip in self.clips if clips is None else clips:
                duration = float(clip["duration"])
                if loop_duration is not None and loop_duration > 0:
                    cycles = max(1, round(loop_duration / duration))
                    phase = (time / loop_duration * cycles * duration) % duration
                else:
                    phase = time % duration
                for node_id, channels in clip["tracks"].items():
                    entry = channels_at.setdefault(node_id, {})
                    for kind, (quat, keys) in channels.items():
                        entry[kind] = (quat, keys, phase)
        worlds: dict[int, np.ndarray] = {}
        for tid, parent in self.parents.items():
            pos, rot, scale = self.rest_trs[tid]
            if tid in channels_at:
                channels = channels_at[tid]
                if "pos" in channels:
                    quat, keys, phase = channels["pos"]
                    pos = eval_keys(keys, phase, quat)
                if "rot" in channels:
                    quat, keys, phase = channels["rot"]
                    rot = eval_keys(keys, phase, quat)
                if "scale" in channels:
                    quat, keys, phase = channels["scale"]
                    scale = eval_keys(keys, phase, quat)
            local = local_matrix_from_trs(pos, rot, scale)
            worlds[tid] = local if parent is None else worlds[parent] @ local
        return worlds

    def renderables_at(
        self,
        time: float | None,
        clips: list[dict[str, Any]] | None = None,
        loop_duration: float | None = None,
    ) -> list[dict[str, Any]]:
        """Return renderables transformed for ``time`` (``None`` = rest pose)."""
        worlds = self._matrices_at(time, clips, loop_duration)
        result = []
        for renderable in self.renderables:
            matrix = worlds[renderable["node_id"]]
            verts = (matrix @ renderable["local_verts"].T).T[:, :3]
            item = dict(renderable)
            item["verts"] = verts
            result.append(item)
        return result


def sample_bilinear(tex: np.ndarray, uv: np.ndarray) -> np.ndarray:
    """Sample a wrapped RGBA texture at bilinear UV coordinates."""
    h, w = tex.shape[:2]
    shape = uv.shape[:-1]
    uv = uv.reshape(-1, 2)
    u = uv[:, 0] % 1.0
    v = (1.0 - uv[:, 1]) % 1.0
    x = u * (w - 1)
    y = v * (h - 1)
    x0 = np.floor(x).astype(np.int32)
    y0 = np.floor(y).astype(np.int32)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)
    fx = (x - x0)[:, None]
    fy = (y - y0)[:, None]
    c00 = tex[y0, x0]
    c10 = tex[y0, x1]
    c01 = tex[y1, x0]
    c11 = tex[y1, x1]
    out = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy
    return out.reshape(*shape, tex.shape[2])


def srgb_to_linear(values: np.ndarray) -> np.ndarray:
    """Convert sRGB-encoded RGB values to linear light."""
    values = np.clip(values, 0.0, 1.0)
    return np.where(
        values <= 0.04045,
        values / 12.92,
        np.power((values + 0.055) / 1.055, 2.4),
    ).astype(np.float32)


def linear_to_srgb(values: np.ndarray) -> np.ndarray:
    """Convert linear-light RGB values to sRGB encoding."""
    values = np.clip(values, 0.0, None)
    return np.where(
        values <= 0.0031308,
        values * 12.92,
        1.055 * np.power(values, 1.0 / 2.4) - 0.055,
    ).astype(np.float32)


class ApkBundle:
    """Access room prefabs, textures, and lightmaps from a loaded APK bundle."""

    def __init__(self, path: Path) -> None:
        """Load the Unity bundle at ``path``."""
        self.env = UnityPy.load(str(path))
        outer = next(iter(self.env.files.values()))
        if not isinstance(outer, BundleFile):
            raise TypeError(f"Expected a Unity asset bundle at {path}")
        self.files = outer.files
        self.tex_cache: dict[tuple[str, int], np.ndarray] = {}
        self.lm_cache: dict[tuple[str, int, int], np.ndarray | None] = {}
        self.shader_cache: dict[tuple[int, int, int], dict[str, Any]] = {}

    def _resolve_file(
        self, sf: Any, file_id: int
    ) -> tuple[Any, str] | tuple[None, None]:
        if file_id == 0:
            return sf, sf.name
        try:
            external = sf.externals[file_id - 1]
        except IndexError:
            return None, None
        name = Path(
            getattr(external, "path", None) or getattr(external, "name", "")
        ).name
        return self.files.get(name), name

    def _shader_descriptor(self, sf: Any, shader_ptr: Any) -> dict[str, Any]:
        """Read pass state and property names for a material's shader."""
        default: dict[str, Any] = {
            "name": "",
            "uses_texture": True,
            "uses_color": True,
            "uses_vertex_color": True,
            "uses_vertex_alpha": False,
            "cull": 0,
            "z_write": True,
            "src_blend": 1,
            "dst_blend": 0,
            "write_alpha": True,
            "transparent": False,
            "additive": False,
        }
        if shader_ptr is None or shader_ptr.m_PathID == 0:
            return default
        key = (id(sf), int(shader_ptr.m_FileID), int(shader_ptr.m_PathID))
        cached = self.shader_cache.get(key)
        if cached is not None:
            return cached
        try:
            shader = shader_ptr.read()
            parsed = shader.m_ParsedForm
            name = str(parsed.m_Name)
            properties = {str(prop.m_Name) for prop in parsed.m_PropInfo.m_Props}
            pass_state = parsed.m_SubShaders[0].m_Passes[0].m_State
            blend_state = pass_state.rtBlend0
            cull = round(float(pass_state.culling.val))
            z_write = float(pass_state.zWrite.val) > 0.5
            src_blend = round(float(blend_state.srcBlend.val))
            dst_blend = round(float(blend_state.destBlend.val))
            col_mask = round(float(blend_state.colMask.val))
            descriptor = {
                "name": name,
                "uses_texture": "_MainTex" in properties,
                "uses_color": "_Color" in properties,
                "uses_vertex_color": (
                    "VertexColor" in name
                    or "FakeDynamicLightmap" in name
                    or "Entrance_light" in name
                ),
                "uses_vertex_alpha": "Entrance_light" in name,
                "cull": cull,
                "z_write": z_write,
                "src_blend": src_blend,
                "dst_blend": dst_blend,
                "write_alpha": bool(col_mask & 1),
                "transparent": not z_write or src_blend != 1 or dst_blend != 0,
                "additive": src_blend == 5 and dst_blend == 1,
            }
        except Exception:
            descriptor = dict(default)
        self.shader_cache[key] = descriptor
        return descriptor

    def _read_texture(self, sf: Any, path_id: int) -> np.ndarray | None:
        obj = sf.objects.get(path_id)
        if obj is None or obj.type.name != "Texture2D":
            return None
        try:
            data = obj.read()
            return np.asarray(data.image.convert("RGBA")).astype(np.float32) / 255.0
        except Exception:
            return None

    def _read_tex_ptr(self, sf: Any, ptr: Any) -> np.ndarray | None:
        if ptr is None or ptr.m_PathID == 0:
            return None
        target_sf, target_name = self._resolve_file(sf, ptr.m_FileID)
        if target_sf is None or target_name is None:
            return None
        key = (target_name, ptr.m_PathID)
        if key in self.tex_cache:
            return self.tex_cache[key]
        tex = self._read_texture(target_sf, ptr.m_PathID)
        if tex is None:
            return None
        self.tex_cache[key] = tex
        return tex

    def _read_lightmap_ptr(
        self, sf: Any, file_id: int, path_id: int
    ) -> np.ndarray | None:
        if path_id == 0:
            return None
        key = (sf.name, file_id, path_id)
        if key in self.lm_cache:
            return self.lm_cache[key]
        target_sf, _ = self._resolve_file(sf, file_id)
        tex = self._read_texture(target_sf, path_id) if target_sf is not None else None
        self.lm_cache[key] = tex
        return tex

    @staticmethod
    def _lightmap_component(sf: Any, go: Any) -> tuple[int, int] | None:
        for component in go.m_Component:
            try:
                obj = sf.objects[component.component.path_id]
            except KeyError:
                continue
            if obj.type.name != "MonoBehaviour":
                continue
            raw = obj.get_raw_data()
            if len(raw) == 80 and raw[20:24] == b"\x74\x06\x00\x00":
                file_id = struct.unpack_from("<i", raw, 52)[0]
                path_id = struct.unpack_from("<q", raw, 56)[0]
                return file_id, path_id
        return None

    def load_room_scene(
        self, fname: str, root_go_name: str, *, include_inactive_root: bool = False
    ) -> RoomScene:
        """Load a room prefab together with its legacy animation channels."""
        sf = self.files[fname]
        children: dict[int, list[int]] = {}
        go_of_t: dict[int, Any] = {}
        rest_trs: dict[
            int,
            tuple[
                tuple[float, float, float],
                tuple[float, float, float, float],
                tuple[float, float, float],
            ],
        ] = {}
        for oid, obj in sf.objects.items():
            if obj.type.name != "Transform":
                continue
            data = obj.read()
            try:
                go = data.m_GameObject.read()
            except Exception:
                go = None
            children[oid] = [child.path_id for child in data.m_Children]
            go_of_t[oid] = go
            pos = data.m_LocalPosition
            rot = data.m_LocalRotation
            scale = data.m_LocalScale
            rest_trs[oid] = (
                (pos.x, pos.y, pos.z),
                (rot.x, rot.y, rot.z, rot.w),
                (scale.x, scale.y, scale.z),
            )

        roots = []
        for oid, obj in sf.objects.items():
            if obj.type.name != "GameObject":
                continue
            data = obj.read()
            if data.m_Name == root_go_name:
                roots.append((oid, data))
        if not roots:
            raise RuntimeError(f"no root {root_go_name} in {fname}")
        _, root_go = roots[0]
        comps = [
            (p.component.path_id, sf.objects[p.component.path_id].type.name)
            for p in root_go.m_Component
        ]
        root_t = next(cid for cid, name in comps if name == "Transform")

        parents: dict[int, int | None] = {}
        paths: dict[int, tuple[str, ...]] = {}
        animations: list[tuple[int, Any]] = []
        nodes: list[tuple[str, int, int, int, Any]] = []

        def visit(tid: int, parent_tid: int | None) -> None:
            go = go_of_t[tid]
            if (
                not (include_inactive_root and tid == root_t)
                and go is not None
                and not bool(getattr(go, "m_IsActive", True))
            ):
                return
            gname = go.m_Name if go is not None else ""
            parents[tid] = parent_tid
            paths[tid] = (paths[parent_tid] if parent_tid is not None else ()) + (
                gname,
            )
            components = []
            if go is not None:
                components = [
                    (p.component.path_id, sf.objects[p.component.path_id].type.name)
                    for p in go.m_Component
                ]
            anim = next((cid for cid, name in components if name == "Animation"), None)
            if anim is not None:
                animations.append((tid, sf.objects[anim].read()))
            mf = next((cid for cid, name in components if name == "MeshFilter"), None)
            mr = next((cid for cid, name in components if name == "MeshRenderer"), None)
            if mf is not None and mr is not None and go is not None:
                nodes.append((gname, tid, mf, mr, go))
            for child in children.get(tid, []):
                visit(child, tid)

        visit(root_t, None)
        renderables: list[dict[str, Any]] = []
        for gname, tid, mf, mr, go in nodes:
            try:
                mesh_filter = sf.objects[mf].read()
                mesh_obj = mesh_filter.m_Mesh.read()
                mesh_handler = MeshHandler(mesh_obj)
                mesh_handler.process()
            except Exception:
                continue
            if not mesh_handler.m_Vertices:
                continue
            local_verts = np.array(
                [[v[0], v[1], v[2], 1.0] for v in mesh_handler.m_Vertices],
                dtype=np.float64,
            )
            uv0 = np.array([[u[0], u[1]] for u in mesh_handler.m_UV0], dtype=np.float32)
            uv1 = (
                np.array([[u[0], u[1]] for u in mesh_handler.m_UV1], dtype=np.float32)
                if mesh_handler.m_UV1
                else None
            )
            if mesh_handler.m_Colors:
                cols = np.array(mesh_handler.m_Colors, dtype=np.float32)
                if cols.size and float(cols.max()) > 1.5:
                    cols /= 255.0
            else:
                cols = np.ones((len(local_verts), 4), dtype=np.float32)
            indices = np.array(mesh_handler.m_IndexBuffer, dtype=np.int32)
            renderer = sf.objects[mr].read()
            materials = []
            material_colors = []
            material_tints = []
            shader_descriptors = []
            material_transparent = []
            for material_ptr in renderer.m_Materials:
                tex = None
                material_color = np.ones(4, dtype=np.float32)
                material_tint = np.ones(4, dtype=np.float32)
                descriptor = self._shader_descriptor(sf, None)
                if material_ptr.m_PathID != 0:
                    try:
                        material = material_ptr.read()
                        # Pointers inside a material are relative to the file that owns it,
                        # which is often a shared asset file rather than the room's own.
                        owner = material.object_reader.assets_file
                        descriptor = self._shader_descriptor(owner, material.m_Shader)
                        for key, value in material.m_SavedProperties.m_Colors:
                            if key == "_Color":
                                material_color = np.array(
                                    [value.r, value.g, value.b, value.a],
                                    dtype=np.float32,
                                )
                            elif key == "_RLightTint":
                                material_tint = np.array(
                                    [value.r, value.g, value.b, value.a],
                                    dtype=np.float32,
                                )
                        for key, env_value in material.m_SavedProperties.m_TexEnvs:
                            if key == "_MainTex" and env_value.m_Texture.m_PathID != 0:
                                tex = self._read_tex_ptr(owner, env_value.m_Texture)
                    except Exception:
                        tex = None
                if tex is None:
                    tex = np.ones((1, 1, 4), dtype=np.float32)
                materials.append(tex)
                material_colors.append(material_color)
                material_tints.append(material_tint)
                shader_descriptors.append(descriptor)
                material_transparent.append(bool(descriptor["transparent"]))
            lm_ptr = self._lightmap_component(sf, go)
            lightmap = self._read_lightmap_ptr(sf, *lm_ptr) if lm_ptr else None
            submeshes = []
            for submesh_index, submesh in enumerate(mesh_obj.m_SubMeshes):
                start = submesh.firstByte // (2 if mesh_obj.m_IndexFormat == 0 else 4)
                tris = indices[start : start + submesh.indexCount].reshape(-1, 3)
                submeshes.append((submesh_index, tris))
            renderables.append(
                {
                    "gname": gname,
                    "node_id": tid,
                    "local_verts": local_verts,
                    "uv0": uv0,
                    "uv1": uv1,
                    "cols": cols,
                    "tris": submeshes,
                    "mats": materials,
                    "mat_colors": material_colors,
                    "mat_tints": material_tints,
                    "mat_shaders": shader_descriptors,
                    "mat_transparent": material_transparent,
                    "lm": lightmap,
                }
            )
        clips = self._animation_tracks(animations, paths)
        return RoomScene(renderables, parents, rest_trs, clips)

    @staticmethod
    def _animation_tracks(
        animations: list[tuple[int, Any]],
        paths: dict[int, tuple[str, ...]],
    ) -> list[dict[str, Any]]:
        """Resolve legacy Animation clips onto descendant transforms."""
        clips: list[dict[str, Any]] = []
        for owner_tid, animation in animations:
            clip = None
            pointer = getattr(animation, "m_Animation", None)
            if pointer is not None and pointer.m_PathID != 0:
                try:
                    clip = pointer.read()
                except Exception:
                    clip = None
            if clip is None:
                for candidate in animation.m_Animations:
                    if candidate.m_PathID == 0:
                        continue
                    try:
                        clip = candidate.read()
                    except Exception:
                        continue
                    break
            if clip is None:
                continue
            try:
                curves = extract_curves(clip)
            except Exception:
                continue
            if not curves:
                continue
            owner_path = paths[owner_tid]
            depth = len(owner_path)
            relative = {
                "/".join(node_path[depth:]): node_id
                for node_id, node_path in paths.items()
                if node_path[:depth] == owner_path
            }
            clip_end = 0.0
            tracks: dict[int, dict[str, tuple[bool, list[Any]]]] = {}
            for path, channels in curves.items():
                node_id = relative.get(path)
                if node_id is None:
                    continue
                entry = tracks.setdefault(node_id, {})
                for kind, (quat, keys) in channels.items():
                    if not keys:
                        continue
                    entry[kind] = (quat, keys)
                    clip_end = max(clip_end, max(key[0] for key in keys))
            if tracks and clip_end > 0.05:
                clips.append(
                    {
                        "source": str(getattr(clip, "m_Name", "")),
                        "owner": owner_tid,
                        "duration": clip_end,
                        "tracks": tracks,
                    }
                )
        return clips

    def load_room(
        self, fname: str, root_go_name: str, *, include_inactive_root: bool = False
    ) -> list[dict[str, Any]]:
        """Load all mesh renderables under a room root game object."""
        return self.load_room_scene(
            fname, root_go_name, include_inactive_root=include_inactive_root
        ).renderables_at(None)

    def find_texture(self, name: str) -> Image.Image:
        """Find and decode a named Texture2D in the bundle."""
        for sf in self.files.values():
            if not hasattr(sf, "objects"):
                continue
            for obj in sf.objects.values():
                if obj.type.name != "Texture2D":
                    continue
                try:
                    data = obj.read()
                    if data.m_Name == name:
                        return data.image.convert("RGBA")
                except Exception:
                    continue
        raise RuntimeError(f"texture {name!r} not found in bundle")


def apply_lightmap_shading(renderables: list[dict[str, Any]]) -> None:
    """Replace raw RGB lightmaps with neutral luminance shading."""
    for renderable in renderables:
        lightmap = renderable.get("lm")
        if lightmap is None:
            continue
        rgb = lightmap[..., :3]
        luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
        shaded = np.ones_like(lightmap)
        shaded[..., :3] = np.clip(
            LIGHTMAP_GAIN * luma[..., None] + LIGHTMAP_OFFSET, 0, 1.5
        )
        renderable["lm"] = shaded


def _interp(
    arr: np.ndarray, tri: np.ndarray, p0: np.ndarray, p1: np.ndarray, p2: np.ndarray
) -> np.ndarray:
    a0, a1, a2 = arr[tri[0]], arr[tri[1]], arr[tri[2]]
    return (p0[..., None] * a0) + (p1[..., None] * a1) + (p2[..., None] * a2)


def render_scene(
    renderables: list[dict[str, Any]],
    width: int,
    height: int,
    camera_position: tuple[float, float, float],
    pitch_deg: float,
    vertical_fov_deg: float,
    gain_scale: float = 1.0,
) -> Image.Image:
    """Rasterize renderables through the fixed cutaway camera."""
    cam_pos = np.array(camera_position, dtype=np.float64)
    fwd = np.array(
        [0.0, math.sin(math.radians(pitch_deg)), -math.cos(math.radians(pitch_deg))],
        dtype=np.float64,
    )
    up = np.array([0.0, 1.0, 0.0])
    right = np.cross(up, fwd)
    right /= np.linalg.norm(right)
    up2 = np.cross(fwd, right)
    up2 /= np.linalg.norm(up2)
    rotation = np.stack([right, up2, fwd], axis=0)
    focal = 0.5 * height / math.tan(math.radians(vertical_fov_deg) / 2)
    cx, cy = width / 2, height / 2
    color = np.zeros((height, width, 4), dtype=np.float32)
    depth = np.full((height, width), np.inf, dtype=np.float64)

    def draw_triangle(
        sx: np.ndarray,
        sy: np.ndarray,
        z: np.ndarray,
        uv0: np.ndarray,
        uv1: np.ndarray | None,
        cols: np.ndarray,
        tex: np.ndarray,
        mat_color: np.ndarray,
        mat_tint: np.ndarray,
        shader: dict[str, Any],
        lightmap: np.ndarray | None,
        tri: np.ndarray,
        write_depth: bool,
    ) -> None:
        if np.any(z[tri] <= 0.1):
            return
        x0, y0, z0 = sx[tri[0]], sy[tri[0]], z[tri[0]]
        x1, y1, z1 = sx[tri[1]], sy[tri[1]], z[tri[1]]
        x2, y2, z2 = sx[tri[2]], sy[tri[2]], z[tri[2]]
        minx = int(max(0, math.floor(min(x0, x1, x2))))
        maxx = int(min(width - 1, math.ceil(max(x0, x1, x2))))
        miny = int(max(0, math.floor(min(y0, y1, y2))))
        maxy = int(min(height - 1, math.ceil(max(y0, y1, y2))))
        if minx > maxx or miny > maxy:
            return
        denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(denom) < 1e-9:
            return
        cull = int(shader.get("cull", 0))
        if cull == 2 and denom <= 0.0:
            return
        if cull == 1 and denom >= 0.0:
            return
        xs = np.arange(minx, maxx + 1) + 0.5
        ys = np.arange(miny, maxy + 1) + 0.5
        gx, gy = np.meshgrid(xs, ys)
        w0 = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / denom
        w1 = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / denom
        w2 = 1 - w0 - w1
        mask = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
        if not mask.any():
            return
        subdepth = depth[miny : maxy + 1, minx : maxx + 1]
        invz = w0 / z0 + w1 / z1 + w2 / z2
        zz = 1.0 / invz
        mask &= zz < subdepth
        if not mask.any():
            return
        subcolor = color[miny : maxy + 1, minx : maxx + 1]
        p0 = w0 / z0 * zz
        p1 = w1 / z1 * zz
        p2 = w2 / z2 * zz
        uv = _interp(uv0, tri, p0, p1, p2)
        col = _interp(cols, tri, p0, p1, p2)
        shader_name = str(shader.get("name", ""))
        is_lights = shader_name.endswith("/Lights")
        is_entrance_light = shader_name.endswith("/Entrance_light")
        is_transparent_colored = shader_name.endswith(
            "/Unlit_Transparent_Colored_Modulated"
        )
        tex_color = sample_bilinear(tex, uv)
        alpha_shape = w0.shape
        if is_lights:
            rgb = col[..., :3] * mat_color[:3]
            alpha = np.clip(col[..., 3] * mat_color[3], 0.0, 1.0)
        elif is_entrance_light:
            rgb = col[..., :3] * mat_tint[:3] * mat_color[:3] * ENTRANCE_LIGHT_GAIN
            alpha = np.clip(col[..., 3] * mat_tint[3] * mat_color[3], 0.0, 1.0)
        elif is_transparent_colored:
            rgb = srgb_to_linear(tex_color[..., :3]) * mat_color[:3]
            alpha = np.clip(tex_color[..., 3] * mat_color[3], 0.0, 1.0)
        else:
            rgb = srgb_to_linear(tex_color[..., :3])
            if shader.get("uses_color", True):
                rgb = rgb * mat_color[:3]
            if shader.get("uses_vertex_color", True):
                rgb = rgb * col[..., :3]
            if not shader.get("transparent", False):
                alpha = np.ones(alpha_shape, dtype=np.float32)
            else:
                alpha = np.clip(tex_color[..., 3] * mat_color[3], 0.0, 1.0)
            if lightmap is not None and uv1 is not None:
                lmc = sample_bilinear(lightmap, _interp(uv1, tri, p0, p1, p2))
                rgb = rgb * lmc[..., :3]
        if shader.get("transparent", False):
            if shader.get("additive", False):
                out_rgb = rgb * alpha[..., None] + subcolor[..., :3]
            else:
                out_rgb = rgb * alpha[..., None] + subcolor[..., :3] * (
                    1.0 - alpha[..., None]
                )
            if shader.get("write_alpha", True):
                out_a = alpha + subcolor[..., 3] * (1.0 - alpha)
            else:
                out_a = subcolor[..., 3]
        else:
            out_rgb = rgb
            out_a = np.ones_like(out_rgb[..., 0])
        if write_depth:
            subdepth[mask] = zz[mask]
        subcolor[..., :3][mask] = out_rgb[mask]
        subcolor[..., 3][mask] = out_a[mask]

    deferred: list[tuple[float, Any]] = []
    for renderable in renderables:
        verts = renderable["verts"]
        view = (verts - cam_pos) @ rotation.T
        z = view[:, 2]
        sx = cx + focal * view[:, 0] / np.maximum(z, 1e-6)
        sy = cy - focal * view[:, 1] / np.maximum(z, 1e-6)
        uv0 = renderable["uv0"]
        uv1 = renderable["uv1"]
        cols = renderable["cols"]
        lightmap = renderable["lm"]
        for submesh_index, tris in renderable["tris"]:
            material_index = (
                submesh_index if submesh_index < len(renderable["mats"]) else 0
            )
            tex = renderable["mats"][material_index]
            mat_color = renderable["mat_colors"][material_index]
            mat_tint = renderable["mat_tints"][material_index]
            shader = renderable["mat_shaders"][material_index]
            for tri in tris:
                if shader.get("transparent", False):
                    if np.any(z[tri] <= 0.1):
                        continue
                    deferred.append(
                        (
                            float(z[tri].mean()),
                            (
                                sx,
                                sy,
                                z,
                                uv0,
                                uv1,
                                cols,
                                tex,
                                mat_color,
                                mat_tint,
                                shader,
                                lightmap,
                                tri,
                            ),
                        )
                    )
                else:
                    draw_triangle(
                        sx,
                        sy,
                        z,
                        uv0,
                        uv1,
                        cols,
                        tex,
                        mat_color,
                        mat_tint,
                        shader,
                        lightmap,
                        tri,
                        True,
                    )
    deferred.sort(key=lambda item: item[0], reverse=True)
    for _, job in deferred:
        (
            sx,
            sy,
            z,
            uv0,
            uv1,
            cols,
            tex,
            mat_color,
            mat_tint,
            shader,
            lightmap,
            tri,
        ) = job
        draw_triangle(
            sx,
            sy,
            z,
            uv0,
            uv1,
            cols,
            tex,
            mat_color,
            mat_tint,
            shader,
            lightmap,
            tri,
            shader["z_write"],
        )
    rgb = linear_to_srgb(np.clip(color[..., :3] * SCENE_GAIN * gain_scale, 0.0, 1.0))
    color[..., :3] = rgb
    arr = np.clip(color, 0, 1) * 255
    return Image.fromarray(np.rint(arr).astype(np.uint8), "RGBA")


def scan_inventory(bundle: ApkBundle) -> dict[str, list[str]]:
    """Collect optimized room root names grouped by sharedassets file."""
    inventory: dict[str, list[str]] = {}
    files = [
        (name, sf)
        for name, sf in bundle.files.items()
        if re.fullmatch(r"sharedassets\d+\.assets", name) and hasattr(sf, "objects")
    ]
    for name, sf in sorted(
        files, key=lambda item: int(re.search(r"\d+", item[0]).group())
    ):
        roots = []
        for obj in sf.objects.values():
            if obj.type.name != "GameObject":
                continue
            try:
                root_name = obj.read().m_Name
            except Exception:
                continue
            if ROOT_NAME_RE.match(root_name):
                roots.append(root_name)
        if roots:
            inventory[name] = roots
    return inventory


def build_scene_plan(bundle: ApkBundle) -> list[dict[str, Any]]:
    """Map every room family to its tier and bay-count prefab files."""
    inventory = scan_inventory(bundle)
    rooms: list[dict[str, Any]] = []
    for room, prefab_token, slug in ROOM_FAMILIES:
        entries: list[dict[str, Any]] = []
        for fname, roots in inventory.items():
            for root in roots:
                if prefab_token.lower() not in root.lower():
                    continue
                match = TIER_SIZE_RE.search(root)
                if match is None:
                    continue
                entries.append(
                    {
                        "file": fname,
                        "root": root,
                        "tier": int(match.group(1)),
                        "bays": int(match.group(2)),
                    }
                )
        best: dict[tuple[int, int], dict[str, Any]] = {}
        for entry in entries:
            key = (entry["tier"], entry["bays"])
            if key not in best or int(re.search(r"\d+", entry["file"]).group()) < int(
                re.search(r"\d+", best[key]["file"]).group()
            ):
                best[key] = entry
        rooms.append(
            {
                "room": room,
                "slug": slug,
                "entries": [best[key] for key in sorted(best)],
            }
        )

    entrance_entries: list[dict[str, Any]] = []
    for fname, roots in inventory.items():
        for root in roots:
            match = re.search(r"MSH_Entrance_L(\d+)_optimized$", root)
            if match:
                entrance_entries.append(
                    {
                        "file": fname,
                        "root": root,
                        "tier": int(match.group(1)),
                        "bays": 2,
                    }
                )
    rooms.append(
        {
            "room": "Vault Door",
            "slug": "vault-door",
            "entries": sorted(entrance_entries, key=operator.itemgetter("tier")),
        }
    )

    for room, (slug, entries) in SPECIAL_SCENES.items():
        room_entries = [
            {"file": fname, "root": root, "tier": tier, "bays": bays}
            for fname, root, tier, bays in entries
        ]
        if all(fname in bundle.files for fname, _, _, _ in entries):
            rooms.append({"room": room, "slug": slug, "entries": room_entries})
    return rooms


def _opaque_boxes(mask: np.ndarray) -> list[dict[str, int]]:
    """Find connected opaque rectangles by merging overlapping row runs."""
    active: list[dict[str, int]] = []
    boxes: list[dict[str, int]] = []
    for y in range(mask.shape[0]):
        columns = np.flatnonzero(mask[y])
        if not len(columns):
            boxes.extend(active)
            active = []
            continue
        cuts = np.where(np.diff(columns) > 1)[0] + 1
        runs = [
            (int(segment[0]), int(segment[-1]) + 1)
            for segment in np.split(columns, cuts)
        ]
        used: set[int] = set()
        next_active: list[dict[str, int]] = []
        for x0, x1 in runs:
            match = next(
                (
                    index
                    for index, box in enumerate(active)
                    if index not in used and not (x1 < box["x0"] or x0 > box["x1"])
                ),
                None,
            )
            if match is not None:
                used.add(match)
                box = active[match]
                box["x0"] = min(box["x0"], x0)
                box["x1"] = max(box["x1"], x1)
                box["y1"] = y + 1
                next_active.append(box)
            else:
                next_active.append({"x0": x0, "x1": x1, "y0": y, "y1": y + 1})
        boxes.extend(box for index, box in enumerate(active) if index not in used)
        active = next_active
    boxes.extend(active)
    return boxes


def extract_icons(bundle: ApkBundle, out_dir: Path) -> list[dict[str, Any]]:
    """Crop room icon cells from Rooms_HD and write canonical icon files."""
    atlas = bundle.find_texture("Rooms_HD")
    mask = np.asarray(atlas)[..., 3] > 250
    icons_dir = out_dir / "icons"
    cells_dir = icons_dir / "atlas-cells"
    cells_dir.mkdir(parents=True, exist_ok=True)
    boxes = [
        box
        for box in _opaque_boxes(mask)
        if 180 <= box["x1"] - box["x0"] <= 260 and 100 <= box["y1"] - box["y0"] <= 140
    ]
    boxes.sort(key=lambda box: (box["y0"], box["x0"]))
    rows: list[list[dict[str, int]]] = []
    row_y = None
    for box in boxes:
        if row_y is None or abs(box["y0"] - row_y) > 20:
            rows.append([])
            row_y = box["y0"]
        rows[-1].append(box)
    icon_entries: list[dict[str, Any]] = []
    for row_index, row in enumerate(rows, start=1):
        for col_index, box in enumerate(
            sorted(row, key=lambda item: item["x0"]), start=1
        ):
            cell = f"r{row_index}c{col_index}"
            metadata = ICON_METADATA[cell]
            x0, y0 = box["x0"], box["y0"]
            crop = atlas.crop((x0, y0, x0 + 200, y0 + 114))
            crop.save(cells_dir / f"{cell}.png")
            crop.save(icons_dir / f"{metadata['slug']}.png")
            icon_entries.append(
                {
                    "cell": cell,
                    "room": metadata["room"],
                    "slug": metadata["slug"],
                    "file": f"{ASSET_PREFIX}/icons/{metadata['slug']}.png",
                    "cell_file": f"{ASSET_PREFIX}/icons/atlas-cells/{cell}.png",
                    "matched_existing_icon": metadata["matched"],
                }
            )
    return icon_entries


SKIP_NODE_RE = re.compile(r"class_room.*(?:hamster|_wheel$)", re.IGNORECASE)


def clean_renderables(
    slug: str,
    renderables: list[dict[str, Any]],
    *,
    keep_animated_origin: bool = False,
) -> list[dict[str, Any]]:
    """Remove known non-scene artifacts baked into room prefabs."""
    cleaned = []
    for renderable in renderables:
        if SKIP_NODE_RE.search(str(renderable.get("gname", ""))):
            continue
        verts = renderable["verts"]
        # Animated props that wait at the prefab origin until the game moves them.
        if (
            not keep_animated_origin
            and "_ani_" in renderable["gname"]
            and verts[:, 1].min() < -0.1
        ):
            continue
        filtered: list[tuple[int, np.ndarray]] = []
        for submesh_index, tris in renderable["tris"]:
            if len(tris) == 0:
                filtered.append((submesh_index, tris))
                continue
            keep = renderable["cols"][tris, :3].max(axis=(1, 2)) >= 0.02
            if slug == "vault-door":
                v = verts[tris]
                centroid = v.mean(axis=1)
                dark = renderable["cols"][tris, :3].max(axis=(1, 2)) < 0.3
                front_low = (centroid[:, 1] < 1.6) & (centroid[:, 2] > -2.6)
                keep &= ~(dark & front_low)
            filtered.append((submesh_index, tris[keep]))
        renderable["tris"] = filtered
        cleaned.append(renderable)
    return cleaned


def save_scene(image: Image.Image, path: Path, fmt: str) -> None:
    """Write a rendered room scene in the requested image format."""
    if fmt == "webp":
        image.save(path, "WEBP", quality=90, method=6)
    else:
        image.save(path)


def main() -> None:
    """Parse arguments and render the room art pack."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--format", choices=("webp", "png"), default="webp")
    parser.add_argument(
        "--room",
        action="append",
        default=None,
        help="Render only these room slugs (repeatable); useful for a quick smoke run.",
    )
    args = parser.parse_args()

    bundle = ApkBundle(args.bundle)
    rooms = build_scene_plan(bundle)
    unknown = set(args.room or ()) - {room["slug"] for room in rooms if room["entries"]}
    if unknown:
        parser.error(f"unknown room slugs: {', '.join(sorted(unknown))}")
    scenes_dir = args.out / "scenes"
    scenes_dir.mkdir(parents=True, exist_ok=True)
    icon_entries = extract_icons(bundle, args.out)
    manifest_rooms = []
    rendered = 0
    for room in rooms:
        manifest_assets = []
        camera_x = ROOM_CAMERA_OFFSET_X.get(room["slug"], CAMERA_POSITION[0])
        camera_position = (camera_x, CAMERA_POSITION[1], CAMERA_POSITION[2])
        exposure_scale = ROOM_EXPOSURE.get(room["slug"], 1.0)
        for entry in room["entries"]:
            width = SCENE_WIDTH_PER_BAY * entry["bays"]
            size = entry["bays"] * 3
            filename = f"{room['slug']}-t{entry['tier']}-s{size}.{args.format}"
            manifest_assets.append(
                {
                    "tier": entry["tier"],
                    "size": size,
                    "width": width,
                    "height": SCENE_HEIGHT,
                    "file": f"{ASSET_PREFIX}/scenes/{filename}",
                    "source_prefab": entry["file"],
                    "source_root": entry["root"],
                }
            )
            if args.room is not None and room["slug"] not in args.room:
                continue
            renderables = clean_renderables(
                room["slug"], bundle.load_room(entry["file"], entry["root"])
            )
            apply_lightmap_shading(renderables)
            image = render_scene(
                renderables,
                width,
                SCENE_HEIGHT,
                camera_position,
                CAMERA_PITCH_DEG,
                CAMERA_VFOV_DEG,
                exposure_scale,
            )
            save_scene(image, scenes_dir / filename, args.format)
            rendered += 1
        manifest_rooms.append(
            {
                "room": room["room"],
                "slug": room["slug"],
                "camera_x": camera_x,
                "assets": manifest_assets,
            }
        )

    if args.room is not None:
        # A partial run must not replace the manifest of the full pack.
        print(f"{rendered} scenes of {', '.join(args.room)} -> {scenes_dir}")
        return

    manifest = {
        "version": 2,
        "source": "Fallout Shelter 2.8.0 Android APK room prefabs and Rooms_HD atlas",
        "generated_by": "scripts/extract_room_art.py",
        "scene_camera": {
            "position": list(CAMERA_POSITION),
            "pitch_deg": CAMERA_PITCH_DEG,
            "vertical_fov_deg": CAMERA_VFOV_DEG,
            "bay_width_px": SCENE_WIDTH_PER_BAY,
            "height_px": SCENE_HEIGHT,
            "gain": SCENE_GAIN,
            "floor_baseline_px": 371,
            "room_exposure": ROOM_EXPOSURE,
            "camera_offset_x": ROOM_CAMERA_OFFSET_X,
        },
        "scene_color": (
            "linear-light composition; sRGB texture decode; exposure 0.5; "
            "room_exposure multiplies output for dark room families"
        ),
        "scene_lighting": (
            "neutral luminance from original baked lightmap: "
            "clip(1.5*luma + 0.4, 0, 1.5); Entrance_light gain 0.15"
        ),
        "scene_output": (
            "PNG/WebP RGBA transparent background; width = 612 * bays, height = 400; "
            "front floor baseline at row 371/400 (77/83 app frame); linear-light sRGB"
        ),
        "rooms": manifest_rooms,
        "icons": icon_entries,
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(
        f"{len(icon_entries)} icons and {rendered} scenes "
        f"({sum(len(room['assets']) for room in manifest_rooms)} planned) -> {args.out}"
    )


if __name__ == "__main__":
    main()
