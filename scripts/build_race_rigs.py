#!/usr/bin/env python3
"""Dress ghouls, super mutants and synths in the original game's own dweller art.

The original game draws every dweller from one bald head tinted by skin, one expression, an optional face mask and
an outfit. Its ghouls and synths are only different skins and masks. This script does the same for every race and
state, so equipped outfits, hats and expressions work on all of them. Super mutants do not exist in the original
game; theirs is the same body in green. Their heads and the first synths' are our own, in ``race_heads``.

Writes ``race-*.webp`` (one page per race and skin tone, all tones share a layout) and ``races.json``::

    uv run --with UnityPy --with pillow --with numpy python scripts/build_race_rigs.py
"""

from __future__ import annotations

import argparse
import json
import multiprocessing
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import build_dweller_assets as apk
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ASSETS = Path("frontend/packages/rigby2d/assets")
MOODS = (
    "normal",
    "smile",
    "sad",
    "angry",
    "kiss",
    "fear",
    "laugh",
    "smirk",
    "skeptical",
    "sick",
    "dead",
)
# Moods without visible pupils: no glowing or clouded eyes are painted over them.
SHUT_EYES = ("kiss", "laugh", "dead")
# Ordinary dwellers whose rendered clothes the races share wherever no skin shows.
DONORS = {"male": "comedian-male", "female": "librarian-female"}
Color = tuple[float, float, float]


@dataclass(frozen=True)
class Body:
    race: str
    state: str
    sex: str
    outfit: str
    hair: str | None = None
    hair_color: Color = (1, 1, 1)


def bodies() -> dict[str, Body]:
    table = {
        "ghoul-male-sane": ("wanderer", None),
        "ghoul-male-sane-alt": ("lucas_simms", "Hair_GhoulKing"),
        "ghoul-male-wild": ("cromwell", "tufts"),
        "ghoul-male-wild-alt": ("RottedDuster", "tufts"),
        "ghoul-male-feral": ("feral", None),
        "ghoul-male-feral-alt": ("feral", "tufts"),
        "ghoul-female-sane": ("wanderer", "hair_05"),
        "ghoul-female-sane-alt": ("surgeon", "hair_09"),
        "ghoul-female-wild": ("RottedDuster", "tufts"),
        "ghoul-female-wild-alt": ("surgeon", "tufts"),
        "ghoul-female-feral": ("RottedDuster", None),
        "ghoul-female-feral-alt": ("wanderer", "tufts"),
        "supermutant-male-mild": ("mutant", None),
        "supermutant-male-mild-alt": ("mutant", None),
        "supermutant-male-average": ("mutant", None),
        "supermutant-male-average-alt": ("mutant", None),
        "supermutant-male-behemoth": ("mutant", None),
        "supermutant-male-behemoth-alt": ("mutant", None),
        "supermutant-female-mild": ("mutant", None),
        "supermutant-female-mild-alt": ("mutant", None),
        "supermutant-female-average": ("mutant", None),
        "supermutant-female-average-alt": ("mutant", None),
        "supermutant-female-behemoth": ("mutant", None),
        "supermutant-female-behemoth-alt": ("mutant", None),
        "synth-gen1": ("Gen1Synth", None),
        "synth-gen1-alt": ("synth_armor", None),
        "synth-male-gen2": ("Gen2Synth", "hair_21-2"),
        "synth-male-gen2-alt": ("institute_jumpsuit", "hair_07"),
        "synth-female-gen2": ("synth_armor", "hair_17"),
        "synth-female-gen2-alt": ("institute_jumpsuit", "hair_06"),
        "synth-raider": ("Gen2Synth", None),
    }
    result = {}
    for name, (outfit, hair) in table.items():
        words = name.removesuffix("-alt").split("-")
        sex = "female" if "female" in words else "male"
        color = (0.42, 0.36, 0.33) if words[0] == "ghoul" else (0.45, 0.28, 0.2)
        # The Institute gives its second generation tidy hair, dark or ash blond.
        if name.startswith("synth"):
            color = (0.82, 0.7, 0.48) if name.endswith("-alt") else (0.34, 0.27, 0.24)
        result[name] = Body(words[0], words[-1], sex, outfit, hair, color)
    return result


def recolor(factor: Color) -> Callable[[Image.Image], Image.Image]:
    """Multiply skin the way the original game tints it."""
    return lambda image: apk.tint(image, list(factor))


def glow(image: Image.Image) -> Image.Image:
    """Map a ghoul's shading onto the sickly green of a Glowing One."""
    arr = np.array(image).astype(float)
    light = arr[..., :3].mean(-1, keepdims=True) / 255
    dark, bright = np.array([16, 34, 10]), np.array([158, 226, 92])
    arr[..., :3] = np.where(
        light < 0.12, arr[..., :3], dark + (bright - dark) * light**0.85
    )
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8))


