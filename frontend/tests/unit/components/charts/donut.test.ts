import { describe, expect, it } from 'vite-plus/test'
import {
  conicGradient,
  donutRings,
  shareLabel,
  type DonutSlice,
} from '@/core/components/charts/donut'

function slice(key: string, value: number, color = `var(--${key})`): DonutSlice {
  return { key, label: key, value, color }
}

describe('donutRings', () => {
  it('turns counts into degrees of the whole', () => {
    const rings = donutRings([slice('a', 3), slice('b', 1)])

    expect(rings.map((ring) => [ring.slice.key, ring.from, ring.to])).toEqual([
      ['a', 0, 270],
      ['b', 270, 360],
    ])
    expect(rings.map((ring) => ring.share)).toEqual([0.75, 0.25])
  })

  it('drops empty slices so they take neither arc nor legend row', () => {
    const rings = donutRings([slice('a', 2), slice('b', 0), slice('c', 2)])

    expect(rings.map((ring) => ring.slice.key)).toEqual(['a', 'c'])
    // The two survivors split the ring evenly; a zero slice must not eat a gap.
    expect(rings.map((ring) => ring.to)).toEqual([180, 360])
  })

  it('returns nothing for an empty or all-zero dimension', () => {
    expect(donutRings([])).toEqual([])
    expect(donutRings([slice('a', 0), slice('b', 0)])).toEqual([])
  })

  it('treats a negative count as zero rather than shrinking the whole', () => {
    const rings = donutRings([slice('a', 2), slice('b', -5)])

    expect(rings).toHaveLength(1)
    expect(rings[0]!.to).toBe(360)
  })
})

describe('conicGradient', () => {
  it('is null when there is nothing to paint', () => {
    expect(conicGradient([])).toBeNull()
  })

  it('stops at every slice boundary in order', () => {
    const gradient = conicGradient(donutRings([slice('a', 1, 'red'), slice('b', 1, 'blue')]))

    expect(gradient).toBe('conic-gradient(red 0deg 180deg, blue 180deg 360deg)')
  })
})

describe('shareLabel', () => {
  it('rounds to whole percent', () => {
    expect(shareLabel(0.5)).toBe('50%')
    expect(shareLabel(0.755)).toBe('76%')
  })

  it('never hides a slice behind a 0% label', () => {
    expect(shareLabel(0.004)).toBe('<1%')
    expect(shareLabel(0)).toBe('0%')
  })
})
