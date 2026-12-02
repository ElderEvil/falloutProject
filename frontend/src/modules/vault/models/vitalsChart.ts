import type { components } from '@/core/types/api.generated'

export type VaultVitalsSample = components['schemas']['VaultVitalsSample']
export type VitalsMetric = 'power' | 'food' | 'water' | 'happiness' | 'caps'
export type VitalsResourceMetric = 'power' | 'food' | 'water'
export type VitalsCountMetric = 'caps'

/** Small multiples render in this fixed viewBox; the caller stretches it with CSS. */
export const CHART_WIDTH = 100
export const CHART_HEIGHT = 28

/**
 * A paused vault stops sampling instead of recording zeros, so a jump of more
 * than this many buckets is a hole: joining it would invent uptime.
 */
export const GAP_BUCKET_FACTOR = 2

/** Default sampling cadence, used when the response omits a usable bucket size. */
const DEFAULT_BUCKET_SECONDS = 300

/** Sliver above capacity so the rule and a full bar are not clipped at the top edge. */
const CAPACITY_HEADROOM = 1.08

/** Breathing room around a stock with no ceiling, as a share of its observed range. */
const COUNT_HEADROOM = 0.15

export interface VitalsMetricDescriptor {
  key: VitalsMetric
  label: string
  icon: string
}

/** Display order of the four small multiples. Caps have their own panel, not a row. */
export const VITALS_METRICS: readonly VitalsMetricDescriptor[] = [
  { key: 'power', label: 'Power', icon: 'mdi:lightning-bolt' },
  { key: 'food', label: 'Food', icon: 'mdi:silverware' },
  { key: 'water', label: 'Water', icon: 'mdi:water' },
  { key: 'happiness', label: 'Happiness', icon: 'mdi:emoticon-happy-outline' },
]

const RESOURCE_MAX_KEY = {
  power: 'power_max',
  food: 'food_max',
  water: 'water_max',
} as const satisfies Record<VitalsResourceMetric, keyof VaultVitalsSample>

export function isResourceMetric(metric: VitalsMetric): metric is VitalsResourceMetric {
  return metric === 'power' || metric === 'food' || metric === 'water'
}

/** A stock with no ceiling (caps): scales to its own observed band, draws no rule. */
export function isCountMetric(metric: VitalsMetric): metric is VitalsCountMetric {
  return metric === 'caps'
}

export interface VitalsChartPoint {
  x: number
  y: number
  value: number
  sampledAt: number
}

export interface VitalsChartSegment {
  points: VitalsChartPoint[]
  /** Empty for a lone sample: the caller draws a dot instead of a line. */
  linePath: string
  /** Empty for a lone sample; otherwise the line closed along the baseline. */
  areaPath: string
}

export interface VitalsChartGeometry {
  metric: VitalsMetric
  /** One entry per contiguous run of samples; a pause starts a new segment. */
  segments: VitalsChartSegment[]
  /** Non-empty segment paths, for the two SVG `v-for` loops. */
  linePaths: string[]
  areaPaths: string[]
  /** Readings alone in their segment: no path exists, so the template draws dots. */
  dots: VitalsChartPoint[]
  /** y of the capacity rule, or null when the metric has no ceiling. */
  capacityY: number | null
  /** Bottom of the value domain: 0 for every metric except caps. */
  domainMin: number
  /** Top of the value domain: capacity, 100, or the padded caps band. */
  domainMax: number
  /** How many sample-to-sample pauses broke the line. */
  gapCount: number
  /** True when the response carried no samples at all. */
  isEmpty: boolean
  latestValue: number | null
  latestCapacity: number | null
}

interface BuildOptions {
  bucketSeconds?: number | null
}

function finite(value: number | null | undefined, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Keeps generated path strings short and free of `-0` / exponent noise. */
function round(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100) / 100 + 0
}

function capacityOf(sample: VaultVitalsSample, metric: VitalsMetric): number | null {
  if (metric === 'happiness') return 100
  if (!isResourceMetric(metric)) return null
  return finite(sample[RESOURCE_MAX_KEY[metric]], 0)
}

function valueOf(sample: VaultVitalsSample, metric: VitalsMetric): number {
  return finite(sample[metric], 0)
}

