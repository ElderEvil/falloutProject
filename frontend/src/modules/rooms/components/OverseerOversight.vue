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
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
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
    if (props.vaultId && !boardStore.boardFor(props.vaultId)) void loadBoard()
  }
)

/** A ruling changes the pair behind the case, so re-read the board the panels came from. */
async function refreshAfterRuling(): Promise<void> {
  try {
    await loadBoard()
  } catch {
    toast.warning('Ruled, but the desk did not refresh. Reopen the room to see the new state.')
  }
}

/** Clear the chair; the store re-reads the board so capacity drops back at once. */
async function recallOverseer(): Promise<void> {
  if (!props.vaultId || boardStore.acting) return
  try {
    await boardStore.recall(props.vaultId)
    toast.success('The chair is vacant. Petitions run at one case until someone is appointed.')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
</script>
