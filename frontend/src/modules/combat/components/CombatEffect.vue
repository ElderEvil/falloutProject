<script setup lang="ts">
import type { CombatEffect } from '../models/playback'

defineProps<{
  effect: CombatEffect
  preparing?: boolean
  skill?: boolean
  metal?: boolean
  facing?: 'left' | 'right'
}>()
</script>

<template>
  <svg
    class="combat-effect pointer-events-none absolute inset-0 z-20 size-full overflow-visible text-theme-primary"
    :class="[
      `combat-effect--${effect}`,
      {
        'combat-effect--prepare': preparing,
        'combat-effect--skill': skill,
        'combat-effect--left': facing === 'left',
      },
    ]"
    viewBox="0 0 100 100"
    fill="none"
    stroke="currentColor"
    stroke-width="3"
    aria-hidden="true"
  >
    <g v-if="skill && !preparing && effect === 'sweep'" class="skill-blade">
      <path d="M-20 87Q15 -20 126 19Q24 6 -20 87Z" fill="currentColor" />
      <path d="M-4 96Q23 23 108 29" stroke-width="2" />
    </g>
    <g v-else-if="skill && !preparing && effect === 'thrust'" class="skill-blade">
      <path d="M-25 50 63 44 45 34 120 50 45 66 63 56Z" fill="currentColor" />
      <path d="M27 36H-2m29 28H7" stroke-width="2" />
    </g>
    <g v-else-if="skill && !preparing && effect === 'chop'" class="skill-blade effect-chop">
      <path d="M52 96Q34 58 46 4Q62 40 60 96Z" fill="currentColor" />
      <path d="M16 82H84" stroke-width="2" />
    </g>
    <g
      v-else-if="skill && !preparing && (effect === 'strike' || effect === 'punch')"
      class="skill-blow"
    >
      <path
        d="M50 25 71 0 67 32 99 23 78 47 107 64 70 61 75 95 51 70 30 102 32 68 1 82 21 52 -9 31 29 36 25 4Z"
        fill="currentColor"
      />
      <path d="M28 45 53 54 69 33 62 53 76 57 50 63Z" fill="white" stroke="none" />
    </g>
    <template v-else-if="preparing">
      <circle
        v-if="['beam', 'pulse', 'flame', 'gauss', 'discharge'].includes(effect)"
        cx="60"
        cy="50"
        r="15"
      />
      <path
        v-else-if="
          ['shot', 'burst', 'blast', 'debris', 'railway', 'dart', 'arc', 'missile'].includes(effect)
        "
        d="M45 38h18v24H45m18-12h12"
      />
      <path v-else d="M25 65Q20 30 65 25" stroke-dasharray="5 5" />
    </template>
    <template v-else-if="effect === 'beam'">
      <path d="M0 47H100M0 53H100" />
      <circle cx="50" cy="50" r="19" />
    </template>
    <template v-else-if="effect === 'pulse'">
      <ellipse cx="50" cy="50" rx="28" ry="15" />
      <path d="M0 45h20M0 55h20m22-14 16 9-16 9" />
    </template>
    <template v-else-if="effect === 'gauss'">
      <path d="M0 47H100M0 53H100" stroke-width="2" />
      <circle cx="50" cy="50" r="14" />
      <circle cx="50" cy="50" r="4" fill="currentColor" stroke="none" />
      <path d="M32 39 21 28m47 44 11 11M66 36l11-12M28 67 16 79" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'railway'">
      <path d="M0 47H82M0 53H82" stroke-width="2" />
      <path d="M94 50 76 38 80 50 76 62Z" fill="currentColor" />
      <path d="M26 42v16M58 40v20" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'dart'">
      <path d="M0 50H88" stroke-width="1.5" />
      <path d="M96 50 74 41 80 50 74 59Z" fill="currentColor" />
      <path d="M36 42v16M72 44v12" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'discharge'">
      <circle cx="50" cy="50" r="15" />
      <circle cx="50" cy="50" r="29" stroke-dasharray="6 7" stroke-width="2" />
      <path
        d="M50 4 56 35 84 25 62 44 97 50 62 56 84 75 56 65 50 96 44 65 16 75 38 56 3 50 38 44 16 25 44 35Z"
        fill="currentColor"
        opacity=".32"
      />
    </template>
    <template v-else-if="effect === 'chop'">
      <path d="M52 3Q36 38 42 77" stroke-width="5" />
      <path d="M26 80H74M34 90H66" stroke-width="2" />
      <path d="M48 72 80 92M52 72 20 92" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'ripper'">
      <g class="ripper-blade">
        <path d="M14 68 74 25M20 76 80 33M8 60 68 17" stroke-width="3" />
        <path d="m70 22 7 7 7-2 4 7-9 2-4 9-7-7Z" fill="currentColor" />
      </g>
      <path d="M6 86 16 78m12 12 11-9m12 9 11-9" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'burst'">
      <path d="m0 30 45 12M0 50h50M0 70l45-12m12-25-4 9 12-3m-6 20-5-8 13 2" />
    </template>
    <template v-else-if="effect === 'debris'">
      <path
        d="m12 30 12-4 5 10-12 5Zm24 15 13-7 9 10-11 12Zm-12 25 6-9 12 6-7 10ZM3 48h15m40-25 8-6m-6 51 10 5"
      />
    </template>
    <template v-else-if="effect === 'punch'">
      <path
        d="M27 39h36l10 12-10 13H29l-7-12Zm9 0V28m12 11V25m12 14V29M76 34l9-7m-6 24h13m-16 17 9 7"
      />
    </template>
    <template v-else-if="effect === 'thrust'">
      <path d="M5 50h65m-17-12 24 12-24 12m30-28-4 8m3 17 4 8" />
    </template>
    <template v-else-if="effect === 'blast'">
      <circle cx="50" cy="50" r="30" />
      <path
        d="m50 8 6 23 19-15-9 23 26 3-24 11 20 17-26-5-4 26-10-24-19 18 9-25-26-2 23-12-18-17 26 6Z"
      />
    </template>
    <template v-else-if="effect === 'arc'">
      <circle cx="50" cy="50" r="27" />
      <path
        d="m50 10 6 22 18-14-9 22 24 3-22 10 18 16-24-5-4 24-9-22-18 17 8-23-24-3 22-11-17-16 24 6Z"
      />
      <path d="M4 90Q24 30 46 16" stroke-dasharray="5 4" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'missile'">
      <circle cx="50" cy="50" r="25" />
      <path
        d="m50 12 5 21 17-12-8 20 22 3-21 9 17 15-22-4-3 22-8-20-17 15 8-21-22-3 20-10-15-15 21 5Z"
      />
      <path d="M2 50H24M76 50H98" stroke-width="2" />
    </template>
    <template v-else-if="effect === 'flame'">
      <path
        d="M50 12c8 18 28 27 28 47a28 28 0 0 1-56 0c0-13 9-24 17-32 0 11 5 15 9 18 4-10 5-20 2-33Z"
      />
      <path d="M50 48c10 12 14 18 14 25a14 14 0 0 1-28 0c0-8 7-17 14-25Z" />
    </template>
    <template v-else-if="effect === 'sweep'">
      <path d="M10 75Q25 10 90 25M20 85Q35 25 90 35M30 90Q45 40 90 45" />
    </template>
    <template v-else-if="effect === 'shot'">
      <path d="M0 47h35m8-10 7 8 10-6-4 12 11 5-14 2-4 12-6-12-12-3 11-7Z" />
    </template>
    <path v-else d="m20 80 60-60M30 85 85 30M18 55l11 4-6-12m38 30 1-13 11 5" />
    <path
      v-if="metal && !preparing"
      class="armor-sparks"
      d="m30 35-12-12m36 5 3-16m18 30 17-6M33 69 20 81m40-11 6 18M17 53H4"
    />
  </svg>
