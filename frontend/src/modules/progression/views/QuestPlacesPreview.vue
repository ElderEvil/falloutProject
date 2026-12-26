<script setup lang="ts">
import { QUEST_PLACE_PLATES } from '../models/questPlaces'

const plates = Object.values(QUEST_PLACE_PLATES)
</script>

<template>
  <main class="mx-auto w-full max-w-5xl space-y-5 px-3 py-5 font-mono">
    <header class="space-y-1">
      <p class="text-xs tracking-widest text-theme-primary/70">
        APK QUEST PLACES / ORIGINAL 283×160
      </p>
      <h1 class="text-xl font-bold text-theme-primary">Quest place plates</h1>
      <p class="max-w-3xl text-sm text-theme-primary/70">
        Original transparent place illustrations from the Fallout Shelter APK. Quest cards use these
        only through the explicit authored mapping; unmapped quests keep their existing card and
        category icon.
      </p>
    </header>

    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <figure
        v-for="plate in plates"
        :key="plate.id"
        class="space-y-2 rounded border border-theme-glow bg-surface-sunken p-3"
      >
        <img
          :src="plate.image"
          :alt="plate.alt"
          :width="plate.width"
          :height="plate.height"
          class="mx-auto"
        />
        <figcaption class="space-y-0.5 border-t border-theme-primary/15 pt-2">
          <span class="block text-sm font-semibold text-theme-primary">{{ plate.label }}</span>
          <span class="block text-xs text-theme-primary/60">
            {{ plate.sourceTexture }} · {{ plate.width }}×{{ plate.height }}
          </span>
        </figcaption>
      </figure>
    </div>
  </main>
</template>
