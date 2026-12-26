<script setup lang="ts">
import { isOverlayBlocking } from '@/core/composables/useBlockingOverlay'
import { notifyErrorOnce } from '@/core/utils/errorHandler'

import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { useRoomStore } from '../stores/room'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useDoorHold } from '@/modules/combat/composables/useDoorHold'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useExitRequestStore } from '@/modules/dwellers/stores/exitRequests'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import { useDwellerTravel } from '@/modules/dwellers/composables/useDwellerTravel'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { eligibleDwellers, exclusionReason } from '@/modules/dwellers/models/eligibility'
import { cameThroughDoor } from '@/modules/dwellers/models/roomIncident'
import VaultEntrance from '@/modules/dwellers/components/VaultEntrance.vue'
import { ENTRANCE_UNITS } from '../models/grid'
import { useTrainingStore } from '@/modules/progression/stores/training'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { useRoomInteractions } from '../composables/useRoomInteractions'
import { useHoverPreview } from '../composables/useHoverPreview'
import { useRoomRendering } from '@/core/composables/useRoomRendering'
import { useToast } from '@/core/composables/useToast'
import ComponentLoader from '@/core/components/common/ComponentLoader.vue'
import { Button } from '@/core/components/ui/button'
import { useDwellerTapMove } from '@/modules/dwellers/composables/useDwellerTapMove'
import { TooltipProvider } from '@/core/components/ui/tooltip'
import { Icon } from '@iconify/vue/offline'
import type { Incident } from '@/modules/combat/models/incident'
import type { OverseerBriefingData } from '@/modules/vault/models/overseerBriefing'
import type { Room } from '../models/room'
import {
  getTrainingRoomCapacity,
  isLevelBuildable,
  isRoomAtRowEnd,
} from '@/modules/rooms/utils/room'
import { ADULT_AGE_GROUPS } from '@/modules/dwellers/models/dweller'
import RoomGridCell from './RoomGridCell.vue'
import { findProductionRoom, isBarbershop } from '../models/roomParts'

// Lazy load heavy modal
const RoomDetailModal = defineAsyncComponent({
  loader: () => import('./RoomDetailModal.vue'),
  loadingComponent: ComponentLoader,
  delay: 200,
  timeout: 10000,
})

interface Props {
  incidents?: Incident[]
  highlightedRoomId?: string | null
  openRoomId?: string | null
  overseerBriefing?: OverseerBriefingData
  overseerAttentionCount?: number
  petitionCaseCount?: number
}

const { incidents, highlightedRoomId, openRoomId, overseerBriefing, overseerAttentionCount } =
  defineProps<Props>()

const emit = defineEmits<{
  roomOpened: []
  reviewIncidents: []
  showWaiting: []
}>()

const route = useRoute()
const roomStore = useRoomStore()
const authStore = useAuthStore()
const vaultStore = useVaultStore()
const { filter: dwellerStore, management: dwellerManagementStore } = useDwellerStore()
const roster = useVaultRoster()
const incidentStore = useIncidentStore()
// Living vault prototype: a dweller who changes rooms walks there (off unless enabled in Preferences).
const { livingVault, livingVaultPace } = useVisualEffects()
const vaultPaused = computed(() => vaultStore.gameState?.is_paused ?? false)
const { grantedExitId, requests: exitRequests } = storeToRefs(useExitRequestStore())
const leavingIds = computed(() => new Set(exitRequests.value.map((request) => request.dweller_id)))
const waiting = computed(
  () => eligibleDwellers(roster.value, { feature: 'roster-assignment' }).candidates
)
const waitingIds = computed(() => new Set(waiting.value.map((dweller) => dweller.id)))
// Attackers cross the entrance on their way to the vault door.
const doorRaid = computed(() => incidents?.find((i) => i.status === 'active' && cameThroughDoor(i)))
const doorHold = useDoorHold(() => doorRaid.value)
useDwellerTravel(roster, livingVault, {
  waitingIds,
  speed: livingVaultPace,
  paused: vaultPaused,
  grantedExitId,
  leavingIds,
  revertedMoves: dwellerManagementStore.revertedMoves,
})
const trainingStore = useTrainingStore()
const toast = useToast()
const { selected: selectedDweller, clear: clearSelection } = useDwellerTapMove()
const rooms = computed(() => (Array.isArray(roomStore.rooms) ? roomStore.rooms : []))

