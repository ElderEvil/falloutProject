"""Build the shared Rigby2D pet rigs and complete coat catalog from the APK.

Reads the supplied Fallout Shelter 2.8.0 Unity bundle and extracts every pet
species that has an animated rig (cat, dog, macaw, mini deathclaw, rollerbrain
and floating drone), every breed/coat piece from the PetPiece atlas metadata,
all legacy clips, and the skinned meshes.

    uv run --with UnityPy --with numpy --with pillow python scripts/extract_pet_motion.py
    cd frontend && pnpm exec vp fmt packages/rigby2d/assets/pets/pets.json packages/rigby2d/assets/pets/petLooks.json
"""

from __future__ import annotations

import argparse
import ast
import json
import math
import re
import struct
from contextlib import suppress
from pathlib import Path
from typing import Any

import numpy as np
from build_dweller_assets import MeshHandler, load_bundle, read_string, script_classes
from extract_fallout_dweller_motion import eval_keys, extract_curves, q_rotate
from PIL import Image

FPS = 30
# The authored carrier clip walks the pet to a carrier box and hides it inside for about three
# seconds. The reveal card has no box, so only the closing hop is kept, from the frame where
# the body is this close (rig units) to where it settles and the whole pet fits its canvas.
CARRIER_VISIBLE_X = 45
OUT = Path("frontend/packages/rigby2d/assets/pets")
SHEET_COLUMNS = 8
SHEET_CELL = (512, 256)
SHEET_HEIGHT = 2048

SPECIES: dict[str, dict[str, Any]] = {
    "cat": {
        "renderer": "MSH_Cat",
        "prefix": "ANI_Cat_",
        "carrier_clips": ["MSH_Cat_PetCarrier_Spawn_01"],
        "scale": 100,
        "facing": -1,
        "folder": "Cat",
    },
    "dog": {
        "renderer": "MSH_Dog",
        "prefix": "Dog_",
        "carrier_clips": [
            "Dog_PetCarrier_Spawn_01",
            "Dog_PetCarrierFloppyEars_Spawn_01",
        ],
        "scale": 230,
        "facing": 1,
        "folder": "Dog",
    },
    "macaw": {
        "renderer": "MSH_Macaw",
        "prefix": "Macaw_",
        "carrier_clips": ["Macaw_PetCarrier_Spawn_01"],
        "scale": 280,
        "facing": 1,
        "folder": "Macaw",
    },
    "mini-deathclaw": {
        "renderer": "MiniDeathClawRig:Mesh",
        "prefix": "ANI_MiniDeathclaw_",
        "carrier_clips": ["ANI_MiniDeathclaw_PetCarrier_Spawn_01"],
        "scale": 120,
        "facing": 1,
        "folder": "MiniDeathclaw",
    },
    "rollerbrain": {
        "renderer": "Rollerbrain_Rig:MSH_Rollerbrain",
        "prefix": "ANI_Rollerbrain_",
        "carrier_clips": ["ANI_Rollerbrain_PetCarrier_Spawn_01"],
        "scale": 180,
        "facing": -1,
        "folder": "Rollerbrain",
    },
    "drone": {
        "renderer": "AlienDrone_Rig:AlienDrone_Mesh",
        "prefix": "Drone_",
        "carrier_clips": ["Drone_PetCarrier_Spawn"],
        "scale": 220,
        "facing": 1,
        "folder": "FloatingDrone",
    },
}

# Readable coat names for the APK's PetPiece ids.
LABELS = {
    "Abyssinian": "Abyssinian",
    "AmericanSH": "American Shorthair",
    "Bombay": "Bombay",
    "BritishSH": "British Shorthair",
    "Burmilla": "Burmilla",
    "HavanaBrown": "Havana Brown",
    "LaPerm": "LaPerm",
    "Lykoi": "Lykoi",
    "MaineCoon": "Maine Coon",
    "Manx": "Manx",
    "Ocicat": "Ocicat",
    "Pallas": "Pallas's Cat",
    "Persian": "Persian",
    "ScottishFold": "Scottish Fold",
    "Siamese": "Siamese",
    "Somali": "Somali",
    "Sphynx": "Sphynx",
    "Toyger": "Toyger",
    "TurkishVan": "Turkish Van",
    "Akita": "Akita",
    "AustralianShepherd": "Australian Shepherd",
    "BlackLabrador": "Black Labrador",
    "BloodHound": "Bloodhound",
    "Boxer": "Boxer",
    "Brittany": "Brittany",
    "CX404": "CX404",
    "Collie": "Collie",
    "CyberDog": "CyberDog",
    "Dalmatian": "Dalmatian",
    "GoldenRetriever": "Golden Retriever",
    "Greyhound": "Greyhound",
    "Husky": "Husky",
    "Mastiff": "Mastiff",
    "Pitbull": "Pitbull",
    "Poodle": "Poodle",
    "Rottweiler": "Rottweiler",
    "SaintBernard": "St. Bernard",
    "ShorthairedPointer": "Shorthaired Pointer",
    "cattledog": "Cattle Dog",
    "doberman": "Doberman",
    "germanshepherd": "German Shepherd",
    "Hyacinth": "Hyacinth",
    "Military": "Military",
    "Scarlet": "Scarlet",
    "Alien": "Alien",
    "Default": "Default",
}

