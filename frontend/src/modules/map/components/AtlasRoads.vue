<script setup lang="ts">
import { computed, useId } from 'vue'
import type { WorldSnapshotRead } from '../models/map'
import { MIN_ZOOM } from '../composables/useMapZoomPan'
import {
  MAP_UNITS,
  registryToWire,
  riverCrossings,
  type RiverCrossing,
} from '../utils/atlasProjection'

const props = defineProps<{
  snapshot: WorldSnapshotRead | null
  explored: Uint8Array
  fogDisabled?: boolean
  /** Current map zoom; 1 is the full-world overview, 5 is the closest view. */
  zoom?: number
}>()

// The backbone network stays visible at every zoom; local roads join it as soon
// as the player steps in from the full-world atlas. Close zoom then adds the
// pre-war detail (dashes, decay, labels, rail stops) on top. Both are decoration
// over backend-owned geometry.
const OVERVIEW_ZOOM = 2
const DETAIL_ZOOM = 4

// Weathered asphalt highways and dusty tracks over the painted plate. Every pass is one
// opacity group of opaque strokes, so a layer's own junctions never stack alpha.
// Casings and sleepers multiply into the paint beneath; cores stay normal so
// they survive dark forest. A pass carries the fog clip itself: a clipped parent
// would isolate it from the plate and cancel the blend.
interface StrokePass {
  width: number
  opacity: number
  tone: string
  dash?: string
}

const PASSES: Record<
  RoadLayer['kind'],
  { casing: StrokePass; ties?: StrokePass; core: StrokePass }
> = {
  highway: {
    casing: { width: 1, opacity: 0.7, tone: 'stroke-terrain-road-casing' },
    core: { width: 0.66, opacity: 0.9, tone: 'stroke-terrain-road' },
  },
  country: {
    casing: { width: 0.56, opacity: 0.6, tone: 'stroke-terrain-track-casing' },
    core: { width: 0.32, opacity: 0.8, tone: 'stroke-terrain-road-dim' },
  },
  railroad: {
    casing: { width: 0.54, opacity: 0.7, tone: 'stroke-terrain-rail-bed' },
    ties: { width: 0.78, opacity: 0.7, tone: 'stroke-terrain-rail-tie', dash: '0.12 0.55' },
    core: { width: 0.16, opacity: 0.85, tone: 'stroke-terrain-rail' },
  },
}

// The deck stands out past the road on both sides, so its pale parapets read beside the core.
const BRIDGE_SHOULDER = 0.22
// A bridge deck is the casing tone laid opaque over the river, so the core runs across it.
const BRIDGE_DECK: Record<RoadLayer['kind'], string> = {
  highway: 'fill-terrain-road-casing',
  country: 'fill-terrain-track-casing',
  railroad: 'fill-terrain-rail-bed',
}

// Survey graticule: every 16 units across the 160-unit viewBox (11 lines each way).
const GRATICULE_STEPS = Array.from({ length: 11 }, (_, index) => index * 16)

const REGION_NAMES = [
  'THE DIVIDE',
  'ASH FLATS',
  'RUST BELT',
  'GLOWING SEA',
  'DRY GULCH',
  'OLD TERRITORIES',
  'CINDER WASTES',
  'THE LONG 80',
] as const

const zoom = computed(() => props.zoom ?? 1)
const overview = computed(() => zoom.value < OVERVIEW_ZOOM)
const detailed = computed(() => zoom.value >= DETAIL_ZOOM)

const clipId = `roads-explored-${useId()}`
const fogClip = computed(() => (props.fogDisabled ? undefined : `url(#${clipId})`))

interface RoadSegment {
  id: string
  condition: number
  points: string
  bridges: RiverCrossing[]
}

interface RoadTunnel {
  id: string
  points: string
  /** Both portal arches, each bulging into the rock. */
  portals: string
}

interface RoadLayer {
  kind: 'railroad' | 'country' | 'highway'
  /** Open road: every pass, bridge, shield and decay mark. */
  segments: RoadSegment[]
  /** Straight bores through high ground, drawn as a dashed line between portals. */
  tunnels: RoadTunnel[]
}