// Picking from the tray leaves the page above the rooms on a landscape phone. Bring the
// grid (and its "tap a room" banner) under the thumb; a pick made inside a room already
// has the grid on screen and keeps its scroll position.
const isCompactViewport = useMediaQuery('(max-height: 620px), (pointer: coarse)')
const gridContainer = ref<HTMLElement | null>(null)

watch(selectedDweller, async (dweller) => {
  if (!dweller || dweller.currentRoomId || !isCompactViewport.value) return
  await nextTick()
  gridContainer.value?.scrollIntoView({
    behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'start',
  })
})

const powerRoomId = computed(() => findProductionRoom(rooms.value, 'power')?.id ?? null)
const vaultId = computed(() => (route?.params.id as string) ?? '')

// Power outage logic
const isPowerOutage = computed(() => {
  return (vaultStore.activeVault?.power ?? 1) <= 0
})

const {
  selectedRoomId,
  toggleRoomSelection,
  destroyRoom,
  destroyTitle,
  showDestroyConfirmation,
  confirmDestroy,
  cancelDestroy,
} = useRoomInteractions()
const {
  hoverPosition,
  handleHover,
  clearHover,
  previewCells,
  isValidPlacement,
  isValidPlacementAt,
} = useHoverPreview()
const { showRoomImages } = useRoomRendering()

// Room detail modal state
const showDetailModal = ref(false)
const detailRoomId = ref<string | null>(null)
const selectedRoomForDetail = computed(
  () => rooms.value.find((room) => room.id === detailRoomId.value) ?? null
)

// Grid geometry comes from the backend (room store); 3 units per room, 1 per elevator.
const { floorUnits, shaftX, roomSlotStarts, unitsPerRoom, buildYMax, yMax } = storeToRefs(roomStore)
const buildRowCount = computed(() => buildYMax.value + 1)
const lockedRowCount = computed(() => Math.max(yMax.value - buildYMax.value, 0))

onMounted(() => {
  if (authStore.token) roomStore.fetchGridConfig()
  // Room occupancy — how many workers a room holds, whether its apprentice slot is taken —
  // is counted from the roster, so the rooms view needs the whole vault rather than the
  // filtered page the dwellers view happens to have left behind.
  if (authStore.token && vaultId.value) void dwellerStore.fetchAllDwellers(vaultId.value)
})

// Guards against a second build starting before the previous request settles,
// which would race two placements (most likely while Shift-repeat building).
const isBuilding = ref(false)

const placeRoom = async (x: number, y: number, repeat: boolean) => {
  if (!roomStore.selectedRoom || !roomStore.isPlacingRoom || isBuilding.value) return

  const selectedRoom = roomStore.selectedRoom
  const placementX = x

  const activeVaultId = vaultId.value
  if (!activeVaultId) {
    toast.error('No vault ID available')
    return
  }

  isBuilding.value = true
  try {
    const result = await roomStore.buildRoom(selectedRoom.name, placementX, y, activeVaultId)
    // Shift-click keeps the selection so the same room can be placed again.
    if (!repeat) roomStore.deselectRoom()
    const message =
      result === 'extended'
        ? `${selectedRoom.name} extended!`
        : `${selectedRoom.name} built successfully!`
    toast.success(message)
    if (result === 'extended') {
      await dwellerStore.fetchDwellersByVault(activeVaultId)
    }
  } catch (error) {
    notifyErrorOnce(error, error instanceof Error ? error.message : 'Failed to build room')
  } finally {
    isBuilding.value = false
  }
}

const handleEmptyCellClick = (x: number, y: number, event: MouseEvent | KeyboardEvent) => {
  if (roomStore.isPlacingRoom && isValidPlacementAt(x, y)) {
    placeRoom(x, y, event.shiftKey)
  }
}

