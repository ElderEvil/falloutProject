<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { getStaticImageUrl, normalizeImageUrl } from '@/core/utils/image'
import { applyLegendaryArtPreference } from '../utils/legendaryPortraitArt'
import { useClassicLegendaryPortraits } from '../composables/useClassicLegendaryPortraits'
import { useResidentPortrait } from '../composables/useResidentPortrait'
import type { Dweller, DwellerShort } from '../models/dweller'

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
}

const props = withDefaults(defineProps<Props>(), {
  imageUrl: null,
  thumbnailUrl: null,
  imageClass: '',
  fallbackClass: '',
  fallbackIcon: 'mdi:account',
  preferThumbnail: false,
  zoom: true,
  dead: false,
  objectPosition: undefined,
  scale: 1,
})

const portraitSource = computed(() =>
  props.preferThumbnail
    ? props.thumbnailUrl || props.imageUrl
    : props.imageUrl || props.thumbnailUrl
)
const classicLegendaryPortraits = useClassicLegendaryPortraits()
// The classic/ rewrite runs on the raw static path before URL resolution so the
// resulting path still carries the legendary_dweller_images/ prefix.
const effectivePortraitSource = computed(() =>
  applyLegendaryArtPreference(portraitSource.value, classicLegendaryPortraits.value)
)
// Backend static paths (/static/...) must resolve against the API origin;
// data:, blob:, absolute, and schemeless-host URLs pass through unchanged
// (issue #620). normalizeImageUrl repairs the schemeless-hostname legacy case.
const image = ref<HTMLImageElement | null>(null)
const still = useResidentPortrait(
  image,
  () => props.resident,
  () => effectivePortraitSource.value
)
const portraitUrl = computed(
  () => still.value ?? getStaticImageUrl(normalizeImageUrl(effectivePortraitSource.value)) ?? ''
)

const isThumbnailPreview = computed(
  () => portraitSource.value === props.thumbnailUrl && Boolean(props.thumbnailUrl)
)

// Curated portrait sets follow the same framing contract, so they share the card
// zoom. Legendary art is curated too: leaving it out rendered every legendary
// portrait ~9% smaller than a default dweller (1 / 1.1).
const CURATED_PORTRAIT_PREFIXES = [
  '/static/dweller_images/',
  '/static/dweller_thumbnails/',
  '/static/legendary_dweller_images/',
] as const

// Only the default sets are guaranteed to use the 1:2, 150x300 canvas, so only
// they may reserve that intrinsic size before the image loads.
const STANDARD_PORTRAIT_PREFIXES = [
  '/static/dweller_images/',
  '/static/dweller_thumbnails/',
] as const

// Non-humanoid companion art (docs/features/DWELLER_TEMPLATES.md §7) keeps its
// own framing: no human card zoom and the whole subject stays visible.
const NON_HUMANOID_PORTRAIT_FILES = ['/FOS_Dw_Snip_Snip.png'] as const

const isCuratedPortrait = computed(() => {
  const source = effectivePortraitSource.value
  return Boolean(source) && CURATED_PORTRAIT_PREFIXES.some((prefix) => source!.startsWith(prefix))
})

const isStandardPortrait = computed(() => {
  const source = effectivePortraitSource.value
  return Boolean(source) && STANDARD_PORTRAIT_PREFIXES.some((prefix) => source!.startsWith(prefix))
})

const isNonHumanoidPortrait = computed(() => {
  const source = effectivePortraitSource.value
  return Boolean(source) && NON_HUMANOID_PORTRAIT_FILES.some((suffix) => source!.endsWith(suffix))
})

const fitFigure = computed(() => props.fullFigure || isNonHumanoidPortrait.value)
const usesCuratedZoom = computed(() => isCuratedPortrait.value && !fitFigure.value)

const clipClass = computed(() => {
  if (
    /(^|\s)(avatar-image|thumbnail-image|header-avatar-image|size-full)(\s|$)/.test(
      props.imageClass
    ) ||
    props.imageClass.includes('h-full')
  ) {
    return 'portrait-clip-all'
  }
  if (props.imageClass.includes('w-full')) {
    return 'portrait-clip-wide'
  }
  return 'portrait-clip'
})

const imageStyle = computed(() => ({
  objectPosition:
    props.objectPosition ??
    (fitFigure.value ? 'center bottom' : isThumbnailPreview.value ? 'center top' : undefined),
  objectFit: fitFigure.value ? ('contain' as const) : undefined,
  '--portrait-scale': String(props.scale),
  transformOrigin: props.scale > 1 ? 'center top' : undefined,
}))

const hasImageError = ref(false)

watch(portraitUrl, () => {
  hasImageError.value = false
})
</script>

<template>
  <span v-if="portraitUrl && !hasImageError" :class="clipClass">
    <img
      ref="image"
      :src="portraitUrl"
      :alt="alt"
      :width="isStandardPortrait ? 150 : undefined"
      :height="isStandardPortrait ? 300 : undefined"
      :class="[
        'portrait-clip-image',
        imageClass,
        {
          'default-portrait-zoom':
            usesCuratedZoom &&
            zoom &&
            (!still || (isThumbnailPreview && objectPosition !== 'center bottom')),
          'dead-portrait-image': dead,
        },
      ]"
      :style="imageStyle"
      @error="hasImageError = true"
    />
  </span>
  <slot v-else-if="$slots.fallback" name="fallback" />
  <span v-else role="img" :aria-label="alt" class="portrait-fallback">
    <Icon :icon="fallbackIcon" :ariaHidden="true" :class="fallbackClass" />
  </span>
</template>

<style scoped>
.portrait-clip {
  display: inline-block;
  overflow: hidden;
  vertical-align: middle;
}

/* The caller sizes the fallback icon (e.g. size-10). In a container that can shrink
   below that size -- an incident responder cell in a large roster -- the frame must
   shrink with it instead of bleeding into the neighbouring fighter. */
.portrait-fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  min-width: 0;
}

.portrait-fallback :deep(svg) {
  max-width: 100%;
  height: auto;
}

.portrait-clip-wide {
  display: block;
  width: 100%;
  overflow: hidden;
}

.portrait-clip-all {
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.portrait-clip-image {
  display: block;
  transform: scale(var(--portrait-scale, 1));
  transform-origin: center bottom;
}

.portrait-clip-image.default-portrait-zoom {
  transform: scale(calc(var(--portrait-scale, 1) * 1.1));
  transform-origin: top center;
}

.dead-portrait-image {
  filter: grayscale(1) brightness(0.4) contrast(1.25);
  opacity: 0.6;
}
</style>
