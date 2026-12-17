import { leanTorso, referenceFrame, renderPortrait } from './portraitRig'
import { solveArm, type Point, type Pose } from './rigActions'
import originalMale from './assets/butch.png'
import originalFemale from './assets/amata.png'
import male from './assets/male-mechanic.webp'
import female from './assets/female-mechanic.webp'
// Paint colors are art data, not UI theme, so they live beside the sheets they match.
import palette from './assets/palette.json'

type Part = 'head' | 'arm' | 'jacket' | 'boot'
type Rig = Record<Part, [number, number, number, number]> & {
  sheet: string
  portrait: string
  center: number
  floor: number
  hip: number
  spread: number
  skin: string
  lips?: boolean
  mouth: Point
  eyes: Point[]
}

export const duration = { walk: 960, idle: 2880, run: 640 }
export type Motion = keyof typeof duration
export type Expression = 'smile' | 'focus' | 'worry' | 'surprise' | 'talk'
export const frames = 32
const { sin, cos, PI, atan2, hypot, acos } = Math
export const crew: Rig[] = [
  {
    portrait: originalMale,
    sheet: male,
    center: 68,
    floor: 291,
    hip: 181,
    spread: 8,
    head: [66, 50, 395, 435],
    jacket: [626, 43, 288, 455],
    arm: [1199, 39, 144, 470],
    skin: palette.skin.male,
    mouth: [354, 360],
    eyes: [
      [309, 280],
      [404, 266],
    ],
    boot: [1125, 693, 317, 227],
  },
  {
    portrait: originalFemale,
    sheet: female,
    center: 80,
    floor: 287,
    hip: 181,
    spread: 8,
    head: [38, 39, 441, 425],
    jacket: [652, 26, 262, 475],
    arm: [1201, 26, 155, 472],
    skin: palette.skin.female,
    lips: true,
    mouth: [382, 348],
    eyes: [
      [345, 280],
      [428, 266],
    ],
    boot: [1140, 665, 288, 229],
  },
]

