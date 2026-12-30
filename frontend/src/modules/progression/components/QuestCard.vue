<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import ProgressionCard from './ProgressionCard.vue'
import { Progress } from '@/core/components/ui/progress'
import { useNow } from '@/core/composables/useNow'
import { formatClock } from '@/core/utils/format'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { getDwellerDisplayName } from '@/modules/dwellers/models/dweller'
import {
  linearProgress,
  parseStartTimeMs,
} from '@/modules/exploration/composables/useExplorationProgress'
import {
  QUEST_TYPE_COLORS,
  isStateQuestCategory,
  questLegEndsAt,
  questTypeLabel,
  rushBottlesLabel,
} from '../models/quest'
import { questDestinations } from '@/modules/map/utils/questTracks'
import { getQuestPlace } from '../models/questPlaces'
import type { QuestPartyMember, QuestRequirement, VaultQuest } from '../models/quest'
import QuestRewardList from './QuestRewardList.vue'
import QuestRequirementList from './QuestRequirementList.vue'

const questStore = useQuestStore()
const dwellerFilterStore = useDwellerFilterStore()

interface Props {
  quest: VaultQuest
  vaultId: string
  status: 'available' | 'active' | 'returning' | 'ready' | 'completed' | 'locked'
  partyMembers?: DwellerShort[]
  isLocked?: boolean
  /** Bottles in storage; `null` means the count has not loaded yet (not "none"). */
  nukaColaCount?: number | null
}

const {
  partyMembers,
  isLocked = false,
  nukaColaCount = null,
  quest,
  status,
  vaultId,
} = defineProps<Props>()

const emit = defineEmits<{
  start: [questId: string]
  claim: [questId: string]
  assignParty: [questId: string]
  dungeon: [questId: string]
  rush: [questId: string]
}>()

const now = useNow(1000)

const remainingMs = computed(() => {
  if (status !== 'active' && status !== 'returning') return null
  const endMs = questLegEndsAt(quest)
  return endMs === null ? null : Math.max(0, endMs - now.value)
})

const timeRemaining = computed(() =>
  remainingMs.value === null
    ? null
    : formatClock(Math.ceil(remainingMs.value / 1000), { showHours: true })
)

const questProgress = computed(() => {
  void now.value
  if (!quest.started_at || !quest.duration_minutes) return 0

  const start = parseStartTimeMs(quest.started_at)
  return linearProgress(start, start + quest.duration_minutes * 60 * 1000, Date.now())
})

const returnProgress = computed(() => {
  void now.value
  if (!quest.return_started_at || !quest.return_completes_at) return 0

  return linearProgress(
    parseStartTimeMs(quest.return_started_at),
    parseStartTimeMs(quest.return_completes_at),
    Date.now()
  )
})

const displayedQuestProgress = computed(() => {
  if (status === 'ready') return 100
  if (status === 'returning') return returnProgress.value
  return questProgress.value
})
const questProgressLabel = computed(() => {
  if (status === 'returning') return `${Math.round(displayedQuestProgress.value)}% home`
  return `${Math.round(displayedQuestProgress.value)}% complete`
})

const hasParty = computed(() => partyMembers && partyMembers.length > 0)
const isStateQuest = computed(() => isStateQuestCategory(quest.quest_category))
const questPlace = computed(() => getQuestPlace(quest))

const typeColor = computed(() => {
  return QUEST_TYPE_COLORS[quest.quest_type] || QUEST_TYPE_COLORS.side
})

const categoryIcons: Record<string, string> = {
  building: 'mdi:home-group',
  collection: 'mdi:package-variant',
  combat: 'mdi:sword-cross',
  exploration: 'mdi:compass',
  population: 'mdi:account-group',
  training: 'mdi:dumbbell',
}
const questIcon = computed(() => categoryIcons[quest.quest_category ?? ''] ?? 'mdi:flag')
const iconLabel = computed(() =>
  [`${questTypeLabel(quest.quest_type)} quest`, quest.quest_category].filter(Boolean).join(' · ')
)

const isChainQuest = computed(() => {
  return quest.chain_id !== null
})

/** Position within the chain, e.g. "2/4" — the catalog holds the chain's quests. */
const chainProgress = computed(() => {
  if (!isChainQuest.value || !quest.chain_id) return null
  const chainLength = questStore.quests.filter((entry) => entry.chain_id === quest.chain_id).length
  return chainLength > 1 ? `${quest.chain_order}/${chainLength}` : null
})

