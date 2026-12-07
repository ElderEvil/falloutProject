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


# asset -> (palette size, grain radius in px, noise strength) for the finishing pass.
#
# Two steps, because a generated repaint is not flat the way the game's art is: it
# shades every plate with a gradient band, which reads as gloss/highlight rather than
# cel shading. Median-cut to a small palette with dithering off collapses those
# gradients into flat hard-edged regions; the noise map then gives the flat result a
# mottled irradiated surface instead of clean lacquer. Palette size 0 disables the
# pass for an asset.
FINISH: dict[str, tuple[int, float, float]] = {
    "glowing-radroach": (7, 1.2, 0.42),
}


def noise_map(size: tuple[int, int], grain: float, seed: int) -> Image.Image:
    """Two-octave Gaussian value noise: coarse mottling plus fine grain.

    `random` is seeded before each effect_noise call, since Pillow draws the field
    from the module-level generator — without it every run would texture differently.
    """
    random.seed(seed)
    coarse_scale = max(4, int(grain * 6))
    width, height = max(2, size[0] // coarse_scale), max(2, size[1] // coarse_scale)
    coarse = Image.effect_noise((width, height), 128).resize(size, Image.Resampling.BICUBIC)
    random.seed(seed + 1)
    fine = Image.effect_noise(size, 110).filter(ImageFilter.GaussianBlur(grain))
    return Image.blend(coarse, fine, 0.55)


def flatten_plates(body: Image.Image, colors: int) -> Image.Image:
    """Collapse gradient shading into flat regions: palette quantization, no dither."""
    flat = body.convert("RGB").quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out = flat.convert("RGBA")
    out.putalpha(body.getchannel("A"))
    return out


def apply_noise(body: Image.Image, asset: str, grain: float, strength: float) -> Image.Image:
    """Modulate a finished asset with a noise map, preserving alpha."""
    noise = noise_map(body.size, grain, seed=sum(asset.encode()))
    lut = [max(0, min(255, round(255 * (1 + (value / 255 - 0.5) * strength)))) for value in range(256)]
    textured = ImageChops.multiply(body.convert("RGB"), noise.point(lut).convert("RGB"))
    textured.putalpha(body.getchannel("A"))
    return textured


def finish_asset(body: Image.Image, asset: str) -> Image.Image:
    """Flatten the shading, then texture it — the finishing pass for generated art."""
    colors, grain, strength = FINISH.get(asset, (0, 0.0, 0.0))
    if colors <= 0:
        return body
    return apply_noise(flatten_plates(body, colors), asset, grain, strength)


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


def finish_existing(asset: str) -> None:
    """Apply the finishing pass in place to an already-assembled asset."""
    path = ASSEMBLED / f"{asset}.webp"
    body = Image.open(path).convert("RGBA")
    finished = finish_asset(body, asset)
    finished.save(path, "WEBP", quality=90, method=6)
    print(f"finished {path.name} ({path.stat().st_size} bytes, {finished.size[0]}x{finished.size[1]})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("creatures", nargs="*", default=sorted(EYES), help="creature keys (default: all)")
    parser.add_argument(
        "--force",
        action="store_true",
        help="overwrite assets listed in GENERATED_ELSEWHERE with the derived stand-in",
    )
    parser.add_argument(
        "--finish",
        action="store_true",
        help="apply the finishing pass (flatten + noise) in place to the named assembled assets",
    )
    arguments = parser.parse_args()

    if arguments.finish:
        for asset in arguments.creatures or sorted(FINISH):
            finish_existing(asset)
        return

    for creature in arguments.creatures:
        if creature not in EYES:
            parser.error(f"no eye points recorded for {creature!r}; add them to EYES first")
        target = ASSEMBLED / f"{OUTPUT_STEMS[creature]}.webp"
        if target.stem in GENERATED_ELSEWHERE and not arguments.force:
            print(f"skipping {target.name}: shipped art is a generated repaint (use --force for the stand-in)")
            continue
        build(creature, ASSEMBLED / f"{creature}.webp", target)


if __name__ == "__main__":
    main()
