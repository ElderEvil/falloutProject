<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card'
import type { UserProfile } from '../models/profile'

type VaultRecord = Pick<
  UserProfile,
  | 'total_dwellers_created'
  | 'total_caps_earned'
  | 'total_explorations'
  | 'total_rooms_built'
  | 'total_incidents'
  | 'total_incidents_won'
  | 'total_incidents_lost'
>

const props = withDefaults(
  defineProps<{
    record: VaultRecord
    refreshing?: boolean
  }>(),
  { refreshing: false }
)

const metrics = computed(() => [
  {
    label: 'Population',
    value: props.record.total_dwellers_created,
    detail: 'Dwellers welcomed',
    icon: 'mdi:account-group',
  },
  {
    label: 'Economy',
    value: props.record.total_caps_earned,
    detail: 'Caps earned',
    icon: 'mdi:coins',
  },
  {
    label: 'Exploration',
    value: props.record.total_explorations,
    detail: 'Wasteland deployments',
    icon: 'mdi:compass',
  },
  {
    label: 'Construction',
    value: props.record.total_rooms_built,
    detail: 'Rooms commissioned',
    icon: 'mdi:office-building',
  },
  {
    label: 'Incidents',
    value: props.record.total_incidents,
    detail: 'Vault emergencies faced',
    icon: 'mdi:alert-octagon',
  },
  {
    label: 'Incidents won',
    value: props.record.total_incidents_won,
    detail: 'Threats defeated',
    icon: 'mdi:shield-check',
  },
  {
    label: 'Incidents lost',
    value: props.record.total_incidents_lost,
    detail: 'Emergencies lost',
    icon: 'mdi:shield-off',
  },
])

const hasActivity = computed(() => metrics.value.some((metric) => metric.value > 0))
</script>

<template>
  <section aria-label="Vault operations">
    <Card class="gap-0 overflow-hidden border border-theme-primary/20 bg-surface">
      <CardHeader class="pb-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <CardTitle class="text-xl font-bold text-theme-primary">Vault operations</CardTitle>
          <p
            v-if="props.refreshing"
            role="status"
            aria-live="polite"
            class="inline-flex items-center gap-2 text-xs text-theme-primary/60"
          >
            <Icon icon="mdi:sync" class="animate-spin" />
            Refreshing
          </p>
        </div>
      </CardHeader>

      <CardContent>
        <div
          v-if="hasActivity"
          class="grid gap-px overflow-hidden border border-theme-primary/25 bg-theme-primary/25 sm:grid-cols-2 xl:grid-cols-4"
        >
          <article
            v-for="metric in metrics"
            :key="metric.label"
            class="bg-surface-sunken p-4 transition-colors duration-200 hover:bg-surface-hover"
          >
            <div class="flex items-start justify-between gap-3">
              <p class="text-xs font-bold tracking-[0.14em] text-theme-primary/65">
                {{ metric.label }}
              </p>
              <Icon :icon="metric.icon" class="h-5 w-5 shrink-0 text-theme-accent" />
            </div>
            <p class="mt-5 font-mono text-4xl font-bold tracking-tight text-theme-primary">
              {{ metric.value.toLocaleString('en-US') }}
            </p>
            <p class="mt-2 text-xs leading-5 text-theme-primary/55">{{ metric.detail }}</p>
          </article>
        </div>

        <div
          v-else
          class="border border-dashed border-theme-primary/30 bg-surface-sunken px-5 py-8 text-center"
        >
          <Icon
            icon="mdi:chart-timeline-variant-shimmer"
            class="mx-auto h-9 w-9 text-theme-primary/45"
          />
          <p class="mt-3 text-sm font-bold tracking-[0.08em] text-theme-primary/80">
            No vault activity reported yet.
          </p>
          <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-theme-primary/55">
            Records accumulate as your vault operates.
          </p>
        </div>
      </CardContent>
    </Card>
  </section>
</template>
