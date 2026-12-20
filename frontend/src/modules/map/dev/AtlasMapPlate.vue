<script setup lang="ts">
import { computed, useId } from 'vue'
import { smoothPath } from '../utils/tracePath'
import AtlasRegionArt from './AtlasRegionArt.vue'
import {
  ATLAS_WORLD,
  type AtlasRegion,
  type AtlasTrail,
  type ChartState,
} from './atlasPreviewFixture'

const props = defineProps<{
  regions: readonly AtlasRegion[]
  trails: readonly AtlasTrail[]
  chartStates: Readonly<Record<string, ChartState>>
  selectedRegionId: string | null
  previewPath: readonly [number, number][] | null
  expeditionPath: readonly [number, number][] | null
  raidPath: readonly [number, number][] | null
}>()

const emit = defineEmits<{ (e: 'select-region', regionId: string): void }>()

const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
const ids = {
  paper: `atlas-paper-${uid}`,
  vignette: `atlas-vignette-${uid}`,
  hatch: `atlas-hatch-${uid}`,
  fogHatch: `atlas-fog-hatch-${uid}`,
  stipple: `atlas-stipple-${uid}`,
  grain: `atlas-grain-${uid}`,
  arrow: `atlas-arrow-${uid}`,
  raidArrow: `atlas-raid-arrow-${uid}`,
}

const clipIds = computed(() =>
  Object.fromEntries(props.regions.map((region) => [region.id, `atlas-clip-${uid}-${region.id}`]))
)

const trailPaths = computed(() =>
  props.trails.map((trail) => ({ id: trail.id, d: smoothPath(trail.points) }))
)
const previewD = computed(() => (props.previewPath ? smoothPath([...props.previewPath]) : null))
const expeditionD = computed(() =>
  props.expeditionPath ? smoothPath([...props.expeditionPath]) : null
)
const raidD = computed(() => (props.raidPath ? smoothPath([...props.raidPath]) : null))

const surveyGrid = computed(() => {
  const lines: string[] = []
  for (let x = 160; x < ATLAS_WORLD.width; x += 160) lines.push(`M ${x} 56 V 944`)
  for (let y = 160; y < ATLAS_WORLD.height; y += 160) lines.push(`M 56 ${y} H 1544`)
  return lines.join(' ')
})

const frameTicks = computed(() => {
  const ticks: string[] = []
  const inset = 12
  for (let x = 160; x < ATLAS_WORLD.width; x += 160) {
    ticks.push(`M ${x} 42 V ${42 + inset} M ${x} ${958 - inset} V 958`)
  }
  for (let y = 160; y < ATLAS_WORLD.height; y += 160) {
    ticks.push(`M 42 ${y} H ${42 + inset} M ${1558 - inset} ${y} H 1558`)
  }
  return ticks.join(' ')
})

function stateOf(regionId: string): ChartState {
  return props.chartStates[regionId] ?? 'uncharted'
}

function regionLabel(region: AtlasRegion): { name: string; subtitle: string } {
  const state = stateOf(region.id)
  if (state === 'charted') {
    return { name: region.name.toUpperCase(), subtitle: region.subtitle.toUpperCase() }
  }
  if (state === 'rumored') {
    return { name: region.name.toUpperCase(), subtitle: 'RUMORED · SKETCH ONLY' }
  }
  return { name: 'UNCHARTED', subtitle: 'SURVEY PENDING' }
}
</script>

