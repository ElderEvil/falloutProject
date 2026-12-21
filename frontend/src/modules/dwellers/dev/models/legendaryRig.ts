import { readSkeletonJson } from '../../../../../vendor/rigby2d'
import cast from '../assets/legendary/cast.json'
import clips from '../assets/legendary/clips.json'
import { flattenAttackOverhead, type EquipmentClip } from './sourceMotion'

export { cast }
export type Motion = EquipmentClip
const CLIPS: Motion[] = ['idle', 'walk', 'run', 'attack', 'dance', 'sit', 'work', 'hit', 'talk']
type Point = [number, number]
const fps = 30
const layers = ['farArm', 'farLeg', 'nearLeg', 'chest', 'nearArm']
const frames = (index: number, clip: Motion) => clips[cast[index].profile === 'w' ? 'w' : 'm'][clip]

export const clipSeconds = (index: number, clip: Motion) => frames(index, clip).length / fps
export const castRegions = cast.flatMap((actor, i) =>
  layers.slice(0, actor.profile === 'r' ? 3 : 5).map((name, layer) => {
    const cell = i * 5 + layer
    return [
      i + name,
      { page: 'cast.webp', rect: [(cell % 21) * 160, Math.floor(cell / 21) * 300, 160, 300] },
    ]
  })
)

const direction = (a: Point, b: Point) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI

