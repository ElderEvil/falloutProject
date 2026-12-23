#!/usr/bin/env python3
# /// script
# dependencies = ["pillow>=11", "numpy>=2", "scipy>=1.13"]
# ///
"""Pack the ghoul, super mutant and synth layers into rig atlases that play the original dweller clips.

Reads ``scripts/race_rigs/joints.json`` and ``scripts/race_rigs/layers/<body>/<piece>.png`` (layers registered to
the 300x600 portrait) and writes ``race-<race>.webp`` plus ``races.json`` beside the dweller atlases::

    uv run scripts/build_race_rigs.py

Every limb is turned to hang straight down from its joint, as in ``characters.json``. Legs take the human length so
the authored strides still meet the floor. Shoulders, neck and arms keep the portrait's own proportions; the runtime
adds those differences ("fit") to the resting pose, which every clip moves relative to.
"""

from __future__ import annotations

import argparse
import json
import math
from concurrent.futures import ProcessPoolExecutor
from itertools import repeat
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial import ConvexHull

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts/race_rigs"
ASSETS = ROOT / "frontend/packages/rigby2d/assets"
WIDTH = 2048
# The joint a limb hangs from and the joint it points at. A hand follows its forearm.
LIMBS = {
    "upperArm": ("shoulder", "elbow", "frontArm"),
    "forearm": ("elbow", "wrist", "frontForearm"),
    "thigh": ("hip", "knee", "frontThigh"),
    "shin": ("knee", "ankle", "frontShin"),
}
BONES = {
    "torso": "Chest",
    "pelvis": "Root",
    "head": "Head",
    "extras": "L_Skirt",
    "backExtras": "R_Skirt",
}


def back(name: str) -> str:
    return "back" + name[0].upper() + name[1:]


def rotated(
    image: Image.Image, origin: np.ndarray, angle: float
) -> tuple[Image.Image, np.ndarray]:
    """Turn a layer about a joint; return its trimmed pixels and the joint's position in them."""
    left, top, right, bottom = image.getbbox() or (0, 0, 1, 1)
    corners = [
        (x - origin[0], y - origin[1]) for x in (left, right) for y in (top, bottom)
    ]
    size = 2 * math.ceil(max(math.hypot(x, y) for x, y in corners)) + 8
    canvas = Image.new("RGBA", (size, size))
    canvas.paste(
        image.crop((left, top, right, bottom)),
        (round(size / 2 - origin[0]) + left, round(size / 2 - origin[1]) + top),
    )
    # Premultiply so transparent pixels never bleed a light rim into the outline.
    pixels = np.asarray(canvas).astype(np.float32)
    pixels[..., :3] *= pixels[..., 3:] / 255
    channels = [
        Image.fromarray(pixels[..., i]).rotate(angle, Image.Resampling.BICUBIC)
        for i in range(4)
    ]
    pixels = np.stack([np.asarray(c) for c in channels], axis=-1).clip(0, 255)
    alpha = pixels[..., 3:]
    pixels[..., :3] = np.where(
        alpha > 0, pixels[..., :3] * 255 / np.maximum(alpha, 1), 0
    ).clip(0, 255)
    turned = Image.fromarray(pixels.round().astype(np.uint8), "RGBA")
    box = turned.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
    if box is None:
        raise ValueError("empty layer")
    return turned.crop(box), np.array([size / 2 - box[0], size / 2 - box[1]])


def sole_angle(image: Image.Image) -> float:
    """Degrees that lay a foot's sole flat: its longest downward-facing hull edge becomes horizontal."""
    ys, xs = np.nonzero(np.asarray(image.getchannel("A")) > 128)
    points = np.stack([xs, ys], axis=1).astype(float)
    hull = points[ConvexHull(points).vertices]
    best, angle = 0.0, 0.0
    centre = hull.mean(axis=0)
    for a, b in zip(hull, np.roll(hull, -1, axis=0), strict=True):
        if a[0] > b[0]:
            a, b = b, a
        dx, dy = b - a
        slope = math.degrees(math.atan2(dy, dx))
        if (
            (a[1] + b[1]) / 2 > centre[1]
            and abs(slope) < 60
            and math.hypot(dx, dy) > best
        ):
            best, angle = math.hypot(dx, dy), slope
    return angle


