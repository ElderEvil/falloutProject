<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DwellerShort } from '../models/dweller'
import { VAULT_ENTRANCE } from '../composables/useDwellerTravel'
import RoomDwellers from './RoomDwellers.vue'

/** The ground outside the vault door, where residents without a room wait. */
const props = withDefaults(defineProps<{ waiting: DwellerShort[]; limit?: number }>(), { limit: 5 })
const emit = defineEmits<{ more: []; drop: [event: DragEvent] }>()

const shown = computed(() =>
  props.waiting.slice(0, props.limit).map((d) => ({ ...d, room_id: VAULT_ENTRANCE }))
)
const hidden = computed(() => props.waiting.length - shown.value.length)
const over = ref(false)
function drop(event: DragEvent) {
  over.value = false
  emit('drop', event)
}
</script>

<template>
  <section
    v-bind="{ 'data-vault-entrance': '' }"
    aria-label="Vault entrance"
    class="@container relative overflow-hidden"
    :class="{ 'ring-2 ring-inset ring-theme-primary': over }"
    @dragover.prevent="over = true"
    @dragleave="over = false"
    @drop.prevent="drop"
  >
    <img
      src="/assets/room-scenes/entrance.webp"
      alt=""
      class="absolute inset-0 size-full object-cover opacity-80"
    />
    <RoomDwellers :room-id="VAULT_ENTRANCE" :residents="shown" />
    <button
      v-if="waiting.length"
      type="button"
      class="absolute top-1 left-1 z-4 rounded border border-theme-glow bg-surface-sunken/85 px-1.5 py-0.5 text-xs text-theme-primary hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-theme-primary"
      @click.stop="emit('more')"
    >
      {{ waiting.length }} waiting<span v-if="hidden" class="font-bold"> · +{{ hidden }}</span>
    </button>
  </section>
</template>

<style scoped>
/* A queue stands shoulder to shoulder at the height people have indoors, instead of shrinking to fit. */
section :deep(.dweller-avatar.dweller-avatar--figure) {
  --fitted-height: var(--adult-height);
  margin-inline: -5px;
}
</style>