<template>
  <svg
    class="atlas-plate"
    :viewBox="`0 0 ${ATLAS_WORLD.width} ${ATLAS_WORLD.height}`"
    preserveAspectRatio="xMidYMid meet"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <linearGradient :id="ids.paper" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" class="paper-stop paper-stop--light" />
        <stop offset="52%" class="paper-stop paper-stop--mid" />
        <stop offset="100%" class="paper-stop paper-stop--dark" />
      </linearGradient>
      <radialGradient :id="ids.vignette" cx="50%" cy="46%" r="72%">
        <stop offset="52%" class="vignette-stop vignette-stop--clear" />
        <stop offset="100%" class="vignette-stop vignette-stop--edge" />
      </radialGradient>
      <pattern
        :id="ids.hatch"
        patternUnits="userSpaceOnUse"
        width="18"
        height="18"
        patternTransform="rotate(-28)"
      >
        <path d="M 0 0 V 18" class="pattern-ink" />
      </pattern>
      <pattern :id="ids.stipple" patternUnits="userSpaceOnUse" width="24" height="24">
        <circle cx="5" cy="7" r="1.15" class="pattern-ink" />
        <circle cx="16" cy="18" r="0.95" class="pattern-ink" />
      </pattern>
      <pattern
        :id="ids.fogHatch"
        patternUnits="userSpaceOnUse"
        width="17"
        height="17"
        patternTransform="rotate(34)"
      >
        <path d="M 0 0 V 17" class="pattern-fog" />
      </pattern>
      <filter :id="ids.grain" x="0" y="0" width="100%" height="100%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.82"
          numOctaves="2"
          seed="11"
          stitchTiles="stitch"
          result="noise"
        />
        <feColorMatrix in="noise" type="saturate" values="0" />
      </filter>
      <marker
        :id="ids.arrow"
        markerUnits="userSpaceOnUse"
        markerWidth="15"
        markerHeight="15"
        refX="10"
        refY="7"
        viewBox="0 0 14 14"
        orient="auto"
      >
        <path d="M 0 0 L 14 7 L 0 14 L 3.5 7 Z" class="marker-primary" />
      </marker>
      <marker
        :id="ids.raidArrow"
        markerUnits="userSpaceOnUse"
        markerWidth="15"
        markerHeight="15"
        refX="10"
        refY="7"
        viewBox="0 0 14 14"
        orient="auto"
      >
        <path d="M 0 0 L 14 7 L 0 14 L 3.5 7 Z" class="marker-warning" />
      </marker>
      <clipPath v-for="region in regions" :id="clipIds[region.id]" :key="region.id">
        <path :d="region.path" />
      </clipPath>
    </defs>

    <rect
      x="0"
      y="0"
      :width="ATLAS_WORLD.width"
      :height="ATLAS_WORLD.height"
      class="plate-backdrop"
      :fill="`url(#${ids.paper})`"
    />
    <path :d="surveyGrid" class="survey-grid" />
    <path d="M 800 56 V 944 M 56 500 H 1544" class="fold-line" />

    <!-- Region art layer: illustrated plates, revealed by the fog layer below. -->
    <g class="region-art-layer">
      <g
        v-for="region in regions"
        :key="region.id"
        class="region-art"
        :class="[`palette--${region.id}`, `state--${stateOf(region.id)}`]"
      >
        <g :clip-path="`url(#${clipIds[region.id]})`">
          <path :d="region.path" class="region-land" />
          <path :d="region.path" class="region-hatch" :fill="`url(#${ids.hatch})`" />
          <AtlasRegionArt :region-id="region.id" :hatch-id="ids.hatch" :stipple-id="ids.stipple" />
        </g>
      </g>
    </g>

    <!-- Authored trail graph: cartography, drawn under fog. -->
    <g class="trail-network">
      <template v-for="trail in trailPaths" :key="trail.id">
        <path :d="trail.d" class="trail-casing" />
        <path :d="trail.d" class="trail-ink" />
      </template>
    </g>

    <!-- Region fog: uncharted ink wash + rumored veil over art and trails. -->
    <g class="fog-layer">
      <g
        v-for="region in regions"
        :key="region.id"
        class="region-veil"
        :class="[`palette--${region.id}`, `veil--${stateOf(region.id)}`]"
      >
        <path :d="region.path" class="veil-fill" />
        <path :d="region.path" class="veil-hatch" :fill="`url(#${ids.fogHatch})`" />
      </g>
    </g>

    <!-- Region borders and hand-lettered labels stay legible over fog. -->
    <g class="region-outline-layer">
      <g
        v-for="region in regions"
        :key="region.id"
        class="region-outline"
        :class="[
          `palette--${region.id}`,
          `outline--${stateOf(region.id)}`,
          { 'is-focused': selectedRegionId === region.id },
        ]"
      >
        <path :d="region.path" class="outline-shadow" />
        <path :d="region.path" class="outline-stroke" />
        <path :d="region.path" class="outline-sketch" />
      </g>
    </g>
    <g class="region-label-layer">
      <g
        v-for="region in regions"
        :key="region.id"
        class="region-label"
        :class="[
          `palette--${region.id}`,
          `label--${stateOf(region.id)}`,
          { 'is-focused': selectedRegionId === region.id },
        ]"
      >
        <text :x="region.label.x" :y="region.label.y" text-anchor="middle" class="region-name">
          {{ regionLabel(region).name }}
        </text>
        <text
          :x="region.label.x"
          :y="region.label.y + 25"
          text-anchor="middle"
          class="region-subtitle"
        >
          {{ regionLabel(region).subtitle }}
        </text>
        <path
          v-if="selectedRegionId === region.id"
          :d="`M ${region.label.x - 42} ${region.label.y + 36} H ${region.label.x + 42}`"
          class="label-rule"
        />
      </g>
    </g>

    <!-- Live overlays: planned route preview, active expedition, incoming raid. -->
    <g class="live-paths">
      <template v-if="previewD">
        <path :d="previewD" class="preview-casing" />
        <path :d="previewD" class="preview-route" :marker-end="`url(#${ids.arrow})`" />
      </template>
      <template v-if="expeditionD">
        <path :d="expeditionD" class="expedition-casing" />
        <path :d="expeditionD" class="expedition-route" :marker-end="`url(#${ids.arrow})`" />
      </template>
      <template v-if="raidD">
        <path :d="raidD" class="raid-casing" />
        <path :d="raidD" class="raid-route" :marker-end="`url(#${ids.raidArrow})`" />
      </template>
    </g>

    <!-- Pointer shortcut: clicking a region selects it; the region list is the keyboard path. -->
    <g class="region-hit-layer">
      <path
        v-for="region in regions"
        :key="region.id"
        :d="region.path"
        class="region-hit"
        @click="emit('select-region', region.id)"
      />
    </g>

    <!-- Survey sheet furniture: neatline, registration ticks, compass, grain. -->
    <g class="sheet-furniture">
      <path :d="frameTicks" class="frame-ticks" />
      <rect x="42" y="42" width="1516" height="916" class="frame-outer" />
      <rect x="55" y="55" width="1490" height="890" class="frame-inner" />
      <path
        d="M 42 42 h 26 M 42 42 v 26 M 1558 42 h -26 M 1558 42 v 26 M 42 958 h 26 M 42 958 v -26 M 1558 958 h -26 M 1558 958 v -26"
        class="corner-marks"
      />
      <text x="76" y="83" class="frame-caption">WASTELAND SURVEY AUTHORITY · FIELD SHEET 04</text>
      <text x="1524" y="83" text-anchor="end" class="frame-caption">
        ILLUSTRATED REGIONS · PROVISIONAL
      </text>
      <text x="1524" y="934" text-anchor="end" class="frame-caption frame-caption--faint">
        SHARED WORLD · ALL VAULTS READ THE SAME SHEET
      </text>
      <g class="compass-rose" transform="translate(1460 922)">
        <circle r="27" class="compass-ring" />
        <circle r="21" class="compass-ring compass-ring--inner" />
        <path d="M 0 -30 V 30 M -30 0 H 30" class="compass-axis" />
        <path d="M 0 -31 L 7 0 L 0 12 L -7 0 Z" class="compass-needle" />
        <path d="M -31 0 L 0 7 L 12 0 L 0 -7 Z" class="compass-needle-soft" />
        <circle r="2.6" class="compass-pivot" />
        <text x="0" y="-35" text-anchor="middle" class="compass-north">N</text>
      </g>
    </g>

    <rect
      x="0"
      y="0"
      :width="ATLAS_WORLD.width"
      :height="ATLAS_WORLD.height"
      class="plate-grain"
      :filter="`url(#${ids.grain})`"
    />
    <rect
      x="0"
      y="0"
      :width="ATLAS_WORLD.width"
      :height="ATLAS_WORLD.height"
      class="plate-vignette"
      :fill="`url(#${ids.vignette})`"
    />
  </svg>
