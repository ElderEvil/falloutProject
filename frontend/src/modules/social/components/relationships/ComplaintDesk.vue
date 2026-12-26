<script setup lang="ts">
import { computed, onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { useToast } from '@/core/composables/useToast'
import { ApiError } from '@/core/utils/api'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { petitionApi } from '../../api/petition'
import {
  gettingWorse,
  type PetitionBoard,
  type PetitionCase,
  type PetitionOption,
} from '../../models/petition'
import { useStepFocus } from '../../composables/useStepFocus'
import { usePetitionBoardStore } from '../../stores/petitionBoard'
import PetitionPanel from './PetitionPanel.vue'

const props = defineProps<{ vaultId: string; board: PetitionBoard }>()

const boardStore = usePetitionBoardStore()
const vaultStore = useVaultStore()
const { filter: dwellers } = useDwellerStore()
const toast = useToast()

const review = ref<{ petition: PetitionCase; option: PetitionOption } | null>(null)
const saving = ref(false)
useStepFocus(useTemplateRef<HTMLElement>('root'), () => (review.value ? 'review' : 'list'))

const caps = computed(() => vaultStore.loadedVaults[props.vaultId]?.bottle_caps ?? 0)
const residentOf = (id: string) => dwellers.allDwellers.find((entry) => entry.id === id)
const nameOf = (id: string) => residentOf(id)?.first_name ?? 'Dweller'
const names = computed(() => {
  const petition = review.value?.petition
  return petition
    ? { requester: nameOf(petition.requester_id), subject: nameOf(petition.subject_id) }
    : { requester: '', subject: '' }
})
const pair = computed(() => `${names.value.requester} and ${names.value.subject}`)

const auth = useAuthStore()
let context = 0
function invalidate() {
  context++
  review.value = null
  saving.value = false
}
watch([() => props.vaultId, () => auth.sessionGeneration], invalidate, { flush: 'sync' })
onScopeDispose(invalidate)

async function settle(): Promise<void> {
  if (!review.value || saving.value) return
  const { vaultId } = props
  const { petition, option } = review.value
  // A poll can swap the pair mid-request; name the people who were decided on.
  const { subject } = names.value
  const both = pair.value
  const started = context
  let saved = false
  saving.value = true
  try {
    const ruling = await petitionApi.rule(vaultId, petition.relationship_id, option.key)
    if (started !== context) return
    saved = true
    toast.success(
      ruling.option_key === 'separate'
        ? `${subject} needs a new job.`
        : `${both} get along better. You spent ${ruling.caps_spent} caps.`
    )
    if (ruling.caps_spent) void vaultStore.refreshVault(vaultId)
  } catch (error) {
    if (started !== context) return
    if (!(error instanceof ApiError && error.status === 409)) {
      toast.error(getErrorMessage(error))
      return
    }
    toast.warning('Things changed. Review the latest choices.')
  } finally {
    if (started === context) saving.value = false
  }
  review.value = null
  // Reports failure by return value, not by throwing.
  if (!(await boardStore.fetchBoard(vaultId)) && saved && started === context)
    toast.warning('Your decision is saved, but the Office did not refresh. Open it again.')
}

const mainAction = computed(() => {
  if (!review.value) return null
  const { cost_caps: cost } = review.value.option
  return {
    label: saving.value
      ? 'Saving decision…'
      : cost
        ? `Spend ${cost} caps`
        : `Move ${names.value.subject}`,
    icon: 'mdi:check',
    disabled: saving.value,
    run: settle,
  }
})
const back = () => {
  review.value = null
}
defineExpose({ mainAction, back: computed(() => (review.value ? back : null)) })
</script>

<template>
  <section ref="root" class="complaint-desk flex flex-col gap-5" aria-label="Complaints">
    <div v-if="review" class="petition-review mx-auto flex max-w-2xl flex-col gap-3 p-4 text-base">
      <h3 tabindex="-1" class="outline-none text-xl font-bold text-theme-primary">
        {{
          review.option.cost_caps
            ? `Spend ${review.option.cost_caps} caps to help ${pair}?`
            : `Move ${names.subject} out of the room?`
        }}
      </h3>
      <p>
        {{
          review.option.cost_caps
            ? review.option.detail
            : `${names.subject} leaves the room and needs a new job.`
        }}
      </p>
    </div>
    <h3
      v-else-if="!board.cases.length"
      tabindex="-1"
      class="petition-empty py-6 text-center text-lg outline-none"
    >
      No complaints right now.
    </h3>
    <template v-else>
      <PetitionPanel
        v-for="petition in board.cases"
        :key="petition.relationship_id"
        :petition-case="petition"
        :requester="residentOf(petition.requester_id)"
        :subject="residentOf(petition.subject_id)"
        :worsening="gettingWorse(board, petition)"
        :caps="caps"
        @review="review = { petition, option: $event }"
      />
    </template>
  </section>
</template>
