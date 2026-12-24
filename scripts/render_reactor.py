"""Render original Nuclear Reactor room candidates using Blender 5.3 and Cycles.

blender -b --factory-startup --python-exit-code 1 -P scripts/render_reactor.py -- /tmp/reactors
Optional arguments after the output directory select tier and size, e.g. 2 9.
"""

import sys
from math import cos, pi, sin, tau
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

IRON, EDGE, WALL = "243840", "536e70", "426269"
BLACK, SILVER, IVORY = "101b25", "93aba6", "ffe4ae"
GOLD, RUST, RED = "ffac31", "ac4524", "e45231"
ICE, MINT, WARM = "61ffff", "95ff93", "fff0b6"
materials = {}
meshes = {}


def configure_shader(shader, rgb, glow):
    shader.inputs["Base Color"].default_value = rgb
    shader.inputs["Metallic"].default_value = 0.22
    shader.inputs["Roughness"].default_value = 0.45
    if glow:
        shader.inputs["Emission Color"].default_value = rgb
        shader.inputs["Emission Strength"].default_value = glow


def material(color, glow):
    if (color, glow) not in materials:
        mat = bpy.data.materials.new(color)
        rgb = [pow(c / 255, 2.2) for c in bytes.fromhex(color)] + [1]
        assert mat.node_tree is not None
        shader = mat.node_tree.nodes["Principled BSDF"]
        configure_shader(shader, rgb, glow)
        materials[color, glow] = mat
    return materials[color, glow]


def link(obj):
    collection = bpy.context.collection
    assert collection is not None
    collection.objects.link(obj)


def part(pos, dims, color, bevel=0.035, *, sides=0, rotation=(0, 0, 0), glow=0):
    key = (dims, sides, color, glow)
    if key not in meshes:
        mesh = bpy.data.meshes.new(color)
        bm = bmesh.new()
        if sides:
            bmesh.ops.create_cone(
                bm, cap_ends=True, segments=sides, radius1=0.5, radius2=0.5, depth=1
            )
            for face in bm.faces:
                face.smooth = len(face.verts) == 4
        else:
            bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=dims, verts=list(bm.verts))
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(material(color, glow))
        meshes[key] = mesh
    obj = bpy.data.objects.new(color, meshes[key])
    link(obj)
    obj.location = pos
    obj.rotation_euler = rotation
    if bevel:
        mod = obj.modifiers.new("Rolled edges", "BEVEL")
        assert isinstance(mod, bpy.types.BevelModifier)
        mod.width = min(bevel, min(dims) * 0.4)
        mod.segments = 3
        mod.harden_normals = True
    return obj


def drum(x, y, z, r, h, color, glow=0, front=False):
    part(
        (x, y, z),
        (2 * r, 2 * r, h),
        color,
        sides=48,
        rotation=(pi / 2 if front else 0, 0, 0),
        glow=glow,
    )


