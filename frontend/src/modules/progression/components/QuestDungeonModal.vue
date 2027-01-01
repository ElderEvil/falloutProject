<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { Button } from '@/core/components/ui/button'
import { getErrorMessage } from '@/core/utils/errorHandler'
import SiteCombatScene from '@/modules/exploration/components/SiteCombatScene.vue'
import ExpeditionRoomStepper from '@/modules/exploration/components/ExpeditionRoomStepper.vue'
import { fetchCurrentRoom, playRoom } from '../api/quest'
import { useToast } from '@/core/composables/useToast'
import { useSound } from '@/core/composables/useSound'
import { getQuestDungeonAmbience } from '@/core/audio/soundManifest'
import { getQuestConversation } from '../models/questDialogues'
import { getQuestRoomPlan, getQuestRoomScene } from '../models/questRooms'
import type { DungeonAction, DungeonRoom, VaultQuest } from '../models/quest'
import QuestDialogue from './QuestDialogue.vue'
import QuestRoomScene from './QuestRoomScene.vue'

const props = defineProps<{ quest: VaultQuest; vaultId: string }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const { playAmbience, stopAmbience, playSound, stopSound } = useSound()
const { toasts, remove } = useToast()
const room = ref<DungeonRoom | null>(null)
const busy = ref(false)
const playing = ref(false)
const confirming = ref(false)
const error = ref('')
let disposed = false
const DUNGEON_CUES = ['questRoomSelect', 'questDialogueChoice', 'questObjectiveUpdate'] as const
function playCue(key: (typeof DUNGEON_CUES)[number]) {
  for (const cue of DUNGEON_CUES) stopSound(cue)
  playSound(key, 'ui')
}
onBeforeUnmount(() => {
  disposed = true
  stopAmbience()
  for (const cue of DUNGEON_CUES) stopSound(cue)
})
const locked = computed(() => busy.value || playing.value)
const combat = computed(() => room.value?.combat_state)
const members = computed(() =>
  room.value?.members?.map((member, i) => ({
    ...member,
    skill: combat.value?.fighters[i]?.active_skill,
  }))
)
// In the footer, so a small screen never has to scroll to act.
const advanceLabel = computed(() => {
  if (!room.value?.node || result.value || error.value) return ''
  if (combat.value) return combat.value.next_attack_team === 'A' ? 'Attack' : 'Enemy turn'
  return room.value.node.kind === 'finale' ? 'Complete and return' : ''
})
const roomPlan = computed(() => getQuestRoomPlan(props.quest.title, room.value?.room_name))
const roomScene = computed(() =>
  getQuestRoomScene(props.quest.title, room.value?.room_name ?? null)
)
const roomDialogue = computed(() => {
  const step = roomPlan.value?.dialogueStep
  return step ? getQuestConversation(props.quest.title, step) : null
})
const result = computed(() => {
  switch (room.value?.status) {
    case 'cleared':
      return 'Area secured. Claim your rewards when the party gets home.'
    case 'retreated':
      return 'The party is returning without rewards.'
    case 'defeated':
      return 'Everyone was knocked out. The party is returning without rewards.'
    case 'outbound':
      return 'The party is still travelling.'
    default:
      return ''
  }
})

async function sync(action?: DungeonAction['action'], fighter_id?: string, choice_id?: string) {
  if (locked.value) return
  busy.value = true
  error.value = ''
  confirming.value = false
  const current = room.value
  // The arrival notice has done its job and would cover the room.
  if (action === 'enter')
    toasts.value
      .filter((toast) => toast.action && toast.message.includes(props.quest.title))
      .forEach((toast) => remove(toast.id))
  try {
    const next =
      action && current
        ? await playRoom(props.vaultId, props.quest.id, {
            run_id: current.run_id,
            expected_room: current.room_index,
            expected_turn: current.turn,
            action,
            fighter_id,
            choice_id,
          })
        : await fetchCurrentRoom(props.vaultId, props.quest.id)
    if (disposed) return
    room.value = next
    if (!next) error.value = 'This attempt has ended. Return to the quest board.'
    if (next) {
      const enteredRoom =
        !!current &&
        next.status === 'playing' &&
        (current.status === 'waiting' || next.room_index !== current.room_index)
      if (action === 'resolve' && choice_id) playCue('questDialogueChoice')
      else if (enteredRoom) playCue('questRoomSelect')
      if (next.status === 'cleared' && current?.status !== 'cleared')
        playCue('questObjectiveUpdate')
    }
    if ((next?.status !== current?.status && action) || !next) emit('changed')
    if (!next?.combat_state) playing.value = false
  } catch (cause) {
    error.value = getErrorMessage(cause)
    room.value = null
    playing.value = false
  } finally {
    busy.value = false
  }
}
onMounted(() => {
  playAmbience(getQuestDungeonAmbience(props.quest.title))
  void sync()
})
</script>

