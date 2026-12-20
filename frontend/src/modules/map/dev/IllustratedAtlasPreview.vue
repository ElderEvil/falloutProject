<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import DevScenarioBar from '@/core/views/dev/DevScenarioBar.vue'
import { useDevQuery } from '@/core/views/dev/useDevQuery'
import AtlasMapPlate from './AtlasMapPlate.vue'
import {
  ATLAS_MARKERS,
  ATLAS_REGIONS,
  ATLAS_TRAILS,
  ATLAS_WORLD,
  CHART_SCENARIOS,
  COLLECTIBLE_ID,
  EXPLORER_ID,
  EXPEDITION_TARGET_ID,
  FOCUS_IDS,
  HOME_ID,
  RAID_TARGET_ID,
  REGION_FOCUS_PREFIX,
  SITE_FILTERS,
  regionFocusId,
  routeBetween,
  travelHours,
  type AtlasMarker,
  type ChartState,
  type FilterId,
  type FocusId,
  type ScenarioId,
} from './atlasPreviewFixture'

const SCENARIO_IDS = CHART_SCENARIOS.map((entry) => entry.id) as readonly ScenarioId[]
const SCENARIO_OPTIONS = CHART_SCENARIOS.map(({ id, label }) => ({ id, label }))
const FILTER_IDS = SITE_FILTERS.map((entry) => entry.id) as readonly FilterId[]

const scenario = useDevQuery<ScenarioId>('scenario', SCENARIO_IDS, 'progress')
const filter = useDevQuery<FilterId>('filter', FILTER_IDS, 'all')
const focus = useDevQuery<FocusId>('place', FOCUS_IDS, HOME_ID)

const scenarioEntry = computed(
  () => CHART_SCENARIOS.find((entry) => entry.id === scenario.value) ?? CHART_SCENARIOS[1]!
)
const chartStates = computed(() => scenarioEntry.value.states)
const chartedCount = computed(
  () => ATLAS_REGIONS.filter((region) => chartStates.value[region.id] === 'charted').length
)

function chartState(regionId: string): ChartState {
  return chartStates.value[regionId] ?? 'uncharted'
}

function stateLabel(state: ChartState): string {
  if (state === 'charted') return 'Charted'
  if (state === 'rumored') return 'Rumored'
  return 'Uncharted'
}

const visibleMarkers = computed(() =>
  ATLAS_MARKERS.filter((marker) => {
    if (chartState(marker.regionId) !== 'charted') return false
    if (marker.kind === 'explorer' || marker.home) return true
    return filter.value === 'all' || marker.kind === filter.value
  })
)

const filterCounts = computed(() => {
  const counts = Object.fromEntries(SITE_FILTERS.map((entry) => [entry.id, 0])) as Record<
    FilterId,
    number
  >
  for (const marker of ATLAS_MARKERS) {
    if (chartState(marker.regionId) !== 'charted' || marker.kind === 'explorer') continue
    counts.all += 1
    counts[marker.kind] += 1
  }
  return counts
})

const focusedMarker = computed(() => ATLAS_MARKERS.find((marker) => marker.id === focus.value))
const selectedMarker = computed(() => {
  const marker = focusedMarker.value
  if (!marker) return null
  return visibleMarkers.value.includes(marker) ? marker : null
})

const selectedRegion = computed(() => {
  if (focus.value.startsWith(REGION_FOCUS_PREFIX)) {
    const regionId = focus.value.slice(REGION_FOCUS_PREFIX.length)
    return ATLAS_REGIONS.find((region) => region.id === regionId) ?? null
  }
  const marker = focusedMarker.value
  if (!marker) return null
  return ATLAS_REGIONS.find((region) => region.id === marker.regionId) ?? null
})

const selectedRegionId = computed(() => selectedRegion.value?.id ?? null)

const selectedTrail = computed(() => {
  const marker = selectedMarker.value
  if (!marker || marker.id === HOME_ID || marker.id === EXPLORER_ID) return null
  return routeBetween(ATLAS_TRAILS, HOME_ID, marker.id)
})

const selectedHours = computed(() =>
  selectedTrail.value ? travelHours(selectedTrail.value) : null
)

