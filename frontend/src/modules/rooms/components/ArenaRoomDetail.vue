<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getRoomImageUrl } from '@/core/utils/image'
import type { Room } from '../models/room'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import ArenaPreview from './ArenaPreview.vue'
import { useArenaRoom } from '../composables/useArenaRoom'
import { useArenaMatchDraft } from '../composables/useArenaMatchDraft'
import ArenaSupportPanel from './ArenaSupportPanel.vue'
import { Button } from '@/core/components/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import ComponentLoader from '@/core/components/common/ComponentLoader.vue'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import ArenaJournal from './ArenaJournal.vue'
import type { RoomMainAction, RoomPanel } from '../models/roomParts'

interface Props {
  room: Room
  vaultId: string
  assignedDwellers: DwellerShort[]
  dwellerCapacity: number
  roomImageUrl: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  changed: []
  viewDweller: [dwellerId: string]
}>()

// Fighter snapshots omit appearance. Reuse the local roster without fetching on each turn.
const roster = useVaultRoster()
const appearances = computed(
  () =>
    new Map([...props.assignedDwellers, ...roster.value].map((d) => [d.id, d.visual_attributes]))
)
const controller = useArenaRoom(props.vaultId, props.room.id)
const match = useArenaMatchDraft(
  props.vaultId,
  props.room.id,
  controller,
  () => props.dwellerCapacity
)
const roomState = controller.roomState
// The parent already owns refreshing room/dweller data after a room mutation.
watch(
  () => match.isFighting,
  () => emit('changed')
)

const stopConfirmOpen = ref(false)
const confirmStop = async () => {
  stopConfirmOpen.value = false
  await match.stopFight()
}

const mainAction = computed<RoomMainAction | null>(() => {
  if (!roomState.value) return null
  if (match.isFighting)
    return {
      label: 'Stop fight',
      icon: 'mdi:stop',
      disabled: false,
      destructive: true,
      run: () => (stopConfirmOpen.value = true),
    }
  // Still choosing a fighter: the list comes first.
  if (match.openPicker || match.creaturePickerOpen) return null
  const rematch = match.stage === 'fight' && match.isDone
  return {
    label: match.isStarting ? 'Starting…' : rematch ? 'Fight again' : 'Start fight',
    icon: 'mdi:sword-cross',
    disabled: match.isStarting || !match.canStart,
    run: () => (rematch ? match.rematch() : match.startFight()),
  }
})
const locked = computed(() => !roomState.value || match.isFighting)
defineExpose({ mainAction, locked } satisfies Record<'mainAction' | 'locked', unknown>)
</script>

<template>
  <!-- Scene and tabs lay out straight in the window, like any other room. -->
  <div class="arena-room-detail contents">
    <ComponentLoader v-if="!roomState && controller.isLoading.value" label="Loading Arena…" />
    <Alert v-else-if="!roomState && controller.loadFailed.value" variant="destructive">
      <AlertTitle>Arena unavailable</AlertTitle>
      <AlertDescription>Your match could not be loaded. Try connecting again.</AlertDescription>
      <Button variant="outline" size="sm" class="mt-2 w-fit" @click="controller.retry()">
        Retry
      </Button>
    </Alert>
    <ArenaPreview
      v-else
      :match="match"
      :appearances="appearances"
      :scene-image-url="roomImageUrl ?? getRoomImageUrl(room.image_url)"
      :skills-enabled="controller.skillsEnabled.value"
      :pending-skills="controller.pendingSkills.value"
      :attacking-team="controller.attackingTeam.value"
      :attacking-fighter-id="controller.attackingFighterId.value"
      :damage-numbers="controller.damageNumbers.value"
      :skill-burst="controller.skillBurst.value"
      :active-action="controller.activeAction?.value"
      :combat-phase="controller.combatPhase?.value"
      @skill="controller.queueSkill"
      @view-dweller="emit('viewDweller', $event)"
    >
      <ArenaSupportPanel :match="match" />
      <template #journal><ArenaJournal :match="match" /></template>
    </ArenaPreview>
    <TerminalConfirmation
      :open="stopConfirmOpen"
      title="Stop Arena Fight"
      message="Stop this match? Fighters keep their current health and no rewards are awarded."
      confirm-label="Stop Fight"
      @confirm="confirmStop"
      @cancel="stopConfirmOpen = false"
    />
  </div>
</template>
