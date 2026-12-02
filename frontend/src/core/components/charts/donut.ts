/**
 * Donut geometry for the population pies.
 *
 * A slice's arc is a share of the whole, so the maths is degrees, not SVG paths:
 * the component paints `conic-gradient` and the legend reads the same shares.
 */

export interface DonutSlice {
  key: string
  label: string
  value: number
  /** Any CSS colour, normally a theme variable so a palette swap carries through. */
  color: string
}

export interface DonutRing {
  slice: DonutSlice
  /** Degrees where this slice starts, 0 = 12 o'clock. */
  from: number
  to: number
  /** Fraction of the whole, 0..1. */
  share: number
}

/** Slices of one donut, in given order; zero slices take no arc and no legend row. */
export function donutRings(slices: DonutSlice[]): DonutRing[] {
  const total = slices.reduce((sum, slice) => sum + Math.max(0, slice.value), 0)
  if (total === 0) return []

  let cursor = 0
  return slices
    .filter((slice) => slice.value > 0)
    .map((slice) => {
      const from = cursor
      cursor += (slice.value / total) * 360
      return { slice, from, to: cursor, share: slice.value / total }
    })
}

/** CSS gradient for the ring, or null when there is nothing to paint. */
export function conicGradient(rings: DonutRing[]): string | null {
  if (rings.length === 0) return null
  return `conic-gradient(${rings.map((ring) => `${ring.slice.color} ${ring.from}deg ${ring.to}deg`).join(', ')})`
}

/** Percentage for the legend, rounded but never rounded up to a misleading 100. */
export function shareLabel(share: number): string {
  const percent = Math.round(share * 100)
  return percent === 0 && share > 0 ? '<1%' : `${percent}%`
}
