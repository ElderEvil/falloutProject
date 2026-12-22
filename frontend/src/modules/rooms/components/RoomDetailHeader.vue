<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { Room } from '../models/room'
import { roomStyle, roomStyleLabel } from '../models/room'
import { getRoomSegmentCount, getTrainingRoomCapacity } from '../utils/room'
import { isOverseersOffice, isResponseStation, isTrainingRoom } from '../models/roomParts'
import { officeSpeedPercent } from '@/modules/progression/models/quest'

interface Props {
  room: Room
  resourceIcon: string
  workerSlots?: number
  workers?: number
}

const props = defineProps<Props>()
const roomSegments = computed(() => getRoomSegmentCount(props.room))
const activeTheme = computed(() => {
  const style = roomStyle(props.room)
  return style === 'default' ? null : `${roomStyleLabel(style)} theme`
})
const roomSizeText = computed(() =>
  roomSegments.value > 1 ? `${roomSegments.value}× merged` : `${roomSegments.value}×`
)
const abilityLabel = computed(() => (isTrainingRoom(props.room) ? 'Trains' : 'Requires'))
// Training rooms store no resource capacity — show trainee spots instead, and
// the Response Station stores none either; its posts scale with the footprint.
const displayCapacity = computed(() =>
  isTrainingRoom(props.room) || isResponseStation(props.room)
    ? getTrainingRoomCapacity(props.room)
    : props.room.capacity || 0
)
// The Office buys quests, so its perk reads as information up here — never among the
// management actions, where it looked like a button that could be pressed.
const officePerk = computed(() => {
  if (!isOverseersOffice(props.room)) return null
  const slots = `${props.room.tier} quest slot${props.room.tier === 1 ? '' : 's'}`
  const speed = officeSpeedPercent(props.room.tier)
  return speed > 0 ? `${slots} · missions ${speed}% faster` : slots
})
</script>

<template>
  <h2
    v-if="workerSlots !== undefined"
    class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-theme-primary"
  >
    <span class="terminal-glow flex items-center gap-2 text-xl font-bold"
      ><Icon :icon="resourceIcon" />{{ room.name }}</span
    >
    <span class="header-metadata flex flex-wrap items-center gap-3 text-sm">
      <span>Tier {{ room.tier }}</span>
      <span>{{ roomSizeText }}</span>
      <span v-if="activeTheme">{{ activeTheme }}</span>
      <span v-if="room.capacity">Capacity: {{ room.capacity }}</span>
      <span class="rounded border border-theme-primary/40 px-2 py-1"
        >{{ workers ?? '…' }} / {{ workerSlots }} workers</span
      >
    </span>
  </h2>
  <div v-else class="modal-header min-w-0">
    <div class="header-content">
      <h2 class="room-title terminal-glow">
        <Icon :icon="resourceIcon" class="room-icon" />
        {{ room.name }}
      </h2>
      <div class="header-metadata" aria-label="Room information">
        <span class="metadata-item">{{ room.category }} Room</span>
        <span class="metadata-divider">&middot;</span>
        <span class="metadata-item">Tier {{ room.tier }}</span>
        <span v-if="activeTheme" class="metadata-divider">&middot;</span>
        <span v-if="activeTheme" class="metadata-item">{{ activeTheme }}</span>
        <span v-if="room.ability" class="metadata-divider">&middot;</span>
        <span v-if="room.ability" class="metadata-item"
          >{{ abilityLabel }}: {{ room.ability.charAt(0) }}</span
        >
        <span class="metadata-divider">&middot;</span>
        <span class="metadata-item">Capacity: {{ displayCapacity }}</span>
        <span class="metadata-divider">&middot;</span>
        <span class="metadata-item">Size: {{ roomSizeText }}</span>
      </div>
      <p v-if="officePerk" class="header-perk">
        <Icon icon="mdi:clipboard-text-clock" class="perk-icon" />
        <span>{{ officePerk }}</span>
      </p>
    </div>
  </div>
</template>

<style scoped>
.modal-header {
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--color-theme-glow);
}

.header-content {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.room-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 0;
  color: var(--color-theme-primary);
  font-size: 1.5rem;
  font-weight: bold;
  letter-spacing: 0.04em;
  line-height: 1.15;
}

.room-icon {
  width: 1.5rem;
  height: 1.5rem;
  color: var(--color-terminal-green);
}

.header-metadata {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  color: color-mix(in srgb, var(--color-theme-primary) 60%, transparent);
  font-size: 0.75rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  white-space: nowrap;
}

.metadata-item {
  color: inherit;
}

.metadata-divider {
  color: color-mix(in srgb, var(--color-theme-primary) 35%, transparent);
}

.header-perk {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0;
  color: color-mix(in srgb, var(--color-theme-primary) 80%, transparent);
  font-size: 0.75rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.perk-icon {
  width: 0.95rem;
  height: 0.95rem;
  color: var(--color-terminal-green);
}

@media (max-width: 720px) {
  .header-metadata {
    white-space: normal;
  }
}
</style>
