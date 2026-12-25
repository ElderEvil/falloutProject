<script setup lang="ts">
import doors from '../models/elevatorDoors.json'

defineProps<{ label?: string }>()
defineEmits<{ error: [] }>()
</script>

<template>
  <!-- One frame of the door clip shows at a time. A lift ride steps the strip through the rest. -->
  <div class="relative size-full overflow-hidden bg-surface-sunken">
    <div class="shaft-frame">
      <img
        :src="doors.strip"
        :alt="label ?? ''"
        class="h-full max-w-none"
        v-bind="{ 'data-elevator-doors': '' }"
        draggable="false"
        decoding="async"
        @error="$emit('error')"
      />
    </div>
  </div>
</template>

<style scoped>
.shaft-frame {
  position: absolute;
  inset-block: 0;
  left: 50%;
  min-width: 100%;
  aspect-ratio: 178 / 344;
  overflow: hidden;
  translate: -50% 0;
}

.shaft-frame img {
  width: calc(100% * v-bind('doors.frames'));
}
</style>
