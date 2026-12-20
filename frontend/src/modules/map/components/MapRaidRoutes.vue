<script setup lang="ts">
import { computed } from 'vue'
import { useNow } from '@/core/composables/useNow'
import type { Raid } from '@/modules/envoy/models/envoy'
import type { PlayerVaultMarkerRead } from '../models/map'
import { buildRaidRoutes, type MapPoint } from '../utils/raidRoutes'

const props = withDefaults(
  defineProps<{
    raids: Raid[]
    vaults: PlayerVaultMarkerRead[]
    home: MapPoint | null
    markerScale?: number
  }>(),
  { markerScale: 1 }
)

// The 1s clock lives here, not in WorldMap: a raid tick re-renders only this
// small group instead of the whole map (markers, filters, clustering).
const now = useNow()
const routes = computed(() => {
  if (!props.home || props.raids.length === 0) return []
  return buildRaidRoutes(props.raids, props.vaults, props.home, now.value)
})
</script>

<template>
  <g
    v-for="{ raid, from, angle, length, bend, x, y, heading } in routes"
    :key="raid.raid_id"
    class="raid-route pointer-events-none"
    aria-hidden="true"
    :transform="`translate(${from.coord_x} ${from.coord_y}) rotate(${angle})`"
    :class="raid.incoming ? 'text-warning' : 'text-theme-primary'"
  >
    <path
      :d="`M0 0 Q${length / 2} ${-bend} ${length} 0`"
      fill="none"
      stroke="currentColor"
      stroke-width="0.45"
      stroke-dasharray="1.6 1"
    />
    <g :transform="`translate(${x} ${y}) rotate(${heading}) scale(${markerScale})`">
      <circle r="1.9" fill="currentColor" class="motion-safe:animate-ping" />
      <path
        d="M 2.3 0 L -1.6 -1.6 L -1 0 L -1.6 1.6 Z"
        fill="currentColor"
        class="stroke-surface"
        stroke-width=".35"
      />
    </g>
  </g>
</template>
