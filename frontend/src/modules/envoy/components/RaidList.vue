<script setup lang="ts">
import { ref } from 'vue'
import { useNow } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import { formatRemaining } from '@/core/utils/time'
import type { Raid } from '../models/envoy'

const props = withDefaults(defineProps<{ raids: Raid[]; loading?: boolean }>(), {
  loading: false,
})

const now = useNow()
const openReplayId = ref<string | null>(null)

interface RaidJournalEntry {
  kind?: string
  side?: string
  message?: string
}

/** The stored journal is untyped JSONB; read the two fields the replay renders. */
function journalEntries(raid: Raid): RaidJournalEntry[] {
  return (raid.journal ?? []) as RaidJournalEntry[]
}

function toggleReplay(raid: Raid): void {
  openReplayId.value = openReplayId.value === raid.raid_id ? null : raid.raid_id
}

function headline(raid: Raid): string {
  if (raid.status === 'TRAVELLING') {
    return raid.incoming
      ? `INCOMING RAID FROM ${raid.target_name.toUpperCase()}`
      : `RAIDING ${raid.target_name.toUpperCase()}`
  }
  if (raid.incoming) {
    return raid.outcome === 'attacker' ? 'YOUR VAULT WAS RAIDED' : 'YOUR DEFENCE HELD'
  }
  return raid.outcome === 'attacker' ? 'RAID WON' : 'RAID LOST'
}

function detail(raid: Raid): string {
  if (raid.status === 'TRAVELLING') {
    const seconds = Math.max(
      0,
      Math.floor((new Date(raid.resolves_at).getTime() - now.value.getTime()) / 1_000)
    )
    return seconds > 0 ? `Returns in ${formatRemaining(seconds)}` : 'Returning now'
  }
  const parts: string[] = []
  if (raid.loot_caps > 0) parts.push(`${raid.loot_caps} caps`)
  // The salvage is carried home by a raider, not conjured into storage: say who.
  if (raid.loot_item)
    parts.push(raid.loot_carrier ? `${raid.loot_item} (${raid.loot_carrier})` : raid.loot_item)
  if (raid.casualties.length) parts.push(`Lost: ${raid.casualties.join(', ')}`)
  return parts.length ? parts.join(' · ') : 'No losses'
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">
      {{ raids.length }} RAID{{ raids.length === 1 ? '' : 'S' }} ON RECORD
    </p>

    <TerminalEmptyState
      v-if="!loading && !raids.length"
      icon="mdi:sword-cross"
      title="NO RAIDS"
      description="Send a party at a vault you are at war with. Their door guards answer first."
    />
    <p v-else-if="loading" class="text-sm text-theme-primary/60">Reading the raid log…</p>

    <ul v-else class="flex flex-col gap-3">
      <li
        v-for="raid in raids"
        :key="raid.raid_id"
        class="flex flex-col gap-2 rounded border border-theme-primary/20 bg-surface-sunken p-3"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-bold tracking-[0.08em] text-theme-primary">{{ headline(raid) }}</p>
          <Badge variant="outline" class="border-theme-primary/40 tracking-[0.12em]">
            {{ raid.status }}
          </Badge>
        </div>
        <p class="flex items-center gap-1.5 text-xs text-theme-primary/70">
          <Icon icon="mdi:account-group" class="h-3.5 w-3.5" />
          {{ detail(raid) }}
        </p>
        <p v-if="raid.incoming" class="text-xs text-theme-primary/50">
          {{ raid.target_name }} sent the party.
        </p>
        <div
          v-if="raid.status === 'RESOLVED' && journalEntries(raid).length"
          class="flex flex-col gap-2"
        >
          <Button
            variant="outline"
            size="xs"
            class="w-fit border-theme-primary/40 text-[11px] font-bold tracking-[0.12em] text-theme-primary"
            :aria-expanded="openReplayId === raid.raid_id"
            @click="toggleReplay(raid)"
          >
            {{ openReplayId === raid.raid_id ? 'HIDE REPLAY' : 'REPLAY' }}
          </Button>
          <ol
            v-if="openReplayId === raid.raid_id"
            class="flex max-h-56 flex-col gap-1 overflow-y-auto border-l-2 border-theme-primary/30 pl-3 text-xs text-theme-primary/80"
          >
            <li
              v-for="(entry, index) in journalEntries(raid)"
              :key="index"
              :class="entry.kind === 'outcome' ? 'font-bold text-theme-primary' : ''"
            >
              {{ entry.message }}
            </li>
          </ol>
        </div>
      </li>
    </ul>
  </div>
</template>
