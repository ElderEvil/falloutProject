#!/usr/bin/env python3
# ruff: noqa: BLE001, S112
r"""Assemble modular Fallout Shelter dweller pieces into Rigby2D-ready sprites.

Reads the local Android APK data bundle (``data.unity3d``), resolves the
texture pieces and character presets, joins each configured outfit/body/head
recipe into one sprite sheet and writes:

- ``characters.webp`` (packed RGBA atlas, lossless)
- ``characters.json`` (per-character part rectangles + provenance)

Requires UnityPy, Pillow and NumPy. Example::

    uv run --with UnityPy --with pillow --with numpy python \\
        scripts/build_dweller_assets.py \\
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \\
        --out frontend/packages/rigby2d/assets/rigby

Add a character by editing ``scripts/dweller_characters.json``. A recipe can
reference an existing ``UniqueDwellerData`` preset (``preset``) or list an
outfit and optional pieces explicitly.
"""

from __future__ import annotations

import argparse
import json
import struct
from collections import deque
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import UnityPy
from PIL import Image
from UnityPy.files import BundleFile
from UnityPy.helpers.MeshHelper import MeshHandler

PIECES_PREFIX = "Assets/01_Characters/Dwellers/Textures/Pieces/"
PIECE_CLASSES = {
    "DwellerOutfit",
    "DwellerBody",
    "DwellerHair",
    "DwellerFace",
    "DwellerFaceMask",
    "DwellerHelmet",
    "DwellerHelmetMask",
    "DwellerGlovePose",
    "DwellerHandPose",
    "DwellerLargeHeadgear",
    "DwellerTool",
    "DwellerOutfitColoringMask",
}
UNIQUE_CLASS = "UniqueDwellerData"

HEAD_BOX = {
    "female": (0, 138, 116, 256),
    "male": (0, 138, 112, 256),
}
HEAD_PASTE = {
    "female": (27, 29),
    "male": (18, 12),
}
HEAD_CANVAS = {
    "female": (140, 132),
    "male": (119, 115),
}
FACES_DIR = {"female": "Female/faces", "male": "Male/faces"}
HANDS_FILES = {
    "female": ("Female/hands/open.png", "Female/hands/fists.png"),
    "male": ("Male/hands/normal.png", "Male/hands/fists.png"),
}
DEFAULT_FACE = "smile"
MAX_TEXTURE = 8192
# Moods the original game never drew as one sheet, joined from the eyes of one face and the mouth of another.
FACE_MIXES = {
    "fear": ("normal", "child_fear"),
    "laugh": ("child_fear", "smile"),
    "smirk": ("normal", "angry"),
    "skeptical": ("angry", "normal"),
}
# The row between nose and mouth, and the column between the eyes.
FACE_SPLIT = {"female": (89, 44), "male": (72, 37)}


@dataclass
class Piece:
    pid: int
    cls: str
    name: str
    path: str
    atlas_id: int
    rect: list[int]
    uv: list[float]
    refs: list[int]
    colors: tuple[tuple[float, float, float, float], ...] = ()


@dataclass
class UniqueDweller:
    pid: int
    name: str
    hair_id: int
    outfit_id: int
    outfit_name: str
    gender: int
    skin: list[float]
    hair_color: list[float]
    face_mask_id: int
    body_id: int
    weapon: str
    first_name: str
    last_name: str


def read_string(raw: bytes, off: int) -> tuple[str, int]:
    size = struct.unpack_from("<I", raw, off)[0]
    text = raw[off + 4 : off + 4 + size].decode("utf-8", "replace")
    off += 4 + size
    off = (off + 3) & ~3
    return text, off


def read_pptr(raw: bytes, off: int) -> int:
    return struct.unpack_from("<q", raw, off + 4)[0]


def load_bundle(path: Path) -> BundleFile:
    env = UnityPy.load(str(path))
    outer = next(iter(env.files.values()))
    if not isinstance(outer, BundleFile):
        raise TypeError(f"Expected a Unity asset bundle at {path}")
    return outer


def script_classes(data_dir: Path) -> dict[int, str]:
    outer = load_bundle(data_dir / "base.unity3d")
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


def load_assets(bundle: Path) -> tuple[dict[int, Piece], dict[int, UniqueDweller], Any]:
    outer = load_bundle(bundle)
    piece_file = outer.files["sharedassets261.assets"]
    scripts = script_classes(bundle.parent)

    classes: dict[int, str] = {}
    raw_by_id: dict[int, bytes] = {}
    for oid, obj in piece_file.objects.items():
        if obj.type.name != "MonoBehaviour":
            continue
        try:
            script_id = obj.read(check_read=False).m_Script.m_PathID
        except Exception:
            continue
        cls = scripts.get(script_id)
        if cls in PIECE_CLASSES or cls == UNIQUE_CLASS:
            classes[oid] = cls
            raw_by_id[oid] = obj.get_raw_data()

    pieces: dict[int, Piece] = {}
    for oid, cls in classes.items():
        if cls == UNIQUE_CLASS:
            continue
        raw = raw_by_id[oid]
        name, off = read_string(raw, 28)
        path, off = read_string(raw, off)
        if not path.startswith(PIECES_PREFIX):
            continue
        _, off = read_string(raw, off)  # asset hash
        if len(raw) < off + 56:
            continue
        atlas_id = struct.unpack_from("<q", raw, off + 8)[0]
        x, y, w, h = (round(v) for v in struct.unpack_from("<4f", raw, off + 16))
        uv = [round(float(v), 6) for v in struct.unpack_from("<6f", raw, off + 32)]
        rest = raw[off + 56 :]
        refs: list[int] = []
        for pos in range(0, len(rest) - 3, 4):
            candidate = struct.unpack_from("<i", rest, pos)[0]
            if candidate in classes and candidate != oid and candidate not in refs:
                refs.append(candidate)
        colors: tuple[tuple[float, float, float, float], ...] = ()
        if cls == "DwellerOutfit" and len(raw) >= off + 96:
            count = struct.unpack_from("<i", raw, off + 92)[0]
            if 0 <= count <= 32 and off + 96 + count * 16 <= len(raw):
                colors = tuple(
                    (round(r, 5), round(g, 5), round(b, 5), round(a, 5))
                    for r, g, b, a in struct.iter_unpack(
                        "<4f", raw[off + 96 : off + 96 + count * 16]
                    )
                )
        pieces[oid] = Piece(
            pid=oid,
            cls=cls,
            name=name,
            path=path.removeprefix(PIECES_PREFIX),
            atlas_id=atlas_id,
            rect=[x, y, w, h],
            uv=uv,
            refs=refs,
            colors=colors,
        )

    uniques: dict[int, UniqueDweller] = {}
    for oid, cls in classes.items():
        if cls != UNIQUE_CLASS:
            continue
        raw = raw_by_id[oid]
        name, off = read_string(raw, 28)
        hair_id = read_pptr(raw, off)
        off += 12
        outfit_id = read_pptr(raw, off)
        off += 12
        outfit_name, off = read_string(raw, off)
        off += 4  # flag
        skin = [round(float(v), 5) for v in struct.unpack_from("<4f", raw, off)]
        off += 16
        hair_color = [round(float(v), 5) for v in struct.unpack_from("<4f", raw, off)]
        off += 16
        gender = struct.unpack_from("<i", raw, off)[0]
        off += 4
        face_mask_id = read_pptr(raw, off)
        off += 12
        body_id = read_pptr(raw, off)
        off += 12
        off += 4  # flag
        weapon, off = read_string(raw, off)
        off += 4  # flag
        first_name, off = read_string(raw, off)
        last_name, off = read_string(raw, off)
        uniques[oid] = UniqueDweller(
            pid=oid,
            name=name,
            hair_id=hair_id,
            outfit_id=outfit_id,
            outfit_name=outfit_name,
            gender=gender,
            skin=skin,
            hair_color=hair_color,
            face_mask_id=face_mask_id,
            body_id=body_id,
            weapon=weapon,
            first_name=first_name,
            last_name=last_name,
        )
    return pieces, uniques, outer


