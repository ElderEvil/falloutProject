<script setup lang="ts">
import { computed } from 'vue'
import { residentWeapon } from '@/modules/combat/models/playback'
import DwellerPortrait from './DwellerPortrait.vue'
import VaultActor from './VaultActor.vue'
import { dwellerRigModel, type RigAppearance } from '../models/dwellerRig'
import type { Dweller, DwellerShort } from '../models/dweller'

/**
 * Animated full-figure portrait for surfaces with room to read a standing
 * explorer. Small rows should keep using DwellerPortrait directly. The
 * renderer's static portrait remains the fallback while Living Vault is off,
 * reduced motion is requested, or WebGL is unavailable.
 */
interface Props {
  resident?: Dweller | DwellerShort | null
  imageUrl?: string | null
  thumbnailUrl?: string | null
  alt: string
  imageClass?: string
  fallbackClass?: string
  fallbackIcon?: string
  preferThumbnail?: boolean
  fullFigure?: boolean
  zoom?: boolean
  dead?: boolean
  objectPosition?: string
  scale?: number
  clip?: string
  facing?: 'left' | 'right'
  label?: string
}

const props = withDefaults(defineProps<Props>(), {
  resident: null,
  imageUrl: null,
  thumbnailUrl: null,
  imageClass: '',
  fallbackClass: '',
  fallbackIcon: 'mdi:account',
  preferThumbnail: false,
  fullFigure: false,
  zoom: true,
  dead: false,
  objectPosition: undefined,
  scale: 1,
  clip: undefined,
  facing: undefined,
  label: undefined,
})

const isDead = computed(() => props.dead || props.resident?.status === 'dead')
const model = computed(() =>
  props.resident?.id && !isDead.value ? dwellerRigModel(props.resident) : undefined
)
const appearance = computed<RigAppearance | null | undefined>(() => {
  const attrs = props.resident?.visual_attributes
  return attrs ? (attrs as RigAppearance) : undefined
})
const outfit = computed(() => {
  const resident = props.resident
  if (!resident) return null
  if ('outfit' in resident && resident.outfit && typeof resident.outfit === 'object')
    return 'name' in resident.outfit ? (resident.outfit.name ?? null) : null
  if ('outfit_name' in resident && resident.outfit_name) return resident.outfit_name
  return null
})
const pregnant = computed(() =>
  Boolean(props.resident && 'is_pregnant' in props.resident && props.resident.is_pregnant)
)
const fallbackImageUrl = computed(() => {
  const resident = props.resident
  const residentImage = resident && 'image_url' in resident ? (resident.image_url ?? null) : null
  return props.imageUrl ?? residentImage
})
const fallbackThumbnailUrl = computed(
  () => props.thumbnailUrl ?? props.resident?.thumbnail_url ?? null
)
const portraitUrl = computed(() => fallbackThumbnailUrl.value ?? fallbackImageUrl.value)
</script>

<template>
  <!-- Leave muzzle room in square portraits. Travel copies keep their centered foot anchor. -->
  <div
    class="relative flex items-end justify-center"
    :class="{
      '[&>canvas[data-weapon]]:left-3/8': !fullFigure && facing !== 'left',
      '[&>canvas[data-weapon]]:left-5/8': !fullFigure && facing === 'left',
    }"
  >
    <VaultActor
      :model="model"
      :portrait-url="portraitUrl"
      :appearance="appearance"
      :outfit="outfit"
      :weapon="residentWeapon(resident)"
      :pregnant="pregnant"
      :happiness="resident?.happiness"
      :clip="clip"
      :facing="facing"
      :label="label"
      variant="fill"
    >
      <DwellerPortrait
        :resident="resident"
        :image-url="fallbackImageUrl"
        :thumbnail-url="fallbackThumbnailUrl"
        :alt="alt"
        :image-class="imageClass"
        :fallback-class="fallbackClass"
        :fallback-icon="fallbackIcon"
        :prefer-thumbnail="preferThumbnail"
        :full-figure="fullFigure"
        :zoom="zoom"
        :dead="isDead"
        :object-position="objectPosition"
        :scale="scale"
      />
    </VaultActor>
  </div>
</template>