// Get the previous quest name for locked quests
const previousQuestName = computed(() => {
  if (!quest.previous_quest_id) return null
  // Search in vaultQuests first, then fall back to all quests
  const previousQuest =
    questStore.vaultQuests.find((q) => q.id === quest.previous_quest_id) ||
    questStore.quests.find((q) => q.id === quest.previous_quest_id)
  return previousQuest?.title || null
})

const hasPrerequisites = computed(() => {
  return quest.quest_requirements && quest.quest_requirements.length > 0
})

const prerequisitesMet = computed(() => {
  if (!hasPrerequisites.value) return true
  // The backend only marks a quest startable when its mandatory vault-level
  // requirements are satisfied, so the card's lock verdict is authoritative for
  // requirement types the card cannot evaluate per-row (item/room/etc.).
  return !isLocked
})

function isRequirementMet(req: QuestRequirement): boolean {
  // The backend evaluates every vault-scoped gate on the read path with the same
  // dispatch the availability gate uses; its verdict is authoritative per-row.
  if (typeof req.is_met === 'boolean') return req.is_met
  const data = req.requirement_data
  if (req.requirement_type === 'level' && data) {
    const level = data.level
    if (typeof level !== 'number' || dwellerFilterStore.dwellers.length === 0) return false
    const required = (typeof data.count === 'number' ? data.count : 0) || 1
    const qualified = dwellerFilterStore.dwellers.filter((d) => (d.level ?? 0) >= level).length
    return qualified >= required
  }
  if (req.requirement_type === 'quest_completed' && data) {
    if (typeof data.quest_id !== 'string') return false
    return questStore.vaultQuests.find((q) => q.id === data.quest_id)?.is_completed === true
  }
  return prerequisitesMet.value
}

const timedQuestLimitReached = computed(
  () => status === 'available' && !isStateQuest.value && questStore.timedQuestLimitReached
)

const atDungeon = computed(
  () => quest.dungeon_status === 'waiting' || quest.dungeon_status === 'playing'
)
const actionButtonText = computed(() => {
  if (atDungeon.value)
    return quest.dungeon_status === 'waiting' ? 'Enter dungeon' : 'Resume dungeon'
  if (timedQuestLimitReached.value) return 'Quest limit reached'
  if (isLocked) return 'Locked'
  if (status === 'completed') return ''
  return {
    available: isStateQuest.value ? 'Check Objective' : 'Start Quest',
    active: remainingMs.value === 0 ? 'Waiting for return trip' : 'In Progress',
    returning: remainingMs.value === 0 ? 'Confirming arrival' : 'Travelling Home',
    ready: 'Claim Rewards',
    locked: 'Locked',
  }[status]
})

const cardBorderColor = computed(() => {
  if (isLocked) return 'var(--color-quest-locked)'
  return {
    available: typeColor.value.border,
    active: 'var(--color-theme-accent)',
    returning: 'var(--color-theme-secondary)',
    ready: 'var(--color-rarity-legendary)',
    completed: 'var(--color-quest-muted)',
    locked: 'var(--color-quest-locked)',
  }[status]
})

const isButtonDisabled = computed(() => {
  if (atDungeon.value) return false
  return isLocked || timedQuestLimitReached.value || status === 'active' || status === 'returning'
})

// Rush is offered only when the server quoted a price on this quest: the quote is the
// price rule, owned by the backend, and the rush response reports what it really charged.
const rushPrice = computed(() => quest.rush_price_bottles ?? null)

/** An unloaded count (`null`) never reads as "none stored" — only a real 0 disables. */
const canAffordRush = computed(
  () => nukaColaCount === null || (rushPrice.value !== null && nukaColaCount >= rushPrice.value)
)

const rushButtonText = computed(() => {
  const price = rushPrice.value
  if (price === null) return ''
  if (canAffordRush.value) return `Rush for ${rushBottlesLabel(price)}`
  return nukaColaCount === 0 ? 'No Nuka-Cola stored' : `Need ${rushBottlesLabel(price)}`
})

const rushTooltip = computed(() =>
  canAffordRush.value
    ? `Spend ${rushBottlesLabel(rushPrice.value ?? 0)} to finish this leg now. A party that fails still spends them.`
    : 'Collect Nuka-Cola from storage before you can rush this quest.'
)

const handleAction = () => {
  if (atDungeon.value) return emit('dungeon', quest.id)
  if (isButtonDisabled.value) return
  switch (status) {
    case 'available':
      if (isStateQuest.value || hasParty.value) {
        emit('start', quest.id)
      } else {
        emit('assignParty', quest.id)
      }
      break
    case 'active':
    case 'returning':
      break
    case 'ready':
      emit('claim', quest.id)
      break
  }
}
</script>