# The base tone comes first; the frontend maps saved skin tones onto the others.
# The skin the new mutant heads are painted in.
MUTANT_SKIN = (0.71, 0.795, 0.568)
TONES: dict[str, dict[str, Callable[[Image.Image], Image.Image]]] = {
    "ghoul": {
        "": recolor((1, 1, 1)),
        "necrotic": recolor((0.66, 0.63, 0.66)),
        "glowing": glow,
    },
    "supermutant": {
        "": recolor(MUTANT_SKIN),
        "green": recolor((0.55, 0.78, 0.5)),
        "dark": recolor((0.42, 0.56, 0.46)),
    },
    "synth": {
        "": recolor((1, 1, 1)),
        "dark": recolor((0.5, 0.4, 0.35)),
        "metal": recolor((0.7, 0.77, 0.86)),
    },
}


def stroke(size: tuple[int, int], lines: list[tuple], blur: float = 0) -> Image.Image:
    """Tapered brush strokes: (start, bend, end, width, colour)."""
    k = 6
    layer = Image.new("RGBA", (size[0] * k, size[1] * k))
    pen = ImageDraw.Draw(layer)
    for start, bend, end, width, colour in lines:
        for t in np.linspace(0, 1, 160):
            x, y = (
                (1 - t) ** 2 * np.array(start)
                + 2 * t * (1 - t) * np.array(bend)
                + t**2 * np.array(end)
            )
            r = width / 2 * (0.2 + 0.8 * np.sin(np.pi * t) ** 0.6)
            pen.ellipse(
                [(x - r) * k, (y - r) * k, (x + r) * k, (y + r) * k], fill=colour
            )
    if blur:
        layer = layer.filter(ImageFilter.GaussianBlur(blur * k))
    return layer.resize(size, Image.Resampling.LANCZOS)


def inside(layer: Image.Image, shape: Image.Image) -> Image.Image:
    alpha = np.minimum(np.array(layer.getchannel("A")), np.array(shape.getchannel("A")))
    layer.putalpha(Image.fromarray(alpha))
    return layer


@dataclass(frozen=True)
class Layout:
    """Where the original expressions put their features, in head canvas pixels."""

    eyes: tuple[tuple[int, int], tuple[int, int]]
    nose: tuple[int, int]
    mouth: tuple[int, int]
    box: tuple[int, int, int, int]


LAYOUTS = {
    "male": Layout(((31, 59), (56, 58)), (37, 69), (42, 82), (18, 12, 100, 103)),
    "female": Layout(((38, 71), (59, 70)), (43, 83), (50, 98), (27, 29, 106, 119)),
}


class Studio:
    """Original pieces plus the few sheets the races add, addressed the same way."""

    def __init__(self, bundle: Path) -> None:
        self.pieces, self.uniques, outer = apk.load_assets(bundle)
        self.store = apk.TextureStore(outer)
        self.cache: dict[int, Image.Image] = {}
        self.next_id = -1

    def art(self, path: str) -> Image.Image:
        return apk.piece_image(apk.resolve_piece(self.pieces, path), self.store)

    def add(self, like: str, image: Image.Image, path: str | None = None) -> apk.Piece:
        """Register a sheet that stands in for an original piece."""
        self.next_id -= 1
        self.store.cache[self.next_id] = image
        source = apk.resolve_piece(self.pieces, like)
        return replace(
            source,
            pid=self.next_id,
            atlas_id=self.next_id,
            rect=[0, 0, *image.size],
            path=path or like,
            refs=[],
        )

    def head(self, sheet: Image.Image, sex: str) -> Image.Image:
        labels, parts = apk.connected_components(sheet)
        head = apk.crop_alpha(apk.slot_canvas(sheet, labels, parts, apk.HEAD_BOX[sex]))
        canvas = Image.new("RGBA", apk.HEAD_CANVAS[sex])
        canvas.alpha_composite(head, apk.HEAD_PASTE[sex])
        return canvas

    def face(
        self, sex: str, mood: str, nose: bool, mouth: bool = True, lipstick: bool = True
    ) -> Image.Image:
        """An original expression, optionally without its nose, mouth or lipstick."""
        sheet = apk.face_art(self.pieces, self.store, sex, mood)
        canvas = Image.new("RGBA", apk.HEAD_CANVAS[sex])
        canvas.alpha_composite(sheet, (1, 0) if sex == "female" else (0, 0))
        place = LAYOUTS[sex]
        arr = np.array(canvas)
        rows, cols = np.mgrid[: arr.shape[0], : arr.shape[1]]
        if not nose:
            x, y = place.nose
            slope = x + (y - rows) * 0.45
            arr[(abs(rows - y) < 12) & (abs(cols - slope) < 6.5)] = 0
        if not mouth:
            arr[rows > place.mouth[1] - 8] = 0
        if not lipstick:
            red = arr[..., 0].astype(int) - arr[..., 1] > 30
            arr[red, :3] = (arr[red, :1] * np.array([0.8, 0.45, 0.36])).astype(np.uint8)
        return Image.fromarray(arr)


