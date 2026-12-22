<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { Button } from '@/core/components/ui/button'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { isLivingQuarters } from '@/modules/rooms/models/roomParts'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { getTrainingRoomCapacity } from '@/modules/rooms/utils/room'
import type { Relationship } from '../../models/relationship'
import { useRelationshipStore } from '../../stores/relationship'

const props = defineProps<{
  vaultId: string
  pair: Relationship
  first: DwellerShort
  second: DwellerShort
}>()
const emit = defineEmits<{ close: [] }>()
const rooms = useRoomStore()
const { filter } = useDwellerStore()
const relationships = useRelationshipStore()
const toast = useToast()
const selectedId = ref<string | null>(null)
const saving = ref(false)
const loading = ref(true)
const error = ref('')
const members = computed(() => [props.first, props.second])
const choices = computed(() =>
  (rooms.roomsLoadedVaultId === props.vaultId ? rooms.rooms : [])
    .filter(isLivingQuarters)
    .map((room) => {
      const capacity = getTrainingRoomCapacity(room)
      const occupants = filter.allDwellers.filter((d) => d.room_id === room.id)
      const incoming = members.value.filter((d) => !occupants.some((o) => o.id === d.id))
      return { room, free: capacity - occupants.length, incoming }
    })
)
const selected = computed(() =>
  choices.value.find(
    (c) => c.room.id === selectedId.value && c.free >= c.incoming.length && c.incoming.length
  )
)
onMounted(async () => {
  try {
    const [result] = await Promise.all([
      rooms.fetchRooms(props.vaultId, true),
      filter.fetchAllDwellers(props.vaultId, true, true),
    ])
    if (result !== 'loaded') throw new Error('Rooms changed. Reopen the picker.')
    loading.value = false
  } catch (e) {
    error.value = getErrorMessage(e, 'Unable to check room capacity.')
  }
})
async function move() {
  if (!selected.value || saving.value || loading.value) return
  const { vaultId, pair } = props
  error.value = ''
  saving.value = true
  try {
    await relationships.moveTogether(pair.id, selected.value.room.id)
  } catch (e) {
    error.value = getErrorMessage(e, 'Could not move the pair.')
    saving.value = false
    return
  }
  if (rooms.roomsLoadedVaultId !== vaultId) {
    emit('close')
    return
  }
  toast.success('Assigned to Living Quarters')
  emit('close')
  try {
    await Promise.all([
      rooms.refreshDwellerAssignments(vaultId),
      relationships.fetchVaultRelationships(vaultId, { silent: true }),
    ])
  } catch {
    toast.warning('Moved, but the board did not refresh. Reload to see the new state.')
  }
}
</script>
<template>
  <TerminalModal
    open
    title="Move together"
    size="xl"
    max-height="90"
    :show-close="!saving"
    @update:open="!saving && emit('close')"
  >
    <div class="space-y-2 overflow-y-auto overscroll-contain p-4 text-sm compact-modal:text-xs">
      <p v-for="member in members" :key="member.id" class="flex justify-between gap-2">
        <strong>{{ member.first_name }} {{ member.last_name }}</strong>
        <span>{{ rooms.rooms.find((r) => r.id === member.room_id)?.name ?? member.status }}</span>
      </p>
      <p v-if="error" role="alert" class="text-danger">{{ error }}</p>
      <p v-if="loading && !error" role="status">Checking rooms…</p>
      <template v-if="!loading">
        <p v-if="!choices.length">Build Living Quarters first.</p>
        <p v-else class="text-xs font-bold uppercase tracking-wide text-theme-primary/75">
          Living Quarters · Floor / Column
        </p>
        <Button
          v-for="{ room, free, incoming } in choices"
          :key="room.id"
          class="flex h-auto w-full justify-between px-2 py-2 text-xs sm:text-sm"
          :variant="selectedId === room.id ? 'default' : 'outline'"
          :aria-pressed="selectedId === room.id"
          :disabled="saving || free < incoming.length || !incoming.length"
          @click="selectedId = room.id"
        >
          <span>F{{ (room.coordinate_y ?? 0) + 1 }} · C{{ (room.coordinate_x ?? 0) + 1 }}</span>
          <span>{{ free }} free · {{ incoming.length }} needed</span>
        </Button>
        <p v-if="selected" role="status" class="text-xs text-theme-primary/80">
          {{ selected.incoming.map((d) => d.first_name).join(' and ') }} will move. Affinity can
          rise or fall.
        </p>
      </template>
    </div>
    <template #footer>
      <TerminalModalActions
        cancel-label="Cancel"
        :confirm-label="saving ? 'Moving…' : 'Confirm move'"
        :cancel-disabled="saving"
        :confirm-disabled="!selected || saving"
        @cancel="emit('close')"
        @confirm="move"
      />
    </template>
  </TerminalModal>
</template>
