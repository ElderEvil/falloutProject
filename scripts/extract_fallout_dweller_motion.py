# ruff: noqa: BLE001, S110, S112
"""Extract Fallout Shelter dweller motion and AnimationController state data.

Reads the local Android APK data bundle and writes the shared motion assets:

- ``frontend/packages/rigby2d/assets/legendary/clips.json``
- ``frontend/packages/rigby2d/assets/legendary/controllers.json``
- ``frontend/packages/rigby2d/assets/legendary/avatarMotion.json``

The legacy controller-bound states use the curve data on the dweller controllers;
the mysterious-stranger and Nuka truck driver avatars use streamed Mecanim
clips on their own prefabs, sampled through Unity's streamed curve decoder.

Requires UnityPy (``python -m pip install UnityPy``) and the extracted APK/OBB
directory containing ``merged/assets/bin/Data/data.unity3d``.  Example:

    /tmp/opencode/upy/bin/python scripts/extract_fallout_dweller_motion.py \
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
        --out frontend/packages/rigby2d/assets/legendary
"""

from __future__ import annotations

import argparse
import cmath
import json
import math
import struct
import zlib
from collections import defaultdict
from pathlib import Path
from typing import Any

import UnityPy
from UnityPy.files import BundleFile

MAN_PREFAB = 1744
WOMAN_PREFAB = 1747
ANIMATION_CONTROLLER_SCRIPT_PATH_ID = 3496
FPS = 30
PIXELS_PER_UNIT = 100.0
FLOOR_BASELINE = 287.0

# Foot bone world rotation is stored as the animation clip's foot pitch with
# the bind offsets the original study extraction used.  The offsets are stable
# per gender/side across every clip.
FOOT_BIAS = {"m": (-0.18, 1.70), "w": (10.99, 10.99)}

# Semantic state -> clip key.  Clip names come from each gender's real
# AnimationController entry for that state.
STATES = {
    "Idle": "idle",
    "Walking": "walk",
    "Running": "run",
    "FightFist": "attack",
    "FightGun": "attackGun",
    "FightRifle": "attackRifle",
    "FightIdleGun": "idleGun",
    "FightWalkGun": "walkGun",
    "FightIdleRifle": "idleRifle",
    "FightWalkRifle": "walkRifle",
    "FightRunningGun": "runGun",
    "FightRunningRifle": "runRifle",
    "Dancing": "dance",
    "WorkingSit": "sit",
    "WorkingHammering": "work",
    "FistHit": "hit",
    "Talking": "talk",
    "CombatSpecial": "special",
    "FightMelee": "attackSword",
    "FightMelee2": "attackSword2",
    "FightIdleMelee": "idleSword",
    "FightWalkMelee": "walkSword",
    "FightRunningMelee": "runSword",
    "FightButcher": "attackCleaver",
    "FightButcher2": "attackCleaver2",
    "FightButcherIdle": "idleCleaver",
    "FightButcherWalk": "walkCleaver",
    "FightButcherRun": "runCleaver",
    "FightBaseball": "attackBat",
    "FightBaseball2": "attackBat2",
    "FightBaseballIdle": "idleBat",
    "FightBaseballWalk": "walkBat",
    "FightBaseballRun": "runBat",
    "FightFireHydrantBat": "attackHydrant",
    "FightFireHydrantBat2": "attackHydrant2",
    "FightPoolCue": "attackPipe",
    "FightPoolCue2": "attackPipe2",
    "FightPoolCueIdle": "idlePipe",
    "FightPoolCueWalk": "walkPipe",
    "FightPoolCueRun": "runPipe",
    "FightPickAxe": "attackPickaxe",
    "FightPickAxe2": "attackPickaxe2",
    "FightKitchenKnife": "attackKnife",
    "FightKitchenKnife2": "attackKnife2",
    "GunHit": "hitGun",
    "RifleHit": "hitRifle",
    "MeleeHit": "hitMelee",
    "FightNoWeapon": "kick",
    "CombatCowering": "cower",
    "Dead": "dead",
    "Dead2": "dead2",
    "Dead3": "dead3",
    "Dead4": "dead4",
    # BigGun has no walk state. The controller spells FightWalkFatman with a lowercase m.
    "FightFlamer": "attackFlamer",
    "FightIdleFlamer": "idleFlamer",
    "FightRunningFlamer": "runFlamer",
    "FightWalkFlamer": "walkFlamer",
    "FightBigGun": "attackBigGun",
    "FightIdleBigGun": "idleBigGun",
    "FightRunningBigGun": "runBigGun",
    "FightMinigun": "attackMinigun",
    "FightIdleMinigun": "idleMinigun",
    "FightRunningMinigun": "runMinigun",
    "FightWalkMinigun": "walkMinigun",
    "FightGatlin": "attackGatlin",
    "FightIdleGatlin": "idleGatlin",
    "FightRunningGatlin": "runGatlin",
    "FightWalkGatlin": "walkGatlin",
    "FightFatMan": "attackFatMan",
    "FightIdleFatMan": "idleFatMan",
    "FightRunningFatMan": "runFatMan",
    "FightWalkFatman": "walkFatMan",
    "FightMissile": "attackMissile",
    "FightIdleMissile": "idleMissile",
    "FightRunningMissile": "runMissile",
    "FightWalkMissile": "walkMissile",
    "FightJunkJet": "attackJunkJet",
    "FightJunkJetIdle": "idleJunkJet",
    "FightJunkJetRun": "runJunkJet",
    "FightJunkJetWalk": "walkJunkJet",
    "FightPlasmaThrower": "attackPlasmaThrower",
    "FightPlasmaThrowerIdle": "idlePlasmaThrower",
    "FightPlasmaThrowerRun": "runPlasmaThrower",
    "FightPlasmaThrowerWalk": "walkPlasmaThrower",
    "FightInstitutePistol": "attackInstitutePistol",
    "FightInstitutePistolIdle": "idleInstitutePistol",
    "FightInstitutePistolRun": "runInstitutePistol",
    "FightInstitutePistolWalk": "walkInstitutePistol",
    "FightInstituteRifle": "attackInstituteRifle",
    "FightInstituteRifleIdle": "idleInstituteRifle",
    "FightInstituteRifleRun": "runInstituteRifle",
    "FightInstituteRifleWalk": "walkInstituteRifle",
}