const previewRoute = computed(() => {
  const marker = selectedMarker.value
  if (!marker || marker.id === HOME_ID || marker.id === EXPLORER_ID) return null
  if (marker.id === EXPEDITION_TARGET_ID) return null
  return selectedTrail.value
})

const expeditionRoute = computed(() => {
  if (chartState('divide') !== 'charted') return null
  return routeBetween(ATLAS_TRAILS, HOME_ID, EXPEDITION_TARGET_ID)
})

const raidRoute = computed(() => {
  if (chartState('divide') !== 'charted' || chartState('stackyards') !== 'charted') return null
  const target = ATLAS_MARKERS.find((marker) => marker.id === RAID_TARGET_ID)
  if (!target) return null
  return [
    [target.x, target.y],
    [target.x - 145, target.y - 140],
    [975, 500],
    [860, 532],
    [765, 600],
  ] as [number, number][]
})

const regionSites = computed(() => {
  const region = selectedRegion.value
  if (!region || chartState(region.id) !== 'charted') return []
  return ATLAS_MARKERS.filter(
    (marker) => marker.regionId === region.id && marker.kind !== 'explorer'
  )
})

const collectible = computed(
  () => ATLAS_MARKERS.find((marker) => marker.id === COLLECTIBLE_ID)?.collectible ?? null
)

function pctX(x: number): string {
  return `${(x / ATLAS_WORLD.width) * 100}%`
}

function pctY(y: number): string {
  return `${(y / ATLAS_WORLD.height) * 100}%`
}

function selectMarker(marker: AtlasMarker): void {
  focus.value = marker.id
}

function selectRegion(regionId: string): void {
  focus.value = regionFocusId(regionId)
}

function openSelectedRegion(): void {
  if (selectedRegion.value) selectRegion(selectedRegion.value.id)
}
</script>

