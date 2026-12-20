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

  // Replace just the rounded nose stroke in the generated three-quarter sheets.
  ctx.save()
  ctx.translate(lips ? 392 : 366, lips ? 294 : 296)
  if (lips) ctx.scale(0.87, 0.86)
  shape('M-7 -6Q9 -13 28 -6Q45 6 34 31Q25 48 -5 44Z', skin)
  shape('M2 -29C6 -8 17 8 42 23Q26 40 13 36', null, ink, 9)
  ctx.restore()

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
    ctx.lineJoin = 'round'
    shape('M-63 1 Q7 24 66 -14 C53 55 -31 66 -63 1Z', palette.mouth.open, ink, 9)
    shape('M-54 8 Q7 26 58 -5 Q54 7 45 14 Q0 34 -43 19Z', palette.mouth.smile)
    shape('M57 -19 Q68 -20 73 -8', null, ink, 7)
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
  outfit: keyof typeof palette.outfits,
  pose?: Pose
) {
  const blue = outfit === 'blue'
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
    ctx.translate(-center - (pose.target ? 19 : 0), -floor)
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

  const armWidth = slim ? 24 : 31
  const armHeight = slim ? 110 : 113
  const skin =
    art === 'mixed' ? (slim ? palette.skin.mixedSlim : palette.skin.mixedBroad) : model.skin
  const { gloves } = palette.outfits[outfit]
  const handColor = gloves ?? skin

  function paint(path: string, color: string) {
    const shape = new Path2D(path)
    ctx.fillStyle = color
    ctx.fill(shape)
    ctx.strokeStyle = palette.ink
    ctx.lineWidth = 1.8
    ctx.stroke(shape)
  }

  // Local origin at the cuff, fingers down. Keep the original sheet scale.
  function freeHand(open: boolean) {
    if (gloves && !open) {
      const [x, y, w, h] = model.arm
      const cut = slim ? 319 : 326
      const height = (armHeight * (h - cut)) / h
      ctx.drawImage(image, x, y + cut, w, h - cut, -armWidth * 0.47, -4, armWidth, height)
      return
    }
    ctx.save()
    ctx.scale(slim ? 0.72 : 1, slim ? 0.9 : 1)
    paint(
      open
        ? 'M-9 -2 Q-14 7 -14 13 L-17 24 Q-17 28 -13 27 L-9 17 L-10 30 Q-8 34 -5 31 L-3 18 L-2 32 Q1 35 3 31 L3 17 L7 28 Q11 30 12 26 L9 11 Q17 18 19 14 Q20 12 14 7 L8 -2Z'
        : 'M-9 -2 Q-15 9 -13 23 Q-13 28 -8 28 L-7 17 L-7 28 Q-5 34 -1 30 L0 18 L1 29 Q5 33 7 27 L7 15 L9 22 Q17 23 13 10 L8 -2Z',
      handColor
    )
    ctx.restore()
  }

  // Draw the handle through the palm, then curl the fingers over its near edge.
  function grip(prop: NonNullable<Pose['prop']>, swing: number) {
    ctx.rotate(swing)
    const size = slim ? 0.82 : 1
    ctx.save()
    ctx.scale(size, size)
    paint('M-13 1 Q-14 -12 -3 -13 L8 -11 Q14 -9 12 4 Q10 13 -2 12 Q-12 12 -13 1Z', handColor)
    ctx.restore()
    if (prop === 'case') {
      paint('M-15 14V-3H15V14H10V3H-10V14Z', palette.steel)
      paint('M-23 12H23V38H-23Z', palette.jumpsuit.mechanicBroad)
      paint('M-23 12H23V21H-23Z', palette.steel)
      paint('M-5 18H5V25H-5Z', palette.jumpsuit.trim)
    } else {
      paint('M-17 -4H24A9 9 0 1 1 24 4H-17Z', palette.steel)
      paint('M28 0L30 -4H34L36 0L34 4H30Z', palette.seam)
    }
    ctx.scale(size, size)
    paint(
      'M-11 -4 Q-11 -11 -5 -10 L7 -10 Q13 -9 12 -3 L11 4 Q8 9 5 5 L5 -2 L5 6 Q2 10 -1 6 L-1 -2 L-1 6 Q-5 9 -7 5 L-7 -2 Q-11 1 -11 -4Z',
      handColor
    )
    paint('M-12 0 Q-14 8 -7 11 L-1 11 Q6 10 5 6 Q5 3 -2 4 L-6 -1 Q-8 -5 -12 0Z', handColor)
  }

  function workingArm(side: number, work: Pose) {
    const near = side === 1
    const active = near === (work.hand === 'near')
    const x = -side * (slim ? 19 : 25) * (1 - work.pivot * 0.23)
    const y = -65
    // Move the shoulder with the jacket, keeping the interaction target in stage space.
    const origin: Point = [
      center + x * cos(work.tilt) - y * sin(work.tilt),
      hip + x * sin(work.tilt) + y * cos(work.tilt),
    ]
    const lift = active ? work.lift : 0
    const reach = active ? work.reach : 0
    const brace = active ? 0 : work.brace
    const restX =
      origin[0] + 9 + lift * 30 - brace * 37 + (active ? 0 : side * 23 * cos(angle) * gait)
    const restY = origin[1] + (slim ? 78 : 84) - lift * 35 - brace * 21
    const { elbow, wrist: contact } = solveArm(
      origin,
      [
        restX + (center + work.grip[0] - restX) * reach,
        restY + (floor - work.grip[1] - restY) * reach,
      ],
      slim ? 40 : 43
    )
    const prop = active && work.prop
    bentArm(origin, elbow, contact, prop ? 'grip' : reach > 0.25 ? 'open' : 'rest')
    if (prop) {
      ctx.save()
      ctx.translate(...contact)
      grip(prop, work.swing)
      ctx.restore()
    }
  }

  function bentArm(
    origin: Point,
    elbow: Point,
    contact: Point,
    hand: 'grip' | 'open' | 'rest' | 'fist'
  ) {
    const width = slim ? 18 : 22
    const rotation = atan2(elbow[0] - contact[0], contact[1] - elbow[1])
    const inset = slim ? 10 : 12
    const wrist: Point = [contact[0] + inset * sin(rotation), contact[1] - inset * cos(rotation)]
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
    ctx.rotate(rotation)
    if (hand === 'grip') paint('M-9 -2L-8 13H8L9 -2Z', handColor)
    else if (hand === 'fist') {
      ctx.save()
      ctx.scale(slim ? 0.78 : 0.94, 1)
      paint('M-10 0 Q-15 7 -10 17 Q-3 22 8 18 Q15 14 11 4 L6 -2Z', handColor)
      paint('M5 2 Q14 0 13 10 Q11 16 6 10 L1 7 Q-1 2 5 2Z', handColor)
      ctx.restore()
    } else freeHand(hand === 'open')
    ctx.scale(slim ? 0.76 : 1, 1)
    paint('M-13 -8Q0 -5 13 -8L13 0Q0 4 -13 0Z', blue ? suit.blue : suit.mechanicBroad)
    ctx.restore()
  }

  function arm(side: number) {
    if (pose) return workingArm(side, pose)
    if (run) {
      // Oppose the same-side stride. Shoulder rotation narrows the projected
      // shoulder span when the near fist comes forward in three-quarter view.
      const drive = -cos(angle + 0.3)
      const pump = side * drive
      const back = Math.max(0, -pump)
      const span = 10 * (1 - drive)
      const x = center - 4 - 2 * drive - side * span
      const shoulder: Point = [x - (side === -1 ? 20 * back : 0), hip - 65]
      const swing = pump - 0.46 + 0.67 * back
      const length = (slim ? 33 : 37) + 5 * drive
      const dx = length * sin(swing)
      const dy = length * cos(swing)
      const elbow: Point = [shoulder[0] + dx, shoulder[1] + dy]
      // Foreshorten the returning forearm as it turns toward the hip.
      const fist: Point = [elbow[0] + dy * (1 - 0.59 * back), elbow[1] - dx]
      return bentArm(shoulder, elbow, fist, 'fist')
    }
    ctx.save()
    ctx.translate(center - side * (slim ? 22 : 28), hip - 65)
    const swing = idle ? 0.1 + 0.02 * sin(angle) : (slim ? 0.35 : 0.3) * cos(angle - 0.48)
    ctx.rotate(side * swing - 0.07)
    if (!gloves) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(-armWidth, -13, armWidth * 2, armHeight * 0.727)
      ctx.clip()
    }
    part('arm', -armWidth * 0.57, -13, armWidth, armHeight)
    if (!gloves) {
      ctx.restore()
      ctx.translate(-armWidth * 0.1, armHeight * 0.727 - 13)
      freeHand(false)
    }
    ctx.restore()
  }

  const trousers = blue
    ? palette.jumpsuit.blue
    : slim
      ? palette.jumpsuit.mechanicSlim
      : palette.jumpsuit.mechanicBroad
  const seat = slim ? 24 : 28
  const seam = slim ? 1.9 : 2.3
  const kneel = pose?.kneel ?? 0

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
    const stepX =
      (slim ? center - side * 5 : x) + dx * stride - reach * lift ** 2 * (1 + cos(PI * swing))
    const bootHeight = slim ? 25 : 30
    const bootWidth = slim ? 41 : 46
    const heel = slim ? 11 : 14
    const down = side === 1 ? kneel : 0
    const raised = side === -1 ? kneel : 0
    // Rotate the ankle around the ball of the planted foot. Release the toe
    // gradually after push-off, keeping the walking swing unchanged.
    const ball = bootWidth * 0.65 - heel
    const sole = bootHeight * 0.68
    const push = run ? (1 + cos(PI * Math.min(1, Math.abs(p - stance) / 0.21))) / 2 : 0
    const flex = (pose?.brace ?? 0) * (1 - kneel) * (side === 1 ? 0.4 : 0.2)
    const roll = down * 1.03 + raised * 0.08 + flex + push * 0.48
    const plant = stepX + ball
    const pivot = plant + kneel * (center + (side === 1 ? -55 : 38 + ball) - plant)
    const footX = pivot - ball * cos(roll) + sole * sin(roll)
    const footY =
      floor - sole * cos(roll) - ball * sin(roll) - lift * ((run ? 30 : 22) + 13 * cos(PI * swing))
    const pitch = roll + lift * (0.72 + 0.87 * cos(PI * swing))
    // Solve the knee toward the direction of travel using the hip and ankle.
    const distance = hypot(footX - x, footY - hip)
    const bend = acos(Math.min(1, distance / (slim ? 89 : 86)))
    const tangent = atan2(footX - x, footY - hip)
    const thighAngle = tangent + bend
    const length = distance / (2 * cos(bend))
    const radius = slim ? (side === 1 ? 10 : 9) : 13
    // Ease the near knee onto the floor and the raised knee over its planted boot.
    const kneeX = x + length * sin(thighAngle) * (1 - kneel) + down * 11 + raised * 39
    const kneeY =
      (hip + length * cos(thighAngle)) * (1 - kneel) + down * (floor - radius) + raised * (hip + 3)
    const shinAngle = atan2(footX - kneeX, footY - kneeY)
    const left = side === 1 ? center - seat : center - 6
    const right = side === 1 ? center + 10 : center + seat
    const waist = hip - 7
    const ankle = footY + 3
    const dxShin = radius * cos(shinAngle)
    const calfWidth = dxShin * (slim ? 1.55 : 1.22)
    const dyShin = radius * sin(shinAngle)

    // Use a common tangent through the knee for both outlines and the stripe.
    const tx = 9 * sin(tangent)
    const ty = 9 * cos(tangent)
    const kneeOffset = radius * 0.72 * (down - raised)
    const calfX = footX - 16 * sin(shinAngle)
    const calfY = ankle - 16 * cos(shinAngle)
    function downward(start: number, offset: number) {
      const knee = kneeX + radius * offset
      ctx.moveTo(start, waist)
      ctx.bezierCurveTo(
        start - (slim ? 10 : 6),
        hip + (slim ? 6 : 12) + raised * 27,
        knee - tx,
        kneeY - ty + kneeOffset * offset,
        knee,
        kneeY + kneeOffset * offset
      )
      ctx.bezierCurveTo(
        knee + tx,
        kneeY + ty + kneeOffset * offset,
        calfX + calfWidth * offset,
        calfY - dyShin * offset,
        footX + dxShin * offset * 0.77,
        ankle - dyShin * offset * 0.77
      )
    }

    ctx.beginPath()
    downward(left, -1)
    ctx.lineTo(footX + dxShin * 0.77, ankle - dyShin * 0.77)
    ctx.bezierCurveTo(
      calfX + calfWidth,
      calfY - dyShin,
      kneeX + radius + tx,
      kneeY + ty + kneeOffset,
      kneeX + radius,
      kneeY + kneeOffset
    )
    ctx.bezierCurveTo(
      kneeX + radius - tx,
      kneeY - ty + kneeOffset,
      right + (slim ? 8 : 4),
      hip + 10 - raised * 30,
      right,
      waist
    )
    ctx.closePath()
    if (side === 1) {
      // Match the near thigh's winding to fill both shapes as one continuous seat.
      ctx.moveTo(center + seat, waist)
      ctx.ellipse(center, waist, seat, 14, 0, 0, -2 * PI, true)
    }
    ctx.save()
    ctx.fillStyle = trousers
    ctx.strokeStyle = palette.seam
    ctx.lineJoin = 'round'
    ctx.lineWidth = seam * 2
    ctx.stroke()
    ctx.fill()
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
    ctx.translate(ball, sole)
    ctx.rotate(-roll)
    const drawBoot = () => part('boot', -heel - ball, -bootHeight, bootWidth, bootHeight)
    if (roll) {
      // Share a slanted cut through the ball so the toe stays on the ground
      // and the leather folds toward the instep without splitting the sole.
      const dx = -sin(roll * 0.74)
      const dy = cos(roll * 0.74)
      ctx.save()
      ctx.transform(cos(roll), sin(roll), dx, dy, 0, 0)
      ctx.beginPath()
      ctx.rect(-heel - ball, -bootHeight, heel + ball + 0.4, bootHeight)
      ctx.clip()
      drawBoot()
      ctx.restore()
      ctx.transform(1, 0, dx, dy, 0, 0)
      ctx.beginPath()
      ctx.rect(0, -bootHeight, bootWidth, bootHeight)
      ctx.clip()
    }
    drawBoot()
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
  ctx.scale(slim ? 1.045 : 0.92, 1)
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
    // The pouch is baked into the jacket. Separate it from the belt so it
    // follows the side of the hip as the torso folds over the thighs.
    const tuck = pose ? Math.max(0, pose.tilt - 0.3) * 2 * pose.brace : 0
    const jacket = () => part('jacket', slim ? -31 : -38, -89, slim ? 64 : 76, 107)
    const body = slim
      ? 'M-40 -100H40L33 -10L19 -8L18 -5L3 -4L2 -7H-5V-24H-40Z'
      : 'M-40 -100H40L38 -9L22 -6L21 -3L2 -2L0 -5H-9V-25H-40Z'
    const pouch = slim
      ? 'M-34 -24H-5V-7L-6 1L-9 2L-24 0L-26 -2V-8L-34 -9Z'
      : 'M-40 -25H-9V-5L-10 4L-13 5L-32 3L-36 0V-9Z'
    if (tuck) {
      // Back the exposed strip with the side of the jacket and its belt.
      ctx.save()
      ctx.scale(slim ? 0.74 : 1, 1)
      paint(slim ? 'M-27 -26H-8V-7L-29 -10Q-30 -20 -27 -26Z' : 'M-30 -28H-8V-7L-30 -10Z', trousers)
      paint('M-30 -20L-8 -18V-6L-29 -9Q-31 -10 -30 -20Z', palette.outfits.teal.gloves)
      ctx.restore()
      ctx.save()
      ctx.clip(new Path2D(body))
      jacket()
      ctx.restore()
      ctx.translate(3 * tuck, -4 * tuck)
      ctx.scale(1 - 0.55 * tuck, 1 - 0.25 * tuck)
    }
    ctx.clip(new Path2D(tuck ? pouch : body + pouch))
    jacket()
  }
  ctx.restore()
  if (!pose) arm(1)
  ctx.save()
  ctx.translate(center, hip - 91)
  // A neck shared by both head types overlaps the collar and stays below the jaw.
  ctx.fillStyle = skin
  ctx.strokeStyle = palette.ink
  ctx.lineWidth = 2
  const neck = slim ? 'M-8 -14 L-9 7 Q-2 13 8 10 L7 -14Z' : 'M-11 -16 L-11 7 Q-3 14 11 10 L10 -16Z'
  const bridge = new Path2D(neck)
  ctx.fill(bridge)
  ctx.stroke(bridge)
  ctx.translate(0, 1)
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
  if (pose?.target) {
    ctx.translate(center + pose.target[0] * pose.facing, floor - pose.target[1])
    const marker = new Path2D('M-8 0H-3M3 0H8M0 -8V-3M0 3V8')
    ctx.strokeStyle = palette.ink
    ctx.lineWidth = 3
    ctx.stroke(marker)
    ctx.strokeStyle = palette.target
    ctx.lineWidth = 1.5
    ctx.stroke(marker)
  }
  ctx.restore()
}
