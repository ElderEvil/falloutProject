<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { formatCaps, signedCaps, type CapsMovement } from '@/modules/vault/models/capsMovement'

const props = defineProps<{ current: number | null; movement: CapsMovement | null }>()

// Losing caps is the alarming direction, so it takes the warning colour, not "down = good".
const deltaClass = computed(() => {
  const direction = props.movement?.direction
  if (direction === 'up') return 'text-success'
  if (direction === 'down') return 'text-warning'
  return 'text-theme-primary/70'
})

const deltaIcon = computed(() => {
  const direction = props.movement?.direction
  if (direction === 'up') return 'mdi:trending-up'
  if (direction === 'down') return 'mdi:trending-down'
  return 'mdi:trending-neutral'
})
</script>

<template>
  <div class="caps-summary space-y-2">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="text-3xl font-bold tabular-nums text-theme-primary">{{
        formatCaps(current)
      }}</span>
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
        <span class="tabular-nums">{{ signedCaps(movement.perHour) }} per game-hour</span>
      </template>
    </p>
  </div>
</template>
