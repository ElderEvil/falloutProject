<script setup lang="ts">
import { computed } from 'vue'
import { conicGradient, donutRings, shareLabel, type DonutSlice } from './donut'

const props = defineProps<{
  slices: DonutSlice[]
  /** Total in the middle of the ring; the ring itself has no room for labels. */
  total: number
  /** Accessible name of the ring; aria-* attributes cannot be props, so this is `label`. */
  label: string
  emptyLabel?: string
}>()

const rings = computed(() => donutRings(props.slices))
const gradient = computed(() => conicGradient(rings.value))
</script>

<template>
  <div class="flex items-center gap-4">
    <div
      class="relative size-24 shrink-0 rounded-full"
      :style="gradient ? { background: gradient } : undefined"
      :class="gradient ? '' : 'border border-dashed border-theme-primary/30'"
      role="img"
      :aria-label="label"
    >
      <div
        class="absolute inset-[18%] flex flex-col items-center justify-center rounded-full bg-surface-sunken"
      >
        <span class="text-lg leading-none font-bold text-theme-primary">{{ total }}</span>
        <span class="text-[10px] text-theme-primary/60">total</span>
      </div>
    </div>

    <ul class="min-w-0 flex-1 space-y-1 text-xs">
      <li v-if="rings.length === 0" class="text-theme-primary/60">
        {{ emptyLabel ?? 'Nothing to show yet' }}
      </li>
      <li v-for="ring in rings" :key="ring.slice.key" class="flex items-center gap-2">
        <span
          class="size-2 shrink-0 rounded-sm"
          :style="{ background: ring.slice.color }"
          aria-hidden="true"
        />
        <span class="truncate text-theme-primary/80">{{ ring.slice.label }}</span>
        <span class="ml-auto shrink-0 font-mono text-theme-primary">{{ ring.slice.value }}</span>
        <span class="w-9 shrink-0 text-right text-theme-primary/60">{{
          shareLabel(ring.share)
        }}</span>
      </li>
    </ul>
  </div>
</template>
