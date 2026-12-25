#!/usr/bin/env python3
"""Dress every dweller in the clothes their equipped item really has.

Skin and clothes are separate layers here: one page of skins for every race and tone, and one small page per outfit
that is only downloaded when somebody wears it. Any body can therefore wear any outfit of its sex.

Writes ``wardrobe.json``, ``skins.webp`` and ``wardrobe/*.webp``::

    uv run --with UnityPy --with pillow --with numpy python scripts/build_wardrobe.py
"""

from __future__ import annotations

import argparse
import json
import re
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
from typing import Any

import build_dweller_assets as apk
import build_race_rigs as races
import numpy as np
from outfit_catalog import ALIASES, STAND_INS, catalog_names, linked_outfits
from PIL import Image

SEXES = ("male", "female")
HANDS = {
    "hand": ("hand", 0),
    "backHand": ("backHand", 0),
    "fist": ("hand", 1),
    "backFist": ("backHand", 1),
}
SLIM_BODY = ("torso", "thigh", "backThigh")
Parts = dict[str, Image.Image]


def quad_box(patch: apk.Patch) -> tuple[int, int, int, int]:
    low, high = np.floor(patch.uv.min(axis=0)), np.ceil(patch.uv.max(axis=0))
    return (*np.maximum(low, 0).astype(int).tolist(), *high.astype(int).tolist())


def hand_sheets(
    store: apk.TextureStore, sex: str, poses: list[Image.Image | None]
) -> Parts:
    """Cut both hands out of an open and a closed sheet, centred on the wrists like the game does."""
    patches = store.profiles[sex]
    wrists = np.vstack([patches[name].uv for name in ("hand", "backHand")])
    centre = (wrists.min(axis=0) + wrists.max(axis=0)) / 2
    parts = {}
    for name, (patch, pose) in HANDS.items():
        sheet = poses[pose]
        if sheet is None:
            continue
        canvas = Image.new("RGBA", (512, 256))
        origin = np.rint(centre - np.array(sheet.size) / 2).astype(int).tolist()
        canvas.paste(sheet, tuple(origin))
        parts[name] = canvas.crop(quad_box(patches[patch]))
    return parts


def skin_parts(
    pieces: dict[int, apk.Piece], store: apk.TextureStore, sex: str
) -> Parts:
    body = apk.piece_image(
        apk.resolve_piece(pieces, f"{sex.title()}/base_body.png"), store
    )
    parts = {
        name: body.crop(quad_box(patch))
        for name, patch in store.profiles[sex].items()
        if name not in ("head", "hand", "backHand") and not name.endswith("xtras")
    }
    if sex == "female":
        # Skirts and power armour are worn over a body with a slimmer waist and thigh.
        slim = apk.piece_image(
            apk.resolve_piece(pieces, "Female/skirt_body.png"), store
        )
        for name in SLIM_BODY:
            parts[f"slim-{name}"] = slim.crop(quad_box(store.profiles[sex][name]))
    hands = [
        apk.piece_image(apk.resolve_piece(pieces, path), store)
        for path in apk.HANDS_FILES[sex]
    ]
    return {
        name: image
        for name, image in (parts | hand_sheets(store, sex, [*hands])).items()
        if image.getbbox()
    }


def outfit_sheet(
    piece: apk.Piece, pieces: dict[int, apk.Piece], store: apk.TextureStore
) -> Image.Image:
    sheet = apk.piece_image(piece, store)
    refs = [pieces[rid] for rid in piece.refs if rid in pieces]
    mask = next((ref for ref in refs if ref.cls == "DwellerOutfitColoringMask"), None)
    if piece.colors and mask:
        sheet = apk.tint_masked(sheet, apk.piece_image(mask, store), piece.colors[0])
    if sheet.size != (512, 256):
        raise ValueError(f"{piece.path}: unexpected sheet size {sheet.size}")
    return sheet