# Additional non-combat and special-event states shared by both dweller controllers.
EXTRA_STATES = {
    # Room work and social/idle props
    "WorkingComputer": "workComputer",
    "WorkingButtons": "workButtons",
    "WorkingInventory": "workInventory",
    "WorkingCleaning": "workCleaning",
    "WorkingHatch": "workHatch",
    "WorkingPush": "workPush",
    "WorkingLever": "workLever",
    "WorkingDrinking": "workDrinking",
    "WorkingSitWriting": "workSitWriting",
    "WorkingSitHammering": "workSitHammering",
    "WorkingSitButtons": "workSitButtons",
    "WorkingSitDrinking": "workSitDrinking",
    "WorkingWater": "workWater",
    "WorkingButcher": "workButcher",
    "WorkingTeaching": "workTeaching",
    "WorkingChecking": "workChecking",
    "WorkingSinging": "workSinging",
    "WorkingPipes": "workPipes",
    "WorkingHandle": "workHandle",
    "WorkingHarvest": "workHarvest",
    "WorkingDancing": "workDancing",
    "Kissing": "kiss",
    "WorkingCards": "workCards",
    "WorkingPinball": "workPinball",
    "WorkingPool": "workPool",
    "WorkingPingPong": "workPingPong",
    "WorkingBowling": "workBowling",
    "WorkingRope": "workRope",
    "WorkingSitUps": "workSitUps",
    "WorkingLegMachine": "workLegMachine",
    "WorkingHammerCurls": "workHammerCurls",
    "WorkingChemistry": "workChemistry",
    "WorkingBar": "workBar",
    "WorkingGun": "workGun",
    "WorkingMachinery": "workMachinery",
    "WorkingBartender": "workBartender",
    "WorkingBoxing": "workBoxing",
    "WorkingEasel": "workEasel",
    "WorkingBaseball": "workBaseball",
    "WorkingBicycle": "workBicycle",
    "WorkingStair": "workStair",
    "WorkingSleep": "workSleep",
    "WorkingBoxes": "workBoxes",
    "WorkingDrunk": "workDrunk",
    "WorkingEating": "workEating",
    "WorkingMusic": "workMusic",
    "WorkingTreadmill": "workTreadmill",
    "WorkingFactoryHammering": "workFactoryHammer",
    "WorkingFactoryMend": "workFactoryMend",
    "WorkingWeaponFactoryMachinery": "workWeaponMachinery",
    "WorkingWeaponFactoryMachinery02": "workWeaponMachinery02",
    "BuildingParts": "workBuildingParts",
    "BuildingGun": "workBuildingGun",
    "WorkingOutfitFactoryTailoring": "workOutfitTailoring",
    "WorkingHaircutIdle": "workBarberHaircut",
    "WorkingHaircutReaction": "workBarberHaircutReaction",
    "WorkingFaceReconstructionIdle": "workBarberFace",
    "WorkingFaceReconstructionReaction": "workBarberFaceReaction",
    "WorkingDesignMachine01": "workDesignMachine01",
    "WorkingDesignMachine02": "workDesignMachine02",
    "WorkingDesignMachine03": "workDesignMachine03",
    "WorkingDesignMachine03v2": "workDesignMachine03v2",
    # Special events and service flows
    "LevelUp01": "levelUp",
    "LevelUpSit": "levelUpSit",
    "NukaQuantumRush": "nukaRush",
    "NukaQuantumRushFace": "nukaRushFace",
    "NukaQuantumRushSitting": "nukaRushSit",
    "ChallengePickAxe": "challengePickAxe",
    "ChallengeRocks": "challengeRocks",
    "ChallengeBarrels01": "challengeBarrels01",
    "ChallengeBarrels02": "challengeBarrels02",
    "ChallengeDodge": "challengeDodge",
    "ChallengeDucking": "challengeDucking",
    "ChallengeAgiIdle": "challengeAgiIdle",
    "ChallengeJump": "challengeJump",
    "ChallengePerception01": "challengePerception01",
    "ChallengePerception02": "challengePerception02",
    "ChallengeIdle": "challengeIdle",
    "ChallengeHacking": "challengeHacking",
    # Wasteland / eviction / incident / family states
    "WalkingHappy": "walkHappy",
    "WalkingDead": "walkCrippled",
    "WalkingDead2": "walkConcussed",
    "WalkingDead3": "walkPoisoned",
    "WalkEvict": "walkEvict",
    "RunEvict": "runEvict",
    "IdleEvict": "idleEvict",
    "DeathWasteland": "deathWasteland",
    "DeathWastelandPose": "deathWastelandPose",
    "IncidentRun": "incidentRun",
    "IncidentExtinguish": "incidentExtinguish",
    "IncidentSheathe": "incidentSheathe",
    "IncidentUnsheathe": "incidentUnsheathe",
    "IncidentChildRun": "incidentChildRun",
    "IncidentPregnantRun": "incidentPregnantRun",
    "HangLeft": "hangLeft",
    "HangMid": "hangMid",
    "HangRight": "hangRight",
    # Remaining combat variants: full melee locomotion, weapon-specific
    # reactions, specialist hit reactions and distinct third attacks.
    "FightPickAxeIdle": "idlePickaxe",
    "FightPickAxeWalk": "walkPickaxe",
    "FightPickAxeRun": "runPickaxe",
    "FightKitchenKnifeIdle": "idleKnife",
    "FightKitchenKnifeWalk": "walkKnife",
    "FightKitchenKnifeRun": "runKnife",
    "FightFireHydrantBatIdle": "idleHydrant",
    "FightFireHydrantBatWalk": "walkHydrant",
    "FightFireHydrantBatRun": "runHydrant",
    "FightButcherReaction": "hitCleaver",
    "FightBaseballReaction": "hitBat",
    "FightPoolCueReaction": "hitPipe",
    "FightPickAxeReaction": "hitPickaxe",
    "FightKitchenKnifeReaction": "hitKnife",
    "FightFireHydrantBatReaction": "hitHydrant",
    "FatmanHit": "hitFatMan",
    "FlamerHit": "hitFlamer",
    "GatlinHit": "hitGatlin",
    "MinigunHit": "hitMinigun",
    "MissileHit": "hitMissile",
    "FightInstitutePistolReaction": "hitInstitutePistol",
    "FightInstituteRifleReaction": "hitInstituteRifle",
    "FightJunkJetReaction": "hitJunkJet",
    "FightPlasmaThrowerReaction": "hitPlasmaThrower",
    "FightButcher3": "attackCleaver3",
    "FightBaseball3": "attackBat3",
    "FightPoolCue3": "attackPipe3",
    "FightPickAxe3": "attackPickaxe3",
    # Remaining combat/idle kicks, incident stances, generic work loops and the
    # woman-only unhappy walk. Duplicate state aliases stay on their existing clips.
    "FightIdleFist": "idleFist",
    "FightIdleNoWeapon": "idleNoWeapon",
    "FightKickBigGun": "kickBigGun",
    "FightKickFatMan": "kickFatMan",
    "FightKickFlamer": "kickFlamer",
    "FightKickGatlin": "kickGatlin",
    "FightKickMinigun": "kickMinigun",
    "FightKickMissile": "kickMissile",
    "FightKickRifle": "kickRifle",
    "FightInstitutePistolKick": "kickInstitutePistol",
    "FightInstituteRifleKick": "kickInstituteRifle",
    "FightJunkJetKick": "kickJunkJet",
    "FightPlasmaThrowerKick": "kickPlasmaThrower",
    "Working": "workGeneral",
    "WorkingChecking02": "workChecking02",
    "WorkingThings": "workThings",
    "WalkingUnhappy": "walkUnhappy",
}
STATES.update(EXTRA_STATES)
STATE_OVERRIDES = {
    "incidentPregnantRun": {"m": "IncidentRun"},
    "challengeDodge": {"w": "ChallengeJump"},
    "challengeDucking": {"w": "ChallengeAgiIdle"},
    # The man controller has no unhappy walk state; use his neutral walk.
    "walkUnhappy": {"m": "Walking"},
}

