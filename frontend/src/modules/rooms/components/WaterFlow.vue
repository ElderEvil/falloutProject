<script setup lang="ts">
import type { ProductionLayout } from '../models/productionLayouts'

defineProps<{ layout: ProductionLayout; rushing: boolean }>()
</script>

<template>
  <g :class="{ rushing }">
    <g
      v-for="[x, y, width] in layout.crops"
      :key="x"
      class="sprinkler"
      :transform="`translate(${x} ${y}) scale(${width / 100})`"
    >
      <path
        d="M-3 0V-14H3V0"
        fill="var(--color-room-patina)"
        stroke="var(--color-room-nozzle)"
        stroke-width="1"
      />
      <rect x="-5" y="-17" width="10" height="4" rx="1" fill="var(--color-room-brass)" />
      <g class="spray" fill="none" stroke="var(--color-room-spray)" stroke-linecap="round">
        <g v-for="side in [-1, 1]" :key="side" :transform="`scale(${side} 1)`">
          <path d="M3 -16Q30 -45 48 -6" stroke-width="1.8" />
          <path d="M3 -16Q16 -49 29 -9" stroke-width="1.35" />
        </g>
      </g>
    </g>

    <!-- The axle support and intake pipe sit in front of the rotating paddles. -->
    <g
      v-if="layout.wheel"
      :transform="`translate(${layout.wheel[0]} ${layout.wheel[1]}) scale(${layout.wheel[2] / 50})`"
    >
      <circle
        r="50"
        fill="var(--color-room-ceramic)"
        stroke="var(--color-room-spoke)"
        stroke-width="3"
      />
      <g class="wheel">
        <g v-for="n in 8" :key="n" :transform="`rotate(${n * 45})`">
          <path d="M0 0V-45" stroke="var(--color-room-spoke)" stroke-width="3" />
          <path d="M-14 -46Q0 -50 14 -46L10 -37H-10Z" fill="var(--color-room-vane)" />
        </g>
      </g>
      <path d="M-4 0H4L6 46H-6Z" fill="var(--color-room-axle)" />
      <circle r="6" fill="var(--color-room-hub)" />
      <path
        d="M54 4H46Q40 4 40 11V30"
        fill="none"
        stroke="var(--color-room-pipe)"
        stroke-width="11"
      />
    </g>

    <g
      v-if="layout.leak"
      class="leak"
      fill="var(--color-room-charge)"
      :transform="`translate(${layout.leak[0]} ${layout.leak[1]})`"
    >
      <!-- The local viewport ends at the first surface below the joint. -->
      <svg width="1" :height="layout.leak[2] - layout.leak[1]" overflow="visible">
        <ellipse class="drop" :rx="layout.floor / 100" :ry="layout.floor / 70" />
        <ellipse class="ripple" cy="100%" :rx="layout.floor / 24" :ry="layout.floor / 120" />
      </svg>
    </g>
  </g>
</template>

<style scoped>
.spray path {
  stroke-dasharray: 3 6;
  animation: irrigate 1s linear infinite;
}
.spray {
  animation: mist 5.4s ease-in-out infinite;
}
.sprinkler:nth-child(even) .spray {
  animation-delay: -2.7s;
}
.drop {
  animation: drip 1.45s infinite;
}
.ripple {
  transform-origin: 0 100%;
  animation: splash 1.45s infinite;
}
.wheel {
  animation: turn 12s linear infinite;
}
.rushing .wheel {
  animation-duration: 5s;
}
.rushing .spray path {
  animation-duration: 0.65s;
}
.rushing .spray {
  animation-duration: 2.2s;
}
@keyframes turn {
  to {
    transform: rotate(360deg);
  }
}
@keyframes irrigate {
  to {
    stroke-dashoffset: -36;
  }
}
@keyframes drip {
  0%,
  12% {
    transform: scale(0);
  }
  45% {
    transform: translateY(0) scale(1);
    animation-timing-function: ease-in;
  }
  73% {
    transform: translateY(100%);
    opacity: 1;
  }
  74%,
  100% {
    transform: translateY(100%);
    opacity: 0;
  }
}
@keyframes splash {
  0%,
  72% {
    transform: scale(0);
    opacity: 0;
  }
  74% {
    transform: scale(0.25);
    opacity: 0.8;
  }
  100% {
    transform: scale(1);
    opacity: 0;
  }
}
@keyframes mist {
  0%,
  100% {
    opacity: 0;
  }
  20%,
  70% {
    opacity: 0.92;
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    animation: none !important;
  }
}
</style>