def outfit_parts(
    piece: apk.Piece,
    pieces: dict[int, apk.Piece],
    store: apk.TextureStore,
    sex: str,
    skin: Parts,
    sheet: Image.Image,
    found: tuple[np.ndarray, list[apk.Component]],
) -> tuple[Parts, dict[str, Any]]:
    """The painted panels of an outfit, the parts that show skin and the shape of its soles."""
    labels, components = found
    halves = [quad_box(store.profiles[sex][name]) for name in ("backExtras", "extras")]
    both = (*np.min(halves, axis=0)[:2].tolist(), *np.max(halves, axis=0)[2:].tolist())
    # Coats have two tails; a skirt is one shape across both.
    slim = "power" in piece.path.lower() or any(
        apk.in_box(comp, both) and comp[3] - comp[1] > 0.7 * (both[2] - both[0])
        for comp in components
    )
    parts: Parts = {}
    bare, soles = [], {}
    for name, patch in store.profiles[sex].items():
        if name in ("head", "hand", "backHand"):
            continue
        box = quad_box(patch)
        tail = patch.bone.endswith("_Skirt")
        panel = apk.slot_canvas(sheet, labels, components, both if tail else box)
        image = panel.crop(box) if panel else None
        if image and image.getbbox():
            parts[name] = image
        joint = patch.bone.partition("_")[2]
        if joint == "Skirt":
            continue
        shows = (
            name not in parts
            or name == "torso"
            or patch.bone.endswith(("_Arm", "_Elbow"))
        )
        if name in parts and joint in ("Leg", "Knee"):
            # Armour that covers only part of a leg leaves skin above or below it.
            points, _ = apk.painted_points(parts[name], binding(patch))
            shows = not np.histogram(points[:, 1], bins=24, range=(-1, 0))[0].all()
        if name in parts:
            alpha = np.array(parts[name])[..., 3]
            shows = shows or np.median(alpha[alpha > 10]) < 230  # stockings
        if shows and name in skin:
            bare.append(name)
        if joint == "Ankle":
            points, _ = apk.painted_points(
                parts.get(name) or skin[name], binding(patch)
            )
            angles = np.deg2rad(np.arange(-180, 180, 5))
            support = (points @ np.array([np.sin(angles), np.cos(angles)])).argmin(
                axis=0
            )
            soles[name] = points[np.unique(support)].round(3).tolist()
    refs = [pieces[rid] for rid in piece.refs if rid in pieces]
    gloves = [ref for ref in refs if ref.cls == "DwellerGlovePose"]
    poses = [
        next((g for g in gloves if ("fist" in g.name.lower()) == closed), None)
        for closed in (False, True)
    ]
    parts |= hand_sheets(
        store, sex, [apk.piece_image(p, store) if p else None for p in poses]
    )
    bare += [name for name in HANDS if name not in parts]
    info: dict[str, Any] = {"art": piece.path, "skin": bare, "soles": soles}
    if slim:
        info["slim"] = True
    if "torso" in parts:
        # A belt just short of the hips would leave a line of skin below it. Bare midriffs keep theirs.
        cut, body = parts["torso"].getbbox()[3], skin["torso"].getbbox()[3]
        if 0 < body - cut <= 16:
            solid = np.array(parts["torso"])[..., 3] > 200
            middle = solid[:, solid.any(0)]
            edge = middle.shape[1] // 8
            # Belts curve, so cut where the clothes still cover the whole width.
            ends = solid.shape[0] - middle[::-1, edge:-edge].argmax(0)
            info["hem"] = round((ends.min() - 3) / solid.shape[0], 4)
    return parts, info


def binding(patch: apk.Patch) -> dict[str, Any]:
    left, top, right, bottom = quad_box(patch)
    uv = (patch.uv - (left, top)) / (right - left, bottom - top)
    return {
        "bone": patch.bone,
        "uv": np.clip(uv, 0, 1).round(6).flatten().tolist(),
        "xy": patch.local.round(6).flatten().tolist(),
    }


def by_sex(piece: apk.Piece) -> str:
    return piece.path.split("/")[0].lower()


def stand_in(pieces: dict[int, apk.Piece], sex: str, art: str) -> apk.Piece:
    sheet, _, name = art.partition(":")
    path = f"{sex.title()}/outfits/{sheet}.png"
    if not name:
        return apk.resolve_piece(pieces, path)
    return next(p for p in pieces.values() if p.path == path and p.name == name)


