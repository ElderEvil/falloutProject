<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { Button } from '@/core/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/core/components/ui/dialog'
import { Skeleton } from '@/core/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import { getErrorMessage } from '@/core/types/utils'
import { getVaultVitals } from '@/modules/vault/api/vault'
import type { VaultVitalsHistory, VitalsWindowHours } from '@/modules/vault/api/vault'
import {
  buildVitalsChart,
  CHART_HEIGHT,
  CHART_WIDTH,
  VITALS_METRICS,
  type VitalsChartGeometry,
  type VitalsMetric,
} from '@/modules/vault/models/vitalsChart'

const props = withDefaults(
  defineProps<{
    vaultId: string
    /** Row opened from; highlighted and scrolled into view after the first load. */
    initialMetric?: VitalsMetric
  }>(),
  { initialMetric: 'power' }
)

const open = defineModel<boolean>('open', { default: false })

const WINDOW_OPTIONS: readonly { hours: VitalsWindowHours; label: string }[] = [
  { hours: 1, label: '1H' },
  { hours: 6, label: '6H' },
  { hours: 24, label: '24H' },
]

const windowHours = ref<VitalsWindowHours>(6)
const history = ref<VaultVitalsHistory | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

// Only the newest request may write state: a slow 1H response must not replace
// the 24H series the player is now looking at.
let requestToken = 0

const windowLabel = computed(() => WINDOW_OPTIONS.find((o) => o.hours === windowHours.value)!.label)

const charts = computed(() => {
  const samples = history.value?.samples ?? []
  const bucketSeconds = history.value?.bucket_seconds ?? null
  const result = {} as Record<VitalsMetric, VitalsChartGeometry>
  for (const metric of VITALS_METRICS) {
    result[metric.key] = buildVitalsChart(samples, metric.key, { bucketSeconds })
  }
  return result
})

const rows = computed(() =>
  VITALS_METRICS.map((metric) => ({ ...metric, chart: charts.value[metric.key] }))
)

const isEmpty = computed(() => history.value !== null && history.value.samples.length === 0)
const showSkeleton = computed(() => loading.value && history.value === null)

function currentLabel(chart: VitalsChartGeometry): string {
  if (chart.latestValue === null) return '—'
  if (chart.metric === 'happiness') return `${chart.latestValue}%`
  return `${chart.latestValue} / ${chart.latestCapacity ?? 0}`
}

const rowRefs = new Map<VitalsMetric, HTMLElement>()

function setRowRef(metric: VitalsMetric, element: unknown): void {
  if (element instanceof HTMLElement) rowRefs.set(metric, element)
  else rowRefs.delete(metric)
}

async function revealInitialMetric(): Promise<void> {
  await nextTick()
  const row = rowRefs.get(props.initialMetric)
  // jsdom has no layout engine; the dialog must still mount there.
  if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
}

async function load(hours: VitalsWindowHours): Promise<void> {
  const token = ++requestToken
  loading.value = true
  error.value = null
  try {
    const response = await getVaultVitals(props.vaultId, hours)
    if (token !== requestToken) return
    history.value = response
    await revealInitialMetric()
  } catch (cause) {
    if (token !== requestToken) return
    error.value = getErrorMessage(cause, 'Could not load vault history.')
  } finally {
    if (token === requestToken) loading.value = false
  }
}

function selectWindow(value: string | number): void {
  const hours = Number(value)
  if (hours !== 1 && hours !== 6 && hours !== 24) return
  if (hours === windowHours.value) return
  windowHours.value = hours
  // The previous series stays on screen until this resolves; no skeleton flash.
  void load(hours)
}

watch(
  open,
  (isOpen) => {
    if (isOpen) {
      windowHours.value = 6
      history.value = null
      error.value = null
      void load(6)
    } else {
      // Drop the in-flight response so a reopened dialog never flashes old data.
      requestToken += 1
      loading.value = false
    }
    // `immediate` covers a dialog mounted already open (deep link, restored state).
  },
  { immediate: true }
)

