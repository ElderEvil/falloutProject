<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ATLAS_TILES, MAP_UNITS } from '../utils/atlasProjection'

// Fog is drawn as mist, not blocks: the cell mask is padded by one cell (copying the
// world-edge cells outward, so the border does not fade open), scaled up and blurred.
// The blur feathers only the explored edge; markers are gated by the mask itself.
const SCALE = 8
const BLUR_CELLS = 0.6

const props = withDefaults(defineProps<{ explored: Uint8Array; tiles?: number }>(), {
  tiles: ATLAS_TILES,
})

const imageUrl = ref('')

function renderFog(): void {
  const tiles = props.tiles
  if (props.explored.length !== tiles * tiles) {
    imageUrl.value = ''
    return
  }
  const cells = document.createElement('canvas')
  cells.width = tiles
  cells.height = tiles
  const padded = document.createElement('canvas')
  padded.width = padded.height = tiles + 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = (tiles + 2) * SCALE
  const cellCtx = cells.getContext('2d')
  const padCtx = padded.getContext('2d')
  const ctx = canvas.getContext('2d')
  if (cellCtx === null || padCtx === null || ctx === null) {
    imageUrl.value = ''
    return
  }
  cellCtx.fillStyle = getComputedStyle(document.documentElement)
    .getPropertyValue('--color-fog')
    .trim()
  for (let i = 0; i < props.explored.length; i++) {
    if (props.explored[i] === 1) continue
    cellCtx.fillRect(i % tiles, Math.floor(i / tiles), 1, 1)
  }
  // Each edge cell spreads one cell outward; the true mask is drawn last, on top.
  for (const [dx, dy] of [
    [0, 1],
    [2, 1],
    [1, 0],
    [1, 2],
    [0, 0],
    [2, 0],
    [0, 2],
    [2, 2],
    [1, 1],
  ] as const) {
    padCtx.drawImage(cells, dx, dy)
  }
  ctx.imageSmoothingEnabled = true
  ctx.filter = `blur(${SCALE * BLUR_CELLS}px)`
  ctx.drawImage(padded, 0, 0, canvas.width, canvas.height)
  imageUrl.value = canvas.toDataURL()
}

// One padding cell on each side, in map units.
const pad = computed(() => MAP_UNITS / props.tiles)

watch(() => props.explored, renderFog, { immediate: true })
onBeforeUnmount(() => {
  imageUrl.value = ''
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