// Helper to check whether a unit range is occupied by a room
const isRangeOccupied = (x: number, span: number, y: number) => {
  return rooms.value.some((r) => {
    const roomX = r.coordinate_x ?? 0
    const roomWidth = r.size || r.size_min
    return (r.coordinate_y ?? 0) === y && roomX < x + span && roomX + roomWidth > x
  })
}

// Build cells are room-slot sized (3 units), plus the 1-unit elevator shaft, so
// the grid reads as rooms instead of unit-wide slivers.
const gridCells = computed(() => {
  const cells: Array<{ x: number; y: number; key: string; span: number }> = []
  for (let y = 0; y < buildRowCount.value; y++) {
    for (const x of roomSlotStarts.value) {
      if (!isRangeOccupied(x, unitsPerRoom.value, y)) {
        cells.push({ x, y, key: `${x}-${y}`, span: unitsPerRoom.value })
      }
    }
    if (!isRangeOccupied(shaftX.value, 1, y)) {
      cells.push({ x: shaftX.value, y, key: `shaft-${y}`, span: 1 })
    }
  }
  return cells
})

// A level without an elevator is locked until one is built on it.
// Row 0 is always buildable because the vault door anchors it.
const isLevelLocked = (y: number) => !isLevelBuildable(rooms.value, y)

// Elevators can still be placed on locked levels (stacked below an existing
// shaft) because building one is exactly what unlocks the level.
const isPlacingElevator = computed(() => roomStore.selectedRoom?.name.toLowerCase() === 'elevator')
const canInteractWithLevel = (y: number) => !isLevelLocked(y) || isPlacingElevator.value

// Drag and drop for dweller assignment
const draggingOverRoomId = ref<string | null>(null)

const handleDragOver = (event: DragEvent, roomId: string) => {
  event.preventDefault()
  event.dataTransfer!.dropEffect = 'move'
  draggingOverRoomId.value = roomId
}

const handleDragLeave = () => {
  draggingOverRoomId.value = null
}

interface DwellerDropPayload {
  dwellerId: string
  firstName: string
  lastName: string
  currentRoomId?: string
}

const assignDwellerToRoom = async (data: DwellerDropPayload, roomId: string): Promise<boolean> => {
  const { dwellerId, firstName, lastName } = data
  const dweller = roster.value.find((d) => d.id === dwellerId)

  // The roster is the current source of truth; a selection captured before an
  // earlier move can still point at the old room.
  const currentRoomId = dweller?.room_id ?? data.currentRoomId
  if (currentRoomId === roomId) {
    return false
  }

  const targetRoom = rooms.value.find((r) => r.id === roomId)

  if (targetRoom && isBarbershop(targetRoom)) {
    toast.info('Nobody works in the Barbershop. Open it to change someone’s look.')
    return false
  }

  // Check room capacity. Youth apprentices sit outside worker capacity
  // (backend policy: one per production room) — gate adults on staffed
  // slots only; apprentices never count toward them.
  // A drop or tap could carry anyone a card was rendered for; the layer decides
  // who is on the floor.
  if (dweller) {
    const blocked = exclusionReason(dweller, 'room-move')
    if (blocked) {
      toast.warning(`${firstName} ${lastName} cannot be moved: ${blocked.toLowerCase()}`)
      return false
    }
  }
  if (targetRoom && (!dweller || ADULT_AGE_GROUPS.has(dweller.age_group))) {
    const capacity = getTrainingRoomCapacity(targetRoom)
    const staffedDwellers = roster.value.filter(
      (d) => d.room_id === roomId && !d.apprentice_stat
    ).length
    if (staffedDwellers >= capacity) {
      toast.warning(`${targetRoom.name} is full (${staffedDwellers}/${capacity})`)
      return false
    }
  }

  await dwellerManagementStore.assignDwellerToRoom(dwellerId, roomId)

  // The server starts the session with the move; refresh so the training counts include it.
  if (targetRoom?.category?.toLowerCase() === 'training' && vaultId.value) {
    void trainingStore.fetchVaultTrainings(vaultId.value)
  }

  const action = currentRoomId ? 'moved' : 'assigned'
  toast.success(`${firstName} ${lastName} ${action} successfully!`)
  return true
}