watch(
  () => props.vaultId,
  () => {
    if (!open.value) return
    history.value = null
    error.value = null
    void load(windowHours.value)
  }
)
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[85vh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2 text-theme-primary">
          <Icon icon="mdi:chart-timeline-variant" class="h-5 w-5" :ariaHidden="true" />
          Vitals history
        </DialogTitle>
        <DialogDescription class="text-theme-primary/70">
          Sampled every 5 game-minutes. A paused vault leaves a gap in the line, not a flat run.
        </DialogDescription>
      </DialogHeader>

      <Tabs :model-value="String(windowHours)" class="gap-4" @update:model-value="selectWindow">
        <TabsList variant="line" class="w-full">
          <TabsTrigger
            v-for="option in WINDOW_OPTIONS"
            :key="option.hours"
            :value="String(option.hours)"
          >
            {{ option.label }}
          </TabsTrigger>
        </TabsList>

        <TabsContent
          v-for="option in WINDOW_OPTIONS"
          :key="option.hours"
          :value="String(option.hours)"
        >
          <p class="sr-only" role="status" aria-live="polite">
            <template v-if="loading">Loading {{ windowLabel }} history</template>
            <template v-else-if="error">History unavailable</template>
          </p>

          <div v-if="showSkeleton" class="vitals-skeleton space-y-3" aria-hidden="true">
            <div
              v-for="n in 4"
              :key="n"
              class="space-y-2 rounded-md border border-theme-primary/15 p-3"
            >
              <Skeleton class="h-3 w-20" />
              <Skeleton class="h-9 w-full" />
            </div>
          </div>

          <div
            v-else-if="error"
            class="space-y-3 rounded-md border border-danger/50 p-4"
            role="alert"
          >
            <p class="text-sm font-bold text-danger">Vitals history unavailable</p>
            <p class="text-xs text-theme-primary/70">{{ error }}</p>
            <Button variant="outline" size="sm" @click="load(windowHours)">Retry</Button>
          </div>

          <p
            v-else-if="isEmpty"
            class="rounded-md border border-theme-primary/20 bg-surface-sunken p-4 text-sm text-theme-primary/70"
          >
            No history yet — samples begin with the next tick.
          </p>

          <ol v-else class="space-y-3">
            <li
              v-for="row in rows"
              :key="row.key"
              :ref="(element) => setRowRef(row.key, element)"
              class="vitals-row rounded-md border p-3 transition-colors"
              :class="
                row.key === initialMetric
                  ? 'vitals-row-highlighted border-theme-primary/60 bg-theme-primary/5 ring-1 ring-theme-primary/30'
                  : 'border-theme-primary/15'
              "
            >
              <div class="flex items-baseline justify-between gap-2">
                <span
                  class="flex items-center gap-1.5 text-[0.65rem] font-bold uppercase tracking-[0.12em] text-theme-primary/70"
                >
                  <Icon :icon="row.icon" class="h-3.5 w-3.5" :ariaHidden="true" />
                  {{ row.label }}
                </span>
                <span class="font-mono text-sm font-bold text-theme-primary">
                  {{ currentLabel(row.chart) }}
                </span>
              </div>

              <svg
                class="mt-1 h-9 w-full"
                :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
                preserveAspectRatio="none"
                role="img"
                :aria-label="`${row.label} history for the last ${windowLabel}: ${row.chart.points.length} samples`"
              >
                <path
                  v-for="(path, index) in row.chart.areaPaths"
                  :key="`area-${index}`"
                  :d="path"
                  class="vitals-area fill-theme-primary/10"
                />
                <path
                  v-for="(path, index) in row.chart.linePaths"
                  :key="`line-${index}`"
                  :d="path"
                  class="vitals-line fill-none stroke-theme-primary"
                  stroke-width="1"
                  stroke-linejoin="round"
                  stroke-linecap="round"
                  vector-effect="non-scaling-stroke"
                />
                <line
                  v-if="row.chart.capacityY !== null"
                  x1="0"
                  :y1="row.chart.capacityY"
                  :x2="CHART_WIDTH"
                  :y2="row.chart.capacityY"
                  class="vitals-capacity stroke-theme-primary/25"
                  stroke-width="1"
                  stroke-dasharray="2 2"
                  vector-effect="non-scaling-stroke"
                />
                <circle
                  v-for="dot in row.chart.dots"
                  :key="`dot-${dot.sampledAt}`"
                  :cx="dot.x"
                  :cy="dot.y"
                  r="1.5"
                  class="vitals-dot fill-theme-primary"
                />
              </svg>
            </li>
          </ol>
        </TabsContent>
      </Tabs>
    </DialogContent>
  </Dialog>
</template>
