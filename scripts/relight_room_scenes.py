#!/usr/bin/env python3
"""Bring the original lighting back to the extracted APK room scenes.

The lightmap tint formula was not recovered, so extraction renders every room in neutral light.
The wiki sprites the game already ships carry the real mood. This copies only their broad colour
and brightness onto the sharper scenes; detail, alpha and the floor baseline stay untouched.
Run once, right after ``extract_room_art.py`` has written fresh scenes::

    uv run --no-project --with numpy --with pillow --with scipy python scripts/relight_room_scenes.py
"""

from __future__ import annotations

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "frontend/public/assets/room-scenes/apk"
sys.path.insert(0, str(ROOT / "backend"))

from app.utils.room_assets import ROOM_NAME_TO_ASSET_KEY, get_room_image_url

GAMMA = 2.2
STRENGTH = 0.9
# Brightness follows the lamps closely. Hue spreads much wider, so a prop that stands elsewhere in
# the sprite leaves no coloured stain.
BRIGHTNESS_BLUR = 0.09
HUE_BLUR = 0.245
FLOOR = 0.004
LUMA = np.array([0.2126, 0.7152, 0.0722])
CATALOG_NAMES = {name.lower(): name for name in ROOM_NAME_TO_ASSET_KEY}


def _blur(image: np.ndarray, sigma: float) -> np.ndarray:
    return np.stack(
        [gaussian_filter(image[..., c], sigma, mode="nearest") for c in range(3)], -1
    )


def _reference(room: str, tier: int, size: int, shape: tuple[int, int]) -> np.ndarray:
    """The sprite for this footprint, cropped to its art and stretched over the scene."""
    url = get_room_image_url(CATALOG_NAMES[room.lower()], tier, size)
    if url is None:
        raise FileNotFoundError(f"No sprite for {room} tier {tier} size {size}")
    sprite = Image.open(ROOT / "backend/app" / url.lstrip("/")).convert("RGBA")
    sprite = sprite.crop(sprite.getbbox())
    sprite = Image.alpha_composite(
        Image.new("RGBA", sprite.size, (0, 0, 0, 255)), sprite
    )
    return (
        np.asarray(sprite.resize(shape, Image.Resampling.LANCZOS), float)[..., :3] / 255
    ) ** GAMMA


def relight(job: tuple[str, int, int, str]) -> None:
    room, tier, size, file = job
    path = ROOT / "frontend/public" / file.lstrip("/")
    with Image.open(path) as image:
        scene = np.asarray(image.convert("RGBA"), float) / 255
    height, width = scene.shape[:2]
    flat = scene[..., :3] ** GAMMA
    lit = _reference(room, tier, size, (width, height))

    hue = (_blur(lit, height * HUE_BLUR) + FLOOR) / (
        _blur(flat, height * HUE_BLUR) + FLOOR
    )
    hue /= (hue @ LUMA)[..., None]
    brightness = (_blur(lit, height * BRIGHTNESS_BLUR) @ LUMA + FLOOR) / (
        _blur(flat, height * BRIGHTNESS_BLUR) @ LUMA + FLOOR
    )
    gain = np.clip(hue * brightness[..., None], 0.15, 4) ** STRENGTH
    colour = np.clip(flat * gain, 0, 1) ** (1 / GAMMA)
    pixels = np.concatenate([colour, scene[..., 3:]], -1) * 255 + 0.5
    Image.fromarray(pixels.astype("uint8")).save(path, quality=88, method=6)


def main() -> None:
    manifest = json.loads((PACK / "manifest.json").read_text(encoding="utf-8"))
    jobs = [
        (room["room"], asset["tier"], asset["size"], asset["file"])
        for room in manifest["rooms"]
        for asset in room["assets"]
    ]
    with ProcessPoolExecutor() as pool:
        list(pool.map(relight, jobs))
    print(f"{len(jobs)} scenes relit")


if __name__ == "__main__":
    main()
