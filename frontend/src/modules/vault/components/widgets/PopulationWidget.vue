<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/core/components/ui/button'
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
import { getErrorMessage } from '@/core/types/utils'
import { getVaultPopulation, type VaultPopulation } from '@/modules/vault/api/vault'
import type { PopulationBucket } from '@/modules/vault/api/vault'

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

const summary = ref<VaultPopulation | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

// Only the newest request may write state: closing and reopening must not race.
let requestToken = 0

const showSkeleton = computed(() => loading.value && summary.value === null)

const fill = computed(() => {
  const capacity = summary.value?.capacity ?? 0
  const total = summary.value?.total ?? 0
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

async function load(): Promise<void> {
  const token = ++requestToken
  loading.value = true
  error.value = null
  try {
    const response = await getVaultPopulation(props.vaultId)
    if (token !== requestToken) return
    summary.value = response
  } catch (cause) {
    if (token !== requestToken) return
    error.value = getErrorMessage(cause)
  } finally {
    if (token === requestToken) loading.value = false
  }
}

watch(
  () => [open.value, props.vaultId] as const,
  ([isOpen], previous) => {
    // Switching vaults must not leave the previous roster on screen while the
    // new one loads: the skeleton is the honest state for "not this vault yet".
    // The token moves too, so a response for the old vault cannot land later.
    if (previous && previous[1] !== props.vaultId) {
      requestToken += 1
      summary.value = null
      loading.value = false
    }
    if (isOpen) void load()
  },
  { immediate: true }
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

      <div v-if="showSkeleton" class="population-skeleton space-y-3" aria-hidden="true">
        <Skeleton class="h-5 w-40" />
        <div class="grid gap-4 sm:grid-cols-2">
          <Skeleton v-for="n in 4" :key="n" class="h-24 w-full" />
        </div>
      </div>

      <div v-else-if="error" class="space-y-3 rounded-md border border-danger/50 p-4" role="alert">
        <p class="text-sm font-bold text-danger">Population unavailable</p>
        <p class="text-xs text-theme-primary/70">{{ error }}</p>
        <Button variant="outline" size="sm" @click="load">Retry</Button>
      </div>

      <div v-else-if="summary" class="space-y-4">
        <div class="flex items-baseline gap-2">
          <span class="text-2xl font-bold text-theme-primary">{{ summary.total }}</span>
          <span class="text-sm text-theme-primary/70">
            / {{ summary.capacity }} dwellers
            <template v-if="fill !== null">· {{ fill }}% of capacity</template>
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
            <DonutChart :slices="ageSlices" :total="summary.total" label="Dwellers by age group" />
          </section>
          <section class="space-y-2">
            <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">Gender</h3>
            <DonutChart :slices="genderSlices" :total="summary.total" label="Dwellers by gender" />
          </section>
          <section class="space-y-2">
            <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">Race</h3>
            <DonutChart :slices="raceSlices" :total="summary.total" label="Dwellers by race" />
          </section>
          <section class="space-y-2">
            <h3 class="text-xs font-bold tracking-wide text-theme-primary/60 uppercase">Rarity</h3>
            <DonutChart :slices="raritySlices" :total="summary.total" label="Dwellers by rarity" />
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
    </DialogContent>
  </Dialog>
</template>
