<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
import { Tabs, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import { getErrorMessage } from '@/core/types/utils'
import { getVaultVitals } from '@/modules/vault/api/vault'
import type { VaultVitalsHistory, VitalsWindowHours } from '@/modules/vault/api/vault'
import { buildVitalsChart, CHART_HEIGHT, CHART_WIDTH } from '@/modules/vault/models/vitalsChart'

const props = defineProps<{ vaultId: string }>()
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

// Only the newest request may write state: a slow 1H answer must not replace 24H.
let requestToken = 0

const capsFormat = new Intl.NumberFormat('en-US')

const windowLabel = computed(() => WINDOW_OPTIONS.find((o) => o.hours === windowHours.value)!.label)

/** The chart describes what is loaded; while 24H is loading the 6H curve is still on screen. */
const loadedWindowLabel = computed(() => {
  const seconds = history.value?.window_seconds
  if (!seconds) return windowLabel.value
  const hours = Math.round(seconds / 3600)
  return WINDOW_OPTIONS.find((o) => o.hours === hours)?.label ?? `${hours}H`
})
const showSkeleton = computed(() => loading.value && history.value === null)
const samples = computed(() => history.value?.samples ?? [])
const isEmpty = computed(() => history.value !== null && samples.value.length === 0)

const chart = computed(() =>
  buildVitalsChart(samples.value, 'caps', { bucketSeconds: history.value?.bucket_seconds ?? null })
)

const current = computed(() => chart.value.latestValue)

/**
 * Movement across the *loaded* samples, in game hours: the window is what the
 * player sees, so the rate must describe that span, not the requested one.
 */
const movement = computed(() => {
  const list = samples.value
  if (list.length < 2) return null
  const first = list[0]!
  const last = list[list.length - 1]!
  const delta = last.caps - first.caps
  const gameHours = (last.game_time - first.game_time) / 3600
  return {
    delta,
    gameHours,
    perHour: gameHours > 0 ? delta / gameHours : null,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
  } as const
})

function signedCaps(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '±'
  return `${sign}${capsFormat.format(Math.abs(Math.round(value)))}`
}

const deltaClass = computed(() => {
  if (!movement.value) return 'text-theme-primary/70'
  if (movement.value.direction === 'up') return 'text-success'
  if (movement.value.direction === 'down') return 'text-warning'
  return 'text-theme-primary/70'
})

const deltaIcon = computed(() => {
  if (!movement.value) return 'mdi:minus'
  if (movement.value.direction === 'up') return 'mdi:trending-up'
  if (movement.value.direction === 'down') return 'mdi:trending-down'
  return 'mdi:trending-neutral'
})

async function load(): Promise<void> {
  const token = ++requestToken
  loading.value = true
  error.value = null
  try {
    const response = await getVaultVitals(props.vaultId, windowHours.value)
    if (token !== requestToken) return
    history.value = response
  } catch (cause) {
    if (token !== requestToken) return
    error.value = getErrorMessage(cause)
  } finally {
    if (token === requestToken) loading.value = false
  }
}

function selectWindow(value: string | number): void {
  const hours = Number(value)
  if (hours !== 1 && hours !== 6 && hours !== 24) return
  if (hours === windowHours.value) return
  windowHours.value = hours
  void load()
}

watch(
  () => [open.value, props.vaultId] as const,
  ([isOpen], previous) => {
    // Another vault's ledger must not pass for this one's while it loads — not even
    // when the dialog is closed and nothing replaces the pending request.
    if (previous && previous[1] !== props.vaultId) {
      requestToken += 1
      history.value = null
      loading.value = false
    }
    if (isOpen) void load()
  },
  { immediate: true }
)
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="caps-widget max-h-[85vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Caps</DialogTitle>
        <DialogDescription class="text-theme-primary/70">
          Sampled every 5 game-minutes. A paused vault leaves a gap in the line, not a flat run.
        </DialogDescription>
      </DialogHeader>

      <Tabs :model-value="String(windowHours)" @update:model-value="selectWindow">
        <TabsList variant="line" class="w-full">
          <TabsTrigger
            v-for="option in WINDOW_OPTIONS"
            :key="option.hours"
            :value="String(option.hours)"
          >
            {{ option.label }}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <p class="sr-only" role="status" aria-live="polite">
        <template v-if="loading">Loading {{ windowLabel }} caps history</template>
        <template v-else-if="error">Caps history unavailable</template>
      </p>

      <div v-if="showSkeleton" class="caps-skeleton space-y-3" aria-hidden="true">
        <Skeleton class="h-8 w-32" />
        <Skeleton class="h-4 w-48" />
        <Skeleton class="h-24 w-full" />
      </div>

      <div v-else-if="error" class="space-y-3 rounded-md border border-danger/50 p-4" role="alert">
        <p class="text-sm font-bold text-danger">Caps history unavailable</p>
        <p class="text-xs text-theme-primary/70">{{ error }}</p>
        <Button variant="outline" size="sm" @click="load">Retry</Button>
      </div>

      <p
        v-else-if="isEmpty"
        class="rounded-md border border-theme-primary/20 bg-surface-sunken p-4 text-sm text-theme-primary/70"
      >
        No history yet — samples begin with the next tick.
      </p>

      <div v-else class="space-y-4">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span class="text-3xl font-bold tabular-nums text-theme-primary">
            {{ current === null ? '—' : capsFormat.format(current) }}
          </span>
          <span class="text-sm text-theme-primary/70">caps</span>
        </div>

        <p v-if="!movement" class="text-xs text-theme-primary/70">
          One sample so far — a rate needs two.
        </p>
        <p v-else class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" :class="deltaClass">
          <Icon :icon="deltaIcon" class="h-4 w-4" :ariaHidden="true" />
          <span class="font-mono font-bold tabular-nums">{{ signedCaps(movement.delta) }}</span>
          <span>in {{ movement.gameHours.toFixed(1) }} game-hours</span>
          <template v-if="movement.perHour !== null">
            <span class="text-theme-primary/50">·</span>
            <span class="tabular-nums"> {{ signedCaps(movement.perHour) }} per game-hour </span>
          </template>
        </p>

        <section class="space-y-1">
          <svg
            class="h-24 w-full"
            :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
            preserveAspectRatio="none"
            role="img"
            :aria-label="`Caps history for the last ${loadedWindowLabel}: ${samples.length} samples`"
          >
            <path
              v-for="(path, index) in chart.areaPaths"
              :key="`area-${index}`"
              :d="path"
              class="caps-area fill-theme-primary/10"
            />
            <path
              v-for="(path, index) in chart.linePaths"
              :key="`line-${index}`"
              :d="path"
              class="caps-line fill-none stroke-theme-primary"
              stroke-width="1"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />
            <circle
              v-for="dot in chart.dots"
              :key="`dot-${dot.sampledAt}`"
              :cx="dot.x"
              :cy="dot.y"
              r="1.5"
              class="caps-dot fill-theme-primary"
            />
          </svg>
          <div
            class="flex justify-between font-mono text-[0.65rem] tabular-nums text-theme-primary/50"
          >
            <span>{{ capsFormat.format(Math.round(chart.domainMin)) }}</span>
            <span>{{ capsFormat.format(Math.round(chart.domainMax)) }}</span>
          </div>
        </section>

        <p v-if="chart.gapCount > 0" class="text-xs text-theme-primary/60">
          {{ chart.gapCount }} pause{{ chart.gapCount === 1 ? '' : 's' }} in the window — the line
          breaks rather than inventing a jump.
        </p>
      </div>
    </DialogContent>
  </Dialog>
</template>
