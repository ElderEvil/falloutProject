<script setup lang="ts">
import { computed, ref } from 'vue'
import { Skeleton } from '@/core/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/core/components/ui/dialog'
import { getVaultVitals } from '@/modules/vault/api/vault'
import type { VaultVitalsHistory, VitalsWindowHours } from '@/modules/vault/api/vault'
import { useWidgetQuery } from '@/modules/vault/composables/useWidgetQuery'
import { buildCapsMovement, formatCaps } from '@/modules/vault/models/capsMovement'
import { buildVitalsChart } from '@/modules/vault/models/vitalsChart'
import CapsCurve from '@/modules/vault/components/widgets/CapsCurve.vue'
import CapsSummary from '@/modules/vault/components/widgets/CapsSummary.vue'
import WidgetQueryState from '@/modules/vault/components/widgets/WidgetQueryState.vue'

const props = defineProps<{ vaultId: string }>()
const open = defineModel<boolean>('open', { default: false })

const WINDOW_OPTIONS: readonly { hours: VitalsWindowHours; label: string }[] = [
  { hours: 1, label: '1H' },
  { hours: 6, label: '6H' },
  { hours: 24, label: '24H' },
]

const windowHours = ref<VitalsWindowHours>(6)

const {
  data: history,
  loading,
  error,
  showSkeleton,
  load,
} = useWidgetQuery<VaultVitalsHistory>({
  isOpen: () => open.value,
  scope: () => props.vaultId,
  fetch: () => getVaultVitals(props.vaultId, windowHours.value),
})

const windowLabel = computed(() => WINDOW_OPTIONS.find((o) => o.hours === windowHours.value)!.label)

/** The curve describes what is loaded; while 24H loads, the 6H line is still on screen. */
const loadedWindowLabel = computed(() => {
  const seconds = history.value?.window_seconds
  if (!seconds) return windowLabel.value
  const hours = Math.round(seconds / 3600)
  return WINDOW_OPTIONS.find((o) => o.hours === hours)?.label ?? `${hours}H`
})

const samples = computed(() => history.value?.samples ?? [])
const isEmpty = computed(() => history.value !== null && samples.value.length === 0)

const chart = computed(() =>
  buildVitalsChart(samples.value, 'caps', {
    bucketSeconds: history.value?.bucket_seconds ?? null,
  })
)

const movement = computed(() => buildCapsMovement(samples.value))

function selectWindow(value: string | number): void {
  const hours = Number(value)
  if (hours !== 1 && hours !== 6 && hours !== 24) return
  if (hours === windowHours.value) return
  windowHours.value = hours
  void load()
}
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

      <WidgetQueryState
        :error="error"
        :show-skeleton="showSkeleton"
        error-title="Caps history unavailable"
        :empty-text="isEmpty ? 'No history yet — samples begin with the next tick.' : undefined"
        @retry="load"
      >
        <template #skeleton>
          <Skeleton class="h-8 w-32" />
          <Skeleton class="h-4 w-48" />
          <Skeleton class="h-24 w-full" />
        </template>

        <div class="space-y-4">
          <CapsSummary :current="chart.latestValue" :movement="movement" />
          <CapsCurve
            :chart="chart"
            :label="`Caps history for the last ${loadedWindowLabel}: ${samples.length} samples`"
          />
        </div>
      </WidgetQueryState>
    </DialogContent>
  </Dialog>
</template>
