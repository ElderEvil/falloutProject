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
import QuestDetailRow from './QuestDetailRow.vue'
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
const questProgressLabel = computed(
  () =>
    `${Math.round(displayedQuestProgress.value)}% ${status === 'returning' ? 'home' : 'complete'}`
)

const hasParty = computed(() => partyMembers && partyMembers.length > 0)
const isStateQuest = computed(() => isStateQuestCategory(quest.quest_category))
const questPlace = computed(() => getQuestPlace(quest))

const canTrack = computed(
  () =>
    (status === 'active' || status === 'returning') &&
    questDestinations.has(quest.title) &&
    !!(quest.dungeon_status || quest.return_started_at)
)
const partyLabel = computed(() =>
  (partyMembers ?? [])
    .map((member) => `${getDwellerDisplayName(member)} (${member.level || 1})`)
    .join(', ')
)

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
const travelling = computed(
  () => (status === 'active' || status === 'returning') && !atDungeon.value
)
const travelLabel = computed(() => {
  if (status === 'returning')
    return remainingMs.value === 0 ? 'Confirming arrival' : 'Travelling home'
  return remainingMs.value === 0 ? 'Waiting for return trip' : 'In progress'
})
const lockMessage = computed(() => {
  if (!isLocked && status !== 'locked') return null
  if (quest.lock_reason) return quest.lock_reason
  return previousQuestName.value
    ? `Complete "${previousQuestName.value}" to unlock`
    : 'Requirements not met'
})
// Null when the player has nothing to press: the timer or lock line already says why.
const action = computed(() => {
  if (atDungeon.value)
    return {
      label: quest.dungeon_status === 'waiting' ? 'Enter dungeon' : 'Resume dungeon',
      icon: 'mdi:door-open',
    }
  if (lockMessage.value) return null
  if (timedQuestLimitReached.value) return { label: 'Quest limit reached', icon: 'mdi:lock' }
  if (status === 'ready') return { label: 'Claim Rewards', icon: 'mdi:treasure-chest' }
  if (status !== 'available') return null
  if (isStateQuest.value) return { label: 'Check Objective', icon: 'mdi:clipboard-check' }
  return { label: 'Start Quest', icon: hasParty.value ? 'mdi:play' : 'mdi:account-plus' }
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
  if (status === 'ready') return emit('claim', quest.id)
  if (isStateQuest.value || hasParty.value) return emit('start', quest.id)
  emit('assignParty', quest.id)
}
</script>

<template>
  <ProgressionCard
    class="quest-card flex h-full flex-col gap-4 [&_.progression-divider]:my-0 [&_.progression-header]:mb-0! [&_.progression-title]:text-xl!"
    :title="quest.title"
    :completed="status === 'completed'"
    :border-color="cardBorderColor"
  >
    <template #badges>
      <Badge variant="outline" class="shrink-0 gap-1 text-sm" :class="typeColor.badge">
        {{ questTypeLabel(quest.quest_type) }}
      </Badge>
      <Badge v-if="quest.danger" variant="outline" class="shrink-0 gap-1 text-sm text-theme-accent">
        <Icon icon="mdi:skull-crossbones" ariaHidden="true" />
        <span class="sr-only">Danger </span>{{ quest.danger }}/5
      </Badge>
      <Badge v-if="chainProgress" variant="outline" class="shrink-0 gap-1 text-sm">
        <Icon icon="mdi:link-variant" ariaHidden="true" />
        <span class="sr-only">Quest </span>{{ chainProgress }}
        <span class="sr-only"> in chain</span>
      </Badge>
    </template>

    <template #media>
      <div class="flex items-center gap-4">
        <!-- Same tile on every card, so quests without a place plate line up with the rest. -->
        <span
          class="quest-tile flex h-28 w-44 shrink-0 items-center justify-center rounded bg-theme-glow/40 text-theme-primary"
          role="img"
          :aria-label="questPlace?.alt ?? iconLabel"
          :title="iconLabel"
        >
          <img
            v-if="questPlace"
            :src="questPlace.image"
            alt=""
            :width="questPlace.width"
            :height="questPlace.height"
            v-bind="{ 'data-quest-place': questPlace.id }"
            class="pointer-events-none size-full object-contain p-2"
            decoding="async"
          />
          <Icon v-else :icon="questIcon" class="text-6xl" ariaHidden="true" />
        </span>
        <p class="text-lg leading-7 text-theme-primary">
          {{ quest.short_description }}
        </p>
      </div>
    </template>

    <div class="flex-1 space-y-3">
      <QuestDetailRow v-if="lockMessage" label="Locked">
        <span class="locked-message text-quest-locked">{{ lockMessage }}</span>
      </QuestDetailRow>

      <QuestRequirementList
        v-if="hasPrerequisites && (status === 'available' || status === 'locked')"
        :requirements="quest.quest_requirements ?? []"
        :is-met="isRequirementMet"
      />

      <QuestRewardList :rewards="quest.quest_rewards ?? []" :fallback-text="quest.rewards" />

      <QuestDetailRow v-if="status !== 'completed' && (hasParty || canTrack)" label="Party">
        <div class="flex min-w-0 flex-wrap gap-x-5 gap-y-1 text-theme-primary">
          <span v-if="hasParty" class="party-members">{{ partyLabel }}</span>
          <RouterLink
            v-if="canTrack"
            class="inline-flex items-center gap-1 underline"
            :to="{
              name: 'vault-map',
              params: { id: vaultId },
              query: { track: `quest-${quest.id}` },
            }"
          >
            <Icon icon="mdi:map-marker" ariaHidden="true" /> Track party
          </RouterLink>
        </div>
      </QuestDetailRow>
    </div>

    <!-- Timed quest progress stays visible until its reward is claimed -->
    <div v-if="travelling || (status === 'ready' && !isStateQuest)" class="quest-timer space-y-2">
      <div class="flex items-baseline justify-between gap-2 text-base text-theme-primary">
        <span>{{ status === 'ready' ? 'Complete' : travelLabel }}</span>
        <span v-if="remainingMs" class="timer-value font-bold text-theme-accent">{{
          timeRemaining
        }}</span>
      </div>
      <Progress
        :model-value="displayedQuestProgress"
        class="quest-progress-bar h-3"
        :aria-label="questProgressLabel"
      />
    </div>

    <template #action>
      <div v-if="action || rushPrice !== null" class="flex flex-wrap items-center gap-4">
        <span
          v-if="status === 'available' && quest.duration_minutes && !isStateQuest"
          class="quest-duration inline-flex items-center gap-2 text-base text-theme-primary"
        >
          <Icon icon="mdi:clock-outline" ariaHidden="true" />
          <span class="sr-only">Duration: </span>{{ quest.duration_minutes }} min
        </span>
        <Button
          v-if="action"
          size="lg"
          class="quest-action-btn flex-1 text-base"
          :disabled="timedQuestLimitReached && !atDungeon"
          @click="handleAction"
        >
          <Icon :icon="action.icon" class="mr-2" ariaHidden="true" />
          {{ action.label }}
        </Button>
        <Button
          v-if="rushPrice !== null"
          size="lg"
          class="quest-rush-btn flex-1 text-base"
          variant="secondary"
          :disabled="!canAffordRush"
          :title="rushTooltip"
          @click="emit('rush', quest.id)"
        >
          <Icon icon="mdi:bottle-tonic-outline" class="mr-2" ariaHidden="true" />
          {{ rushButtonText }}
        </Button>
      </div>
    </template>
  </ProgressionCard>
</template>