<template>
  <div class="atlas-preview">
    <div class="preview-controls">
      <DevScenarioBar v-model="scenario" label="Fog scenario" :options="SCENARIO_OPTIONS" />
      <p class="preview-note">
        Dev prototype only. Fixtures, no server or save state. The map is read from the URL.
      </p>
    </div>

    <section class="atlas-sheet" aria-label="Illustrated wasteland atlas prototype">
      <header class="atlas-masthead">
        <div class="masthead-copy">
          <p class="masthead-kicker">Wasteland Survey Authority</p>
          <h2 class="masthead-title">The Wasteland Survey</h2>
          <p class="masthead-sub">Six regions drawn by hand; one shared country for every vault.</p>
        </div>
        <dl class="sheet-stamp">
          <div>
            <dt>Sheet</dt>
            <dd>04 / provisional</dd>
          </div>
          <div>
            <dt>Charted</dt>
            <dd>{{ chartedCount }} of {{ ATLAS_REGIONS.length }} regions</dd>
          </div>
          <div>
            <dt>World</dt>
            <dd>Shared atlas</dd>
          </div>
        </dl>
      </header>

      <div class="atlas-toolbar" role="group" aria-label="Filter sites">
        <span class="toolbar-label">Show</span>
        <div class="filter-row">
          <Button
            v-for="entry in SITE_FILTERS"
            :key="entry.id"
            type="button"
            size="xs"
            :variant="filter === entry.id ? 'default' : 'outline'"
            class="filter-chip"
            :class="{ 'is-active': filter === entry.id }"
            :aria-pressed="filter === entry.id"
            :disabled="filterCounts[entry.id] === 0"
            @click="filter = entry.id"
          >
            {{ entry.label }}
            <span class="filter-count">{{ filterCounts[entry.id] }}</span>
          </Button>
        </div>
        <p class="toolbar-hint" aria-live="polite">
          {{
            filter === 'all'
              ? 'Showing every charted site'
              : `Showing ${visibleMarkers.filter((marker) => marker.kind !== 'explorer' && !marker.home).length} charted places`
          }}
        </p>
      </div>

      <div class="atlas-workspace">
        <div class="map-column">
          <div class="atlas-map-frame">
            <AtlasMapPlate
              :regions="ATLAS_REGIONS"
              :trails="ATLAS_TRAILS"
              :chart-states="chartStates"
              :selected-region-id="selectedRegionId"
              :preview-path="previewRoute"
              :expedition-path="expeditionRoute"
              :raid-path="raidRoute"
              @select-region="selectRegion"
            />
            <div class="atlas-pin-layer">
              <Button
                v-for="marker in visibleMarkers"
                :key="marker.id"
                type="button"
                variant="ghost"
                size="icon-sm"
                class="atlas-pin"
                :class="[
                  `atlas-pin--${marker.family}`,
                  {
                    'is-selected': focus === marker.id,
                    'is-home': marker.home,
                    'is-raid': marker.raidable,
                    'is-explorer': marker.kind === 'explorer',
                  },
                ]"
                :style="{ left: pctX(marker.x), top: pctY(marker.y) }"
                :aria-label="`${marker.name}: ${marker.status}`"
                :aria-pressed="focus === marker.id"
                :title="`${marker.name} · ${marker.status}`"
                @click="selectMarker(marker)"
              >
                <Icon :icon="marker.icon" class="atlas-pin__icon" aria-hidden="true" />
                <span v-if="marker.raidable" class="atlas-pin__alert" aria-hidden="true">
                  <Icon icon="mdi:sword-cross" />
                </span>
                <span v-if="marker.collectible" class="atlas-pin__cache" aria-hidden="true" />
                <span class="atlas-pin__label" aria-hidden="true">{{ marker.name }}</span>
              </Button>
            </div>
          </div>

          <div class="map-legend" aria-label="Map legend">
            <span class="legend-item">
              <span class="legend-pin legend-pin--home" aria-hidden="true"></span>
              Home vault
            </span>
            <span class="legend-item">
              <span class="legend-line legend-line--preview" aria-hidden="true"></span>
              Preview route
            </span>
            <span class="legend-item">
              <span class="legend-line legend-line--party" aria-hidden="true"></span>
              Party on trail
            </span>
            <span class="legend-item">
              <span class="legend-line legend-line--raid" aria-hidden="true"></span>
              Incoming raid
            </span>
            <span class="legend-item">
              <span class="legend-fog" aria-hidden="true"></span>
              Uncharted region
            </span>
          </div>
        </div>

        <aside class="atlas-notes" aria-label="Atlas details">
          <article v-if="selectedMarker" class="note-sheet">
            <header class="note-head">
              <span
                class="note-emblem"
                :class="`atlas-pin--${selectedMarker.family}`"
                aria-hidden="true"
              >
                <Icon :icon="selectedMarker.icon" />
              </span>
              <div class="note-heading">
                <h3 class="note-title">{{ selectedMarker.name }}</h3>
                <p class="note-status">{{ selectedMarker.status }}</p>
              </div>
            </header>
            <p class="note-copy">{{ selectedMarker.description }}</p>
            <dl class="note-facts">
              <div>
                <dt>Region</dt>
                <dd>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="note-link"
                    @click="openSelectedRegion"
                  >
                    <Icon icon="mdi:map-marker" aria-hidden="true" />
                    {{ selectedRegion?.name }}
                  </Button>
                </dd>
              </div>
              <div v-if="selectedHours !== null">
                <dt>Trail from Vault 42</dt>
                <dd>{{ selectedHours }} h on foot</dd>
              </div>
              <div v-if="selectedMarker.id === EXPEDITION_TARGET_ID">
                <dt>Party</dt>
                <dd>Ada &amp; Max · ETA 42 min</dd>
              </div>
            </dl>
            <div v-if="selectedMarker.collectible" class="note-meter">
              <div class="meter-head">
                <span>{{ selectedMarker.collectible.label }}</span>
                <span
                  >{{ selectedMarker.collectible.found }} /
                  {{ selectedMarker.collectible.total }}</span
                >
              </div>
              <div
                class="meter-track"
                role="progressbar"
                :aria-label="selectedMarker.collectible.label"
                :aria-valuenow="selectedMarker.collectible.found"
                aria-valuemin="0"
                :aria-valuemax="selectedMarker.collectible.total"
              >
                <span
                  class="meter-fill"
                  :style="{
                    width: `${(selectedMarker.collectible.found / selectedMarker.collectible.total) * 100}%`,
                  }"
                />
              </div>
            </div>
            <div v-if="selectedMarker.raidable" class="raid-callout" role="status">
              <Icon icon="mdi:sword-cross" aria-hidden="true" />
              <div>
                <strong>Raid inbound</strong>
                <span>Party from Vault 12 · 18 min out</span>
              </div>
            </div>
            <p v-if="selectedMarker.home" class="home-callout">
              <Icon icon="mdi:cog" aria-hidden="true" />
              38 dwellers safe below · home region charted
            </p>
          </article>

          <article v-else-if="selectedRegion" class="note-sheet">
            <header class="note-head">
              <span
                class="region-emblem"
                :class="[
                  `swatch--${selectedRegion.id}`,
                  `region-swatch--${chartState(selectedRegion.id)}`,
                ]"
                aria-hidden="true"
              ></span>
              <div class="note-heading">
                <h3 class="note-title">{{ selectedRegion.name }}</h3>
                <p class="note-status">{{ stateLabel(chartState(selectedRegion.id)) }}</p>
              </div>
            </header>
            <p v-if="chartState(selectedRegion.id) === 'charted'" class="note-copy">
              {{ selectedRegion.lore }}
            </p>
            <p v-else class="note-copy note-copy--muted">
              {{
                chartState(selectedRegion.id) === 'rumored'
                  ? 'Second-hand sketch only. Chart a neighbouring region or a known site to bring its landmarks into view.'
                  : 'Nothing on this sheet yet. The survey starts from Vault 42 and follows the routes out.'
              }}
            </p>
            <div v-if="regionSites.length" class="region-sites">
              <p class="section-label">Charted in this region</p>
              <Button
                v-for="site in regionSites"
                :key="site.id"
                type="button"
                variant="ghost"
                size="xs"
                class="site-row"
                :disabled="chartState(selectedRegion.id) !== 'charted'"
                @click="selectMarker(site)"
              >
                <Icon :icon="site.icon" aria-hidden="true" />
                <span class="site-row-name">{{ site.name }}</span>
                <span class="site-row-status">{{ site.status }}</span>
              </Button>
            </div>
            <p v-else class="note-copy note-copy--muted">
              No charted landmarks here yet. Neighbouring surveys bring rumours first.
            </p>
          </article>

          <section class="notes-section" aria-label="Regions">
            <h3 class="section-label">Regions</h3>
            <div class="region-list">
              <Button
                v-for="region in ATLAS_REGIONS"
                :key="region.id"
                type="button"
                variant="ghost"
                size="xs"
                class="region-row"
                :class="{ 'is-active': selectedRegionId === region.id }"
                :aria-pressed="selectedRegionId === region.id"
                @click="selectRegion(region.id)"
              >
                <span
                  class="region-swatch"
                  :class="[`swatch--${region.id}`, `region-swatch--${chartState(region.id)}`]"
                  aria-hidden="true"
                ></span>
                <span class="region-row-name">{{ region.name }}</span>
                <span class="region-row-state">{{ stateLabel(chartState(region.id)) }}</span>
              </Button>
            </div>
          </section>

          <section v-if="collectible" class="notes-section" aria-label="Collectibles">
            <div class="meter-head">
              <h3 class="section-label">{{ collectible.label }}</h3>
              <span class="meter-count">{{ collectible.found }} / {{ collectible.total }}</span>
            </div>
            <div
              class="meter-track"
              role="progressbar"
              :aria-label="collectible.label"
              :aria-valuenow="collectible.found"
              aria-valuemin="0"
              :aria-valuemax="collectible.total"
            >
              <span
                class="meter-fill"
                :style="{ width: `${(collectible.found / collectible.total) * 100}%` }"
              />
            </div>
            <p class="collectible-hint">
              Cache 03 is charted on the Divide. The last two are rumored to sit past Saltmarsh.
            </p>
          </section>
        </aside>
      </div>
    </section>
  </div>
