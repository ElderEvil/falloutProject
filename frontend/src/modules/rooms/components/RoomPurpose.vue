<script setup lang="ts">
import { computed } from 'vue'
import type { Room } from '../models/room'
import { isCorridor, isElevator, isLivingQuarters, isVaultDoor } from '../models/roomParts'
import { useRoomStore } from '../stores/room'

/** What a room without its own controls is for, in a sentence. */
const props = defineProps<{ room: Room; nextTier?: number }>()
const roomStore = useRoomStore()

const text = computed(() => {
  const { room, nextTier } = props
  if (isCorridor(room)) return 'Holds this place for a room you choose later.'
  if (isElevator(room)) return 'Carries dwellers between floors. Nobody works here.'
  if (isLivingQuarters(room))
    return `Makes space for ${room.capacity ?? 0} more dwellers in the vault. Couples who stay in this room together can have children.`
  if (!isVaultDoor(room)) return null
  const config = roomStore.gridConfig
  const guards = 'Guards here meet attackers first.'
  if (!config?.door_hold_seconds_per_tier) return guards
  const at = (tier: number) =>
    `holds attackers outside for ${(tier - 1) * config.door_hold_seconds_per_tier} s and lowers their strength by ${(tier - 1) * config.door_difficulty_per_tier}`
  const now =
    room.tier > 1 ? `This door ${at(room.tier)}.` : 'Attackers break straight through this door.'
  return `${now}${nextTier ? ` Tier ${nextTier} ${at(nextTier)}.` : ''} ${guards}`
})
</script>

<template>
  <p v-if="text" class="text-sm text-theme-primary">{{ text }}</p>
</template>
