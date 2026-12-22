<script setup lang="ts">
import { computed } from 'vue'
import type { ProductionLayout } from '../models/productionLayouts'

const props = defineProps<{ layout: ProductionLayout; rushing: boolean }>()
const light = computed(() => {
  if (!props.layout.spotlight) return undefined
  const [x, y, tx, ty] = props.layout.spotlight
  const radius = (ty - y) * 0.36
  return `M${x - radius * 0.36} ${y}h${radius * 0.72}L${tx + radius} ${ty}h${-2 * radius}Z`
})
</script>

<template>
  <g :class="{ rushing }">
    <defs>
      <linearGradient id="exam-light" x2="0" y2="1">
        <stop stop-color="var(--color-room-spotlight)" stop-opacity=".7" />
        <stop offset="1" stop-color="var(--color-room-reflection)" stop-opacity=".08" />
      </linearGradient>
    </defs>
    <path v-if="light" :d="light" fill="url(#exam-light)" filter="url(#soft)" />
    <g
      v-if="layout.drum"
      :transform="`translate(${layout.drum[0]} ${layout.drum[1]}) rotate(-38) scale(${layout.drum[2]})`"
    >
      <ellipse class="reflection" rx="43" ry="9" fill="url(#charge)" />
    </g>
    <g
      v-if="layout.samples"
      :transform="`translate(${layout.samples[0]} ${layout.samples[1]}) scale(${layout.samples[2] / 100} ${layout.samples[3] / 50})`"
    >
      <ellipse class="sample" rx="85" ry="67" fill="url(#charge)" />
      <g v-for="x in [-30, 0, 30]" :key="x" :transform="`translate(${x} 0)`">
        <ellipse class="spark" rx="6" ry="7" fill="var(--color-room-glass)" />
      </g>
    </g>
  </g>
</template>

<style scoped>
.sample {
  animation: brighten 3.2s ease-in-out infinite alternate;
}
.reflection {
  animation: rotate-drum 3s ease-in-out infinite;
}
@keyframes rotate-drum {
  0% {
    transform: translateY(-24px);
    opacity: 0;
  }
  45% {
    opacity: 0.53;
  }
  100% {
    transform: translateY(24px);
    opacity: 0;
  }
}
.spark {
  animation: react 2.1s linear infinite;
}
g:nth-of-type(2) > .spark {
  animation-delay: -0.7s;
}
g:nth-of-type(3) > .spark {
  animation-delay: -1.4s;
}
.rushing .reflection,
.rushing .spark {
  animation-duration: 0.9s;
}
.rushing .sample {
  animation-duration: 1.1s;
}
@keyframes brighten {
  from {
    opacity: 0.16;
  }
  to {
    opacity: 0.8;
  }
}
@keyframes react {
  0% {
    transform: translateY(19px) scale(0.4);
    opacity: 0;
  }
  35%,
  70% {
    opacity: 1;
  }
  100% {
    transform: translateY(-23px);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    animation: none !important;
  }
}
</style>
