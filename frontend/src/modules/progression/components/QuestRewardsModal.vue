<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import RewardItemCard from '@/core/components/common/RewardItemCard.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import DwellerRarityBadge from '@/modules/dwellers/components/DwellerRarityBadge.vue'
import type { QuestReward, VaultQuest } from '../models/quest'
import {
  questCategoryIcon,
  questDwellerName,
  QUEST_ITEM_LABELS,
  RESOURCE_META,
  REWARD_TYPE_META,
} from '../models/quest'

interface Props {
  quest: VaultQuest | null
  show: boolean
  isSubmitting?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  confirm: []
}>()

const rewards = computed(() => props.quest?.quest_rewards ?? [])

const rewardText = (value: unknown): string => (typeof value === 'string' ? value : '')

const isItemReward = (reward: QuestReward): boolean => reward.reward_type === 'item'
const isDwellerReward = (reward: QuestReward): boolean => reward.reward_type === 'dweller'

const itemData = (reward: QuestReward): Record<string, unknown> => reward.item_data ?? {}

const itemName = (reward: QuestReward): string =>
  rewardText(itemData(reward).name) ||
  rewardText(reward.reward_data.item_name) ||
  rewardText(reward.reward_data.name) ||
  'Item'

const itemType = (reward: QuestReward): string =>
  rewardText(itemData(reward).item_type) || rewardText(reward.reward_data.item_type) || 'item'

const itemRarity = (reward: QuestReward): string =>
  rewardText(itemData(reward).rarity) || rewardText(reward.reward_data.rarity)

const itemImage = (reward: QuestReward): string | null =>
  rewardText(itemData(reward).image_url) || null

const itemQuantity = (reward: QuestReward): number | undefined => {
  const raw = reward.reward_data.quantity ?? reward.reward_data.amount
  const quantity = Number(raw)
  return Number.isFinite(quantity) ? quantity : undefined
}

const dwellerRarity = (reward: QuestReward): string => rewardText(reward.reward_data.rarity)

const chanceText = (reward: QuestReward): string => {
  if (reward.reward_chance >= 1) return ''
  return `${Math.round(reward.reward_chance * 100)}% chance`
}

const chanceSuffix = (reward: QuestReward): string => {
  const chance = chanceText(reward)
  return chance ? ` · ${chance}` : ''
}

const numericRewardLabel = (reward: QuestReward): string => {
  const amount = reward.reward_data.amount ?? reward.reward_data.quantity ?? '—'
  return `${String(amount)}${chanceSuffix(reward)}`
}

const inferItemCategory = (reward: QuestReward): string => {
  const explicit = itemType(reward).toLowerCase()
  return explicit && QUEST_ITEM_LABELS[explicit] ? explicit : ''
}

const rewardMeta = (reward: QuestReward): { icon: string; label: string } => {
  const base = REWARD_TYPE_META[reward.reward_type] ?? { icon: 'mdi:gift', label: 'Reward' }
  const data = reward.reward_data

  if (reward.reward_type === 'item') {
    const category = inferItemCategory(reward)
    return { icon: questCategoryIcon(category), label: QUEST_ITEM_LABELS[category] ?? base.label }
  }

  if (reward.reward_type === 'resource') {
    const resourceType = String(data.resource_type ?? '')
    return RESOURCE_META[resourceType] ?? base
  }

  return base
}

const itemCardLabel = (reward: QuestReward): string =>
  `${rewardMeta(reward).label}${chanceSuffix(reward)}`

const dwellerCardMeta = (reward: QuestReward): string =>
  chanceText(reward) || 'Joins your vault on claim'
</script>

<template>
  <TerminalModal
    :open="show && !!quest"
    title="Quest Complete!"
    icon="mdi:treasure-chest"
    size="xl"
    max-height="75"
    header-class="quest-complete-header flex flex-shrink-0 flex-row items-center gap-3 border-b border-theme-primary/25 bg-theme-primary/5 p-6 pb-4"
    @close="emit('close')"
  >
    <div class="flex-1 overflow-y-auto px-5 pt-5 pb-5">
      <div
        v-if="quest"
        class="quest-return-banner mb-6 flex items-center gap-3 rounded-md border border-theme-primary/30 bg-theme-primary/10 p-4 text-lg text-theme-primary"
      >
        <Icon icon="mdi:flag-checkered" class="h-6 w-6 shrink-0 text-theme-accent" />
        {{ quest.title }} has returned. Confirm delivery to your vault.
      </div>

      <div
        v-if="rewards.length > 0"
        class="grid grid-cols-1 gap-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 sm:grid-cols-2"
        aria-live="polite"
      >
        <template v-for="reward in rewards" :key="reward.id">
          <RewardItemCard
            v-if="isDwellerReward(reward)"
            :name="questDwellerName(reward)"
            :rarity="dwellerRarity(reward)"
            label="New Dweller"
            :meta="dwellerCardMeta(reward)"
            kind="dweller"
            layout="row"
            class="sm:col-span-2"
          >
            <template #media>
              <DwellerPortrait
                :alt="questDwellerName(reward)"
                image-class="h-32 w-full object-cover object-top sm:h-36"
                fallback-class="size-14 text-theme-primary/50"
              />
            </template>
            <template #badge>
              <DwellerRarityBadge :rarity="dwellerRarity(reward)" show-label size="sm" />
            </template>
          </RewardItemCard>

          <RewardItemCard
            v-else-if="isItemReward(reward)"
            :name="itemName(reward)"
            :rarity="itemRarity(reward)"
            :label="itemCardLabel(reward)"
            :quantity="itemQuantity(reward)"
            :item-type="itemType(reward)"
            :image-url="itemImage(reward)"
          />

          <RewardItemCard
            v-else
            kind="currency"
            :icon="rewardMeta(reward).icon"
            :label="rewardMeta(reward).label"
            :name="numericRewardLabel(reward)"
          />
        </template>
      </div>

      <div v-else class="flex flex-col items-center gap-3 p-8 text-theme-primary/60">
        <Icon icon="mdi:package-variant-closed" class="h-12 w-12" />
        <p>No rewards listed for this quest</p>
      </div>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="Review Later"
        confirm-label="Confirm & Claim"
        confirm-icon="mdi:check-bold"
        alignment="between"
        :confirm-disabled="isSubmitting"
        @cancel="emit('close')"
        @confirm="emit('confirm')"
      />
    </template>
  </TerminalModal>
</template>
