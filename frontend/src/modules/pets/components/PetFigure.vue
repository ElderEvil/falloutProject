<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { getStaticImageUrl } from '@/core/utils/image'
import { useFallbackImage } from '@/modules/rooms/composables/useFallbackImage'
import { vaultPet, type Pet } from '../models/pet'

/**
 * Animated pet artwork backed by the shared pet rig. Keeps the static catalog
 * image as the fallback when the pet has no rig, Living Vault is off, or the
 * player prefers reduced motion.
 */
const props = withDefaults(
  defineProps<{
    pet: Pick<Pet, 'name' | 'image_url'>
    clip?: string
    label?: string
  }>(),
  { clip: 'Idle01' }
)

const model = computed(() => vaultPet(props.pet))
const label = computed(() => props.label ?? props.pet.name)
const { url, onError } = useFallbackImage(() => [getStaticImageUrl(props.pet.image_url)])
</script>

<template>
  <div class="relative flex items-center justify-center overflow-hidden">
    <VaultActor :model="model" :clip="clip" :label="label" variant="fill">
      <slot name="fallback">
        <img v-if="url" :src="url" :alt="label" class="size-full object-contain" @error="onError" />
        <Icon
          v-else
          icon="lucide:paw-print"
          class="size-2/3 text-theme-primary/60"
          aria-hidden="true"
        />
      </slot>
    </VaultActor>
  </div>
</template>
