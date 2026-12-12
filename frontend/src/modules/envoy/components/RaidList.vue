<script setup lang="ts">
import { useNow } from '@/core/composables/useNow'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import { formatRelativeTime } from '@/core/utils/time'
import { raidCountdown, raidLootLabel, type Raid } from '../models/envoy'

const props = withDefaults(
  defineProps<{ raids: Raid[]; loading?: boolean; lethal?: boolean | null }>(),
  {
    lethal: null,
    loading: false,
  }
)

const emit = defineEmits<{ watch: [raid: Raid] }>()

const now = useNow()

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
  if (raid.status === 'TRAVELLING') return raidCountdown(raid, now.value)
  const parts = [raidLootLabel(raid)].filter(Boolean)
  if (raid.casualties.length) {
    const label = props.lethal === null ? 'Casualties' : props.lethal ? 'Lost' : 'Wounded'
    parts.push(`${label}: ${raid.casualties.join(', ')}`)
  }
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
      description="Choose a discovered vault on the atlas to send a party. Launching a raid declares war."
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
        <p v-if="raid.status === 'RESOLVED'" class="text-xs text-theme-primary/50">
          {{ raid.incoming ? 'From' : 'Against' }} {{ raid.target_name }}
          <time v-if="raid.resolved_at" :datetime="raid.resolved_at">
            · {{ formatRelativeTime(raid.resolved_at, now) }}</time
          >
        </p>
        <Button
          v-if="raid.status === 'RESOLVED' && raid.journal?.length"
          variant="outline"
          size="xs"
          class="w-fit border-theme-primary/40 text-[11px] font-bold tracking-[0.12em] text-theme-primary"
          aria-label="Watch the fight"
          @click="emit('watch', raid)"
        >
          <Icon icon="mdi:movie-open-outline" class="mr-1 h-3.5 w-3.5" />
          WATCH FIGHT
        </Button>
      </li>
    </ul>
  </div>
</template>
