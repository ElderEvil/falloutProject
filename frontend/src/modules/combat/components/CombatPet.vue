<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { petClipSeconds } from '@fallout/rigby2d/pets'
import {
  combatPetHeight,
  flyingPetClip,
  flyingPetHover,
  groundPetScale,
  isFlyingPet,
  isFlyingSpecies,
  vaultPet,
  vaultPetHeight,
  type FlyingPetPhase,
} from '@/modules/pets/models/pet'
import { getStaticImageUrl } from '@/core/utils/image'
import { useFallbackImage } from '@/modules/rooms/composables/useFallbackImage'
import type { components } from '@/core/types/api.generated'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import CombatantMotion from './CombatantMotion.vue'
import {
  combatActorClip,
  hasDamage,
  isMeleeEffect,
  type PlayingCombatAction,
} from '../models/playback'

const props = defineProps<{
  pet: components['schemas']['CombatPet']
  ownerName: string
  facing: 'left' | 'right'
  ownerId?: string
  ownerDown?: boolean
  roomWalk?: boolean
  roomOwnerScale?: number
  arena?: boolean
  incident?: boolean
  action?: PlayingCombatAction | null
  phase?: 'prepare' | 'impact' | null
}>()
const model = computed(() => vaultPet(props.pet))
const species = computed(() => model.value?.species)
const flying = computed(() => isFlyingSpecies(species.value) || isFlyingPet(props.pet))
const label = computed(() => `${props.pet.name}, ${props.ownerName}’s pet`)

const ownerAction = computed(() => {
  const event = props.action
  return event &&
    !event.accelerated &&
    !props.ownerDown &&
    props.ownerId &&
    event.action.actor_id === props.ownerId &&
    hasDamage(event.action)
    ? event
    : undefined
})

const flightPhase = ref<FlyingPetPhase>('ground')
let flightTimer: ReturnType<typeof setTimeout> | undefined
const clearFlightTimer = () => {
  if (flightTimer !== undefined) {
    clearTimeout(flightTimer)
    flightTimer = undefined
  }
}
const clipSeconds = (key: string, fallback: number) =>
  model.value ? petClipSeconds(model.value, key) : fallback
function takeOff() {
  clearFlightTimer()
  if (!flying.value || props.ownerDown || flightPhase.value === 'hover') return
  flightPhase.value = 'takeoff'
  flightTimer = setTimeout(
    () => {
      flightTimer = undefined
      flightPhase.value = flying.value && !props.ownerDown ? 'hover' : 'ground'
    },
    clipSeconds('Walk_To_Fly', 1) * 1000
  )
}
function land() {
  clearFlightTimer()
  if (!flying.value) {
    flightPhase.value = 'ground'
    return
  }
  if (flightPhase.value === 'ground') return
  flightPhase.value = 'landing'
  flightTimer = setTimeout(
    () => {
      flightTimer = undefined
      if (!flying.value || props.ownerDown) flightPhase.value = 'ground'
    },
    clipSeconds('Fly_To_Walk', 34 / 30) * 1000
  )
}
onMounted(() => {
  if (flying.value && !props.ownerDown) takeOff()
})
watch([flying, () => props.ownerDown], ([isFlying, down]) => {
  if (!isFlying) {
    clearFlightTimer()
    flightPhase.value = 'ground'
    return
  }
  if (down) {
    land()
    return
  }
  if (flightPhase.value === 'ground' || flightPhase.value === 'landing') takeOff()
})
onScopeDispose(clearFlightTimer)

const clip = computed(() => {
  const owner = props.ownerId ?? ''
  const isFlying = flying.value
  const phase = flightPhase.value
  const flightClip = isFlying ? flyingPetClip(species.value, phase) : undefined
  const acting = ownerAction.value
  if (acting?.running) return isFlying ? flyingPetClip(species.value, 'hover', true) : 'Run'
  if (acting?.petAttack) return acting.petAttack.clip
  if ((!props.arena && !props.incident) || !props.ownerId) {
    if (!isFlying) return combatActorClip(acting, props.phase, owner, true)
    if (props.ownerDown) return phase === 'landing' ? 'Fly_To_Walk' : 'Stand_Sad'
    if (phase === 'takeoff' || phase === 'landing') return flightClip
    if (acting) return 'Fight_Attack'
    return flightClip ?? 'Walk_Fly'
  }
  if (props.ownerDown) {
    if (isFlying && phase === 'landing') return 'Fly_To_Walk'
    return 'Stand_Sad'
  }
  if (acting) {
    if (props.incident && props.phase === 'prepare') {
      return isFlying ? flyingPetClip(species.value, 'hover', species.value === 'macaw') : 'Run'
    }
    if (props.phase === 'prepare') {
      if (isFlying) return flyingPetClip(species.value, 'hover', species.value === 'macaw')
      return isMeleeEffect(acting.action.effect) ? 'Run' : 'Fight_Stand'
    }
    return 'Fight_Attack'
  }
  if (isFlying && phase === 'takeoff') return 'Walk_To_Fly'
  if (isFlying && phase === 'landing') return 'Fly_To_Walk'
  if (isFlying) return flightClip ?? 'Walk_Fly'
  return model.value?.species === 'drone' ? 'Idle01' : 'Fight_Stand'
})

