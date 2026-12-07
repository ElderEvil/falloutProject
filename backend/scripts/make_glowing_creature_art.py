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
import random

from PIL import Image, ImageChops, ImageFilter, ImageOps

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

# Assets whose shipped artwork is a generated repaint rather than this pass. The
# script can still build a stand-in for them, but only when asked explicitly, so a
# routine run never replaces better art with a derivation.
GENERATED_ELSEWHERE = frozenset({"glowing-radroach"})

# creature -> output file stem. The glowing ghoul is a distinct enemy key, so its
# derivation does not simply prefix its source sprite's name.
OUTPUT_STEMS: dict[str, str] = {"feral-ghoul": "glowing-ghoul", "radroach": "glowing-radroach"}

# creature -> eye lights as (x, y, core radius, halo radius), in source pixels.
# The feral ghoul's two sockets were found as the dark blobs inside its head;
# the radroach has one large eye on the left of its carapace.
EYES: dict[str, tuple[tuple[int, int, int, int], ...]] = {
    "feral-ghoul": ((350, 216, 9, 26), (445, 208, 9, 26)),
    "radroach": ((517, 422, 11, 32),),
}

# creature -> (top, bottom) blend weights toward SHADOW, where 1.0 keeps the
# emission colour. The feral ghoul sprite carries its own shading so it needs
# none; the radroach art is nearly flat, and the in-game glowing radroach is
# strongly shaded from a lit back down to a deep green belly.
SHADING: dict[str, tuple[float, float]] = {
    "feral-ghoul": (1.0, 1.0),
    "radroach": (1.0, 0.45),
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


# asset -> (blotch cell size in px, strength as a fraction of full range).
#
# The mottling wants to read as large patches of discoloured carapace, not as fine
# grain: grain at sprite scale disappears when the sprite is drawn at a few hundred
# pixels, while 200 px cells survive the downscale as visible blotches. The field is
# cut into three flat tone steps, so the patches have hard edges instead of fading
# in like cloud shadow.
TEXTURE: dict[str, tuple[int, float]] = {
    "glowing-radroach": (200, 0.35),
}


def blotch_bands(size: tuple[int, int], cell: int, seed: int, steps: int = 3) -> Image.Image:
    """Large mottled patches as flat tone bands: each pixel carries its band index, 0..steps-1.

    The grid is filled from a seeded `random.Random`, not `Image.effect_noise`: that
    helper draws from C-level state that Python's seed cannot reach, so it returns a
    different field on every run and the pass would not be reproducible.
    """
    rng = random.Random(seed)
    width, height = max(2, size[0] // cell), max(2, size[1] // cell)
    grid = Image.new("L", (width, height))
    grid.putdata([max(0, min(255, int(128 + rng.gauss(0, 70)))) for _ in range(width * height)])
    field = grid.resize(size, Image.Resampling.BICUBIC)

    # Cut the bands at the field's own quantiles: a fixed 0..255 split leaves the top band
    # empty whenever the noise happens to sit low, and an empty band is a missing tone.
    histogram = field.histogram()
    total = size[0] * size[1]
    edges: list[int] = []
    seen = 0
    for value, count in enumerate(histogram):
        seen += count
        while len(edges) < steps - 1 and seen >= total * (len(edges) + 1) / steps:
            if edges and value <= edges[-1]:
                break
            edges.append(value)

    def band(value: int) -> int:
        return min(sum(1 for edge in edges if value >= edge), steps - 1)

    return field.point([band(value) for value in range(256)])


def apply_noise(body: Image.Image, asset: str) -> Image.Image:
    """Darken the low band and lighten the high band of the blotch field, preserving alpha.

    A multiplier cannot brighten past the 255 clamp, so a tone above 1.0 lands on the
    same value as the neutral band and the step disappears. Signed offsets make all
    three tones distinct instead.
    """
    cell, strength = TEXTURE.get(asset, (0, 0.0))
    if strength <= 0:
        return body

    bands = blotch_bands(body.size, cell, seed=sum(asset.encode()))
    base = body.convert("RGB")
    dark_lut = [max(0, round(value * (1 - strength))) for value in range(256)]
    light_lut = [min(255, round(value + (255 - value) * strength)) for value in range(256)]
    darkened = base.point(dark_lut * 3)  # RGB needs one 256-entry table per channel
    brightened = base.point(light_lut * 3)
    dark_mask = bands.point([255 if index == 0 else 0 for index in range(256)])
    light_mask = bands.point([255 if index >= 2 else 0 for index in range(256)])

    textured = Image.composite(brightened, base, light_mask)
    textured = Image.composite(darkened, textured, dark_mask)
    textured.putalpha(body.getchannel("A"))
    return textured


def _rim_alpha(value: int) -> int:
    return min(255, int(value * 0.9))


def shade(body: Image.Image, creature: str) -> Image.Image:
    """Blend a bottom-heavy shadow green into the body, keeping alpha intact.

    Blending toward the shadow colour rather than multiplying by a grey keeps the
    dark areas saturated, which is how the in-game sprite shades.
    """
    top, bottom = SHADING[creature]
    if (top, bottom) == (1.0, 1.0):
        return body

    gradient = Image.linear_gradient("L").resize(body.size, Image.Resampling.BILINEAR)
    lut = [max(0, min(255, round(255 * (top + (bottom - top) * value / 255)))) for value in range(256)]
    mask = gradient.point(lut)
    darkest = Image.new("RGB", body.size, SHADOW)

    lit = Image.composite(body.convert("RGB"), darkest, mask)

    # Darken a soft band just inside the silhouette: the in-game sprite separates
    # its plates from the glow with a deep green rim rather than a bright edge.
    rim = ImageChops.subtract(body.getchannel("A"), body.getchannel("A").filter(ImageFilter.GaussianBlur(9)))
    lit = Image.composite(darkest, lit, rim.point(_rim_alpha))

    lit.putalpha(body.getchannel("A"))
    return lit


def glow_layer(
    alpha: Image.Image, size: tuple[int, int], radius: int, colour: tuple[int, int, int], strength: float
) -> Image.Image:
    # Blur on the padded canvas: blurring at source size and pasting afterwards cuts
    # the bloom off at the sprite's own edge, where the silhouette reaches the border.
    padded = Image.new("L", size, 0)
    padded.paste(alpha, (PAD, PAD))
    bloom = padded.filter(ImageFilter.GaussianBlur(radius)).point(lambda v: int(v * strength))

    layer = Image.new("RGBA", size, (*colour, 0))
    layer.putalpha(bloom)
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
    green = shade(green, creature)

    body = Image.new("RGBA", size, (0, 0, 0, 0))
    body.alpha_composite(green, (PAD, PAD))
    body = apply_noise(body, OUTPUT_STEMS[creature])

    eyes = eyes_layer(size, EYES[creature])
    eye_bloom = Image.new("RGBA", size, (*EYE_HALO, 0))
    eye_bloom.putalpha(eyes.getchannel("A").filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.9)))

    out = Image.new("RGBA", size, (0, 0, 0, 0))
    for layer in (
        glow_layer(alpha, size, radius=36, colour=BLOOM_COLOUR, strength=0.5),
        glow_layer(alpha, size, radius=5, colour=RIM_COLOUR, strength=0.9),
        body,
        eye_bloom,
        eyes,
    ):
        out = Image.alpha_composite(out, layer)

    target.parent.mkdir(parents=True, exist_ok=True)
    out.save(target, "WEBP", quality=90, method=6)
    print(f"wrote {target.name} ({target.stat().st_size} bytes, {out.size[0]}x{out.size[1]}) from {source.name}")