// Face features use sheet coordinates so they follow the head through every pose.
function face(
  ctx: CanvasRenderingContext2D,
  model: Rig,
  phase: number,
  mood: Expression,
  motion: Motion
) {
  const { skin, lips, mouth, eyes } = model

  const blink = motion === 'idle' && Math.abs(phase - 0.72) < 0.025
  const { ink } = palette
  ctx.lineCap = 'round'
  function shape(path: string, fill: string | null, stroke: string | null = null, width = 8) {
    const line = new Path2D(path)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(line)
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = width
      ctx.stroke(line)
    }
  }

  for (const [i, [x, y]] of eyes.entries()) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(i ? -0.74 : 1, 1)
    if (blink) {
      shape('M-38 -26 Q-4 -44 17 -24 L17 24 Q-4 39 -38 20Z', skin)
      shape('M-22 3 Q-5 14 11 1', null, ink)
    }
    if (mood !== 'smile' && mood !== 'talk') {
      ctx.translate(i ? 9 : -21, -60)
      ctx.scale(i ? 0.76 : 1, i ? 0.68 : 1)
      shape('M-34 29 L-34 -20 Q-4 -23 32 -18 L32 26Z', skin)
      const brow =
        mood === 'focus'
          ? 'M-24 -4 Q1 2 20 18'
          : mood === 'worry'
            ? 'M-22 15 Q7 9 19 -11'
            : 'M-24 4 Q-10 -20 16 -12'
      shape(brow, null, ink, 10)
    }
    ctx.restore()
  }

  ctx.save()
  ctx.translate(...mouth)
  ctx.scale(lips ? 0.9 : 1, lips ? 0.9 : 1)
  shape('M-71 -7 Q-46 -21 0 -12 Q46 -21 67 -10 L63 26 Q0 96 -67 37Z', skin)
  if (lips) {
    const { berry, rose } = palette.lips
    ctx.translate(-5, 15)
    ctx.rotate(-0.045)
    if (mood === 'surprise') {
      shape('M-23 11 C-26 -22 1 -19 5 -15 C29 -22 34 16 19 30 C5 46 -22 35 -23 11Z', berry)
      shape('M-12 9 C-12 -12 16 -12 16 9 C16 29 -12 29 -12 9Z', palette.lips.cavity)
    } else {
      // Keep the upper lip fixed while the jaw opens and closes.
      const opening = mood === 'smile' ? 1 : mood === 'talk' ? 0.52 + 0.48 * sin(phase * 8 * PI) : 0
      if (mood === 'worry') ctx.transform(0.86, 0, 0, 1, 0, 1)
      const corner = mood === 'worry' ? 22 : mood === 'focus' ? 9 : 0
      shape(
        `M-55 ${corner} C-32 4 -20 -23 6 -10 C23 -21 34 0 53 ${corner}
          C36 6 29 18 7 18 Q-22 18 -55 ${corner}Z`,
        berry
      )
      ctx.translate(0, corner)
      ctx.scale(1, 0.48 + opening * 0.52)
      ctx.translate(0, -corner)
      shape(
        `M-55 ${corner} Q3 12 53 ${corner} C34 11 34 43 8 43 C-18 43 -19 23 -55 ${corner}Z`,
        berry
      )
      shape('M-13 30 Q7 37 24 29 Q9 47 -13 30Z', rose)
      shape(`M-55 ${corner} Q5 10 53 ${corner}`, null, palette.lips.line, 5)
      if (opening > 0.05) {
        ctx.scale(1, opening)
        shape(
          'M-34 8 Q6 13 36 7 Q11 42 -34 8Z',
          mood === 'smile' ? palette.lips.teeth : palette.lips.cavity
        )
      }
    }
  } else if (mood === 'smile') {
    shape('M-53 0 Q0 19 51 -3 C38 54 -34 61 -53 0Z', palette.mouth.smile, ink, 9)
    shape('M-53 0 Q0 19 51 -3', null, ink, 6)
  } else if (mood === 'focus' || mood === 'worry') {
    shape(mood === 'focus' ? 'M-36 18 L34 12' : 'M-38 31 Q0 -6 35 24', null, ink, 9)
  } else {
    ctx.translate(4, 20)
    if (mood === 'talk') ctx.scale(1.85, 0.48 + 0.36 * sin(phase * 8 * PI))
    shape('M-20 0 C-22 -36 22 -36 20 0 C22 36 -22 36 -20 0Z', palette.mouth.open, ink, 9)
  }
  ctx.restore()
}