# Streamed Mecanim clips on the separate mysterious-stranger and Nuka truck
# driver avatars. Their skeletons share the dweller joint paths but their
# controllers are not the man/woman AnimationControllers.
FLAVOR_RIGS = [
    {
        "file": "sharedassets265.assets",
        "object": "Dweller_Mysterious_Avatar",
        "bias": "m",
        "root_bind_position": False,
        "clips": {
            "mysteriousBar": "ANI_Dweller_Man_mysterious_Bar",
            "mysteriousElevator": "ANI_Dweller_Man_mysterious_elevator",
            "mysteriousHidden": "ANI_Dweller_Man_mysterious_Hidden",
            "mysteriousIdle": "ANI_Dweller_Man_mysterious_IDLE",
            "mysteriousWalk": "ANI_Dweller_Man_mysterious_walk",
            "mysteriousWall": "ANI_Dweller_Man_mysterious_wall",
            "mysteriousWin": "ANI_Dweller_Man_mysterious_win",
        },
    },
    {
        "file": "level268",
        "object": "ANI_Dweller_Nuka_Avatar",
        "bias": "m",
        # The truck clips carry the vehicle's road path in the root curve; the
        # driver pose is authored around the bind root, so keep the body joint
        # rotations and drop the road translation.
        "root_bind_position": True,
        "clips": {
            "nukaTruckComing": "ANI_Dweller_Nuka_Truck_Coming",
            "nukaTruckIdle": "ANI_Dweller_Nuka_Truck_Idle",
            "nukaTruckLeaving": "ANI_Dweller_Nuka_Truck_Leaving",
        },
    },
]

