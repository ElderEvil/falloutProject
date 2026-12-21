import { readSkeletonJson } from '../../../../../vendor/rigby2d'
import { sourceDuration, sourceRows } from './sourceMotion'

// Pivot coordinates on the 150 × 300 portrait, in atlas draw order.
const joints = [
  ['backArm', 'torso', 94, 107],
  ['backThigh', 'pelvis', 91, 169],
  ['backShin', 'backThigh', 85, 218],
  ['backFoot', 'backShin', 45, 260],
  ['frontThigh', 'pelvis', 69, 169],
  ['frontShin', 'frontThigh', 90, 218],
  ['frontFoot', 'frontShin', 95, 271],
  ['torso', 'pelvis', 80, 166],
  ['head', 'torso', 80, 96],
  ['frontArm', 'torso', 60, 107],
  ['frontForearm', 'frontArm', 49, 138],
  ['frontHand', 'frontForearm', 38, 174],
] as const

type Character = 'amata' | 'lucy'
export const portraitRegions = (character: Character) =>
  joints.map(([name], i) => [
    character + '-' + name,
    { page: character + '-walk.png', rect: [(i % 4) * 150, Math.floor(i / 4) * 300, 150, 300] },
  ])

export function portraitRig(character: Character, duration: number, idleDuration: number) {
  const anchors = {
    pelvis: [80, 169],
    ...Object.fromEntries(joints.map(([name, , x, y]) => [name, [x, y]])),
  } as Record<string, [number, number]>
  const bones = [{ name: 'root' }, { name: 'pelvis', parent: 'root', x: 5, y: 118 }]
  const attachments: Record<string, unknown> = {}
  for (const [name, parent, x, y] of joints) {
    const origin = anchors[parent]
    bones.push({ name, parent, x: x - origin[0], y: origin[1] - y })
    attachments[name] = {
      part: { path: character + '-' + name, x: 75 - x, y: y - 150, width: 150, height: 300 },
    }
  }
  // Closed fists for the attack clip; idle and walk keep the authored open hands.
  attachments.frontHand = {
    ...(attachments.frontHand as Record<string, unknown>),
    fist: { path: 'fist', x: -2, y: -8, width: 20, height: 18, rotation: 73 },
  }
  // Parents must precede their children even when drawn in front.
  bones.splice(
    2,
    0,
    ...bones.splice(
      bones.findIndex((b) => b.name === 'torso'),
      1
    )
  )
  const times = Array.from({ length: 49 }, (_, i) => (duration * i) / 48)
  const tracks: Record<string, unknown> = {}
  const rotate = (name: string, values: number[]) => {
    tracks[name] = { rotate: times.map((time, i) => ({ time, angle: values[i] })) }
  }
  const { sin, cos, PI, hypot, atan2, acos } = Math
  const phase = times.map((_, i) => i / 48)
  const drop = phase.map((t) => 2.8 * sin(4 * PI * t))
  tracks.pelvis = { translate: times.map((time, i) => ({ time, y: -drop[i] })) }
  rotate(
    'torso',
    phase.map((t) => 1.6 * sin(2 * PI * t))
  )
  rotate(
    'head',
    phase.map((t) => -1.2 * sin(2 * PI * t))
  )
  rotate(
    'frontArm',
    phase.map((t) => 13 * (1 - cos(2 * PI * t)))
  )
  // Flex more on the forward swing and let the wrist trail the elbow.
  rotate(
    'frontForearm',
    phase.map((t) => (12 - 3 * sin(2 * PI * t)) * (1 - cos(2 * PI * t)))
  )
  rotate(
    'frontHand',
    phase.map((t) => 4 * sin(2 * PI * t) - 8 * (1 - cos(2 * PI * t)))
  )
  rotate(
    'backArm',
    phase.map((t) => -16 * (1 - cos(2 * PI * t)))
  )
  for (const side of ['front', 'back']) {
    const near = side === 'front'
    const [hx, hy] = anchors[side + 'Thigh']
    const [kx, ky] = anchors[side + 'Shin']
    const [ax, ay] = anchors[side + 'Foot']
    // Solve ankle targets relative to the measured bind pose. The near foot starts flat.
    const a = hypot(kx - hx, ky - hy),
      b = hypot(ax - kx, ay - ky)
    const upper = atan2(kx - hx, ky - hy),
      lower = atan2(ax - kx, ay - ky)
    const angles = phase.map((t, i) => {
      const p = (t + (near ? 0 : 0.5)) % 1
      const swing = Math.max(0, 2 * p - 1)
      const ease = swing * swing * (3 - 2 * swing)
      const x = (near ? 95 : 100) - (near ? 100 : 110) * (p - ease) - hx
      const toe = Math.max(0, 1 - 5 * Math.abs(p - 0.5))
      const pitch = toe * toe * (3 - 2 * toe)
      const y = 271 - hy - drop[i] - 11 * pitch - 16 * sin(PI * swing) ** 2
      const d = Math.min(a + b, hypot(x, y))
      const thigh = atan2(x, y) + acos(Math.min(1, (d * d + a * a - b * b) / (2 * d * a)))
      const shin = atan2(x - a * sin(thigh), y - a * cos(thigh))
      const u = ((thigh - upper) * 180) / PI,
        l = ((shin - lower) * 180) / PI
      return [u, l - u, (near ? 0 : 45) - 45 * pitch - l] as const
    })
    rotate(
      side + 'Thigh',
      angles.map((v) => v[0])
    )
    rotate(
      side + 'Shin',
      angles.map((v) => v[1])
    )
    rotate(
      side + 'Foot',
      angles.map((v) => v[2])
    )
  }
  // Hold the planted legs still. The torso and relaxed arms breathe above the belt.
  const rest = (angle: number, drift = 0) => ({
    rotate: [0, 0.5, 1, 0.5, 0].map((amount, i) => ({
      time: (idleDuration * i) / 4,
      angle: angle + drift * amount,
    })),
  })
  const idle = {
    frontThigh: rest(-17),
    frontShin: rest(4),
    frontFoot: rest(8),
    backThigh: rest(15),
    backShin: rest(22),
    backFoot: rest(8),
    torso: rest(0, 1.2),
    head: rest(0, -2),
    frontArm: rest(6, -1.5),
    frontForearm: rest(7, 1),
    frontHand: rest(-6),
    backArm: rest(-6, -1),
  }
  // Amata's unarmed attack stays on the portrait rig so her proportions do not
  // change when switching from portrait walk/idle to Attack. Retarget the real
  // Woman Fight_Punch clip using this rig's measured bind limb directions.
  const attackRows = sourceRows('w', 'attack')
  const attackDuration = sourceDuration('w', 'attack')
  const attackTimes = Array.from(
    { length: attackRows.length + 1 },
    (_, i) => (attackDuration * i) / attackRows.length
  )
  const attackTracks: Record<string, unknown> = {}
  const attackRotate = (name: string, angle: (row: number[]) => number) => {
    attackTracks[name] = {
      rotate: attackTimes.map((time, i) => ({
        time,
        angle: angle(attackRows[i % attackRows.length]),
      })),
    }
  }
  const leanDeg = (dx: number, dy: number) => (atan2(dx, dy) * 180) / PI
  const bind = {
    frontArm: leanDeg(49 - 60, 138 - 107),
    frontForearm: leanDeg(38 - 49, 174 - 138),
    backArm: leanDeg(118 - 94, 175 - 107),
    frontThigh: leanDeg(90 - 69, 218 - 169),
    frontShin: leanDeg(95 - 90, 271 - 218),
    backThigh: leanDeg(85 - 91, 218 - 169),
    backShin: leanDeg(45 - 85, 260 - 218),
  }
  attackRotate('torso', (row) => row[2])
  attackRotate('head', (row) => row[3] - row[2])
  // Source near arm (R) -> front articulated arm; source far arm (L) -> back rigid arm.
  attackRotate('frontArm', (row) => row[7] - bind.frontArm - row[2])
  attackRotate('frontForearm', (row) => row[8] - bind.frontForearm - (row[7] - bind.frontArm))
  attackRotate('backArm', (row) => -6 - 12 * Math.max(0, Math.min(1, (row[7] - 15) / 60)))
  attackRotate('frontThigh', (row) => row[9] - bind.frontThigh)
  attackRotate('frontShin', (row) => row[10] - bind.frontShin - (row[9] - bind.frontThigh))
  attackRotate('frontFoot', (row) => -(row[10] - bind.frontShin))
  attackRotate('backThigh', (row) => row[4] - bind.backThigh)
  attackRotate('backShin', (row) => row[5] - bind.backShin - (row[4] - bind.backThigh))
  attackRotate('backFoot', (row) => -(row[5] - bind.backShin))
  const attackFirst = attackRows[0]
  attackTracks.pelvis = {
    translate: attackTimes.map((time, i) => {
      const row = attackRows[i % attackRows.length]
      return {
        time,
        x: (row[0] - attackFirst[0]) * 0.65,
        y: -(row[1] - attackFirst[1]) * 0.8,
      }
    }),
  }
  // Lucy’s tall boots overlap the ankle. Draw their shafts over the shoes.
  const slots: Array<{ name: string; bone: string; attachment: string | null }> = joints.map(
    ([name]) => ({ name, bone: name, attachment: 'part' })
  )
  if (character === 'lucy') {
    for (const side of ['front', 'back']) {
      const foot = slots.findIndex((slot) => slot.name === side + 'Foot')
      slots.splice(foot - 1, 0, ...slots.splice(foot, 1))
    }
  }
  const { skeleton, warnings } = readSkeletonJson({
    skeleton: { spine: '3.8', name: character },
    bones,
    slots,
    skins: { default: attachments },
    animations: {
      idle: { bones: idle },
      walk: { bones: tracks },
      attack: {
        bones: attackTracks,
        slots: {
          frontHand: { attachment: [{ time: 0, name: 'fist' }] },
        },
      },
    },
  })
  if (warnings.length) throw new Error(warnings.join(', '))
  return skeleton
}
