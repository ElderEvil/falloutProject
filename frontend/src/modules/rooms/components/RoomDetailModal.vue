<script setup lang="ts">
import { computed, watch, ref, toRef, onUnmounted, useTemplateRef } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { Room } from '../models/room'
import {
  getRoomDetailParts,
  hasPart,
  producesResources,
  craftingItemType,
  isCorridor,
  crewNoun,
  isElevator,
  type RoomMainAction,
  type RoomPanel,
  type RoomPart,
} from '../models/roomParts'
import { roomStyle, supportsRoomStyles } from '../models/room'
import { useRoomStore } from '../stores/room'
import { useRoomProduction } from '../composables/useRoomProduction'
import { useRoomUpgrade } from '../composables/useRoomUpgrade'
import { useVaultRosterComplete } from '@/modules/dwellers/composables/useVaultRoster'
import { useRoomDwellers } from '../composables/useRoomDwellers'
import { useRoomRush } from '../composables/useRoomRush'
import { useRadioRoom } from '../composables/useRadioRoom'
import { useRoomStyle } from '../composables/useRoomStyle'
import { useRoomThemes } from '../composables/useRoomThemes'
import RoomDetailHeader from './RoomDetailHeader.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { Button } from '@/core/components/ui/button'
import RoomPreviewSection from './RoomPreviewSection.vue'
import RoomRelationships from '@/modules/social/components/RoomRelationships.vue'
import BarbershopPanel from './BarbershopPanel.vue'
import ProductionStats from './ProductionStats.vue'
import RoomCrew from './RoomCrew.vue'
import RoomTabs from './RoomTabs.vue'
import RoomPurpose from './RoomPurpose.vue'
import RoomRushDialog from './RoomRushDialog.vue'
import DwellerList from './DwellerList.vue'
import RadioControls from './RadioControls.vue'
import RoomActions from './RoomActions.vue'
import RoomTrainingSection from './RoomTrainingSection.vue'
import ResponseStationDetail from './ResponseStationDetail.vue'
import ArenaRoomDetail from './ArenaRoomDetail.vue'
import RoomIncidentDetail from './RoomIncidentDetail.vue'
import IncidentAftermath from './IncidentAftermath.vue'
import CraftingPanel from '@/modules/crafting/components/CraftingPanel.vue'
import StorageMaintenancePanel from '@/modules/storage/components/StorageMaintenancePanel.vue'
import OverseerBriefing from '@/modules/vault/components/shell/OverseerBriefing.vue'
import OverseerOversight from './OverseerOversight.vue'
import type { OverseerBriefingData } from '@/modules/vault/models/overseerBriefing'
import { useSound } from '@/core/composables/useSound'
import { getRoomAmbienceKey, isThemedRoomKey } from '@/core/audio/soundManifest'
import { useIncidentStore } from '@/modules/combat/stores/incident'

interface Props {
  room: Room | null
  modelValue: boolean
  vaultId: string
  overseerBriefing?: OverseerBriefingData
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  close: []
  roomUpdated: []
  reviewIncidents: []
  openRoom: [roomId: string]
}>()

const actionError = ref<string | null>(null)
const showUnassignConfirmation = ref(false)
const assignmentMode = ref<'worker' | 'apprentice' | null>(null)

const choose = (kind: 'worker' | 'apprentice') => {
  tab.value = 'crew'
  assignmentMode.value = kind
}

const roomRef = toRef(props, 'room')
const modelValueRef = toRef(props, 'modelValue')
const vaultIdRef = toRef(props, 'vaultId')

const incidentStore = useIncidentStore()
const roomStore = useRoomStore()
const liveAftermath = computed(() =>
  props.room ? (incidentStore.aftermathForRoom(props.room.id) ?? null) : null
)
const liveIncident = computed(() => {
  const active = incidentStore.activeIncidents.find((inc) => inc.room_id === props.room?.id)
  if (active) return active
  const aftermath = liveAftermath.value
  const scene = aftermath?.scene
  if (!scene || incidentStore.playbackOwner(scene.id) !== 'window') return null
  // The existing aftermath request brings the final journal. Keep the scene
  // mounted until it arrives and the final resolved actions have played.
  return aftermath.sceneLoading || ['resolved', 'failed'].includes(scene.status) ? scene : null
})