JOINT_PATHS = {
    "root": "Root",
    "chest": "Root/Chest",
    "head": "Root/Chest/Head",
    "near_hip": "Root/R_Leg",
    "near_knee": "Root/R_Leg/R_Knee",
    "near_ankle": "Root/R_Leg/R_Knee/R_Ankle",
    "near_shoulder": "Root/Chest/R_Arm",
    "near_elbow": "Root/Chest/R_Arm/R_Elbow",
    "near_hand": "Root/Chest/R_Arm/R_Elbow/R_Hand",
    "far_hip": "Root/L_Leg",
    "far_knee": "Root/L_Leg/L_Knee",
    "far_ankle": "Root/L_Leg/L_Knee/L_Ankle",
    "far_shoulder": "Root/Chest/L_Arm",
    "far_elbow": "Root/Chest/L_Arm/L_Elbow",
    "far_hand": "Root/Chest/L_Arm/L_Elbow/L_Hand",
}


def q_mul(a: tuple[float, ...], b: tuple[float, ...]) -> tuple[float, ...]:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    )


def q_conj(q: tuple[float, ...]) -> tuple[float, ...]:
    return (-q[0], -q[1], -q[2], q[3])


def q_norm(q: tuple[float, ...]) -> tuple[float, ...]:
    norm = math.sqrt(sum(v * v for v in q))
    return tuple(v / norm for v in q) if norm else (0.0, 0.0, 0.0, 1.0)


def q_rotate(
    q: tuple[float, ...], v: tuple[float, float, float]
) -> tuple[float, float, float]:
    x, y, z, w = q
    vx, vy, vz = v
    tx = 2 * (y * vz - z * vy)
    ty = 2 * (z * vx - x * vz)
    tz = 2 * (x * vy - y * vx)
    return (
        vx + w * tx + (y * tz - z * ty),
        vy + w * ty + (z * tx - x * tz),
        vz + w * tz + (x * ty - y * tx),
    )


def hermite(v0: float, s0: float, v1: float, s1: float, t: float, dt: float) -> float:
    t2 = t * t
    t3 = t2 * t
    return (
        (2 * t3 - 3 * t2 + 1) * v0
        + (t3 - 2 * t2 + t) * s0 * dt
        + (-2 * t3 + 3 * t2) * v1
        + (t3 - t2) * s1 * dt
    )


def eval_keys(
    keys: list[tuple[float, tuple[float, ...], tuple[float, ...], tuple[float, ...]]],
    time: float,
    quat: bool,
):
    if time <= keys[0][0]:
        return keys[0][1]
    if time >= keys[-1][0]:
        return keys[-1][1]
    for i in range(len(keys) - 1):
        k0, k1 = keys[i], keys[i + 1]
        if k0[0] <= time <= k1[0]:
            dt = k1[0] - k0[0]
            u = (time - k0[0]) / dt if dt else 0.0
            values = tuple(
                hermite(k0[1][c], k0[3][c], k1[1][c], k1[2][c], u, dt)
                for c in range(len(k0[1]))
            )
            return q_norm(values) if quat else values
    return keys[-1][1]


def extract_curves(clip: Any) -> dict[str, dict[str, tuple[bool, list[Any]]]]:
    curves: dict[str, dict[str, tuple[bool, list[Any]]]] = {}
    for attr, quat, name in (
        ("m_RotationCurves", True, "rot"),
        ("m_PositionCurves", False, "pos"),
        ("m_ScaleCurves", False, "scale"),
    ):
        for curve in getattr(clip, attr):
            keys = []
            for key in curve.curve.m_Curve:
                value = key.value
                in_slope = key.inSlope
                out_slope = key.outSlope
                if quat:
                    v = (value.x, value.y, value.z, value.w)
                    ins = (in_slope.x, in_slope.y, in_slope.z, in_slope.w)
                    outs = (out_slope.x, out_slope.y, out_slope.z, out_slope.w)
                else:
                    v = (value.x, value.y, value.z)
                    ins = (in_slope.x, in_slope.y, in_slope.z)
                    outs = (out_slope.x, out_slope.y, out_slope.z)
                keys.append((key.time, v, ins, outs))
            curves.setdefault(curve.path, {})[name] = (quat, keys)
    return curves


def eval_channel(channel: Any, time: float, quat: bool):
    if isinstance(channel, tuple):
        return eval_keys(channel[1], time, quat)
    return channel(time)


def f32(value: int) -> float:
    return struct.unpack("<f", struct.pack("<I", value & 0xFFFFFFFF))[0]


def i32(value: int) -> int:
    return struct.unpack("<i", struct.pack("<I", value & 0xFFFFFFFF))[0]


def parse_streamed(streamed: Any) -> list[tuple[float, dict[int, list[float]]]]:
    """Decode Unity's streamed cubic-polynomial clip samples."""
    data = streamed.data
    pos = 0
    frames: list[tuple[float, dict[int, list[float]]]] = []
    while pos < len(data):
        time = f32(data[pos])
        count = i32(data[pos + 1])
        pos += 2
        keys: dict[int, list[float]] = {}
        for k in range(count):
            index = i32(data[pos + 5 * k])
            keys[index] = [f32(data[pos + 5 * k + 1 + j]) for j in range(4)]
        pos += count * 5
        frames.append((time, keys))
    if pos != len(data):
        raise ValueError(f"Malformed streamed clip data at {pos}/{len(data)}")
    return frames