export function render(
  ctx: CanvasRenderingContext2D,
  model: Rig,
  { image, portrait }: { image: HTMLImageElement; portrait: HTMLImageElement },
  art: string,
  phase: number,
  motion: Motion,
  mood: Expression,
  blue: boolean,
  pose?: Pose
) {
  const { center, floor, spread } = model
  const slim = model === crew[1]
  ctx.clearRect(0, 0, 150, 300)
  if (art === 'original')
    return renderPortrait(ctx, portrait, slim, phase - referenceFrame / frames, motion)
  const angle = phase * PI * 2

  const idle = motion === 'idle'
  const run = motion === 'run'
  const gait = pose?.carry ?? (idle ? 0 : 1)
  const bob = (1 - gait) * 1.4 * sin(angle) + gait * (run ? 5 : 3) * cos(angle * 2 - 0.8)
  const hip = model.hip + bob + (pose ? pose.drop + pose.pivot * 5 : 0)
  const stride = slim ? 29 : 32
  ctx.save()
  if (pose) {
    ctx.translate(75, floor)
    ctx.scale(0.76 * pose.facing, 0.76)
    ctx.translate(-center, -floor)
  }
  if (run) ctx.translate(slim ? -2 : 3, 0)

  function part(name: Part, x: number, y: number, width: number, height: number) {
    ctx.drawImage(image, ...model[name], x, y, width, height)
    if (blue && (name === 'jacket' || name === 'arm')) {
      ctx.save()
      ctx.beginPath()
      if (name === 'arm') ctx.rect(x, y, width, height * 0.727)
      else {
        ctx.moveTo(-40, -100)
        ctx.lineTo(40, -100)
        ctx.lineTo(40, -25)
        ctx.lineTo(0, -19)
        ctx.lineTo(-40, -26)
      }
      ctx.clip()
      ctx.filter = 'url(#uniform) ' + (ctx.filter === 'none' ? '' : ctx.filter)
      ctx.drawImage(image, ...model[name], x, y, width, height)
      ctx.restore()
    }
  }

  function workingArm(side: number, work: Pose) {
    const near = side === 1
    const active = near === (work.hand === 'near')
    const width = slim ? 16 : 22
    const x = -side * (slim ? 19 : 25) * (1 - work.pivot * 0.23)
    const y = -65
    // Move the shoulder with the jacket, keeping the interaction target in stage space.
    const origin: Point = [
      center + x * cos(work.tilt) - y * sin(work.tilt),
      hip + x * sin(work.tilt) + y * cos(work.tilt),
    ]
    const lift = active ? work.lift : 0
    const reach = active ? work.reach : 0
    const restX = origin[0] + 9 + lift * 30 + (active ? 0 : side * 23 * cos(angle) * gait)
    const restY = origin[1] + (slim ? 78 : 87) - lift * 35
    const { elbow, wrist } = solveArm(
      origin,
      [restX + (center + work.grip[0] - restX) * reach, restY + (work.grip[1] - restY) * reach],
      slim ? 40 : 45
    )
    ctx.save()
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(...origin)
    ctx.lineTo(...elbow)
    ctx.lineTo(...wrist)
    const suit = palette.jumpsuit
    function line(color: string, size: number) {
      ctx.strokeStyle = color
      ctx.lineWidth = size
      ctx.stroke()
    }
    line(palette.seam, width + 4)
    line(blue ? suit.blue : slim ? suit.mechanicSlim : suit.mechanicBroad, width)
    line(blue ? suit.trim : suit.mechanicTrim, 2.5)
    ctx.translate(...wrist)
    function fill(path: string, color: string) {
      const shape = new Path2D(path)
      ctx.fillStyle = color
      ctx.fill(shape)
      ctx.strokeStyle = palette.ink
      ctx.lineWidth = 2
      ctx.stroke(shape)
    }
    if (active && work.prop === 'case') {
      fill('M-10 14V0H10V14H6V4H-6V14Z', palette.steel)
      fill('M-23 12H23V38H-23Z', suit.mechanicBroad)
      fill('M-23 12H23V21H-23Z', palette.steel)
      fill('M-5 18H5V25H-5Z', suit.trim)
    } else if (active && work.prop === 'ratchet') {
      ctx.save()
      ctx.rotate(work.swing)
      fill('M-12 -4H24A9 9 0 1 1 24 4H-12Z', palette.steel)
      fill('M28 0L30 -4H34L36 0L34 4H30Z', palette.seam)
      ctx.restore()
    }
    ctx.scale(slim ? 0.8 : 1, slim ? 0.8 : 1)
    fill('M-10 -4Q-9 -11 0 -9Q10 -10 10 -3V5Q9 11 0 10Q-10 10 -10 4Z', palette.glove)
    fill('M-9 0Q-8 -9 0 -8L5 -6Q8 -1 1 -1L-3 2', palette.glove)
    ctx.restore()
  }

  function arm(side: number) {
    if (pose) return workingArm(side, pose)
    const width = slim ? 21 : 33
    ctx.save()
    ctx.translate(center - side * (slim ? 21 : 27), hip - 65)
    const swing = idle
      ? 0.1 + 0.02 * sin(angle)
      : (slim ? 0.35 : 0.3) * cos(angle - (run ? 0 : 0.48))
    ctx.rotate(side * swing - (run ? 0.11 : 0.07))
    part('arm', -width * 0.57, -13, width, slim ? 106 : 119)
    ctx.restore()
  }

  function leg(side: number) {
    const p = (phase + (side === 1 ? 0 : 0.5)) % 1
    const stance = run ? 0.38 : 0.54
    const swing = Math.max(0, (p - stance) / (1 - stance))
    const lift = gait * sin(PI * swing)
    // The support foot moves at constant speed relative to the torso.
    const step = swing ? -cos(PI * swing) - 0.27 * sin(2 * PI * swing) : 1 - (2 * p) / stance
    const dx = step * gait - side * 0.25 * (1 - gait)
    const x = center - side * spread
    const reach = run ? -2 : slim ? 15 : side === 1 ? 0 : 11
    const footX =
      (slim ? center - side * 5 : x) + dx * stride - reach * lift ** 2 * (1 + cos(PI * swing))
    const bootHeight = slim ? 22 : 33
    const footY = floor - bootHeight * 0.68 - lift * ((run ? 30 : 22) + 13 * cos(PI * swing))
    const pitch = lift * (0.72 + 0.87 * cos(PI * swing))
    // Solve the knee toward the direction of travel using the hip and ankle.
    const distance = hypot(footX - x, footY - hip)
    const bend = acos(Math.min(1, distance / (slim ? 89 : 86)))
    const thighAngle = atan2(footX - x, footY - hip) + bend
    const length = distance / (2 * cos(bend))
    const kneeX = x + length * sin(thighAngle)
    const kneeY = hip + length * cos(thighAngle)
    // The belt stays fixed. The two edges of each trouser leg follow the knee and ankle.
    const radius = slim ? (side === 1 ? 11 : 9.5) : 15
    const shinAngle = thighAngle - 2 * bend
    const outside = center - (slim ? 22 : 32)
    const inside = center + (slim ? 22 : 33)
    const left = side === 1 ? outside : center - 9
    const right = side === 1 ? center + 13 : inside
    const waist = hip - 12
    const ankle = footY + 3
    const dxShin = radius * cos(shinAngle)
    const dyShin = radius * sin(shinAngle)

    // Use a common tangent through the knee for both outlines and the stripe.
    const tx = 9 * sin(thighAngle - bend)
    const ty = 9 * cos(thighAngle - bend)
    const calfX = footX - 16 * sin(shinAngle)
    const calfY = ankle - 16 * cos(shinAngle)
    function downward(start: number, offset: number) {
      const knee = kneeX + radius * offset
      ctx.moveTo(start, waist)
      ctx.bezierCurveTo(
        start - (slim ? 11 : 6),
        hip + (slim ? 6 : 12),
        knee - tx,
        kneeY - ty,
        knee,
        kneeY
      )
      ctx.bezierCurveTo(
        knee + tx,
        kneeY + ty,
        calfX + dxShin * offset,
        calfY - dyShin * offset,
        footX + dxShin * offset * 0.77,
        ankle - dyShin * offset * 0.77
      )
    }

    ctx.beginPath()
    downward(left, -1)
    ctx.lineTo(footX + dxShin * 0.77, ankle - dyShin * 0.77)
    ctx.bezierCurveTo(
      calfX + dxShin,
      calfY - dyShin,
      kneeX + radius + tx,
      kneeY + ty,
      kneeX + radius,
      kneeY
    )
    ctx.bezierCurveTo(
      kneeX + radius - tx,
      kneeY - ty,
      right + (slim ? 8 : 4),
      hip + 10,
      right,
      waist
    )
    ctx.closePath()
    ctx.fillStyle = blue
      ? palette.jumpsuit.blue
      : slim
        ? palette.jumpsuit.mechanicSlim
        : palette.jumpsuit.mechanicBroad
    ctx.fill()
    ctx.strokeStyle = palette.seam
    ctx.lineWidth = slim ? 2.1 : 2.6
    ctx.stroke()

    ctx.save()
    ctx.clip()
    ctx.beginPath()
    downward(left + 10, -0.52)
    ctx.lineWidth = slim ? 2.3 : 3
    ctx.strokeStyle = blue ? palette.jumpsuit.trim : palette.jumpsuit.mechanicTrim
    ctx.stroke()
    ctx.restore()
    ctx.save()
    ctx.translate(footX, footY)
    ctx.rotate(pitch)
    part('boot', slim ? -10 : -15, -bootHeight * 0.32, slim ? 39 : 49, bootHeight)
    ctx.restore()
  }

  ctx.filter = 'brightness(78%)'
  ctx.save()
  if (!pose) leanTorso(ctx, center, hip, angle, motion)
  arm(-1)
  ctx.restore()
  leg(-1)
  ctx.filter = 'none'
  leg(1)
  ctx.save()
  if (pose) {
    ctx.translate(center, hip)
    ctx.rotate(pose.tilt)
    ctx.scale(1 - pose.pivot * 0.23, 1)
    ctx.translate(-center, -hip)
  } else leanTorso(ctx, center, hip, angle, motion)
  // Keep the utility pouch and buckle, trimming away the baked-in seat below them.
  ctx.save()
  ctx.translate(center, hip)
  if (slim && blue) {
    // Continue the arm piping around the collar and curve the belt over the hips.
    ctx.strokeStyle = palette.seam
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    function panel(path: string, color: string) {
      const shape = new Path2D(path)
      ctx.fillStyle = color
      ctx.fill(shape)
      ctx.stroke(shape)
    }
    panel(
      'M-23 -12 Q-12 -32 -18 -43 C-36 -75 -27 -86 -3 -87 Q19 -88 25 -68 C35 -55 33 -45 23 -41 Q17 -26 23 -10Z',
      palette.jumpsuit.blue
    )
    panel(
      'M-15 -85 Q-2 -74 11 -86 Q12 -82 10 -78 Q23 -53 14 -15 L5 -15 Q13 -48 2 -73 Q-14 -73 -15 -85Z',
      palette.jumpsuit.trim
    )
    panel('M-21 -19 Q6 -9 21 -16 L24 -7 Q9 2 -25 -10Z', palette.jumpsuit.trim)
  } else {
    ctx.beginPath()
    ctx.moveTo(-40, -100)
    ctx.lineTo(40, -100)
    const edge: Point[] = slim
      ? [
          [33, -10],
          [19, -8],
          [18, -5],
          [3, -4],
          [2, -7],
          [-5, -7],
          [-6, 1],
          [-9, 2],
          [-24, 0],
          [-26, -2],
          [-26, -8],
          [-34, -9],
        ]
      : [
          [38, -9],
          [22, -6],
          [21, -3],
          [2, -2],
          [0, -5],
          [-9, -5],
          [-10, 4],
          [-13, 5],
          [-32, 3],
          [-36, 0],
          [-36, -9],
        ]
    for (const [x, y] of edge) ctx.lineTo(x, y)
    ctx.closePath()
    ctx.clip()
    part('jacket', slim ? -31 : -38, -89, slim ? 64 : 76, 107)
  }
  ctx.restore()
  if (!pose) arm(1)
  ctx.save()
  ctx.translate(center, hip - 91)
  // A neck shared by both head types overlaps the collar and stays below the jaw.
  ctx.fillStyle =
    art === 'mixed' ? (slim ? palette.skin.mixedSlim : palette.skin.mixedBroad) : model.skin
  ctx.strokeStyle = palette.ink
  ctx.lineWidth = 2
  const neck = slim ? 'M-8 -14 L-9 7 Q-2 13 8 10 L7 -14Z' : 'M-11 -16 L-11 7 Q-3 14 11 10 L10 -16Z'
  const bridge = new Path2D(neck)
  ctx.fill(bridge)
  ctx.stroke(bridge)
  ctx.translate(0, 1)
  if (pose) ctx.scale(pose.headScale, 1)
  ctx.rotate(pose ? pose.look : idle ? 0.035 * sin(angle) : 0.018 * sin(2 * angle))
  if (art !== 'generated') {
    ctx.scale(slim ? 0.46 : 0.49, slim ? 0.46 : 0.49)
    ctx.translate(slim ? -151 : -147, slim ? -187 : -185)
    ctx.clip(
      new Path2D(
        slim
          ? 'M0 0 H300 V190 H166 L140 175 H120 V190 H0Z'
          : 'M0 0 H300 V171 H190 Q159 205 111 171 H0Z'
      )
    )
    ctx.drawImage(portrait, 0, 0, 300, 600)
  } else {
    const [sx, sy, w, h] = model.head
    ctx.translate(slim ? -51 : -41, slim ? -77 : -83)
    ctx.scale((slim ? 82 : 78) / w, (slim ? 83 : 88) / h)
    ctx.translate(-sx, -sy)
    part('head', sx, sy, w, h)
    face(ctx, model, phase, mood, motion)
  }
  ctx.restore()
  ctx.restore()
  if (pose) arm(1)
  ctx.restore()
}
