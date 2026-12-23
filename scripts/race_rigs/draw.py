# /// script
# dependencies = ["pillow>=11", "numpy>=2", "scipy>=1.13"]
# ///
"""Rebuild with uv run scripts/race_rigs/draw.py, then run scripts/build_race_rigs.py.

All traces use portrait pixels. The two fist sheets are source art, so the
rebuild needs no network access or credentials after installing dependencies.
Each recipe gives the pivots, fist column and size, visible polygons in
occlusion order, then radii for the near and far arm and leg chains. The
palette supplies skin, shirt, trousers, boots and optional segment overrides.
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT.parents[1] / "backend/app/static/dweller_images/base"
SIZE = (300, 600)
Y, X = np.indices(SIZE[::-1]) + 0.5
JOINTS = "neck hips shoulder elbow wrist backShoulder backElbow backWrist hip knee ankle backHip backKnee backAnkle floor"
PROMPT = """Create a transparent game sprite sheet of SIX SEPARATE CLOSED FISTS ONLY, no other body parts. Landscape canvas, evenly spaced 3 columns by 2 rows aligned on a regular grid with wide empty margins around EVERY fist, no labels. Reference shows the three characters in column order. Top row their viewer-left hands, bottom row their viewer-right hands. ALL fists hanging down vertically from a short wrist at the TOP, knuckles pointing DOWN. Top row see back of clenched fist, thumb on right edge; bottom row palm side with thumb across curled fingers. Column 1 a slim mottled taupe tan brown scarred bare ghoul hand. Column 2 a bulky mustard yellow olive green bare mutant hand. Column 3 a narrow articulated bone-white robot hand, segmented ivory finger plates with black cable joints. No cuffs, no sleeves. Exact flat vintage cartoon style from reference with bold smooth near-black brown outlines around the silhouette, simplified stubby rounded fingers curled tight, restrained flat shadow, no highlights, no shading gradient, no drop shadows. Just 6 compact readably iconic closed fists on transparent."""


def polygon(points):
    mask = Image.new("1", SIZE)
    ImageDraw.Draw(mask).polygon(points, fill=1)
    return np.asarray(mask)


def core(mask):
    labels, _ = ndimage.label(mask, np.ones((3, 3)))
    return labels == np.argmax(np.bincount(labels.ravel())[1:]) + 1


def distance(center):
    return np.hypot(X - center[0], Y - center[1])


def axis(a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = np.hypot(dx, dy)
    along = ((X - a[0]) * dx + (Y - a[1]) * dy) / length
    across = ((X - a[0]) * dy - (Y - a[1]) * dx) / length
    return along, across, length


def capsule(a, b, ra, rb):
    along, across, length = axis(a, b)
    return (
        (distance(a) <= ra)
        | (distance(b) <= rb)
        | (
            (along >= 0)
            & (along <= length)
            & (np.abs(across) <= ra + (rb - ra) * along / length)
        )
    )


def rgb(value):
    return np.array(list(bytes.fromhex(value.lstrip("#"))))


class Body:
    def __init__(self, stem, column, positions, ink, width, alt=False):
        self.name = stem.lower().replace("_", "-") + ("-alt" if alt else "")
        self.column = column
        self.joints = dict(zip(JOINTS.split(), positions, strict=True))
        self.ink, self.width = ink, width
        path = SOURCE / f"FOS_Dw_Default_{stem}.webp"
        if alt:
            path = next(
                (SOURCE.parent / "variants/non_human").glob(f"*/{path.stem}_Alt.webp")
            )
        self.src = np.array(Image.open(path).convert("RGBA"))
        self.parts = {}
        self.free = self.src[:, :, 3] > 8

    def take(self, path, *, limb=False):
        mask = polygon(path) & self.free
        if limb:
            mask = core(mask)
        self.free[mask] = False
        return mask

    def paint(self, name, visible, fill, color, *, overlap=None, smooth=1):
        """Keep the traced interior, complete hidden areas, and ink only exposed contours."""
        mask = visible | fill
        ys, xs = np.where(mask)
        roi = np.s_[
            max(0, ys.min() - 8) : ys.max() + 9, max(0, xs.min() - 8) : xs.max() + 9
        ]
        solid = mask[roi] & ((self.src[roi][:, :, 3] > 95) | fill[roi])
        blurred = ndimage.gaussian_filter(solid.astype(float), smooth)
        shape = ndimage.binary_fill_holes(core(blurred > 0.48))
        depth = ndimage.distance_transform_edt(shape)
        src = self.src[roi]
        data = np.zeros_like(src)
        data[:, :, :3] = rgb(color)
        trace = visible[roi] & (src[:, :, 3] > 120)
        data[trace, :3] = src[trace, :3]

        edge = np.clip(self.width + 0.42 - depth, 0, 1)
        if overlap is not None:
            edge[overlap[roi]] = 0
        ink = rgb(self.ink)
        # Preserve original linework where it already covers the silhouette.
        mix = edge[:, :, None]
        data[:, :, :3] = (
            data[:, :, :3] * (1 - mix) + np.minimum(ink, data[:, :, :3]) * mix
        )
        alpha = np.clip((blurred - 0.5) * smooth * 2.65 + 0.5, 0, 1)
        data[:, :, 3] = np.where(ndimage.binary_dilation(shape), alpha * 255, 0)
        # Keep the source's antialiased exterior and its original ink wherever the cut follows it.
        outer = (
            trace
            & shape
            & (ndimage.distance_transform_edt(src[:, :, 3] > 90) <= self.width + 1)
        )
        data[outer] = src[outer]
        data[data[:, :, 3] == 0] = 0
        out = np.zeros_like(self.src)
        out[roi] = data
        self.parts[name] = out

    def fist(self, name, wrist, elbow, size):
        index = self.column
        row = int(name.startswith("back"))
        left = (index if index < 3 else index - 3) * 128
        sheet = Image.open(ROOT / ("fists.png" if index < 3 else "gloves.png"))
        tile = sheet.crop((left, 128 * row, left + 128, 128 * row + 128))
        fist = tile.crop(tile.getbbox()).resize(size, Image.Resampling.LANCZOS)
        # Match the lit knuckles to the skin in this particular portrait.
        if index in (1, 4, 5):
            pixels = np.array(fist)
            target = rgb(
                {
                    1: "b1a052",
                    4: "aea072",
                    5: ("e4cdb6" if "gen2" in self.name else "eccaa5"),
                }[index]
            )
            light = pixels[:, :, 0] > 100
            ref = np.percentile(pixels[light, :3], 75, axis=0)
            pixels[light, :3] = np.clip(pixels[light, :3] * target / ref, 0, 255)
            fist = Image.fromarray(pixels)
        x, y = wrist
        canvas = Image.new("RGBA", SIZE)
        canvas.paste(fist, (x - size[0] // 2, y - round(size[1] * 0.16)))
        tilt = np.degrees(np.arctan2(x - elbow[0], y - elbow[1]))
        self.parts[name] = np.array(
            canvas.rotate(tilt, Image.Resampling.BICUBIC, center=wrist)
        )

    def chain(self, visible, far, arm, radii, colors, size=None):
        def side(key):
            return "back" + key[0].upper() + key[1:] if far else key

        a, b, c = (
            self.joints[side(k)]
            for k in (
                ("shoulder", "elbow", "wrist") if arm else ("hip", "knee", "ankle")
            )
        )
        upper, lower, end = (
            ("upperArm", "forearm", "hand") if arm else ("thigh", "shin", "foot")
        )
        r0, r1, r2 = radii
        f, g, h = colors
        # Divide on the angle bisector, keeping full circles at each pivot.
        along, across, length = axis(a, b)
        down, offset, span = axis(b, c)
        mid = (along - length + down) * 0.5
        db, dc = distance(b), distance(c)
        top = capsule(a, b, r0, r1)
        bottom = capsule(b, c, r1, r2)
        # A receding boot can cross the angled ankle cut.
        distal = (down > span) & (Y > c[1] - r2 * 1.6)
        if not arm:
            distal |= Y > c[1] + r2
        first = visible & ~distal & ((mid <= 0) | (db < r1))
        second = visible & ((~distal & ((mid > 0) | (db < r1))) | (dc < r2))
        last = visible & (distal | (dc < r2))
        # Taper each side into the shared round cap, avoiding projections from the other limb.
        first &= (mid < -r1 * 1.2) | (db <= r1 + np.maximum(0, -mid) * 0.86)
        second &= ((mid > r1 * 1.2) | (db <= r1 + np.maximum(0, mid) * 0.86)) & (
            (down < span - r2 * 0.72) | (dc <= r2 + np.maximum(0, span - down) * 0.48)
        )
        last &= (down > span + r2 * 0.6) | (dc < r2 + np.maximum(0, down - span) * 0.45)
        if not arm:
            first &= (np.abs(across) < 1.35 * np.maximum(r0, r1)) & (along > -r0)
            second &= np.abs(offset) < 1.34 * max(r1, r2)
        if not arm and far:
            first &= top
            # A receding heel lies above its ankle in some of the portraits.
            last |= visible & (Y > c[1] - r2 * 0.69) & (np.abs(X - c[0]) < r2 * 1.5)
        # In these portraits a boot or torn coat crosses the other leg.
        if self.name.startswith("ghoul-male-sane") and not arm:
            first &= top
            second &= bottom
        if self.name.startswith("supermutant-male-behemoth") and not arm:
            first &= top
        if self.name.startswith("supermutant-male-mild") and not arm and far:
            last &= (X > 65) | (Y > 500)
        if not arm:
            last |= visible & (Y > c[1] + r2 * 0.26)
        if arm and far and self.name.startswith("ghoul-"):
            first &= np.abs(across) < r0 * 1.21
            second &= np.abs(offset) < max(r1, r2) * 1.39
        if self.name.startswith("ghoul-female-") and arm and not far:
            last &= distance(c) < 57
        if self.name.startswith("ghoul-female-feral") and arm and not far:
            first = visible & ((along < length) | (db < r1)) & (Y < 265)
            second = (
                visible & (down > -r1) & (down <= span + r2) & (np.abs(offset) < 22)
            )
            last = visible & ((Y > 288) | (dc < r2)) & (X < 120)
        if self.name.startswith("ghoul-male-feral") and not arm and far:
            last = visible & ((Y > c[1] - 10) | (dc < r2)) & (X < 120)
            second &= bottom
        if self.name.startswith("ghoul-male-feral") and arm and far:
            last |= visible & (X > 209) & (Y >= 300) & (Y < 348)
            last &= (X > 232) | (Y < 344)
        if self.name.startswith("synth-gen1") and not arm:
            last |= visible & (Y > c[1] - 7)
            second |= (
                visible & (Y > c[1] - 36) & (Y < c[1] + 4) & (np.abs(offset) < r2 + 4)
            )
        if (
            self.name.startswith("synth-")
            and not arm
            and not self.name.startswith("synth-gen1")
        ):
            last |= visible & (Y > c[1] - r2 * 0.8) & (np.abs(X - c[0]) < 31)
            first &= top
            second &= np.abs(offset) < max(r1, r2) * 1.16
        if (
            self.name.startswith("synth-")
            and arm
            and not self.name.startswith("synth-gen1")
        ):
            last &= distance(c) < 59
        # Only the hidden side of a joint gets a full ring of ink.
        elbow_top = (db < r1 + 1) & (mid >= r1 * 0.34)
        elbow_bottom = (db < r1 + 1) & (mid <= -r1 * 0.34)
        ankle = (dc < r2 + 1) & (down >= span + r2 * 0.33)
        self.paint(
            side(upper), first, top, f, overlap=None if arm else elbow_top, smooth=1.35
        )
        if self.name.startswith("synth-gen1") and far and not arm:
            # Continue the enamel bevel in the crossing leg's local coordinates.
            panel = self.parts[side(upper)]
            hidden = top & ~first & (panel[:, :, 0] > 160)
            band = np.clip((along - 6) * 0.55, 0, 1) * np.clip(
                (length - 12 - along) * 0.55, 0, 1
            )
            light = (
                14 * np.exp(-(((across - 3) / 4) ** 2))
                - 36 * (across < -6)
                - 132 * np.exp(-(((across + 6) / 0.9) ** 2))
            )
            shade = np.where((along < 6) | (along > length - 12), -145, light * band)
            panel[hidden, :3] = np.clip(panel[hidden, :3] + shade[hidden, None], 0, 255)
        if arm and self.name.startswith("supermutant"):
            # The forearm is on top. Inset its uninked cap to reveal the
            # upper arm's ink at the outside of a bend.
            inset = self.width * np.clip(-mid / (r1 * 0.62), 0, 1)
            inside = (mid > 0) | (db <= r1 - inset)
            second &= inside
            bottom &= inside
        self.paint(
            side(lower),
            second,
            bottom,
            g,
            overlap=(elbow_bottom | ankle if arm else ankle),
            smooth=1.15,
        )
        self.paint(side(end), last, dc < r2, h, smooth=0.85)
        if arm:
            self.fist(side("fist"), c, b, size)

    def save(self):
        directory = ROOT / "layers" / self.name
        directory.mkdir(parents=True, exist_ok=True)
        for key, data in self.parts.items():
            mask = data[:, :, 3] > 100
            if not mask.any() or not np.array_equal(core(mask), mask):
                raise ValueError(f"Missing or detached artwork on {self.name}/{key}")
            Image.fromarray(data).save(directory / f"{key}.png")


def trace(
    stem,
    alt,
    joints,
    hand,
    size,
    head,
    arm,
    chest,
    leg,
    belt,
    arm_width,
    leg_width,
    colors,
    skirt=None,
    tail=None,
    far_arm=None,
    waist=None,
    near_first=False,
):
    """Paths describe ownership in the posed portrait. The widths restore occluded joints."""
    skin, shirt, pants, boot = colors[:4]
    arms = colors[4] if len(colors) > 4 else (skin, skin, skin)
    legs = colors[5] if len(colors) > 5 else (pants, pants, boot)
    ink, width = ("26170e", 3) if not stem.startswith("Synth") else ("1d1917", 2)
    b = Body(stem, hand, joints, ink, width, alt)
    neck, hips, shoulder, _, _, far, _, _, hip, _, _, other = joints[:12]
    head_pixels = b.take(head)
    near = b.take(arm, limb=True)
    front = b.take(chest)
    far_pixels = b.take(
        far_arm
        or [
            far[0] - 21,
            far[1] - 90,
            300,
            far[1] - 90,
            300,
            420,
            far[0] + 14,
            420,
            far[0] + 8,
            312,
            far[0] - 15,
            262,
        ],
        limb=True,
    )
    if "Behemoth" in stem:
        # The two hanging panels share the belt line, never the bare thigh.
        front |= b.take([110, 219, 190, 219, 194, 246, 109, 238])
    if skirt:
        b.paint("extras", b.take(skirt), np.zeros_like(b.free), shirt)
    if tail:
        b.paint("backExtras", b.take(tail), np.zeros_like(b.free), shirt)
    # The Gen 1 ball joint covers its socket. Belts otherwise cover the thighs.
    if near_first:
        thigh = b.take(leg)
        waist_pixels = b.take(belt, limb=True)
    else:
        waist_pixels = b.take(belt, limb=True)
        thigh = b.take(leg)
    other_leg = b.free
    center = (int((shoulder[0] + far[0]) / 2), int((shoulder[1] + far[1]) / 2))
    girth = waist or int((far[0] - shoulder[0]) * 0.38)
    # The chest continues behind the raised near arm and narrows towards the waist.
    cap = int(arm_width[0][0] * 0.78)
    shoulder_line = capsule((shoulder[0] + cap // 2, shoulder[1]), center, cap, girth)
    shoulder_line |= capsule(
        (shoulder[0] + cap // 2, shoulder[1]),
        (hips[0], hips[1] - girth - 21),
        cap,
        girth - 4,
    )
    # Short neck and waist overlaps keep the face and the belt seated when leaning.
    collar = capsule(neck, center, 15, 23)
    torso = (
        shoulder_line
        | collar
        | capsule(center, (hips[0], hips[1] - girth - 21), girth, girth - 3)
    )
    torso &= (Y < hips[1] - 24) & (
        (X < far[0] - int(arm_width[1][0] * 0.66)) | (Y > far[1] + arm_width[1][0])
    )
    front |= waist_pixels & torso
    b.paint("head", head_pixels, distance(neck) < 12, skin, smooth=0.65)
    b.paint(
        "torso",
        front,
        torso,
        shirt,
        smooth=1.65,
        overlap=(Y > hips[1] - 27) & (np.abs(X - hips[0]) < girth * 0.68),
    )
    b.paint(
        "pelvis",
        waist_pixels,
        capsule(hip, other, leg_width[0][0], leg_width[1][0])
        | (distance(hips) < girth),
        ("59402d" if "Feral" in stem else pants),
        smooth=1.55,
    )
    for i, pixels in enumerate((near, far_pixels)):
        b.chain(pixels, bool(i), True, arm_width[i], arms, size)
    for i, pixels in enumerate((thigh, other_leg)):
        b.chain(pixels, bool(i), False, leg_width[i], legs)
    return b


# Portrait paths are grouped by landmark, in pixel coordinates.
# fmt: off
def mutant_male_average(alt):
    return trace("SuperMutant_Male_Average",alt,[
        (171,147),(156,326),(77,189),(47,255),(45,324),(228,183),(244,260),(259,328),
        (164,338),(183,416),(202,496),(135,337),(128,410),(85,477),557
    ],1,(58,67),
    [111,30,239,32,225,141,216,158,207,164,181,165,164,159,150,147,144,135,143,122,131,120,119,94],
    [1,96,99,97,112,130,122,141,131,162,119,178,111,194,105,216,110,220,106,239,91,259,71,273,79,304,85,396,3,397],
    [81,120,208,91,219,142,227,167,232,207,229,231,220,247,218,261,207,281,202,297,97,277,100,262,89,253,83,234],
    [132,348,195,338,259,453,294,570,158,576,157,452,151,412],
    [88,274,207,297,202,349,196,354,174,350,139,387,119,372,91,340],
    [(34,24,18),(30,24,18)],[(29,26,23),(29,24,20)],
    ("a4994d","a4994d","40392a","493427"),
    skirt=[79,296,134,306,127,343,121,339,116,361,91,360,81,336],
    far_arm=[211,131,299,145,299,406,222,401,216,307,208,253,211,210],waist=46)


def ghoul_male_sane(alt):
    return trace("Ghoul_Male_Sane",alt,[
        (155,181),(158,346),(100,223),(83,270),(61,342),(191,224),(208,267),(236,329),
        (160,358),(177,433),(190,503),(139,358),(125,422),(94,489),566
    ],3,(41,51),
    [65,20,225,20,223,183,177,183,169,182,170,197,162,202,138,188,132,172,115,164,85,162],
    [24,196,99,200,104,200,108,205,109,217,114,226,117,238,118,246,101,278,94,322,81,386,71,400,25,402],
    [96,154,190,150,220,208,209,221,202,251,199,276,199,297,205,334,181,336,180,314,155,315,153,333,92,338,99,304,110,269,106,236,102,211],
    [136,361,182,354,201,457,269,570,162,587,148,453,138,411],
    [114,279,190,285,185,371,146,359,137,393,105,372],
    [(18,17,11),(16,15,11)],[(22,21,18),(22,20,16)],
    ("9b7c62","60462f","473c30","493324",("60462f","60462f","392d24")),
    skirt=[36,327,151,326,145,364,137,401,125,443,110,474,100,469,96,456,60,462,40,445],
    tail=[181,323,209,329,222,460,194,457,184,425,180,398,186,371],waist=36)


def synth_gen1(alt):
    return trace("Synth_Gen1",alt,[
        (147,155),(146,306),(107,189),(72,265),(62,323),(187,191),(201,264),(230,319),
        (130,306),(169,412),(189,535),(165,309),(130,410),(77,496),574
    ],2,(37,53),
    [92,20,214,19,219,155,164,154,161,165,158,168,131,166,126,163,130,144,132,131,111,128,92,102],
    [32,157,98,166,108,169,116,173,121,180,121,194,116,202,107,206,85,254,88,281,77,323,93,393,29,394],
    [92,153,173,156,180,177,186,197,187,216,181,227,177,242,172,252,165,286,126,277,119,249,109,240,103,208],
    [102,298,113,290,127,290,137,298,143,311,153,313,160,327,165,344,170,361,177,386,180,395,197,403,214,506,273,578,158,590,148,451,150,421,151,408,152,401,144,394,140,385,134,373,129,362,118,340,114,321],
    [108,262,190,281,186,321,168,325,156,324,130,319,107,320],
    [(16,11,7),(13,11,7)],[(17,15,10),(14,13,10)],
    ("484039","b8ac9c","dfd4c4","a99c8b",("484039","484039","484039")),
    far_arm=[167,170,270,165,270,391,208,396,188,305,176,251],waist=21,near_first=True)

def mutant_female_average(alt):
    return trace("SuperMutant_Female_Average",alt,[
        (148,135),(151,312),(76,198),(49,265),(45,339),(208,195),(225,266),(250,332),
        (122,328),(160,431),(166,508),(173,333),(124,434),(86,497),573
    ],1,(48,57),
    [61,10,220,20,220,143,189,158,153,156,131,142,115,147,79,150],
    [9,126,96,137,119,159,123,181,108,205,103,228,89,269,70,313,77,410,5,403],
    [84,133,198,122,204,173,223,204,227,232,207,258,197,290,188,296,108,282,92,232],
    [74,306,134,312,166,342,178,380,184,416,204,474,263,577,156,587,133,459,124,430,89,393],
    [86,270,216,282,202,345,156,344,111,313,72,339],
    [(25,19,14),(21,18,15)],[(29,22,22),(28,21,18)],
    ("b09e4f","49372c","48382d","432f22"),
    far_arm=[189,150,300,142,290,404,221,408,207,319,199,273,188,228],waist=43)


def mutant_female_behemoth(alt):
    return trace("SuperMutant_Female_Behemoth",alt,[
        (166,85),(158,277),(75,151),(46,235),(49,309),(223,151),(237,240),(262,301),
        (133,297),(149,389),(158,503),(177,299),(132,391),(85,472),579
    ],1,(63,66),
    [83,9,238,0,224,95,188,106,152,85,127,99,95,107],
    ([7,93,86,80,111,115,129,145,126,178,99,216,82,236,85,298,98,374,11,385] if not alt else
     [10,93,86,95,110,114,119,140,119,177,104,210,77,238,86,293,96,377,6,380]),
    [81,74,196,75,221,136,235,174,229,209,202,221,194,246,116,243,102,220,91,193],
    [85,268,154,269,177,321,174,393,197,431,243,571,210,592,126,586,118,496,115,428,127,378,90,338],
    [88,218,210,234,210,280,91,273],
    [(35,28,24),(30,25,22)],[(36,27,29),(31,24,22)],
    ("b5a65e","493728","b5a65e","523a29",("b5a65e","674735","b5a65e"),("b5a65e","b5a65e","553c2f")),
    skirt=[81,262,132,258,159,266,200,266,219,322,185,346,148,337,116,265,88,323],
    far_arm=[194,95,288,79,305,380,232,386,215,301,196,243,192,189],waist=47)


def mutant_female_mild(alt):
    return trace("SuperMutant_Female_Mild",alt,[
        (145,130),(152,315),(99,192),(65,258),(53,324),(206,189),(225,260),(250,324),
        (127,332),(152,425),(172,509),(174,332),(126,424),(92,490),580
    ],1,(46,56),
    [43,14,217,3,216,134,181,150,153,139,125,136,121,155,47,155],
    [27,165,107,154,114,198,104,231,87,261,79,301,86,390,18,399],
    [89,150,176,129,196,167,205,216,212,241,202,273,203,302,106,290,96,241],
    [74,303,119,309,156,341,177,391,191,437,211,503,259,573,143,598,136,470,112,413,85,390],
    [83,267,218,280,203,347,160,337,132,319,84,311],
    [(21,16,12),(20,16,12)],[(28,21,19),(26,19,17)],
    ("ac9c51","a8984c","443428","422c1f"),
    far_arm=[177,139,290,136,294,400,224,405,214,304,190,250,174,219],waist=38)



def mutant_male_behemoth(alt):
    return trace("SuperMutant_Male_Behemoth",alt,[
        (170,92),(156,295),(65,137),(40,226),(44,302),(228,144),(249,230),(267,310),
        (140,326),(150,399),(169,493),(176,320),(134,398),(93,478),565
    ],1,(67,71),
    [131,23,214,23,211,100,184,105,164,98,148,82,145,62],
    [2,62,119,49,138,90,141,114,118,150,100,189,91,218,78,247,81,294,90,371,2,382],
    [101,63,190,53,215,95,226,138,232,185,222,225,214,255,98,253,94,212],
    [96,325,163,300,174,337,182,403,215,474,261,566,142,591,121,489,120,442,124,390],
    [88,227,226,232,224,297,84,301],
    [(37,29,24),(30,26,23)],[(34,30,26),(28,23,22)],
    ("aaa253","a19947","a59c48","473326",("aaa253","50392a","aba450"),("a59c48","493524","493524")),
    skirt=[80,291,141,289,172,317,181,358,162,357,143,360,96,383,82,377],
    tail=[139,287,220,284,228,370,197,383,174,374,161,342],
    far_arm=[196,70,299,59,300,397,231,399,225,335,219,280,216,212],waist=51)


def mutant_male_mild(alt):
    return trace("SuperMutant_Male_Mild",alt,[
        (158,152),(147,323),(89,209),(58,267),(54,332),(210,203),(228,264),(248,333),
        (131,343),(155,423),(183,504),(165,341),(122,422),(92,494),568
    ],1,(47,55),
    [73,24,219,19,210,164,181,168,147,156,121,147,102,142],
    [24,172,94,170,109,185,113,215,101,250,81,279,74,302,91,392,23,398],
    [85,137,181,141,204,162,194,214,205,241,197,272,197,308,93,293,88,249],
    [85,302,140,308,171,362,188,436,205,477,252,563,156,581,138,464,113,396],
    [85,278,211,291,199,340,158,337,129,318,85,314],
    [(24,20,13),(22,18,14)],[(28,23,21),(25,22,17)],
    ("b5a54e","b5a54e","493728","402e21"),
    far_arm=[180,139,285,141,290,407,220,405,205,329,192,257],waist=41)



def ghoul_female_sane(alt):
    return trace("Ghoul_Female_Sane",alt,[
        (150,169),(153,339),(105,219),(80,278),(61,347),(184,220),(202,274),(228,333),
        (129,349),(164,435),(189,517),(169,347),(133,429),(95,495),577
    ],3,(36,48),
    [67,25,226,10,231,183,168,181,150,176,130,169,93,176],
    [44,184,100,188,113,207,121,235,107,264,99,303,74,340,82,374,72,402,31,406],
    [82,173,143,157,195,173,198,229,189,265,186,299,193,333,180,336,179,313,157,315,151,333,92,330,118,282,100,241],
    [94,313,147,317,172,378,189,424,214,490,270,565,166,591,145,468,133,420,107,388],
    [93,303,203,300,188,366,142,339,102,323],
    [(17,15,11),(15,14,11)],[(25,19,17),(22,18,15)],
    ("aca071","514633" if alt else "524827","42372c","422f24",("524827","9c8c67","3a3026")),
    skirt=([100,310,153,311,133,370,113,405,91,474,38,469,30,424] if alt else [91,320,154,318,145,363,115,356,111,345,84,365]),
    tail=([184,325,208,310,239,472,206,482,183,407,177,356] if alt else [183,324,201,312,206,372,187,366]),
    far_arm=[182,174,258,198,277,391,232,386,204,330,196,289,177,242],waist=32)


def ghoul_female_wild(alt):
    return trace("Ghoul_Female_Wild",alt,[
        (157,182),(136,337),(101,216),(69,280),(61,338),(181,230),(191,290),(218,332),
        (120,348),(161,424),(182,512),(151,347),(132,419),(81,485),580
    ],3,(39,52),
    [57,24,266,23,261,225,199,207,167,203,145,187,121,188,102,174,81,186,53,155],
    [45,183,106,185,119,201,120,225,98,266,90,307,73,330,88,376,74,405,38,414],
    [80,181,141,165,198,194,201,225,189,260,179,302,190,327,160,326,154,308,93,318,115,267,104,220],
    [81,314,154,333,166,380,193,411,209,496,270,586,156,590,138,456,150,430,110,389],
    [80,288,172,296,177,349,148,345,110,324,88,322],
    [(17,14,11),(14,12,10)],[(21,17,14),(20,16,14)],
    ("987455","574731","514023","432f21",("574329","906744","423124"),("574526","76543c","493225")),
    skirt=([82,308,135,314,119,370,84,457,58,490,6,468,23,402] if alt else [80,306,121,313,106,341,93,332,74,364]),
    tail=([169,312,193,310,201,414,173,387] if alt else [163,314,178,315,182,365,170,344]),
    far_arm=[177,203,236,241,275,398,219,395,193,330,172,312,181,261],waist=31)


def ghoul_female_feral(alt):
    skin="ac9b70"
    return trace("Ghoul_Female_Feral",alt,[
        (165,169),(129,328),(111,194),(44,251),(71,290),(188,217),(205,277),(239,304),
        (149,343),(183,406),(184,530),(107,345),(107,427),(46,490),576
    ],4,(43,53),
    [86,30,268,25,258,210,221,220,205,204,181,199,153,170,137,172,108,173],
    [18,220,77,168,117,151,138,171,132,203,104,221,65,248,90,281,118,302,104,328,55,337,12,281],
    [78,164,158,144,197,199,190,249,184,275,163,300,156,320,100,305,70,283,96,234],
    [137,312,185,343,211,380,212,501,253,586,151,590,164,447,168,414,134,380],
    [74,272,168,299,184,338,136,330,110,345,63,353],
    [(20,14,11),(15,13,11)],[(21,16,12),(19,16,13)],
    (skin,"5c4434",skin,skin,(skin,skin,skin)),
    skirt=([65,310,122,314,105,370,66,455,18,503,1,496,0,381] if alt else [58,311,123,318,100,346,77,390,39,419]),
    tail=([168,320,203,329,253,489,208,524,205,472,206,418,189,367] if alt else [124,319,150,327,158,416,137,415]),
    far_arm=[180,183,266,229,294,353,223,345,192,293,180,250],waist=30)



def ghoul_male_wild(alt):
    return trace("Ghoul_Male_Wild",alt,[
        (160,177),(152,351),(108,210),(75,270),(57,329),(187,220),(208,274),(230,329),
        (153,364),(177,434),(199,517),(136,362),(133,417),(89,490),566
    ],3,(42,52),
    [83,15,265,21,264,213,199,205,169,191,158,176,138,156,100,143],
    [27,220,99,169,124,171,124,215,99,267,86,303,69,321,89,391,28,395],
    [88,169,173,136,221,207,201,222,191,261,185,307,192,345,125,344,95,339,108,268],
    [104,353,175,344,198,384,215,454,217,488,283,567,161,584,160,432],
    [88,308,182,308,196,350,128,372,88,366],
    [(19,17,12),(15,15,11)],[(22,17,17),(22,17,16)],
    ("a17d61","61462f","57422d","463123",("62482f","967459","382921"),("59432d","83674b","463123")),
    skirt=([89,324,139,340,112,409,86,453,31,467,50,411] if alt else [84,321,135,325,113,398,73,430,61,408]),
    tail=([167,320,194,323,251,477,214,449,185,393] if alt else [162,318,187,326,209,422,177,389]),
    far_arm=[181,187,268,232,284,398,213,392,210,344,182,314,178,263],waist=34)


def ghoul_male_feral(alt):
    skin="ab9c6e"
    return trace("Ghoul_Male_Feral",alt,[
        (160,163),(145,315),(108,176),(75,232),(41,291),(226,212),(259,255),(257,309),
        (136,343),(148,410),(133,534),(174,347),(157,422),(87,492),574
    ],4,(53,61),
    [117,30,261,24,258,171,230,178,223,218,184,219,163,204,149,177,132,162,111,142],
    [9,254,58,175,88,144,127,151,130,193,99,216,78,268,53,277,72,358,1,366],
    [72,150,165,129,225,166,235,207,216,241,198,277,195,298,170,307,93,284,107,235],
    [90,311,141,314,170,375,167,430,150,501,191,574,100,584,111,511,110,453,125,412],
    [90,268,206,286,202,357,168,374,137,322,93,378],
    [(19,14,11),(20,15,14)],[(23,19,13),(20,15,12)],
    (skin,"614935" if alt else skin,skin,skin),
    skirt=([92,284,148,299,111,396,78,461,21,488,26,402] if alt else [90,306,147,305,110,363,94,413,60,411]),
    tail=([182,290,211,293,219,343,272,455,255,459,206,409,185,367] if alt else [175,322,208,319,218,432,188,381]),
    far_arm=[202,179,299,166,300,398,232,389,237,354,212,347,208,312,224,293,205,263],waist=36)



def synth_female_gen2(alt):
    suit="625345" if alt else "676568"
    return trace("Synth_Female_Gen2",alt,[
        (144,155),(147,312),(100,203),(85,268),(70,334),(183,206),(202,268),(230,325),
        (125,326),(162,436),(184,532),(167,325),(134,431),(89,506),581
    ],5,(32,44),
    [52,11,228,12,231,173,158,165,140,160,83,172,56,143],
    [66,201,96,182,109,190,118,214,110,245,102,278,94,310,82,335,91,401,39,402],
    [85,173,116,152,168,146,192,190,193,232,187,258,181,287,121,287,103,240],
    [98,284,141,296,159,337,179,411,199,488,253,560,167,595,139,462,141,439,111,386],
    [92,262,200,268,195,334,151,329,126,305,84,313],
    [(15,11,8),(13,10,8)],[(22,17,14),(20,15,14)],
    ("dfcbb4",suit,"666366","363130",(suit,suit if not alt else "dec7ad","e4cbb1")),
    skirt=[85,285,144,279,135,342,114,419,92,491,50,472,60,389] if alt else None,
    tail=[169,279,200,278,247,464,193,489,176,355] if alt else None,
    far_arm=[171,178,216,170,279,394,227,396,216,330,191,307,188,275,185,235],waist=32)


def synth_male_gen2(alt):
    suit="674c38" if alt else "67666a"
    return trace("Synth_Male_Gen2",alt,[
        (140,155),(143,314),(89,210),(62,280),(52,342),(194,206),(222,281),(242,330),
        (122,337),(153,434),(176,535),(163,335),(136,430),(92,517),577
    ],5,(39,49),
    [68,12,213,8,223,159,175,166,136,156,112,142,88,125],
    [31,189,82,167,99,193,105,224,94,261,81,301,65,343,77,366,74,389,64,399,24,404],
    [82,157,127,125,184,149,205,190,204,233,192,271,192,301,98,300,91,245],
    [90,290,152,307,163,351,180,417,207,509,255,549,254,576,151,593,133,471,128,433,100,388],
    [81,262,198,274,198,355,148,344,118,314,87,313],
    [(18,16,11),(15,15,10)],[(24,21,19),(23,19,16)],
    ("dbc5af",suit,"67666a","373335",(suit,"ddc5ad","e3cbb2")),
    skirt=[92,278,145,280,137,363,105,490,42,491,61,397] if alt else None,
    tail=[178,279,212,287,267,487,191,471,175,355] if alt else None,
    far_arm=[186,165,230,178,282,395,227,398,221,345,204,301,193,260],waist=37)



def synth_female_gen3(alt):
    suit="25242a" if alt else "e7e6e2"
    return trace("Synth_Female_Gen3",alt,[
        (143,167),(149,322),(106,216),(84,277),(67,338),(184,219),(199,277),(228,322),
        (126,340),(162,438),(186,522),(168,335),(129,431),(90,504),573
    ],5,(34,45),
    [47,12,239,19,227,183,164,176,126,174,57,186],
    [48,202,99,191,115,199,120,218,99,276,92,336,74,343,91,403,41,405],
    [78,177,145,151,192,196,200,243,185,272,184,291,194,324,176,344,164,320,154,342,100,318,115,285,98,251],
    [85,306,150,322,172,370,190,433,208,515,257,562,162,588,141,463,129,404],
    [95,260,210,284,196,347,145,338,85,330],
    [(15,11,9),(13,11,9)],[(24,18,16),(20,16,14)],
    ("e9c8a3",suit,"2c2c2c" if alt else "444241","302c2b",(suit,suit,"e8c6a2")),
    skirt=[86,282,147,288,133,368,104,489,34,472,57,363] if alt else None,
    tail=[170,281,200,295,244,503,184,466,173,376] if alt else None,
    far_arm=[174,187,222,197,273,386,240,385,219,322,192,295,182,242],waist=31)


def synth_male_gen3(alt):
    suit="25252a" if alt else "efece9"
    skin="232226" if alt else "e9c39d"
    return trace("Synth_Male_Gen3",alt,[
        (147,169),(149,342),(93,227),(66,285),(50,341),(193,223),(224,286),(245,331),
        (127,360),(162,442),(184,522),(163,353),(125,434),(85,502),571
    ],6 if alt else 5,(39,49),
    [65,28,222,28,216,195,152,183,105,159,80,131],
    [43,190,90,196,106,207,112,235,106,259,84,293,68,338,77,381,68,405,23,402],
    [84,177,139,154,203,196,207,232,193,266,192,306,200,357,172,361,165,346,159,365,95,359,108,309,93,267],
    [94,330,159,342,184,407,195,460,211,508,262,550,169,587,139,448,118,403],
    [93,276,213,287,194,369,140,366,116,360],
    [(18,15,12),(16,14,11)],[(23,19,17),(21,16,15)],
    (skin,suit,"222326" if alt else "3e3b39","332d2b",(suit,"292627",skin)),
    skirt=[80,288,157,303,142,359,99,498,27,453,54,392] if alt else None,
    tail=[176,289,200,295,236,502,182,469,173,380] if alt else None,
    far_arm=[177,186,228,195,290,396,242,398,233,353,195,330,185,273],waist=36)


# fmt: on
GLOVES = {
    "model": "openai/gpt-image-2.6-flare",
    "prompt": "Draw a clean sprite sheet of EIGHT separate cartoon closed fists ONLY. 4 columns x 2 rows, same scale, evenly spaced on solid bright cyan #00ffff background. Downward hanging closed fists with wrist stub at TOP, knuckles at BOTTOM. Top row shows backs of hands with thumb at right, bottom row shows palms with folded thumbs across fingers. Four different materials from left to right in both rows: 1. dark chocolate brown fingerless leather gloves with worn patches and EXPOSED tan skin fingertips. 2. bare sickly olive green undead hands with brown scars. 3. bare light peach skin human fists. 4. solid charcoal black military gloves. Match the flat vintage cartoon reference style, dark thick outlines, short stubby fingers, minimal shading. No props, no arms, no extra text, no shadows, generous spaces between fists.",
    "reported_cost_usd": 0.074685,
}
RECIPES = [
    mutant_male_average,
    mutant_male_mild,
    mutant_male_behemoth,
    mutant_female_average,
    mutant_female_mild,
    mutant_female_behemoth,
    ghoul_male_sane,
    ghoul_male_wild,
    ghoul_male_feral,
    ghoul_female_sane,
    ghoul_female_wild,
    ghoul_female_feral,
    synth_gen1,
    synth_male_gen2,
    synth_female_gen2,
    synth_male_gen3,
    synth_female_gen3,
]


def main():
    manifest = {
        "builtin": {
            "calls": 1,
            "prompt": PROMPT,
            "reported_cost_usd": None,
            "source": "fists.png",
        },
        "openrouter": {
            "attempts": 3,
            "rejected": 2,
            "calls": 1,
            "source": "gloves.png",
            **GLOVES,
        },
        "layers": {},
    }
    joints = {}
    for body in (recipe(alt) for recipe in RECIPES for alt in (False, True)):
        body.save()
        joints[body.name] = body.joints
        sheet = "fists.png" if body.column < 3 else "gloves.png"
        manifest["layers"][body.name] = {
            k: "image generation: " + sheet if k.lower().endswith("fist") else "code"
            for k in body.parts
        }
    for filename, content in [("joints", joints), ("manifest", manifest)]:
        (ROOT / f"{filename}.json").write_text(json.dumps(content, indent=2) + "\n")


if __name__ == "__main__":
    main()
