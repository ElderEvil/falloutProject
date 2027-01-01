<script setup lang="ts">
import type { QuestRoomScene } from '../models/questRooms'

defineProps<{
  scene: QuestRoomScene | null
  heading: string
  description?: string
}>()
</script>

<template>
  <figure
    v-if="scene"
    class="overflow-hidden rounded-lg border border-theme-primary/30 bg-surface-sunken"
    :aria-label="`${heading} — ${scene.label}`"
  >
    <div class="relative bg-black/50">
      <img
        :src="scene.file"
        :alt="`${scene.label} — ${heading}`"
        :width="scene.width"
        :height="scene.height"
        class="block max-h-64 w-full object-contain short-landscape:max-h-16"
        decoding="async"
      />
    </div>
    <figcaption
      class="border-t border-theme-primary/20 px-3 py-1.5 text-xs text-theme-primary/80 short-landscape:hidden"
    >
      <span class="font-semibold text-theme-primary">{{ heading }}</span>
      <template v-if="description"> · {{ description }}</template>
      · {{ scene.label }}
    </figcaption>
  </figure>
</template>
