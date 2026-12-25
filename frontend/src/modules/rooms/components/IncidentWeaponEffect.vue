<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useRafFn } from '@vueuse/core'
import { isMeleeEffect, type CombatEffect } from '@/modules/combat/models/playback'
import { roomMuzzle } from '@/modules/dwellers/utils/roomEffects'

const props = defineProps<{
  lanes: HTMLElement
  actor: HTMLElement
  target: HTMLElement
  effect: CombatEffect
  incoming: boolean
  /** The threat stands on the left, so outgoing fire flies left. */
  mirrored?: boolean
  still?: boolean
  assist?: boolean
  weapon?: string
}>()

// Anchor the hit at contact. Track the barrel through the short recoil animation.
const bounds = props.lanes.getBoundingClientRect()
const source = props.actor.getBoundingClientRect()
const target = props.target.getBoundingClientRect()
const gun = props.actor.querySelector<HTMLCanvasElement>('canvas[data-body],canvas[data-raider]')
const weapon = props.weapon
const kind =
  props.effect === 'burst' && (weapon === 'shotgun' || weapon === 'combatShotgun')
    ? 'scatter'
    : props.effect
const direction = props.incoming === !!props.mirrored ? 1 : -1
const unit = Math.max(0.5, Math.min(source.height, target.height) / 100)
const x = target.left - bounds.left + target.width / 2 - direction * unit * 9
const y = target.top - bounds.top + target.height * 0.51
const origin = shallowRef(roomMuzzle(gun, bounds, direction))
if (
  !props.still &&
  gun &&
  [
    'beam',
    'flame',
    'shot',
    'burst',
    'scatter',
    'gauss',
    'railway',
    'dart',
    'discharge',
    'arc',
    'missile',
  ].includes(kind)
) {
  useRafFn(() => {
    const muzzle = roomMuzzle(gun, props.lanes.getBoundingClientRect(), direction)
    if (muzzle) origin.value = muzzle
  })
}
const dx = computed(
  () =>
    (x -
      (origin.value?.x ??
        source.left - bounds.left + source.width / 2 + direction * source.height * 0.29)) *
    direction
)
const dy = computed(() => y - (origin.value?.y ?? source.top - bounds.top + source.height * 0.49))
const angle = computed(() => (Math.atan2(dy.value, dx.value) * 180) / Math.PI)
const length = computed(() => Math.hypot(dx.value, dy.value) / unit)
const melee = isMeleeEffect(props.effect)
const pet =
  props.assist && !props.still && !props.incoming
    ? props.actor.querySelector<HTMLElement>('.combat-pet[data-species]')
    : null
const species = pet?.dataset.species
const drone = shallowRef(species === 'drone' ? pet?.getBoundingClientRect() : undefined)
if (drone.value && pet)
  useRafFn(() => {
    drone.value = pet.getBoundingClientRect()
  })
const claw = props.actor.querySelector('[data-creature]') && melee
</script>