def fitted(
    image: Image.Image, sex: str, source: tuple[int, int, int, int]
) -> Image.Image:
    """Stretch the ``source`` box of an image onto this sex's head."""
    left, top, right, bottom = LAYOUTS[sex].box
    canvas = Image.new("RGBA", apk.HEAD_CANVAS[sex])
    part = image.crop(source).resize(
        (right - left, bottom - top), Image.Resampling.LANCZOS
    )
    canvas.paste(part, (left, top))
    return canvas


def dots(size: tuple[int, int], spots: list[tuple]) -> Image.Image:
    """Filled ovals: (centre, radii, colour)."""
    k = 8
    layer = Image.new("RGBA", (size[0] * k, size[1] * k))
    pen = ImageDraw.Draw(layer)
    for (x, y), (rx, ry), colour in spots:
        pen.ellipse(
            [(x - rx) * k, (y - ry) * k, (x + rx) * k, (y + ry) * k], fill=colour
        )
    return layer.resize(size, Image.Resampling.LANCZOS)


INK = (14, 12, 8, 255)
# The feral sheet is drawn in bone white; its flesh is rotten.
FERAL_FLESH = (0.76, 0.69, 0.53)


def feral_sheet() -> Image.Image:
    return Image.open(ASSETS / "creatures/feral-ghoul.webp").convert("RGBA")


def weathered(head: Image.Image) -> Image.Image:
    """Bring the mask's bone-white crown down to the colour of a ghoul's neck and hands."""
    arr = np.array(head).astype(float)
    light = arr[..., :3].mean(-1, keepdims=True) / 255
    pale = np.clip((light - 0.45) / 0.35, 0, 1)
    arr[..., :3] *= 1 + pale * (np.array([0.75, 0.65, 0.56]) - 1)
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8))


def ghoul_head(studio: Studio, body: Body, mood: str, tone: Callable) -> Image.Image:
    sex, place = body.sex, LAYOUTS[body.sex]
    size = apk.HEAD_CANVAS[sex]
    if body.state == "feral":
        head = fitted(feral_sheet(), sex, (21, 154, 105, 246))
    else:
        head = apk.tint(
            studio.head(studio.art(f"{sex.title()}/base_body.png"), sex),
            [0.616, 0.533, 0.545],
        )
        # The mask is a whole head with holes for the face. Its ink, not its soft edge, matches the bald head.
        mask = studio.art("Male/faceMasks/ghoul_face.png")
        solid = mask.getchannel("A").point(lambda alpha: 255 if alpha > 128 else 0)
        mask = fitted(mask, sex, solid.getbbox())
        ink = np.array(mask)[..., 3] > 128
        within = (
            np.maximum.accumulate(ink, 1)
            & np.maximum.accumulate(ink[:, ::-1], 1)[:, ::-1]
        )
        arr = np.array(head)
        arr[~within] = 0
        head = Image.fromarray(arr)
        head.alpha_composite(mask)
        head = weathered(head)
    x, y = place.mouth
    if body.state != "sane":
        burn = (96, 44, 30, 150)
        spots = [
            ((x + 32, y - 20), (9, 7), burn),
            ((x + 10, y - 52), (13, 6), burn),
            ((x + 26, y - 4), (7, 5), burn),
        ]
        if body.state == "wild":
            head.alpha_composite(
                inside(dots(size, spots).filter(ImageFilter.GaussianBlur(2.2)), head)
            )
    if body.state == "feral":
        patch = dots(
            size,
            [
                ((x, y + 2), (21, 9), (142, 98, 80, 255)),
                *[(e, (6, 9), (150, 118, 98, 255)) for e in place.eyes],
            ],
        )
        head.alpha_composite(inside(patch.filter(ImageFilter.GaussianBlur(1.6)), head))
        head = apk.tint(head, list(FERAL_FLESH))
    if body.state != "sane":
        sockets = dots(
            size, [((ex, ey + 1), (8, 9), (46, 26, 16, 170)) for ex, ey in place.eyes]
        )
        head.alpha_composite(inside(sockets.filter(ImageFilter.GaussianBlur(2)), head))
    head = tone(head)
    teeth = body.state == "feral" and mood in ("normal", "angry")
    head.alpha_composite(
        studio.face(
            sex, mood, nose=False, mouth=not teeth, lipstick=body.state == "sane"
        )
    )
    if teeth:
        wide, tall = (13, 8) if mood == "normal" else (17, 12)
        head.alpha_composite(grimace(size, place, wide, tall, 2))
    if mood in SHUT_EYES:
        return head
    clouded = {"sane": (), "wild": place.eyes[1:], "feral": place.eyes}[body.state]
    head.alpha_composite(
        dots(
            size,
            [((ex, ey + 1), (2.3, 3.6), (244, 208, 104, 255)) for ex, ey in clouded],
        )
    )
    return head