class TextureStore:
    def __init__(self, outer: Any) -> None:
        self.outer = outer
        self.outfit_components = {}
        self.panels = {}
        self.profiles = {sex: avatar_patches(outer, sex) for sex in HANDS_FILES}
        self.cache: dict[int, Image.Image] = {}

    def atlas(self, atlas_id: int) -> Image.Image:
        if atlas_id not in self.cache:
            res = self.outer.files["resources.assets"]
            image = res.objects[atlas_id].read().image.convert("RGBA")
            self.cache[atlas_id] = image
        return self.cache[atlas_id]

    def crop(self, atlas_id: int, rect: list[int]) -> Image.Image:
        atlas = self.atlas(atlas_id)
        x, y, w, h = rect
        return atlas.crop((x, atlas.height - y - h, x + w, atlas.height - y))


def tint(image: Image.Image, color: list[float]) -> Image.Image:
    arr = np.array(image.convert("RGBA")).astype(np.float32)
    for channel in range(3):
        arr[:, :, channel] *= color[channel]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def tint_masked(
    image: Image.Image, mask: Image.Image, color: list[float]
) -> Image.Image:
    """Tint the alpha-masked outfit region while preserving its painted shading."""
    if mask.size != image.size:
        raise ValueError(f"Color mask {mask.size} does not match outfit {image.size}")
    arr = np.array(image.convert("RGBA")).astype(np.float32) / 255
    coverage = np.array(mask.convert("RGBA"))[:, :, 3].astype(np.float32) / 255
    coverage = coverage[:, :, None]
    target = np.array(color[:3], dtype=np.float32)
    arr[:, :, :3] *= 1 - coverage + coverage * target
    return Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8), "RGBA")


def face_detail_images(
    config: dict[str, Any],
    pieces: dict[int, Piece],
    store: TextureStore,
) -> dict[str, dict[str, Image.Image]]:
    """Pack transparent face-mask overlays aligned to each sex's head crop."""
    native_sizes = {
        sex: piece_image(
            resolve_piece(pieces, f"{sex.title()}/faceMasks/face_paint.png"), store
        ).size
        for sex in ("male", "female")
    }
    groups: dict[str, dict[str, Image.Image]] = {}
    for sex in ("male", "female"):
        group: dict[str, Image.Image] = {}
        for key, sources in config.get("faceDetailPieces", {}).items():
            image = piece_image(resolve_piece(pieces, sources[sex]), store)
            if image.size != native_sizes[sex]:
                image = image.resize(native_sizes[sex], Image.Resampling.LANCZOS)
            group[key] = image
        groups[f"face-detail-{sex}"] = group
    return groups


def head_crop_box(
    sex: str, pieces: dict[int, Piece], store: TextureStore
) -> tuple[int, int, int, int]:
    """Head crop used by every expression/headwear region for one sex."""
    face = resolve_piece(pieces, f"{FACES_DIR[sex]}/{DEFAULT_FACE}.png")
    width, height = HEAD_CANVAS[sex]
    pad = (width - face.rect[2]) // 2
    uv = store.profiles[sex]["head"].uv - (-pad, 256 - height + pad)
    return (
        int(np.floor(uv[:, 0].min())),
        int(np.floor(uv[:, 1].min())),
        int(np.ceil(uv[:, 0].max())),
        int(np.ceil(uv[:, 1].max())),
    )


def hair_style_images(
    config: dict[str, Any], pieces: dict[int, Piece], store: TextureStore
) -> dict[str, dict[str, Image.Image]]:
    """Pack cropped grayscale hair layers for the styles missing from named sources."""
    groups: dict[str, dict[str, Image.Image]] = {}
    for sex in ("male", "female"):
        box = head_crop_box(sex, pieces, store)
        group: dict[str, Image.Image] = {}
        for style, path in config.get("hairStylePieces", {}).get(sex, {}).items():
            image = piece_image(resolve_piece(pieces, path), store)
            group[style] = image.crop(box)
        groups[f"hair-style-{sex}"] = group
    return groups