<template>
  <svg
    aria-hidden="true"
    v-bind="{ 'data-impact': kind }"
    :class="{ still }"
    class="impact pointer-events-none absolute inset-0 z-20 size-full overflow-visible text-pit-amber"
    fill="currentColor"
    stroke-linecap="round"
  >
    <g :transform="`translate(${x} ${y}) scale(${unit * direction} ${unit})`">
      <g v-if="!melee && dx > 0" :transform="`rotate(${angle})`">
        <g v-if="kind === 'beam'" class="text-danger glow">
          <path :d="`M-${length} 0H0`" stroke="currentColor" stroke-width="4" />
          <path :d="`M-${length} 0H0`" stroke="white" stroke-width="1.4" />
          <circle :cx="-length" r="3.5" fill="white" />
        </g>
        <g v-else-if="kind === 'pulse'" class="text-terminal-green glow">
          <path :d="`M-${length} 0 Q-12 -1 0 -6 Q12 0 0 6Z`" opacity=".55" />
          <ellipse rx="9" ry="5" />
          <ellipse rx="6" ry="3" fill="white" />
          <path
            d="M-14 -8L-5 -6 0 -11 6 -6 12 -7 M-9 7L-3 6 4 10 11 4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          />
        </g>
        <g v-else-if="kind === 'gauss'" class="text-info glow">
          <path :d="`M-${length} 0H0`" stroke="currentColor" stroke-width="3" />
          <path :d="`M-${length} 0H0`" stroke="white" stroke-width="1" />
          <circle :cx="-length" r="5" fill="none" stroke="currentColor" stroke-width="2" />
          <circle r="4" fill="white" />
        </g>
        <g v-else-if="kind === 'railway'" class="glow">
          <path
            :d="`M-${length} 0H0`"
            stroke="currentColor"
            stroke-width="2"
            stroke-dasharray="10 4"
          />
          <path d="M-15 -5 -1 0 -15 5 -9 0Z" fill="white" />
        </g>
        <g v-else-if="kind === 'dart'" class="glow">
          <path
            :d="`M-${length} 0H0`"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-dasharray="3 5"
          />
          <path d="M-10 -3 2 0 -10 3 -6 0Z" fill="white" />
        </g>
        <g v-else-if="kind === 'discharge'" class="text-info glow">
          <path
            :d="`M-${length} 0H0`"
            stroke="currentColor"
            stroke-width="2"
            stroke-dasharray="12 4"
          />
          <circle :cx="-length" r="9" fill="none" stroke="currentColor" stroke-width="2" />
          <circle r="5" fill="white" />
          <path
            d="M-18 -10 -8 -3 2 -11 12 -4 M-16 10 -6 4 4 11 14 5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          />
        </g>
        <g v-else-if="kind === 'arc'" class="glow text-warning">
          <path
            :d="`M-${length} 0Q-${length / 2} -24 0 0`"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-dasharray="5 5"
          />
          <circle :cx="-length" cy="0" r="4" fill="white" />
        </g>
        <g v-else-if="kind === 'missile'" class="glow text-warning">
          <path
            :d="`M-${length} 0H0`"
            stroke="currentColor"
            stroke-width="2"
            stroke-dasharray="14 6"
          />
          <path d="M-24 -5 -4 0 -24 5 -14 0Z" fill="white" />
        </g>
        <g
          v-else-if="kind === 'flame'"
          :transform="`scale(${length / 100} 1)`"
          class="glow text-warning"
        >
          <path
            d="M-100 0Q-74 -10 -62 -4L-77 -12Q-45 -5 -31 -14L-44 -20Q-12 -21 3 -11L-2 -18Q22 -6 10 9Q-1 20 -23 13L-16 19Q-34 17 -50 8L-48 13Z"
          />
          <path d="M-100 0L-38 -7L-46 -3Q-12 -13 4 2Q-10 10 -23 5L-20 10Z" class="text-pit-amber" />
          <path d="M-100 0L-45 -3L-54 0L-22 2L-38 4Z" fill="white" />
        </g>
        <g
          v-else-if="kind === 'shot' || kind === 'burst' || kind === 'scatter'"
          class="glow"
          :class="{ volley: kind === 'burst' }"
        >
          <path
            :transform="`translate(-${length} 0)`"
            d="M-2 0L6 -3 3 -9 12 -4 20 -6 14 -2 29 0 13 2 18 7 9 4 3 9 6 3Z"
          />
          <path :d="`M-${length} 0H0`" stroke="white" stroke-width="1.2" />
          <template v-if="kind === 'scatter'">
            <path
              v-for="rise in [-14, -7, 8, 13]"
              :key="rise"
              :d="`M-${length} 0L0 ${rise}`"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-dasharray="8 5"
            />
          </template>
          <path
            v-if="kind === 'burst'"
            :d="`M-${length} 1L0 5 M-${length} -1L0 -4`"
            stroke="currentColor"
            stroke-width="2"
            stroke-dasharray="13 16"
          />
        </g>
      </g>
      <g v-if="claw" fill="white">
        <path
          v-for="i in [-1, 0, 1]"
          :key="i"
          :transform="`translate(${i * 6} 0)`"
          d="M-14 -17Q6 -4 12 15Q1 2 -14 -17"
        />
      </g>
      <g v-else-if="kind === 'sweep'" class="text-info glow blade">
        <path d="M-39 -30Q26 -19 4 23Q14 -12 -39 -30" fill="white" />
        <path d="M-18 -28Q20 -14 11 10Q16 -12 -18 -28" />
      </g>
      <g v-else-if="kind === 'chop'" class="text-warning glow">
        <path d="M-8 -32 6 -12 -2 0 10 10 -4 6 -14 28 -20 10Z" fill="white" />
        <path d="M-26 4H14" stroke="currentColor" stroke-width="2" />
      </g>
      <g v-else-if="kind === 'ripper'" class="ripper-cut text-info glow">
        <path d="M-24 -10 12 8M-20 -16 16 2M-16 -22 20 -4" stroke="currentColor" stroke-width="2" />
        <path d="M12 8 20 4 18 12 10 16Z" fill="white" />
      </g>
      <path v-else-if="kind === 'thrust'" d="M-38 -1L-6 -4 -11 -9 9 0 -11 9 -6 3Z" fill="white" />
      <g
        v-else-if="kind === 'blast' || kind === 'arc' || kind === 'missile'"
        class="glow text-warning bloom"
      >
        <path
          d="M-32 -16L-12 -13 -9 -30 1 -15 24 -26 16 -8 33 -3 16 7 23 23 4 16 -9 29 -14 12 -29 16 -20 0Z"
        />
        <circle r="15" class="text-pit-amber" />
        <circle r="9" fill="white" />
      </g>
      <g
        v-else-if="kind === 'debris'"
        class="shrapnel"
        stroke="currentColor"
        stroke-width="2"
        fill="none"
      >
        <path d="M-25 -12l10 -6 6 9 -10 6Z M6 -7l10 -4 3 7 -9 4Z M-5 6l6 9 -8 4 -5 -7Z" />
        <circle cx="13" cy="12" r="4" stroke="white" />
      </g>
      <g
        v-else-if="kind !== 'flame' && kind !== 'pulse'"
        class="glow bloom"
        :class="{ 'text-danger': kind === 'beam' }"
      >
        <path
          v-if="kind === 'strike'"
          d="M-22 -6L-9 -7 -12 -21 0 -10 11 -17 9 -5 23 1 7 5 9 18 -2 8 -15 16 -10 3Z"
        />
        <circle v-if="kind === 'punch'" r="13" fill="none" stroke="white" stroke-width="2" />
        <path d="M-7 -1L-2 -3 0 -9 3 -2 9 0 3 2 -1 8 -2 2Z" fill="white" />
        <path
          d="M-5 -9l-6 -7M5 -6l10 -8M8 3l9 2M3 8l5 9M-6 6l-6 7"
          stroke="currentColor"
          stroke-width="2"
        />
      </g>
    </g>
    <g
      v-if="species"
      v-bind="{ 'data-assist': species }"
      class="glow text-pit-amber"
      :transform="`translate(${x} ${target.bottom - bounds.top - unit * (species === 'macaw' ? 69 : species === 'rollerbrain' ? 11 : 21)}) scale(${unit})`"
    >
      <g v-if="drone" class="text-info">
        <line
          :x1="(drone.x + drone.width / 2 - bounds.left - x) / unit"
          :y1="(drone.y + drone.height / 2 - target.bottom) / unit + 21"
          x2="0"
          y2="0"
          stroke="currentColor"
          stroke-width="1.6"
        />
        <circle r="4" fill="white" />
      </g>
      <path
        v-else-if="species === 'cat' || species === 'mini-deathclaw'"
        fill="white"
        transform="scale(.65)"
        d="M-10 -9Q-2 1 4 6Q-5 2 -10 -9M-5 -11Q3 -1 9 4Q0 0 -5 -11M0 -13Q8 -3 14 2Q5 -2 0 -13"
      />
      <path
        v-else-if="species === 'dog'"
        transform="scale(.65)"
        d="M-9 -9L-3 -6 0 -10 4 -5 10 -8M-8 6L-3 4 1 9 4 4 10 6"
        stroke="currentColor"
        stroke-width="2"
        fill="none"
      />
      <path v-else d="M-10 0L-3 -2 0 -10 3 -2 9 0 2 2 0 9 -2 2Z" fill="white" />
    </g>
  </svg>
