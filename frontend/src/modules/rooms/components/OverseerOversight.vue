<template>
  <section class="overseer-oversight section space-y-3">
    <OversightHeader
      v-if="board"
      :board="board"
      :recalling="boardStore.acting"
      @recall="recallOverseer"
    />

    <PetitionPanel
      v-for="openCase in cases"
      :key="openCase.relationship_id"
      :vault-id="vaultId"
      :petition-case="openCase"
      :grace-ticks="board?.grace_ticks ?? 0"
      :souring-decays-affinity="board?.souring_decays_affinity ?? false"
      :requester-name="dwellerName(openCase.requester_id)"
      :subject-name="dwellerName(openCase.subject_id)"
      @refresh="refreshAfterRuling"
    />

    <p
      v-if="board && cases.length === 0"
      class="petition-empty text-sm leading-6 text-theme-primary/60"
    >
      No petition on the desk. A tension pair files one here once it shares a room and its affinity
      drops far enough.
    </p>

    <p
      v-if="readFailed"
      class="petition-failed flex flex-wrap items-center gap-3 text-sm text-theme-primary/70"
    >
      The desk did not load — the petitions are still on it.
      <Button
        variant="outline"
        size="sm"
        aria-label="Retry loading the petition desk"
        @click="loadBoard()"
      >
        Retry
      </Button>
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { Button } from '@/core/components/ui/button'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import OversightHeader from '@/modules/social/components/relationships/OversightHeader.vue'
import PetitionPanel from '@/modules/social/components/relationships/PetitionPanel.vue'

const props = defineProps<{ vaultId: string }>()

const boardStore = usePetitionBoardStore()
const { filter: dwellerStore } = useDwellerStore()
const toast = useToast()

// The Office is where a conflict is ruled on, so the board lives here rather than in the
// Tensions tab: the room that holds the chair is the room that resolves the case.
const board = computed(() => boardStore.boardFor(props.vaultId))
const cases = computed(() => board.value?.cases ?? [])
// A failed read is recoverable in place; reopening the room must not be the only way back.
const readFailed = computed(() => !board.value && boardStore.boardFailedFor(props.vaultId))

const dwellerName = (dwellerId: string): string =>
  dwellerStore.allDwellers.find((entry) => entry.id === dwellerId)?.first_name ?? 'Dweller'

const loadBoard = (): Promise<boolean> =>
  props.vaultId ? boardStore.fetchBoard(props.vaultId) : Promise.resolve(false)

onMounted(() => {
  void loadBoard()
})

watch(
  () => props.vaultId,
  () => {
    // Always re-read: a cached board can belong to the vault we just came back from, and the
    // pending read for the other vault would replace it anyway.
    if (props.vaultId) void loadBoard()
  }
)

/** A ruling changes the pair behind the case, so re-read the board the panels came from. */
async function refreshAfterRuling(): Promise<void> {
  // `fetchBoard` reports failure by return value, not by throwing.
  if (!(await loadBoard())) {
    toast.warning('Ruled, but the desk did not refresh. Retry to see the new state.')
  }
}

/** Clear the chair; the store re-reads the board so capacity drops back at once. */
async function recallOverseer(): Promise<void> {
  if (!props.vaultId || boardStore.acting) return
  try {
    await boardStore.recall(props.vaultId)
    toast.success('The chair is vacant. Petitions run at one case until someone is appointed.')
    // The Recall itself landed; only the follow-up read can fail, and the retry covers it.
    if (!boardStore.boardFor(props.vaultId)) {
      toast.warning('Seat cleared, but the desk did not refresh. Retry to see the new state.')
    }
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
</script>