</template>

<style scoped>
.combat-effect {
  animation: combat-effect-impact 200ms ease-out both;
  filter: drop-shadow(0 0 4px currentColor);
}
.combat-effect--left {
  scale: -1 1;
}
.combat-effect--shot,
.combat-effect--burst,
.combat-effect--blast,
.combat-effect--arc,
.combat-effect--missile,
.combat-effect--debris,
.combat-effect--flame,
.combat-effect--chop,
.combat-effect--ripper,
.combat-effect--railway,
.combat-effect--dart {
  color: var(--color-warning);
}
.combat-effect--pulse,
.combat-effect--gauss,
.combat-effect--discharge {
  color: var(--color-info);
}
.combat-effect--beam,
.combat-effect--gauss,
.combat-effect--railway,
.combat-effect--dart {
  stroke-width: 2;
}
@media (prefers-reduced-motion: no-preference) {
  .ripper-blade {
    animation: ripper-vibrate 80ms steps(2) infinite;
  }
}
@keyframes ripper-vibrate {
  50% {
    transform: translateX(1.5px);
  }
}
.armor-sparks {
  color: var(--color-warning);
  stroke: currentColor;
  stroke-width: 4;
}
.skill-blade {
  color: white;
  filter: drop-shadow(0 0 4px var(--color-info));
}
.skill-blow {
  color: var(--color-warning);
  filter: drop-shadow(0 0 3px var(--color-danger));
}
.combat-effect--prepare {
  animation: combat-effect-prepare 150ms ease-out both;
  opacity: 0.6;
}
.combat-effect--skill {
  stroke-width: 4;
  filter: drop-shadow(0 0 8px currentColor);
  animation-duration: 300ms;
}
.combat-effect--skill.combat-effect--prepare {
  animation-duration: 250ms;
}
@keyframes combat-effect-prepare {
  from {
    transform: scale(0.7);
    opacity: 0.15;
  }
  to {
    transform: scale(1);
    opacity: 0.7;
  }
}
@keyframes combat-effect-impact {
  from {
    transform: scale(0.8);
    opacity: 1;
  }
  to {
    transform: scale(1.15);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .combat-effect {
    animation: none;
    filter: none;
    opacity: 0.65;
  }
}
</style>