class StreamedClip:
    """Samples a Mecanim clip stored in streamed, dense and constant curves."""

    def __init__(self, clip: Any) -> None:
        data = clip.m_MuscleClip.m_Clip.data
        self.stop = float(clip.m_MuscleClip.m_StopTime)
        self.loop = bool(clip.m_MuscleClip.m_LoopTime)
        streamed = data.m_StreamedClip
        dense = data.m_DenseClip
        constant = data.m_ConstantClip
        self.n_stream = streamed.curveCount
        self.stream = parse_streamed(streamed) if self.n_stream else []
        self.n_dense = dense.m_CurveCount if dense else 0
        self.dense = dense
        self.const = list(constant.data) if constant else []
        self.keys: dict[int, list[tuple[float, list[float]]]] = defaultdict(list)
        for time, keys in self.stream:
            for index, coeff in keys.items():
                self.keys[index].append((time, coeff))

    def value(self, curve: int, time: float) -> float:
        if curve < self.n_stream:
            keys = self.keys[curve]
            if not keys:
                return 0.0
            low, high, found = 0, len(keys) - 1, -1
            while low <= high:
                mid = (low + high) // 2
                if keys[mid][0] <= time:
                    found = mid
                    low = mid + 1
                else:
                    high = mid - 1
            if found < 0:
                return keys[0][1][3]
            key_time, coeff = keys[found]
            dt = time - key_time
            if not (math.isfinite(dt) and all(math.isfinite(v) for v in coeff)):
                return coeff[3]
            return ((coeff[0] * dt + coeff[1]) * dt + coeff[2]) * dt + coeff[3]
        local = curve - self.n_stream
        dense = self.dense
        if local < self.n_dense:
            frame_count = dense.m_FrameCount
            x = (time - dense.m_BeginTime) * dense.m_SampleRate
            index = math.floor(x)
            frac = x - index
            if index < 0:
                index = 0
                frac = 0.0
            if index >= frame_count - 1:
                index = frame_count - 1
                frac = 0.0
            n = self.n_dense
            a = dense.m_SampleArray[index * n + local]
            b = dense.m_SampleArray[(index + 1) * n + local]
            return a + (b - a) * frac
        local -= self.n_dense
        if local < len(self.const):
            return self.const[local]
        return 0.0


def streamed_curves(
    clip: Any, rig: PrefabRig, *, root_bind_position: bool = False
) -> tuple[dict[str, dict[str, Any]], float]:
    """Resolve Mecanim streamed clip curves onto one prefab's joint paths."""
    sampler = StreamedClip(clip)
    hashes: dict[int, str] = {}
    prefix = rig.root_name + "/"
    for path in rig.tree:
        relative = path.removeprefix(prefix)
        parts = relative.split("/")
        for start in range(len(parts)):
            digest = zlib.crc32("/".join(parts[start:]).encode()) & 0xFFFFFFFF
            hashes.setdefault(digest, relative)

    curves: dict[str, dict[str, Any]] = {}
    curve = 0
    for binding in clip.m_ClipBindingConstant.genericBindings:
        count = (
            4 if binding.attribute == 2 else 3 if binding.attribute in (1, 3, 4) else 1
        )
        indices = list(range(curve, curve + count))
        curve += count
        path = hashes.get(binding.path)
        if path is None:
            continue
        if binding.attribute == 1 and root_bind_position and path == "Root":
            continue
        name = (
            "pos"
            if binding.attribute == 1
            else "rot"
            if binding.attribute == 2
            else "scale"
            if binding.attribute == 3
            else None
        )
        if name is None:
            continue
        quat = binding.attribute == 2

        def sample(time: float, indices: list[int] = indices, quat: bool = quat):
            values = tuple(
                v if math.isfinite(v := sampler.value(index, time)) else 0.0
                for index in indices
            )
            if quat and len(values) == 4:
                return q_norm(values)
            return values

        curves.setdefault(path, {})[name] = sample
    return curves, sampler.stop


class PrefabRig:
    def __init__(self, tree: dict[str, Any], root_name: str):
        self.tree = tree
        self.root_name = root_name

    def local_at(self, path: str, time: float, curves: dict[str, Any] | None):
        tr = self.tree[path]
        pos = (tr.m_LocalPosition.x, tr.m_LocalPosition.y, tr.m_LocalPosition.z)
        rot = (
            tr.m_LocalRotation.x,
            tr.m_LocalRotation.y,
            tr.m_LocalRotation.z,
            tr.m_LocalRotation.w,
        )
        scl = (tr.m_LocalScale.x, tr.m_LocalScale.y, tr.m_LocalScale.z)
        if curves is not None and path.startswith(self.root_name + "/"):
            ch = curves.get(path[len(self.root_name) + 1 :], {})
            if "pos" in ch:
                pos = eval_channel(ch["pos"], time, False)
            if "rot" in ch:
                rot = eval_channel(ch["rot"], time, True)
            if "scale" in ch:
                scl = eval_channel(ch["scale"], time, False)
        return pos, rot, scl

    def world_at(self, path: str, time: float, curves: dict[str, Any] | None):
        pos = (0.0, 0.0, 0.0)
        rot = (0.0, 0.0, 0.0, 1.0)
        scl = (1.0, 1.0, 1.0)
        current = ""
        for part in path.split("/"):
            current = part if not current else current + "/" + part
            lp, lr, ls = self.local_at(current, time, curves)
            scaled = (lp[0] * scl[0], lp[1] * scl[1], lp[2] * scl[2])
            rotated = q_rotate(rot, scaled)
            pos = (pos[0] + rotated[0], pos[1] + rotated[1], pos[2] + rotated[2])
            rot = q_norm(q_mul(rot, lr))
            scl = (scl[0] * ls[0], scl[1] * ls[1], scl[2] * ls[2])
        return pos, rot

    def sample(self, time: float, curves: dict[str, Any] | None):
        points = {}
        rotations = {}
        for key, rel in JOINT_PATHS.items():
            pos, rot = self.world_at(self.root_name + "/" + rel, time, curves)
            points[key] = pos
            rotations[key] = rot
        return points, rotations