# Breeds whose source animation set uses the floppy-ear dog variants.
FLOPPY_DOGS = {
    "AustralianShepherd",
    "BlackLabrador",
    "BloodHound",
    "Boxer",
    "Brittany",
    "Collie",
    "Dalmatian",
    "GoldenRetriever",
    "Greyhound",
    "Mastiff",
    "Pitbull",
    "Poodle",
    "Rottweiler",
    "SaintBernard",
    "ShorthairedPointer",
}

# Production catalog names and old approximation aliases mapped onto APK coats.
ALIASES: dict[str, dict[str, str]] = {
    "cat": {
        "pallas cat": "Pallas",
        "stubbs": "Manx",
        "shakespeare": "Manx",
        "genius": "Manx",
        "mr pebbles": "Persian",
        "mr pebbles cat": "Persian",
    },
    "dog": {
        "belgian malinois": "germanshepherd",
        "german pointer": "ShorthairedPointer",
        "german shorthaired pointer": "ShorthairedPointer",
        "black lab": "BlackLabrador",
        "black labrador retriever": "BlackLabrador",
        "english mastiff": "Mastiff",
        "pit bull terrier": "Pitbull",
        "st bernard": "SaintBernard",
        "dogmeat": "germanshepherd",
        "dogmeat fallout 4": "germanshepherd",
        "pongo": "Dalmatian",
        "lucky": "Dalmatian",
        "australian cattle dog": "cattledog",
        "cyber dog": "CyberDog",
        "blood hound": "BloodHound",
        "doberman pinscher": "doberman",
    },
    "macaw": {
        "parrot": "Hyacinth",
        "vault tec parrot": "Hyacinth",
        "trained parrot": "Military",
        "pirate parrot": "Scarlet",
        "polly": "Military",
        "butch": "Military",
        "vinnie": "Hyacinth",
        "wanderer": "Scarlet",
        "hyacinth macaw": "Hyacinth",
        "military macaw": "Military",
        "scarlet macaw": "Scarlet",
    },
    "mini-deathclaw": {
        "baby deathclaw": "Default",
        "mini deathclaw": "Default",
        "minideathclaw": "Default",
        "deathclaw cub": "Default",
    },
    "rollerbrain": {
        "rollerbrain": "Default",
        "roller brain": "Default",
        "rollerbrain pet": "Default",
    },
    "drone": {
        "alien drone": "Alien",
        "floating drone": "Alien",
        "drone": "Alien",
        "alien floating drone": "Alien",
    },
}


def normalise_name(value: str) -> str:
    """Collapse punctuation and case for alias lookups."""
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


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


def rest_channels(joint: Any) -> dict[str, tuple[bool, list[tuple[Any, ...]]]]:
    """Synthetic constant channels for joints with no keyed animation curves."""
    pos = joint.m_LocalPosition
    rot = joint.m_LocalRotation
    zero3 = (0.0, 0.0, 0.0)
    zero4 = (0.0, 0.0, 0.0, 0.0)
    return {
        "pos": (
            False,
            [(0.0, (pos.x, pos.y, pos.z), zero3, zero3)],
        ),
        "rot": (
            True,
            [(0.0, (rot.x, rot.y, rot.z, rot.w), zero4, zero4)],
        ),
    }


