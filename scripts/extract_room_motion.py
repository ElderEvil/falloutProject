#!/usr/bin/env python3
"""Extract looping animated room-prop overlays from APK room prefab clips.

Each animated room scene is rendered through the same cutaway camera as
``scripts/extract_room_art.py`` at evenly spaced phases of its looping legacy
Unity clips. The frames are cropped to the animated region, relit with the same
mood pass as the static scenes, and written as looping WebP overlays:

- ``frontend/public/assets/room-scenes/apk/motion/<scene-stem>.webp``

The matching ``motion`` entry (overlay file and normalised bounding box) is
attached to each asset in ``manifest.json``; run
``scripts/build_room_scene_index.py`` afterwards to publish the lookup index.

Requires UnityPy, Pillow, NumPy and SciPy::

    uv run --with UnityPy --with pillow --with numpy --with scipy python \
        scripts/extract_room_motion.py \
        --pack frontend/public/assets/room-scenes/apk
"""

from __future__ import annotations

import argparse
import json
import multiprocessing
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import extract_room_art as room_art
import numpy as np
import relight_room_scenes as relight
from extract_fallout_dweller_motion import eval_keys
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PACK = ROOT / "frontend/public/assets/room-scenes/apk"
# The barbershop pole spins into a checkerboard: its stripes sit on low-poly faces this
# renderer cannot order, so the pole stays still.
SKIP_SLUGS = {"vault-door", "elevator", "overseers-office", "barbershop"}
DIFF_THRESHOLD = 10
PADDING = 4
_BUNDLE: room_art.ApkBundle | None = None


def clip_loop_error(clip: dict[str, Any]) -> tuple[float, float]:
    """Return the largest position/scale and rotation mismatch at loop wrap."""
    duration = float(clip["duration"])
    position_error = 0.0
    rotation_error = 0.0
    for channels in clip["tracks"].values():
        for kind, (quat, keys) in channels.items():
            if not keys:
                continue
            start = eval_keys(keys, 0.0, quat)
            end = eval_keys(keys, duration, quat)
            if kind == "rot":
                dot = abs(sum(a * b for a, b in zip(start, end, strict=True)))
                rotation_error = max(rotation_error, 2.0 * (1.0 - min(1.0, dot)))
            else:
                position_error = max(
                    position_error,
                    max(abs(a - b) for a, b in zip(start, end, strict=True)),
                )
    return position_error, rotation_error


def select_clips(
    scene: room_art.RoomScene,
    max_duration: float,
    max_position_error: float,
    max_rotation_error: float,
) -> list[dict[str, Any]]:
    """Keep clips that loop cleanly inside the agreed duration bound."""
    selected = []
    for clip in scene.clips:
        if float(clip["duration"]) > max_duration:
            continue
        position_error, rotation_error = clip_loop_error(clip)
        if position_error > max_position_error or rotation_error > max_rotation_error:
            continue
        selected.append(clip)
    return selected


def relight_gain(
    room_name: str,
    tier: int,
    size: int,
    frame: np.ndarray,
) -> np.ndarray:
    """Compute the per-pixel mood gain ``relight_room_scenes`` applies."""
    flat = (frame[..., :3].astype(np.float64) / 255.0) ** relight.GAMMA
    height, width = flat.shape[:2]
    lit = relight._reference(room_name, tier, size, (width, height))
    hue = (relight._blur(lit, height * relight.HUE_BLUR) + relight.FLOOR) / (
        relight._blur(flat, height * relight.HUE_BLUR) + relight.FLOOR
    )
    hue /= (hue @ relight.LUMA)[..., None]
    brightness = (
        relight._blur(lit, height * relight.BRIGHTNESS_BLUR) @ relight.LUMA
        + relight.FLOOR
    ) / (
        relight._blur(flat, height * relight.BRIGHTNESS_BLUR) @ relight.LUMA
        + relight.FLOOR
    )
    return np.clip(hue * brightness[..., None], 0.15, 4) ** relight.STRENGTH


def apply_gain(frame: np.ndarray, gain: np.ndarray) -> np.ndarray:
    """Apply the relight gain to one rendered RGBA frame."""
    scene = frame.astype(np.float64) / 255.0
    flat = scene[..., :3] ** relight.GAMMA
    colour = np.clip(flat * gain, 0, 1) ** (1 / relight.GAMMA)
    pixels = np.concatenate([colour, scene[..., 3:]], -1) * 255.0 + 0.5
    return np.clip(pixels, 0, 255).astype(np.uint8)


