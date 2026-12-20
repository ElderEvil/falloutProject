export type Point = [number, number]
export const actions = {
  reach: 'Reach',
  crouch: 'Crouch',
  kneel: 'Kneel',
  bend: 'Bend',
  turn: 'Turn',
  lookAt: 'Look at',
  hold: 'Hold',
  carry: 'Carry',
  useTool: 'Use tool',
} as const

type Action = keyof typeof actions
type Cue = [action: Action, start: number, end: number]
export type Sequence = {
  cues: Cue[]
  // Signed distance from center and height above the floor, in rig units.
  target: Point
  hand?: 'near' | 'far'
  prop?: 'case' | 'ratchet'
  depth?: number
  bend?: number
  intensity?: number
}

export const presets: Record<Action | 'sequence', Sequence> = {
  reach: { target: [67, 190], cues: [['reach', 0, 1]] },
  kneel: { target: [1, 0], cues: [['kneel', 0, 1]] },
  crouch: { target: [1, 0], cues: [['crouch', 0, 1]] },
  bend: { target: [1, 0], cues: [['bend', 0, 1]] },
  turn: { target: [1, 0], cues: [['turn', 0.25, 0.75]] },
  lookAt: { target: [76, 267], cues: [['lookAt', 0, 1]] },
  hold: { target: [1, 0], prop: 'case', cues: [['hold', 0, 1]] },
  carry: { target: [1, 0], prop: 'case', cues: [['carry', 0, 1]] },
  useTool: { target: [76, 172], prop: 'ratchet', cues: [['useTool', 0, 1]] },
  sequence: {
    target: [76, 51],
    prop: 'ratchet',
    cues: [
      ['lookAt', 0, 1],
      ['useTool', 0.15, 0.85],
    ],
  },
}

export const targets: Partial<Record<keyof typeof presets, Record<'waist' | 'low', Point>>> = {
  reach: { waist: [60, 115], low: [66, 67] },
  lookAt: { waist: [76, 113], low: [76, 59] },
  useTool: { waist: [76, 113], low: [76, 59] },
}

export function sample(sequence: Sequence, phase: number) {
  const { cues, target, hand = 'near', prop, depth = 48, bend = 0.35, intensity = 0.5 } = sequence
  // Ease both ends of each cue. Overlapping cues control separate joints.
  const weight = (name: Action) => {
    let amount = 0
    for (const [action, start, end] of cues) {
      if (action !== name || phase <= start || phase >= end) continue
      const t = Math.min(1, (4 * Math.min(phase - start, end - phase)) / (end - start))
      amount = Math.max(amount, t * t * (3 - 2 * t))
    }
    return amount
  }
  const carry = weight('carry')
  const tool = weight('useTool')
  const turn = weight('turn')
  const turning = cues.some(([name]) => name === 'turn')
  const direction = Math.sign(target[0]) || 1
  const reach = Math.max(weight('reach'), tool)
  const low = target[1] < 90
  const lean = low ? 0.6 : target[1] < 150 ? 0.46 : 0.15
  // Settle into position before the hand makes contact.
  const approach = Math.min(1, reach * 1.6)
  const kneel = weight('kneel')
  const crouch = weight('crouch')
  const tilt = Math.max(
    (Math.PI / 12) * crouch,
    0.19 * kneel,
    bend * weight('bend'),
    lean * approach
  )
  const drop = Math.max(54 * kneel, depth * crouch, low ? 43 * approach : 0)
  const swing = tool ? ((low ? 0.7 : 0) + intensity * Math.sin(phase * 8 * Math.PI)) * tool : 0
  const x = Math.abs(target[0])
  const y = target[1]
  const grip: Point =
    prop === 'ratchet' ? [x - 32 * Math.cos(swing), y + 32 * Math.sin(swing)] : [x, y]
  return {
    // Three-quarter art only. Mirror the entire rig together at the pivot.
    facing: direction * (turning && turn < 0.5 ? -1 : 1),
    target: cues.some(([name]) => name === 'reach' || name === 'useTool' || name === 'lookAt')
      ? target
      : undefined,
    pivot: 4 * turn * (1 - turn),
    tilt,
    drop,
    kneel,
    brace: Math.min(1, drop / 43),
    prop,
    swing,
    grip,
    hand,
    look: Math.max(reach, weight('lookAt')) * Math.atan2(224 - drop - y, x) * 0.34 - tilt * 0.65,
    reach,
    lift: Math.max(weight('hold'), carry),
    carry,
  }
}

export type Pose = ReturnType<typeof sample>

// Equal-length upper arm and forearm. Clamp distant targets instead of stretching.
export function solveArm([sx, sy]: Point, [x, y]: Point, length: number) {
  const angle = Math.atan2(y - sy, x - sx)
  const distance = Math.min(2 * length, Math.hypot(x - sx, y - sy))
  const elbowAngle = angle + Math.acos(distance / (2 * length))
  const elbow: Point = [sx + length * Math.cos(elbowAngle), sy + length * Math.sin(elbowAngle)]
  const wrist: Point = [sx + distance * Math.cos(angle), sy + distance * Math.sin(angle)]
  return { elbow, wrist }
}
