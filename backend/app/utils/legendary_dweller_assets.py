"""Legendary dweller image URL resolution."""

import json
from functools import lru_cache
from io import BytesIO
from pathlib import Path

from PIL import Image

from app.utils.dweller_assets import HAIR_DYES

LEGENDARY_DWELLER_IMAGE_FILES = {
    "76 overseer": "FOS_Dw_76_Overseer.png",
    "abraham washington": "FOS_Dw_Abraham_Washington.png",
    "allistair tenpenny": "FOS_Dw_Allistair_Tenpenny.png",
    "amata": "FOS_Dw_Amata.png",
    "augustus autumn": "FOS_Dw_Augustus_Autumn.png",
    "betty": "FOS_Dw_Betty.png",
    "bittercup": "FOS_Dw_Bittercup.png",
    "butch": "FOS_Dw_Butch.png",
    "chet": "FOS_Dw_Chet.png",
    "colonel autumn": "FOS_Dw_Augustus_Autumn.png",
    "confessor cromwell": "FOS_Dw_Confessor_Cromwell.png",
    "conrad kellogg": "FOS_Dw_Conrad_Kellogg.png",
    "cooper howard": "FOS_Dw_Cooper_Howard.png",
    "desdemona": "FOS_Dw_Desdemona.png",
    "dr. henry": "FOS_Dw_Dr_Henry.png",
    "dr. li": "FOS_Dw_Madison_Li.png",
    "ed the ghoul": "FOS_Dw_Ed_the_Ghoul.png",
    "elder lyons": "FOS_Dw_Owyn_Lyons.png",
    "eulogy jones": "FOS_Dw_Eulogy_Jones.png",
    "hank": "FOS_Dw_Hank.png",
    "harkness": "FOS_Dw_Harkness.png",
    "james": "FOS_Dw_James.png",
    "jericho": "FOS_Dw_Jericho.png",
    "legate": "FOS_Dw_Legate.png",
    "liam binet": "FOS_Dw_Liam_Binet.png",
    "luc the human": "FOS_Dw_Luc_the_Human.png",
    "lucas simms": "FOS_Dw_Lucas_Simms.png",
    "lucy maclean": "FOS_Dw_Lucy_MacLean.png",
    "ma june": "FOS_Dw_Ma_June.png",
    "madison li": "FOS_Dw_Madison_Li.png",
    "maximus": "FOS_Dw_Maximus.png",
    "moira brown": "FOS_Dw_Moira_Brown.png",
    "moldaver": "FOS_Dw_Moldaver.png",
    "mr. burke": "FOS_Dw_Mr_Burke.png",
    "mr. house": "FOS_Dw_Mr_House.png",
    "nick valentine": "FOS_Dw_Nick_Valentine.png",
    "norm": "FOS_Dw_Norm.png",
    "old longfellow": "FOS_Dw_Old_Longfellow.png",
    "owyn lyons": "FOS_Dw_Owyn_Lyons.png",
    "paladin": "FOS_Dw_Paladin.png",
    "paladin danse": "FOS_Dw_Paladin_Danse.png",
    "piper": "FOS_Dw_Piper.png",
    "preston garvey": "FOS_Dw_Preston_Garvey.png",
    "regs": "FOS_Dw_Regs.png",
    "sarah lyons": "FOS_Dw_Sarah_Lyons.png",
    "scribe rothchild": "FOS_Dw_Scribe_Rothchild.png",
    "scribe valdez": "FOS_Dw_Scribe_Valdez.png",
    "snake oil salesman": "FOS_Dw_Snake_Oil_Salesman.png",
    "snip snip": "FOS_Dw_Snip_Snip.png",
    "star paladin cross": "FOS_Dw_Star_Paladin_Cross.png",
    "stephanie": "FOS_Dw_Stephanie.png",
    "the ghoul": "FOS_Dw_The_Ghoul.png",
    "three dog": "FOS_Dw_Three_Dog.png",
    "wilzig": "FOS_Dw_Wilzig.png",
}

_IMAGE_DIR = Path(__file__).parent.parent / "static" / "legendary_dweller_images"
_TINTS: dict[str, list[int]] = json.loads((_IMAGE_DIR / "tints.json").read_text())
_FALLBACK_IMAGE_FILE = "FOS_Dw_Legendary_Red.png"


def get_legendary_dweller_image_url(name: str | None) -> str | None:
    """Return a legendary dweller portrait, with a generic legendary fallback."""
    filename = LEGENDARY_DWELLER_IMAGE_FILES.get(name.strip().casefold()) if name else None
    filename = filename or _FALLBACK_IMAGE_FILE
    return f"/static/legendary_dweller_images/{filename}" if (_IMAGE_DIR / filename).exists() else None


def _portrait_sets() -> dict[str, dict[str, str]]:
    sets = {}
    for filename in LEGENDARY_DWELLER_IMAGE_FILES.values():
        variants = {dye: f"{dye}/{Path(filename).stem}.webp" for dye in HAIR_DYES}
        variants["original"] = filename
        if all((_IMAGE_DIR / path).is_file() for path in variants.values()):
            for cut in ("spikes", "mohawk", "flat", "bearded"):
                path = f"{cut}/{Path(filename).stem}.webp"
                if (_IMAGE_DIR / path).is_file():
                    variants[cut] = path
            if (_IMAGE_DIR / "masks" / filename).is_file():
                variants.update({shade: f"{shade}/{filename}" for shade in _TINTS})
            urls = {key: f"/static/legendary_dweller_images/{path}" for key, path in variants.items()}
            sets.update(dict.fromkeys(urls.values(), urls))
    return sets


_PORTRAIT_SETS = _portrait_sets()


def legendary_hair_portrait(url: str | None, color: str, cut: str | None, *, tint: bool = False) -> str | None:
    """Only switch between known variants of the same curated portrait."""
    variants = _PORTRAIT_SETS.get(url or "")
    if not variants:
        return None
    if tint:
        return variants.get(color) if color in _TINTS and cut in (None, "none") else None
    if cut and cut != "none":
        return variants.get(cut)
    if cut is None and color not in HAIR_DYES and url not in (variants["original"], *(variants[d] for d in HAIR_DYES)):
        return url
    return variants[color] if color in HAIR_DYES else variants["original"]


_TINT_PATHS = {
    variants[shade].removeprefix("/static/"): (shade, Path(variants["original"]).name)
    for variants in _PORTRAIT_SETS.values()
    for shade in _TINTS
    if shade in variants
}


def is_tinted_portrait(path: str) -> bool:
    return path in _TINT_PATHS


@lru_cache(maxsize=32)
def tinted_portrait(path: str) -> bytes:
    """Color only masked hair pixels. Paths must be exact catalog matches."""
    shade, filename = _TINT_PATHS[path]
    with Image.open(_IMAGE_DIR / filename) as source, Image.open(_IMAGE_DIR / "masks" / filename) as mask:
        base = source.convert("RGBA")
        light = mask.getchannel("R")
        channels = [light.point([min(255, round(i * channel / 160)) for i in range(256)]) for channel in _TINTS[shade]]
        hair = Image.merge("RGBA", (*channels, base.getchannel("A")))
        base.paste(hair, mask=mask.getchannel("A"))
        output = BytesIO()
        base.save(output, "PNG")
        return output.getvalue()