def sample(
    clip: Any,
    bones: list[dict],
    scale: float,
    facing: int,
    rest: dict[str, dict[str, tuple[bool, list[tuple[Any, ...]]]]],
    fixed_signs: dict[str, int] | None = None,
    entrance: bool = False,
) -> tuple[dict, list[int]]:
    """Sample a Unity clip, or just its closing entrance, into Rigby2D bone tracks and basis signs."""
    curves = {path.split("/")[-1]: c for path, c in finite_curves(clip).items()}
    frames = round(
        FPS
        * max(
            max(keys[-1][0] for _, keys in channels.values())
            for channels in curves.values()
        )
    )
    start = 0
    if entrance and fixed_signs is not None:
        root = curves[bones[0]["name"]]
        body = root["pos"][1]
        x = [eval_keys(body, i / FPS, quat=False)[0] * scale for i in range(frames + 1)]
        start = 1 + max(
            i for i in range(frames) if abs(x[i] - x[-1]) > CARRIER_VISIBLE_X
        )
        # Some pets hop out facing the other way, turned out of plane. Reflect the whole pose so
        # they face their idle direction; a planar rotation would show them upside down.
        turn = q_rotate(
            eval_keys(root["rot"][1], frames / FPS, quat=True), (0.0, 0.0, 1.0)
        )[2]
        if (turn > 0) != (fixed_signs[bones[0]["name"]] == facing):
            facing = -facing
            fixed_signs = {**fixed_signs, "root": facing}
    tracks = []
    # Unity rigs can reflect an axis by turning 180 degrees out of plane.
    # Bake the sign into each local basis so Rigby only needs planar rotations.
    signs = {"root": facing}
    for bone in bones:
        channels = curves.get(bone["name"]) or rest[bone["name"]]
        parent = (
            fixed_signs.get(bone["parent"], facing)
            if fixed_signs is not None
            else signs[bone["parent"]]
        )
        # Source prefabs face left when facing is -1. Reflect the entire pose at its root.
        mirror = facing if bone["parent"] == "root" else 1
        x, y, angles = [], [], []
        for i in range(start, frames + 1):
            pos = eval_keys(channels["pos"][1], i / FPS, quat=False)
            rot = eval_keys(channels["rot"][1], i / FPS, quat=True)
            axis = q_rotate(rot, (1.0, 0.0, 0.0))
            if fixed_signs is not None:
                signs[bone["name"]] = fixed_signs.get(bone["name"], parent)
            else:
                signs[bone["name"]] = parent * (
                    1 if q_rotate(rot, (0.0, 0.0, 1.0))[2] > 0 else -1
                )
            x.append(round(pos[0] * scale * mirror, 3))
            y.append(round(pos[1] * scale * parent * mirror, 3))
            angles.append(math.atan2(axis[1] * parent * mirror, axis[0] * mirror))
        angle = np.degrees(np.unwrap(angles)).round(3).tolist()
        tracks.append([v[:1] if min(v) == max(v) else v for v in (x, y, angle)])
    return {"source": clip.m_Name, "frames": frames - start, "tracks": tracks}, [
        signs[b["name"]] for b in bones
    ]


CLIP_RENAMES = {
    "Stand_Ground": "Stand",
    "Walk_Ground": "Walk",
    "Idle": "Idle01",
    "Attack": "Fight_Attack",
    "Attack_01": "Fight_Attack",
    "Fight_Attack_01": "Fight_Attack",
}


def clip_key(species: str, name: str, prefix: str) -> str:
    """Normalize a species clip name into the shared rig vocabulary."""
    if "PetCarrier" in name:
        floppy = species == "dog" and "FloppyEars" in name
        return "CarrierSpawn_floppy" if floppy else "CarrierSpawn"
    key = name.removeprefix(prefix)
    if species == "dog":
        floppy = "FloppyEars" in key
        key = key.replace("_FloppyEars", "").replace("FloppyEars", "")
        key = key.replace("Idle_", "Idle")
        if floppy:
            key += "_floppy"
    else:
        key = key.replace("Idle_", "Idle")
    return CLIP_RENAMES.get(key, key)


