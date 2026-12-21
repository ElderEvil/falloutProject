<script setup lang="ts">
import { computed, inject } from 'vue'
import {
  RAIDER_WEAPONS,
  raiderWeaponKind,
  creatureSeed,
  getCreatureImagePath,
  getCreatureModelSizeClass,
  raiderLookFor,
  type RaiderLook,
} from '@/core/utils/creatureAssets'
import { getStaticImageUrl } from '@/core/utils/image'
import VaultActor from './VaultActor.vue'
import { vaultMotion } from '../composables/useDwellerTravel'
import {
  exchangeAction,
  fireIntensity,
  invaderCount,
  invaderKeys,
  invadersDown,
  type RoomIncident,
} from '../models/roomIncident'

const props = defineProps<{
  incident: RoomIncident
  side: 'left' | 'right'
  nearby: boolean
  step: number
  defenders?: number
}>()
const motion = inject(vaultMotion, null)
const creature = computed(() => invaderKeys[props.incident.type])
const burrows = computed(() => creature.value === 'radroach' || creature.value === 'mole-rat')
const invaders = computed(() => {
  const key = creature.value
  if (!key) return []
  const seed = creatureSeed(props.incident.id)
  const pack = Array.from({ length: invaderCount(props.incident.difficulty) }, (_, i) => ({
    url: getStaticImageUrl(getCreatureImagePath(key, seed + i)),
    raider: (key === 'raider' ? raiderLookFor(seed + i) : undefined) as RaiderLook | undefined,
  }))
  // The first slot faces the defenders. Keep ranged attackers behind it.
  const ranged = (member: (typeof pack)[number]) =>
    member.raider && raiderWeaponKind(member.raider.variant) === 'rifle' ? 1 : 0
  return pack.sort((a, b) => ranged(a) - ranged(b))
})
const down = computed(() => invadersDown(props.incident.progress, invaders.value.length))
function action(i: number) {
  return i < down.value
    ? { clip: 'hit' }
    : exchangeAction(
        props.step,
        i - down.value,
        true,
        props.defenders,
        invaders.value.length - down.value
      )
}
</script>

