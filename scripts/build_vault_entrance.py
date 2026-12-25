#!/usr/bin/env python3
"""Compose the strip outside the vault door from the original wasteland textures.

Writes ``entrance.webp`` (a 612x400 scene, the size and floor line of a three-unit room)
plus ``entrance-rock.webp`` (the stony edge under it) and ``entrance-cavern.webp`` (the rock below that). Example::

    uv run --no-project --with UnityPy --with pillow python scripts/build_vault_entrance.py
"""

from pathlib import Path

import UnityPy
from PIL import Image, ImageEnhance

BUNDLE = (
    Path.home() / "Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d"
)
OUT = Path(__file__).parent.parent / "frontend/public/assets/room-scenes"
WIDTH, HEIGHT = 612, 400
GROUND = 56  # the floor line rooms use (row 371) falls inside the cracked ground


def main() -> None:
    names = {
        "TEX_wasteland_sky",
        "TEX_wasteland_ground",
        "TEX_cavern_border",
        "TEX_cavern",
    }
    art: dict[str, Image.Image] = {}
    for obj in UnityPy.load(str(BUNDLE)).objects:
        if obj.type.name == "Texture2D":
            texture = obj.read()
            if texture.m_Name in names and texture.m_Name not in art:
                art[texture.m_Name] = texture.image.convert("RGB")

    sky = art["TEX_wasteland_sky"].resize((800, HEIGHT), Image.Resampling.LANCZOS)
    scene = sky.crop((800 - WIDTH, 0, 800, HEIGHT))
    ground = art["TEX_wasteland_ground"].resize(
        (GROUND * 3, GROUND), Image.Resampling.LANCZOS
    )
    ground = ImageEnhance.Brightness(ground).enhance(0.82)
    for x in range(0, WIDTH, ground.width):
        scene.paste(ground, (x, HEIGHT - GROUND))
    scene.save(OUT / "entrance.webp", quality=84, method=6)

    # The stony edge is drawn once under the ground; plain cavern repeats below it.
    for texture, name in (
        ("TEX_cavern_border", "entrance-rock"),
        ("TEX_cavern", "entrance-cavern"),
    ):
        art[texture].save(OUT / f"{name}.webp", quality=80, method=6)


if __name__ == "__main__":
    main()
