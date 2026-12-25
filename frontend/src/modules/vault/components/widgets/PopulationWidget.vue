<script setup lang="ts">
import { computed } from 'vue'
import DonutChart from '@/core/components/charts/DonutChart.vue'
import type { DonutSlice } from '@/core/components/charts/donut'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/core/components/ui/dialog'
import { Skeleton } from '@/core/components/ui/skeleton'
import { getVaultPopulation, type VaultPopulation } from '@/modules/vault/api/vault'
import type { PopulationBucket } from '@/modules/vault/api/vault'
import { useWidgetQuery } from '@/modules/vault/composables/useWidgetQuery'
import WidgetQueryState from '@/modules/vault/components/widgets/WidgetQueryState.vue'

const props = defineProps<{ vaultId: string }>()
const open = defineModel<boolean>('open', { default: false })

/** Distinct hues, all theme tokens: a slice keeps its colour between reads. */
const PALETTE = [
  'var(--color-theme-primary)',
  'var(--color-info)',
  'var(--color-warning)',
  'var(--color-danger)',
  'var(--color-theme-accent)',
  'var(--color-surface-hover)',
]

const LABELS: Record<string, string> = {
  child: 'Children',
  teen: 'Teens',
  adult: 'Adults',
  elder: 'Elders',
  male: 'Male',
  female: 'Female',
  human: 'Humans',
  ghoul: 'Ghouls',
  super_mutant: 'Super mutants',
  synth: 'Synths',
  common: 'Common',
  rare: 'Rare',
  legendary: 'Legendary',
  idle: 'Idle',
  working: 'Working',
  exploring: 'Exploring',
  questing: 'Questing',
  training: 'Training',
  resting: 'Resting',
  fighting: 'Fighting',
  raiding: 'Raiding',
  dead: 'Dead',
  unknown: 'Unknown',
}

const {
  data: summary,
  loading,
  error,
  showSkeleton,
  load,
} = useWidgetQuery<VaultPopulation>({
  isOpen: () => open.value,
  scope: () => props.vaultId,
  fetch: () => getVaultPopulation(props.vaultId),
})

const fill = computed(() => {
  const capacity = summary.value?.capacity ?? 0
  const total = (summary.value?.total ?? 0) + (summary.value?.awaiting_revival ?? 0)
  return capacity > 0 ? Math.min(100, Math.round((total / capacity) * 100)) : null
})

function toSlices(buckets: PopulationBucket[]): DonutSlice[] {
  return buckets.map((bucket, index) => ({
    key: bucket.key,
    label: LABELS[bucket.key] ?? bucket.key.replaceAll('_', ' '),
    value: bucket.count,
    color: PALETTE[index % PALETTE.length]!,
  }))
}

const ageSlices = computed(() => toSlices(summary.value?.by_age_group ?? []))
const genderSlices = computed(() => toSlices(summary.value?.by_gender ?? []))
const raceSlices = computed(() => toSlices(summary.value?.by_race ?? []))
const raritySlices = computed(() => toSlices(summary.value?.by_rarity ?? []))

const statuses = computed(() =>
  (summary.value?.by_status ?? [])
    .filter((bucket) => bucket.count > 0)
    .map((bucket) => ({ ...bucket, label: LABELS[bucket.key] ?? bucket.key.replaceAll('_', ' ') }))
)
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="population-widget max-h-[85vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Population</DialogTitle>
        <DialogDescription class="text-theme-primary/70">
          Living dwellers, counted from the roster. Capacity comes from living quarters.
        </DialogDescription>
      </DialogHeader>

      <p class="sr-only" role="status" aria-live="polite">
        <template v-if="loading">Loading population</template>
        <template v-else-if="error">Population unavailable</template>
      </p>

      <WidgetQueryState
        :error="error"
        :show-skeleton="showSkeleton"
        error-title="Population unavailable"
        @retry="load"
      >
        <template #skeleton>
          <Skeleton class="h-5 w-40" />
          <div class="grid gap-4 sm:grid-cols-2">
            <Skeleton v-for="n in 4" :key="n" class="h-24 w-full" />
          </div>
        </template>

        <div v-if="summary" class="space-y-4">
          <div class="flex items-baseline gap-2">
            <span class="text-2xl font-bold text-theme-primary">{{ summary.total }}</span>
            <span class="text-sm text-theme-primary/70">
              / {{ summary.capacity }} dwellers
              <template v-if="fill !== null">· {{ fill }}% of capacity</template>
              <template v-if="summary.awaiting_revival">
                · {{ summary.awaiting_revival }}
                {{ summary.awaiting_revival === 1 ? 'bed' : 'beds' }} held for revival
              </template>
            </span>
          </div>

          <p
            v-if="summary.total === 0"
            class="rounded-md border border-theme-primary/20 bg-surface-sunken p-4 text-sm text-theme-primary/70"
          >
            No dwellers yet — the vault is waiting for its first arrivals.
          </p>

          <div v-else class="grid gap-5 sm:grid-cols-2">
            <section class="space-y-2">
              <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">
                Age group
              </h3>
              <DonutChart
                :slices="ageSlices"
                :total="summary.total"
                label="Dwellers by age group"
              />
            </section>
            <section class="space-y-2">
              <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">
                Gender
              </h3>
              <DonutChart
                :slices="genderSlices"
                :total="summary.total"
                label="Dwellers by gender"
              />
            </section>
            <section class="space-y-2">
              <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">Race</h3>
              <DonutChart :slices="raceSlices" :total="summary.total" label="Dwellers by race" />
            </section>
            <section class="space-y-2">
              <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">
                Rarity
              </h3>
              <DonutChart
                :slices="raritySlices"
                :total="summary.total"
                label="Dwellers by rarity"
              />
            </section>
          </div>

          <section v-if="statuses.length" class="space-y-2 border-t border-theme-primary/15 pt-3">
            <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">
              Doing what
            </h3>
            <ul class="flex flex-wrap gap-2">
              <li
                v-for="status in statuses"
                :key="status.key"
                class="rounded border border-theme-primary/20 bg-surface-sunken px-2 py-1 text-xs"
              >
                <span class="text-theme-primary/70">{{ status.label }}</span>
                <span class="ml-1 font-mono text-theme-primary">{{ status.count }}</span>
              </li>
            </ul>
          </section>
        </div>
      </WidgetQueryState>
    </DialogContent>
  </Dialog>
</template>