def build_tree(objects: dict[int, Any], go_id: int):
    gmap: dict[int, str] = {}
    tmap: dict[int, Any] = {}
    for oid, obj in objects.items():
        if obj.type.name == "GameObject":
            try:
                gmap[oid] = obj.read().m_Name
            except Exception:
                pass
        elif obj.type.name == "Transform":
            try:
                tmap[oid] = obj.read()
            except Exception:
                pass
    go_to_transform = {t.m_GameObject.path_id: tid for tid, t in tmap.items()}
    tree: dict[str, Any] = {}

    def walk(tid: int, prefix: str):
        tr = tmap[tid]
        name = gmap.get(tr.m_GameObject.path_id, "?")
        path = name if not prefix else prefix + "/" + name
        tree[path] = tr
        for child in tr.m_Children or []:
            walk(child.path_id, path)

    walk(go_to_transform[go_id], "")
    return tree, gmap[go_id]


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


def seg_lean(points: dict[str, Any], a: str, b: str) -> float:
    dx = points[b][0] - points[a][0]
    dy = points[b][1] - points[a][1]
    return math.degrees(math.atan2(dx, -dy))


def extract_rows(
    rig: PrefabRig,
    clip: Any,
    bias: tuple[float, float],
    curves: dict[str, Any] | None = None,
    duration: float | None = None,
) -> tuple[list[list[float]], float]:
    if curves is None:
        curves = finite_curves(clip)
    if duration is None:
        duration = max(
            key[0]
            for channels in curves.values()
            for _, keys in channels.values()
            for key in keys
        )
    frames = round(duration * FPS)
    bind_ankle = {
        "near": rig.world_at(rig.root_name + "/" + JOINT_PATHS["near_ankle"], 0, None)[
            1
        ],
        "far": rig.world_at(rig.root_name + "/" + JOINT_PATHS["far_ankle"], 0, None)[1],
    }
    rows: list[list[float]] = []
    for frame in range(frames):
        time = frame / FPS
        points, rotations = rig.sample(time, curves)
        root = points["root"]
        head = points["head"]
        row = [
            round(root[0] * PIXELS_PER_UNIT, 3),
            round(FLOOR_BASELINE - root[1] * PIXELS_PER_UNIT, 3),
            round(-math.degrees(math.atan2(head[0] - root[0], head[1] - root[1])), 3),
        ]
        head_axis = q_rotate(rotations["head"], (1.0, 0.0, 0.0))
        row.append(round(math.degrees(math.atan2(head_axis[0], -head_axis[1])), 3))
        row += [
            round(seg_lean(points, "near_hip", "near_knee"), 3),
            round(seg_lean(points, "near_knee", "near_ankle"), 3),
        ]
        near_delta = q_mul(rotations["near_ankle"], q_conj(bind_ankle["near"]))
        row.append(
            round(
                -math.degrees(2 * math.atan2(near_delta[2], near_delta[3])) + bias[0], 3
            )
        )
        row += [
            round(seg_lean(points, "near_shoulder", "near_elbow"), 3),
            round(seg_lean(points, "near_elbow", "near_hand"), 3),
            round(seg_lean(points, "far_hip", "far_knee"), 3),
            round(seg_lean(points, "far_knee", "far_ankle"), 3),
        ]
        far_delta = q_mul(rotations["far_ankle"], q_conj(bind_ankle["far"]))
        row.append(
            round(
                -math.degrees(2 * math.atan2(far_delta[2], far_delta[3])) + bias[1], 3
            )
        )
        row += [
            round(seg_lean(points, "far_shoulder", "far_elbow"), 3),
            round(seg_lean(points, "far_elbow", "far_hand"), 3),
        ]
        rows.append(row)
    return rows, frames / FPS


def align4(value: int) -> int:
    return (value + 3) & ~3


class Reader:
    def __init__(self, raw: bytes, pos: int):
        self.raw = raw
        self.pos = pos

    def i(self) -> int:
        value = struct.unpack_from("<i", self.raw, self.pos)[0]
        self.pos += 4
        return value

    def f(self) -> float:
        value = struct.unpack_from("<f", self.raw, self.pos)[0]
        self.pos += 4
        return value

    def s(self) -> str:
        length = self.i()
        value = self.raw[self.pos : self.pos + length].decode("utf-8", "replace")
        self.pos = align4(self.pos + length)
        return value


def resolve_object(outer_files, exts, file_id: int, path_id: int) -> str | None:
    if not file_id and not path_id:
        return None
    if file_id == 0:
        key = "sharedassets265.assets"
    else:
        if file_id < 1 or file_id > len(exts):
            return None
        key = exts[file_id - 1].name
    sf = outer_files.get(key)
    if not sf or not hasattr(sf, "objects"):
        return None
    obj = sf.objects.get(path_id)
    if obj is None:
        return None
    try:
        if obj.type.name == "MonoBehaviour":
            raw = obj.get_raw_data()
            _, script_id = struct.unpack_from("<iq", raw, 16)
            return None if script_id else "MonoBehaviour"
        return getattr(obj.read(), "m_Name", None)
    except Exception:
        return None