</template>

<style scoped>
.atlas-plate {
  display: block;
  width: 100%;
  height: 100%;
  font-family: var(--font-family-mono);
}

.paper-stop--light {
  stop-color: var(--color-surface);
}

.paper-stop--mid {
  stop-color: var(--color-surface-sunken);
}

.paper-stop--dark {
  stop-color: var(--color-surface-canvas);
}

.vignette-stop--clear {
  stop-color: var(--color-surface-canvas);
  stop-opacity: 0;
}

.vignette-stop--edge {
  stop-color: var(--color-surface-canvas);
  stop-opacity: 0.82;
}

.pattern-ink {
  fill: var(--color-terrain-road-paint);
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1;
  opacity: 0.2;
}

.pattern-fog {
  stroke: var(--color-gray-400);
  stroke-width: 1.2;
  opacity: 0.24;
}

.palette--juniper {
  --region-paint: var(--color-terrain-forest);
  --region-accent: var(--color-theme-primary);
}

.palette--rust {
  --region-paint: var(--color-terrain-ruins);
  --region-accent: var(--color-family-industry);
}

.palette--saltmarsh {
  --region-paint: var(--color-terrain-water);
  --region-accent: var(--color-info);
}

.palette--ashen {
  --region-paint: var(--color-gray-600);
  --region-accent: var(--color-caps);
}