def synth_head(studio: Studio, body: Body, mood: str, tone: Callable) -> Image.Image:
    sex, place = body.sex, LAYOUTS[body.sex]
    size = apk.HEAD_CANVAS[sex]
    if body.state == "gen1":
        return gen1_head(body, mood, tone)
    if body.state == "raider":
        # The Institute's soldiers are identical and never change their expression.
        head = Image.new("RGBA", size)
        head.alpha_composite(studio.art("Male/helmets/Gen2Synth_face.png"))
        return tone(head)
    nick = studio.art("Male/NickValentine_skin.png")
    damage = studio.art("Male/faceMasks/NickValentine_facemask.png")
    head = studio.head(nick, "male")
    if not body_is_alt(body):
        arr = np.array(damage)
        arr[:, :64] = 0
        head.alpha_composite(Image.fromarray(arr))
    if sex == "female":
        head = inside(
            fitted(head, sex, LAYOUTS["male"].box),
            studio.head(studio.art("Female/base_body.png"), sex),
        )
    head = tone(head)
    head.alpha_composite(studio.face(sex, mood, nose=True))
    if mood in SHUT_EYES:
        return head
    irises = [
        (
            (ex, ey + (1 if mood in ("sad", "angry", "skeptical", "sick") else 0)),
            (2.3, 3.6),
            (244, 226, 38, 255),
        )
        for ex, ey in place.eyes
    ]
    pupils = [(centre, (1.0, 1.9), INK) for centre, _, _ in irises]
    head.alpha_composite(dots(size, irises + pupils))
    return head


def body_is_alt(body: Body) -> bool:
    return body.outfit == "institute_jumpsuit"


def grimace(
    size: tuple[int, int], place: Layout, wide: int, tall: int, bend: int
) -> Image.Image:
    """A lipless mouth with a row of blunt teeth, in the ink of the original smile."""
    k, (x, y) = 8, place.mouth
    layer = Image.new("RGBA", (size[0] * k, size[1] * k))
    pen = ImageDraw.Draw(layer)
    ts = np.linspace(-1, 1, 60)
    upper = [((x + t * wide) * k, (y - tall / 2 + bend * t * t) * k) for t in ts]
    lower = [
        ((x + t * wide) * k, (y + tall / 2 * (1 - t**4) + bend * t * t) * k) for t in ts
    ]
    pen.polygon(upper + lower[::-1], fill=(226, 214, 170, 255))
    for t in np.linspace(-0.72, 0.72, 6):
        i = int((t + 1) / 2 * 59)
        pen.line([upper[i], lower[i]], fill=(60, 50, 30, 255), width=int(0.9 * k))
    pen.line(upper, fill=INK, width=int(2.4 * k), joint="curve")
    pen.line(lower, fill=INK, width=int(1.7 * k), joint="curve")
    return layer.resize(size, Image.Resampling.LANCZOS)


def shell_tone(tone: Callable) -> Callable:
    """The robot shells take the skin tone too. Dark ones wear charcoal plastic."""
    return recolor((0.42, 0.44, 0.5)) if tone is TONES["synth"]["dark"] else tone


DRAWN_MOODS = tuple(m for m in MOODS if m not in ("angry", "smirk"))
# Strip, height, left and top on the head canvas, chosen so the original hats sit on them.
SYNTH_HEAD = ("synth", 94, 19, 13)
MUTANT_STATES = ("mild", "average", "behemoth")
# Scale, left and top on the head canvas, then where the eyes and the mouth go on each blank head.
MUTANT_HEADS = {
    ("male", "mild"): (0.443, -1, -3, (92, 137), (89, 203)),
    ("male", "average"): (0.443, 5, -4, (80, 137), (78, 204)),
    ("male", "behemoth"): (0.4, 0, 2, (112, 137), (92, 211)),
    ("female", "mild"): (0.417, 15, 0, (73, 152), (69, 212)),
    ("female", "average"): (0.417, 18, -1, (84, 152), (81, 214)),
    ("female", "behemoth"): (0.37, 16, 11, (109, 144), (90, 220)),
}


def drawn_strip(name: str) -> Image.Image:
    path = Path(__file__).with_name("race_heads") / f"{name}.webp"
    return Image.open(path).convert("RGBA")


def gen1_head(body: Body, mood: str, tone: Callable) -> Image.Image:
    """The first synths' heads: one equally wide head per mood."""
    name, height, left, top = SYNTH_HEAD
    strip = drawn_strip(name)
    width = strip.width // len(DRAWN_MOODS)
    # Only raiders look angry or smug, so those moods rest.
    x = DRAWN_MOODS.index(mood if mood in DRAWN_MOODS else "normal") * width
    head = strip.crop((x, 0, x + width, strip.height))
    # The skull is the same shell as the body; its lamps keep their colour.
    arr = np.array(head)
    lamps = (np.ptp(arr[..., :3].astype(int), axis=-1) >= 60) & (arr[..., 3] > 0)
    plates = Image.fromarray(np.where(lamps, 255, 0).astype(np.uint8)).copy()
    # Flooding from the clear corner leaves the white middle of each lamp out of the shell.
    ImageDraw.floodfill(plates, (0, 0), 128)
    plate = np.array(plates) == 128
    arr[plate] = np.array(shell_tone(tone)(head))[plate]
    head = Image.fromarray(arr)
    size = (round(width * height / strip.height), height)
    canvas = Image.new("RGBA", apk.HEAD_CANVAS[body.sex])
    canvas.paste(head.resize(size, Image.Resampling.LANCZOS), (left, top))
    return canvas


