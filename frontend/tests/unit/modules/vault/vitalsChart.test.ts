import { describe, expect, it } from 'vite-plus/test'
import {
  buildVitalsChart,
  CHART_HEIGHT,
  CHART_WIDTH,
  GAP_BUCKET_FACTOR,
  type VaultVitalsSample,
  type VitalsChartGeometry,
} from '@/modules/vault/models/vitalsChart'

const BUCKET = 300

function sample(overrides: Partial<VaultVitalsSample> = {}): VaultVitalsSample {
  return {
    game_time: 0,
    sampled_at: 0,
    power: 50,
    power_max: 100,
    food: 50,
    food_max: 100,
    water: 50,
    water_max: 100,
    happiness: 50,
    caps: 100,
    ...overrides,
  }
}

/** Points in sample order; the geometry exposes segments, the assertions read flat. */
const pointsOf = (chart: VitalsChartGeometry) => chart.segments.flatMap((segment) => segment.points)

/** Every number in a path string must be finite; SVG drops the whole path otherwise. */
function assertSanePaths(paths: string[]): void {
  for (const path of paths) {
    expect(path).not.toMatch(/NaN|Infinity|undefined/)
  }
}

describe('buildVitalsChart', () => {
  it('draws a dot for each reading that stands alone in its segment', () => {
    const gap = BUCKET * (GAP_BUCKET_FACTOR + 1)
    const chart = buildVitalsChart(
      [sample({ sampled_at: 0 }), sample({ sampled_at: gap })],
      'power',
      {
        bucketSeconds: BUCKET,
      }
    )

    expect(chart.gapCount).toBe(1)
    expect(chart.linePaths).toEqual([])
    expect(chart.dots.map((dot) => dot.sampledAt)).toEqual([0, gap])
  })

  it('reports an empty series without inventing geometry', () => {
    const chart = buildVitalsChart([], 'power', { bucketSeconds: BUCKET })

    expect(chart.isEmpty).toBe(true)
    expect(chart.segments).toEqual([])
    expect(pointsOf(chart)).toEqual([])
    expect(chart.linePaths).toEqual([])
    expect(chart.areaPaths).toEqual([])
    expect(chart.capacityY).toBeNull()
    expect(chart.domainMin).toBe(0)
    expect(chart.domainMax).toBe(0)
    expect(chart.latestValue).toBeNull()
  })

  it('draws a flat series as one straight segment', () => {
    const samples = [0, 1, 2, 3].map((index) =>
      sample({ sampled_at: index * BUCKET, power: 40, power_max: 100 })
    )

    const chart = buildVitalsChart(samples, 'power', { bucketSeconds: BUCKET })

    expect(chart.segments).toHaveLength(1)
    expect(chart.linePaths).toHaveLength(1)
    expect(chart.areaPaths).toHaveLength(1)
    const ys = new Set(pointsOf(chart).map((point) => point.y))
    expect(ys.size).toBe(1)
    expect(pointsOf(chart)[0]!.x).toBe(0)
    expect(pointsOf(chart)[3]!.x).toBe(CHART_WIDTH)
    assertSanePaths(chart.linePaths)
    assertSanePaths(chart.areaPaths)
  })

  it('collapses an all-zero series to mid-height instead of dividing by zero', () => {
    const samples = [0, 1, 2].map((index) =>
      sample({ sampled_at: index * BUCKET, power: 0, power_max: 0 })
    )

    const chart = buildVitalsChart(samples, 'power', { bucketSeconds: BUCKET })
    expect(pointsOf(chart).map((point) => point.y)).toEqual([
      CHART_HEIGHT / 2,
      CHART_HEIGHT / 2,
      CHART_HEIGHT / 2,
    ])
    assertSanePaths(chart.linePaths)
    assertSanePaths(chart.areaPaths)
  })

  it('renders a single sample as a dot with no line', () => {
    const chart = buildVitalsChart([sample({ sampled_at: 900, power: 25 })], 'power', {
      bucketSeconds: BUCKET,
    })

    expect(chart.segments).toHaveLength(1)
    expect(pointsOf(chart)).toHaveLength(1)
    expect(pointsOf(chart)[0]!.x).toBe(CHART_WIDTH / 2)
    expect(chart.linePaths).toEqual([])
    expect(chart.areaPaths).toEqual([])
  })

  it('breaks the path when samples are more than two buckets apart', () => {
    const samples = [
      sample({ sampled_at: 0 }),
      sample({ sampled_at: BUCKET }),
      // Paused vault: the next sample lands long after the pause.
      sample({ sampled_at: BUCKET * (GAP_BUCKET_FACTOR + 3) }),
      sample({ sampled_at: BUCKET * (GAP_BUCKET_FACTOR + 4) }),
    ]

    const chart = buildVitalsChart(samples, 'power', { bucketSeconds: BUCKET })

    expect(chart.gapCount).toBe(1)
    expect(chart.segments).toHaveLength(2)
    expect(chart.segments[0]!.points).toHaveLength(2)
    expect(chart.segments[1]!.points).toHaveLength(2)
    expect(chart.linePaths).toHaveLength(2)
    expect(chart.areaPaths).toHaveLength(2)
    assertSanePaths(chart.linePaths)
    assertSanePaths(chart.areaPaths)
  })

  it('keeps the line whole at exactly one bucket-length of drift', () => {
    const samples = [sample({ sampled_at: 0 }), sample({ sampled_at: BUCKET * GAP_BUCKET_FACTOR })]

    const chart = buildVitalsChart(samples, 'power', { bucketSeconds: BUCKET })

    expect(chart.gapCount).toBe(0)
    expect(chart.segments).toHaveLength(1)
  })

  it('normalises resources against capacity and returns the capacity rule', () => {
    const samples = [
      sample({ sampled_at: 0, power: 20, power_max: 100 }),
      sample({ sampled_at: BUCKET, power: 40, power_max: 100 }),
    ]

    const chart = buildVitalsChart(samples, 'power', { bucketSeconds: BUCKET })

    // Domain covers the stored maximum (plus headroom), not just the readings.
    expect(chart.capacityY).not.toBeNull()
    // Full capacity sits just below the top edge, above every reading.
    expect(chart.capacityY!).toBeGreaterThan(0)
    expect(pointsOf(chart).every((point) => point.y > chart.capacityY!)).toBe(true)
    // Lower reading is plotted lower (larger y).
    expect(pointsOf(chart)[0]!.y).toBeGreaterThan(pointsOf(chart)[1]!.y)
  })

  it('fits the capacity rule when a reading exceeds the stored maximum', () => {
    const samples = [sample({ sampled_at: 0, power: 140, power_max: 100 })]

    const chart = buildVitalsChart(samples, 'power', { bucketSeconds: BUCKET })
    expect(chart.capacityY!).toBeGreaterThan(0)
    // Anything above capacity plots above the rule (smaller y).
    expect(pointsOf(chart)[0]!.y).toBeLessThan(chart.capacityY!)
  })

  it('keeps happiness on a fixed 0..100 scale without a capacity rule', () => {
    const samples = [
      sample({ sampled_at: 0, happiness: 0 }),
      sample({ sampled_at: BUCKET, happiness: 100 }),
    ]

    const chart = buildVitalsChart(samples, 'happiness', { bucketSeconds: BUCKET })

    expect(chart.capacityY).toBeNull()
    expect(pointsOf(chart)[0]!.y).toBe(CHART_HEIGHT)
    expect(pointsOf(chart)[1]!.y).toBe(0)
  })

  it('fits caps to their own band instead of a ceiling they do not have', () => {
    const samples = [
      sample({ sampled_at: 0, caps: 12000 }),
      sample({ sampled_at: BUCKET, caps: 15000 }),
    ]

    const chart = buildVitalsChart(samples, 'caps', { bucketSeconds: BUCKET })

    expect(chart.capacityY).toBeNull()
    // A zero baseline would squeeze this rise into the top pixels; the band pads instead.
    expect(chart.domainMin).toBeGreaterThan(0)
    expect(chart.domainMin).toBeLessThan(12000)
    expect(chart.domainMax).toBeGreaterThan(15000)
    // Low caps still mean a low y: the chart is not inverted.
    expect(pointsOf(chart)[0]!.y).toBeGreaterThan(pointsOf(chart)[1]!.y)
    expect(pointsOf(chart)[1]!.y).toBeLessThan(CHART_HEIGHT / 2)
  })

  it('keeps a flat caps series visible without dividing by zero', () => {
    const samples = [
      sample({ sampled_at: 0, caps: 800 }),
      sample({ sampled_at: BUCKET, caps: 800 }),
    ]

    const chart = buildVitalsChart(samples, 'caps', { bucketSeconds: BUCKET })

    expect(chart.domainMax).toBeGreaterThan(chart.domainMin)
    assertSanePaths(chart.linePaths)
    expect(pointsOf(chart)[0]!.y).toBe(pointsOf(chart)[1]!.y)
    expect(pointsOf(chart)[0]!.y).toBeGreaterThan(0)
    expect(pointsOf(chart)[0]!.y).toBeLessThan(CHART_HEIGHT)
  })

  it('never emits NaN or Infinity for degenerate timestamps', () => {
    const samples = [
      sample({ sampled_at: 500 }),
      sample({ sampled_at: 500 }),
      sample({ sampled_at: 500 }),
    ]

    const chart = buildVitalsChart(samples, 'food', { bucketSeconds: BUCKET })

    expect(chart.segments).toHaveLength(1)
    assertSanePaths(chart.linePaths)
    assertSanePaths(chart.areaPaths)
    expect(pointsOf(chart).every((point) => Number.isFinite(point.x))).toBe(true)
  })
})
