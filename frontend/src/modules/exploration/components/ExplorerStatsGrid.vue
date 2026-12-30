<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { Exploration } from '../stores/exploration'

const props = defineProps<{ exploration: Exploration }>()

const stats = computed(() => {
  const run = props.exploration
  let damage = 0
  let healed = 0
  let wins = 0
  let outcomes = 0
  for (const event of run.events ?? []) {
    damage += event.health_loss ?? 0
    healed += event.health_restored ?? 0
    if (event.type === 'combat' && typeof event.victory === 'boolean') {
      outcomes++
      if (event.victory) wins++
    }
  }
  // Older logs only recorded encounters. Don't count an unknown result as a win or loss.
  const encounters = run.enemies_encountered ?? 0
  const items = (run.loot_collected ?? []).reduce((total, item) => total + (item.quantity || 1), 0)
  return [
    { label: 'Miles', value: run.total_distance, icon: 'mdi:map-marker-distance' },
    { label: 'Items', value: items, icon: 'mdi:treasure-chest' },
    { label: 'Caps', value: run.total_caps_found, icon: 'mdi:coins' },
    { label: 'Enemies faced', value: encounters, icon: 'mdi:sword-cross' },
    {
      label: 'Defeated',
      value: outcomes < encounters ? (wins ? `${wins}+` : '—') : wins,
      icon: 'mdi:skull',
    },
    { label: 'Damage taken', value: damage, icon: 'mdi:heart-broken', color: 'text-danger' },
    { label: 'HP healed', value: healed, icon: 'mdi:heart-plus' },
    { label: 'Stimpaks', value: run.stimpaks ?? 0, icon: 'mdi:medical-bag' },
    { label: 'RadAway', value: run.radaways ?? 0, icon: 'mdi:pill' },
    { label: 'Health', value: run.health, icon: 'mdi:heart' },
    { label: 'Radiation', value: run.radiation, icon: 'mdi:radioactive', color: 'text-warning' },
  ].filter((stat) => stat.value != null)
})
</script>

<template>
  <dl class="grid grid-cols-3 gap-2 text-theme-primary sm:grid-cols-4 lg:grid-cols-6">
    <div
      v-for="stat in stats"
      :key="stat.label"
      class="flex flex-col-reverse items-center justify-end gap-1 rounded-md border border-theme-primary/30 bg-terminal-background px-1 py-2 text-center"
    >
      <dt class="text-[0.6875rem] uppercase tracking-wide text-theme-primary/80">
        {{ stat.label }}
      </dt>
      <dd class="flex items-center gap-1.5 text-lg font-bold tabular-nums">
        <Icon :icon="stat.icon" class="size-4" :class="stat.color" aria-hidden="true" />
        {{ stat.value }}
      </dd>
    </div>
  </dl>
</template>