def mutant_head(studio: Studio, body: Body, mood: str, tone: Callable) -> Image.Image:
    """A blank head per state, wearing the original game's expressions."""
    scale, left, top, *spots = MUTANT_HEADS[body.sex, body.state]
    strip = drawn_strip(f"mutant-{body.sex}")
    width = strip.width // len(MUTANT_STATES)
    x = MUTANT_STATES.index(body.state) * width
    head = strip.crop((x, 0, x + width, strip.height))
    # The heads are painted in the base tone, so other skins only need the difference.
    arr = np.array(head).astype(float)
    low, high = arr[..., :3].min(-1), arr[..., :3].max(-1)
    green = (arr[..., 1] > arr[..., 0] * 0.85) & (high > 60)
    skin = np.where(green, np.clip((high - low) / (high + 1) / 0.3, 0, 1), 0)
    swatch = Image.new("RGBA", (1, 1), (255, 255, 255, 255))
    change = np.array(tone(swatch))[0, 0, :3] / (np.array(MUTANT_SKIN) * 255)
    arr[..., :3] *= 1 + (change - 1) * skin[..., None]
    head = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    size = (round(head.width * scale), round(head.height * scale))
    canvas = Image.new("RGBA", apk.HEAD_CANVAS[body.sex])
    canvas.paste(head.resize(size, Image.Resampling.LANCZOS), (left, top))
    # Only raiders look angry or smug, so those moods rest.
    face = studio.face(
        body.sex,
        mood if mood in DRAWN_MOODS else "normal",
        nose=False,
        lipstick=False,
    )
    place = LAYOUTS[body.sex]
    middle = (np.mean(place.eyes, axis=0), place.mouth)
    split = place.mouth[1] - 11
    for (fx, fy), (hx, hy), rows in zip(
        middle, spots, ((0, split), (split, face.height)), strict=True
    ):
        layer = Image.new("RGBA", canvas.size)
        spot = (round(left + hx * scale - fx), round(top + hy * scale - fy) + rows[0])
        layer.paste(face.crop((0, rows[0], face.width, rows[1])), spot)
        canvas.alpha_composite(layer)
    return canvas


# Hair that would stick out of a hat: everything above this row of the head canvas and outside the human skull.
LOOSE_HAIR = {("female", "average"): 58, ("female", "behemoth"): 43}


def loose_hair(studio: Studio, body: Body, head: Image.Image) -> Image.Image | None:
    """The hair a super mutant's hat replaces. Adding it back gives the whole head."""
    row = LOOSE_HAIR.get((body.sex, body.state))
    if body.race != "supermutant" or row is None:
        return None
    skull = studio.head(studio.art(f"{body.sex.title()}/base_body.png"), body.sex)
    under = np.array(skull.getchannel("A").filter(ImageFilter.MinFilter(7))) > 127
    arr = np.array(head)
    arr[row:] = 0
    arr[under] = 0
    return Image.fromarray(arr)


# Shade lines on a bare limb: (start, bend, end) as (along, across) shares of it, width in pixels.
MUSCLES = {
    "upperarm": [((0.3, 0.12), (0.5, 0.5), (0.74, 0.2), 3.4)],
    "forearm": [((0.3, 0.6), (0.5, 0.36), (0.78, 0.5), 3)],
    "thigh": [],
    "shin": [],
}


def brawn(studio: Studio, sheet: Image.Image, sex: str) -> Image.Image:
    """Muscle on bare limbs in the original's one shadow tone: a rounded back edge and a line across each arm."""
    arr = np.array(sheet).astype(float)
    arr[..., :3] *= (0.74, 0.77, 0.66)
    dark = Image.fromarray(arr.astype(np.uint8))
    mask = Image.new("L", sheet.size)
    pen = ImageDraw.Draw(mask)
    for name, patch in studio.store.profiles[sex].items():
        muscles = MUSCLES.get(name.lower().removeprefix("back"))
        if muscles is None:
            continue
        # Corners in joint space run down the limb and towards its front.
        rank = np.argsort(patch.local[:, 1])
        (top_back, top_front), (low_back, _) = (
            sorted(ends, key=lambda i: patch.local[i, 0])
            for ends in (rank[:2], rank[2:])
        )
        corner = patch.uv[top_front]
        frame = np.stack(
            [patch.uv[low_back] - patch.uv[top_back], patch.uv[top_back] - corner]
        )

        def at(*share: float, corner=corner, frame=frame) -> tuple[float, float]:
            return tuple(corner + share @ frame)

        edge = [
            at(t, 0.7 - 0.13 * np.sin(2.5 * np.pi * t)) for t in np.linspace(0, 1, 50)
        ]
        pen.polygon([*edge, at(1, 1), at(0, 1)], fill=255)
        lines = [(at(*a), at(*b), at(*c), width, INK) for a, b, c, width in muscles]
        mask.paste(255, mask=stroke(sheet.size, lines).getchannel("A"))
    return Image.composite(dark, sheet, mask)


