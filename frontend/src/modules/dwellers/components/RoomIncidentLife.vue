<script setup lang="ts">
import { computed, inject } from 'vue'
import {
  RAIDER_WEAPONS,
  raiderWeaponKind,
  creatureSeed,
  getCreatureAspect,
  getCreatureImagePath,
  getCreatureModelSizeClass,
  getCreatureRigKey,
  invaderLookFor,
} from '@/core/utils/creatureAssets'
import { getStaticImageUrl } from '@/core/utils/image'
import VaultRoach from './VaultRoach.vue'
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
import {
  creatureAttackClip,
  creatureDeathClip,
  creatureDigClip,
  creatureHitClip,
} from '@/modules/combat/models/creatureMotion'

const props = defineProps<{
  incident: RoomIncident
  side: 'left' | 'right'
  nearby: boolean
  step: number
  defenders?: number
  fallen?: boolean
}>()
const motion = inject(vaultMotion, null)
const creature = computed(() => invaderKeys[props.incident.type])
const burrows = computed(
  () =>
    creature.value === 'radroach' ||
    creature.value === 'mole-rat' ||
    creature.value === 'radscorpion'
)
const invaders = computed(() => {
  const key = creature.value
  if (!key) return []
  const seed = creatureSeed(props.incident.id)
  const rig = getCreatureRigKey(key)
  const pack = Array.from(
    { length: Math.min(3, props.incident.progress?.target || 3) },
    (_, i) => ({
      url: getStaticImageUrl(getCreatureImagePath(key, seed + i)),
      raider: invaderLookFor(key, seed + i),
      creature: rig,
      aspect: rig ? getCreatureAspect(rig) : undefined,
    })
  )
  // The first slot faces the defenders. Keep ranged attackers behind it.
  const ranged = (member: (typeof pack)[number]) =>
    member.raider && raiderWeaponKind(member.raider.variant) !== 'melee' ? 1 : 0
  // The open room lines up three and keeps the back ones; a smaller squad here shows those.
  return pack.sort((a, b) => ranged(a) - ranged(b)).slice(-invaderCount(props.incident.difficulty))
})
const down = computed(() =>
  props.fallen
    ? invaders.value.length
    : invadersDown(props.incident.progress, invaders.value.length)
)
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
const actions = computed(() =>
  invaders.value.map((invader, i) => {
    const base = action(i)
    const rig = invader.creature
    if (!rig) return base
    const seed = creatureSeed(props.incident.id) + i
    if (i < down.value)
      return {
        ...base,
        clip: creatureDigClip(rig, 'in') ?? creatureDeathClip(rig, seed) ?? base.clip,
      }
    if (props.step < 2) return { ...base, clip: creatureDigClip(rig, 'out') ?? base.clip }
    if (base.clip === 'attack')
      return {
        ...base,
        clip: creatureAttackClip(rig, Math.floor(props.step / 4) + i + 1) ?? base.clip,
      }
    if (base.clip === 'hit')
      return { ...base, clip: creatureHitClip(rig, props.step + i) ?? base.clip }
    return base
  })
)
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
        :style="{ '--shift': Math.min(i, down) }"
        :class="[getCreatureModelSizeClass(creature), action(i).clip, { down: i < down }]"
      >
        <div v-if="invader.raider" class="invader-art invader-art--raider h-full">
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
        <VaultRoach
          v-else-if="creature === 'radroach'"
          class="invader-art"
          :biting="action(i).clip === 'attack'"
          :alternate="i % 2 === 1"
        />
        <div
          v-else-if="invader.creature"
          v-bind="{ 'data-creature': creature }"
          class="invader-art invader-art--creature h-full"
          :style="{ aspectRatio: invader.aspect }"
        >
          <VaultActor :model="invader.creature" v-bind="actions[i]" facing="left" variant="fill">
            <img
              :src="invader.url ?? undefined"
              alt=""
              draggable="false"
              class="size-full object-contain object-bottom"
            />
          </VaultActor>
        </div>
        <img
          v-else
          v-bind="{ 'data-creature': creature }"
          class="invader-art"
          :src="invader.url ?? undefined"
          alt=""
          draggable="false"
        />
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
  --scene-actor-height: calc(var(--resident-share) * 100%);
  --floor: 5px;
  --play: running;
}
.paused {
  --play: paused;
}
.right {
  transform: scaleX(-1);
}
.pack {
  width: 45%;
  flex-direction: row-reverse;
  height: 100%;
  display: flex;
  align-items: flex-end;

  animation: enter calc(0.8s / var(--tempo)) ease-out calc(var(--approach, 0s) / var(--tempo)) both
    var(--play);
}
.pack.burrows {
  animation: none;
}
.pack .invader {
  position: relative;
  width: 0;
  flex: 1;
  max-width: 50%;
  translate: calc(var(--shift) * 100%) 0;
  transition: translate calc(0.6s / var(--tempo)) ease-in;
  margin-bottom: var(--floor);
  max-height: calc(100% - var(--floor));
}
.invader-art {
  scale: -1 1;
  position: absolute;
  left: 50%;
  translate: -50% 0;
  max-width: 65cqw;
  transform-origin: bottom;
}
.invader.hit:not(.down) .invader-art {
  animation: struck calc(0.35s / var(--tempo)) ease-out var(--play);
}
.invader.attack:not(.down) .invader-art[data-creature] {
  animation: windup calc(0.24s / var(--tempo)) ease-in-out var(--play);
}
.invader-art[data-creature] {
  bottom: 0;
  max-height: 100%;
  max-width: 125%;
  width: auto;
  object-fit: contain;
  object-position: center bottom;
}
svg.invader-art[data-creature] {
  width: 115%;
}
.invader-art[data-creature='deathclaw'] {
  max-width: 160%;
}
.invader-art[data-creature='mole-rat'] {
  max-width: 140%;
}
.invader:first-child:has(.invader-art[data-creature]) {
  z-index: 1;
}
.invader.attack:has(.invader-art[data-creature]) {
  z-index: 2;
}
.invader.idle .invader-art[data-creature] {
  animation: stalk calc(1.2s / var(--tempo)) ease-in-out infinite alternate var(--play);
}
.invader:nth-child(even).idle .invader-art[data-creature] {
  animation-delay: calc(-0.7s / var(--tempo));
}
.invader.idle .invader-art[data-creature='radroach'] {
  animation-name: skitter;
  animation-duration: calc(0.65s / var(--tempo));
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
.invader-art--creature {
  /* A size container cannot derive its height from the rig canvas. */
  container-type: size;
}
.invader-art--creature :deep(canvas) {
  inset: auto;
  left: 50%;
  bottom: 0;
  width: max(100cqw, 100cqh);
  height: max(100cqw, 100cqh);
  max-width: none;
  max-height: none;
  translate: -50% 0;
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
@keyframes stalk {
  to {
    rotate: 3deg;
  }
}
@keyframes skitter {
  18%,
  36% {
    translate: -45% 0;
  }
  28%,
  50% {
    translate: -52% 0;
  }
}
@keyframes windup {
  75% {
    rotate: -8deg;
    translate: -56% 0;
  }
}
@keyframes struck {
  20% {
    translate: calc(-50% - 12%) 0;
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