const petStyle = computed<Record<string, string>>(() => {
  const height = props.incident && species.value ? vaultPetHeight(species.value) : combatPetHeight
  const style: Record<string, string> = { '--pet-height': `${height * 100}%` }
  if (props.roomOwnerScale && species.value) {
    style['--room-pet-height'] = `${vaultPetHeight(species.value) * props.roomOwnerScale * 100}%`
    style['--room-pet-offset'] = props.facing === 'left' ? '35%' : '-35%'
  }
  if (!flying.value) return style
  const drone = species.value === 'drone'
  style['--pet-hover'] = `${flyingPetHover(species.value) * 100}%`
  style['--pet-bob'] = drone ? '1.8%' : '3.2%'
  style['--pet-bank'] = drone ? '1deg' : '2.5deg'
  style['--pet-hover-duration'] = drone ? '2.8s' : '1.4s'
  style['--pet-bank-direction'] = props.facing === 'left' ? '-1' : '1'
  return style
})

const { url, onError } = useFallbackImage(() => [getStaticImageUrl(props.pet.image_url)])
</script>

<template>
  <div
    v-bind="{ 'data-species': model?.species, 'data-flight': flying ? flightPhase : undefined }"
    class="combat-pet pointer-events-none absolute z-10 aspect-[3/2] h-(--pet-height)"
    :style="petStyle"
    :class="[
      { 'room-pet': roomOwnerScale },
      facing === 'left' ? 'right-0' : 'left-0',
      flying ? 'combat-pet--flying' : 'bottom-0',
    ]"
  >
    <CombatantMotion
      :class="{
        'actor-ground-shadow': !flying,
        'origin-bottom scale-(--pet-scale)': arena && model && !flying,
      }"
      :style="
        arena && model && !flying ? { '--pet-scale': groundPetScale(model.species) } : undefined
      "
      :fighter-id="ownerId ?? ''"
      :facing="facing"
      :action="ownerAction"
      :phase="phase"
      companion
    >
      <VaultActor
        v-if="model"
        :model="model"
        :clip="roomWalk ? undefined : clip"
        :facing="facing"
        :label="label"
        variant="fill"
      >
        <img
          v-if="url"
          :src="url"
          :alt="label"
          class="size-full object-contain object-bottom drop-shadow-lg"
          :class="{ '-scale-x-100': facing === 'left' }"
          @error="onError"
        />
        <Icon
          icon="lucide:paw-print"
          v-else
          v-bind="{ role: 'img', 'aria-label': label }"
          class="size-full text-theme-primary/70"
          :class="{ '-scale-x-100': facing === 'left' }"
        />
      </VaultActor>
      <template v-else>
        <img
          v-if="url"
          :src="url"
          :alt="label"
          class="size-full object-contain object-bottom drop-shadow-lg"
          :class="{ '-scale-x-100': facing === 'left' }"
          @error="onError"
        />
        <Icon
          icon="lucide:paw-print"
          v-else
          v-bind="{ role: 'img', 'aria-label': label }"
          class="size-full text-theme-primary/70"
          :class="{ '-scale-x-100': facing === 'left' }"
        />
      </template>
    </CombatantMotion>
  </div>
</template>

<style scoped>
/* The room rig is square and trails its owner. Keep the compact fallback image
   inside the assignment button when motion is disabled or artwork is missing. */
.room-pet:has(canvas[data-pet]:not(.invisible)) {
  height: var(--room-pet-height);
  aspect-ratio: 1;
  translate: var(--room-pet-offset) 0;
}
.combat-pet--flying {
  bottom: var(--pet-hover, 40%);
}
@media (prefers-reduced-motion: no-preference) {
  .combat-pet[data-flight='takeoff'] .combatant-motion,
  .combat-pet[data-flight='hover'] .combatant-motion,
  .combat-pet[data-flight='landing'] .combatant-motion {
    animation: pet-flight-hover var(--pet-hover-duration, 1.6s) ease-in-out infinite alternate;
  }
}
@keyframes pet-flight-hover {
  from {
    transform: translateY(0) rotate(calc(var(--pet-bank, 0deg) * var(--pet-bank-direction, 1) * -1));
  }
  to {
    transform: translateY(calc(var(--pet-bob, 2%) * -1))
      rotate(calc(var(--pet-bank, 0deg) * var(--pet-bank-direction, 1)));
  }
}
</style>
