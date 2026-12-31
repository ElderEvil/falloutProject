<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { handleStoreError } from '@/core/utils/errorHandler'
import { Button } from '@/core/components/ui/button'
import { Badge } from '@/core/components/ui/badge'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import { useQuestStore } from '@/modules/progression/stores/quest'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { eligibleDwellers } from '@/modules/dwellers/models/eligibility'
import type { VaultQuest } from '../models/quest'
import { usePartySelection } from '../composables/usePartySelection'
import QuestRewardList from './QuestRewardList.vue'
import PartySlots from './party/PartySlots.vue'
import AvailableDwellers from './party/AvailableDwellers.vue'
import SupplySliders from './party/SupplySliders.vue'
import PartyOutlook from '@/modules/map/components/PartyOutlook.vue'
import { getClearanceOutlook, sumCombatPower } from '@/modules/map/utils/clearanceOutlook'

interface Props {
  modelValue: boolean
  quest: VaultQuest | null
  vaultId: string
  dwellers: DwellerShort[]
  currentParty: DwellerShort[]
  maxPartySize?: number
  title?: string
  subtitle?: string
  /** Cleared/pending badge state for the subtitle row; absent = plain-text subtitle. */
  subtitleStatus?: 'cleared' | 'pending'
  /** Status text shown inside the badge ('Cleared ×n' / 'Not cleared'). */
  subtitleLabel?: string
  details?: boolean
  sending?: boolean
  showSupplies?: boolean
  maxStimpaks?: number
  maxRadaways?: number
}

const {
  maxPartySize = 3,
  currentParty,
  dwellers,
  modelValue,
  quest,
  vaultId,
  title,
  subtitle,
  subtitleStatus,
  subtitleLabel,
  details = false,
  sending = false,
  showSupplies = false,
  maxStimpaks = 0,
  maxRadaways = 0,
} = defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'assign', dwellerIds: string[], supplies: { stimpaks: number; radaways: number }): void
  (e: 'start'): void
  (e: 'details'): void
}>()

const questStore = useQuestStore()

// Selection + supply state, shared with the dispatch (location-details) flow.
const {
  selectedDwellerIds,
  selectedStimpaks,
  selectedRadaways,
  stimpakMax,
  radawayMax,
  selectedDwellers,
  canSubmit,
  toggleDweller,
  setStimpaks,
  setRadaways,
  resetOnOpen,
  suppliesPayload,
} = usePartySelection({
  dwellers: () => dwellers,
  maxPartySize: () => maxPartySize,
  maxStimpaks: () => maxStimpaks,
  maxRadaways: () => maxRadaways,
})

const questEligibleIds = ref<string[]>([])
const eligibleDwellersError = ref<string | null>(null)
const isLoadingEligible = ref(false)
const retry = ref(0)

watch(
  [() => modelValue, () => quest?.id, () => vaultId, retry],
  async ([open, questId, vault], _, onCleanup) => {
    if (!open) return
    resetOnOpen(currentParty.map((d) => d.id))
    eligibleDwellersError.value = null
    questEligibleIds.value = []
    isLoadingEligible.value = Boolean(questId && vault)
    if (!questId || !vault) return

    let current = true
    onCleanup(() => {
      current = false
    })
    try {
      const eligible = await questStore.getEligibleDwellers(vault, questId)
      if (current) questEligibleIds.value = eligible.map((entry) => entry.id)
    } catch (error) {
      if (!current) return
      handleStoreError(error, 'Failed to load quest party options', false)
      eligibleDwellersError.value = 'Could not load the party.'
    } finally {
      if (current) isLoadingEligible.value = false
    }
  },
  { immediate: true }
)

// The rules live in models/eligibility: this modal supplies the roster, the cap and the
// server's clearance.
const roster = computed(() =>
  eligibleDwellers(dwellers, {
    feature: 'quest-party',
    slots: maxPartySize,
    selected: selectedDwellerIds.value,
    eligibleIds: quest ? questEligibleIds.value : undefined,
  })
)

const availableDwellers = computed(() => roster.value.candidates)
const blockedDwellers = computed(() => roster.value.blocked)

const selectionBlocker = computed(() => {
  if (isLoadingEligible.value) return 'Checking dweller eligibility…'
  if (eligibleDwellersError.value) return eligibleDwellersError.value
  if (canSubmit.value) return ''
  if (!availableDwellers.value.length) return 'No available dwellers.'
  return 'Select a dweller to continue.'
})

// Combat quests band the party at start exactly like a map clearance, but only CLEAN succeeds.
const encounter = computed(() => quest?.encounter ?? null)
const partyPower = computed<number | null>(() => {
  const powers = selectedDwellers.value.map((dweller) => dweller.combat_power)
  if (powers.length !== selectedDwellerIds.value.length) return null
  if (powers.some((power) => typeof power !== 'number' || !Number.isFinite(power))) return null
  return sumCombatPower(powers as number[])
})
const outlook = computed(() => {
  if (!encounter.value || partyPower.value === null || !selectedDwellerIds.value.length) return null
  return getClearanceOutlook({
    partyCount: selectedDwellerIds.value.length,
    partyPower: partyPower.value,
    minParty: encounter.value.min_party,
    requiredPower: encounter.value.required_power,
    completePower: encounter.value.complete_power,
  })
})
const outlookMessage = computed(() => {
  switch (outlook.value?.band) {
    case 'clean':
      return 'Expected to succeed, though a small chance of a mishap remains.'
    case 'costly':
      return 'Too weak: the quest fails and the party comes home injured.'
    case 'repelled':
      return 'Far too weak: the quest fails and the party comes home badly hurt.'
    case 'blocked': {
      const shortfall = outlook.value.shortfall
      return `Need ${shortfall} more dweller${shortfall === 1 ? '' : 's'}.`
    }
    default:
      return ''
  }
})