HEADS = {"ghoul": ghoul_head, "supermutant": mutant_head, "synth": synth_head}


def skin_key(body: Body) -> str:
    """Bodies that show the same skin share their rendered clothes."""
    own = f"-{body.state}" if body.state in ("feral", "gen1") else ""
    return f"{body.race}-{body.sex}{own}"


def patch_rips(clothes: Image.Image, skin: apk.Piece, studio: Studio) -> Image.Image:
    """Show skin through the holes in a sheet: covered limbs are not drawn under their clothes."""
    outside = clothes.getchannel("A").point(lambda a: 255 if a > 127 else 0)
    ImageDraw.floodfill(outside, (0, 0), 255)
    holes = outside.point(lambda v: 255 - v).filter(ImageFilter.MaxFilter(5))
    patched = Image.new("RGBA", clothes.size)
    patched.paste(apk.piece_image(skin, studio.store), mask=holes)
    patched.alpha_composite(clothes)
    return patched


def dress(studio: Studio, body: Body, tone: Callable) -> dict[int, apk.Piece]:
    """The original pieces with this race's skin in place of the human one."""
    folder, sex = body.sex.title(), body.sex
    skin = f"{folder}/base_body.png"
    feral = feral_sheet()
    flesh = apk.tint(feral, list(FERAL_FLESH))
    base = {
        "ghoul": (0.7, 0.62, 0.62) if body.state == "feral" else (0.74, 0.64, 0.63),
        "supermutant": (1, 1, 1),
        "synth": (1.02, 1.03, 1.28),
    }[body.race]
    shell = shell_tone(tone)
    paint = shell if body.state == "gen1" else tone
    swaps = {}
    skirt = ["Female/skirt_body.png"] if sex == "female" else []
    for path in (skin, *skirt, *apk.HANDS_FILES[sex]):
        original = path
        image = studio.art(path)
        if body.race == "synth" and sex == "male":
            fist = "fists" in path
            if original == skin:
                image = studio.art("Male/NickValentine_skin.png").copy()
                if body.state == "gen1":
                    image.alpha_composite(studio.art("Male/outfits/Gen1Synth.png"))
            elif body.state == "gen1":
                pose = "helmet_Hands-Closed" if fist else "Hands-Open"
                image = studio.art(f"Male/gloves/Gen1Synth_{pose}.png")
            else:
                pose = "Closed" if fist else "Open"
                image = studio.art(f"Male/hands/NickValentine_skin_Hands-{pose}.png")
        else:
            image = apk.tint(image, list(base))
        if body.race == "supermutant" and original == skin:
            image = brawn(studio, image, sex)
        swaps[original] = studio.add(original, paint(image))
    if body.race == "synth":
        for piece in studio.pieces.values():
            if piece.path in (
                "Male/outfits/Gen1Synth.png",
                "Male/outfits/Gen2Synth.png",
                "Male/gloves/Gen1Synth_Hands-Open.png",
                "Male/gloves/Gen1Synth_helmet_Hands-Closed.png",
            ):
                swaps[piece.path] = studio.add(
                    piece.path, shell(studio.art(piece.path))
                )
    pieces = {pid: swaps.get(piece.path, piece) for pid, piece in studio.pieces.items()}
    if body.outfit == "mutant":
        path = Path(__file__).with_name("race_clothes") / f"mutant-{sex}.png"
        clothes = patch_rips(Image.open(path).convert("RGBA"), swaps[skin], studio)
        piece = studio.add(
            f"{folder}/outfits/BOSCasual.png", clothes, f"{folder}/outfits/mutant.png"
        )
        pieces[piece.pid] = piece
    if body.outfit == "feral":
        # The original feral ghoul is drawn on the dweller sheet, so its rags are an outfit.
        arr, cloth = np.array(tone(flesh)), np.array(feral)
        woven = cloth[..., :3].max(-1) < 125
        arr[woven] = cloth[woven]
        rags = Image.fromarray(arr)
        for path, image in (
            ("outfits/feral", rags),
            ("gloves/feral", rags.crop((0, 0, 72, 128))),
        ):
            like = (
                "Male/outfits/raider.png"
                if "outfits" in path
                else "Male/hands/normal.png"
            )
            piece = studio.add(like, image, f"Male/{path}.png")
            pieces[piece.pid] = piece
    return pieces


def hair_path(body: Body) -> str | None:
    """The original hair of a body; the thinnest cuts stand in for a wild ghoul's last tufts."""
    if not body.hair:
        return None
    cut = {"tufts": "hair_13" if body.sex == "male" else "hair_15"}.get(
        body.hair, body.hair
    )
    return f"{body.sex.title()}/hairs/{cut}.png"