// A raid that breaks through goes on to the next room; leave the player a way to follow it.
const seenIncidentId = ref<string | null>(null)
watch(
  [() => props.modelValue && props.room?.id, () => liveIncident.value?.id],
  ([roomId, incidentId], [previousRoomId]) => {
    if (incidentId) seenIncidentId.value = incidentId
    else if (roomId !== previousRoomId) seenIncidentId.value = null
  },
  { immediate: true }
)
const movedOn = computed(() => {
  const id = seenIncidentId.value
  if (!id || liveIncident.value) return null
  const active = incidentStore.activeIncidents.find((incident) => incident.id === id)
  const over = [...incidentStore.aftermaths.values()].find((report) => report.incidentId === id)
  const roomId = active?.room_id ?? over?.roomId
  if (!roomId || roomId === props.room?.id) return null
  const name = roomStore.rooms.find((room) => room.id === roomId)?.name ?? 'the next room'
  return { roomId, name, over: !active }
})

// Which sections this room renders — decided by the part registry, nowhere else.
const parts = computed<RoomPart[]>(() =>
  getRoomDetailParts(props.room, liveIncident.value, liveAftermath.value)
)
const has = (part: RoomPart) => hasPart(parts.value, part)
// The frame: one scene on top, then what the room does and who is in it.
const firstTab = () => (has('overseerOversight') ? 'order' : 'work')
const tab = ref<string | number>(firstTab())
const craftingType = computed(() => craftingItemType(props.room))
const roomUnits = computed(() => props.room?.size ?? props.room?.size_min ?? 3)
const themeSelectorEnabled = computed(
  () => !!props.room && supportsRoomStyles(props.room) && props.room.tier >= 3
)
const { availableThemes } = useRoomThemes(props.vaultId, themeSelectorEnabled)
// Elevators keep one static slot for future transit display — no assignment.
const isElevatorRoom = computed(() => isElevator(props.room))
const isCorridorRoom = computed(() => isCorridor(props.room))

// Composables
const {
  vaultDwellers,
  assignedDwellers,
  dwellerCapacity,
  handleUnassignAll,
  handleUnassignDweller,
  handleAssignDweller,
  openDwellerDetails,
} = useRoomDwellers(roomRef, actionError, () => emit('roomUpdated'))

const confirmUnassignAll = async () => {
  if (!showUnassignConfirmation.value) return
  showUnassignConfirmation.value = false
  await handleUnassignAll()
}

watch([() => has('actions'), modelValueRef, () => props.room?.id], () => {
  showUnassignConfirmation.value = false
  cancelRemodel()
  cancelDestroy()
  assignmentMode.value = null
  tab.value = firstTab()
})

const sceneCapacity = computed(() =>
  isElevatorRoom.value ? 1 : isCorridorRoom.value ? 0 : dwellerCapacity.value
)

// What the assignment picker needs to know before it can call a slot free.
const workerCount = computed(() => assignedDwellers.value.filter((d) => !d.apprentice_stat).length)
const hasApprentice = computed(() => assignedDwellers.value.some((d) => d.apprentice_stat))
// Only a whole-vault roster can tell whether a slot is free; a filtered page cannot.
const rosterComplete = useVaultRosterComplete()
const hasCrew = computed(() => has('dwellerList') && !isElevatorRoom.value)
const tabs = computed(() => [
  { value: 'work', label: has('overseerOversight') ? 'Vault briefing' : 'Work' },
  ...(hasCrew.value
    ? [
        {
          value: 'crew',
          label: `Crew${rosterComplete.value ? ` ${workerCount.value}/${dwellerCapacity.value}` : ''}`,
        },
      ]
    : []),
])
const takesApprentice = computed(() => producesResources(props.room) && hasCrew.value)
const noun = computed(() => crewNoun(props.room))