</template>

<style scoped>
.atlas-preview {
  --atlas-paper: var(--color-terrain-road-paint);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.preview-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 18px;
}

.preview-note {
  margin: 0;
  font-size: 11px;
  color: color-mix(in srgb, var(--atlas-paper) 52%, transparent);
}

.atlas-sheet {
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 24%, transparent);
  border-radius: 3px;
  background: var(--color-surface);
  box-shadow: 0 22px 60px color-mix(in srgb, var(--color-surface-canvas) 78%, transparent);
}

.atlas-masthead {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px 32px;
  padding: 22px 24px 18px;
  background:
    radial-gradient(
      circle at 18% 0%,
      color-mix(in srgb, var(--color-theme-primary) 8%, transparent),
      transparent 58%
    ),
    var(--color-surface-sunken);
  border-bottom: 1px solid color-mix(in srgb, var(--atlas-paper) 16%, transparent);
}

.masthead-copy {
  min-width: 0;
  max-width: 640px;
}

.masthead-kicker {
  margin: 0 0 6px;
  font-size: 10px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--atlas-paper) 55%, transparent);
}

.masthead-title {
  margin: 0;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 34px;
  font-weight: 700;
  line-height: 1.05;
  letter-spacing: 0.03em;
  color: var(--atlas-paper);
  text-shadow: 0 2px 16px color-mix(in srgb, var(--color-surface-canvas) 85%, transparent);
}