export type RobotTools = { left: boolean; saw: boolean }
export function legendaryRig(index: number, tools?: RobotTools) {
  const actor = cast[index]
  const { name, profile, spread: hipWidth } = actor
  const robot = profile === 'r'
  const [sx, sy] = actor.shoulder as Point,
    [ex, ey] = actor.elbow as Point
  const [wx, wy] = actor.wrist as Point,
    [rx, ry] = actor.farWrist as Point
  const [hx, h] = actor.hip as Point,
    [kx, ky] = actor.knee as Point,
    [fx, fy] = actor.ankle as Point
  const points: Record<string, Point> = { root: [80, 286], hip: [80, robot ? 180 : h] }
  const bones: { name: string; parent?: string; x?: number; y?: number }[] = [{ name: 'root' }]
  function joint(key: string, parent: string, point: Point) {
    points[key] = point
    const origin = points[parent]
    bones.push({ name: key, parent, x: point[0] - origin[0], y: origin[1] - point[1] })
  }
  joint('hip', 'root', points.hip)
  if (robot) {
    joint('farArm', 'hip', [49, 198])
    joint('farLeg', 'hip', [106, 198])
    joint('nearLeg', 'hip', [80, 180])
  } else {
    joint('chest', 'hip', [80, h])
    joint('head', 'chest', [80, sy - 14])
    joint('nearArm', 'chest', [sx, sy])
    joint('nearElbow', 'nearArm', [ex, ey])
    joint('farArm', 'chest', [rx - (profile === 'w' ? 16 : 23), sy + 2])
    joint('farElbow', 'farArm', [rx - 11, (sy + ry) / 2])
    joint('nearLeg', 'hip', [hx, h])
    joint('nearKnee', 'nearLeg', [kx, ky])
    joint('nearFoot', 'nearKnee', [fx, fy])
    joint('farLeg', 'hip', [hx, h])
    joint('farKnee', 'farLeg', [kx, ky])
    joint('farFoot', 'farKnee', [fx, fy])
  }

  // Each row blends the adjacent bones in bind coordinates. The head and feet
  // stay rigid outside their joint bands, keeping the face and soles intact.
  function mesh(layer: string) {
    const side = layer.startsWith('near') ? 'near' : 'far'
    const chest = layer === 'chest'
    const chain = chest
      ? ['head', 'chest']
      : layer.endsWith('Arm')
        ? [layer, side + 'Elbow']
        : [layer, side + 'Knee', side + 'Foot']
    const vertices: number[] = [],
      uvs: number[] = [],
      triangles: number[] = []
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    const hipY = points.hip[1]
    // Rigid spans between weighted bands need only their boundary rows. Coats
    // and dresses get extra rows below the hip so their hems can follow the legs.
    for (let y = 0; y <= 300; y += 5) {
      const lower = chain.length === 3 && y > ky + 17 ? 2 : 1
      const pivot = points[chest ? 'head' : chain[lower]][1]
      const band = lower === 2 ? 8 : 13
      const neckRow = y === 0 || y === 300 || Math.abs(y - pivot) <= band + 5
      const hemRow = chest && y > hipY - 10 && y % 10 === 0
      if (!neckRow && !hemRow) continue
      const mix = clamp((y - pivot + band) / (2 * band))
      for (let x = 0; x <= 160; x += 20) {
        const v = uvs.length / 2
        uvs.push(x / 160, y / 300)
        let weights: [string, number][]
        if (chest) {
          if (y > hipY) {
            const hem = 0.75 * clamp((y - hipY) / (300 - hipY))
            const far = clamp((x - 60) / 40)
            weights = [
              ['chest', 1 - hem],
              ['nearLeg', hem * (1 - far)],
              ['farLeg', hem * far],
            ]
          } else {
            weights = [
              ['head', 1 - mix],
              ['chest', mix],
            ]
          }
        } else {
          weights = [
            [chain[lower - 1], 1 - mix],
            [chain[lower], mix],
          ]
        }
        const active = weights.filter(([, weight]) => weight > 1e-4)
        vertices.push(active.length)
        for (const [name, weight] of active) {
          const id = bones.findIndex((bone) => bone.name === name)
          const p = points[name]
          vertices.push(id, x - p[0], p[1] - y, weight)
        }
        if (y && x) triangles.push(v - 10, v - 9, v, v - 10, v, v - 1)
      }
    }
    return { type: 'mesh', path: index + layer, uvs, vertices, triangles, width: 160, height: 300 }
  }

  const slots = layers
    .slice(0, robot ? 3 : 5)
    // The robot atlas stores the left tool, saw and chassis in the first three cells.
    .filter((_, i) => !robot || !tools || [tools.left, tools.saw, true][i])
    .map((layer) => ({ name: layer, bone: layer, attachment: 'part' }))
  const attachments = Object.fromEntries(
    slots.map(({ name: layer }) => {
      const [x, y] = points[layer]
      return [
        layer,
        {
          part: robot
            ? { path: index + layer, x: 80 - x, y: y - 150, width: 160, height: 300 }
            : mesh(layer),
        },
      ]
    })
  )

  function motion(clip: Motion) {
    const samples =
      clip === 'attack' ? flattenAttackOverhead(frames(index, clip)) : frames(index, clip)
    const tracks: Record<
      string,
      {
        rotate: { time: number; angle: number }[]
        translate?: { time: number; x: number; y: number }[]
      }
    > = {}
    const idle = clip === 'idle'
    const walk = clip === 'walk'
    const run = clip === 'run'
    for (let i = 0; i <= samples.length; i++) {
      const f = samples[i % samples.length]
      const time = i / fps
      const rotate = (key: string, angle: number) => {
        tracks[key] ??= { rotate: [] }
        const track = tracks[key]
        track.rotate.push({ time, angle })
        return track
      }
      const cycle = (2 * Math.PI * i) / samples.length
      const sway = rotate('hip', robot ? 2 * Math.sin(cycle) : 0)
      sway.translate ??= []
      if (robot) {
        const lift = idle ? 4 : walk ? 7 : run ? 10 : 6
        sway.translate.push({ time, x: 0, y: lift * (1 + Math.sin(cycle)) })
        rotate('farArm', lift * Math.sin(cycle + 0.5))
        rotate('farLeg', lift * Math.cos(cycle))
        continue
      }
      // Projected Unity samples: root XY, chest/head, then thigh, shin, shoe,
      // upper arm and forearm directions for each side. Convert to local turns.
      const first = samples[0]
      const chest = run ? Math.min(-5, f[2]) : f[2] * 0.5
      const torso = rotate('chest', chest)
      if (idle) {
        torso.translate ??= []
        torso.translate.push({ time, x: 0, y: first[1] - f[1] })
      }
      rotate('head', f[3] - chest)
      const shift = {
        time,
        x: idle ? 0 : (f[0] - first[0]) * 0.5,
        y: idle ? 0 : first[1] - f[1],
      }
      sway.translate.push(shift)
      let lowest = -Infinity
      for (const side of ['near', 'far']) {
        const near = side === 'near'
        const k = near ? 9 : 4
        const arm = side + 'Arm',
          elbow = side + 'Elbow',
          leg = side + 'Leg',
          knee = side + 'Knee',
          foot = side + 'Foot'
        const turn = (a: string, b: string) => direction(points[a], points[b])
        // Source near (R) is the screen-right side and far (L) the screen-left
        // side. Map both limbs to the matching card cells so the rear arm keeps
        // its outward hang and arms swing opposite their paired leg.
        const upper = f[k + 3] - turn(arm, elbow)
        const lower = f[k + 4] - direction(points[elbow], near ? [wx, wy] : [rx, ry])
        rotate(arm, upper - chest)
        rotate(elbow, lower - upper)
        const thigh = (idle ? (near ? 4 : 8) : f[k] + (near ? 6 : -2)) - turn(leg, knee)
        const shin = (idle ? (near ? -10 : 0) : f[k + 1] + (near ? 5 : 1)) - turn(knee, foot)
        const sole = idle ? 0 : -Math.max(0, f[k + 2]) * 0.82
        const track = rotate(leg, thigh)
        track.translate ??= []
        const offset = near ? 0 : 3
        track.translate.push({ time, x: near ? 0 : hipWidth * 1.22, y: offset })
        const radians = Math.PI / 180
        const depth = (dx: number, dy: number, turn: number) =>
          dy * Math.cos(turn * radians) - dx * Math.sin(turn * radians)
        const bottom =
          h +
          depth(kx - hx, ky - h, thigh) +
          depth(fx - kx, fy - ky, shin) +
          depth(22, 286 - fy, sole) -
          offset
        lowest = Math.max(lowest, bottom)
        rotate(knee, shin - thigh)
        rotate(foot, sole - shin)
      }
      // Maintain floor contact but preserve the airborne portion of a running stride.
      shift.y = clip === 'run' ? Math.max(shift.y, lowest - 286) : lowest - 286
    }
    // Keep wrapped forearm angles continuous (source work clips cross ±180).
    for (const track of Object.values(tracks)) {
      let previous: number | undefined
      for (const key of track.rotate) {
        if (previous !== undefined) {
          const delta = ((((key.angle - previous + 180) % 360) + 360) % 360) - 180
          key.angle = previous + delta
        }
        previous = key.angle
      }
    }
    return { bones: tracks }
  }
  const { skeleton, warnings } = readSkeletonJson({
    skeleton: { spine: '3.8', name },
    bones,
    slots,
    skins: { default: attachments },
    animations: Object.fromEntries(CLIPS.map((clip) => [clip, motion(clip)])),
  })
  if (warnings.length) throw new Error(warnings.join(', '))
  return skeleton
}