</template>

<style scoped>
.impact {
  animation: fade 200ms ease-out both;
}
.glow {
  filter: drop-shadow(0 0 3px currentColor);
}
.volley {
  animation: flash 65ms steps(2) 3;
}
@media (prefers-reduced-motion: no-preference) {
  .bloom {
    animation: expand 190ms ease-out both;
  }
  .shrapnel {
    animation: scatter 200ms ease-out both;
  }
  .blade {
    animation: cut 160ms ease-out both;
  }
  .ripper-cut {
    animation: ripper-vibrate 80ms steps(2) infinite;
  }
}
@keyframes ripper-vibrate {
  50% {
    transform: translateX(1.5px);
  }
}
@keyframes cut {
  from {
    transform: rotate(-28deg);
  }
  to {
    transform: rotate(23deg);
  }
}
@keyframes expand {
  from {
    transform: scale(0.5);
  }
  35% {
    transform: scale(1);
  }
  to {
    transform: scale(1.2);
  }
}
@keyframes scatter {
  from {
    transform: scale(0.3) rotate(-25deg);
  }
  to {
    transform: scale(1.4) rotate(30deg);
  }
}
@keyframes flash {
  to {
    opacity: 0.25;
  }
}
@keyframes fade {
  0%,
  28% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
.impact.still,
.still * {
  animation: none;
}
.impact.still {
  opacity: 0.7;
}
</style>
