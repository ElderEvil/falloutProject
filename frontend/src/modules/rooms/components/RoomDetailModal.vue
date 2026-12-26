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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import RoomPreviewSection from './RoomPreviewSection.vue'
import RoomRelationships from '@/modules/social/components/RoomRelationships.vue'
import BarbershopPanel from './BarbershopPanel.vue'
import ProductionStats from './ProductionStats.vue'
import RoomCrew from './RoomCrew.vue'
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
}>()

const actionError = ref<string | null>(null)
const showUnassignConfirmation = ref(false)
const assignmentMode = ref<'worker' | 'apprentice' | null>(null)

// The frame: one scene on top, then what the room does and who is in it.
const tab = ref<string | number>('work')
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
const completedPlayback = ref<string | null>(null)
const liveIncident = computed(() => {
  const active = incidentStore.activeIncidents.find((inc) => inc.room_id === props.room?.id)
  if (active) return active
  const aftermath = liveAftermath.value
  const scene = aftermath?.scene
  if (!scene || completedPlayback.value === scene.id) return null
  // The existing aftermath request brings the final journal. Keep the scene
  // mounted until it arrives and the final resolved actions have played.
  return aftermath.sceneLoading || ['resolved', 'failed'].includes(scene.status) ? scene : null
})

// Which sections this room renders — decided by the part registry, nowhere else.
const parts = computed<RoomPart[]>(() =>
  getRoomDetailParts(props.room, liveIncident.value, liveAftermath.value)
)
const has = (part: RoomPart) => hasPart(parts.value, part)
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
  tab.value = 'work'
})

const sceneCapacity = computed(() =>
  isElevatorRoom.value ? 1 : isCorridorRoom.value ? 0 : dwellerCapacity.value
)

// What the assignment picker needs to know before it can call a slot free.
const workerCount = computed(() => assignedDwellers.value.filter((d) => !d.apprentice_stat).length)
const hasApprentice = computed(() => assignedDwellers.value.some((d) => d.apprentice_stat))
const hasCrew = computed(() => has('dwellerList') && !isElevatorRoom.value)
const takesApprentice = computed(() => producesResources(props.room) && hasCrew.value)
const noun = computed(() => crewNoun(props.room))
// Only a whole-vault roster can tell whether a slot is free; a filtered page cannot.
const rosterComplete = useVaultRosterComplete()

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
const barbershop = useTemplateRef<InstanceType<typeof BarbershopPanel>>('barbershop')
const mainAction = computed<RoomMainAction | null>(() => {
  if (has('barbershop')) return barbershop.value?.mainAction ?? null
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

const { playSound, playAmbience, stopAmbience, playThemedRoomMusic, stopThemedRoomMusic } =
  useSound()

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
  },
  { immediate: true }
)

onUnmounted(() => {
  stopAmbience()
  stopThemedRoomMusic()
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
      v-if="room && (has('incident') || has('aftermath') || has('arena'))"
      class="room-modal-body flex-1 overflow-y-auto overscroll-contain p-5 compact-modal:p-3"
    >
      <div class="modal-content">
        <!-- Error display -->
        <div v-if="actionError && !has('incident') && !has('aftermath')" class="error-banner">
          <Icon icon="mdi:alert-circle" class="h-5 w-5" />
          {{ actionError }}
        </div>

        <RoomIncidentDetail
          v-if="has('incident') && liveIncident"
          :key="liveIncident.id"
          :incident="liveIncident"
          :rooms="roomStore.rooms"
          :vault-id="props.vaultId"
          :dwellers="vaultDwellers"
          :fallback-image-url="roomGridImageUrl ?? null"
          :room-image-url="roomImageUrl ?? null"
          :finishing="liveAftermath?.incidentId === liveIncident.id"
          @view-dweller="openDwellerDetails"
          @playback-complete="completedPlayback = $event"
        />

        <IncidentAftermath
          v-else-if="has('aftermath') && liveAftermath"
          :aftermath="liveAftermath"
          :dwellers="vaultDwellers"
          :vault-id="vaultId"
        />

        <ArenaRoomDetail
          v-else
          :key="`${vaultId}:${room.id}`"
          :room="room"
          :vault-id="props.vaultId"
          :assigned-dwellers="assignedDwellers"
          :dweller-capacity="dwellerCapacity"
          :room-image-url="roomImageUrl ?? null"
          :upgrade-info="upgradeInfo"
          :is-upgrading="isUpgrading"
          :is-destroying="isDestroying"
          :is-vault-door="isVaultDoor"
          @changed="emit('roomUpdated')"
          @upgrade="handleUpgrade"
          @destroy="handleDestroy"
          @unassign-all="showUnassignConfirmation = true"
          @assign-dweller="handleAssignDweller"
          @unassign-dweller="handleUnassignDweller"
          @view-dweller="openDwellerDetails"
        />
      </div>
    </div>
    <div
      v-else-if="room"
      class="room-modal-body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-3 compact-modal:p-3"
    >
      <div v-if="actionError" class="error-banner">
        <Icon icon="mdi:alert-circle" class="h-5 w-5" />
        {{ actionError }}
      </div>
      <BarbershopPanel
        v-if="has('barbershop')"
        ref="barbershop"
        :vault-id="vaultId"
        :room="room"
        :room-image-url="roomImageUrl"
        @view-dweller="openDwellerDetails"
        @changed="emit('roomUpdated')"
      />
      <template v-else>
        <RoomPreviewSection
          class="shrink-0"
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
        <Tabs v-model="tab" class="room-tabs">
          <TabsList v-if="hasCrew" class="w-full shrink-0">
            <TabsTrigger value="work">Work</TabsTrigger>
            <TabsTrigger value="crew"
              >Crew{{ rosterComplete ? ` ${workerCount}/${dwellerCapacity}` : '' }}</TabsTrigger
            >
          </TabsList>
          <!-- Both stay mounted, so switching keeps a half-made choice. -->
          <TabsContent v-show="tab === 'work'" value="work" force-mount class="room-tab">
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

            <OverseerOversight v-if="has('overseerOversight')" :vault-id="vaultId" />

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
          </TabsContent>
          <TabsContent
            v-if="hasCrew"
            v-show="tab === 'crew'"
            value="crew"
            force-mount
            class="room-tab"
          >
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
          </TabsContent>
        </Tabs>
      </template>
    </div>
    <RoomActions
      v-if="room && has('actions')"
      class="shrink-0 border-t border-theme-primary/30 px-5 py-3 compact-modal:px-3 compact-modal:py-2"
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
    >
      <Button v-if="mainAction" size="sm" :disabled="mainAction.disabled" @click="mainAction.run()">
        <Icon :icon="mainAction.icon" />
        {{ mainAction.label }}
      </Button>
    </RoomActions>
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
.modal-content {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 0.25rem 0;
}

.room-tabs {
  display: flex;
  flex: 1 1 clamp(20rem, 38dvh, 30rem);
  flex-direction: column;
  min-height: 12rem;
  gap: 0.75rem;
}

.room-tab {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.75rem;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* The Vault Boy tip would cover the bottom bar. */
:global(body:has(.room-window) .vault-boy-feedback) {
  z-index: 40;
}

/* The tab scrolls; its panels keep their own height. */
.room-tab > * {
  flex-shrink: 0;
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
/* Short landscape: keep the room record inside the dialog instead of letting
   the scene push the controls below the fold. */
@media (min-width: 768px) and (max-height: 620px) {
  .room-modal-body {
    padding: 0.75rem;
  }
}
</style>