/** An arch at each end of a tunnel, as wide as the road casing, bulging into the bore. */
function tunnelPortals(line: [number, number][], width: number): string {
  const [a, b] = [line[0], line[line.length - 1]]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
  const r = width / 2 + 0.15
  const arch = ([x, y]: [number, number], s: number) =>
    `M${x - uy * r} ${y + ux * r}Q${x + s * ux * 2 * r} ${y + s * uy * 2 * r} ${x + uy * r} ${y - ux * r}`
  return arch(a, 1) + arch(b, -1)
}

/** Deterministic per-segment wear, so the same snapshot always looks the same. */
function conditionFor(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 1009
  return 0.35 + (hash % 61) / 100
}

const layers = computed<RoadLayer[]>(() => {
  const snapshot = props.snapshot
  const roads = snapshot?.roads
  if (!roads || roads.base_checksum !== snapshot?.snapshot_checksum) return []
  const wire = (line: [number, number][]) =>
    line.map(([x, y]): [number, number] => [registryToWire(x), registryToWire(y)])
  const lines = roads.segments.map((road) => wire(road.points))
  const rivers = (snapshot.river_courses ?? []).map(({ points, widths }) => ({
    points: wire(points),
    widths: widths.map(registryToWire),
  }))
  const bridges = riverCrossings(lines, rivers)
  const segments = roads.segments.map((road, index) => ({
    kind: road.kind,
    tunnel: road.tunnel === true,
    id: road.id,
    condition: conditionFor(road.id),
    // Geometry (including rounding) is backend-owned. No client smoothing.
    points: lines[index].map(([x, y]) => `${x},${y}`).join(' '),
    bridges: road.tunnel ? [] : bridges[index],
    portals: road.tunnel ? tunnelPortals(lines[index], PASSES[road.kind].casing.width) : '',
  }))
  return (['railroad', 'country', 'highway'] as const).map((kind) => ({
    kind,
    segments: segments.filter((road) => road.kind === kind && !road.tunnel),
    tunnels: segments.filter((road) => road.kind === kind && road.tunnel),
  }))
})

const visibleLayers = computed(() =>
  zoom.value > MIN_ZOOM ? layers.value : layers.value.filter((layer) => layer.kind !== 'country')
)

/** Both parapets of a bridge along its deck, splaying out at each end like a map's bridge mark. */
function bridgeRails(span: number, width: number): string {
  const [end, side, flare] = [span / 2 + 0.5, width / 2 + BRIDGE_SHOULDER, 0.25]
  return [1, -1]
    .map(
      (s) =>
        `M${-end - flare} ${s * (side + flare)}L${-end} ${s * side}H${end}L${end + flare} ${s * (side + flare)}`
    )
    .join('')
}

interface RouteShield {
  id: string
  route: string
  x: number
  y: number
  angle: number
}

/** Fictional pre-war route number derived from the segment id. */
function routeNumber(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 33 + char.charCodeAt(0)) % 89
  return String(10 + hash)
}

function midpointShield(segment: RoadSegment): RouteShield | null {
  const coords = segment.points.split(' ').map((point) => point.split(',').map(Number))
  if (coords.length < 2) return null
  const index = Math.floor((coords.length - 1) / 2)
  const [x1, y1] = coords[index]
  const [x2, y2] = coords[index + 1]
  let angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
  if (angle > 90) angle -= 180
  if (angle < -90) angle += 180
  return {
    id: segment.id,
    route: routeNumber(segment.id),
    x: (x1 + x2) / 2,
    y: (y1 + y2) / 2,
    angle,
  }
}

const routeShields = computed<RouteShield[]>(() => {
  if (!detailed.value) return []
  const highway = layers.value.find((layer) => layer.kind === 'highway')
  return (highway?.segments ?? []).flatMap((segment) => {
    const shield = midpointShield(segment)
    return shield ? [shield] : []
  })
})

