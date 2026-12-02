<script setup lang="ts">
import {
  CHART_HEIGHT,
  CHART_WIDTH,
  type VitalsChartGeometry,
} from '@/modules/vault/models/vitalsChart'

defineProps<{
  chart: VitalsChartGeometry
  /** Names the window whose samples are actually drawn — see the widget's loadedWindowLabel. */
  label: string
}>()

const capsFormat = new Intl.NumberFormat('en-US')
</script>

<template>
  <section class="caps-curve space-y-1">
    <svg
      class="h-24 w-full"
      :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
      preserveAspectRatio="none"
      role="img"
      :aria-label="label"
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

    <!-- Caps have no ceiling, so the band is printed: the axis must not lie by omission. -->
    <div class="flex justify-between font-mono text-[0.65rem] tabular-nums text-theme-primary/50">
      <span>{{ capsFormat.format(Math.round(chart.domainMin)) }}</span>
      <span>{{ capsFormat.format(Math.round(chart.domainMax)) }}</span>
    </div>

    <p v-if="chart.gapCount > 0" class="text-xs text-theme-primary/60">
      {{ chart.gapCount }} pause{{ chart.gapCount === 1 ? '' : 's' }} in the window — the line
      breaks rather than inventing a jump.
    </p>
  </section>
</template>