.palette--divide {
  --region-paint: var(--color-terrain-hills);
  --region-accent: var(--color-warning);
}

.palette--stackyards {
  --region-paint: color-mix(in srgb, var(--color-terrain-ruins) 68%, var(--color-family-threat));
  --region-accent: var(--color-family-threat);
}

.survey-grid {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1;
  stroke-dasharray: 2 11;
  opacity: 0.09;
}

.fold-line {
  fill: none;
  stroke: var(--color-gray-200);
  stroke-width: 2;
  opacity: 0.05;
}

.region-art {
  transition:
    opacity 620ms ease,
    filter 620ms ease;
}

.region-art.state--rumored {
  opacity: 0.2;
  filter: saturate(0.4) brightness(0.85);
}

.region-art.state--uncharted {
  opacity: 0;
}

.region-land {
  fill: color-mix(in srgb, var(--region-paint) 54%, var(--color-surface-sunken));
  stroke: color-mix(in srgb, var(--region-paint) 30%, transparent);
  stroke-width: 2;
}

.region-hatch {
  opacity: 0.4;
  mix-blend-mode: soft-light;
}

.trail-casing {
  fill: none;
  stroke: var(--color-surface-sunken);
  stroke-width: 5.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.5;
}

.trail-ink {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 3 10;
  opacity: 0.46;
}

.veil-fill {
  fill: var(--color-fog);
  opacity: 0;
  transition: opacity 680ms ease;
}

.veil-hatch {
  opacity: 0;
  transition: opacity 680ms ease;
}

.veil--rumored .veil-fill {
  opacity: 0.76;
}

.veil--rumored .veil-hatch {
  opacity: 0.45;
}

.veil--uncharted .veil-fill {
  opacity: 0.97;
}

.veil--uncharted .veil-hatch {
  opacity: 0.8;
}

.outline-shadow {
  fill: none;
  stroke: var(--color-surface-sunken);
  stroke-width: 9;
  stroke-linejoin: round;
  opacity: 0.58;
}

.outline-stroke {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1.8;
  stroke-linejoin: round;
  opacity: 0.48;
  transition:
    stroke 260ms ease,
    opacity 260ms ease,
    stroke-width 260ms ease;
}

.outline-sketch {
  fill: none;
  stroke: var(--region-accent);
  stroke-width: 1;
  stroke-linejoin: round;
  stroke-dasharray: 18 12 3 12;
  opacity: 0.35;
}

.outline--rumored .outline-stroke {
  stroke-dasharray: 6 8;
  opacity: 0.35;
}

.outline--uncharted .outline-stroke {
  stroke: var(--color-gray-500);
  stroke-dasharray: 2 9;
  opacity: 0.24;
}

.region-outline.is-focused .outline-stroke {
  stroke: var(--color-theme-primary);
  stroke-width: 2.6;
  opacity: 0.95;
}

.region-outline.is-focused .outline-shadow {
  stroke: color-mix(in srgb, var(--color-theme-primary) 32%, var(--color-surface-sunken));
  opacity: 0.8;
}

.region-name {
  fill: var(--color-terrain-road-paint);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 31px;
  font-weight: 700;
  letter-spacing: 0.12em;
  paint-order: stroke;
  stroke: var(--color-surface-sunken);
  stroke-width: 6px;
  stroke-linejoin: round;
  transition: fill 220ms ease;
}

.region-subtitle {
  fill: var(--color-terrain-road-paint);
  font-family: var(--font-family-mono);
  font-size: 11px;
  letter-spacing: 0.2em;
  paint-order: stroke;
  stroke: var(--color-surface-sunken);
  stroke-width: 4px;
  stroke-linejoin: round;
  opacity: 0.52;
}