interface RailStop {
  key: string
  kind: 'station' | 'water-tower'
  x: number
  y: number
}

const railStops = computed<RailStop[]>(() => {
  if (!detailed.value) return []
  const railroad = layers.value.find((layer) => layer.kind === 'railroad')
  return (railroad?.segments ?? []).flatMap((segment) => {
    const points = segment.points.split(' ')
    const stop = (kind: RailStop['kind'], key: string, point: string): RailStop => {
      const [x, y] = point.split(',').map(Number)
      return { key, kind, x, y }
    }
    return [
      stop('station', `${segment.id}-start`, points[0]),
      stop('water-tower', `${segment.id}-end`, points[points.length - 1]),
    ]
  })
})

interface RegionLabel {
  name: string
  x: number
  y: number
}

/**
 * Deterministic region stencils: one per 2x2 snapshot quadrant that carries
 * enough wasteland/ruins cells. Uses the same cheap hash as `conditionFor`
 * so the same snapshot always yields the same names.
 */
function checksumOffset(checksum: string): number {
  let hash = 0
  for (const char of checksum) hash = (hash * 31 + char.charCodeAt(0)) % 1009
  return hash
}

const regionLabels = computed<RegionLabel[]>(() => {
  const snapshot = props.snapshot
  if (!snapshot || overview.value) return []
  const { width, height, terrain } = snapshot
  if (width < 1 || height < 1 || terrain.length !== width * height) return []

  const offset = checksumOffset(snapshot.snapshot_checksum) % REGION_NAMES.length
  const halfWidth = Math.ceil(width / 2)
  const halfHeight = Math.ceil(height / 2)
  const labels: RegionLabel[] = []

  for (let quadrantY = 0; quadrantY < 2; quadrantY++) {
    for (let quadrantX = 0; quadrantX < 2; quadrantX++) {
      const x0 = quadrantX * halfWidth
      const y0 = quadrantY * halfHeight
      const x1 = Math.min(width, x0 + halfWidth)
      const y1 = Math.min(height, y0 + halfHeight)
      let count = 0
      let sumX = 0
      let sumY = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const tile = terrain[y * width + x]
          if (tile !== 'wasteland' && tile !== 'ruins') continue
          count++
          sumX += x
          sumY += y
        }
      }
      const area = (x1 - x0) * (y1 - y0)
      if (count < Math.max(1, Math.floor(area * 0.02))) continue
      const quadrantIndex = quadrantY * 2 + quadrantX
      labels.push({
        name: REGION_NAMES[(quadrantIndex + offset) % REGION_NAMES.length],
        x: ((sumX / count + 0.5) / width) * MAP_UNITS,
        y: ((sumY / count + 0.5) / height) * MAP_UNITS,
      })
    }
  }
  return labels
})

// One SVG path of explored horizontal runs, rather than thousands of tile nodes.
// An absent/mismatched mask reveals nothing. This also clips the road casings.
const exploredClip = computed(() => {
  const snapshot = props.snapshot
  if (!snapshot || props.explored.length !== snapshot.width * snapshot.height) return ''
  const { width, height } = snapshot
  const sx = MAP_UNITS / width
  const sy = MAP_UNITS / height
  const runs: string[] = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (props.explored[y * width + x] !== 1) continue
      const start = x
      while (x + 1 < width && props.explored[y * width + x + 1] === 1) x++
      runs.push(`M${start * sx} ${y * sy}h${(x - start + 1) * sx}v${sy}H${start * sx}Z`)
    }
  }
  return runs.join(' ')
})
</script>