def parse_controller(raw: bytes, exts, outer_files) -> dict[str, Any]:
    r = Reader(raw, 0x20)
    count = r.i()
    states = []
    wrap_names = {0: "Default", 1: "Once", 2: "Loop"}
    event_type_names = {0: "NormalEvent", 1: "AudioEvent", 2: "OverrideFaceEvent"}
    for _ in range(count):
        transition = r.f()
        state = r.s()
        clip = r.s()
        wrap = r.i()
        event_count = r.i()
        events = []
        for _ in range(event_count):
            function = r.s()
            r.i(), r.i(), r.i()
            event_type = r.i()
            time = r.f()
            of, op_lo, op_hi = r.i(), r.i(), r.i()
            string_param = r.s()
            float_param = r.f()
            int_param = r.i()
            events.append(
                {
                    "function": function,
                    "time": round(time, 4),
                    "type": event_type_names.get(event_type, str(event_type)),
                    "objectRef": resolve_object(
                        outer_files, exts, of, op_lo | (op_hi << 32)
                    )
                    if (of or op_lo or op_hi)
                    else None,
                    "stringParam": string_param or None,
                    "floatParam": float_param,
                    "intParam": int_param,
                }
            )
        states.append(
            {
                "state": state,
                "clip": clip,
                "transitionDuration": round(transition, 4),
                "wrapMode": wrap_names.get(wrap, str(wrap)),
                "events": events,
            }
        )
    return {"states": states}


# The equipment meshes face down. Preserve the bind axis for terminal hands
# and retain the animated translation of each shoulder, hip and skirt panel.
AVATAR_JOINTS = {
    "pelvis": ("root", "Root"),
    "torso": ("pelvis", "Chest"),
    "head": ("torso", "Head"),
}
for side, prefix in (("front", "L_"), ("back", "R_")):
    for part, parent, source in (
        ("Arm", "torso", "Arm"),
        ("Forearm", side + "Arm", "Elbow"),
        ("Hand", side + "Forearm", "Hand"),
        ("Thigh", "pelvis", "Leg"),
        ("Shin", side + "Thigh", "Knee"),
        ("Foot", side + "Shin", "Ankle"),
        ("Skirt", "pelvis", "Skirt"),
    ):
        AVATAR_JOINTS[side + part] = (parent, prefix + source)


def avatar_motion(rig: PrefabRig, clips: dict[str, Any]) -> dict[str, Any]:
    """Convert world transforms to the local down-axis convention used by Rigby."""
    paths = {path.split("/")[-1]: path for path in rig.tree}

    def sample(time: float, curves: dict[str, Any] | None):
        points, axes = {}, {}
        for key, (_, source) in AVATAR_JOINTS.items():
            p, q = rig.world_at(paths[source], time, curves)
            points[key] = complex(p[0], p[1])
            axis = q_rotate(q, (1.0, 0.0, 0.0))
            axes[key] = complex(axis[0], axis[1])
        return points, axes

    rest, axes = sample(0, None)
    scale = rest["pelvis"].imag
    lengths = {}
    children = {}
    for side in ("front", "back"):
        for segment, child in (
            ("Arm", "Forearm"),
            ("Forearm", "Hand"),
            ("Thigh", "Shin"),
            ("Shin", "Foot"),
        ):
            children[side + segment] = side + child
            lengths[side + segment] = (
                abs(rest[side + child] - rest[side + segment]) / scale
            )

    motions = {}
    for name, (curves, count) in clips.items():
        tracks: dict[str, list[list[float]]] = {
            key: [[], [], []] for key in AVATAR_JOINTS
        }
        for i in range(count):
            points, directions = sample(i / FPS, curves)
            rotations = {k: directions[k] / axes[k] for k in directions}
            for key, child in children.items():
                rotations[key] = 1j * (points[child] - points[key])
            for side in ("front", "back"):
                rotations[side + "Hand"] *= 1j * (
                    rest[side + "Hand"] - rest[side + "Forearm"]
                )
            for key, (parent, _) in AVATAR_JOINTS.items():
                axis = rotations.get(parent, 1 + 0j)
                pos = (
                    (points[key] - points.get(parent, 0j))
                    * (axis.conjugate() / abs(axis))
                    / scale
                )
                angle = cmath.phase(rotations[key] / axis)
                x, y, turn = tracks[key]
                x.append(round(pos.real, 5))
                y.append(round(pos.imag, 5))
                turn.append(round(math.degrees(angle), 3))
        motions[name] = {
            key: [
                values[:1] if min(values) == max(values) else values
                for values in channels
            ]
            for key, channels in tracks.items()
        }
    offsets = {
        key: [
            round((p - rest["pelvis"]).real / scale, 6),
            round((p - rest["pelvis"]).imag / scale, 6),
        ]
        for key, p in rest.items()
        if key in {"pelvis", "torso", "frontSkirt", "backSkirt"}
    }
    return {"lengths": lengths, "offsets": offsets, "clips": motions}


