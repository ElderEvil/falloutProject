#!/usr/bin/env python3
"""Derive glowing variants of the assembled creature artwork.

The Glowing One in Fallout Shelter is luminous all over rather than merely
tinted, so this is an emission pass on the existing creature cutout: luminance
is remapped onto a green ramp, a rim glow and a wide bloom are composited
behind the silhouette, and light is painted into the eyes. The silhouette is
deliberately unchanged so a glowing creature reads as the same monster that has
been sitting in the Glow, not as a new species.

Pillow only, no numpy: the backend venv ships Pillow but not numpy, and a build
script should not add a dependency to the app image.

Run from the backend directory:

    .venv/bin/python scripts/make_glowing_creature_art.py                 # every creature below
    .venv/bin/python scripts/make_glowing_creature_art.py feral-ghoul     # one of them

Re-run after any change to a source sprite. Eye positions are in that sprite's
pixel space and need re-measuring if the sprite is replaced.
"""

from __future__ import annotations

import argparse
import pathlib

from PIL import Image, ImageFilter, ImageOps

ASSEMBLED = pathlib.Path(__file__).resolve().parents[1] / "app/static/creature_images/assembled"

PAD = 70  # room for the bloom outside the sprite bounds

# Green ramp: deep shadow, vivid emission, pale hot core.
SHADOW = (24, 120, 30)
EMISSION = (52, 225, 62)
CORE = (185, 255, 185)
OUTLINE = (8, 18, 10)

BLOOM_COLOUR = (55, 245, 70)
RIM_COLOUR = (140, 255, 150)
EYE_CORE = (235, 255, 235)
EYE_HALO = (120, 255, 130)

OUTLINE_CUTOFF = 0.06  # luminance below this is treated as line art

# creature -> output file stem. The glowing ghoul is a distinct enemy key, so its
# derivation does not simply prefix its source sprite's name.
OUTPUT_STEMS: dict[str, str] = {"feral-ghoul": "glowing-ghoul", "radroach": "glowing-radroach"}

# creature -> eye lights as (x, y, core radius, halo radius), in source pixels.
# The feral ghoul's two sockets were found as the dark blobs inside its head;
# the radroach has one large eye on the left of its carapace.
EYES: dict[str, tuple[tuple[int, int, int, int], ...]] = {
    "feral-ghoul": ((350, 216, 9, 26), (445, 208, 9, 26)),
    "radroach": ((517, 422, 16, 44),),
}


def _lerp(a: tuple[int, ...], b: tuple[int, ...], t: float) -> tuple[float, ...]:
    return tuple(x + (y - x) * t for x, y in zip(a, b, strict=True))


def green_ramp_lut() -> list[int]:
    """256-entry RGB lookup mapping luminance onto the green ramp."""
    channels: list[list[int]] = [[], [], []]
    for value in range(256):
        level = value / 255.0
        if level < OUTLINE_CUTOFF:
            rgb = OUTLINE
        else:
            t = ((level - OUTLINE_CUTOFF) / 0.88) ** 0.70
            rgb = _lerp(SHADOW, EMISSION, t / 0.45) if t < 0.45 else _lerp(EMISSION, CORE, (t - 0.45) / 0.55)
        for channel, number in zip(channels, rgb, strict=True):
            channel.append(round(number))
    lut: list[int] = []
    for channel in channels:
        lut.extend(channel)
    return lut


def radial(radius: int, colour: tuple[int, int, int], peak_alpha: int, falloff: float = 1.0) -> Image.Image:
    """A soft radial dot, brightest in the centre, `radius` pixels out."""
    diameter = radius * 2 + 1
    # Image.radial_gradient is black at the centre, white at the edge.
    gradient = Image.radial_gradient("L").resize((diameter, diameter), Image.Resampling.BICUBIC)

    def to_alpha(value: int) -> int:
        return int(((255 - value) / 255.0) ** falloff * peak_alpha)

    dot = Image.new("RGBA", (diameter, diameter), (*colour, 0))
    dot.putalpha(gradient.point(to_alpha))
    return dot


def glow_layer(
    alpha: Image.Image, size: tuple[int, int], radius: int, colour: tuple[int, int, int], strength: float
) -> Image.Image:
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    patch = Image.new("RGBA", alpha.size, (*colour, 0))
    patch.putalpha(alpha.filter(ImageFilter.GaussianBlur(radius)).point(lambda v: int(v * strength)))
    layer.paste(patch, (PAD, PAD), patch)
    return layer


def eyes_layer(size: tuple[int, int], eyes: tuple[tuple[int, int, int, int], ...]) -> Image.Image:
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    for ex, ey, core_radius, halo_radius in eyes:
        centre = (ex + PAD, ey + PAD)
        for radius, colour, peak, falloff in (
            (halo_radius, EYE_HALO, 191, 2.0),
            (core_radius, EYE_CORE, 255, 1.0),
        ):
            dot = radial(radius, colour, peak, falloff)
            layer.alpha_composite(dot, (centre[0] - radius, centre[1] - radius))
    return layer


def build(creature: str, source: pathlib.Path, target: pathlib.Path) -> None:
    base = Image.open(source).convert("RGBA")
    size = (base.width + PAD * 2, base.height + PAD * 2)
    alpha = base.getchannel("A")

    green = ImageOps.grayscale(base.convert("RGB")).point(green_ramp_lut(), "RGB")
    green.putalpha(alpha)

    body = Image.new("RGBA", size, (0, 0, 0, 0))
    body.paste(green, (PAD, PAD), green)

    eyes = eyes_layer(size, EYES[creature])
    eye_bloom = Image.new("RGBA", size, (*EYE_HALO, 0))
    eye_bloom.putalpha(eyes.getchannel("A").filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.9)))

    out = Image.new("RGBA", size, (0, 0, 0, 0))
    for layer in (
        glow_layer(alpha, size, radius=36, colour=BLOOM_COLOUR, strength=1.0),
        glow_layer(alpha, size, radius=5, colour=RIM_COLOUR, strength=0.9),
        body,
        eye_bloom,
        eyes,
    ):
        out = Image.alpha_composite(out, layer)

    target.parent.mkdir(parents=True, exist_ok=True)
    out.save(target, "WEBP", quality=90, method=6)
    print(f"wrote {target.name} ({target.stat().st_size} bytes, {out.size[0]}x{out.size[1]}) from {source.name}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("creatures", nargs="*", default=sorted(EYES), help="creature keys (default: all)")
    arguments = parser.parse_args()

    for creature in arguments.creatures:
        if creature not in EYES:
            parser.error(f"no eye points recorded for {creature!r}; add them to EYES first")
        build(creature, ASSEMBLED / f"{creature}.webp", ASSEMBLED / f"{OUTPUT_STEMS[creature]}.webp")


if __name__ == "__main__":
    main()