<template>
  <g v-if="layers.length" class="atlas-roads pointer-events-none" aria-hidden="true">
    <defs>
      <clipPath :id="clipId" clipPathUnits="userSpaceOnUse">
        <path :d="exploredClip" />
      </clipPath>
    </defs>
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <g
        v-bind="{ 'data-role': 'graticule' }"
        :clip-path="fogClip"
        :opacity="0.07"
        class="stroke-terrain-road-paint"
      >
        <line
          v-for="step in GRATICULE_STEPS"
          :key="`graticule-v-${step}`"
          :x1="step"
          y1="0"
          :x2="step"
          y2="160"
          stroke-width="0.12"
        />
        <line
          v-for="step in GRATICULE_STEPS"
          :key="`graticule-h-${step}`"
          x1="0"
          :y1="step"
          x2="160"
          :y2="step"
          stroke-width="0.12"
        />
      </g>

      <g
        v-if="!overview"
        v-bind="{ 'data-role': 'region-labels' }"
        :clip-path="fogClip"
        :opacity="0.1"
        class="fill-terrain-road-paint font-mono"
      >
        <text
          v-for="region in regionLabels"
          :key="`region-${region.name}`"
          :x="region.x"
          :y="region.y"
          font-size="6.2"
          letter-spacing="0.8"
          text-anchor="middle"
          dominant-baseline="middle"
          v-bind="{ 'data-role': 'region-label', 'data-region': region.name }"
        >
          {{ region.name }}
        </text>
      </g>

      <g v-bind="{ 'data-role': 'road-paint' }" class="road-paint">
        <g v-for="layer in visibleLayers" :key="layer.kind" v-bind="{ 'data-layer': layer.kind }">
          <g
            :clip-path="fogClip"
            :opacity="PASSES[layer.kind].casing.opacity"
            :class="PASSES[layer.kind].casing.tone"
            class="mix-blend-multiply"
            :stroke-width="PASSES[layer.kind].casing.width"
          >
            <polyline
              v-for="road in layer.segments"
              :key="`${road.id}-casing`"
              :points="road.points"
              v-bind="{ 'data-role': 'casing' }"
            />
          </g>
          <g
            v-if="PASSES[layer.kind].ties"
            :clip-path="fogClip"
            :opacity="PASSES[layer.kind].ties?.opacity"
            :class="PASSES[layer.kind].ties?.tone"
            class="mix-blend-multiply"
            :stroke-width="PASSES[layer.kind].ties?.width"
            :stroke-dasharray="PASSES[layer.kind].ties?.dash"
            stroke-linecap="butt"
          >
            <polyline
              v-for="road in layer.segments"
              :key="`${road.id}-sleepers`"
              :points="road.points"
              v-bind="{ 'data-role': 'sleepers' }"
            />
          </g>
          <!-- Bridges sit between the casing and the core; the clip stays outside the transforms. -->
          <g :clip-path="fogClip" stroke-linecap="butt">
            <template v-for="road in layer.segments" :key="`${road.id}-bridges`">
              <g
                v-for="(bridge, index) in road.bridges"
                :key="index"
                :transform="`translate(${bridge.x} ${bridge.y}) rotate(${bridge.angle})`"
                v-bind="{ 'data-role': 'bridge' }"
              >
                <rect
                  :x="-(bridge.span / 2 + 0.5)"
                  :y="-(PASSES[layer.kind].casing.width / 2 + BRIDGE_SHOULDER)"
                  :width="bridge.span + 1"
                  :height="PASSES[layer.kind].casing.width + 2 * BRIDGE_SHOULDER"
                  :class="BRIDGE_DECK[layer.kind]"
                  stroke="none"
                />
                <path
                  :d="bridgeRails(bridge.span, PASSES[layer.kind].casing.width)"
                  stroke-width="0.16"
                  class="stroke-terrain-road-paint"
                />
              </g>
            </template>
          </g>
          <g
            :clip-path="fogClip"
            :opacity="PASSES[layer.kind].core.opacity"
            :class="PASSES[layer.kind].core.tone"
            :stroke-width="PASSES[layer.kind].core.width"
          >
            <polyline
              v-for="road in layer.segments"
              :key="road.id"
              :points="road.points"
              v-bind="{ 'data-role': 'road' }"
            />
            <template v-if="layer.kind === 'highway' && detailed">
              <polyline
                v-for="road in layer.segments"
                :key="`${road.id}-dashes`"
                :points="road.points"
                stroke-width="0.1"
                stroke-linecap="butt"
                stroke-dasharray="0.7 0.9"
                class="stroke-terrain-road-paint"
                v-bind="{ 'data-role': 'highway-dashes' }"
              />
            </template>
          </g>
          <g
            v-if="layer.tunnels.length"
            :clip-path="fogClip"
            stroke-linecap="butt"
            v-bind="{ 'data-role': 'tunnels' }"
          >
            <template v-for="road in layer.tunnels" :key="road.id">
              <polyline
                :points="road.points"
                :stroke-width="PASSES[layer.kind].core.width"
                stroke-dasharray="0.6 0.45"
                :opacity="0.8"
                class="stroke-terrain-ink"
                v-bind="{ 'data-role': 'tunnel' }"
              />
              <path
                :d="road.portals"
                stroke-width="0.22"
                class="stroke-terrain-road-paint"
                v-bind="{ 'data-role': 'tunnel-portals' }"
              />
            </template>
          </g>
          <g
            v-if="detailed"
            :clip-path="fogClip"
            :opacity="0.5"
            class="stroke-terrain-ink mix-blend-multiply"
          >
            <polyline
              v-for="road in layer.segments.filter((segment) => segment.condition < 0.5)"
              :key="`${road.id}-decay`"
              :points="road.points"
              :stroke-width="layer.kind === 'country' ? 0.16 : 0.28"
              stroke-dasharray="0.4 1.2"
              stroke-linecap="butt"
              v-bind="{ 'data-role': 'road-decay' }"
            />
          </g>
        </g>
      </g>

      <g
        v-if="detailed"
        v-bind="{ 'data-role': 'route-shields' }"
        :clip-path="fogClip"
        :opacity="0.8"
      >
        <g
          v-for="shield in routeShields"
          :key="`shield-${shield.id}`"
          :transform="`translate(${shield.x} ${shield.y}) rotate(${shield.angle})`"
          v-bind="{ 'data-role': 'route-shield', 'data-route': shield.route }"
        >
          <path
            d="M -2.2 -2 H 2.2 L 2.2 0.4 Q 2.2 2.4 0 2.8 Q -2.2 2.4 -2.2 0.4 Z"
            stroke-width="0.22"
            stroke-linejoin="round"
            class="fill-terrain-ink stroke-terrain-road-paint"
          />
          <text
            x="0"
            y="-1.25"
            font-size="0.8"
            letter-spacing="0.15"
            text-anchor="middle"
            dominant-baseline="middle"
            class="fill-terrain-road-paint font-mono"
          >
            OLD
          </text>
          <text
            x="0"
            y="0.2"
            font-size="1.9"
            letter-spacing="0.1"
            text-anchor="middle"
            dominant-baseline="middle"
            class="fill-terrain-road-paint font-mono"
          >
            {{ shield.route }}
          </text>
        </g>
      </g>

      <!-- The clip sits outside the translated stops: userSpaceOnUse would move it with them. -->
      <g :clip-path="fogClip">
        <g
          v-for="stop in railStops"
          :key="stop.key"
          :transform="`translate(${stop.x} ${stop.y})`"
          v-bind="{ 'data-role': 'rail-stop' }"
        >
          <template v-if="stop.kind === 'station'">
            <rect
              x="-1.6"
              y="-1.6"
              width="3.2"
              height="3.2"
              stroke-width="0.18"
              class="fill-terrain-ink stroke-terrain-rail/80"
            />
          </template>
          <template v-else>
            <circle
              cx="0"
              cy="-2.2"
              r="1.1"
              stroke-width="0.18"
              class="fill-terrain-ink stroke-terrain-rail/80"
            />
            <line
              x1="-0.8"
              y1="-1.1"
              x2="-0.8"
              y2="0.8"
              stroke-width="0.18"
              class="stroke-terrain-rail/80"
            />
            <line
              x1="0.8"
              y1="-1.1"
              x2="0.8"
              y2="0.8"
              stroke-width="0.18"
              class="stroke-terrain-rail/80"
            />
          </template>
        </g>
      </g>
    </g>
  </g>
</template>