def pipe(points, r, color, glow=0):
    curve = bpy.data.curves.new("Conduit", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = r
    curve.bevel_resolution = 3
    curve.resolution_u = 6
    line = curve.splines.new("BEZIER")
    line.bezier_points.add(len(points) - 1)
    for p, co in zip(line.bezier_points, points, strict=True):
        p.co = co
        p.handle_left_type = p.handle_right_type = "AUTO"
    curve.materials.append(material(color, glow))
    link(bpy.data.objects.new("Conduit", curve))


def light(pos, target, color, power, size):
    lamp = bpy.data.lights.new("Softbox", "AREA")
    assert isinstance(lamp, bpy.types.AreaLight)
    lamp.energy = power
    lamp.color = color
    lamp.size = size
    obj = bpy.data.objects.new("Softbox", lamp)
    link(obj)
    obj.location = pos
    obj.rotation_euler = (
        (Vector(target) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    )


def dial(x, y, z, r):
    for depth, scale, color in [
        (0, 1, IRON),
        (0.07, 0.9, SILVER),
        (0.12, 0.77, BLACK),
        (0.15, 0.68, IVORY),
    ]:
        drum(
            x, y - depth, z, r * scale, 0.09, color, 0.32 if color == IVORY else 0, True
        )
    for i in range(-4, 5):
        a = i * 0.29
        part(
            (x + sin(a) * 0.53 * r, y - 0.202, z + cos(a) * 0.53 * r),
            (0.045 * r, 0.018, 0.15 * r),
            RED if i >= 3 else BLACK,
            0,
            rotation=(0, a, 0),
        )
    needle = sin(x * 2 + z) * 0.9
    part(
        (x + 0.18 * r * sin(needle), y - 0.217, z + 0.18 * r * cos(needle)),
        (0.055 * r, 0.025, 0.75 * r),
        RED,
        0,
        rotation=(0, needle, 0),
    )
    drum(x, y - 0.23, z, 0.12 * r, 0.035, BLACK, front=True)


def terminal(x, y, z):
    part((x, y, z), (1.39, 0.66, 1.24), EDGE, 0.12)
    part((x, y - 0.3, z + 0.13), (1.18, 0.22, 0.8), BLACK, 0.1)
    part((x, y - 0.4, z + 0.13), (0.99, 0.07, 0.63), "113a36", 0.04, glow=0.52)
    wave = [0, 0, 0.05, 0, -0.07, 0.19, -0.15, 0.02, 0, 0, 0.08, 0, 0]
    if x > 0 and x % 6 < 2:
        wave = [0.11 * sin(j * 1.2) for j in range(13)]
    elif x % 6 > 4:
        wave = [-0.08 if j % 5 < 3 else 0.09 for j in range(13)]
    pipe(
        [(x - 0.406 + i * 0.067, y - 0.45, z + 0.12 + v) for i, v in enumerate(wave)],
        0.014,
        MINT,
        3,
    )
    for i in range(6):
        part(
            (x - 0.43 + i * 0.158, y - 0.37, z - 0.39),
            (0.105, 0.11, 0.075),
            [RED, GOLD, MINT][i % 3],
            0.014,
            glow=0.6,
        )
    part((x, y - 0.32, z - 0.62), (1.46, 0.63, 0.16), IRON)
    part((x, y, z - 1.2), (1.2, 0.63, 1.08), WALL)
    for j in range(4):
        part((x, y - 0.33, z - 0.9 - j * 0.12), (0.82, 0.045, 0.061), BLACK)


def bay(x, tier):
    part((x, 2.58, 3), (6.03, 0.4, 6.9), IRON)
    for i in range(-2, 3):
        u = x + i * 1.2
        part((u, 2.29, 3), (1.17, 0.26, 6.4), WALL, 0.07)
        for z in (1.4, 4.65):
            part((u, 2.12, z), (1.15, 0.1, 0.1), EDGE)
    for s in (-1, 1):
        for j in range(2):
            u = x + s * (2.67 - j * 0.36)
            pipe(
                [
                    (u, 1.66, 0.4),
                    (u, 1.66, 3.9 - j * 0.4),
                    (u - s * 0.18, 1.66, 4.14 - j * 0.4),
                    (u - s * 0.94, 1.66, 4.14 - j * 0.4),
                    (u - s * 1.14, 1.66, 4.42 - j * 0.4),
                    (u - s * 1.14, 1.66, 6),
                ],
                0.126,
                (SILVER, RUST)[j],
            )
            for z in (1.17, 2.87, 3.12):
                drum(u, 1.66, z, 0.165, 0.11, IRON)
        part((x + s * 2.79, 0.55, 3), (0.34, 1.38, 5.6), IRON)
        part((x + s * 2.79, -0.15, 3), (0.2, 0.085, 5.26), EDGE)
        for z in (1.04, 4.86):
            part((x + s * 2.79, -0.22, z), (0.34, 0.18, 0.58), BLACK)
            for dz in (-0.15, 0.15):
                drum(x + s * 2.79, -0.33, z + dz, 0.055, 0.07, SILVER, front=True)
        part(
            (x + s * 2.42, -0.27, 5.04),
            (0.31, 0.36, 1.42),
            EDGE,
            rotation=(0, -s * 0.78, 0),
        )
        part(
            (x + s * 2.42, -0.46, 5.04),
            (0.08, 0.04, 1.06),
            BLACK,
            rotation=(0, -s * 0.78, 0),
        )
        for i in range(tier):
            part(
                (x + s * (2.66 - i * 0.13), -0.26, 3.96),
                (0.066, 0.13, 0.23),
                GOLD,
                0.01,
                glow=0.42,
            )
    part((x, 0, 5.86), (6.01, 5.6, 0.39), BLACK)
    part((x, 0, 0.14), (6.01, 6, 0.4), IRON)
    for i in range(10):
        u = x - 2.7 + 0.6 * i
        part((u, -0.2, 0.36), (0.58, 5, 0.06), EDGE, 0.015)
        for j in range(4):
            part(
                (u - 0.186 + 0.124 * j, -1.81, 0.393), (0.07, 0.72, 0.013), BLACK, 0.006
            )
    for y in (-1.38, -2.29):
        part((x, y, 0.4), (6, 0.07, 0.02), GOLD, 0.006)
    for z in (5.77, 0.17):
        part((x, -2.62, z), (6, 0.29, 0.47), BLACK)
        part((x, -2.8, z), (5.91, 0.09, 0.29), IRON)
    part((x, -0.27, 5.49), (3.8, 0.84, 0.29), IRON, 0.08)
    for i in (-1, 1):
        part((x + i * 0.83, -0.53, 5.34), (1.56, 0.43, 0.105), WARM, 0.04, glow=4)
    light((x, -0.71, 5.17), (x, 0.7, 1), (1, 0.78, 0.52), 185, 3)
    light((x, -5.5, 3.7), (x, 1, 2.3), (0.72, 0.86, 1), 160, 4.8)


def reactor(x, tier):
    y = 0.57
    r = 0.71 + 0.17 * tier
    fuel = (MINT, "57ccff", ICE)[tier - 1]
    accent = (RUST, GOLD, RED)[tier - 1]
    drum(x, y, 2.85, r * 0.76, 4.95, IRON)
    for s in (-1, 1):
        u = x + s * (r + 0.48)
        pipe(
            [
                (x + s * 0.58, 0.82, 4.58),
                (u, 0.82, 4.58),
                (u + s * 0.26, 0.82, 4.22),
                (u + s * 0.26, 0.82, 3.84),
                (u + s * 0.26, 0.82, 2.21),
                (u + s * 0.26, 0.82, 2.05),
                (u, 0.82, 1.6),
                (x + s * 0.7, 0.82, 1.6),
            ],
            0.19,
            accent,
        )
        for z in (2.21, 3.84):
            drum(u + s * 0.26, 0.82, z, 0.23, 0.15, BLACK)
        if tier > 1:
            drum(u + s * 0.26, 0.82, 3.02, 0.223, 1.27, ICE, 1.2)
            for j in range(5):
                drum(u + s * 0.26, 0.82, 2.46 + 0.27 * j, 0.25, 0.084, IRON)
    for z, w, h, c in [
        (0.58, 1.3, 0.37, BLACK),
        (0.82, 1.24, 0.16, EDGE),
        (1.22, 1.08, 0.69, IRON),
        (1.6, 1.21, 0.18, BLACK),
        (1.78, 1.18, 0.22, accent),
        (1.94, 1.04, 0.105, SILVER),
        (2.99, 0.86, 2.04, ("468f5a", "126993", "15b9ba")[tier - 1]),
        (4.05, 1.12, 0.21, IRON),
        (4.32, 1.2, 0.39, accent),
        (4.59, 1.03, 0.16, BLACK),
        (4.74, 0.91, 0.17, EDGE),
        (4.96, 0.76, 0.29, IRON),
    ]:
        drum(x, y, z, r * w, h, c, 0.85 if z == 2.99 else 0)
    for i in range(4 + 4 * tier):
        a = tau * i / (4 + 4 * tier)
        u, v = x + r * 0.87 * sin(a), y - r * 0.87 * cos(a)
        drum(u, v, 3, 0.084, 1.96, BLACK)
        for z in (2.13, 3.83):
            drum(u, v, z, 0.109, 0.22, SILVER)
        a += pi / (4 + 4 * tier)
        drum(x + r * 0.848 * sin(a), y - r * 0.848 * cos(a), 3, 0.067, 2.03, fuel, 2.4)
        part(
            (x + r * 1.2 * sin(a), y - r * 1.2 * cos(a), 4.32),
            (0.14, 0.085, 0.23),
            BLACK,
            0.025,
            rotation=(0, 0, a),
        )
    for z in (2.34, 3.61) if tier == 3 else ():
        drum(x, y, z, r * 1.05, 0.19, IRON)
        drum(x, y, z, r * 1.06, 0.055, ICE, 2)
    dial(x, y - 1.14 * r, 1.27, 0.37)
    if tier >= 2:
        for i in range(-4, 5):
            a = i * 0.197
            part(
                (x + 1.28 * r * sin(a), y - 1.28 * r * cos(a), 0.65),
                (0.136, 0.05, 0.23),
                GOLD,
                0.012,
                rotation=(0, -0.36, a),
            )
    if tier == 3:
        # Armoured front yoke with a trefoil pressure seal.
        drum(x, y, 2.99, r * 1.08, 0.21, IRON)
        for d, radius, color in [(0, 0.5, BLACK), (0.065, 0.425, GOLD)]:
            drum(x, y - r * 1.11 - d, 2.99, radius, 0.13, color, front=True)
        drum(x, y - r * 1.11 - 0.15, 2.99, 0.074, 0.06, BLACK, front=True)
        for i in range(3):
            a = tau * i / 3
            for j in range(-5, 6):
                b = a + j * 0.087
                part(
                    (x + 0.237 * sin(b), y - r * 1.11 - 0.16, 2.99 - 0.237 * cos(b)),
                    (0.038, 0.04, 0.21),
                    BLACK,
                    0,
                    rotation=(0, -b, 0),
                )
    for s in (-1, 1):
        light(
            (x + s * 1.45, -0.18, 3),
            (x + s * 2.62, 1.88, 3),
            (0.35, 1, 0.42) if tier == 1 else (0.055, 0.95, 1),
            68 * tier,
            2.1,
        )


def controls(x, tier):
    for i in range(-1, 2):
        u = x + 1.45 * i
        part((u, 1.56, 2.71), (1.43, 0.73, 3.54), IRON, 0.12)
        part((u, 1.19, 3.67), (1.34, 0.16, 1.39), EDGE, 0.08)
        dial(u, 1.06, 3.72, 0.51)
        if tier >= 2 or not i:
            terminal(u, 0.23, 2.11)
        else:
            part((u, 0.57, 1.56), (1.32, 1.22, 2.34), WALL, 0.09)
            for j in range(7):
                part((u, -0.05, 1.22 + 0.158 * j), (0.89, 0.08, 0.08), BLACK)
        if tier == 3:
            for j in range(5):
                part(
                    (u - 0.43 + j * 0.214, 1.05, 4.57),
                    (0.15, 0.14, 0.16),
                    GOLD if j == 4 else MINT,
                    0.02,
                    glow=1.6,
                )
    light((x, -0.18, 2.56), (x, 1.5, 4), (0.21, 1, 0.68), 55, 2.1)


def cooling(x, tier):
    for i in range(-1, 2):
        u = x + i * 1.53
        pipe([(u, 0.55, 4), (u, 0.55, 4.52), (u, 1, 4.83), (u, 2.18, 4.83)], 0.18, EDGE)
        for z, r, h, c in [
            (0.61, 0.73, 0.4, IRON),
            (2.45, 0.626, 3.49, EDGE),
            (4.17, 0.67, 0.19, BLACK),
            (4.33, 0.55, 0.14, SILVER),
        ]:
            drum(u, 0.55, z, r, h, c)
        for z in (1.18, 3.68):
            drum(u, 0.55, z, 0.668, 0.23, GOLD if tier > 1 else RUST)
        part((u, -0.08, 2.42), (0.31, 0.12, 1.86), BLACK)
        for j in range(5 + tier):
            part(
                (u, -0.152, 1.72 + 0.197 * j),
                (0.183, 0.04, 0.14),
                MINT if j < 5 + i else ICE,
                0.01,
                glow=1.3,
            )
        if tier == 3:
            dial(u, -0.15, 3.79, 0.3)


def configure_cycles(scene):
    # Cycles and the colour management presets are registered by Blender at runtime.
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.58


def render(root, tier, size):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials.clear()
    meshes.clear()
    scene = bpy.context.scene
    assert scene is not None
    scene.world = bpy.data.worlds.new("Vault")
    scene.world.color = (0.082, 0.11, 0.14)
    configure_cycles(scene)
    scene.render.resolution_x = 1024 if size == 3 else 1536
    scene.render.resolution_y = {3: 1024, 6: 768, 9: 512}[size]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 94
    width = size * 2
    cam = bpy.data.cameras.new("Cutaway")
    scene.camera = bpy.data.objects.new("Cutaway", cam)
    link(scene.camera)
    scene.camera.location = (0, -22, 4.25)
    scene.camera.rotation_euler = (pi / 2, 0, 0)
    cam.shift_y = -1.35 / width
    cam.lens = 22 * cam.sensor_width / width
    for s in (-1, 1):
        part((s * (width / 2 + 0.08), 0, 3), (0.25, 6, 6.8), IRON)
    for x in range(3 - size, size, 6):
        bay(x, tier)
    core = -3 if size == 6 else 0
    reactor(core, tier)
    if size >= 6:
        controls(size - 3, tier)
    if size == 9:
        cooling(-6, tier)
    if size == 3:
        terminal(1.87, -0.64, 1.62)
    for s in (-1, 1):
        u = s * (width / 2 - 1.16)
        for i in (-1, 1):
            pipe(
                [
                    (u + i * 0.67, -1.28, 0.39),
                    (u + i * 0.67, -1.28, 1.04),
                    (u + i * 0.6, -1.28, 1.14),
                    (u + i * 0.48, -1.28, 1.14),
                    (u, -1.28, 1.14),
                ],
                0.048,
                BLACK,
            )
        part((u, -1.28, 0.8), (1.35, 0.07, 0.072), RUST)
    root.mkdir(parents=True, exist_ok=True)
    stem = root / f"nuclear-reactor-t{tier}-s{size}-blender-v1"
    scene.render.filepath = str(stem.with_suffix(".webp"))
    preferences = bpy.context.preferences
    assert preferences is not None
    preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(stem.with_suffix(".blend")), compress=True)
    bpy.ops.render.render(write_still=True)


args = sys.argv[sys.argv.index("--") + 1 :]
for level in [int(args[1])] if len(args) > 1 else [1, 2, 3]:
    for cells in [int(args[2])] if len(args) > 2 else [3, 6, 9]:
        render(Path(args[0]).resolve(), level, cells)
