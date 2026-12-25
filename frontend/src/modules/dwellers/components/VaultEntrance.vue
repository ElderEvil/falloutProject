<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import type { DwellerShort } from '../models/dweller'
import type { RoomIncident } from '../models/roomIncident'
import { VAULT_ENTRANCE, vaultMotion } from '../composables/useDwellerTravel'
import RoomDwellers from './RoomDwellers.vue'
import RoomIncidentLife from './RoomIncidentLife.vue'

/** The ground outside the vault door, where residents without a room wait. */
const props = withDefaults(
  defineProps<{ waiting: DwellerShort[]; limit?: number; raid?: RoomIncident }>(),
  { limit: 5 }
)
const emit = defineEmits<{ more: []; place: []; drop: [event: DragEvent] }>()

const shown = computed(() =>
  props.waiting.slice(0, props.limit).map((d) => ({ ...d, room_id: VAULT_ENTRANCE }))
)
const over = ref(false)
const motion = inject(vaultMotion, null)
function drop(event: DragEvent) {
  over.value = false
  emit('drop', event)
}
</script>

<template>
  <section
    v-bind="{ 'data-vault-entrance': '' }"
    aria-label="Vault entrance"
    :style="{
      '--tempo': String(motion?.speed.value ?? 1),
      '--play': motion?.paused.value ? 'paused' : 'running',
    }"
    class="@container relative flex min-w-0 flex-col justify-end overflow-hidden"
    :class="{ 'ring-2 ring-inset ring-theme-primary': over }"
    @click="emit('place')"
    @dragover.prevent="over = true"
    @dragleave="over = false"
    @drop.prevent="drop"
  >
    <img
      src="/assets/room-scenes/entrance.webp"
      alt=""
      class="absolute inset-0 size-full object-cover opacity-80"
    />
    <RoomIncidentLife
      v-if="raid"
      :key="raid.id"
      class="raid z-4"
      :incident="raid"
      side="left"
      :nearby="false"
      :step="0"
    />
    <RoomDwellers :room-id="VAULT_ENTRANCE" :residents="shown" />
    <button
      v-if="waiting.length"
      type="button"
      class="absolute top-1 left-1 z-4 rounded border border-theme-glow bg-surface-sunken/85 px-1 py-0.5 text-[10px] whitespace-nowrap text-theme-primary hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-theme-primary"
      @click.stop="emit('more')"
    >
      {{ waiting.length }} waiting
    </button>
  </section>
</template>

<style scoped>
/* A queue stands shoulder to shoulder at the height people have indoors, instead of shrinking to fit. */
section :deep(.dweller-avatar.dweller-avatar--figure) {
  --fitted-height: var(--adult-height);
  margin-inline: -5px;
}
/* Door attackers run straight past the queue; the vault door room picks them up. */
.raid {
  --adult-height: calc(var(--resident-share) * 100%);
}
.raid :deep(.pack) {
  animation: run-past calc(0.8s / var(--tempo)) linear both var(--play);
}
/* The queue shrinks back into the shade while they pass. */
.raid + :deep(.room-dwellers) {
  transform-origin: bottom;
  animation: shrink-back calc(1.1s / var(--tempo)) ease-in-out var(--play);
}
@keyframes shrink-back {
  20%,
  70% {
    transform: scale(0.88);
    filter: brightness(0.4);
  }
}
@keyframes run-past {
  from {
    transform: translateX(-130%);
  }
  to {
    transform: translateX(330%);
  }
}
</style>