.masthead-sub {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: color-mix(in srgb, var(--atlas-paper) 68%, transparent);
}

.sheet-stamp {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--atlas-paper) 32%, transparent);
  border-radius: 2px;
  font-family: var(--font-family-mono);
  font-size: 10px;
  color: color-mix(in srgb, var(--atlas-paper) 72%, transparent);
  transform: rotate(-1.2deg);
}

.sheet-stamp div {
  display: flex;
  gap: 10px;
  justify-content: space-between;
}

.sheet-stamp dt {
  margin: 0;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  opacity: 0.62;
}

.sheet-stamp dd {
  margin: 0;
  color: var(--atlas-paper);
}

.atlas-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  padding: 10px 24px;
  border-bottom: 1px solid color-mix(in srgb, var(--atlas-paper) 14%, transparent);
  background: var(--color-surface);
}

.toolbar-label,
.section-label {
  margin: 0;
  font-size: 10px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--atlas-paper) 56%, transparent);
}

.toolbar-label {
  flex: none;
}

.filter-row {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 6px;
}

.filter-chip {
  height: 27px;
  gap: 6px;
  border-radius: 2px;
  padding: 0 8px;
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.02em;
}

.filter-chip.is-active {
  box-shadow: 0 0 10px var(--color-theme-glow);
}

.filter-count {
  padding-left: 6px;
  border-left: 1px solid color-mix(in srgb, currentColor 35%, transparent);
  font-size: 10px;
  opacity: 0.68;
}

.toolbar-hint {
  margin: 0 0 0 auto;
  font-size: 11px;
  color: color-mix(in srgb, var(--atlas-paper) 50%, transparent);
}

.atlas-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  align-items: start;
}

.map-column {
  min-width: 0;
  padding: 18px 18px 14px;
  background: var(--color-surface-sunken);
}

.atlas-map-frame {
  position: relative;
  overflow: hidden;
  aspect-ratio: 16 / 10;
  border: 1px solid color-mix(in srgb, var(--atlas-paper) 24%, transparent);
  border-radius: 2px;
  background: var(--color-surface-canvas);
  box-shadow:
    inset 0 0 36px color-mix(in srgb, var(--color-surface-canvas) 80%, transparent),
    0 8px 24px color-mix(in srgb, var(--color-surface-canvas) 65%, transparent);
}

.atlas-pin-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.atlas-pin {
  --pin-color: var(--color-theme-primary);
  position: absolute;
  z-index: 2;
  width: 31px;
  height: 31px;
  min-height: 0;
  padding: 0;
  border: 1.7px solid var(--pin-color);
  border-radius: 999px;
  background: var(--color-surface-raised);
  color: var(--pin-color);
  pointer-events: auto;
  transform: translate(-50%, -50%);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--pin-color) 16%, transparent),
    0 4px 12px color-mix(in srgb, var(--color-surface-canvas) 72%, transparent);
  transition:
    transform 150ms ease,
    box-shadow 150ms ease,
    border-color 150ms ease;
}

