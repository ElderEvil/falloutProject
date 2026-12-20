import { expect, it } from 'vite-plus/test'
import { presets, sample, solveArm, type Sequence } from '@/modules/dwellers/dev/rigActions'

it('keeps both arm segments rigid and clamps an unreachable hand', () => {
  for (const x of [0, 60, 100]) {
    const {
      elbow: [ex, ey],
      wrist: [wx, wy],
    } = solveArm([0, 0], [x, 0], 40)
    expect(Math.hypot(ex, ey)).toBeCloseTo(40)
    expect(Math.hypot(wx - ex, wy - ey)).toBeCloseTo(40)
    expect(wx).toBeCloseTo(Math.min(80, x))
    expect(wy).toBeCloseTo(0)
  }
})

it.each([-1, 1])('pivots the tool around a fixed target while bending toward side %i', (side) => {
  const sequence: Sequence = {
    target: [72 * side, 166],
    prop: 'ratchet',
    cues: [
      ['bend', 0, 1],
      ['useTool', 0.2, 0.8],
    ],
  }
  expect(sample(sequence, 0.15).reach).toBe(0)
  expect(sample(sequence, 0.15).tilt).toBeGreaterThan(0)
  for (const phase of [0.4, 0.5, 0.6]) {
    const {
      grip: [x, y],
      facing,
      swing,
      reach,
    } = sample(sequence, phase)
    expect(reach).toBe(1)
    expect((x + 32 * Math.cos(swing)) * facing).toBeCloseTo(sequence.target[0])
    expect(y - 32 * Math.sin(swing)).toBeCloseTo(sequence.target[1])
  }
  expect(sample(sequence, 1)).toEqual(sample(sequence, 0))
})

it('turns toward the target before lifting a case and blending into a carry', () => {
  const sequence: Sequence = {
    target: [-45, 110],
    prop: 'case',
    cues: [
      ['turn', 0, 1],
      ['hold', 0.2, 0.8],
      ['carry', 0.4, 0.8],
    ],
  }
  expect(sample(sequence, 0)).toMatchObject({ facing: 1, lift: 0, carry: 0 })
  expect(sample(sequence, 0.4)).toMatchObject({ facing: -1, lift: 1, carry: 0 })
  expect(sample(sequence, 0.55)).toMatchObject({ facing: -1, lift: 1, carry: 1 })
  expect(sample(sequence, 1)).toEqual(sample(sequence, 0))
})

it('selects working posture from height above the floor', () => {
  const at = (height: number) => sample({ target: [60, height], cues: [['reach', 0, 1]] }, 0.5)
  expect(at(190).tilt).toBeGreaterThan(0)
  expect(at(190).drop).toBe(0)
  expect(at(110).tilt).toBeGreaterThan(at(190).tilt)
  expect(at(110).drop).toBe(0)
  expect(at(55).drop).toBeGreaterThan(30)
})

it('mirrors the solo turn and returns during the middle of the loop', () => {
  expect([0.2, 0.5, 0.8].map((phase) => sample(presets.turn, phase).facing)).toEqual([-1, 1, -1])
})

it('drops into a forward-leaning crouch and eases back to standing', () => {
  const crouch = (phase: number) => sample(presets.crouch, phase)
  expect(crouch(0.5).drop).toBeGreaterThan(43)
  expect(crouch(0.5).tilt).toBeCloseTo(Math.PI / 12)
  expect(crouch(0.125).tilt).toBeCloseTo(Math.PI / 24)
  expect(crouch(1)).toMatchObject({ drop: 0, tilt: 0 })
})