function segmentOf(points: VitalsChartPoint[]): VitalsChartSegment {
  if (points.length < 2) return { points, linePath: '', areaPath: '' }

  const linePath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`)
    .join(' ')
  const first = points[0]!
  const last = points[points.length - 1]!
  const areaPath = `${linePath} L${last.x} ${CHART_HEIGHT} L${first.x} ${CHART_HEIGHT} Z`
  return { points, linePath, areaPath }
}

/**
 * SVG geometry for {@link CHART_WIDTH} x {@link CHART_HEIGHT}. Resources
 * normalise against observed value or capacity; happiness maps 0..100. Pauses
 * break the path instead of bridging the hole.
 */
export function buildVitalsChart(
  samples: readonly VaultVitalsSample[],
  metric: VitalsMetric,
  options: BuildOptions = {}
): VitalsChartGeometry {
  const bucketSeconds =
    typeof options.bucketSeconds === 'number' &&
    Number.isFinite(options.bucketSeconds) &&
    options.bucketSeconds > 0
      ? options.bucketSeconds
      : DEFAULT_BUCKET_SECONDS

  if (samples.length === 0) {
    return {
      metric,
      segments: [],
      linePaths: [],
      areaPaths: [],
      dots: [],
      capacityY: null,
      domainMin: 0,
      domainMax: 0,
      gapCount: 0,
      isEmpty: true,
      latestValue: null,
      latestCapacity: null,
    }
  }

  const values = samples.map((sample) => valueOf(sample, metric))
  const capacities = samples.map((sample) => capacityOf(sample, metric))

  // Resources fit readings and capacity; happiness ignores stored maxima.
  let domainMin = 0
  let domainMax = 100
  if (isResourceMetric(metric)) {
    const observedCapacity = Math.max(0, ...capacities.map((value) => value ?? 0))
    const observedValue = Math.max(0, ...values)
    domainMax = Math.max(observedValue, observedCapacity) * CAPACITY_HEADROOM
  } else if (isCountMetric(metric)) {
    // Caps have no ceiling, so a zero baseline would squash 12k→15k into the top
    // two pixels. Fit the observed band instead — the widget prints its bounds.
    const low = Math.min(...values)
    const high = Math.max(...values)
    const padding = Math.max((high - low) * COUNT_HEADROOM, Math.abs(high) * 0.005, 1)
    domainMin = Math.max(0, low - padding)
    domainMax = high + padding
  }

  const domainSpan = domainMax - domainMin
  const yOf = (value: number): number => {
    if (!(domainSpan > 0)) return round(CHART_HEIGHT / 2)
    const clamped = Math.min(Math.max(value, domainMin), domainMax)
    return round(CHART_HEIGHT - ((clamped - domainMin) / domainSpan) * CHART_HEIGHT)
  }

  const times = samples.map((sample) => finite(sample.sampled_at, 0))
  const span = times[times.length - 1]! - times[0]!
  const xOf = (time: number, index: number): number => {
    if (samples.length === 1) return round(CHART_WIDTH / 2)
    if (span > 0) return round(((time - times[0]!) / span) * CHART_WIDTH)
    // Identical timestamps would collapse onto one column; fall back to slots.
    return round((index / (samples.length - 1)) * CHART_WIDTH)
  }

  const gapThreshold = bucketSeconds * GAP_BUCKET_FACTOR
  const segments: VitalsChartSegment[] = []
  let current: VitalsChartPoint[] = []
  let previousSampledAt: number | null = null
  let gapCount = 0

  samples.forEach((sample, index) => {
    const sampledAt = times[index]!
    if (previousSampledAt !== null) {
      const elapsed = sampledAt - previousSampledAt
      // Only a forward jump is a pause; equal or out-of-order stamps stay joined.
      if (elapsed > gapThreshold) {
        if (current.length > 0) segments.push(segmentOf(current))
        current = []
        gapCount += 1
      }
    }
    current.push({
      x: xOf(sampledAt, index),
      y: yOf(values[index]!),
      value: values[index]!,
      sampledAt,
    })
    previousSampledAt = sampledAt
  })
  if (current.length > 0) segments.push(segmentOf(current))

  const capacityY = isResourceMetric(metric)
    ? yOf(Math.max(0, ...capacities.map((value) => value ?? 0)))
    : null

  return {
    metric,
    segments,
    linePaths: segments.map((segment) => segment.linePath).filter(Boolean),
    areaPaths: segments.map((segment) => segment.areaPath).filter(Boolean),
    dots: segments
      .filter((segment) => segment.points.length === 1)
      .flatMap((segment) => segment.points),
    capacityY,
    domainMin,
    domainMax,
    gapCount,
    isEmpty: false,
    latestValue: values[values.length - 1]!,
    latestCapacity: capacities[capacities.length - 1] ?? null,
  }
}