.atlas-pin:hover {
  transform: translate(-50%, -50%) scale(1.08);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--pin-color) 22%, transparent),
    0 6px 16px color-mix(in srgb, var(--color-surface-canvas) 78%, transparent);
}

.atlas-pin:focus-visible {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 4px;
}

.atlas-pin.is-selected {
  z-index: 4;
  transform: translate(-50%, -50%) scale(1.12);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--pin-color) 26%, transparent),
    0 0 16px color-mix(in srgb, var(--pin-color) 48%, transparent);
}

.atlas-pin.is-home {
  z-index: 3;
  width: 38px;
  height: 38px;
  border-width: 2px;
}

.atlas-pin.is-explorer {
  width: 33px;
  height: 33px;
  border-radius: 8px;
  background: var(--color-surface);
}

.atlas-pin.is-explorer::before {
  position: absolute;
  inset: -5px;
  border: 1.5px solid var(--pin-color);
  border-radius: 11px;
  content: '';
  opacity: 0;
  animation: explorer-ping 2.6s ease-out infinite;
  pointer-events: none;
}

.atlas-pin.is-raid {
  border-color: var(--color-warning);
}

.atlas-pin--home {
  --pin-color: var(--color-theme-primary);
}

.atlas-pin--civil {
  --pin-color: var(--color-family-civil);
}

.atlas-pin--industry {
  --pin-color: var(--color-family-industry);
}

.atlas-pin--knowledge {
  --pin-color: var(--color-family-knowledge);
}

.atlas-pin--spectacle {
  --pin-color: var(--color-family-spectacle);
}

.atlas-pin--threat {
  --pin-color: var(--color-family-threat);
}

.atlas-pin--exploring {
  --pin-color: var(--color-status-exploring);
}

.atlas-pin__icon {
  width: 16px;
  height: 16px;
}

.atlas-pin.is-home .atlas-pin__icon {
  width: 20px;
  height: 20px;
}

.atlas-pin__alert {
  position: absolute;
  top: -7px;
  right: -7px;
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  border: 1px solid var(--color-warning);
  border-radius: 999px;
  background: var(--color-surface-sunken);
  color: var(--color-warning);
}

.atlas-pin__alert :deep(svg) {
  width: 10px;
  height: 10px;
}

.atlas-pin__cache {
  position: absolute;
  right: -4px;
  bottom: -4px;
  width: 9px;
  height: 9px;
  border: 1px solid var(--color-surface-sunken);
  border-radius: 2px;
  background: var(--color-caps);
  transform: rotate(45deg);
}

.atlas-pin__label {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  padding: 2px 6px;
  border: 1px solid color-mix(in srgb, var(--pin-color) 48%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-surface-sunken) 94%, transparent);
  color: var(--atlas-paper);
  font-family: var(--font-family-mono);
  font-size: 10px;
  letter-spacing: 0.03em;
  line-height: 1.4;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(2px);
  transition:
    opacity 140ms ease,
    transform 140ms ease;
}

.atlas-pin:hover .atlas-pin__label,
.atlas-pin:focus-visible .atlas-pin__label,
.atlas-pin.is-selected .atlas-pin__label,
.atlas-pin.is-home .atlas-pin__label {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

@keyframes explorer-ping {
  0% {
    opacity: 0.65;
    transform: scale(0.92);
  }
  75%,
  100% {
    opacity: 0;
    transform: scale(1.36);
  }
}

.map-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  padding: 11px 2px 0;
  font-size: 10px;
  letter-spacing: 0.03em;
  color: color-mix(in srgb, var(--atlas-paper) 58%, transparent);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.legend-pin {
  width: 10px;
  height: 10px;
  border-radius: 999px;
}

.legend-pin--home {
  border: 1.5px solid var(--color-theme-primary);
  background: var(--color-surface-raised);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-theme-primary) 18%, transparent);
}

.legend-line {
  width: 22px;
  height: 0;
  border-top: 2px dashed currentColor;
}

