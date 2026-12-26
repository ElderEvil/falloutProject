<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { Room } from '../models/room'
import { roomStyle, roomStyleLabel } from '../models/room'
import { getRoomSegmentCount } from '../utils/room'
import {
  isOverseersOffice,
  isStorageRoom,
  isTrainingRoom,
  isVaultDoor,
  producesResources,
  roomProduct,
  takesCrew,
} from '../models/roomParts'
import { getAbilityConfig } from '@/modules/dwellers/models/dweller'
import { officeSpeedPercent } from '@/modules/progression/models/quest'

interface Props {
  room: Room
  resourceIcon: string
  workerSlots?: number
  workers?: number
  hasApprentice?: boolean
}

const props = defineProps<Props>()
const roomSegments = computed(() => getRoomSegmentCount(props.room))
// Only facts a player can act on: an empty value or a room's own coordinates say nothing.
const facts = computed(() => {
  const { room, workerSlots } = props
  const style = roomStyle(room)
  const skill = getAbilityConfig(room.ability)?.label
  const crew = workerSlots
    ? `Crew: ${props.workers ?? '…'} / ${workerSlots}${props.hasApprentice ? ' + apprentice' : ''}`
    : null
  return [
    `${room.category.replace(/\.$/, '')} Room`,
    `Tier ${room.tier}`,
    style !== 'default' && `${roomStyleLabel(style)} theme`,
    crew,
    skill && !isVaultDoor(room) && takesCrew(room) && skillFact(skill),
    producesResources(room) && room.capacity && `Stores ${room.capacity} ${roomProduct(room)}`,
    isStorageRoom(room) && room.capacity && `Holds ${room.capacity} items`,
    roomSegments.value > 1 && `${roomSegments.value}× merged`,
  ].filter((fact) => typeof fact === 'string')
})
function skillFact(skill: string): string {
  if (isTrainingRoom(props.room)) return `Trains ${skill}`
  return producesResources(props.room) ? `${skill} improves output` : `Best skill: ${skill}`
}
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
  <div class="modal-header min-w-0">
    <div class="header-content">
      <h2 class="room-title terminal-glow">
        <Icon :icon="resourceIcon" class="room-icon" />
        {{ room.name }}
      </h2>
      <div class="header-metadata" aria-label="Room information">
        <template v-for="(fact, index) in facts" :key="fact">
          <span v-if="index" class="metadata-divider">&middot;</span>
          <span class="metadata-item">{{ fact }}</span>
        </template>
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