def build_body(name: str, joints: dict, motion: dict) -> dict:
    race, *rest = name.split("-")
    female = "female" in rest
    human = motion["w" if female else "m"]
    idle = {
        bone: (track[0][0], track[1][0])
        for bone, track in human["clips"]["idle"].items()
    }
    lengths = human["lengths"]
    at = {
        key: np.array(value, float) for key, value in joints.items() if key != "floor"
    }
    folder = SOURCE / "layers" / name

    def span(a: str, b: str) -> float:
        return float(np.linalg.norm(at[a] - at[b]))

    ankle = 0.156 if female else 0.137
    legs = [
        span("hip", "knee") + span("knee", "ankle"),
        span("backHip", "backKnee") + span("backKnee", "backAnkle"),
    ]
    sole = joints["floor"] - max(at["ankle"][1], at["backAnkle"][1])
    human_leg = (
        sum(
            lengths[bone]
            for bone in ("frontThigh", "frontShin", "backThigh", "backShin")
        )
        / 2
    )
    unit = (sum(legs) / 2 + sole) / (human_leg + ankle)
    hip_drop = -(idle["frontThigh"][1] + idle["backThigh"][1]) / 2
    pelvis = (at["hip"] + at["backHip"]) / 2 - [0, hip_drop * unit]

    def local(point: np.ndarray) -> np.ndarray:
        return (point - pelvis) * [1, -1] / unit

    box = Image.open(folder / "pelvis.png").convert("RGBA").getchannel("A").getbbox()
    girth = min(1.3, max(0.8, (box[2] - box[0]) / unit / 0.63))

    # Joint offsets from the human resting pose, in resting pelvis heights.
    neck = local(at["neck"])
    chest = np.array(idle["torso"]) + [0, neck[1] - idle["torso"][1] - idle["head"][1]]
    fit = {
        "torso": (chest - idle["torso"]).tolist(),
        "head": (neck - chest - idle["head"]).tolist(),
    }
    fit["head"][1] = 0
    own = dict(lengths)
    for side, prefix in (("front", str), ("back", back)):
        fit[side + "Arm"] = (
            local(at[prefix("shoulder")]) - chest - idle[side + "Arm"]
        ).tolist()
        # The portraits stand mid-stride with their hips crossed, so spread the human stance by pelvis width.
        fit[side + "Thigh"] = [idle[side + "Thigh"][0] * (girth - 1), 0]
        for limb, (a, b, bone) in LIMBS.items():
            if limb in ("thigh", "shin"):
                continue
            key = side + bone.removeprefix("front")
            own[key] = span(prefix(a), prefix(b)) / unit
            fit[side + ("Forearm" if limb == "upperArm" else "Hand")] = [
                0,
                lengths[key] - own[key],
            ]

    images, bindings = {}, {}

    def add(
        piece: str,
        bone: str,
        origin: np.ndarray,
        angle: float,
        length: float = 0,
        shift: float = 0,
    ) -> None:
        path = folder / f"{piece}.png"
        if not path.exists():
            return
        image, joint = rotated(Image.open(path).convert("RGBA"), origin, angle)
        scale = length or unit
        left, right = -joint[0] / unit, (image.width - joint[0]) / unit
        top, bottom = (
            joint[1] / scale + shift,
            -(image.height - joint[1]) / scale + shift,
        )
        images[piece] = image
        bindings[piece] = {
            "bone": bone,
            "xy": [
                round(float(v), 4)
                for v in (left, bottom, left, top, right, top, right, bottom)
            ],
            "uv": [0, 1, 0, 0, 1, 0, 1, 1],
        }

    torso_origin = pelvis
    add("torso", "Chest", torso_origin, 0)
    add("pelvis", "Root", torso_origin, 0)
    add("head", "Head", at["neck"], 0)
    for piece in ("extras", "backExtras"):
        add(piece, BONES[piece], torso_origin, 0)
    for side, prefix in (("L", str), ("R", back)):
        for limb, (a, b, _) in LIMBS.items():
            dx, dy = at[prefix(b)] - at[prefix(a)]
            hang = -math.degrees(math.atan2(dx, dy))
            add(
                prefix(limb),
                f"{side}_{limb}",
                at[prefix(a)],
                hang,
                span(prefix(a), prefix(b)),
            )
            if limb == "forearm":
                for hand in ("hand", "fist"):
                    add(prefix(hand), f"{side}_Hand", at[prefix("wrist")], hang)
        foot = prefix("foot")
        turn = sole_angle(Image.open(folder / f"{foot}.png").convert("RGBA"))
        image, joint = rotated(
            Image.open(folder / f"{foot}.png").convert("RGBA"),
            at[prefix("ankle")],
            turn,
        )
        # Boots differ in height. The sole always sits where the human ankle expects the floor.
        add(
            foot,
            f"{side}_Ankle",
            at[prefix("ankle")],
            turn,
            shift=(image.height - joint[1]) / unit - ankle,
        )
        left, bottom, _, top, right = (bindings[foot]["xy"][i] for i in (0, 1, 2, 3, 4))
        ys, xs = np.nonzero(np.asarray(image.getchannel("A")) > 128)
        points = np.stack([xs, ys], axis=1).astype(float)
        hull = points[ConvexHull(points).vertices]
        bindings[foot]["outline"] = [
            [
                round(left + x / image.width * (right - left), 4),
                round(top + (y + 1) / image.height * (bottom - top), 4),
            ]
            for x, y in hull.tolist()
        ]

    offsets = {**human["offsets"], "torso": chest.tolist()}
    crown = neck[1] + bindings["head"]["xy"][3] + 1
    return {
        # The game keeps Gen 3 synths human, so only the lab loads their sheet.
        "page": "race-synth-gen3.webp" if "gen3" in rest else f"race-{race}.webp",
        "sex": "female" if female else "male",
        "crown": round(float(crown), 4),
        "fit": {
            bone: [round(float(v), 4) for v in value] for bone, value in fit.items()
        },
        "lengths": {bone: round(float(value), 4) for bone, value in own.items()},
        "offsets": offsets,
        "bindings": bindings,
        "images": images,
    }


