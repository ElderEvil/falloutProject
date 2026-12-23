"""The export script turns a chunk recipe into the viewer's fixture format."""

import base64
import sys
from dataclasses import replace
from pathlib import Path

from terrain_atlas import generator

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
import export_terrain_prototype as export


def test_a_grown_world_exports_in_map_coordinates_and_resumes_from_cache(tmp_path: Path) -> None:
    blueprint = replace(generator.load_blueprint(), width=96, height=96)
    recipe = ["-1,0", "3,1:red-mesas"]
    export.build_grown_fixture(blueprint, recipe[:1], tmp_path)
    grown = export.build_grown_fixture(blueprint, recipe, tmp_path)
    assert grown == export.build_grown_fixture(blueprint, recipe)
    assert len(list(tmp_path.iterdir())) == 3

    assert (grown["width"], grown["origin"], grown["expansions"]) == (160, [-33.333, 0.0], recipe)
    assert len(base64.b64decode(grown["elevation"])) == 160 * 160
    assert len(grown["chunks"]) == 11
    home = next(place for place in grown["places"] if place["home"])
    authored = next(place for place in blueprint.places if place.home)
    assert abs(home["x"] - authored.x - 100 / 3) < 2
    assert all(0 <= value <= grown["size"] for place in grown["places"] for value in (place["x"], place["y"]))