def crop_alpha(image: Image.Image, threshold: int = 0) -> Image.Image:
    alpha = np.array(image.convert("RGBA"))[:, :, 3]
    ys, xs = np.where(alpha > threshold)
    if len(xs) == 0:
        return Image.new("RGBA", (1, 1), (0, 0, 0, 0))
    return image.crop(
        (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    )


Component = tuple[int, int, int, int, int, int]


def connected_components(
    image: Image.Image,
) -> tuple[np.ndarray, list[Component]]:
    alpha = np.array(image.convert("RGBA"))[:, :, 3] > 10
    height, width = alpha.shape
    labels = np.zeros((height, width), dtype=np.int32)
    comps: list[Component] = []
    next_label = 1
    for y in range(height):
        for x in range(width):
            if not alpha[y, x] or labels[y, x]:
                continue
            queue = deque([(x, y)])
            labels[y, x] = next_label
            x0 = x1 = x
            y0 = y1 = y
            count = 0
            while queue:
                cx, cy = queue.popleft()
                count += 1
                x0 = min(x0, cx)
                x1 = max(x1, cx + 1)
                y0 = min(y0, cy)
                y1 = max(y1, cy + 1)
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if (
                        0 <= nx < width
                        and 0 <= ny < height
                        and alpha[ny, nx]
                        and not labels[ny, nx]
                    ):
                        labels[ny, nx] = next_label
                        queue.append((nx, ny))
            comps.append((next_label, x0, y0, x1, y1, count))
            next_label += 1
    return labels, comps


def in_box(comp: Component, box: tuple[int, int, int, int]) -> bool:
    _, x0, y0, x1, y1, _ = comp
    bx0, by0, bx1, by1 = box
    cx = (x0 + x1) / 2
    cy = (y0 + y1) / 2
    if not (bx0 <= cx <= bx1 and by0 <= cy <= by1):
        return False
    ix0, iy0 = max(x0, bx0), max(y0, by0)
    ix1, iy1 = min(x1, bx1), min(y1, by1)
    overlap = max(0, ix1 - ix0) * max(0, iy1 - iy0)
    return overlap >= 0.6 * max(1, (x1 - x0) * (y1 - y0))


def slot_canvas(
    image: Image.Image,
    labels: np.ndarray,
    comps: list[Component],
    box: tuple[int, int, int, int],
) -> Image.Image | None:
    picked = [comp[0] for comp in comps if in_box(comp, box)]
    if not picked:
        return None
    mask = np.isin(labels, picked)
    arr = np.array(image.convert("RGBA"))
    out = np.zeros_like(arr)
    out[mask] = arr[mask]
    return Image.fromarray(out, "RGBA")


# Each avatar mesh uses sheet UVs, even for textures supplied as sub-sheets.
# The source L limb is on the viewer's left (the equipment rig's front).
LIMBS = {
    "Arm": "upperArm",
    "Elbow": "forearm",
    "Hand": "hand",
    "Leg": "thigh",
    "Knee": "shin",
    "Ankle": "foot",
    "Skirt": "extras",
}
CHILD = {"Arm": "Elbow", "Elbow": "Hand", "Leg": "Knee", "Knee": "Ankle"}


@dataclass
class Patch:
    bone: str
    uv: np.ndarray
    local: np.ndarray


def avatar_patches(outer: Any, sex: str) -> dict[str, Patch]:
    """Read the source rest pose and express quad corners in down-axis joint space."""
    objects = outer.files["sharedassets265.assets"].objects
    prefab = (
        "Prefab_Dweller_Woman_Avatar"
        if sex == "female"
        else "Prefab_Dweller_Man_Avatar"
    )
    for obj in objects.values():
        if obj.type.name != "SkinnedMeshRenderer":
            continue
        renderer = obj.read()
        go = renderer.m_GameObject.read()
        if go.m_Name != "MSH_Dweller":
            continue
        root = go.m_Component[0].component.read()
        while root.m_Father.m_PathID:
            root = root.m_Father.read()
        if root.m_GameObject.read().m_Name == prefab:
            break
    else:
        raise ValueError(f"No avatar mesh for {prefab}")
    mesh = renderer.m_Mesh.read()
    data = MeshHandler(mesh)
    data.process()
    if data.m_BoneIndices is None or data.m_UV0 is None or data.m_Vertices is None:
        raise ValueError(f"{prefab} is missing skinning or UV data")
    names = [b.read().m_GameObject.read().m_Name for b in renderer.m_Bones]
    origins = {}
    for name, pose in zip(names, mesh.m_BindPose, strict=True):
        matrix = np.array(
            [[getattr(pose, f"e{i}{j}") for j in range(4)] for i in range(4)]
        )
        origins[name] = np.linalg.inv(matrix)[:2, 3]
    vertices = np.array(data.m_Vertices)[:, :2]
    uv = np.array(data.m_UV0) * [512, -256] + [0, 256]
    patches = {}
    for start in range(0, len(vertices), 4):
        indices = slice(start, start + 4)
        joints = {names[b[0]] for b in data.m_BoneIndices[indices]}
        bone = "Chest" if joints == {"Root", "Chest"} else next(iter(joints))
        if bone == "Chest" and vertices[indices, 1].max() < origins["Head"][1]:
            bone = "Root"
        if len(joints) > 1 and joints != {"Root", "Chest"}:
            raise ValueError(f"Unexpected avatar topology: {joints}")
        side, _, joint = bone.partition("_")
        anchor = origins[bone]
        axis = np.array([0.0, -1.0])
        if joint:
            part = LIMBS[joint]
            if side == "R":
                part = "back" + part[0].upper() + part[1:]
            if joint in CHILD:
                axis = origins[f"{side}_{CHILD[joint]}"] - anchor
            elif joint == "Hand":
                axis = anchor - origins[f"{side}_Elbow"]
            elif joint == "Skirt":
                anchor = origins["Root"]
        else:
            part = {"Chest": "torso", "Root": "pelvis", "Head": "head"}[bone]
            if bone == "Chest":
                anchor = origins["Root"]
        down = axis / np.linalg.norm(axis)
        basis = np.array([[-down[1], down[0]], -down])
        local = (vertices[indices] - anchor) @ basis.T / origins["Root"][1]
        if joint in CHILD:
            # Store the long axis as a fraction of the joint-to-child distance.
            local[:, 1] *= origins["Root"][1] / np.linalg.norm(axis)
        if part in patches or len(local) != 4 or not np.isfinite(local).all():
            raise ValueError(f"Invalid mesh patch for {bone}")
        patches[part] = Patch(bone, uv[indices], local)
    return patches


def resolve_piece(pieces: dict[int, Piece], rel_path: str) -> Piece:
    for piece in pieces.values():
        if piece.path == rel_path:
            return piece
    raise KeyError(f"Missing APK piece: {rel_path}")


def piece_image(piece: Piece, store: TextureStore) -> Image.Image:
    return store.crop(piece.atlas_id, piece.rect)


def resolve_character(
    config: dict[str, Any],
    pieces: dict[int, Piece],
    uniques: dict[int, UniqueDweller],
) -> dict[str, Any]:
    preset = None
    if "preset" in config:
        preset = next((u for u in uniques.values() if u.name == config["preset"]), None)
        if preset is None:
            raise KeyError(f"Unknown UniqueDwellerData preset: {config['preset']}")

    sex = config.get("sex") or (
        "female" if preset and preset.gender == 2 else "male" if preset else "female"
    )
    folder = "Female" if sex == "female" else "Male"
    outfit_path = config.get("outfit") or (
        pieces[preset.outfit_id].path if preset else None
    )
    if not outfit_path:
        raise KeyError(f"Character {config['id']} needs an outfit or preset")
    outfit_piece = (
        pieces[preset.outfit_id]
        if preset and not config.get("outfit")
        else resolve_piece(pieces, outfit_path)
    )
    hair_path = config.get("hair") or (
        pieces[preset.hair_id].path if preset and preset.hair_id else None
    )
    skin_path = config.get("body") or (
        pieces[preset.body_id].path
        if preset and preset.body_id
        else f"{folder}/base_body.png"
    )
    facemask_path = config.get("faceMask")
    if facemask_path is None and preset and preset.face_mask_id:
        facemask_path = pieces[preset.face_mask_id].path

    skin_color = config.get("skin") or (preset.skin if preset else [1, 1, 1, 1])
    hair_color = config.get("hairColor") or (
        preset.hair_color if preset else [1, 1, 1, 1]
    )

    refs = [pieces[rid] for rid in outfit_piece.refs if rid in pieces]
    helmet_piece = next((p for p in refs if p.cls == "DwellerHelmet"), None)
    large_headgear_piece = next(
        (p for p in refs if p.cls == "DwellerLargeHeadgear"), None
    )
    if large_headgear_piece and helmet_piece is None:
        helmet_piece = large_headgear_piece
        large_headgear_piece = None
    glove_open = next(
        (
            p
            for p in refs
            if p.cls == "DwellerGlovePose" and "fist" not in p.name.lower()
        ),
        None,
    )
    glove_fist = next(
        (p for p in refs if p.cls == "DwellerGlovePose" and "fist" in p.name.lower()),
        None,
    )
    explicit_helmet = config.get("helmet")
    if explicit_helmet:
        helmet_piece = resolve_piece(pieces, explicit_helmet)
        large_headgear_piece = None
    explicit_large_headgear = config.get("largeHeadgear")
    if explicit_large_headgear:
        large_headgear_piece = resolve_piece(pieces, explicit_large_headgear)
    explicit_mask = config.get("helmetMask")
    helmet_mask_piece = None
    if explicit_mask:
        helmet_mask_piece = resolve_piece(pieces, explicit_mask)
    elif helmet_piece:
        helmet_mask_piece = next(
            (
                pieces[rid]
                for rid in helmet_piece.refs
                if rid in pieces and pieces[rid].cls == "DwellerHelmetMask"
            ),
            None,
        )
    explicit_glove_open = config.get("glovesOpen")
    explicit_glove_fist = config.get("glovesFist")
    if explicit_glove_open:
        glove_open = resolve_piece(pieces, explicit_glove_open)
    if explicit_glove_fist:
        glove_fist = resolve_piece(pieces, explicit_glove_fist)
    outfit_colors = config.get("outfitColors")
    if outfit_colors is None:
        preset_outfit = pieces.get(preset.outfit_id) if preset else None
        color_source = (
            preset_outfit
            if preset_outfit
            and preset_outfit.path == outfit_piece.path
            and preset_outfit.colors
            else outfit_piece
        )
        outfit_colors = color_source.colors
    outfit_mask_piece = next(
        (
            pieces[rid]
            for rid in outfit_piece.refs
            if rid in pieces and pieces[rid].cls == "DwellerOutfitColoringMask"
        ),
        None,
    )

    return {
        "id": config["id"],
        "name": config.get("name", config["id"].title()),
        "sex": sex,
        "preset": config.get("preset"),
        "expression": config.get("expression", DEFAULT_FACE),
        "faces": config.get("faces"),
        "outfit": outfit_piece,
        "hair": resolve_piece(pieces, hair_path) if hair_path else None,
        "body": resolve_piece(pieces, skin_path),
        "facemask": resolve_piece(pieces, facemask_path) if facemask_path else None,
        "helmet": helmet_piece,
        "helmet_mask": helmet_mask_piece,
        "large_headgear": large_headgear_piece,
        "outfit_mask": outfit_mask_piece,
        "outfit_colors": outfit_colors,
        "glove_open": glove_open,
        "glove_fist": glove_fist,
        "skin_color": skin_color,
        "hair_color": hair_color,
        "source": dict(config),
    }


# The source groups hats, helmets and even Ma June's hair under DwellerHelmet.
# Resolve by sprite so both built-in and selectable helmets use the same rule.
SEALED_HELMETS = {
    "Pa_51_helmet",
    "power_armor_helmet",
    "Legate Helmet",
    "ncr_ranger_helmet",
    "hazmat_helmet",
    "hazmat",
    "environment",
}
OPEN_HELMETS = {
    "combat_hat",
    "military",
    "PaladinDanse_BOS_Hood",
    "robco_rd_suit_helmet",
    "VaultSecurityOutfit_Male_helmet",
    "VaultSecurityOutfit_Female_helmet",
}


def face_name(recipe: dict[str, Any], expression: str) -> str:
    faces = recipe.get("faces") or {}
    return Path(faces.get(expression, expression)).stem


def face_art(
    pieces: dict[int, Piece], store: TextureStore, sex: str, name: str
) -> Image.Image:
    """An original face, or a mood joined from two of them."""

    def sheet(face: str) -> np.ndarray:
        art = np.array(
            piece_image(resolve_piece(pieces, f"{FACES_DIR[sex]}/{face}.png"), store)
        )
        if face == "child_fear":
            # Its sweat drops hang beside the cheeks, where only a crying child wants them.
            colour = art[..., :3].astype(int)
            pale = (colour.min(axis=2) > 90) & (np.ptp(colour, axis=2) < 60)
            art[pale] = 0
        return art

    if name not in FACE_MIXES:
        return piece_image(resolve_piece(pieces, f"{FACES_DIR[sex]}/{name}.png"), store)
    eyes, mouth = FACE_MIXES[name]
    row, column = FACE_SPLIT[sex]
    mixed = sheet(eyes)
    if name == "skeptical":
        # One brow stays down.
        mixed[:row, :column] = sheet(mouth)[:row, :column]
    mixed[row:] = sheet(mouth)[row:]
    return Image.fromarray(mixed)


def build_head(
    recipe: dict[str, Any],
    pieces: dict[int, Piece],
    store: TextureStore,
    cache: dict[int, Image.Image],
    layer: str = "full",
) -> tuple[Image.Image, tuple[int, int]]:
    sex = recipe["sex"]
    canvas_size = HEAD_CANVAS[sex]
    hair_piece = recipe["hair"]
    if hair_piece:
        hair_sheet = cache.setdefault(hair_piece.pid, piece_image(hair_piece, store))
        canvas_size = hair_sheet.size
    canvas = Image.new("RGBA", canvas_size, (0, 0, 0, 0))

    body_piece = recipe["body"]
    if body_piece.pid not in cache:
        body_sheet = piece_image(body_piece, store)
        labels, comps = connected_components(body_sheet)
        head_canvas = slot_canvas(body_sheet, labels, comps, HEAD_BOX[sex])
        if head_canvas is None:
            raise ValueError(f"Missing head in {body_piece.path}")
        cache[body_piece.pid] = crop_alpha(head_canvas)
    canvas.alpha_composite(
        tint(cache[body_piece.pid], recipe["skin_color"]), HEAD_PASTE[sex]
    )

    face_sheet = face_art(pieces, store, sex, face_name(recipe, recipe["expression"]))
    # The expression sheet is already aligned vertically with the hairline.
    # Keep the far eye inside the cheek on the female three-quarter head.
    face_origin = (1, 0) if sex == "female" else (0, 0)
    canvas.alpha_composite(face_sheet, face_origin)
    if layer == "expression":
        return canvas, canvas_size
    if layer == "headwear":
        canvas = Image.new("RGBA", canvas_size)

    helmet = Path(recipe["helmet"].path).stem if recipe["helmet"] else None
    sealed = helmet in SEALED_HELMETS
    if hair_piece and not sealed and helmet not in OPEN_HELMETS:
        hair = tint(hair_sheet, recipe["hair_color"])
        mask_piece = recipe.get("helmet_mask")
        if mask_piece:
            mask_sheet = cache.setdefault(
                mask_piece.pid, piece_image(mask_piece, store)
            )
            if mask_sheet.size == hair.size:
                hair_arr = np.array(hair).astype(np.float32)
                mask_alpha = np.array(mask_sheet)[:, :, 3].astype(np.float32) / 255.0
                hair_arr[:, :, 3] *= 1.0 - mask_alpha
                hair = Image.fromarray(
                    np.clip(hair_arr, 0, 255).astype(np.uint8), "RGBA"
                )
        canvas.alpha_composite(hair, (0, 0))

    if recipe["facemask"] and not sealed:
        fm_piece = recipe["facemask"]
        fm_sheet = cache.setdefault(fm_piece.pid, piece_image(fm_piece, store))
        canvas.alpha_composite(fm_sheet, (0, 0))

    if recipe["helmet"]:
        helmet_piece = recipe["helmet"]
        helmet_sheet = cache.setdefault(
            helmet_piece.pid, piece_image(helmet_piece, store)
        )
        canvas.alpha_composite(helmet_sheet, (0, 0))

    if recipe.get("large_headgear"):
        large_piece = recipe["large_headgear"]
        large_sheet = cache.setdefault(large_piece.pid, piece_image(large_piece, store))
        canvas.alpha_composite(large_sheet, (0, 0))

    return canvas, canvas_size


def painted_points(
    image: Image.Image, binding: dict[str, Any]
) -> tuple[np.ndarray, np.ndarray]:
    """Map the opaque texel centres into the same local coordinates as the quad."""
    uv = np.array(binding["uv"]).reshape(-1, 2)
    xy = np.array(binding["xy"]).reshape(-1, 2)
    to_local = np.linalg.lstsq(np.c_[uv, np.ones(4)], xy, rcond=None)[0]
    pixels = np.argwhere(np.array(image)[:, :, 3] > 127)[:, ::-1]
    if not len(pixels):
        raise ValueError(f"No opaque pixels on {binding['bone']}")
    local = np.c_[(pixels + 0.5) / image.size, np.ones(len(pixels))] @ to_local
    return local, np.linalg.inv(np.c_[to_local, [0, 0, 1]])


def assemble_character(
    recipe: dict[str, Any],
    pieces: dict[int, Piece],
    store: TextureStore,
    cache: dict[int, Image.Image],
) -> tuple[dict[str, Image.Image], dict[str, Any]]:
    sex = recipe["sex"]
    parts: dict[str, Image.Image] = {}
    skin_parts: list[str] = []
    patches = store.profiles[sex]
    bindings = {}
    outfit = piece_image(recipe["outfit"], store)
    if recipe["outfit_colors"] and recipe["outfit_mask"]:
        mask = piece_image(recipe["outfit_mask"], store)
        outfit = tint_masked(outfit, mask, recipe["outfit_colors"][0])
    body = tint(piece_image(recipe["body"], store), recipe["skin_color"])
    if outfit.size != (512, 256) or body.size != outfit.size:
        raise ValueError(f"Unexpected sheet dimensions for {recipe['id']}")
    head, canvas_size = build_head(recipe, pieces, store, cache)
    face = resolve_piece(pieces, f"{FACES_DIR[sex]}/{DEFAULT_FACE}.png")
    pad = (head.width - face.rect[2]) // 2
    head_origin = (-pad, 256 - head.height + pad)

    def bind(
        name: str, patch: Patch, sheet: Image.Image, origin: tuple[int, int] = (0, 0)
    ) -> None:
        points = patch.uv - origin
        lo = np.maximum(np.floor(points.min(axis=0)).astype(int), 0)
        hi = np.minimum(np.ceil(points.max(axis=0)).astype(int), sheet.size)
        if np.any(hi <= lo):
            raise ValueError(f"{recipe['id']}: missing UV region for {patch.bone}")
        image = sheet.crop((int(lo[0]), int(lo[1]), int(hi[0]), int(hi[1])))
        if not image.getbbox():
            raise ValueError(f"{recipe['id']}: empty region for {patch.bone}")
        parts[name] = image
        bindings[name] = {
            "bone": patch.bone,
            "uv": np.clip((points - lo) / (hi - lo), 0, 1).round(6).flatten().tolist(),
            "xy": patch.local.round(6).flatten().tolist(),
        }

        joint = patch.bone.partition("_")[2]
        if joint == "Ankle":
            # Support points of the painted boot, including the toe during push-off.
            points, _ = painted_points(image, bindings[name])
            angles = np.deg2rad(np.arange(-180, 180, 5))
            support = (points @ np.array([np.sin(angles), np.cos(angles)])).argmin(
                axis=0
            )
            bindings[name]["outline"] = points[np.unique(support)].round(6).tolist()
        if joint in {"Leg", "Knee"}:
            # Armour panels can cover only part of the joint span.
            # A complete garment must not inherit a second silhouette underneath.
            points, _ = painted_points(image, bindings[name])
            covered, _ = np.histogram(points[:, 1], bins=24, range=(-1, 0))
            if not covered.all():
                skin = body.crop((int(lo[0]), int(lo[1]), int(hi[0]), int(hi[1])))
                image = Image.alpha_composite(skin, image)
                parts[name] = image

        # Reproject joint anchors into the actual cropped texture.
        if joint in {"Arm", "Elbow", "Hand"}:
            _, inverse = painted_points(image, bindings[name])
            for endpoint in (0, -1) if joint in CHILD else (0,):
                u, v, _ = np.array([0, endpoint, 1]) @ inverse
                px, py = int(u * image.width), int(v * image.height)
                if not (
                    0 <= u < 1 and 0 <= v < 1 and np.asarray(image)[py, px, 3] > 127
                ):
                    raise ValueError(
                        f"{recipe['id']}/{name}: uncovered {patch.bone} socket at {px},{py}"
                    )

    outfit_id = recipe["outfit"].pid
    if outfit_id not in store.outfit_components:
        store.outfit_components[outfit_id] = connected_components(outfit)
    labels, components = store.outfit_components[outfit_id]
    for name, patch in patches.items():
        if name in ("hand", "backHand"):
            continue
        if name == "head":
            bind(name, patch, head, head_origin)
            continue
        box = (
            *np.floor(patch.uv.min(axis=0)).astype(int),
            *np.ceil(patch.uv.max(axis=0)).astype(int),
        )
        if (outfit_id, box) not in store.panels:
            store.panels[outfit_id, box] = slot_canvas(outfit, labels, components, box)
        panel = store.panels[outfit_id, box]
        if panel is None:
            if patch.bone.endswith("_Skirt"):
                continue
            skin_parts.append(name)
            sheet = body
        elif name == "torso" or patch.bone.endswith(("_Arm", "_Elbow")):
            sheet = Image.alpha_composite(body, panel)
        else:
            sheet = panel
        bind(name, patch, sheet)
    # Both poses share the two wrist patches and their original sheet origin.
    hands = np.vstack([patches[k].uv for k in ("hand", "backHand")])
    for pose, back, front, default in (
        ("glove_open", "backHand", "hand", HANDS_FILES[sex][0]),
        ("glove_fist", "backFist", "fist", HANDS_FILES[sex][1]),
    ):
        glove = recipe[pose]
        sheet = piece_image(glove or resolve_piece(pieces, default), store)
        if not glove:
            sheet = tint(sheet, recipe["skin_color"])
        centre = (hands.min(axis=0) + hands.max(axis=0)) / 2
        offset = np.rint(centre - np.array(sheet.size) / 2).astype(int)
        origin = (int(offset[0]), int(offset[1]))
        bind(front, patches["hand"], sheet, origin)
        bind(back, patches["backHand"], sheet, origin)

    # Keep the prefab quads intact. Knee pads and pockets extend past the joint.
    extras_count = sum(name in parts for name in ("extras", "backExtras"))
    meta = {
        "name": recipe["name"],
        "sex": recipe["sex"],
        "preset": recipe["preset"],
        "expression": recipe["expression"],
        "skin": recipe["skin_color"],
        "hairColor": recipe["hair_color"],
        "outfit": recipe["outfit"].path,
        "hair": recipe["hair"].path if recipe["hair"] else None,
        "body": recipe["body"].path,
        "faceMask": recipe["facemask"].path if recipe["facemask"] else None,
        "helmet": recipe["helmet"].path if recipe["helmet"] else None,
        "helmetMask": recipe["helmet_mask"].path if recipe["helmet_mask"] else None,
        "largeHeadgear": (
            recipe["large_headgear"].path if recipe.get("large_headgear") else None
        ),
        "outfitMask": recipe["outfit_mask"].path if recipe["outfit_mask"] else None,
        "outfitColors": [list(color) for color in recipe["outfit_colors"]],
        "skinParts": skin_parts,
        "extras": extras_count,
        "headCanvas": list(canvas_size),
        "hasExtras": extras_count > 0,
        "bindings": bindings,
    }
    return parts, meta


def pack_atlas(
    characters: dict[str, dict[str, Image.Image]],
    max_width: int = 4096,
    pad: int = 2,
    recolors: Sequence[dict[str, dict[str, Image.Image]]] = (),
) -> tuple[Image.Image, dict[str, dict[str, list[int]]]]:
    """Pack the parts on one page. Parts share a place only if every recolor draws them alike too."""
    entries: list[tuple[str, str, Image.Image]] = []
    # Variants often share boots, gloves or entire suits. Keep each distinct
    # image once, with a separate atlas lookup for every exported attachment.
    seen = {}
    aliases = {}
    for char_id, parts in characters.items():
        for part_name, image in parts.items():
            identity = (
                image.size,
                image.tobytes(),
                *(page[char_id][part_name].tobytes() for page in recolors),
            )
            if identity in seen:
                aliases[char_id, part_name] = seen[identity]
                continue
            seen[identity] = (char_id, part_name)
            entries.append((char_id, part_name, image.convert("RGBA")))
    entries.sort(key=lambda item: (-item[2].height, -item[2].width))

    x = y = row_height = 0
    placements: list[tuple[str, str, Image.Image, int, int]] = []
    used_width = 0
    for char_id, part_name, image in entries:
        if x and x + image.width + pad > max_width:
            x = 0
            y += row_height + pad
            row_height = 0
        placements.append((char_id, part_name, image, x, y))
        x += image.width + pad
        row_height = max(row_height, image.height)
        used_width = max(used_width, x)
    total_height = y + row_height
    width = min(max_width, max(1, used_width))
    height = max(1, total_height)
    atlas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    rects: dict[str, dict[str, list[int]]] = {char_id: {} for char_id in characters}
    for char_id, part_name, image, px, py in placements:
        atlas.alpha_composite(image, (px, py))
        rects[char_id][part_name] = [px, py, image.width, image.height]
    for (group, part), (owner, source) in aliases.items():
        rects[group][part] = rects[owner][source]
    return atlas, rects


def mask_thumbnail(image: Image.Image) -> Image.Image:
    """Coloring masks carry recolor regions in alpha; store white RGB for tinting."""
    arr = np.array(image.convert("RGBA"))
    arr[:, :, :3] = 255
    return Image.fromarray(arr, "RGBA")


def tool_key(name: str, used: set[str]) -> str:
    import re

    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "tool"
    key = base
    suffix = 2
    while key in used:
        key = f"{base}_{suffix}"
        suffix += 1
    used.add(key)
    return key


def format_manifest(value: Any, level: int = 0) -> str:
    """Render the manifest in the same shape as the frontend formatter."""
    pad = "  " * level
    if isinstance(value, dict):
        if not value:
            return "{}"
        lines = [
            f"{pad}  {json.dumps(key)}: {format_manifest(item, level + 1)}"
            for key, item in value.items()
        ]
        return "{\n" + ",\n".join(lines) + f"\n{pad}}}"
    if isinstance(value, list):
        return "[" + ", ".join(format_manifest(item, level) for item in value) + "]"
    return json.dumps(value)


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
        "--config",
        type=Path,
        default=Path(__file__).with_name("dweller_characters.json"),
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("frontend/packages/rigby2d/assets/rigby"),
    )
    args = parser.parse_args()

    config = json.loads(args.config.read_text())
    pieces, uniques, outer = load_assets(args.bundle)
    store = TextureStore(outer)
    cache: dict[int, Image.Image] = {}

    part_images: dict[str, dict[str, Image.Image]] = {}
    metadata: dict[str, dict[str, Any]] = {}
    wardrobe = {}
    bindings = []
    outfits = {"Male": {}, "Female": {}}
    faces = {}
    raider_hair = {}
    for entry in config["characters"]:
        recipe = resolve_character(entry, pieces, uniques)
        parts, meta = assemble_character(recipe, pieces, store, cache)
        key = recipe["id"]
        part_images[key] = parts
        metadata[key] = meta
        sex = recipe["sex"].capitalize()
        hats = {
            "none": {
                **recipe,
                "helmet": None,
                "helmet_mask": None,
                "large_headgear": None,
            }
        }
        outfit_labels = dict(config.get("outfits", {}))
        if sex == "Female":
            outfit_labels.update(config.get("femaleOutfits", {}))
        for outfit in outfit_labels:
            path = f"{sex}/outfits/{outfit.format(sex=sex)}.png"
            change = resolve_character({**entry, "outfit": path}, pieces, uniques)
            clothes, info = assemble_character(change, pieces, store, cache)
            del clothes["head"]
            del info["bindings"]["head"]
            group = f"{key}-{outfit}"
            # UVs and joint geometry are usually shared by every wearer of a suit.
            if info["bindings"] not in bindings:
                bindings.append(info["bindings"])
            wardrobe[group] = bindings.index(info["bindings"])
            outfits[sex][group] = clothes
            if outfit in config["outfitHeadwear"]:
                if not change["helmet"]:
                    raise ValueError(f"Missing helmet for {group}")
                hats[outfit] = change

        # Composite the face before the mask, hair and helmet. Reuse the
        # original head mesh for every expression and headwear combination.
        patch = store.profiles[recipe["sex"]]["head"]
        face = resolve_piece(pieces, f"{sex}/faces/{DEFAULT_FACE}.png")
        width, height = meta["headCanvas"]
        pad = (width - face.rect[2]) // 2
        uv = patch.uv - (-pad, 256 - height + pad)
        box = (
            *np.floor(uv.min(axis=0)).astype(int),
            *np.ceil(uv.max(axis=0)).astype(int),
        )
        heads = {}
        if recipe["helmet"]:
            hats["original"] = recipe
        for hat in config.get("headwear", {}):
            path = f"{sex}/helmets/{hat.format(sex=sex)}.png"
            hats[hat] = resolve_character({**entry, "helmet": path}, pieces, uniques)
        for hat in config.get("humanHeadwear", {}):
            source = config.get("humanHeadwearPieces", {}).get(hat, {}).get(sex.lower())
            path = source or f"{sex}/helmets/{hat.format(sex=sex)}.png"
            hats[hat] = resolve_character({**entry, "helmet": path}, pieces, uniques)
        for expression in config["expressions"]:
            image, _ = build_head(
                {**recipe, "expression": expression}, pieces, store, cache, "expression"
            )
            heads[expression] = image.crop(box)
        for hat, look in hats.items():
            image, _ = build_head(look, pieces, store, cache, "headwear")
            heads[hat] = image.crop(box)
        faces[f"{key}-faces"] = heads

        # Pack hair separately so changing cuts keeps glasses, scars and beards.
        group = recipe["sex"]
        if group not in raider_hair:
            dye = [0.95, 0.11, 0.49] if sex == "Female" else [0.62, 0.08, 0.33]
            styles = {}
            for style, number in config["raiderHair"][group].items():
                piece = resolve_piece(pieces, f"{sex}/hairs/hair_{number}.png")
                styles[style] = tint(piece_image(piece, store), dye).crop(box)
            if sex == "Male":
                beard = resolve_piece(pieces, "Male/faceMasks/f_hair_11.png")
                styles["beard"] = tint(piece_image(beard, store), dye).crop(box)
            raider_hair[group] = styles
        if recipe["facemask"]:
            raider_hair.setdefault("features", {})[key] = piece_image(
                recipe["facemask"], store
            ).crop(box)

    face_details = face_detail_images(config, pieces, store)
    hair_styles = hair_style_images(config, pieces, store)

    atlas, rects = pack_atlas(part_images)
    options = {}
    sheets = {}
    for page, images in (
        ("faces.webp", faces),
        ("face-details.webp", face_details),
        ("hair-styles.webp", hair_styles),
        ("raider-hair.webp", raider_hair),
        ("outfits.webp", outfits["Male"]),
        ("outfits-female.webp", outfits["Female"]),
    ):
        sheet, bounds = pack_atlas(images)
        print(f"{page}: {sheet.width}x{sheet.height}")
        if sheet.height > MAX_TEXTURE:
            raise ValueError(f"{page} is taller than many graphics cards can load")
        sheets[page] = sheet
        options[page] = bounds

    # Nothing is written until every page fits, so a rejected build leaves the old set whole.
    args.out.mkdir(parents=True, exist_ok=True)
    atlas_path = args.out / "characters.webp"
    atlas.save(atlas_path, "WEBP", lossless=True, method=4)
    for page, sheet in sheets.items():
        # Faces are the largest page every vault downloads, and cover the base head whole.
        lossy = page == "faces.webp"
        quality = {"quality": 85, "alpha_quality": 100} if lossy else {"lossless": True}
        sheet.save(args.out / page, "WEBP", method=4, **quality)

    # Tool props are standalone hand sprites from the APK Tool piece class.
    used_tool_keys: set[str] = set()
    tool_images: dict[str, dict[str, Image.Image]] = {}
    tools_manifest: dict[str, dict[str, Any]] = {}
    for piece in sorted(
        (row for row in pieces.values() if row.cls == "DwellerTool"),
        key=lambda row: (row.path, row.name, row.pid),
    ):
        key = tool_key(piece.name, used_tool_keys)
        tool_images[key] = {"icon": piece_image(piece, store)}
        tools_manifest[key] = {
            "label": piece.name.replace("_", " ").strip(),
            "path": piece.path,
            "rect": [],
        }
    tool_sheet, tool_rects = pack_atlas(tool_images)
    print(f"tools.webp: {tool_sheet.width}x{tool_sheet.height}")
    tool_sheet.save(args.out / "tools.webp", "WEBP", lossless=True, method=4)
    for key, entry in tools_manifest.items():
        entry["rect"] = tool_rects[key]["icon"]

    # Outfit coloring masks share the source outfit sheet coordinates. Keep them
    # as a separate tintable atlas plus source-outfit mapping for recoloring.
    mask_by_path = {
        piece.path: piece
        for piece in sorted(
            (row for row in pieces.values() if row.cls == "DwellerOutfitColoringMask"),
            key=lambda row: (row.path, row.name, row.pid),
        )
    }
    mask_images = {
        path: {"icon": mask_thumbnail(piece_image(piece, store))}
        for path, piece in mask_by_path.items()
    }
    mask_sheet, mask_rects = pack_atlas(mask_images)
    print(f"outfit-masks.webp: {mask_sheet.width}x{mask_sheet.height}")
    mask_sheet.save(args.out / "outfit-masks.webp", "WEBP", lossless=True, method=4)
    outfit_masks_manifest: dict[str, dict[str, Any]] = {}
    for piece in sorted(
        (row for row in pieces.values() if row.cls == "DwellerOutfit"),
        key=lambda row: (row.path, row.name, row.pid),
    ):
        mask_piece = next(
            (
                pieces[rid]
                for rid in piece.refs
                if rid in pieces and pieces[rid].cls == "DwellerOutfitColoringMask"
            ),
            None,
        )
        if mask_piece is None or piece.path in outfit_masks_manifest:
            continue
        outfit_masks_manifest[piece.path] = {
            "mask": mask_piece.path,
            "rect": mask_rects[mask_piece.path]["icon"],
        }

    manifest = {
        "atlas": "characters.webp",
        "width": atlas.width,
        "height": atlas.height,
        "expressions": config.get("expressions", {}),
        "headwear": config["headwear"]
        | config.get("humanHeadwear", {})
        | config["outfitHeadwear"],
        "faceDetails": config.get("faceDetails", {}),
        "hairStyles": config.get("hairStyles", {}),
        "outfits": {**config.get("outfits", {}), **config.get("femaleOutfits", {})},
        "options": options,
        "tools": tools_manifest,
        "outfitMasks": outfit_masks_manifest,
        "bindings": bindings,
        "wardrobe": wardrobe,
        "characters": {},
    }
    for char_id, meta in metadata.items():
        manifest["characters"][char_id] = {
            **meta,
            "parts": rects[char_id],
        }
    (args.out / "characters.json").write_text(
        format_manifest(manifest) + "\n", encoding="utf-8"
    )
    print(
        f"Wrote {len(metadata)} characters, {atlas.width}x{atlas.height} atlas, "
        f"{atlas_path.stat().st_size} bytes"
    )


if __name__ == "__main__":
    main()
