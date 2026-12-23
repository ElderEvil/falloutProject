<script setup lang="ts">
import type { ProductionLayout } from '../models/productionLayouts'

defineProps<{ layout: ProductionLayout; rushing: boolean }>()
</script>

<template>
  <g :class="{ rushing }">
    <g v-if="layout.cores" class="core">
      <defs>
        <clipPath id="core-windows">
          <ellipse
            v-for="[x, y, rx, ry] in layout.cores"
            :key="x"
            :cx="x"
            :cy="y"
            :rx="rx"
            :ry="ry"
          />
        </clipPath>
        <filter id="reactor-glow" color-interpolation-filters="sRGB">
          <!-- Isolate green highlights inside the core windows before diffusing their light. -->
          <feColorMatrix
            values="0 0 0 0 .72
                                 0 0 0 0 1
                                 0 0 0 0 .12
                                 -4 6 -2 0 -1.25"
            result="strips"
          />
          <feGaussianBlur stdDeviation="12" result="halo" />
          <feMerge>
            <feMergeNode in="halo" />
            <feMergeNode in="halo" />
            <feMergeNode in="strips" />
          </feMerge>
        </filter>
      </defs>
      <g filter="url(#reactor-glow)">
        <use href="#room-background" clip-path="url(#core-windows)" />
      </g>
    </g>
    <g
      v-if="layout.meter"
      :transform="`translate(${layout.meter[0]} ${layout.meter[1]}) scale(${layout.meter[2] / 100} ${layout.meter[3] / 40})`"
    >
      <rect x="-50" y="-20" width="100" height="40" fill="var(--color-room-meter)" opacity=".78" />
      <g transform="translate(0 16)">
        <rect
          v-for="i in 9"
          :key="i"
          class="bar"
          :x="i * 10 - 54"
          y="-30"
          width="7"
          height="30"
          fill="var(--color-room-amber)"
        />
      </g>
    </g>
    <g
      v-for="[x, y, r] in layout.reels"
      :key="x"
      :transform="`translate(${x} ${y}) scale(${r / 10})`"
    >
      <g class="reel">
        <circle r="9" fill="var(--color-room-reel)" stroke="var(--color-room-reel-edge)" />
        <circle
          v-for="i in 3"
          :key="i"
          :transform="`rotate(${i * 120})`"
          cy="-5"
          r="2.5"
          fill="var(--color-room-reel-hole)"
        />
        <circle r="1.5" fill="var(--color-room-reel-pin)" />
      </g>
    </g>
    <g
      v-if="layout.rollers"
      :transform="`translate(${layout.rollers[0]} ${layout.rollers[1]}) scale(${layout.rollers[2] / 20})`"
    >
      <g v-for="i in layout.rollers[3]" :key="i" :transform="`translate(${(i - 1) * 20} 0)`">
        <g class="roller">
          <circle r="4.5" fill="var(--color-room-roller)" stroke="var(--color-room-reel-hole)" />
          <path d="M0 -4V0" stroke="var(--color-room-roller-mark)" stroke-width="2" />
        </g>
      </g>
    </g>
  </g>
</template>

<style scoped>
.core {
  mix-blend-mode: screen;
  animation: pulse 2s ease-in-out infinite alternate;
}
.bar {
  animation: level 1.1s linear infinite;
}
.bar:nth-child(even) {
  animation-delay: -0.37s;
}
.bar:nth-child(3n) {
  animation-delay: -0.68s;
}
.bar:nth-child(4n) {
  animation-delay: -0.12s;
}
.reel,
.roller {
  animation: spin 2.8s linear infinite;
}
.roller {
  animation-duration: 1.4s;
}
.rushing .core,
.rushing .reel {
  animation-duration: 1s;
}
.rushing .roller,
.rushing .bar {
  animation-duration: 0.5s;
}
@keyframes pulse {
  from {
    opacity: 0.06;
  }
  to {
    opacity: 0.95;
  }
}
@keyframes level {
  0%,
  100% {
    transform: scaleY(0.22);
  }
  18%,
  64% {
    transform: scaleY(0.9);
  }
  37% {
    transform: scaleY(0.46);
  }
  51%,
  82% {
    transform: scaleY(0.65);
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    animation: none !important;
  }
}
</style>
