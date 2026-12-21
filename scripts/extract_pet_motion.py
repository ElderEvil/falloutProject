"""Build the dev motion lab's cat and dog rigs from the supplied Unity bundle.

uv run --with UnityPy --with numpy --with pillow python scripts/extract_pet_motion.py
"""

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from build_dweller_assets import MeshHandler, load_bundle
from extract_fallout_dweller_motion import eval_keys, extract_curves, q_rotate
from PIL import Image

FPS = 30
OUT = Path("frontend/src/modules/dwellers/dev/assets/pets")


def finite_curves(clip: Any) -> dict[str, Any]:
    """Keep non-finite Unity tangents from propagating through Hermite interpolation."""
    curves = extract_curves(clip)
    for channels in curves.values():
        for _, frames in channels.values():
            frames[:] = [
                (
                    time,
                    *(
                        tuple(v if math.isfinite(v) else 0.0 for v in vector)
                        for vector in vectors
                    ),
                )
                for time, *vectors in frames
                if math.isfinite(time)
            ]
    return curves


def sample(
    clip: Any, bones: list[dict], scale: float, facing: int
) -> tuple[dict, list[int]]:
    curves = {path.split("/")[-1]: c for path, c in finite_curves(clip).items()}
    frames = round(
        FPS
        * max(
            keys[-1][0] for channels in curves.values() for _, keys in channels.values()
        )
    )
    tracks = []
    # Unity rigs can reflect an axis by turning 180 degrees out of plane.
    # Bake the sign into each local basis so Rigby only needs planar rotations.
    signs = {"root": facing}
    for bone in bones:
        channels = curves[bone["name"]]
        parent = signs[bone["parent"]]
        # The cat prefab faces left. Reflect the entire pose at its root.
        mirror = facing if bone["parent"] == "root" else 1
        x, y, angles = [], [], []
        for i in range(frames + 1):
            pos = eval_keys(channels["pos"][1], i / FPS, False)
            rot = eval_keys(channels["rot"][1], i / FPS, True)
            axis = q_rotate(rot, (1.0, 0.0, 0.0))
            signs[bone["name"]] = parent * (
                1 if q_rotate(rot, (0.0, 0.0, 1.0))[2] > 0 else -1
            )
            x.append(round(pos[0] * scale * mirror, 3))
            y.append(round(pos[1] * scale * parent * mirror, 3))
            angles.append(math.atan2(axis[1] * parent * mirror, axis[0] * mirror))
        angle = np.degrees(np.unwrap(angles)).round(3).tolist()
        tracks.append([v[:1] if min(v) == max(v) else v for v in (x, y, angle)])
    return {"source": clip.m_Name, "frames": frames, "tracks": tracks}, [
        signs[b["name"]] for b in bones
    ]


def build(renderer: Any, clips: dict, species: str) -> dict:
    mesh = renderer.m_Mesh.read()
    data = MeshHandler(mesh)
    data.process()
    if data.m_Vertices is None or data.m_BoneIndices is None or data.m_UV0 is None:
        raise ValueError(f"Missing mesh data for {species}")
    joints = [ref.read() for ref in renderer.m_Bones]
    names = {
        ref.path_id: joint.m_GameObject.read().m_Name
        for ref, joint in zip(renderer.m_Bones, joints, strict=True)
    }
    bones = [
        {"name": name, "parent": names.get(joint.m_Father.path_id, "root")}
        for name, joint in zip(names.values(), joints, strict=True)
    ]
    scale = 100 if species == "cat" else 230
    prefix = "ANI_Cat_" if species == "cat" else "Dog_"
    motions = {}
    signs = []
    for name, clip in sorted(clips.items()):
        if not name.startswith(prefix) or "PetCarrier" in name:
            continue
        key = (
            name.removeprefix(prefix)
            .replace("_FloppyEars", "")
            .replace("Idle_", "Idle")
        )
        if "FloppyEars" in name:
            key += "_floppy"
        motions[key], basis = sample(clip, bones, scale, -1 if species == "cat" else 1)
        if signs and signs != basis:
            raise ValueError(f"Inconsistent joint axes in {name}")
        signs = basis
    poses = [
        np.array([[getattr(p, f"e{i}{j}") for j in range(4)] for i in range(4)])
        for p in mesh.m_BindPose
    ]
    vertices = []
    for i, point in enumerate(data.m_Vertices):
        weights = data.m_BoneWeights[i] if data.m_BoneWeights else [1.0]
        active = [
            (b, w) for b, w in zip(data.m_BoneIndices[i], weights, strict=True) if w > 0
        ]
        vertices.append(len(active))
        for bone, weight in active:
            local = poses[bone] @ [*point, 1]
            vertices.extend(
                [
                    bone + 1,
                    round(float(local[0]) * scale, 3),
                    round(float(local[1]) * scale * signs[bone], 3),
                    round(weight, 6),
                ]
            )
    uv = np.asarray(data.m_UV0)
    uv[:, 1] = 1 - uv[:, 1]
    return {
        "bones": bones,
        "clips": motions,
        "mesh": {
            "type": "mesh",
            "width": 512,
            "height": 256,
            "vertices": vertices,
            "uvs": uv.round(6).flatten().tolist(),
            "triangles": np.asarray(list(data.get_triangles())).flatten().tolist(),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path.home()
        / "Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    args = parser.parse_args()
    files = load_bundle(args.bundle).files
    objects = files["sharedassets265.assets"].objects
    clips = {}
    for file in ["sharedassets254.assets", "sharedassets265.assets"]:
        for obj in files[file].objects.values():
            if obj.type.name == "AnimationClip" and (obj.peek_name() or "").startswith(
                ("Dog_", "ANI_Cat_")
            ):
                clip = obj.read()
                clips[clip.m_Name] = clip
    OUT.mkdir(parents=True, exist_ok=True)
    pets = {}
    sheet = Image.new("RGBA", (1024, 2048))
    for row, species in enumerate(["Cat", "Dog"]):
        renderer = next(
            r
            for obj in objects.values()
            if obj.type.name == "SkinnedMeshRenderer"
            and (r := obj.read()).m_GameObject.read().m_Name == "MSH_" + species
        )
        pets[species.lower()] = build(renderer, clips, species.lower())
        texture = next(
            obj.read()
            for obj in files["resources.assets"].objects.values()
            if obj.type.name == "Texture2D" and obj.peek_name() == f"atlas_{species}_01"
        )
        sheet.paste(texture.image, (0, row * 1024))
    sheet.save(OUT / "pets.webp", lossless=True)
    (OUT / "pets.json").write_text(
        json.dumps(pets, separators=(",", ":"), allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    main()