const { resourceIcon, roomImageUrl, roomGridImageUrl, productionInfo } = useRoomProduction(
  roomRef,
  assignedDwellers,
  dwellerCapacity
)

const {
  isUpgrading,
  isConverting,
  isDestroying,
  destroyTitle,
  showDestroyConfirmation,
  confirmDestroy,
  cancelDestroy,
  isRemodeling,
  handleRemodel,
  remodelTitle,
  showRemodelConfirmation,
  confirmRemodel,
  cancelRemodel,
  upgradeInfo,
  isVaultDoor,
  handleUpgrade,
  handleConvert,
  handleDestroy,
} = useRoomUpgrade(
  roomRef,
  actionError,
  () => emit('roomUpdated'),
  () => emit('close')
)

const { isApplyingStyle, handleApplyStyle } = useRoomStyle(roomRef, actionError, () =>
  emit('roomUpdated')
)

const {
  isRecruiting,
  localRadioMode,
  manualRecruitCost,
  radioStats,
  recruitOdds,
  handleSwitchRadioMode,
  handleRecruitDweller,
} = useRadioRoom(roomRef, modelValueRef, assignedDwellers)

const {
  quote: rushQuote,
  error: rushError,
  isLoadingQuote,
  isRushing,
  showRushDialog,
  blockedMessage: rushBlockedMessage,
  requestRush,
  cancelRush,
  confirmRush,
} = useRoomRush(roomRef, vaultIdRef, modelValueRef)

/** The one thing to do here now, first in the bottom bar. */
const panel = useTemplateRef<RoomPanel>('panel')
const tabsView = useTemplateRef<Partial<RoomPanel>>('tabsView')
const back = computed(() => tabsView.value?.back)
/** Escape leaves the step first; only the next one closes the window. */
const stepBack = (event: KeyboardEvent) => {
  if (!back.value) return
  event.preventDefault()
  back.value()
}
const mainAction = computed<RoomMainAction | null>(() => {
  if (panel.value) return panel.value.mainAction
  if (tabsView.value?.mainAction !== undefined) return tabsView.value.mainAction
  const add = {
    label: `Choose a ${noun.value}`,
    icon: 'mdi:account-plus',
    disabled: false,
    run: () => choose('worker'),
  }
  if (!has('actions')) return null
  // Already choosing: a second button for it would do nothing.
  const choosing = assignmentMode.value !== null
  if (hasCrew.value && workerCount.value === 0) return choosing ? null : add
  if (has('productionStats'))
    return {
      label: 'Rush Production',
      icon: 'mdi:lightning-bolt',
      disabled: isRushing.value,
      run: requestRush,
    }
  if (has('radioControls') && localRadioMode.value === 'recruitment')
    return {
      label: `Recruit Dweller${manualRecruitCost.value === null ? '' : ` (${manualRecruitCost.value} caps)`}`,
      icon: 'mdi:account-star-outline',
      disabled: isRecruiting.value || manualRecruitCost.value === null,
      run: handleRecruitDweller,
    }
  return hasCrew.value && !choosing && workerCount.value < dwellerCapacity.value ? add : null
})

const {
  playSound,
  playMusic,
  playAmbience,
  stopAmbience,
  playThemedRoomMusic,
  stopThemedRoomMusic,
} = useSound()
let radioMusicActive = false

function updateRadioMusic(radioOpen: boolean): void {
  if (radioOpen && has('radioControls')) {
    playMusic('radio')
    radioMusicActive = true
  } else if (radioMusicActive) {
    playMusic('vaultAmbient')
    radioMusicActive = false
  }
}

