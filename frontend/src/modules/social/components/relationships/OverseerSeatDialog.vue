<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { usePetitionBoardStore } from '../../stores/petitionBoard'

const boardStore = usePetitionBoardStore()
const toast = useToast()
const error = ref<string | null>(null)

// Assignment asks; the chair is never taken silently, and a refusal keeps the offer on screen.
const offer = computed(() => boardStore.seatOffer)
const open = computed(() => offer.value !== null)
const title = computed(() =>
  offer.value ? `Seat ${offer.value.name} as Overseer?` : 'Appoint an Overseer'
)
const message = computed(() => {
  const name = offer.value?.name ?? 'This dweller'
  return `${name} is posted in the Overseer's Office. Give them the chair? A seated Overseer with Charisma above 8 opens a second petition case; without one, petitions run at a single case.`
})

watch(offer, () => {
  error.value = null
})

async function confirm(): Promise<void> {
  const pending = offer.value
  if (!pending || boardStore.acting) return
  error.value = null
  try {
    const seated = await boardStore.appoint(pending.vaultId, pending.dwellerId)
    toast.success(`${seated.name} takes the chair — authority ${seated.authority}.`)
  } catch (caught) {
    // A refusal belongs to the offer that asked; a replacement offer must not inherit it.
    if (offer.value !== pending) return
    error.value = getErrorMessage(caught)
  }
}

function cancel(): void {
  error.value = null
  boardStore.dismissSeatOffer()
}
</script>

<template>
  <TerminalConfirmation
    :open="open"
    :title="title"
    :message="message"
    confirm-label="Appoint as Overseer"
    :error="error"
    @confirm="confirm"
    @cancel="cancel"
  />
</template>