def hat_key(body: Body) -> str:
    """Bodies with the same hair share their hats."""
    return f"race-{body.sex}" + (
        f"-{body.race}-{body.hair.lower()}" if body.hair else ""
    )


def crop_head(studio: Studio, image: Image.Image, sex: str) -> Image.Image:
    """Cut a head canvas to the original head mesh."""
    face = apk.resolve_piece(
        studio.pieces, f"{sex.title()}/faces/{apk.DEFAULT_FACE}.png"
    )
    pad = (image.width - face.rect[2]) // 2
    uv = studio.store.profiles[sex]["head"].uv - (-pad, 256 - image.height + pad)
    return image.crop(
        (*np.floor(uv.min(axis=0)).astype(int), *np.ceil(uv.max(axis=0)).astype(int))
    )


def wear(
    studio: Studio, body: Body, outfit: str, pieces: dict[int, apk.Piece]
) -> tuple[dict, dict]:
    entry: dict[str, Any] = {
        "id": skin_key(body),
        "sex": body.sex,
        "outfit": f"{body.sex.title()}/outfits/{outfit.format(sex=body.sex.title())}.png",
        "skin": [1, 1, 1, 1],
        "expression": "normal",
    }
    if outfit == "feral":
        entry |= {
            "glovesOpen": "Male/gloves/feral.png",
            "glovesFist": "Male/gloves/feral.png",
        }
    recipe = apk.resolve_character(entry, pieces, studio.uniques)
    parts, meta = apk.assemble_character(recipe, pieces, studio.store, {})
    del parts["head"]
    return parts, meta


# How much thicker than a human each part of a super mutant is.
BULK = {
    "mild": {"torso": 1.14, "arm": 1.22, "hand": 1.12, "leg": 1.08},
    "average": {"torso": 1.42, "arm": 1.56, "hand": 1.28, "leg": 1.2},
    "behemoth": {"torso": 1.58, "arm": 1.78, "hand": 1.45, "leg": 1.26},
    "feral": {"torso": 0.9, "arm": 0.84, "leg": 0.88},
}
# Head size, how far each shoulder moves out and overall height, against a human's.
BUILD = {
    "mild": {"head": 0.96, "shoulder": 3, "height": 1.0},
    "average": {"head": 0.95, "shoulder": 11, "height": 1.05},
    "behemoth": {"head": 0.99, "shoulder": 17, "height": 1.12},
}
# The female rig is far slimmer, so the same factors would leave her looking human.
FEMALE_BULK = {"torso": 1.16, "arm": 1.36, "hand": 1.2, "leg": 1.08}


def bulk(body: Body, parts: dict) -> dict[str, float]:
    if body.state not in BULK:
        return {}
    groups = {
        "torso": "torso",
        "pelvis": "leg",
        "arm": "arm",
        "hand": "hand",
        "fist": "hand",
        "thigh": "leg",
        "shin": "leg",
        "foot": "leg",
    }
    found = {}
    for part in parts:
        group = next((g for word, g in groups.items() if word in part.lower()), None)
        if group in BULK[body.state] and not (
            body.state == "feral" and "foot" in part.lower()
        ):
            extra = (
                FEMALE_BULK[group]
                if body.sex == "female" and body.state in BUILD
                else 1
            )
            found[part] = round(BULK[body.state][group] * extra, 3)
    return found


# Forked workers inherit the opened game bundle here; it cannot be sent to them.
opened: list[Studio] = []


def draw_race(config: dict, race: str, tone: str) -> tuple[dict, dict]:
    """Every head, worn outfit and skin-bearing piece of clothing of one race in one skin tone."""
    studio = opened[0]
    outfits = {
        "male": list(config["outfits"]),
        "female": [*config["outfits"], *config["femaleOutfits"]],
    }
    recolour = TONES[race][tone]
    members = {name: body for name, body in bodies().items() if body.race == race}
    characters: dict[str, dict] = {}
    groups: dict[str, dict[str, Image.Image]] = {}
    plain: dict[tuple[str, str], tuple[dict, dict]] = {}
    for sex in {body.sex for body in members.values()}:
        # Clothes as an ordinary dweller wears them, to spot the parts that show no skin.
        entry = next(c for c in config["characters"] if c["id"] == DONORS[sex])
        for outfit in outfits[sex]:
            path = f"{sex.title()}/outfits/{outfit.format(sex=sex.title())}.png"
            recipe = apk.resolve_character(
                {**entry, "outfit": path}, studio.pieces, studio.uniques
            )
            plain[sex, outfit] = apk.assemble_character(
                recipe, studio.pieces, studio.store, studio.cache
            )
    for name, body in members.items():
        pieces = dress(studio, body, recolour)
        parts, meta = wear(studio, body, body.outfit, pieces)
        groups[name] = parts
        drawn = {m: HEADS[race](studio, body, m, recolour) for m in MOODS}
        hair = loose_hair(studio, body, drawn["normal"])
        if hair:
            for head in drawn.values():
                head.paste(
                    (0, 0, 0, 0),
                    mask=hair.getchannel("A").point(lambda a: 255 * (a > 0)),
                )
            drawn["none"] = hair
        heads = {m: crop_head(studio, head, body.sex) for m, head in drawn.items()}
        if path := hair_path(body):
            hair = studio.art(path)
            heads["none"] = crop_head(
                studio, apk.tint(hair, list(body.hair_color)), body.sex
            )
        groups[f"{name}-faces"] = heads
        characters[name] = {
            "name": name.replace("-", " ").capitalize(),
            "sex": body.sex,
            "skin": skin_key(body),
            "hats": hat_key(body),
            "bulk": bulk(body, parts),
            **({"build": BUILD[body.state]} if body.state in BUILD else {}),
            "bindings": meta["bindings"],
        }
        if f"{skin_key(body)}-{outfits['male'][0]}" in groups:
            continue
        for outfit in outfits[body.sex]:
            clothes, info = wear(studio, body, outfit, pieces)
            human, original = plain[body.sex, outfit]
            for part, binding in info["bindings"].items():
                if part != "head" and binding["xy"] != original["bindings"][part]["xy"]:
                    raise ValueError(
                        f"{name} {outfit}: {part} does not fit the shared rig"
                    )
            groups[f"{skin_key(body)}-{outfit}"] = {
                part: image
                for part, image in clothes.items()
                if image.tobytes() != human[part].tobytes()
            }
    return characters, groups