<template>
  <ProgressionCard
    class="quest-card flex h-full flex-col"
    :title="quest.title"
    :description="quest.short_description"
    :completed="status === 'completed'"
    :border-color="cardBorderColor"
  >
    <template #leading>
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-theme-glow text-theme-primary"
        role="img"
        :aria-label="iconLabel"
        :title="iconLabel"
      >
        <Icon :icon="questIcon" class="text-lg" ariaHidden="true" />
      </span>
    </template>
    <template #badges>
      <Badge variant="outline" class="shrink-0 gap-1 text-xs" :class="typeColor.badge">
        {{ questTypeLabel(quest.quest_type) }}
      </Badge>
      <Badge v-if="quest.danger" variant="outline" class="shrink-0 gap-1 text-xs text-theme-accent">
        <Icon icon="mdi:skull-crossbones" ariaHidden="true" />
        <span class="sr-only">Danger </span>{{ quest.danger }}/5
      </Badge>
      <Badge v-if="chainProgress" variant="outline" class="shrink-0 gap-1 text-xs">
        <Icon icon="mdi:link-variant" ariaHidden="true" />
        <span class="sr-only">Quest </span>{{ chainProgress }}
        <span class="sr-only"> in chain</span>
      </Badge>
    </template>

    <template #media>
      <img
        v-if="questPlace"
        :src="questPlace.image"
        :alt="questPlace.alt"
        :width="questPlace.width"
        :height="questPlace.height"
        v-bind="{ 'data-quest-place': questPlace.id }"
        class="pointer-events-none mx-auto w-48"
        decoding="async"
      />
    </template>

    <div class="quest-card-content flex-1">
      <!-- Lock Reason (backend-owned, e.g. Overseer's Office / chain / requirements) -->
      <div
        v-if="isLocked && (quest.lock_reason || previousQuestName)"
        class="quest-section locked-info"
      >
        <div class="section-label">
          <Icon icon="mdi:lock-alert" class="inline-icon" />
          LOCKED
        </div>
        <div v-if="quest.lock_reason" class="locked-message">
          <Icon icon="mdi:lock" class="locked-icon" />
          {{ quest.lock_reason }}
        </div>
        <div v-if="previousQuestName && !quest.lock_reason" class="locked-message">
          <Icon icon="mdi:arrow-left" class="locked-icon" />
          Complete "{{ previousQuestName }}" to unlock
        </div>
      </div>

      <QuestRequirementList
        v-if="hasPrerequisites"
        :requirements="quest.quest_requirements ?? []"
        :is-met="isRequirementMet"
      />

      <QuestRewardList :rewards="quest.quest_rewards ?? []" :fallback-text="quest.rewards" />

      <RouterLink
        v-if="
          (status === 'active' || status === 'returning') &&
          questDestinations.has(quest.title) &&
          (quest.dungeon_status || quest.return_started_at)
        "
        class="mb-3 inline-flex items-center gap-1 text-sm text-theme-primary hover:underline"
        :to="{ name: 'vault-map', params: { id: vaultId }, query: { track: `quest-${quest.id}` } }"
      >
        <Icon icon="mdi:map-marker" /> Track party
      </RouterLink>

      <!-- Party Members (for active/available quests) -->
      <div v-if="status !== 'completed' && (partyMembers?.length ?? 0) > 0" class="quest-section">
        <div class="section-label">
          <Icon icon="mdi:account-group" class="inline-icon" />
          PARTY
        </div>
        <div class="party-members">
          <div v-for="member in partyMembers ?? []" :key="member.id" class="party-member">
            <Icon icon="mdi:account" class="member-icon" />
            <span class="member-name">{{ getDwellerDisplayName(member) }}</span>
            <span class="member-level">Lv.{{ member.level || 1 }}</span>
          </div>
        </div>
      </div>

      <!-- Timed quest progress stays visible until its reward is claimed -->
      <div
        v-if="
          (status === 'active' && !atDungeon && timeRemaining) ||
          (status === 'returning' && timeRemaining) ||
          (status === 'ready' && !isStateQuest)
        "
        class="quest-timer"
      >
        <div class="timer-header">
          <div class="timer-status">
            <Icon icon="mdi:clock-outline" class="timer-icon" />
            <span class="timer-label">
              {{
                status === 'ready'
                  ? 'Complete'
                  : status === 'returning'
                    ? 'Travelling Home'
                    : 'Time Remaining'
              }}
            </span>
          </div>
          <span class="timer-value">{{
            status === 'ready' ? 'Ready to claim' : timeRemaining
          }}</span>
        </div>
        <Progress :model-value="displayedQuestProgress" class="quest-progress-bar h-2" />
        <span class="timer-progress">{{ questProgressLabel }}</span>
      </div>
    </div>

    <template #action>
      <div
        v-if="status === 'available' && quest.duration_minutes && !isStateQuest"
        class="quest-duration"
      >
        <Icon icon="mdi:clock-outline" class="duration-icon" />
        <span>Duration: {{ quest.duration_minutes }} min</span>
        <span v-if="!hasParty && !isStateQuest" class="duration-hint">(Assign party to start)</span>
      </div>
      <Button
        class="quest-action-btn"
        variant="default"
        :disabled="isButtonDisabled"
        @click="handleAction"
      >
        <Icon
          :icon="
            status === 'ready'
              ? 'mdi:treasure-chest'
              : status === 'returning'
                ? 'mdi:home-import-outline'
                : status === 'active'
                  ? 'mdi:progress-clock'
                  : isStateQuest
                    ? 'mdi:clipboard-check'
                    : hasParty
                      ? 'mdi:play'
                      : 'mdi:account-plus'
          "
          class="btn-icon"
        />
        {{ actionButtonText }}
      </Button>
      <Button
        v-if="rushPrice !== null"
        class="quest-rush-btn"
        variant="secondary"
        :disabled="!canAffordRush"
        :title="rushTooltip"
        @click="emit('rush', quest.id)"
      >
        <Icon icon="mdi:bottle-tonic-outline" class="btn-icon" />
        {{ rushButtonText }}
      </Button>
    </template>
  </ProgressionCard>
</template>

<style scoped>
.quest-section {
  margin-bottom: 12px;
}

.section-label {
  font-size: 0.75rem;
  font-weight: bold;
  color: var(--color-theme-accent);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.quest-action-btn {
  width: 100%;
}

.quest-rush-btn {
  width: 100%;
  margin-top: 8px;
}

.inline-icon {
  display: inline;
  vertical-align: middle;
}

.btn-icon {
  margin-right: 8px;
}

.party-members {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.party-member {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  background: rgba(0, 0, 0, 0.3);
  border-radius: 4px;
  font-size: 0.85rem;
}

.member-icon {
  color: var(--color-theme-accent);
}

.member-name {
  flex: 1;
  color: var(--color-theme-primary);
  font-weight: bold;
}

.member-level {
  color: var(--color-theme-accent);
  font-size: 0.8rem;
}

.quest-timer {
  display: grid;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid color-mix(in srgb, var(--color-theme-primary) 25%, transparent);
  margin-top: 12px;
}

.timer-header,
.timer-status {
  display: flex;
  align-items: center;
}

.timer-header {
  justify-content: space-between;
  gap: 12px;
}

.timer-status {
  gap: 8px;
}

.quest-progress-bar {
  width: 100%;
}

.timer-progress {
  justify-self: end;
  color: var(--color-theme-primary);
  font-size: 0.7rem;
  letter-spacing: 0.08em;
  opacity: 0.75;
  text-transform: uppercase;
}

.timer-icon {
  font-size: 1.2rem;
  color: var(--color-theme-accent);
}

.timer-label {
  color: var(--color-theme-primary);
  font-size: 0.85rem;
}

.timer-value {
  font-weight: bold;
  font-size: 1.1rem;
  color: var(--color-theme-accent);
  font-family: 'Courier New', monospace;
}

.quest-duration {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px;
  background: rgba(0, 0, 0, 0.3);
  border-radius: 4px;
  margin-top: 12px;
  font-size: 0.85rem;
  color: var(--color-theme-primary);
}

.duration-icon {
  color: var(--color-theme-accent);
}

.duration-hint {
  color: var(--color-theme-primary);
  opacity: 0.6;
  font-size: 0.8rem;
  margin-left: auto;
}

/* Locked quest info styling */
.locked-info {
  background: rgba(255, 102, 0, 0.1);
  border: 1px solid var(--color-quest-locked);
  border-radius: 6px;
  padding: 12px;
  margin: 12px 0;
}

.locked-info .section-label {
  color: var(--color-quest-locked);
  font-size: 0.75rem;
  font-weight: bold;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.locked-message {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-theme-primary);
  font-size: 0.9rem;
}

.locked-icon {
  color: var(--color-quest-locked);
  font-size: 1.1rem;
}
</style>