def premultiplied(frame: np.ndarray) -> np.ndarray:
    """Return RGBA with RGB weighted by alpha so hidden WebP colour is ignored."""
    values = frame.astype(np.int32)
    values[..., :3] = values[..., :3] * values[..., 3:4] // 255
    return values


def animated_bbox(
    still: np.ndarray, frames: list[np.ndarray]
) -> tuple[int, int, int, int] | None:
    """Find the union bounding box of pixels where any frame differs from the still scene.

    The still shows props in their rest pose, which the clip may never pass through: a box
    around the moving pixels alone would leave the resting prop visible beside the moving one.
    """
    height, width = still.shape[:2]
    mask = np.zeros((height, width), dtype=bool)
    rest = premultiplied(still)
    for frame in frames:
        diff = np.abs(premultiplied(frame) - rest).max(axis=2)
        mask |= diff > DIFF_THRESHOLD
    ys, xs = np.where(mask)
    if not len(xs):
        return None
    x0 = max(0, int(xs.min()) - PADDING)
    y0 = max(0, int(ys.min()) - PADDING)
    x1 = min(width, int(xs.max()) + 1 + PADDING)
    y1 = min(height, int(ys.max()) + 1 + PADDING)
    return x0, y0, x1 - x0, y1 - y0


def extract_asset(
    bundle: room_art.ApkBundle,
    pack: Path,
    camera: dict[str, Any],
    room_name: str,
    room_slug: str,
    room_camera_x: float,
    asset: dict[str, Any],
    options: dict[str, Any],
) -> dict[str, Any] | None:
    """Render and save the looping motion overlay for one room asset."""
    scene = bundle.load_room_scene(asset["source_prefab"], asset["source_root"])
    clips = select_clips(
        scene,
        max_duration=options["max_duration"],
        max_position_error=options["max_position_error"],
        max_rotation_error=options["max_rotation_error"],
    )
    if not clips:
        return None
    room_art.clean_renderables(room_slug, scene.renderables, keep_animated_origin=True)
    room_art.apply_lightmap_shading(scene.renderables)
    loop_duration = max(float(clip["duration"]) for clip in clips)
    frame_count = max(
        3, min(options["max_frames"], round(loop_duration * options["fps"]))
    )
    frame_ms = max(20, round(loop_duration * 1000.0 / frame_count))
    camera_position = (
        float(room_camera_x),
        camera["position"][1],
        camera["position"][2],
    )
    exposure = float(camera.get("room_exposure", {}).get(room_slug, 1.0))
    width = int(asset["width"])
    height = int(asset["height"])
    level = min(options["overlay_width"], width)
    render_width = level
    render_height = max(1, round(height * level / width))

    def render(renderables: list[dict[str, Any]]) -> np.ndarray:
        return np.asarray(
            room_art.render_scene(
                renderables,
                render_width,
                render_height,
                camera_position,
                float(camera["pitch_deg"]),
                float(camera["vertical_fov_deg"]),
                exposure,
            )
        )

    raw_frames = [
        render(
            scene.renderables_at(
                index * loop_duration / frame_count,
                clips=clips,
                loop_duration=loop_duration,
            )
        )
        for index in range(frame_count)
    ]
    gain = relight_gain(
        room_name, int(asset["tier"]), int(asset["size"]), raw_frames[0]
    )
    frames = [apply_gain(frame, gain) for frame in raw_frames]
    # Rendered like the published still, which leaves out props parked at the prefab origin.
    still = render(room_art.clean_renderables(room_slug, scene.renderables_at(None)))
    bbox = animated_bbox(apply_gain(still, gain), frames)
    if bbox is None:
        return None
    x0, y0, crop_width, crop_height = bbox
    for frame in frames:
        frame[frame[..., 3] == 0, :3] = 0
    motion_dir = pack / "motion"
    motion_dir.mkdir(parents=True, exist_ok=True)
    stem = Path(asset["file"]).stem
    motion_file = motion_dir / f"{stem}.webp"
    images = [
        Image.fromarray(frame[y0 : y0 + crop_height, x0 : x0 + crop_width], "RGBA")
        for frame in frames
    ]
    images[0].save(
        motion_file,
        "WEBP",
        save_all=True,
        append_images=images[1:],
        duration=frame_ms,
        loop=0,
        quality=options["quality"],
        method=4,
    )
    return {
        "file": f"{room_art.ASSET_PREFIX}/motion/{motion_file.name}",
        "x": round(x0 / render_width, 5),
        "y": round(y0 / render_height, 5),
        "width": round(crop_width / render_width, 5),
        "height": round(crop_height / render_height, 5),
        "frames": frame_count,
        "duration_ms": frame_ms * frame_count,
        "source_clips": sorted({str(clip["source"]) for clip in clips}),
        "bytes": motion_file.stat().st_size,
    }


