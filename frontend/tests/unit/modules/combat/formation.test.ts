import { describe, expect, it } from 'vitest'
import { combatShifts, type Fighter } from '@/modules/combat/models/formation'

const fighter = (id: string, home: number, height = 100, reach?: number): Fighter => ({
  id,
  home,
  height,
  reach,
})
const places = (engaged: Fighter[], waiting: Fighter[], target: number, edge = 0) => {
  const shifts = combatShifts(engaged, waiting, target, edge)
  return Object.fromEntries([...engaged, ...waiting].map((f) => [f.id, f.home + shifts.get(f.id)!]))
}

describe('combatShifts', () => {
  it('leaves everyone at home while nobody has closed in', () => {
    expect(places([], [fighter('a', 40), fighter('b', 60)], 300)).toEqual({ a: 40, b: 60 })
  })

  it('stops a melee fighter at reach and steps a teammate out of the way', () => {
    // The phone case from the audit: the free spot is right in front of a large teammate.
    const at = places([fighter('ghoul', 30, 96, 0.58)], [fighter('behemoth', 115, 125)], 205)
    expect(at.ghoul).toBeCloseTo(205 - 96 * 0.58)
    expect(at.ghoul - at.behemoth).toBeCloseTo((96 + 125) * 0.24)
  })

  it('queues by body size, so a large second attacker does not cover the first', () => {
    const at = places([fighter('a', 20, 100, 0.58), fighter('b', 80, 130, 0.58)], [], 400)
    expect(at.a).toBeCloseTo(342)
    expect(at.a - at.b).toBeCloseTo(230 * 0.24)
  })

  it('does not pull back a fighter who is already within reach', () => {
    expect(places([fighter('a', 180, 100, 0.58)], [], 200)).toEqual({ a: 180 })
  })

  it('keeps a crowded waiting row as it was and never pushes anyone off the edge', () => {
    const row = [20, 50, 80].map((home, i) => fighter(`w${i}`, home))
    expect(places([fighter('m', 110, 100, 0.58)], row, 600)).toMatchObject({
      w0: 20,
      w1: 50,
      w2: 80,
    })
    const tight = places([fighter('m', 110, 100, 0.58)], row, 170)
    for (const { id, home } of row) expect(tight[id]).toBeGreaterThanOrEqual(Math.min(home, 24))
  })

  it('closes a phone row up evenly instead of stacking it on the edge', () => {
    // Six responders at 390px: the second attacker takes the floor the others were standing on.
    const homes = [47, 74, 105, 136]
    const at = places(
      [fighter('ada', 100, 125, 0.58), fighter('bob', 160, 96, 0.58)],
      homes.map((home, i) => fighter(`w${i}`, home, 96)),
      273,
      16
    )
    const row = Object.values(at).sort((a, b) => a - b)
    expect(row[0]).toBeGreaterThanOrEqual(16 + 96 * 0.24 - 0.01)
    row.slice(1).forEach((x, i) => expect(x - row[i]!).toBeGreaterThan(12))
  })
})
