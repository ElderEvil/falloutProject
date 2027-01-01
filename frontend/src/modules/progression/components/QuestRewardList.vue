<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { formatQuestReward, questRewardIcon } from '../models/quest'
import type { QuestReward } from '../models/quest'
import QuestDetailRow from './QuestDetailRow.vue'

withDefaults(defineProps<{ rewards: QuestReward[]; fallbackText?: string }>(), { fallbackText: '' })
</script>

<template>
  <QuestDetailRow label="Rewards">
    <div class="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-theme-primary">
      <span
        v-for="reward in rewards"
        :key="reward.id"
        class="reward-item inline-flex items-center gap-1 wrap-anywhere"
      >
        <Icon :icon="questRewardIcon(reward)" class="shrink-0 text-theme-accent" />
        <span class="reward-text">{{ formatQuestReward(reward) }}</span>
        <span v-if="reward.reward_chance < 1" class="reward-chance text-xs opacity-70">
          ({{ Math.round(reward.reward_chance * 100) }}%)
        </span>
      </span>
      <span v-if="rewards.length === 0 && fallbackText" class="reward-fallback wrap-anywhere">{{
        fallbackText
      }}</span>
    </div>
  </QuestDetailRow>
</template>