def pack(bodies: dict[str, dict], out: Path) -> None:
    for page in sorted({body["page"] for body in bodies.values()}):
        entries = sorted(
            (
                (body, piece, image)
                for body in bodies.values()
                if body["page"] == page
                for piece, image in body["images"].items()
            ),
            key=lambda entry: -entry[2].height,
        )
        x = y = row = 0
        for body, piece, image in entries:
            if x + image.width > WIDTH:
                x, y, row = 0, y + row + 2, 0
            body.setdefault("parts", {})[piece] = [x, y, image.width, image.height]
            x, row = x + image.width + 2, max(row, image.height)
        sheet = Image.new("RGBA", (WIDTH, y + row))
        for body, piece, image in entries:
            sheet.paste(image, tuple(body["parts"][piece][:2]))
        sheet.save(out / page, quality=82, alpha_quality=100, method=6)
        print(f"{page} {sheet.size} {(out / page).stat().st_size / 1e6:.2f} MB")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--out", type=Path, default=ASSETS / "rigby")
    args = parser.parse_args()
    joints = json.loads((SOURCE / "joints.json").read_text())
    motion = json.loads((ASSETS / "legendary/avatarMotion.json").read_text())
    names = sorted(joints)
    with ProcessPoolExecutor() as pool:
        built = pool.map(
            build_body, names, (joints[name] for name in names), repeat(motion)
        )
        bodies = dict(zip(names, built, strict=True))
    pack(bodies, args.out)
    for body in bodies.values():
        del body["images"]
    (args.out / "races.json").write_text(
        json.dumps(bodies, separators=(",", ":")) + "\n"
    )
    print(f"{len(bodies)} bodies")


if __name__ == "__main__":
    main()
