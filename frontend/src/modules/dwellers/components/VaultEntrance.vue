<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { Button } from '@/core/components/ui/button'
import type { DwellerShort } from '../models/dweller'
import type { RoomIncident } from '../models/roomIncident'
import { VAULT_ENTRANCE, vaultMotion } from '../composables/useDwellerTravel'
import RoomDwellers from './RoomDwellers.vue'
import RoomIncidentLife from './RoomIncidentLife.vue'

/** The ground outside the vault door, where residents without a room wait. */
const props = withDefaults(
  defineProps<{
    waiting: DwellerShort[]
    limit?: number
    raid?: RoomIncident
    /** Seconds the vault door still keeps the raid out here. */
    holdSeconds?: number
  }>(),
  { limit: 5, raid: undefined, holdSeconds: 0 }
)
const emit = defineEmits<{ more: []; place: []; drop: [event: DragEvent] }>()

const shown = computed(() =>
  props.waiting.slice(0, props.limit).map((d) => ({ ...d, room_id: VAULT_ENTRANCE }))
)
// A raid the door has held bursts in from the threshold; any other runs straight through.
const heldId = ref<string>()
watch(
  () => props.holdSeconds > 0 && props.raid?.id,
  (id) => {
    if (id) heldId.value = id
  },
  { immediate: true }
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
      :class="{ held: heldId === raid.id, holding: holdSeconds > 0 }"
      :incident="raid"
      side="left"
      :nearby="false"
      :step="holdSeconds > 0 ? 7 + (holdSeconds % 2) : 0"
    />
    <RoomDwellers :room-id="VAULT_ENTRANCE" :residents="shown" />
    <Button
      v-if="waiting.length"
      variant="outline"
      size="xs"
      class="absolute top-1 left-1 z-4 h-auto bg-surface-sunken/85 px-1 py-0.5 text-[10px]"
      @click.stop="emit('more')"
    >
      {{ waiting.length }} waiting
    </Button>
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
/* An upgraded door stops them at the threshold until it gives way. */
.raid.held :deep(.pack) {
  animation-name: burst-in;
}
.raid.held.holding :deep(.pack) {
  animation-name: run-up;
}
.raid.holding + :deep(.room-dwellers) {
  transform-origin: bottom;
  transform: scale(0.88);
  filter: brightness(0.55);
}
/* The queue shrinks back into the shade while they pass. */
.raid:not(.held) + :deep(.room-dwellers) {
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
@keyframes run-up {
  from {
    transform: translateX(-130%);
  }
  to {
    transform: translateX(118%);
  }
}
@keyframes burst-in {
  from {
    transform: translateX(118%);
  }
  to {
    transform: translateX(330%);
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