.legend-line--preview {
  color: var(--color-caps);
  border-top-style: dashed;
}

.legend-line--party {
  color: var(--color-theme-primary);
  border-top-style: dashed;
}

.legend-line--raid {
  color: var(--color-warning);
  border-top-style: dotted;
}

.legend-fog {
  width: 16px;
  height: 10px;
  border: 1px solid color-mix(in srgb, var(--atlas-paper) 35%, transparent);
  border-radius: 1px;
  background:
    repeating-linear-gradient(
      45deg,
      transparent 0 4px,
      color-mix(in srgb, var(--color-gray-400) 35%, transparent) 4px 5px
    ),
    var(--color-fog);
}

.atlas-notes {
  min-width: 0;
  border-left: 1px solid color-mix(in srgb, var(--atlas-paper) 14%, transparent);
  background: color-mix(in srgb, var(--color-surface) 86%, var(--color-surface-canvas));
}

.note-sheet {
  padding: 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--atlas-paper) 14%, transparent);
}

.note-head {
  display: flex;
  align-items: center;
  gap: 11px;
}

.note-emblem,
.region-emblem {
  display: grid;
  flex: none;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 1.5px solid var(--pin-color, var(--atlas-paper));
  border-radius: 999px;
  background: var(--color-surface-sunken);
  color: var(--pin-color, var(--color-theme-primary));
}

.note-emblem :deep(svg) {
  width: 20px;
  height: 20px;
}

.region-emblem {
  border-radius: 3px;
}

.note-heading {
  min-width: 0;
}

.note-title {
  margin: 0;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: 0.015em;
  color: var(--atlas-paper);
}

.note-status {
  margin: 4px 0 0;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-theme-primary);
  opacity: 0.84;
}

.note-copy {
  margin: 13px 0 0;
  font-size: 12px;
  line-height: 1.65;
  color: color-mix(in srgb, var(--atlas-paper) 78%, transparent);
}

.note-copy--muted {
  color: color-mix(in srgb, var(--atlas-paper) 54%, transparent);
  font-style: italic;
}

.note-facts {
  display: grid;
  gap: 8px;
  margin: 15px 0 0;
  padding-top: 12px;
  border-top: 1px dashed color-mix(in srgb, var(--atlas-paper) 20%, transparent);
}

.note-facts div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.note-facts dt {
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--atlas-paper) 48%, transparent);
}

.note-facts dd {
  margin: 0;
  font-size: 11px;
  color: var(--atlas-paper);
  text-align: right;
}

.note-link {
  height: auto;
  min-height: 0;
  padding: 0;
  gap: 4px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
}

.note-link:hover {
  background: transparent;
  color: var(--color-theme-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.note-meter,
.notes-section .meter-head + .meter-track {
  margin-top: 13px;
}

.meter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--atlas-paper) 60%, transparent);
}

.meter-count {
  font-family: var(--font-family-mono);
  color: var(--atlas-paper);
}

.meter-track {
  height: 6px;
  margin-top: 7px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--atlas-paper) 28%, transparent);
  border-radius: 1px;
  background: var(--color-surface-sunken);
}

.meter-fill {
  display: block;
  height: 100%;
  background: var(--color-caps);
  box-shadow: 0 0 8px color-mix(in srgb, var(--color-caps) 45%, transparent);
}

.raid-callout {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 52%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-warning) 10%, transparent);
  color: var(--color-warning);
  font-size: 11px;
}

.raid-callout :deep(svg) {
  flex: none;
  width: 17px;
  height: 17px;
}

.raid-callout strong {
  display: block;
  font-family: var(--font-family-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.raid-callout span {
  display: block;
  margin-top: 2px;
  color: color-mix(in srgb, var(--color-warning) 78%, var(--atlas-paper));
}

.home-callout {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 13px 0 0;
  font-size: 11px;
  color: color-mix(in srgb, var(--atlas-paper) 64%, transparent);
}

.home-callout :deep(svg) {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--color-theme-primary);
}

.region-sites {
  margin-top: 15px;
  padding-top: 12px;
  border-top: 1px dashed color-mix(in srgb, var(--atlas-paper) 20%, transparent);
}

.site-row {
  display: flex;
  width: 100%;
  height: auto;
  min-height: 30px;
  justify-content: flex-start;
  gap: 7px;
  margin-top: 5px;
  padding: 5px 6px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--atlas-paper);
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
  text-align: left;
}