const handleDrop = async (event: DragEvent, roomId: string) => {
  event.preventDefault()
  draggingOverRoomId.value = null

  try {
    const data = JSON.parse(event.dataTransfer!.getData('application/json'))
    const assigned = await assignDwellerToRoom(data, roomId)
    if (assigned && selectedDweller.value?.id === data.dwellerId) clearSelection()
  } catch (error) {
    notifyErrorOnce(error, 'Failed to assign dweller to room')
  }
}

const assignSelectedDweller = async (room: Room) => {
  const dweller = selectedDweller.value
  if (!dweller) return
  try {
    const assigned = await assignDwellerToRoom(
      {
        dwellerId: dweller.id,
        firstName: dweller.firstName,
        lastName: dweller.lastName,
        currentRoomId: dweller.currentRoomId,
      },
      room.id
    )
    // A rejected destination leaves the pick active so another room can be tried.
    if (assigned && selectedDweller.value?.id === dweller.id) clearSelection()
  } catch (error) {
    notifyErrorOnce(error, 'Failed to assign dweller to room')
  }
}

const unassign = async ({ dwellerId, firstName, lastName, currentRoomId }: DwellerDropPayload) => {
  // Someone already at the entrance has no post to leave.
  if (!currentRoomId) return
  try {
    await dwellerManagementStore.unassignDwellerFromRoom(dwellerId)
    toast.success(`${firstName} ${lastName} unassigned from room`)
    if (selectedDweller.value?.id === dwellerId) clearSelection()
  } catch (error) {
    notifyErrorOnce(error, 'Failed to unassign dweller')
  }
}

const unassignSelectedDweller = async () => {
  const dweller = selectedDweller.value
  if (dweller) await unassign({ ...dweller, dwellerId: dweller.id })
}

const handleEntranceDrop = (event: DragEvent) => {
  const data = event.dataTransfer?.getData('application/json')
  if (data) void unassign(JSON.parse(data))
}

onBeforeUnmount(clearSelection)

const getRoomIncident = (roomId: string) => {
  return (incidents ?? []).find((incident) => incident.room_id === roomId)
}

const openRoomOverlay = (roomId: string) => {
  const room = rooms.value.find((r) => r.id === roomId)
  if (!room) return false
  detailRoomId.value = room.id
  showDetailModal.value = true
  if (room.id === powerRoomId.value) {
    window.dispatchEvent(
      new CustomEvent('onboarding:room-opened', { detail: { anchor: 'room-power' } })
    )
  }
  return true
}

// An incident badge opens the affected room's overlay rather than a separate modal.
const handleIncidentClick = (incidentId: string) => {
  const incident = (incidents ?? []).find((inc) => inc.id === incidentId)
  if (incident) openRoomOverlay(incident.room_id)
}

// Lets a parent (alert banner, notification click-through) open a room's overlay.
// Immediate so a deep link set before this grid mounts still opens the room.
watch(
  [() => openRoomId, rooms, () => route.query.dweller],
  ([roomId, , dwellerId]) => {
    // A restored detail modal must stay above rooms that finish loading later.
    if (!dwellerId && roomId && openRoomOverlay(roomId)) emit('roomOpened')
  },
  { immediate: true }
)

// Upgrade room handler
const handleUpgradeRoom = async (roomId: string, event: MouseEvent) => {
  event.stopPropagation()

  const activeVaultId = vaultId.value
  if (!activeVaultId) {
    toast.error('No vault ID available')
    return
  }

  try {
    await roomStore.upgradeRoom(roomId, activeVaultId)
    toast.success('Room upgraded successfully!')
  } catch (error) {
    notifyErrorOnce(error, error instanceof Error ? error.message : 'Failed to upgrade room')
  }
}

