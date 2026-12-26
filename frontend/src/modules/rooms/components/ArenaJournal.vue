<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/core/components/ui/button'
import { parseUtcMs } from '@/core/utils/time'
import { battleLogKindLabel, type BattleLogEntry } from '../models/battleLog'
import type { ArenaMatchDraft } from '../composables/useArenaMatchDraft'
import BattleLog from './BattleLog.vue'

const props = defineProps<{ match: ArenaMatchDraft }>()

const JOURNAL_KIND_LABELS: Record<string, string> = {
  turn: 'TURN',
  skill: 'SKILL',
  hit: 'HIT',
  finish: 'FINISH',
  reward: 'REWARD',
}

// Persisted timestamps preserve chronology across worker reloads and localize in the log.
const journalEntries = computed<BattleLogEntry[]>(() =>
  [...(props.match.roomState?.events ?? [])]
    .sort((a, b) =>
      a.created_at && b.created_at
        ? parseUtcMs(a.created_at) - parseUtcMs(b.created_at)
        : a.round_seq - b.round_seq
    )
    .map((event) => ({
      id: event.id,
      kind: battleLogKindLabel(event.kind, JOURNAL_KIND_LABELS),
      message: event.message,
      timestamp: event.created_at,
      // Area skills keep several journal rows but carry one resolved action.
      skillIcon:
        event.kind === 'skill'
          ? (event.action?.skill_icon ??
            props.match.roomState?.events.find(
              (source) =>
                source.kind === 'skill' &&
                source.round_seq === event.round_seq &&
                source.actor_id === event.actor_id &&
                source.action?.skill_icon
            )?.action?.skill_icon)
          : null,
    }))
)
</script>

<template>
  <div class="flex flex-col gap-2">
    <Button
      v-if="journalEntries.length"
      variant="ghost"
      size="xs"
      class="self-end"
      @click="match.clearJournal()"
      >Clear journal</Button
    >
    <BattleLog :entries="journalEntries" empty-text="No attacks yet." />
  </div>
</template>