const close = () => {
  if (sending) return
  emit('update:modelValue', false)
}

const handleAssign = () => {
  emit('assign', selectedDwellerIds.value, suppliesPayload())
}

const handleStart = () => {
  emit('start')
}

const handleAssignAndStart = () => {
  emit('assign', selectedDwellerIds.value, suppliesPayload())
  emit('start')
}
</script>

<template>
  <TerminalModal
    :open="modelValue"
    :title="title ?? (quest ? `Start Quest: ${quest.title}` : 'Dispatch Dweller')"
    size="5xl"
    max-height="80"
    header-class="flex flex-shrink-0 flex-row items-center gap-3 border-b border-theme-primary/25 bg-theme-primary/5 p-6 pb-4 pr-12"
    footer-class="flex shrink-0 flex-col gap-2 border-t border-theme-primary/25 bg-surface-sunken/40 px-5 py-3 sm:flex-col"
    @update:open="!sending && emit('update:modelValue', $event)"
  >
    <template #header-extra>
      <Button
        v-if="details"
        variant="outline"
        size="xs"
        type="button"
        class="ml-auto font-mono text-xs font-bold"
        @click="emit('details')"
      >
        Details
      </Button>
    </template>
    <template #subheader>
      <div
        v-if="subtitle || subtitleStatus"
        class="flex flex-wrap items-center gap-2 border-b border-theme-primary/20 px-6 py-2 text-xs text-theme-primary/70"
      >
        <Badge
          v-if="subtitleStatus"
          :variant="subtitleStatus === 'cleared' ? 'default' : 'outline'"
          :class="
            subtitleStatus === 'cleared'
              ? 'border-theme-primary bg-theme-primary/10 text-theme-primary terminal-glow'
              : 'border-warning/60 text-warning'
          "
        >
          <Icon
            :icon="subtitleStatus === 'cleared' ? 'mdi:shield-check' : 'mdi:shield-outline'"
            class="h-3.5 w-3.5"
          />
          {{ subtitleLabel }}
        </Badge>
        <span v-if="subtitle">{{ subtitle }}</span>
      </div>
    </template>

    <div class="flex-1 overflow-y-auto overscroll-y-contain px-5 py-5" :inert="sending">
      <div class="party-modal-content">
        <PartySlots
          :selected-dwellers="selectedDwellers"
          :selected-count="selectedDwellerIds.length"
          :max-party-size="maxPartySize"
          @remove="toggleDweller"
        />

        <QuestRewardList
          v-if="quest && (quest.quest_rewards?.length || quest.rewards)"
          :rewards="quest.quest_rewards ?? []"
          :fallback-text="quest.rewards"
        />

        <PartyOutlook
          v-if="outlook"
          title="QUEST OUTLOOK"
          :band="outlook.band"
          :message="outlookMessage"
          :party-power="partyPower"
          :complete-power="encounter?.complete_power ?? null"
          complete-label="Succeeds at"
        />

        <AvailableDwellers
          :dwellers="availableDwellers"
          :blocked="blockedDwellers"
          :selected-ids="selectedDwellerIds"
          :max-party-size="maxPartySize"
          :is-loading="isLoadingEligible"
          :show-eligible-badge="!!quest && roster.candidates.length > 0"
          :error="eligibleDwellersError"
          @toggle="toggleDweller"
        />

        <!-- Quest Duration Info -->
        <div
          v-if="quest && (quest.estimated_duration_minutes ?? quest.duration_minutes)"
          class="quest-duration"
        >
          <Icon icon="mdi:clock-outline" class="inline-icon" />
          Estimated Duration:
          {{ quest.estimated_duration_minutes ?? quest.duration_minutes }} minutes
        </div>
      </div>

      <SupplySliders
        v-if="showSupplies"
        :selected-stimpaks="selectedStimpaks"
        :selected-radaways="selectedRadaways"
        :max-stimpaks="maxStimpaks"
        :max-radaways="maxRadaways"
        :stimpak-max="stimpakMax"
        :radaway-max="radawayMax"
        @update:stimpaks="setStimpaks"
        @update:radaways="setRadaways"
      />
    </div>

    <template #footer>
      <p
        role="status"
        class="text-xs text-theme-primary/80"
        :class="{ 'sr-only': !selectionBlocker }"
      >
        {{ selectionBlocker }}
      </p>
      <Button v-if="eligibleDwellersError" variant="outline" @click="retry++"
        >Retry loading party</Button
      >
      <TerminalModalActions
        cancel-label="Cancel"
        :cancel-disabled="sending"
        :confirm-label="sending ? 'Sending party…' : quest ? 'Start Quest' : 'Dispatch'"
        confirm-icon="mdi:check"
        :confirm-disabled="sending || !!selectionBlocker"
        @cancel="close"
        @confirm="quest ? handleAssignAndStart() : handleAssign()"
      />
    </template>
  </TerminalModal>
</template>

<style scoped>
.party-modal-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.inline-icon {
  font-size: 1.2rem;
}

.quest-duration {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  background: rgba(var(--color-theme-primary-rgb), 0.08);
  border: 1px solid var(--color-theme-accent);
  border-radius: 6px;
  color: var(--color-theme-accent);
  font-size: 0.9rem;
}
</style>