<template>
  <TerminalModal
    :open="true"
    :title="quest.title"
    size="5xl"
    max-height="90"
    @update:open="!$event && !busy && emit('close')"
  >
    <div
      class="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4 font-mono sm:p-5 text-theme-primary short-landscape:space-y-2 short-landscape:px-3 short-landscape:py-2"
      :class="
        combat &&
        'short-landscape:grid short-landscape:grid-cols-[2fr_3fr] short-landscape:content-start short-landscape:gap-2 short-landscape:space-y-0'
      "
      :aria-busy="busy"
    >
      <div v-if="error" role="alert">
        {{ error }} <Button variant="outline" @click="sync()">Reload room</Button>
      </div>
      <p v-else-if="!room" role="status">Checking party position…</p>
      <p v-else-if="result" role="status">{{ result }}</p>
      <template v-else-if="room.status === 'waiting'">
        <QuestRoomScene :scene="roomScene" :heading="quest.title" />
        <p>
          Your party has arrived. Explore {{ room.room_total }} rooms, then return home to claim
          rewards.
        </p>
      </template>
      <template v-else-if="room.node">
        <QuestRoomScene
          v-if="!combat"
          :scene="roomScene"
          :heading="room.room_name || quest.title"
          :class="(room.node.options?.length || roomDialogue) && 'short-landscape:hidden'"
        />
        <ExpeditionRoomStepper
          class="short-landscape:hidden"
          :rooms="
            Array.from({ length: room.room_total }, (_, i) =>
              i === room!.room_index ? room!.room_name || 'Current room' : 'Room ' + (i + 1)
            )
          "
          :current="room.room_index"
        />
        <div
          class="flex flex-wrap gap-2"
          :class="combat && 'short-landscape:col-start-1 short-landscape:gap-1'"
        >
          <div
            v-for="m in members"
            :key="m.id"
            class="min-w-40 flex-1 rounded border border-theme-primary/35 bg-theme-primary/5 p-2 text-sm short-landscape:px-1.5 short-landscape:py-1"
          >
            <div class="flex flex-wrap justify-between gap-1">
              <strong>{{ m.name }}</strong
              ><span>{{ m.health ? m.health + '/' + m.max_health + ' HP' : 'Knocked out' }}</span>
            </div>
            <div
              v-if="m.health"
              class="mt-1 flex flex-wrap gap-1 *:text-sm *:disabled:border-dashed *:disabled:bg-transparent *:disabled:text-theme-primary/80 *:disabled:opacity-100 short-landscape:mt-0"
            >
              <Button
                v-if="m.skill"
                size="xs"
                variant="outline"
                :disabled="locked || m.skill.charge < 100 || combat?.next_attack_team !== 'A'"
                @click="sync('resolve', m.id)"
                >{{ m.skill.name }} · {{ m.skill.charge }}%</Button
              >
              <Button
                v-if="room.supplies.stimpaks"
                size="xs"
                variant="outline"
                :disabled="locked || m.health >= m.max_health"
                @click="sync('stimpak', m.id)"
                >Stimpak ×{{ room.supplies.stimpaks }}</Button
              >
              <Button
                v-if="room.supplies.radaways && m.accepts_radaway && m.radiation"
                size="xs"
                variant="outline"
                :disabled="locked"
                @click="sync('radaway', m.id)"
                >RadAway ×{{ room.supplies.radaways }}</Button
              >
            </div>
          </div>
        </div>
        <div
          v-if="combat"
          class="h-[32dvh] min-h-44 short-landscape:sticky short-landscape:top-0 short-landscape:col-start-2 short-landscape:row-span-4 short-landscape:row-start-1 short-landscape:h-[calc(100dvh-10.5rem)]"
        >
          <SiteCombatScene
            :room="{ ...room, site_name: room.room_name || quest.title, status: 'in_room' }"
            :scene-image="roomScene ? { src: roomScene.file, alt: roomScene.label } : null"
            :running="true"
            :loading="busy"
            @playing="playing = $event"
          />
        </div>
        <p
          v-if="room.room_flavor"
          class="text-base text-theme-primary"
          :class="combat && 'short-landscape:hidden'"
        >
          {{ room.room_flavor }}
        </p>
        <p v-if="room.outcome" role="status" class="text-sm text-theme-primary/80">
          {{ room.outcome }}
        </p>
        <h3 class="font-bold short-landscape:text-sm" :class="combat && 'short-landscape:sr-only'">
          {{ room.node.question || room.node.prompt }}
        </h3>
        <div v-if="room.node.options?.length" class="flex flex-wrap gap-2">
          <Button
            v-for="option in room.node.options"
            :key="option.id"
            class="hover:bg-surface-hover hover:text-theme-primary short-landscape:h-auto short-landscape:min-h-10 short-landscape:min-w-40 short-landscape:flex-1 short-landscape:flex-col short-landscape:gap-0 short-landscape:py-1.5 short-landscape:leading-tight short-landscape:whitespace-normal"
            :disabled="locked"
            @click="sync('resolve', undefined, option.id)"
          >
            {{ option.label }}
            <span v-if="option.success_odds != null" class="font-normal capitalize"
              ><span class="short-landscape:hidden">· </span>{{ option.stat }}
              {{ Math.round(option.success_odds * 100) }}%</span
            >
          </Button>
        </div>
        <QuestDialogue
          v-if="roomDialogue && !combat"
          :key="room.room_index"
          :conversation="roomDialogue"
        />
      </template>
    </div>
    <template #footer>
      <template v-if="confirming">
        <p>Return without rewards?</p>
        <Button variant="outline" @click="confirming = false">Stay</Button>
        <Button @click="sync('retreat')">Confirm retreat</Button>
      </template>
      <template v-else>
        <Button
          v-if="room && !result"
          variant="outline"
          :disabled="locked"
          @click="confirming = true"
          >Retreat</Button
        >
        <Button variant="outline" :disabled="busy" @click="emit('close')">{{
          result || error ? 'Back to quests' : 'Close and resume later'
        }}</Button>
        <Button v-if="room?.status === 'waiting'" :disabled="busy" @click="sync('enter')"
          >Enter first room</Button
        >
        <Button v-if="advanceLabel" :disabled="locked" @click="sync('resolve')">{{
          advanceLabel
        }}</Button>
      </template>
    </template>
  </TerminalModal>
</template>