<template>
  <div
    class="incident-life pointer-events-none absolute inset-0"
    aria-hidden="true"
    :class="[side, { paused: motion?.paused.value }]"
    :style="{ '--tempo': String(motion?.speed.value ?? 1) }"
  >
    <div v-if="nearby" class="heat nearby" />
    <div v-else-if="creature" class="pack" :class="{ burrows }">
      <div
        v-for="(invader, i) in invaders"
        :key="i"
        class="invader"
        :class="[getCreatureModelSizeClass(creature), action(i).clip, { down: i < down }]"
      >
        <div v-if="invader.raider" class="invader-art invader-art--raider">
          <VaultActor
            :model="invader.raider"
            :weapon="RAIDER_WEAPONS[invader.raider.variant]"
            v-bind="action(i)"
            facing="left"
            variant="fill"
          >
            <img :src="invader.url ?? undefined" alt="" draggable="false" />
          </VaultActor>
        </div>
        <img v-else class="invader-art" :src="invader.url ?? undefined" alt="" draggable="false" />
      </div>
    </div>
    <div v-else class="fire absolute inset-0" :class="fireIntensity(incident.progress)">
      <div class="heat" />
      <div class="flames">
        <span v-for="n in 9" :key="n">
          <svg viewBox="0 0 44 80" preserveAspectRatio="none">
            <path
              fill="var(--color-warning)"
              d="M23 79Q-6 75 5 37L13 48Q8 28 28 1Q22 26 35 41L39 31Q54 74 23 79"
            />
            <path fill="var(--color-caps)" d="M22 79Q7 76 14 54L19 62L24 36Q44 76 22 79" />
          </svg>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.incident-life {
  --tempo: 1;
  --scene-actor-height: var(--adult-height);
  --floor: 5px;
  --play: running;
}
.paused {
  --play: paused;
}
.right {
  transform: scaleX(-1);
}
@container (max-width:190px) {
  .incident-life {
    --scene-actor-height: 60%;
  }
}
.pack {
  width: 45%;
  flex-direction: row-reverse;
  height: 100%;
  display: flex;
  align-items: flex-end;

  animation: enter calc(0.8s / var(--tempo)) ease-out both var(--play);
}
.pack.burrows {
  animation: none;
}
.pack .invader {
  position: relative;
  width: 0;
  flex: 1;
  /* Keep the last attacker at the front after a takedown. */
  max-width: 50%;
  transition: flex-grow calc(0.6s / var(--tempo)) ease-in;
  margin-bottom: var(--floor);
  max-height: calc(100% - var(--floor));
}
.invader-art {
  scale: -1 1;
  position: absolute;
  left: 50%;
  translate: -50% 0;
  height: 100%;
  max-width: 65cqw;
  transform-origin: bottom;
}
.invader.down {
  flex-grow: 0;
}
.invader.hit:not(.down) .invader-art {
  animation: struck calc(0.35s / var(--tempo)) ease-out var(--play);
}
.invader.attack:not(.down) img.invader-art {
  animation: menace calc(0.8s / var(--tempo)) ease-in-out var(--play);
}
img.invader-art {
  width: auto;
  object-fit: contain;
  object-position: center bottom;
}
.invader-art--raider {
  aspect-ratio: 2 / 3;
}
.invader-art--raider img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center bottom;
}
.invader-art :deep(canvas) {
  object-position: center bottom;
}
/* Beaten invaders keel over and fade; the rest fight on. */
.invader.down .invader-art {
  animation: fall calc(0.7s / var(--tempo)) ease-in forwards var(--play);
}
.burrows .invader {
  animation: rise calc(0.55s / var(--tempo)) ease-out both var(--play);
}
.burrows .invader::after {
  content: '';
  position: absolute;
  bottom: 0;
  width: 100%;
  height: 10px;
  border-radius: 50%;
  background: radial-gradient(ellipse, var(--color-caps), transparent 70%);
  animation: dust calc(0.8s / var(--tempo)) ease-out both var(--play);
}
.heat {
  position: absolute;
  inset: 0;
  background: linear-gradient(transparent, var(--color-danger));
  animation: heat calc(0.62s / var(--tempo)) ease-in-out infinite alternate var(--play);
}
.nearby {
  --intensity: 0.16;
}
.medium {
  --intensity: 0.65;
  --height: 43%;
}
.low {
  --intensity: 0.32;
  --height: 23%;
}
.flames {
  position: absolute;
  inset: auto 0 0;
  height: var(--height, 68%);
  display: flex;
  filter: drop-shadow(0 0 4px var(--color-warning));
}
.flames span {
  position: relative;
  flex: 1;
  /* Keep the last attacker at the front after a takedown. */
  max-width: 50%;
  transition: flex-grow calc(0.6s / var(--tempo)) ease-in;
}
.flames svg {
  width: 130%;
  height: 100%;
  transform-origin: bottom;
  animation: flame calc(0.48s / var(--tempo)) ease-in-out infinite alternate var(--play);
}
.flames span::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 40%;
  border-radius: 50%;
  background: radial-gradient(ellipse, var(--color-muted-foreground), transparent 70%);
  animation: smoke calc(2s / var(--tempo)) infinite var(--play);
}
.flames span:nth-child(even) svg,
.flames span:nth-child(even)::before {
  animation-delay: -0.37s;
}
.flames span:nth-child(3n) svg,
.flames span:nth-child(3n)::before {
  animation-delay: -1.25s;
}
@keyframes enter {
  from {
    transform: translateX(-130%);
  }
}
@keyframes rise {
  from {
    transform: translateY(120%);
  }
}
@keyframes dust {
  from {
    transform: scale(0.2);
  }
  to {
    transform: translateY(-12px) scale(2);
    opacity: 0;
  }
}
@keyframes menace {
  45% {
    translate: 22% 0;
  }
}
@keyframes struck {
  20% {
    translate: -12% 0;
    filter: brightness(1.65);
  }
}
@keyframes fall {
  to {
    transform: rotate(75deg) translateY(10%);
    opacity: 0;
  }
}
@keyframes heat {
  from {
    opacity: calc(0.35 * var(--intensity, 1));
  }
  to {
    opacity: calc(0.7 * var(--intensity, 1));
  }
}
@keyframes flame {
  from {
    transform: scaleY(0.48) skewX(-8deg);
  }
  to {
    transform: skewX(6deg);
  }
}
@keyframes smoke {
  from {
    opacity: 0.65;
  }
  to {
    transform: translate(30%, -180%) scale(1.5);
    opacity: 0;
  }
}
</style>
