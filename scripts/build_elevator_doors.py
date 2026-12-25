#!/usr/bin/env python3
"""Render the APK elevator's door clip as one strip of frames for the vault grid.

The game keeps the shaft, the door halves and their open clip apart. This poses the doors along
the clip, lights every frame like the sprite the grid used before and crops to the shaft::

    uv run --no-project --with UnityPy --with pillow --with numpy --with scipy \
        python scripts/build_elevator_doors.py
"""

import argparse
import json
import sys
import zlib
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import extract_room_art as art

OUT = ROOT / "frontend/public/assets/room-scenes/elevator-doors.webp"
META = ROOT / "frontend/src/modules/rooms/models/elevatorDoors.json"
SCENE = ("level253", "MSH_Elevator_Room_optimized")
CLIPS = "sharedassets253.assets"
FRAMES = 9
GAMMA = 2.2
# The sprite shows this same shaft, so its light can follow the lamp and the door glow closely.
LIGHT_BLUR = 0.035
SPRITE_TOP = 0.14  # the sprite cuts off this much of the shaft's height above its lamp
SPRITE = ROOT / "backend/app/static/room_images/FOS Elevator icon.png"
SPRITE_SHAFT = (67, 4, 130, 110)  # the lit shaft between the sprite's dark walls
WIDTH = 612


def _clip(bundle: Any, name: str) -> Any:
    for obj in bundle.files[CLIPS].objects.values():
        if obj.type.name == "AnimationClip":
            clip = obj.read(check_read=False)
            if clip.m_Name == name:
                return clip
    raise RuntimeError(f"no animation clip {name} in {CLIPS}")


def _open_pose(bundle: Any, clip: Any) -> dict[str, dict[str, np.ndarray]]:
    """Where the clip leaves each door half, keyed by its mesh name."""
    names = {}
    for obj in bundle.files[SCENE[0]].objects.values():
        if obj.type.name == "GameObject":
            name = obj.read().m_Name
            names[zlib.crc32(name.encode())] = name
    pose: dict[str, dict[str, np.ndarray]] = {}
    for index, binding in enumerate(clip.m_ClipBindingConstant.genericBindings):
        channel = {1: "position", 3: "scale"}.get(binding.attribute)
        if channel:
            deltas = clip.m_MuscleClip.m_ValueArrayDelta[index * 3 : index * 3 + 3]
            pose.setdefault(names[binding.path], {})[channel] = np.array(
                [float(delta.m_Stop) for delta in deltas]
            )
    return pose


def _render(
    bundle: Any, pose: dict[str, dict[str, np.ndarray]], share: float
) -> np.ndarray:
    renderables = art.clean_renderables("elevator", bundle.load_room(*SCENE))
    for item in renderables:
        target = pose.get(str(item.get("gname", "")))
        if target:
            scale = 1 + (target.get("scale", np.ones(3)) - 1) * share
            item["verts"] = item["verts"] * scale + target.get("position", 0) * share
    art.apply_lightmap_shading(renderables)
    x = art.ROOM_CAMERA_OFFSET_X.get("elevator", art.CAMERA_POSITION[0])
    image = art.render_scene(
        renderables,
        WIDTH,
        art.SCENE_HEIGHT,
        (x, *art.CAMERA_POSITION[1:]),
        art.CAMERA_PITCH_DEG,
        art.CAMERA_VFOV_DEG,
        art.ROOM_EXPOSURE.get("elevator", 1.0),
    )
    return np.asarray(image.convert("RGBA"), float) / 255


def main() -> None:
    """Write the strip and the timing the client plays it with."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=art.DEFAULT_BUNDLE)
    bundle = art.ApkBundle(parser.parse_args().bundle)
    opening = _clip(bundle, "ANI_Elevator_Open")
    pose = _open_pose(bundle, opening)
    frames = [_render(bundle, pose, i / (FRAMES - 1)) for i in range(FRAMES)]

    closed = frames[0]
    solid = closed[..., 3] > 0.9
    rows = np.flatnonzero(solid.mean(1) > 0.2)
    columns = np.flatnonzero(solid[rows[0] : rows[-1]].mean(0) > 0.9)
    window = np.s_[rows[0] : rows[-1] + 1, columns[0] : columns[-1] + 1]
    flat = closed[window][..., :3] ** GAMMA
    height, width = flat.shape[:2]
    top = round(height * SPRITE_TOP)
    shaft = Image.open(SPRITE).convert("RGB").crop(SPRITE_SHAFT)
    lamp = np.asarray(shaft.resize((width, height - top)), float) / 255
    lamp = np.pad(lamp, ((top, 0), (0, 0), (0, 0)), mode="edge") ** GAMMA
    sigma = (height * LIGHT_BLUR,) * 2 + (0,)
    gain = (gaussian_filter(lamp, sigma) + 0.004) / (
        gaussian_filter(flat, sigma) + 0.004
    )
    gain = np.clip(gain * 1.25, 0.05, 6)
    lit = []
    for frame in frames:
        view = frame[window]
        colour = np.clip(view[..., :3] ** GAMMA * gain, 0, 1) ** (1 / GAMMA)
        lit.append(colour * view[..., 3:])
    strip = Image.fromarray((np.concatenate(lit, 1) * 255 + 0.5).astype("uint8"))
    strip.save(OUT, quality=86, method=6)
    timing = {
        "strip": f"/{OUT.relative_to(ROOT / 'frontend/public').as_posix()}",
        "frames": FRAMES,
        "openMs": round(opening.m_MuscleClip.m_StopTime * 1000),
        "closeMs": round(
            _clip(bundle, "ANI_Elevator_Close").m_MuscleClip.m_StopTime * 1000
        ),
    }
    META.write_text(json.dumps(timing, indent=2) + "\n", encoding="utf-8")
    print(strip.size, timing)


if __name__ == "__main__":
    main()
