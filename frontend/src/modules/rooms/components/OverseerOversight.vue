<script setup lang="ts">
import { computed, onMounted, useTemplateRef, watch } from 'vue'
import { Button } from '@/core/components/ui/button'
import { useObjectivesStore } from '@/modules/progression/stores/objectives'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useNow } from '@/core/composables/useNow'
import ComplaintDesk from '@/modules/social/components/relationships/ComplaintDesk.vue'
import OrderDesk from '@/modules/social/components/relationships/OrderDesk.vue'
import { governanceLines, officeHint } from '@/modules/social/models/petition'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import { useVaultStore } from '@/modules/vault/stores/vault'
import type { RoomPanel } from '../models/roomParts'
import RoomTabs from './RoomTabs.vue'

/** The Office's tabs: its two desks, then whatever tabs any room has. */
const props = defineProps<{ vaultId: string; tabs: Array<{ value: string; label: string }> }>()
const tab = defineModel<string | number>({ required: true })

const objectives = useObjectivesStore()
const readyCount = computed(() =>
  objectives.objectivesVaultId === props.vaultId ? objectives.claimableObjectives.length : 0
)
watch(
  () => (tab.value === 'work' ? props.vaultId : null),
  (id) => {
    if (id)
      void objectives
        .fetchObjectives(id)
        .catch((error) => handleStoreError(error, 'Could not refresh objective rewards'))
  },
  { immediate: true }
)

const boardStore = usePetitionBoardStore()
const vaultStore = useVaultStore()
const now = useNow(30_000)
const order = useTemplateRef<RoomPanel>('order')
const complaints = useTemplateRef<RoomPanel>('complaints')

const board = computed(() => boardStore.boardFor(props.vaultId))
// A failed read is recoverable in place; reopening the room must not be the only way back.
const readFailed = computed(() => !board.value && boardStore.boardFailedFor(props.vaultId))
const governance = computed(() => (board.value ? governanceLines(board.value, now.value) : null))

const allTabs = computed(() => {
  const desks = []
  // Vault 66 has no Overseer, so nobody gives orders there.
  if (!board.value || board.value.orders) desks.push({ value: 'order', label: 'Daily order' })
  if (board.value) {
    const open = board.value.cases.length
    desks.push({ value: 'complaints', label: open ? `Complaints (${open})` : 'Complaints' })
  }
  return [...desks, ...props.tabs]
})

/** Open on the decision the map pointed at, unless the player already picked a tab. */
function openDecision(): void {
  if (tab.value !== 'order' || !board.value) return
  if (!board.value.orders || officeHint(board.value, now.value)?.tab === 'complaints')
    tab.value = 'complaints'
}
async function load(): Promise<void> {
  // The map usually read the board already; a refresh must not move a player who is deciding.
  const known = board.value !== null
  if (known) openDecision()
  if (props.vaultId && (await boardStore.fetchBoard(props.vaultId)) && !known) openDecision()
}
onMounted(load)
watch(() => props.vaultId, load)
// Pausing freezes the order's clock and resuming moves its deadline.
watch(
  () => vaultStore.gameState?.is_paused,
  (paused, before) => {
    if (before !== undefined && paused !== before) void boardStore.fetchBoard(props.vaultId)
  }
)

const desk = computed(() => ({ order: order.value, complaints: complaints.value })[tab.value])
defineExpose({
  /** Undefined on the tabs every room has, where the room decides. */
  mainAction: computed(() =>
    tab.value === 'order' || tab.value === 'complaints'
      ? (desk.value?.mainAction ?? null)
      : undefined
  ),
  back: computed(() => desk.value?.back ?? null),
})
</script>

<template>
  <RoomTabs v-model="tab" class="overseer-oversight" :tabs="allTabs">
    <template #order>
      <p v-if="readFailed" role="alert" class="office-failed flex items-center gap-3 text-base">
        Couldn’t load the Office.
        <Button variant="outline" size="sm" @click="load()">Try again</Button>
      </p>
      <p v-else-if="!board" role="status" class="text-base text-muted-foreground">
        Checking the Office…
      </p>
      <template v-else>
        <p v-if="board.election" class="governance text-sm text-muted-foreground">
          {{ governance?.clock }}<br />{{ governance?.record }}
        </p>
        <OrderDesk ref="order" :vault-id="vaultId" :board="board" />
      </template>
    </template>
    <template #complaints>
      <p v-if="board?.assembly" class="governance text-sm text-muted-foreground">
        {{ governance?.clock }}<br />{{ governance?.record }}
      </p>
      <ComplaintDesk v-if="board" ref="complaints" :vault-id="vaultId" :board="board" />
    </template>
    <template #work>
      <slot name="work" />
      <RouterLink
        v-if="readyCount"
        :to="{
          path: `/vault/${vaultId}/objectives`,
          query: { tab: objectives.claimableObjectives[0]?.category },
        }"
        class="rounded border border-theme-primary px-3 py-2 text-center font-bold text-theme-primary hover:bg-theme-primary/10"
      >
        Review {{ readyCount }} objective {{ readyCount === 1 ? 'reward' : 'rewards' }}
      </RouterLink>
    </template>
    <template #crew><slot name="crew" /></template>
  </RoomTabs>
</template>