def wanted(
    pieces: dict[int, apk.Piece], bundle: Path
) -> dict[str, dict[str, apk.Piece]]:
    """One clothing piece per sex for every catalog name."""
    outfits = {pid: p for pid, p in pieces.items() if p.cls == "DwellerOutfit"}
    links = linked_outfits(bundle, set(outfits))
    result: dict[str, dict[str, apk.Piece]] = {}
    missing = []
    for name in sorted({*map(str.lower, catalog_names()), *ALIASES}):
        if name in ALIASES:
            result[name] = {
                sex: apk.resolve_piece(pieces, f"{sex.title()}/outfits/{art}.png")
                for sex, art in zip(SEXES, ALIASES[name], strict=True)
                if art
            }
        elif name in links:
            # The last pointer wins: an item without clothes of its own leaves its pointers to the next one.
            result[name] = {by_sex(outfits[pid]): outfits[pid] for pid in links[name]}
        else:
            missing.append(name)
        for sex in SEXES:
            if art := STAND_INS[sex].get(name):
                result[name].setdefault(sex, stand_in(pieces, sex, art))
    lone = [n for n, art in result.items() if len(art) < 2 and n != "maternity"]
    missing += lone
    if missing:
        raise ValueError(f"Outfits without art: {missing}")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path.home()
        / "Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    parser.add_argument("--out", type=Path, default=races.ASSETS / "rigby")
    args = parser.parse_args()
    studio = races.Studio(args.bundle)
    store = studio.store

    skins = {f"human-{sex}": skin_parts(studio.pieces, store, sex) for sex in SEXES}
    for body in races.bodies().values():
        for tone, recolour in races.TONES[body.race].items():
            key = f"{races.skin_key(body)}{'-' if tone else ''}{tone}"
            if key not in skins:
                dressed = races.dress(studio, body, recolour)
                skins[key] = skin_parts(dressed, store, body.sex)

    names: dict[str, dict[str, str]] = {}
    pages: dict[str, tuple[Image.Image, dict[str, Any]]] = {}
    worn: dict[str, tuple[str, apk.Piece]] = {}
    for name, art in wanted(studio.pieces, args.bundle).items():
        names[name] = {}
        for sex, piece in art.items():
            slug = re.sub(r"[^a-z0-9]+", "-", f"{sex} {piece.name}".lower()).strip("-")
            names[name][sex] = slug
            worn[slug] = (sex, piece)
    # Super mutants wear their own boots and shoulder plate over ordinary clothes.
    for sex in SEXES:
        path = Path(__file__).with_name("race_clothes") / f"mutant-kit-{sex}.png"
        like = f"{sex.title()}/outfits/BOSCasual.png"
        kit = studio.add(like, Image.open(path).convert("RGBA"), path.stem)
        worn[f"{sex}-mutant-kit"] = (sex, kit)
    sheets = [outfit_sheet(p, studio.pieces, store) for _, p in worn.values()]
    with ProcessPoolExecutor(6) as pool:
        components = list(pool.map(apk.connected_components, sheets))
    for (slug, (sex, piece)), sheet, found in zip(
        worn.items(), sheets, components, strict=True
    ):
        skin = skins[f"human-{sex}"]
        parts, info = outfit_parts(piece, studio.pieces, store, sex, skin, sheet, found)
        page, rects = apk.pack_atlas({slug: parts}, max_width=512)
        pages[slug] = (page, {"parts": rects[slug], **info})

    folder = args.out / "wardrobe"
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.webp"):
        old.unlink()
    skin_sheet, skin_rects = apk.pack_atlas(skins, max_width=2048)
    saves = [(skin_sheet, args.out / "skins.webp")]
    saves += [(sheet, folder / f"{slug}.webp") for slug, (sheet, _) in pages.items()]
    with ThreadPoolExecutor(6) as pool:
        list(
            pool.map(
                lambda job: job[0].save(
                    job[1], quality=85, alpha_quality=100, method=6
                ),
                saves,
            )
        )
    (args.out / "wardrobe.json").write_text(
        json.dumps(
            {
                "quads": {
                    sex: {
                        **{n: binding(p) for n, p in store.profiles[sex].items()},
                        "fist": binding(store.profiles[sex]["hand"]),
                        "backFist": binding(store.profiles[sex]["backHand"]),
                    }
                    for sex in SEXES
                },
                "skins": skin_rects,
                "outfits": {slug: info for slug, (_, info) in pages.items()},
                "names": names,
            },
            separators=(",", ":"),
        )
        + "\n"
    )
    size = sum(path.stat().st_size for _, path in saves)
    print(f"{len(names)} names, {len(pages)} outfits, {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
