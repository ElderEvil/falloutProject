<script setup lang="ts">
import type { Station } from '../models/productionLayouts'

defineProps<{
  tables: Station[]
  tier: number
  rushing: boolean
  rush: 'cooking' | 'success' | 'fire' | null
  jukebox?: Station
  taps?: Station[]
}>()
</script>

<template>
  <g :class="{ rushing: rushing, cooking: rush === 'cooking' }">
    <defs>
      <g id="diner-plate">
        <ellipse rx="20" ry="4" fill="var(--color-room-plate-shadow)" opacity=".6" />
        <ellipse
          cy="-2"
          rx="19"
          ry="3.5"
          fill="var(--color-room-plate)"
          stroke="var(--color-room-rim)"
        />
        <g v-if="tier === 1" stroke-linejoin="round" stroke-width="2">
          <path
            d="M-14 -5L-14 -17L13 -5Z"
            fill="var(--color-room-bread)"
            stroke="var(--color-room-crust)"
          />
          <path d="M-14 -11L-4 -6H11" fill="none" stroke="var(--color-room-lettuce)" />
          <path d="M-12 -6L-12 -15L10 -6Z" fill="var(--color-room-bread)" />
        </g>
        <g v-else>
          <rect x="-14" y="-11" width="28" height="7" rx="3" fill="var(--color-room-bun)" />
          <rect x="-15" y="-15" width="30" height="7" rx="3" fill="var(--color-room-patty)" />
          <path d="M-15 -15H15L6 -9L-2 -13L-9 -10Z" fill="var(--color-room-cheese)" />
          <path
            d="M-15 -15Q-11 -19 -6 -16T3 -16T15 -16"
            stroke="var(--color-room-leaf)"
            stroke-width="4"
            fill="none"
          />
          <path
            d="M-14 -18C-14 -32 14 -32 14 -18Z"
            fill="var(--color-room-warm)"
            stroke="var(--color-room-toast)"
          />
          <path
            d="M-7 -23h3 M0 -25h2 M5 -22h3"
            stroke="var(--color-room-sesame)"
            stroke-width="2"
          />
        </g>
      </g>
      <path
        id="coffee-steam"
        d="M-3 0 C-14 -12 10 -13 0 -26 S1 -40 2 -43"
        fill="none"
        stroke="var(--color-room-steam)"
        stroke-linecap="round"
        stroke-width="3"
      />
    </defs>

    <g v-if="jukebox" :transform="`translate(${jukebox[0]} ${jukebox[1]}) scale(${jukebox[2]})`">
      <path
        class="neon"
        d="M-16 59V0 A16 26 0 0 1 16 0V59"
        fill="none"
        stroke="var(--color-room-amber)"
        stroke-width="4"
      />
    </g>
    <g v-for="[x, y, scale] in taps" :key="x" :transform="`translate(${x} ${y}) scale(${scale})`">
      <path class="pour" d="M0 0V14" stroke="var(--color-room-amber)" stroke-width="3" />
      <path d="M-5 10H5L4 17H-4Z" fill="var(--color-room-glass)" />
    </g>

    <g
      v-for="([x, y, scale], index) in tables"
      :key="x"
      class="booth"
      :transform="`translate(${x} ${y}) scale(${scale}) translate(0 2)`"
    >
      <g v-if="rush === 'fire' && index === 0" class="flame">
        <ellipse cy="-24" rx="68" ry="62" fill="url(#alarm)" />
        <path
          d="M-20 0 Q-32 -13 -18 -37 Q-14 -24 -9 -28 Q-14 -48 5 -67 Q1 -46 15 -39 L19 -48 Q34 -15 19 0Z"
          fill="var(--color-room-flame)"
        />
        <path
          d="M-11 0 Q-17 -14 -7 -25 L-5 -14 Q4 -23 3 -39 Q20 -12 10 0Z"
          fill="var(--color-room-spark)"
        />
      </g>
      <g v-else>
        <g
          v-if="index === 0 || rushing || rush"
          :class="{ served: rush === 'success' }"
          :key="rush ?? 'regular'"
        >
          <use href="#diner-plate" x="-9" />
          <use class="wisp" href="#coffee-steam" x="-9" :y="tier === 1 ? -18 : -29" />
          <g v-if="rushing || rush === 'success'" transform="translate(16 0)">
            <path
              v-if="tier !== 1"
              d="M-5 -12L-7 -25 M-2 -13V-28 M2 -14L3 -24 M5 -14L8 -27"
              stroke="var(--color-room-amber)"
              stroke-width="3"
            />
            <path
              v-else
              d="M2 -15L4 -24H10"
              fill="none"
              stroke="var(--color-room-ceramic)"
              stroke-width="2"
            />
            <path
              d="M-8 -17Q0 -13 8 -17L6 -3H-6Z"
              fill="var(--color-room-cup)"
              stroke="var(--color-room-mug-edge)"
            />
            <path d="M-5 -11H5" stroke="var(--color-room-spark)" stroke-width="3" />
          </g>
        </g>
        <g v-if="!rushing && rush !== 'success'" transform="translate(18 0)">
          <ellipse rx="12" ry="2.5" fill="var(--color-room-dial)" />
          <path
            d="M6 -13 Q19 -15 12 -7 L6 -5"
            stroke="var(--color-room-cream)"
            fill="none"
            stroke-width="3"
          />
          <path
            d="M-9 -15H9L7 -3Q0 0 -7 -3Z"
            fill="var(--color-room-cup)"
            stroke="var(--color-room-mug-edge)"
          />
          <ellipse
            cy="-15"
            rx="9"
            ry="2.4"
            fill="var(--color-room-coffee)"
            stroke="var(--color-room-cream)"
            stroke-width="1.6"
          />
          <use class="wisp" href="#coffee-steam" y="-17" />
        </g>
      </g>
    </g>
  </g>
</template>

<style scoped>
.wisp {
  stroke-dasharray: 25 40;
  animation: drift 2.6s linear infinite;
}
.booth:nth-child(even) .wisp {
  animation-delay: -1.3s;
}
.booth:nth-child(3n) .wisp {
  animation-delay: -0.72s;
}
@keyframes drift {
  0% {
    stroke-dashoffset: 25;
    opacity: 0;
  }
  35% {
    opacity: 0.85;
  }
  100% {
    stroke-dashoffset: -40;
    opacity: 0;
  }
}
.rushing .wisp,
.rushing .pour {
  animation-duration: 1.65s;
}
.cooking .wisp,
.cooking .pour {
  animation-duration: 0.85s;
  stroke-width: 5;
}
.served {
  animation: serve 0.45s ease-out;
}
@keyframes serve {
  from {
    transform: translateY(-16px);
    opacity: 0;
  }
}
.neon {
  animation: glow 3s ease-in-out infinite alternate;
}
@keyframes glow {
  to {
    stroke: var(--color-room-ember);
    opacity: 0.5;
  }
}
.pour {
  stroke-dasharray: 14;
  animation: fill-glass 4s infinite;
}
@keyframes fill-glass {
  0%,
  60% {
    stroke-dashoffset: 14;
  }
  72%,
  90% {
    stroke-dashoffset: 0;
  }
  100% {
    stroke-dashoffset: -14;
  }
}
.flame {
  animation: flare 0.45s ease-in-out infinite alternate;
}
@keyframes flare {
  to {
    transform: skewX(7deg) scaleY(0.8);
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    animation: none !important;
  }
}
</style>