// Clear error when modal closes; start ambience on open and when the room changes.
watch(
  [
    () => props.modelValue,
    () => props.room?.name,
    () => props.room?.category,
    () => props.room?.room_style,
  ],
  ([open], oldValues) => {
    if (!open) {
      actionError.value = null
      stopAmbience()
      stopThemedRoomMusic()
      updateRadioMusic(false)
      return
    }
    if (open !== oldValues?.[0]) {
      playSound('modalOpen')
    }
    const ambience = getRoomAmbienceKey(props.room)
    if (ambience && isThemedRoomKey(ambience)) {
      // A themed room plays its theme music on the music bus while the
      // ambience bus keeps the room's plain loop, so the same track never
      // plays twice at once.
      playThemedRoomMusic(ambience)
      const baseKey = getRoomAmbienceKey({ ...props.room, room_style: null })
      if (baseKey) playAmbience(baseKey)
      else stopAmbience()
    } else {
      stopThemedRoomMusic()
      if (ambience) playAmbience(ambience)
      else stopAmbience()
    }
    updateRadioMusic(open)
  },
  { immediate: true }
)

onUnmounted(() => {
  stopAmbience()
  stopThemedRoomMusic()
  updateRadioMusic(false)
})
</script>

<template>
  <TerminalModal
    :open="modelValue"
    size="5xl"
    max-height="90"
    title-as-child
    focus-window
    content-class="room-window"
    @escape-key-down="stepBack"
    @update:open="
      (open) => {
        if (!open) {
          emit('update:modelValue', false)
          emit('close')
        }
      }
    "
  >
    <template #title>
      <RoomDetailHeader
        v-if="room"
        :room="room"
        :resource-icon="resourceIcon"
        :worker-slots="has('dwellerList') && !isElevatorRoom ? dwellerCapacity : undefined"
        :workers="rosterComplete ? workerCount : undefined"
        :has-apprentice="hasApprentice"
      />
    </template>

    <div
      v-if="room"
      class="room-modal-body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-3 compact-modal:p-3"
    >
      <div v-if="actionError && !has('incident') && !has('aftermath')" class="error-banner">
        <Icon icon="mdi:alert-circle" class="h-5 w-5" />
        {{ actionError }}
      </div>
      <div
        v-if="movedOn"
        role="status"
        class="moved-on flex shrink-0 items-center gap-3 rounded border border-warning/60 bg-warning/10 px-3 py-2 text-sm"
      >
        {{
          movedOn.over
            ? `The attack moved on and ended in ${movedOn.name}.`
            : `The attackers moved on to ${movedOn.name}.`
        }}
        <Button size="sm" variant="outline" @click="emit('openRoom', movedOn.roomId)">
          {{ movedOn.over ? 'See the result' : 'Follow them' }}
        </Button>
      </div>
      <RoomIncidentDetail
        v-if="has('incident') && liveIncident"
        ref="panel"
        :key="liveIncident.id"
        :incident="liveIncident"
        :rooms="roomStore.rooms"
        :vault-id="vaultId"
        :dwellers="vaultDwellers"
        :fallback-image-url="roomGridImageUrl ?? null"
        :room-image-url="roomImageUrl ?? null"
        :finishing="liveAftermath?.incidentId === liveIncident.id"
        @view-dweller="openDwellerDetails"
      />
      <IncidentAftermath
        v-else-if="has('aftermath') && liveAftermath"
        ref="panel"
        :aftermath="liveAftermath"
        :dwellers="vaultDwellers"
        :vault-id="vaultId"
      />
      <ArenaRoomDetail
        v-else-if="has('arena')"
        ref="panel"
        :key="`${vaultId}:${room.id}`"
        :room="room"
        :vault-id="vaultId"
        :assigned-dwellers="assignedDwellers"
        :dweller-capacity="dwellerCapacity"
        :room-image-url="roomImageUrl ?? null"
        @changed="emit('roomUpdated')"
        @view-dweller="openDwellerDetails"
      />
      <BarbershopPanel
        v-else-if="has('barbershop')"
        ref="panel"
        :vault-id="vaultId"
        :room="room"
        :room-image-url="roomImageUrl"
        @view-dweller="openDwellerDetails"
        @changed="emit('roomUpdated')"
      />
      <template v-else>
        <!-- A decision needs the space more than the picture does. -->
        <RoomPreviewSection
          v-show="!back"
          class="shrink-0"
          :class="{ 'office-scene': has('overseerOversight') }"
          :room-name="room.name"
          :image-url="room.image_url ?? null"
          :room-image-url="roomImageUrl ?? null"
          :room-units="roomUnits"
          :dweller-capacity="sceneCapacity"
          :assigned-dwellers="assignedDwellers"
          :show-apprentice-slot="takesApprentice"
          :assign-enabled="hasCrew"
          :room-style="supportsRoomStyles(room) ? roomStyle(room) : null"
          :available-themes="availableThemes"
          :room-tier="room.tier"
          :is-applying-style="isApplyingStyle"
          :rushed="roomStore.rushedRoomId === room.id"
          :rush-outcome="roomStore.rushOutcome"
          @activate="openDwellerDetails"
          @unassign="handleUnassignDweller"
          @assign-worker="choose('worker')"
          @assign-apprentice="choose('apprentice')"
          @apply-style="handleApplyStyle"
        />
        <component
          :is="has('overseerOversight') ? OverseerOversight : RoomTabs"
          ref="tabsView"
          :class="{ 'room-tabs--deciding': back }"
          v-model="tab"
          :tabs="tabs"
          v-bind="has('overseerOversight') ? { vaultId } : {}"
        >
          <template #work>
            <RoomPurpose
              :room="room"
              :next-tier="upgradeInfo?.canUpgrade ? upgradeInfo.nextTier : undefined"
            />

            <StorageMaintenancePanel
              v-if="has('storageMaintenance')"
              :vault-id="vaultId"
              :workers="assignedDwellers.length"
              :slots="dwellerCapacity"
            />
            <ResponseStationDetail
              v-if="has('responseStation')"
              :room="room"
              :vault-id="vaultId"
              @view-dweller="openDwellerDetails"
            />

            <OverseerBriefing
              v-if="has('overseerBriefing') && overseerBriefing"
              v-bind="overseerBriefing"
              @review-incidents="emit('reviewIncidents')"
            />

            <RadioControls
              v-if="has('radioControls')"
              :local-radio-mode="localRadioMode"
              :assigned-dwellers="assignedDwellers"
              :raid-risk-per-hour="radioStats?.raidRiskPerHour ?? 0"
              :recruit-odds="recruitOdds"
              @switch-mode="handleSwitchRadioMode"
            />

            <ProductionStats
              v-if="has('radioStats') && radioStats"
              :radio-stats="radioStats"
              :radio-mode="localRadioMode"
            />

            <ProductionStats
              v-else-if="has('productionStats') && productionInfo"
              :ability="room.ability ?? undefined"
              :production-info="productionInfo"
            />

            <RoomTrainingSection
              v-if="has('training')"
              :vault-id="vaultId"
              :room="room"
              :assigned-dwellers="assignedDwellers"
            />

            <CraftingPanel
              v-if="has('crafting') && craftingType"
              :vault-id="vaultId"
              :item-type="craftingType"
              :crew-key="assignedDwellers.map((dweller) => dweller.id).join(',')"
              @crafted="emit('roomUpdated')"
            />
          </template>
          <template #crew>
            <DwellerList
              v-model:assignment-mode="assignmentMode"
              :title="assignmentMode === 'worker' ? `Choose a ${noun}` : 'Choose an apprentice'"
              :ability="room.ability"
              :capacity="dwellerCapacity"
              :staffed="workerCount"
              :apprentice-taken="hasApprentice"
              :occupancy-known="rosterComplete"
              @assign-dweller="handleAssignDweller"
            />
            <template v-if="!assignmentMode">
              <RoomCrew
                :room="room"
                :dwellers="assignedDwellers"
                :capacity="dwellerCapacity"
                :noun="noun"
                :takes-apprentice="takesApprentice"
                @view="openDwellerDetails"
                @unassign="handleUnassignDweller"
                @assign="choose"
              />
              <RoomRelationships
                v-if="assignedDwellers.length > 1"
                :vault-id="vaultId"
                :dwellers="assignedDwellers"
              />
            </template>
          </template>
        </component>
      </template>
    </div>
    <div
      v-if="room && (mainAction || has('actions'))"
      class="room-bar flex shrink-0 flex-wrap items-center gap-2 border-t border-theme-primary/30 px-5 py-3 compact-modal:px-3 compact-modal:py-2"
    >
      <Button v-if="back" size="sm" variant="outline" @click="back()">Back</Button>
      <!-- The loop pins one action per render: a panel leaving mid-update clears mainAction
           before this button is redrawn. -->
      <Button
        v-for="action in mainAction ? [mainAction] : []"
        key="main"
        size="sm"
        :variant="action.destructive ? 'destructive' : 'default'"
        :disabled="action.disabled"
        @click="action.run()"
      >
        <Icon :icon="action.icon" />
        {{ action.label }}
      </Button>
      <RoomActions
        v-if="has('actions') && !back"
        class="flex-1"
        :disabled="panel?.locked"
        :room="room"
        :upgrade-info="upgradeInfo"
        :is-upgrading="isUpgrading"
        :is-destroying="isDestroying"
        :is-remodeling="isRemodeling"
        :is-converting="isConverting"
        :is-vault-door="isVaultDoor"
        :assigned-dweller-count="assignedDwellers.length"
        @upgrade="handleUpgrade"
        @convert="handleConvert"
        @destroy="handleDestroy"
        @split="handleRemodel()"
        @merge="handleRemodel"
        @unassign-all="showUnassignConfirmation = true"
      />
    </div>
  </TerminalModal>
  <RoomRushDialog
    :open="showRushDialog"
    :room-name="room?.name ?? 'room'"
    :quote="rushQuote"
    :loading="isLoadingQuote"
    :rushing="isRushing"
    :error="rushError"
    :blocked-message="rushBlockedMessage"
    @confirm="confirmRush"
    @cancel="cancelRush"
  />
  <TerminalConfirmation
    :open="showDestroyConfirmation"
    :title="destroyTitle"
    message="Dwellers will be unassigned. You will receive a partial refund."
    confirm-label="Destroy room"
    destructive
    @confirm="confirmDestroy()"
    @cancel="cancelDestroy()"
  />
  <TerminalConfirmation
    :open="showRemodelConfirmation"
    :title="remodelTitle"
    message="Free. Dwellers, capacity and refund value stay the same."
    :confirm-label="remodelTitle.startsWith('Merge') ? 'Merge rooms' : 'Split room'"
    @confirm="confirmRemodel()"
    @cancel="cancelRemodel()"
  />
  <TerminalConfirmation
    :open="showUnassignConfirmation"
    title="Unassign dwellers?"
    :message="`Unassign all ${assignedDwellers.length} dwellers from this room?`"
    confirm-label="Unassign all"
    @cancel="showUnassignConfirmation = false"
    @confirm="confirmUnassignAll"
  />
