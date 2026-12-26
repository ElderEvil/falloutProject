<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import LearningProgressCard from './LearningProgressCard.vue'
import { useGameBalance } from '@/core/composables/useGameBalance'
import { useNow } from '@/core/composables/useNow'
import { apprenticeProgress } from '@/modules/dwellers/models/apprentice'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { useRoomStore } from '@/modules/rooms/stores/room'

const dwellerStore = useDwellerFilterStore()
const roomStore = useRoomStore()

const now = useNow(1000)
const { training } = useGameBalance()

const apprentices = computed(() =>
  dwellerStore.dwellers.filter((dweller) => !!dweller.apprentice_stat)
)

const roomLookup = computed(() => {
  const lookup = new Map<string, { name: string; tier: number }>()
  for (const room of roomStore.rooms) {
    lookup.set(room.id, { name: room.name, tier: room.tier })
  }
  return lookup
})

const apprenticeCards = computed(() =>
  apprentices.value.map((dweller) => {
    const room = dweller.room_id ? roomLookup.value.get(dweller.room_id) : undefined
    return {
      id: dweller.id,
      name: `${dweller.first_name} ${dweller.last_name ?? ''}`.trim(),
      thumbnailUrl: dweller.thumbnail_url ?? null,
      roomName: room?.name ?? 'Production Room',
      ...apprenticeProgress(dweller, room?.tier ?? 1, now.value, training.value),
    }
  })
)
</script>

<template>
  <section class="flex w-full flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <Icon
          icon="mdi:school"
          class="text-2xl text-theme-primary [filter:drop-shadow(0_0_4px_var(--color-theme-glow))]"
        />
        <h3 class="m-0 font-mono text-xl font-bold uppercase tracking-[0.05em] text-theme-primary">
          Apprentices ({{ apprenticeCards.length }})
        </h3>
      </div>
      <span
        class="flex items-center gap-1.5 rounded border border-theme-glow bg-black/30 px-2.5 py-1 font-mono text-xs text-theme-primary"
      >
        <Icon icon="mdi:school" class="text-sm" />
        learning on the job
      </span>
    </div>

    <TerminalEmptyState
      v-if="apprenticeCards.length === 0"
      compact
      icon="mdi:school-outline"
      title="No active apprentices"
      description="Assign youth dwellers to production rooms as apprentices to learn SPECIAL stats."
    />

    <div v-else class="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
      <LearningProgressCard
        v-for="apprentice in apprenticeCards"
        :key="apprentice.id"
        class="min-w-0"
        kind="apprentice"
        :name="apprentice.name"
        :image="apprentice.thumbnailUrl"
        :room-name="apprentice.roomName"
        :stat="apprentice.statKey"
        :current-stat="apprentice.currentStat"
        :target-stat="apprentice.targetStat"
        :progress="apprentice.progressPercent"
        :time-remaining="apprentice.timeRemaining"
        :ready="apprentice.ready"
      />
    </div>
  </section>
</template>