def build(
    renderer: Any,
    clips: dict[str, Any],
    species: str,
    pieces: list[dict[str, Any]],
) -> dict:
    """Project a skinned pet mesh and all of its clips into the rig JSON."""
    config = SPECIES[species]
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
    rest = {
        name: rest_channels(joint)
        for name, joint in zip(names.values(), joints, strict=True)
    }
    prefix = config["prefix"]
    motions = {}
    signs = []
    fixed_signs: dict[str, int] | None = None
    for name, clip in sorted(clips.items()):
        if not name.startswith(prefix) and name not in config.get("carrier_clips", ()):
            continue
        key = clip_key(species, name, prefix)
        if key.startswith("CarrierSpawn"):
            if fixed_signs is None:
                raise ValueError(f"Carrier clip {name} sampled before a reference clip")
            motions[key], _ = sample(
                clip,
                bones,
                config["scale"],
                config["facing"],
                rest,
                fixed_signs,
                entrance=True,
            )
            continue
        motions[key], basis = sample(
            clip, bones, config["scale"], config["facing"], rest
        )
        if signs and signs != basis:
            raise ValueError(f"Inconsistent joint axes in {name}")
        if fixed_signs is None:
            fixed_signs = {"root": config["facing"]}
            fixed_signs.update(
                {bone["name"]: sign for bone, sign in zip(bones, basis, strict=True)}
            )
        signs = basis
    for key in [key for key in motions if key.startswith("CarrierSpawn")]:
        # Land the hop where the idle starts, so the pet does not jump between the two clips.
        idle = motions[key.replace("CarrierSpawn", "Idle01")]["tracks"][0]
        hop = motions[key]["tracks"][0]
        for axis in (0, 1):
            shift = idle[axis][0] - hop[axis][-1]
            hop[axis] = [round(v + shift, 3) for v in hop[axis]]
    if not motions:
        raise ValueError(f"No clips found for {species}")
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
                    round(float(local[0]) * config["scale"], 3),
                    round(float(local[1]) * config["scale"] * signs[bone], 3),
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
            "width": SHEET_CELL[0],
            "height": SHEET_CELL[1],
            "vertices": vertices,
            "uvs": uv.round(6).flatten().tolist(),
            "triangles": np.asarray(list(data.get_triangles())).flatten().tolist(),
        },
        "pieces": pieces,
    }


def read_pet_pieces(scripts: dict[int, str], files: Any) -> dict[str, list[dict]]:
    """Read every PetPiece sprite rect and breed label from the MonoBehaviours."""
    piece_file = files["sharedassets261.assets"]
    folders = {config["folder"]: species for species, config in SPECIES.items()}
    pieces: dict[str, list[dict]] = {species: [] for species in SPECIES}
    for obj in piece_file.objects.values():
        if obj.type.name != "MonoBehaviour":
            continue
        script_id: int | None = None
        with suppress(AttributeError, KeyError, TypeError, ValueError):
            script_id = obj.read(check_read=False).m_Script.m_PathID
        if scripts.get(script_id or 0) != "PetPiece":
            continue
        raw = obj.get_raw_data()
        name, off = read_string(raw, 28)
        path, off = read_string(raw, off)
        _, off = read_string(raw, off)  # asset hash
        folder = next((part for part in path.split("/") if part in folders), None)
        if folder is None or "placeholder" in name.lower():
            continue
        species = folders[folder]
        atlas_id = struct.unpack_from("<q", raw, off + 8)[0]
        x, y, w, h = (round(v) for v in struct.unpack_from("<4f", raw, off + 16))
        if (w, h) not in {(512, 256), (1024, 512)}:
            raise ValueError(f"Unexpected PetPiece size {name}: {w}x{h}")
        raw_id = name.split("-", 1)[-1]
        label = LABELS[raw_id]
        pieces[species].append(
            {
                "id": raw_id,
                "label": label,
                "atlas_id": atlas_id,
                "source_rect": [x, y, w, h],
            }
        )
    for items in pieces.values():
        items.sort(key=lambda piece: piece["label"].casefold())
    return pieces


