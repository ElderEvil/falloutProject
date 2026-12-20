<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useMapStore } from '../stores/map'
import {
  ATLAS_TERRAIN_ORDER,
  ATLAS_TERRAIN_VAR,
  MAP_UNITS,
  registryToWire,
  shadeRelief,
  riverRibbon,
} from '../utils/atlasProjection'
import type { TerrainType } from '../models/terrain'

const store = useMapStore()
const imageUrl = ref('')

// Illustrated plates, painted from a world's biome guide and checked against it by
// scripts/world_plate.py, ship as plate-<snapshot checksum>.webp. A plate only ever
// stands for the exact world it was checked against; any other world, or a plate that
// fails to load, gets the procedural terrain below.
const PLATES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('@/assets/map/plate-*.webp', {
      eager: true,
      query: '?url',
      import: 'default',
    })
  ).map(([path, url]) => [path.slice(path.lastIndexOf('plate-') + 6, -5), url])
)
const plateFailed = ref(false)
const plateUrl = computed(() => {
  const checksum = store.worldSnapshot?.snapshot_checksum
  return checksum && !plateFailed.value ? PLATES[checksum] : undefined
})

// Backend-owned terrain: renders the persisted snapshot verbatim. No local
// generation, no fallback geography — a missing snapshot renders nothing rather
// than a second, divergent world. AtlasRoads renders the same snapshot's optional
// backend-generated road layer separately, beneath the shared fog.
//
// Terrain is categorical, so it is first painted 1px-per-cell, then bilinearly
// upscaled to blend differing biomes across their boundary, then given a
// deterministic per-pixel dither so flat regions do not band. Both steps are
// pure functions of the snapshot (no Math.random), so a given world renders
// identically every time.
const SUPERSAMPLE = 4

const DITHER_RANGE = 3

function noise(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263) ^ seed
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h & 0xff) / 127.5 - 1
}

// The recipe fingerprint includes the world seed and is independent of the road layer.
// Smooth two coarse noise grids once, keeping the wash anchored to the plate during zoom.
// Soft light treats mid-grey as neutral. Vary brightness and rust/ochre bias independently.
const patches = computed(() => {
  const world = store.worldSnapshot
  if (!plateUrl.value || !world) return ''
  const seed = Number.parseInt(world.recipe_fingerprint.slice(0, 8), 16)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.imageSmoothingQuality = 'high'
  const grid = document.createElement('canvas')
  const brush = grid.getContext('2d')
  if (!brush) return ''
  for (const size of [16, 37]) {
    grid.width = grid.height = size
    const pixels = brush.createImageData(size, size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const light = 128 + 55 * noise(x, y, seed ^ size)
        const tint = 95 * noise(x, y, ~seed ^ size)
        pixels.data.set([light + tint * 0.35, light - tint, light - 25, 255], (y * size + x) * 4)
      }
    }
    brush.putImageData(pixels, 0, 0)
    ctx.drawImage(grid, 0, 0, canvas.width, canvas.height)
    ctx.globalAlpha = 0.35
  }
  // Feather the wash at wasteland edges so neighbouring biomes keep their painted colours.
  const { width, height, terrain } = world
  grid.width = width
  grid.height = height
  terrain.forEach((biome, i) => {
    if (biome === 'wasteland') brush.fillRect(i % width, Math.floor(i / width), 1, 1)
  })
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(grid, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL()
})

function resolveTerrainColors(): Record<TerrainType, string> {
  const styles = getComputedStyle(document.documentElement)
  const colors = {} as Record<TerrainType, string>
  for (const terrain of ATLAS_TERRAIN_ORDER) {
    colors[terrain] = styles.getPropertyValue(ATLAS_TERRAIN_VAR[terrain]).trim() || '#000000'
  }
  return colors
}

function renderTerrain(): void {
  const snapshot = store.worldSnapshot
  if (snapshot === null || plateUrl.value) {
    imageUrl.value = ''
    return
  }
  const { width, height } = snapshot
  const cells = document.createElement('canvas')
  cells.width = width
  cells.height = height
  const cellCtx = cells.getContext('2d')
  if (cellCtx === null) {
    imageUrl.value = ''
    return
  }
  const colors = resolveTerrainColors()
  for (let i = 0; i < snapshot.terrain.length; i++) {
    cellCtx.fillStyle = colors[snapshot.terrain[i] as TerrainType] ?? '#000000'
    cellCtx.fillRect(i % width, Math.floor(i / width), 1, 1)
  }
  if (snapshot.elevation?.length === width * height) {
    const cellImage = cellCtx.getImageData(0, 0, width, height)
    shadeRelief(cellImage.data, snapshot.elevation, width, height)
    cellCtx.putImageData(cellImage, 0, 0)
  }

  const canvas = document.createElement('canvas')
  canvas.width = width * SUPERSAMPLE
  canvas.height = height * SUPERSAMPLE
  const ctx = canvas.getContext('2d')
  if (ctx === null) {
    imageUrl.value = ''
    return
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cells, 0, 0, canvas.width, canvas.height)

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const data = image.data
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const idx = (y * canvas.width + x) * 4
      const d = noise(x, y) * DITHER_RANGE
      data[idx] = Math.max(0, Math.min(255, data[idx] + d))
      data[idx + 1] = Math.max(0, Math.min(255, data[idx + 1] + d))
      data[idx + 2] = Math.max(0, Math.min(255, data[idx + 2] + d))
    }
  }
  ctx.putImageData(image, 0, 0)
  imageUrl.value = canvas.toDataURL()
}

watch([() => store.worldSnapshot, plateUrl], renderTerrain, { immediate: true })

/** World v2's rivers: fordable ribbons over the land, widening downstream. A plate paints its own. */
const rivers = computed(() =>
  (plateUrl.value ? [] : (store.worldSnapshot?.river_courses ?? [])).map(({ points, widths }) =>
    riverRibbon(
      points.map(([x, y]) => [registryToWire(x), registryToWire(y)]),
      widths.map(registryToWire)
    )
  )
)
onBeforeUnmount(() => {
  imageUrl.value = ''
})
</script>

<template>
  <g class="atlas-terrain isolate" aria-hidden="true">
    <image
      v-if="plateUrl"
      :href="plateUrl"
      x="0"
      y="0"
      :width="MAP_UNITS"
      :height="MAP_UNITS"
      preserveAspectRatio="none"
      class="atlas-image atlas-plate"
      @error="plateFailed = true"
    />
    <image
      v-else-if="imageUrl"
      :href="imageUrl"
      x="0"
      y="0"
      :width="MAP_UNITS"
      :height="MAP_UNITS"
      preserveAspectRatio="none"
      class="atlas-image"
    />
    <image
      v-if="patches"
      :href="patches"
      :width="MAP_UNITS"
      :height="MAP_UNITS"
      class="atlas-patches mix-blend-soft-light opacity-60"
    />
    <path v-for="(d, i) in rivers" :key="i" :d="d" class="atlas-river fill-terrain-river" />
  </g>
</template>

<style scoped>
.atlas-terrain {
  opacity: 1;
}

.atlas-river {
  opacity: 0.9;
}

.atlas-image {
  /* Blend, don't pixelate: the canvas is pre-dithered and upscaled, so browser
     scaling should interpolate rather than snap to hard cell edges. */
  image-rendering: auto;
}
</style>
