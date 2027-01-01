<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { humanizeSlug } from '../models/quest'
import type { QuestRequirement } from '../models/quest'
import QuestDetailRow from './QuestDetailRow.vue'

const props = defineProps<{
  requirements: QuestRequirement[]
  isMet: (req: QuestRequirement) => boolean
}>()

const questStore = useQuestStore()

function getRequirementCount(requirementData: Record<string, unknown>): number {
  const count = requirementData.count
  return typeof count === 'number' ? count : 0
}

function roomDisplayName(requirementData: Record<string, unknown>): string {
  const slug = requirementData.room_type
  if (typeof slug !== 'string' || slug.length === 0) return 'room'
  return slug
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function questRequirementName(requirementData: Record<string, unknown>): string {
  if (typeof requirementData.quest_name === 'string' && requirementData.quest_name.length > 0) {
    return requirementData.quest_name
  }
  if (typeof requirementData.quest_id === 'string') {
    const found =
      questStore.vaultQuests.find((q) => q.id === requirementData.quest_id) ??
      questStore.quests.find((q) => q.id === requirementData.quest_id)
    if (found?.title) return found.title
  }
  return 'Previous quest'
}

function requirementIcon(req: QuestRequirement): string {
  if (!props.isMet(req)) return 'mdi:lock'
  return req.requirement_type === 'level' || req.requirement_type === 'quest_completed'
    ? 'mdi:lock-open'
    : 'mdi:check-circle'
}
</script>

<template>
  <QuestDetailRow label="Needs">
    <ul class="flex min-w-0 flex-wrap gap-x-5 gap-y-1.5">
      <li
        v-for="req in requirements"
        :key="req.id"
        class="prerequisite-item inline-flex items-center gap-2 wrap-anywhere"
        :class="isMet(req) ? 'met text-theme-primary' : 'unmet text-quest-locked'"
      >
        <Icon :icon="requirementIcon(req)" class="shrink-0 text-xl" />
        <span>
          <template v-if="req.requirement_type === 'level' && req.requirement_data">
            Level {{ req.requirement_data.level || 1 }}+ dweller
            <span v-if="getRequirementCount(req.requirement_data) > 1">
              (x{{ getRequirementCount(req.requirement_data) }})
            </span>
          </template>
          <template v-else-if="req.requirement_type === 'item' && req.requirement_data">
            {{
              req.requirement_data.item_name ||
              req.requirement_data.name ||
              req.requirement_data.item_id
            }}
            <span v-if="getRequirementCount(req.requirement_data) > 1">
              (x{{ getRequirementCount(req.requirement_data) }})
            </span>
          </template>
          <template v-else-if="req.requirement_type === 'attack' && req.requirement_data">
            {{ req.requirement_data.attack || 1 }}+ Attack
            <span v-if="getRequirementCount(req.requirement_data) > 1">
              (x{{ getRequirementCount(req.requirement_data) }})
            </span>
          </template>
          <template v-else-if="req.requirement_type === 'stat' && req.requirement_data">
            {{ req.requirement_data.value || 1 }}+
            {{ humanizeSlug(req.requirement_data.stat) }}
            <span v-if="getRequirementCount(req.requirement_data) > 1">
              (x{{ getRequirementCount(req.requirement_data) }})
            </span>
          </template>
          <template v-else-if="req.requirement_type === 'room' && req.requirement_data">
            Build {{ getRequirementCount(req.requirement_data) || 1 }}
            {{ roomDisplayName(req.requirement_data) }}
          </template>
          <template v-else-if="req.requirement_type === 'dweller_count' && req.requirement_data">
            Reach {{ getRequirementCount(req.requirement_data) }} dwellers
          </template>
          <template v-else-if="req.requirement_type === 'quest_completed' && req.requirement_data">
            Complete: {{ questRequirementName(req.requirement_data) }}
          </template>
          <template v-else>
            {{ humanizeSlug(req.requirement_type) }}
          </template>
        </span>
      </li>
    </ul>
  </QuestDetailRow>
</template>