def pack_pieces(
    pieces: dict[str, list[dict]], files: Any
) -> tuple[dict[str, list[dict]], dict[str, dict]]:
    """Pack every breed piece into pets.webp and build normalized alias tables."""
    resources = files["resources.assets"]
    sheet = Image.new("RGBA", (SHEET_COLUMNS * SHEET_CELL[0], SHEET_HEIGHT))
    atlases: dict[int, Image.Image] = {}
    index = 0
    looks: dict[str, dict] = {}
    for species in SPECIES:
        aliases: dict[str, int] = {}
        for coat, piece in enumerate(pieces[species]):
            atlas_id = piece["atlas_id"]
            if atlas_id not in atlases:
                atlases[atlas_id] = (
                    resources.objects[atlas_id].read().image.convert("RGBA")
                )
            atlas = atlases[atlas_id]
            x, y, w, h = piece["source_rect"]
            crop = atlas.crop((x, atlas.height - y - h, x + w, atlas.height - y))
            if crop.size != SHEET_CELL:
                crop = crop.resize(SHEET_CELL, Image.Resampling.LANCZOS)
            column = index % SHEET_COLUMNS
            row = index // SHEET_COLUMNS
            px, py = column * SHEET_CELL[0], row * SHEET_CELL[1]
            sheet.alpha_composite(crop, (px, py))
            piece["rect"] = [px, py, *SHEET_CELL]
            if species == "dog" and piece["id"] in FLOPPY_DOGS:
                piece["floppy"] = True
            raw_id = piece["id"]
            keys = [raw_id, piece["label"]]
            if species in {"cat", "dog", "macaw"}:
                keys.extend([f"{species} {raw_id}", f"{species} {piece['label']}"])
            elif species == "drone":
                keys.append("alien drone")
            for key, value in ALIASES[species].items():
                if value == raw_id:
                    keys.append(key)
            for key in keys:
                aliases[normalise_name(key)] = coat
            index += 1
        looks[species] = {
            "labels": [piece["label"] for piece in pieces[species]],
            "aliases": aliases,
        }
        for piece in pieces[species]:
            piece.pop("atlas_id", None)
            piece.pop("source_rect", None)
    if index > SHEET_COLUMNS * (SHEET_HEIGHT // SHEET_CELL[1]):
        raise ValueError("Pet sprite sheet is too small for the piece catalog")
    add_catalog_aliases(looks)
    OUT.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT / "pets.webp", lossless=True)
    return pieces, looks


def add_catalog_aliases(looks: dict[str, dict]) -> None:
    """Resolve every named pet from the backend catalog onto its breed piece."""
    catalog = Path("backend/app/utils/pet_assets.py")
    if not catalog.exists():
        return
    tree = ast.parse(catalog.read_text(encoding="utf-8"))
    mapping: dict[str, str] | None = None
    for node in tree.body:
        if (
            isinstance(node, ast.AnnAssign)
            and isinstance(node.target, ast.Name)
            and node.target.id == "PET_NAME_TO_IMAGE_FILE"
            and isinstance(node.value, ast.Dict)
        ):
            mapping = ast.literal_eval(node.value)
            break
    if mapping is None:
        return
    by_breed: dict[str, tuple[str, int]] = {}
    for species, data in looks.items():
        for alias, coat in data["aliases"].items():
            by_breed.setdefault(alias, (species, coat))
    for pet_name, filename in mapping.items():
        stem = re.sub(r"^FOS ", "", Path(filename).stem)
        entry = by_breed.get(normalise_name(stem))
        if entry is None:
            continue
        species, coat = entry
        looks[species]["aliases"][normalise_name(pet_name)] = coat


def main() -> None:
    """Extract pet rigs, breed pieces and lookup metadata from the bundle."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path.home()
        / "Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    args = parser.parse_args()
    files = load_bundle(args.bundle).files
    scripts = script_classes(args.bundle.parent)
    objects = files["sharedassets265.assets"].objects

    clips: dict[str, dict[str, Any]] = {species: {} for species in SPECIES}
    for file in ["sharedassets254.assets", "sharedassets265.assets"]:
        for obj in files[file].objects.values():
            if obj.type.name != "AnimationClip":
                continue
            name = obj.peek_name() or ""
            species = next(
                (
                    key
                    for key, config in SPECIES.items()
                    if (name.startswith(config["prefix"]) and "PetCarrier" not in name)
                    or name in config.get("carrier_clips", ())
                ),
                None,
            )
            if species is None:
                continue
            clip = obj.read()
            clips[species][clip.m_Name] = clip

    piece_catalog = read_pet_pieces(scripts, files)
    piece_catalog, looks = pack_pieces(piece_catalog, files)

    renderers = {}
    for obj in objects.values():
        if obj.type.name != "SkinnedMeshRenderer":
            continue
        renderer = obj.read()
        name = renderer.m_GameObject.read().m_Name
        if name in {config["renderer"] for config in SPECIES.values()}:
            renderers.setdefault(name, renderer)

    pets = {}
    for species, config in SPECIES.items():
        renderer = renderers.get(config["renderer"])
        if renderer is None:
            raise ValueError(f"Missing renderer {config['renderer']} for {species}")
        pets[species] = build(renderer, clips[species], species, piece_catalog[species])
        print(
            f"{species}: {len(pets[species]['bones'])} bones, "
            f"{len(pets[species]['clips'])} clips, "
            f"{len(piece_catalog[species])} coats"
        )

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "pets.json").write_text(
        json.dumps(pets, separators=(",", ":"), allow_nan=False) + "\n"
    )
    (OUT / "petLooks.json").write_text(
        json.dumps(looks, separators=(",", ":"), allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    main()