</template>

<style scoped>
/* Messages wait over the empty side of the header, clear of the tabs and the close button. */
:global(body:has(.room-window) .toast-container) {
  top: 0.5rem;
  right: max(5rem, calc(50vw - 27.5rem));
}

/* The Vault Boy tip would cover the bottom bar. */
:global(body:has(.room-window) .vault-boy-feedback) {
  z-index: 40;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem;
  background: rgba(255, 0, 0, 0.1);
  border: 1px solid var(--color-danger);
  border-radius: 4px;
  color: var(--color-danger);
  font-size: 0.875rem;
}
</style>

<style scoped>
/* The Office is read more than watched. */
.office-scene {
  --scene-max: min(20dvh, 21rem);
}
@media (max-height: 800px) {
  .office-scene {
    --scene-max: 14dvh;
  }
}

/* Takes over the hidden scene's height, so the window does not jump. */
.room-tabs--deciding {
  flex-basis: calc(clamp(20rem, 38dvh, 30rem) + min(20dvh, 21rem) + 0.75rem);
}

/* Short landscape: keep the room record inside the dialog instead of letting
   the scene push the controls below the fold. */
@media (min-width: 768px) and (max-height: 620px) {
  .room-modal-body {
    padding: 0.75rem;
  }
}
</style>