def draw_hats(config: dict) -> dict[str, dict[str, Image.Image]]:
    """Every hat over every head of race hair, clipped the way the game does it."""
    studio = opened[0]
    hats: dict[str, dict[str, Image.Image]] = {}
    for key, body in {hat_key(body): body for body in bodies().values()}.items():
        sex, folder = body.sex, body.sex.title()
        bald = {"id": key, "sex": sex, "outfit": f"{folder}/outfits/raider.png"}
        if path := hair_path(body):
            bald |= {"hair": path, "hairColor": [*body.hair_color, 1]}
        worn = {
            k: {**bald, "outfit": f"{folder}/outfits/{k}.png"}
            for k in config["outfitHeadwear"]
        }
        worn |= {
            k: {**bald, "helmet": f"{folder}/helmets/{k.format(sex=folder)}.png"}
            for k in config["headwear"]
        }
        hats[f"{key}-faces"] = {}
        for hat, entry in worn.items():
            recipe = apk.resolve_character(entry, studio.pieces, studio.uniques)
            image, _ = apk.build_head(
                recipe, studio.pieces, studio.store, studio.cache, "headwear"
            )
            hats[f"{key}-faces"][hat] = crop_head(studio, image, sex)
    return hats


def save(page: Image.Image, path: Path) -> None:
    page.save(path, quality=80, alpha_quality=100, method=6)
    print(f"{path.name} {page.size} {path.stat().st_size / 1e3:.0f} kB")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path.home()
        / "Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    parser.add_argument("--out", type=Path, default=ASSETS / "rigby")
    args = parser.parse_args()
    opened.append(Studio(args.bundle))
    config = json.loads(Path(__file__).with_name("dweller_characters.json").read_text())
    characters: dict[str, dict] = {}
    options: dict[str, dict] = {}
    with ProcessPoolExecutor(5, mp_context=multiprocessing.get_context("fork")) as pool:
        jobs = {
            (race, tone): pool.submit(draw_race, config, race, tone)
            for race, tones in TONES.items()
            for tone in tones
        }
        hats = pool.submit(draw_hats, config)
        saves = []
        rects: dict[str, dict] = {}
        drawn = {key: job.result() for key, job in jobs.items()}
        for (race, tone), (found, groups) in drawn.items():
            if not tone:
                # Every tone reuses the first layout, so the game only swaps the picture.
                recolors = [
                    parts for (kin, _), (_, parts) in drawn.items() if kin == race
                ]
                atlas, rects = apk.pack_atlas(groups, max_width=2048, recolors=recolors)
                options[f"race-{race}.webp"] = {
                    group: rect for group, rect in rects.items() if rect
                }
                characters |= found
            page = Image.new("RGBA", atlas.size)
            for group, parts in groups.items():
                for part, image in parts.items():
                    if part in rects[group]:
                        page.paste(image, tuple(rects[group][part][:2]))
            saves.append(
                pool.submit(
                    save,
                    page,
                    args.out / f"race-{race}{'-' if tone else ''}{tone}.webp",
                )
            )
        atlas, options["race-hats.webp"] = apk.pack_atlas(hats.result(), max_width=1024)
        saves.append(pool.submit(save, atlas, args.out / "race-hats.webp"))
        for job in saves:
            job.result()
    (args.out / "races.json").write_text(
        json.dumps(
            {"characters": characters, "options": options}, separators=(",", ":")
        )
        + "\n"
    )
    print(f"{len(characters)} bodies")


if __name__ == "__main__":
    main()
