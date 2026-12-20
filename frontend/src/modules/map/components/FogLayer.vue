<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ATLAS_TILES, MAP_UNITS } from '../utils/atlasProjection'
import { paddedFog, sameExploredMask } from '../utils/fog'

// Fog is drawn as mist, not blocks: the cell mask is padded by one cell (copying the
// world-edge cells outward, so the border does not fade open), scaled up and blurred.
// The blur feathers only the explored edge; markers are gated by the mask itself.
const SCALE = 8
const BLUR_CELLS = 0.6

const props = withDefaults(defineProps<{ explored: Uint8Array; tiles?: number }>(), {
  tiles: ATLAS_TILES,
})

const imageUrl = ref('')
// The store keeps the mask identity stable across unchanged polls; this guard
// also protects direct prop updates with a fresh array carrying the same bytes.
let renderedMask: Uint8Array | null = null
let renderedTiles = 0

function renderFog(): void {
  const tiles = props.tiles
  if (props.explored.length !== tiles * tiles) {
    imageUrl.value = ''
    renderedMask = null
    renderedTiles = tiles
    return
  }
  // --color-fog is a static token; if it becomes themeable, include it in the cache key.
  if (renderedMask && renderedTiles === tiles && sameExploredMask(renderedMask, props.explored)) {
    return
  }
  renderedMask = null
  const padded = document.createElement('canvas')
  padded.width = padded.height = tiles + 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = (tiles + 2) * SCALE
  const padCtx = padded.getContext('2d')
  const ctx = canvas.getContext('2d')
  if (padCtx === null || ctx === null) {
    imageUrl.value = ''
    return
  }
  padCtx.fillStyle = getComputedStyle(document.documentElement)
    .getPropertyValue('--color-fog')
    .trim()
  paddedFog(props.explored, tiles).forEach((fogged, i) => {
    if (fogged) padCtx.fillRect(i % (tiles + 2), Math.floor(i / (tiles + 2)), 1, 1)
  })
  ctx.imageSmoothingEnabled = true
  ctx.filter = `blur(${SCALE * BLUR_CELLS}px)`
  ctx.drawImage(padded, 0, 0, canvas.width, canvas.height)
  imageUrl.value = canvas.toDataURL()
  // Cache only after a successful draw, so a missing 2D context can retry.
  renderedMask = props.explored.slice()
  renderedTiles = tiles
}

// One padding cell on each side, in map units.
const pad = computed(() => MAP_UNITS / props.tiles)

watch([() => props.explored, () => props.tiles], renderFog, { immediate: true })
onBeforeUnmount(() => {
  imageUrl.value = ''
  renderedMask = null
})
</script>

<template>
  <image
    v-if="imageUrl"
    :href="imageUrl"
    :x="-pad"
    :y="-pad"
    :width="MAP_UNITS + 2 * pad"
    :height="MAP_UNITS + 2 * pad"
    preserveAspectRatio="none"
    class="atlas-fog"
    aria-hidden="true"
  />
</template>

<style scoped>
.atlas-fog {
  image-rendering: auto;
}
</style>
