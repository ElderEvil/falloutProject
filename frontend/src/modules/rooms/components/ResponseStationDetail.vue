<script setup lang="ts">
import { computed, watch } from 'vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { HAZARD_TEAM_SIZE } from '@/modules/contamination-team/models/contaminationTeam'
import type { HazardTeam } from '@/modules/contamination-team/models/contaminationTeam'
import ResponseTeamsPanel from '@/modules/contamination-team/components/ResponseTeamsPanel.vue'
import type { Room } from '../models/room'
import { useResponseStationStore } from '../stores/responseStation'

const props = defineProps<{
  room: Room
  vaultId: string
}>()

const emit = defineEmits<{
  viewDweller: [dwellerId: string]
}>()

const authStore = useAuthStore()
const stationStore = useResponseStationStore()

const activeTotal = computed(
  () => stationStore.roster?.teams.reduce((sum, team) => sum + team.active.length, 0) ?? 0
)
const gearReadyTotal = computed(
  () =>
    stationStore.roster?.teams.reduce(
      (sum, team) => sum + team.active.filter((member) => member.has_matching_gear).length,
      0
    ) ?? 0
)
const reserveTotal = computed(
  () => stationStore.roster?.teams.reduce((sum, team) => sum + team.reserve.length, 0) ?? 0
)

function loadRoster(): void {
  void stationStore.loadRoster(props.vaultId)
}

watch(
  [() => props.room.id, () => props.vaultId, () => authStore.sessionGeneration],
  () => {
    stationStore.reset()
    if (props.vaultId) loadRoster()
  },
  { immediate: true }
)

function handleSetPlace(team: HazardTeam, dwellerId: string, active: boolean): void {
  void stationStore.setPlace(props.vaultId, team, dwellerId, active)
}
</script>

<template>
  <section class="response-station flex flex-col gap-4" aria-label="Response Station management">
    <p class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-theme-primary">
      <span>Ready to answer: {{ activeTotal }} / {{ HAZARD_TEAM_SIZE * 2 }}</span>
      <span>With the right suit: {{ gearReadyTotal }} / {{ activeTotal }}</span>
      <span>Reserve: {{ reserveTotal }}</span>
    </p>

    <ResponseTeamsPanel
      :roster="stationStore.roster"
      :loading="stationStore.isLoading"
      :error="stationStore.error"
      :busy-dweller-ids="stationStore.busyDwellerIds"
      @set-place="handleSetPlace"
      @refresh="loadRoster"
      @view-dweller="emit('viewDweller', $event)"
    />

    <p class="text-xs leading-relaxed text-theme-primary/65">
      Dwellers earn a place by fighting three matching incidents, and teams only form while the
      station stands. Active members answer matching hazards automatically; reserves wait for a free
      place.
    </p>
  </section>
</template>