.label--rumored .region-name {
  opacity: 0.66;
}

.label--rumored .region-subtitle {
  opacity: 0.5;
}

.label--uncharted .region-name {
  fill: var(--color-gray-500);
  font-size: 20px;
  letter-spacing: 0.26em;
  opacity: 0.58;
}

.label--uncharted .region-subtitle {
  fill: var(--color-gray-500);
  opacity: 0.35;
}

.region-label.is-focused .region-name {
  fill: var(--color-theme-primary);
}

.region-label.is-focused .region-subtitle {
  opacity: 0.86;
}

.label-rule {
  fill: none;
  stroke: var(--color-theme-primary);
  stroke-width: 2;
  opacity: 0.8;
}

.preview-casing,
.expedition-casing,
.raid-casing {
  fill: none;
  stroke: var(--color-surface-sunken);
  stroke-width: 8;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.68;
}

.preview-route,
.expedition-route,
.raid-route {
  fill: none;
  stroke-width: 3.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.preview-route {
  stroke: var(--color-caps);
  stroke-dasharray: 13 7;
  filter: drop-shadow(0 0 3px color-mix(in srgb, var(--color-caps) 55%, transparent));
  animation: preview-march 1.8s linear infinite;
}

.expedition-route {
  stroke: var(--color-theme-primary);
  stroke-dasharray: 11 6;
  filter: drop-shadow(0 0 4px var(--color-theme-glow));
  animation: expedition-march 1.5s linear infinite;
}

.raid-route {
  stroke: var(--color-warning);
  stroke-dasharray: 5 8;
  filter: drop-shadow(0 0 4px color-mix(in srgb, var(--color-warning) 55%, transparent));
  animation: raid-march 1.1s linear infinite;
}

.region-hit-layer {
  pointer-events: none;
}

.region-hit {
  fill: transparent;
  pointer-events: all;
  cursor: pointer;
}

.marker-primary {
  fill: var(--color-theme-primary);
}

.marker-warning {
  fill: var(--color-warning);
}

@keyframes preview-march {
  to {
    stroke-dashoffset: -20;
  }
}

@keyframes expedition-march {
  to {
    stroke-dashoffset: -17;
  }
}

@keyframes raid-march {
  to {
    stroke-dashoffset: -13;
  }
}

.frame-outer {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 2.4;
  opacity: 0.5;
}

.frame-inner {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1;
  opacity: 0.2;
}

.frame-ticks {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1.2;
  opacity: 0.4;
}

.corner-marks {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 2.5;
  opacity: 0.75;
}

.frame-caption {
  fill: var(--color-terrain-road-paint);
  font-family: var(--font-family-mono);
  font-size: 11px;
  letter-spacing: 0.18em;
  opacity: 0.5;
}

.frame-caption--faint {
  opacity: 0.32;
}

.compass-ring {
  fill: color-mix(in srgb, var(--color-surface-sunken) 55%, transparent);
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1.4;
  opacity: 0.8;
}

.compass-ring--inner {
  fill: none;
  opacity: 0.35;
}

.compass-axis {
  fill: none;
  stroke: var(--color-terrain-road-paint);
  stroke-width: 0.9;
  opacity: 0.34;
}

.compass-needle {
  fill: var(--color-terrain-road-paint);
  stroke: var(--color-surface-sunken);
  stroke-width: 1;
  opacity: 0.88;
}

.compass-needle-soft {
  fill: var(--color-gray-500);
  stroke: var(--color-surface-sunken);
  stroke-width: 0.9;
  opacity: 0.55;
}

.compass-pivot {
  fill: var(--color-surface-sunken);
  stroke: var(--color-terrain-road-paint);
  stroke-width: 1;
}

.compass-north {
  fill: var(--color-terrain-road-paint);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.1em;
  opacity: 0.8;
}

.plate-grain {
  opacity: 0.14;
  mix-blend-mode: overlay;
  pointer-events: none;
}

.plate-vignette {
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .region-art,
  .veil-fill,
  .veil-hatch,
  .outline-stroke,
  .region-name {
    transition: none;
  }

  .preview-route,
  .expedition-route,
  .raid-route {
    animation: none;
  }
}
</style>
