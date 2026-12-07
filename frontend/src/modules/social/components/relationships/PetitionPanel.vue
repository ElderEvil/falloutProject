<template>
  <Card
    class="petition-panel gap-0 rounded-lg border-2 border-danger/30 bg-danger/5 p-4 shadow-none ring-0"
  >
    <div class="flex flex-wrap items-center gap-2">
      <Icon icon="mdi:gavel" class="h-5 w-5 shrink-0 text-danger" :ariaHidden="true" />
      <h3 class="text-base font-bold text-theme-primary">Petition</h3>
      <Badge variant="destructive" class="petition-tier text-[0.625rem]">{{ tierLabel }}</Badge>
      <span class="ml-auto text-xs text-theme-primary/60">
        {{ requesterName }} vs {{ subjectName }}
      </span>
    </div>

    <p class="petition-neglect mt-1 h-4 text-xs leading-4" :class="neglectClass">
      {{ neglect ?? '' }}
    </p>

    <blockquote class="mt-2 border-l-2 border-danger/40 pl-3 text-sm text-theme-primary/80">
      {{ quote }}
    </blockquote>

    <ul class="mt-3 flex flex-col gap-2">
      <li
        v-for="option in options"
        :key="option.key"
        class="petition-option flex flex-wrap items-center gap-3 rounded border border-theme-primary/20 bg-surface-sunken px-3 py-2"
      >
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2 text-sm font-bold text-theme-primary">
            {{ option.label }}
            <span
              class="petition-cost rounded border border-theme-primary/30 px-1.5 py-0.5 text-[0.65rem] tracking-[0.08em]"
            >
              {{ petitionCostLabel(option.cost_caps) }}
            </span>
          </div>
          <p class="text-xs text-theme-primary/60">{{ option.detail }}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          :disabled="pendingKey !== null"
          :aria-label="`Rule: ${option.label}`"
          @click="rule(option)"
        >
          {{ pendingKey === option.key ? 'Ruling…' : 'Rule' }}
        </Button>
      </li>
    </ul>
  </Card>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import { useToast } from '@/core/composables/useToast'
import { ApiError } from '@/core/utils/api'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { petitionApi } from '../../api/petition'
import {
  neglectLabel,
  neglectSouring,
  petitionCostLabel,
  type PetitionCase,
  type PetitionOption,
  type PetitionOptionKey,
  type PetitionRuling,
} from '../../models/petition'
import { TENSION_TIER_LABEL } from '../../models/relationship'

const props = defineProps<{
  vaultId: string
  petitionCase: PetitionCase
  graceTicks: number
  souringDecaysAffinity: boolean
  requesterName: string
  subjectName: string
}>()

const emit = defineEmits<{ (e: 'refresh'): void }>()
const toast = useToast()
// In-flight state is per panel: a ruling on one case must not freeze its neighbours.
const pendingKey = ref<PetitionOptionKey | null>(null)

const options = computed(() => props.petitionCase.options)
const quote = computed(() => props.petitionCase.quote)
const tierLabel = computed(() => TENSION_TIER_LABEL[props.petitionCase.tier])
const neglect = computed(() =>
  neglectLabel(props.petitionCase.neglected_ticks, props.graceTicks, props.souringDecaysAffinity)
)
const neglectClass = computed(() =>
  neglectSouring(props.petitionCase.neglected_ticks, props.graceTicks, props.souringDecaysAffinity)
    ? 'text-warning'
    : 'text-theme-primary/60'
)

/** Say what the ruling changed and what it cost, in the board's copy style. */
function outcome(ruling: PetitionRuling, subjectName: string): string {
  const cost = ruling.caps_spent === 0 ? 'No caps spent' : `−${ruling.caps_spent} caps`
  if (ruling.option_key === 'separate') {
    return `${subjectName} moved out of the room. ${cost}.`
  }
  return `They agreed to reconcile. ${cost}, affinity now ${ruling.affinity}.`
}

async function rule(option: PetitionOption) {
  const current = props.petitionCase
  if (pendingKey.value !== null) return
  // A poll can swap the case mid-request; name the subject that was ruled.
  const subjectName = props.subjectName
  pendingKey.value = option.key
  try {
    const ruling = await petitionApi.rule(props.vaultId, current.relationship_id, option.key)
    toast.success(outcome(ruling, subjectName))
    emit('refresh')
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      toast.warning('That petition is no longer open. The board has been refreshed.')
      emit('refresh')
    } else {
      toast.error(getErrorMessage(error))
    }
  } finally {
    pendingKey.value = null
  }
}
</script>
