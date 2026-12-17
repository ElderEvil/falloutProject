<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { formatPower, type ClearanceBand } from '../utils/clearanceOutlook'

// The band verdict for a chosen party against a target's power thresholds. The caller owns
// the wording, because a band means different things on the map and on a quest.
const {
  title,
  band,
  message,
  partyPower,
  requiredPower,
  completePower,
  completeLabel = 'Clean at',
} = defineProps<{
  title: string
  band: ClearanceBand | null
  message: string
  partyPower: number | null
  /** Omit to hide the row, where the lower threshold does not change the outcome. */
  requiredPower?: number | null
  completePower: number | null
  completeLabel?: string
}>()

const badgeClass = computed(() => {
  switch (band) {
    case 'clean':
      return 'border-theme-primary bg-theme-primary/10 text-theme-primary'
    case 'costly':
      return 'border-warning/60 bg-warning/10 text-warning'
    case 'repelled':
    case 'blocked':
      return 'border-destructive/60 bg-destructive/10 text-destructive'
    default:
      return ''
  }
})

const shown = (value: number | null) => (value === null ? '—' : formatPower(value))
</script>

<template>
  <section class="rounded border border-theme-primary/20 bg-surface p-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">{{ title }}</p>
      <Badge :class="badgeClass">{{ band?.toUpperCase() }}</Badge>
    </div>
    <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-theme-primary/80">
      <span class="inline-flex items-center gap-1.5">
        <Icon icon="mdi:sword-cross" class="size-4" />
        Estimated power {{ shown(partyPower) }}
      </span>
      <span v-if="requiredPower !== undefined" class="inline-flex items-center gap-1.5">
        <Icon icon="mdi:shield-alert" class="size-4" />
        Required {{ shown(requiredPower ?? null) }}
      </span>
      <span class="inline-flex items-center gap-1.5">
        <Icon icon="mdi:shield-check" class="size-4" />
        {{ completeLabel }} {{ shown(completePower) }}
      </span>
    </div>
    <p
      class="mt-2 text-sm leading-6 text-theme-primary/80"
      :class="{ 'sr-only': !message }"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ band?.toUpperCase() }}{{ message ? ` — ${message}` : '' }}
    </p>
  </section>
</template>
