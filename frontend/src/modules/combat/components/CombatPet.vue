<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { isFlyingPet, vaultPet } from '@/modules/pets/models/pet'
import { getStaticImageUrl } from '@/core/utils/image'
import { useFallbackImage } from '@/modules/rooms/composables/useFallbackImage'
import type { components } from '@/core/types/api.generated'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import CombatantMotion from './CombatantMotion.vue'
import { combatActorClip, type PlayingCombatAction } from '../models/playback'

const props = defineProps<{
  pet: components['schemas']['CombatPet']
  ownerName: string
  facing: 'left' | 'right'
  ownerId?: string
  action?: PlayingCombatAction | null
  phase?: 'prepare' | 'impact' | null
}>()
const flying = computed(() => isFlyingPet(props.pet))
const label = computed(() => `${props.pet.name}, ${props.ownerName}’s pet`)
const model = computed(() => vaultPet(props.pet))
const clip = computed(() => combatActorClip(props.action, props.phase, props.ownerId ?? '', true))
const { url, onError } = useFallbackImage(() => [getStaticImageUrl(props.pet.image_url)])
</script>

<template>
  <div
    class="combat-pet pointer-events-none absolute z-10 aspect-[3/2] h-[35%]"
    :class="[facing === 'left' ? 'right-0' : 'left-0', flying ? 'bottom-[40%]' : 'bottom-0']"
  >
    <CombatantMotion
      :class="{ 'actor-ground-shadow': !flying }"
      :fighter-id="ownerId ?? ''"
      :facing="facing"
      :action="action"
      :phase="phase"
      companion
    >
      <VaultActor
        v-if="model"
        :model="model"
        :clip="clip"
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