// Handle room click to open detail modal
const handleRoomClick = (room: Room, event: MouseEvent | KeyboardEvent) => {
  // Don't open detail modal if clicking on action buttons or incident overlay
  const target = event.target as HTMLElement
  if (
    target.closest('.room-actions') ||
    target.closest('.incident-overlay') ||
    target.closest('button')
  ) {
    return
  }

  if (selectedDweller.value) {
    void assignSelectedDweller(room)
    return
  }

  openRoomOverlay(room.id)
}

// Handle room updated from detail modal
const handleRoomUpdated = async () => {
  const activeVaultId = vaultId.value
  if (activeVaultId && authStore.token) {
    await roomStore.fetchRooms(activeVaultId)
    await dwellerStore.fetchDwellersByVault(activeVaultId)
  }
}

// Close detail modal
const closeDetailModal = () => {
  showDetailModal.value = false
  detailRoomId.value = null
}
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <div
      ref="gridContainer"
      class="room-grid-container isolate"
      v-bind="{ 'data-vault-scene': '' }"
    >
      <!-- Room Detail Modal -->
      <RoomDetailModal
        v-if="showDetailModal && selectedRoomForDetail"
        :room="selectedRoomForDetail"
        :overseer-briefing="overseerBriefing"
        :vault-id="vaultId"
        v-model="showDetailModal"
        @close="closeDetailModal"
        @room-updated="handleRoomUpdated"
        @review-incidents="emit('reviewIncidents')"
        @open-room="openRoomOverlay"
      />

      <div v-if="selectedDweller" class="touch-move-banner">
        <Icon icon="mdi:account-arrow-right" class="h-5 w-5 shrink-0" />
        <p class="min-w-0 flex-1">
          Moving
          <strong>{{ selectedDweller.firstName }} {{ selectedDweller.lastName }}</strong> — tap a
          room to assign
        </p>
        <Button
          v-if="selectedDweller.currentRoomId"
          variant="outline"
          size="xs"
          @click.stop="unassignSelectedDweller"
        >
          Unassign
        </Button>
        <Button variant="ghost" size="xs" @click.stop="clearSelection">Cancel</Button>
      </div>

      <div
        class="room-grid"
        :class="{
          'room-grid--covered': isOverlayBlocking,
          'critical-power': isPowerOutage,
          'touch-assign-active': !!selectedDweller,
        }"
        :style="{
          gridTemplateColumns: `repeat(${ENTRANCE_UNITS + floorUnits}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${buildRowCount}, 104px) repeat(${lockedRowCount}, 60px)`,
        }"
      >
        <!-- First in the page, so the guide finds someone waiting before anyone at work. -->
        <VaultEntrance
          :waiting="waiting"
          :raid="livingVault ? doorRaid : undefined"
          :hold-seconds="doorHold"
          :limit="livingVault ? 5 : 3"
          :style="{ gridRow: 1, gridColumn: `1 / span ${ENTRANCE_UNITS}` }"
          @more="emit('showWaiting')"
          @drop="handleEntranceDrop"
          @place="unassignSelectedDweller"
        />
        <div
          class="bg-[url(/assets/room-scenes/entrance-cavern.webp)] bg-size-[208px]"
          :style="{ gridRow: `2 / ${buildRowCount + 1}`, gridColumn: `1 / span ${ENTRANCE_UNITS}` }"
          aria-hidden="true"
        >
          <div class="h-52 bg-[url(/assets/room-scenes/entrance-rock.webp)] bg-size-[208px]" />
        </div>

        <RoomGridCell
          v-for="room in rooms"
          :key="room.id"
          v-bind="livingVault && room.name.toLowerCase() === 'elevator' ? { 'data-shaft': '' } : {}"
          :room="room"
          :onboarding-anchor="powerRoomId === room.id ? 'room-power' : undefined"
          :show-room-images="showRoomImages"
          :is-power-outage="isPowerOutage"
          :incident="getRoomIncident(room.id)"
          :hold-seconds="doorRaid?.room_id === room.id ? doorHold : 0"
          :shaft-x="shaftX"
          :aftermath="livingVault ? incidentStore.aftermathForRoom(room.id) : undefined"
          :nearby-fire="
            livingVault
              ? incidents?.find((i) => i.type === 'fire' && i.rooms_affected?.includes(room.id))
              : undefined
          "
          :overseer-attention-count="overseerAttentionCount"
          :petition-case-count="petitionCaseCount"
          :selected="selectedRoomId === room.id"
          :is-inner-room="room.name.toLowerCase() !== 'elevator' && !isRoomAtRowEnd(rooms, room)"
          :is-dragging-over="draggingOverRoomId === room.id"
          :highlighted="highlightedRoomId != null && highlightedRoomId === room.id"
          :merged="roomStore.mergedRoomId === room.id"
          :rushed="roomStore.rushedRoomId === room.id"
          :rush-outcome="roomStore.rushOutcome"
          @click="handleRoomClick"
          @upgrade="handleUpgradeRoom"
          @destroy="destroyRoom"
          @incident-click="handleIncidentClick"
          @dragover="handleDragOver"
          @dragleave="handleDragLeave"
          @drop="handleDrop"
        />

        <!-- Render empty cells -->
        <div
          v-for="cell in gridCells"
          :key="cell.key"
          :style="{
            gridRow: cell.y + 1,
            gridColumn: `${ENTRANCE_UNITS + cell.x + 1} / span ${cell.span}`,
          }"
          class="room empty"
          :class="{
            'level-locked': isLevelLocked(cell.y) && !isPlacingElevator,
            'hover-preview': previewCells.some(
              (previewCell) => previewCell.x === cell.x && previewCell.y === cell.y
            ),
            'valid-placement':
              isValidPlacement &&
              previewCells.some(
                (previewCell) => previewCell.x === cell.x && previewCell.y === cell.y
              ),
            'invalid-placement':
              !isValidPlacement &&
              hoverPosition &&
              previewCells.some(
                (previewCell) => previewCell.x === cell.x && previewCell.y === cell.y
              ),
          }"
          @mouseenter="canInteractWithLevel(cell.y) && handleHover(cell.x, cell.y)"
          @mouseleave="clearHover"
          :role="roomStore.isPlacingRoom && canInteractWithLevel(cell.y) ? 'button' : 'img'"
          :tabindex="roomStore.isPlacingRoom && canInteractWithLevel(cell.y) ? 0 : undefined"
          :aria-label="
            isLevelLocked(cell.y) && !isPlacingElevator
              ? `Level ${cell.y + 1} is locked`
              : roomStore.isPlacingRoom
                ? `Build room at row ${cell.y + 1}, column ${cell.x + 1}`
                : `Empty room cell at row ${cell.y + 1}, column ${cell.x + 1}`
          "
          @click="canInteractWithLevel(cell.y) && handleEmptyCellClick(cell.x, cell.y, $event)"
          @keydown.enter.prevent="
            canInteractWithLevel(cell.y) && handleEmptyCellClick(cell.x, cell.y, $event)
          "
          @keydown.space.prevent="
            canInteractWithLevel(cell.y) && handleEmptyCellClick(cell.x, cell.y, $event)
          "
        >
          <span v-if="isLevelLocked(cell.y) && !isPlacingElevator" class="level-lock-indicator">
            <Icon icon="mdi:lock" />
          </span>
        </div>

        <!-- Locked rows below the buildable area -->
        <div
          v-for="y in lockedRowCount"
          :key="`locked-${y}`"
          class="locked-row"
          :style="{
            gridRow: buildRowCount + y,
            gridColumn: '1 / -1',
          }"
        >
          <Icon icon="mdi:lock" class="locked-icon" />
          <span class="locked-text"
            >Locked Area - Future Expansion (Row {{ buildRowCount + y - 1 }})</span
          >
        </div>
      </div>
    </div>
  </TooltipProvider>
  <TerminalConfirmation
    :open="showDestroyConfirmation"
    :title="destroyTitle"
    message="Dwellers will be unassigned. You will receive a partial refund."
    confirm-label="Destroy room"
    destructive
    @confirm="confirmDestroy()"
    @cancel="cancelDestroy()"
  />
</template>

<style src="./RoomGrid.css" scoped></style>