def _run_task(task: dict[str, Any]) -> tuple[str, int, int, dict[str, Any] | None]:
    """Worker entry point rendering one manifest asset in a forked process."""
    assert _BUNDLE is not None
    motion = extract_asset(
        _BUNDLE,
        Path(task["pack"]),
        task["camera"],
        task["room_name"],
        task["room_slug"],
        task["camera_x"],
        task["asset"],
        task["options"],
    )
    return (
        task["room_slug"],
        int(task["asset"]["tier"]),
        int(task["asset"]["size"]),
        motion,
    )


def main() -> None:
    """Extract motion overlays and update the pack manifest."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=room_art.DEFAULT_BUNDLE)
    parser.add_argument("--pack", type=Path, default=DEFAULT_PACK)
    parser.add_argument("--room", action="append", default=None)
    parser.add_argument("--fps", type=float, default=8.0)
    parser.add_argument("--max-frames", type=int, default=32)
    parser.add_argument("--max-duration", type=float, default=10.0)
    parser.add_argument("--max-position-error", type=float, default=0.02)
    parser.add_argument("--max-rotation-error", type=float, default=0.01)
    parser.add_argument("--quality", type=int, default=78)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument(
        "--overlay-width",
        type=int,
        default=918,
        help="Maximum rendered overlay width in pixels (keeps wide scenes fast).",
    )
    args = parser.parse_args()

    manifest_path = args.pack / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    known = {room["slug"] for room in manifest["rooms"]}
    unknown = set(args.room or ()) - known
    if unknown:
        parser.error(f"unknown room slugs: {', '.join(sorted(unknown))}")
    camera = manifest["scene_camera"]
    options = {
        "fps": args.fps,
        "max_frames": args.max_frames,
        "max_duration": args.max_duration,
        "max_position_error": args.max_position_error,
        "max_rotation_error": args.max_rotation_error,
        "quality": args.quality,
        "overlay_width": args.overlay_width,
    }
    tasks = []
    for room in manifest["rooms"]:
        if room["slug"] in SKIP_SLUGS:
            for asset in room["assets"]:
                asset.pop("motion", None)
            continue
        if args.room is not None and room["slug"] not in args.room:
            continue
        camera_x = float(room.get("camera_x", camera["position"][0]))
        for asset in room["assets"]:
            tasks.append(
                {
                    "pack": str(args.pack),
                    "camera": camera,
                    "room_name": room["room"],
                    "room_slug": room["slug"],
                    "camera_x": camera_x,
                    "asset": asset,
                    "options": options,
                }
            )
    global _BUNDLE
    _BUNDLE = room_art.ApkBundle(args.bundle)
    workers = max(1, min(args.workers, os.cpu_count() or 1))
    if workers == 1:
        results = [_run_task(task) for task in tasks]
    else:
        context = multiprocessing.get_context("fork")
        with ProcessPoolExecutor(max_workers=workers, mp_context=context) as pool:
            results = list(pool.map(_run_task, tasks, chunksize=1))
    by_key = {
        (room["slug"], int(asset["tier"]), int(asset["size"])): asset
        for room in manifest["rooms"]
        for asset in room["assets"]
    }
    extracted = 0
    total_bytes = 0
    for slug, tier, size, motion in results:
        asset = by_key[(slug, tier, size)]
        if motion is None:
            asset.pop("motion", None)
            print(f"  {slug} t{tier} s{size}: no motion")
            continue
        asset["motion"] = motion
        extracted += 1
        total_bytes += motion["bytes"]
        print(
            f"  {slug} t{tier} s{size}: {motion['frames']}f "
            f"{motion['bytes'] // 1024} KB "
            f"box=({motion['x']:.2f},{motion['y']:.2f},"
            f"{motion['width']:.2f},{motion['height']:.2f})"
        )
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    motion_dir = args.pack / "motion"
    motion_dir.mkdir(parents=True, exist_ok=True)
    live = {
        Path(asset["motion"]["file"]).name
        for room in manifest["rooms"]
        for asset in room["assets"]
        if "motion" in asset
    }
    for stale in motion_dir.glob("*.webp"):
        if stale.name not in live:
            stale.unlink()
    print(
        f"{extracted} motion overlays ({total_bytes / 1024 / 1024:.1f} MB) "
        f"-> {motion_dir}"
    )


if __name__ == "__main__":
    main()