def texture_asset(asset: str) -> None:
    """Apply the noise map in place to an already-assembled asset."""
    path = ASSEMBLED / f"{asset}.webp"
    body = Image.open(path).convert("RGBA")
    textured = apply_noise(body, asset)
    textured.save(path, "WEBP", quality=90, method=6)
    print(f"textured {path.name} ({path.stat().st_size} bytes, {textured.size[0]}x{textured.size[1]})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "creatures",
        nargs="*",
        help="creature keys to build, or assembled asset names with --texture (default: all)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="overwrite assets listed in GENERATED_ELSEWHERE with the derived stand-in",
    )
    parser.add_argument(
        "--texture",
        action="store_true",
        help="apply the noise map in place to the named assembled assets instead of building them",
    )
    arguments = parser.parse_args()

    if arguments.texture:
        for asset in arguments.creatures or sorted(TEXTURE):
            if asset not in TEXTURE:
                parser.error(f"no texture settings for {asset!r}; add them to TEXTURE first")
            texture_asset(asset)
        return

    for creature in arguments.creatures or sorted(EYES):
        if creature not in EYES:
            parser.error(f"no eye points recorded for {creature!r}; add them to EYES first")
        target = ASSEMBLED / f"{OUTPUT_STEMS[creature]}.webp"
        if target.stem in GENERATED_ELSEWHERE and not arguments.force:
            print(f"skipping {target.name}: shipped art is a generated repaint (use --force for the stand-in)")
            continue
        build(creature, ASSEMBLED / f"{creature}.webp", target)


if __name__ == "__main__":
    main()