.site-row:hover {
  border-color: color-mix(in srgb, var(--atlas-paper) 22%, transparent);
  background: color-mix(in srgb, var(--color-surface-raised) 80%, transparent);
}

.site-row :deep(svg) {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--color-theme-primary);
}

.site-row-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-row-status {
  margin-left: auto;
  flex: none;
  font-size: 9px;
  color: color-mix(in srgb, var(--atlas-paper) 42%, transparent);
}

.notes-section {
  padding: 14px 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--atlas-paper) 12%, transparent);
}

.region-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
}

.region-row {
  display: grid;
  width: 100%;
  height: auto;
  min-height: 31px;
  grid-template-columns: 12px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  padding: 5px 7px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--atlas-paper);
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
  text-align: left;
}

.region-row:hover {
  border-color: color-mix(in srgb, var(--atlas-paper) 18%, transparent);
  background: color-mix(in srgb, var(--color-surface-raised) 75%, transparent);
}

.region-row.is-active {
  border-color: color-mix(in srgb, var(--color-theme-primary) 45%, transparent);
  background: color-mix(in srgb, var(--color-theme-primary) 9%, transparent);
}

.region-row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.region-row-state {
  font-size: 9px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--atlas-paper) 44%, transparent);
}

.region-row.is-active .region-row-state {
  color: var(--color-theme-primary);
}

.region-swatch {
  width: 11px;
  height: 11px;
  border-radius: 2px;
}

.region-swatch--rumored {
  border-radius: 999px;
  opacity: 0.55;
}

.region-swatch--uncharted {
  border: 1px dashed color-mix(in srgb, var(--atlas-paper) 40%, transparent);
  background: transparent !important;
}

.swatch--juniper {
  background: var(--color-terrain-forest);
  border-color: var(--color-theme-primary);
  --pin-color: var(--color-theme-primary);
}

.swatch--rust {
  background: var(--color-terrain-ruins);
  border-color: var(--color-family-industry);
  --pin-color: var(--color-family-industry);
}

.swatch--saltmarsh {
  background: var(--color-terrain-water);
  border-color: var(--color-info);
  --pin-color: var(--color-info);
}

.swatch--ashen {
  background: var(--color-gray-600);
  border-color: var(--color-caps);
  --pin-color: var(--color-caps);
}

.swatch--divide {
  background: var(--color-terrain-hills);
  border-color: var(--color-warning);
  --pin-color: var(--color-warning);
}

.swatch--stackyards {
  background: color-mix(in srgb, var(--color-terrain-ruins) 68%, var(--color-family-threat));
  border-color: var(--color-family-threat);
  --pin-color: var(--color-family-threat);
}

.collectible-hint {
  margin: 9px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: color-mix(in srgb, var(--atlas-paper) 52%, transparent);
}

@media (max-width: 1080px) {
  .atlas-workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .atlas-notes {
    border-top: 1px solid color-mix(in srgb, var(--atlas-paper) 14%, transparent);
    border-left: 0;
  }
}

@media (max-width: 720px) {
  .atlas-masthead {
    padding: 18px 16px 14px;
  }

  .masthead-title {
    font-size: 28px;
  }

  .sheet-stamp {
    display: none;
  }

  .atlas-toolbar {
    padding: 10px 16px;
  }

  .toolbar-hint {
    width: 100%;
    margin-left: 0;
  }

  .map-column {
    padding: 12px 12px 10px;
  }

  .atlas-pin {
    width: 28px;
    height: 28px;
  }

  .atlas-pin.is-home {
    width: 34px;
    height: 34px;
  }

  .atlas-pin__label {
    font-size: 9px;
  }

  .note-sheet,
  .notes-section {
    padding-right: 16px;
    padding-left: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .atlas-pin,
  .atlas-pin__label {
    transition: none;
  }

  .atlas-pin.is-explorer::before {
    animation: none;
    opacity: 0;
  }
}
</style>
