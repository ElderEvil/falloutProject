#!/usr/bin/env python3
r"""Extract the original Fallout Shelter APK quest-place plates.

The six named ``Quest_*`` textures in ``resources.assets`` are 283x160 transparent
RGBA place illustrations. Each one is extracted losslessly to WebP, together with
the public pack manifest and the compact frontend lookup index. The place slugs
map explicitly to the APK texture names; nothing is inferred from a filename.

Example::

    uv run --with UnityPy --with pillow --with numpy python \
        scripts/extract_quest_places.py \
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
        --out frontend/public/assets/quest-places
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_room_art import DEFAULT_BUNDLE, ApkBundle

ROOT = SCRIPT_DIR.parent
DEFAULT_OUT = ROOT / "frontend/public/assets/quest-places"
DEFAULT_INDEX = ROOT / "frontend/src/modules/progression/models/questPlacePlates.json"
ASSET_PREFIX = "/assets/quest-places"
PLATE_WIDTH = 283
PLATE_HEIGHT = 160
SOURCE = "Fallout Shelter 2.8.0 Android APK resources.assets quest-place textures"

# Explicit place mapping: slug -> authored label, alt text and original APK texture.
QUEST_PLACES: dict[str, dict[str, str]] = {
    "red-rocket": {
        "label": "Red Rocket",
        "alt": "Red Rocket truck stop sign and rocket",
        "texture": "Quest_RedRocket",
    },
    "robco": {
        "label": "RobCo",
        "alt": "RobCo factory wrapped in pipes and machinery",
        "texture": "Quest_RobCo",
    },
    "bos": {
        "label": "Brotherhood of Steel",
        "alt": "Brotherhood of Steel building and watchtower",
        "texture": "Quest_BOS",
    },
    "abandoned-house": {
        "label": "Abandoned House",
        "alt": "Weathered abandoned house with a broken porch",
        "texture": "Quest_AbandonedHouse",
    },
    "marketplace": {
        "label": "Marketplace",
        "alt": "Marketplace storefronts and market stalls",
        "texture": "Quest_MarketPlace",
    },
    "vault": {
        "label": "Vault",
        "alt": "Vault door set into a rocky hillside",
        "texture": "Quest_Vault",
    },
}


def load_texture(bundle: ApkBundle, name: str) -> Any:
    """Return one named Texture2D image from the bundle."""
    files = sorted(bundle.files, key=lambda file_name: file_name != "resources.assets")
    for fname in files:
        sf = bundle.files[fname]
        if not hasattr(sf, "objects"):
            continue
        for obj in sf.objects.values():
            if obj.type.name != "Texture2D":
                continue
            data = obj.read(check_read=False)
            if getattr(data, "m_Name", None) == name:
                return data.image.convert("RGBA")
    raise RuntimeError(f"texture {name} not found in the APK bundle")


def main() -> None:
    """Extract every mapped quest-place texture and write the lookup files."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--index", type=Path, default=DEFAULT_INDEX)
    args = parser.parse_args()

    bundle = ApkBundle(args.bundle)
    args.out.mkdir(parents=True, exist_ok=True)
    manifest_places: dict[str, dict[str, Any]] = {}
    index_places: dict[str, dict[str, Any]] = {}
    for slug, spec in QUEST_PLACES.items():
        image = load_texture(bundle, spec["texture"])
        if image.size != (PLATE_WIDTH, PLATE_HEIGHT):
            raise RuntimeError(
                f"{spec['texture']} is {image.size}, expected {(PLATE_WIDTH, PLATE_HEIGHT)}"
            )
        image.save(args.out / f"{slug}.webp", "WEBP", lossless=True, method=6)
        manifest_places[slug] = {
            "label": spec["label"],
            "alt": spec["alt"],
            "source_texture": spec["texture"],
            "file": f"{ASSET_PREFIX}/{slug}.webp",
            "width": PLATE_WIDTH,
            "height": PLATE_HEIGHT,
        }
        index_places[slug] = {
            "id": slug,
            "label": spec["label"],
            "alt": spec["alt"],
            "sourceTexture": spec["texture"],
            "image": f"{ASSET_PREFIX}/{slug}.webp",
            "width": PLATE_WIDTH,
            "height": PLATE_HEIGHT,
        }

    live = {f"{slug}.webp" for slug in QUEST_PLACES}
    for stale in args.out.glob("*.webp"):
        if stale.name not in live:
            stale.unlink()

    manifest = {
        "version": 1,
        "source": SOURCE,
        "generated_by": "scripts/extract_quest_places.py",
        "places": manifest_places,
    }
    (args.out / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    args.index.parent.mkdir(parents=True, exist_ok=True)
    args.index.write_text(
        json.dumps(
            {"source": SOURCE, "places": index_places}, indent=2, ensure_ascii=False
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"{len(manifest_places)} quest-place plates -> {args.out} and {args.index}")


if __name__ == "__main__":
    main()
