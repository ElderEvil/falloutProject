// Coordinates are in rig units, relative to the standing center line and canvas top.
// Author poses facing right. The renderer mirrors the whole figure for a left target.
export type Point = [number, number]
export const actions = {
  reach: 'Reach',
  crouch: 'Crouch',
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
  target: Point
  hand?: 'near' | 'far'
  prop?: 'case' | 'ratchet'
  depth?: number
  bend?: number
  intensity?: number
}

export function sample(sequence: Sequence, phase: number) {
  const { cues, target, hand = 'near', prop, depth = 36, bend = 0.35, intensity = 0.5 } = sequence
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
  const tilt = bend * weight('bend')
  const drop = depth * weight('crouch')
  const swing = tool ? intensity * Math.sin(phase * 8 * Math.PI) * tool : 0
  const x = Math.abs(target[0])
  const y = target[1]
  const grip: Point =
    prop === 'ratchet' ? [x - 32 * Math.cos(swing), y - 32 * Math.sin(swing)] : [x, y]
  return {
    facing: direction * (turning && turn < 0.5 ? -1 : 1),
    // The gaze changes before the shoulders on the way in, after them on return.
    headScale: turning && turn >= 0.3 && turn < 0.5 ? -1 : 1,
    pivot: 4 * turn * (1 - turn),
    tilt,
    drop,
    prop,
    swing,
    grip,
    hand,
    look: weight('lookAt') * Math.atan2(y - 65 - drop, x) * 0.32,
    reach: Math.max(weight('reach'), tool),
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