def find_game_object(objects: dict[int, Any], name: str) -> int:
    for oid, obj in objects.items():
        if obj.type.name != "GameObject":
            continue
        try:
            if obj.read().m_Name == name:
                return oid
        except Exception:
            continue
    raise SystemExit(f"Missing APK game object {name}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--bundle",
        default="/home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d",
    )
    parser.add_argument("--out", default="frontend/packages/rigby2d/assets/legendary")
    args = parser.parse_args()

    env = UnityPy.load(args.bundle)
    outer = next(iter(env.files.values()))
    if not isinstance(outer, BundleFile):
        raise TypeError("Expected an asset bundle")
    files = outer.files
    sf265 = files["sharedassets265.assets"]
    exts = sf265.externals

    # Find the two AnimationController components via their script path id.
    controllers = {}
    for obj in sf265.objects.values():
        if obj.type.name != "MonoBehaviour":
            continue
        raw = obj.get_raw_data()
        _, script_id = struct.unpack_from("<iq", raw, 16)
        if script_id != ANIMATION_CONTROLLER_SCRIPT_PATH_ID:
            continue
        go_id = struct.unpack_from("<q", raw, 4)[0]
        if go_id == MAN_PREFAB:
            controllers["m"] = parse_controller(raw, exts, files)
            controllers["m"]["objectPathId"] = obj.path_id
            controllers["m"]["prefabRoot"] = "Prefab_Dweller_Man_Avatar"
        elif go_id == WOMAN_PREFAB:
            controllers["w"] = parse_controller(raw, exts, files)
            controllers["w"]["objectPathId"] = obj.path_id
            controllers["w"]["prefabRoot"] = "Prefab_Dweller_Woman_Avatar"
    if set(controllers) != {"m", "w"}:
        raise SystemExit(
            "Could not find both man and woman AnimationController components"
        )

    # Build prefab rigs and clip lookup.
    prefab_objects = {oid: obj for oid, obj in sf265.objects.items()}
    rigs = {}
    for sex, go_id in (("m", MAN_PREFAB), ("w", WOMAN_PREFAB)):
        tree, root_name = build_tree(prefab_objects, go_id)
        rigs[sex] = PrefabRig(tree, root_name)

    clips_by_name = {}
    for sf in files.values():
        if not hasattr(sf, "objects"):
            continue
        for obj in sf.objects.values():
            if obj.type.name != "AnimationClip":
                continue
            try:
                data = obj.read()
            except Exception:
                continue
            clips_by_name.setdefault(data.m_Name, data)

    clips_out: dict[str, dict[str, list[list[float]]]] = {"m": {}, "w": {}}
    durations: dict[str, dict[str, float]] = {"m": {}, "w": {}}
    avatar_clips_by_sex: dict[str, dict[str, Any]] = {"m": {}, "w": {}}
    for sex in ("m", "w"):
        avatar_clips = avatar_clips_by_sex[sex]
        state_entries = {entry["state"]: entry for entry in controllers[sex]["states"]}
        for state_name, clip_key in STATES.items():
            resolved_state = STATE_OVERRIDES.get(clip_key, {}).get(sex, state_name)
            entry = state_entries.get(resolved_state)
            if not entry:
                raise SystemExit(f"Missing state {resolved_state} for {sex}")
            clip_name = entry["clip"]
            clip = clips_by_name.get(clip_name)
            if clip is None:
                raise SystemExit(f"Missing clip {clip_name} for {state_name} ({sex})")
            curves = finite_curves(clip)
            rows, duration = extract_rows(
                rigs[sex], clip, FOOT_BIAS[sex], curves=curves
            )
            avatar_clips[clip_key] = (curves, len(rows))
            clips_out[sex][clip_key] = rows
            durations[sex][clip_key] = round(duration, 4)

    for spec in FLAVOR_RIGS:
        asset_file = files[spec["file"]]
        objects = {oid: obj for oid, obj in asset_file.objects.items()}
        tree, root_name = build_tree(objects, find_game_object(objects, spec["object"]))
        rig = PrefabRig(tree, root_name)
        bias = FOOT_BIAS[spec.get("bias", "m")]
        for clip_key, clip_name in spec["clips"].items():
            clip = clips_by_name.get(clip_name)
            if clip is None:
                raise SystemExit(f"Missing flavor clip {clip_name}")
            curves, duration = streamed_curves(
                clip,
                rig,
                root_bind_position=bool(spec.get("root_bind_position", False)),
            )
            rows, row_duration = extract_rows(
                rig, clip, bias, curves=curves, duration=duration
            )
            for sex in ("m", "w"):
                avatar_clips_by_sex[sex][clip_key] = (curves, len(rows))
                clips_out[sex][clip_key] = rows
                durations[sex][clip_key] = round(row_duration, 4)

    avatars = {
        sex: avatar_motion(rigs[sex], avatar_clips_by_sex[sex]) for sex in ("m", "w")
    }

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    with open(out_dir / "avatarMotion.json", "w") as handle:
        json.dump(avatars, handle, separators=(",", ":"), allow_nan=False)
    with open(out_dir / "clips.json", "w") as handle:
        json.dump(clips_out, handle, separators=(",", ":"), allow_nan=False)
    with open(out_dir / "controllers.json", "w") as handle:
        json.dump(
            {
                "source": "Fallout Shelter 2.8.0 OBB data.unity3d (sharedassets265.assets)",
                "fps": FPS,
                "durations": durations,
                "controllers": controllers,
            },
            handle,
            separators=(",", ":"),
            allow_nan=False,
        )
    print("Wrote clips.json, controllers.json and avatarMotion.json to", out_dir)


if __name__ == "__main__":
    main()
