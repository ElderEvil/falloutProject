<script setup lang="ts">
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { roomMotionBox, type RoomSceneMotion } from '../models/roomScenes'

const props = defineProps<{
  motion: RoomSceneMotion | null
  aspect: number
}>()

const frame = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(frame)
// Props move with the residents: the Living vault setting, which also yields to reduced motion.
const { livingVault } = useVisualEffects()
const active = computed(() => !!props.motion && livingVault.value)

const imageStyle = computed(() => {
  const motion = props.motion
  if (!motion) return undefined
  const box = roomMotionBox(motion, props.aspect, width.value, height.value)
  if (!box) return undefined
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  }
})
</script>

<template>
  <div v-if="active" ref="frame" class="room-scene-motion" aria-hidden="true">
    <img
      :src="motion!.file"
      :style="imageStyle"
      class="room-scene-motion-image"
      alt=""
      decoding="async"
    />
  </div>
</template>

<style scoped>
.room-scene-motion {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
}

.room-scene-motion-image {
  position: absolute;
  display: block;
  max-width: none;
  -webkit-user-drag: none;
}
</style>
