<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoomStore } from '../stores/room'
import { isCorridor, isElevator } from '../models/roomParts'
import {
  isRoomAtRowEnd,
  canRemodelRoom,
  getMergeCandidates,
  getRoomSegmentCount,
} from '../utils/room'
import { Icon } from '@iconify/vue/offline'
import type { Room } from '../models/room'
import type { AcceptableValue } from 'reka-ui'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import { Button } from '@/core/components/ui/button'
import OverflowMenu from '@/core/components/common/OverflowMenu.vue'

interface UpgradeInfo {
  canUpgrade: boolean
  upgradeCost: number
  nextTier: number
  maxTier: number
}

interface Props {
  room: Room
  upgradeInfo: UpgradeInfo | null
  isUpgrading: boolean
  isDestroying: boolean
  isRemodeling?: boolean
  isConverting?: boolean
  isVaultDoor: boolean
  assignedDwellerCount: number
  disabled?: boolean
}

const props = defineProps<Props>()
const roomStore = useRoomStore()
const isCorridorRoom = computed(() => isCorridor(props.room))
// A corridor is exempt from the row-end rule and reserves its slot for conversion.
const isInnerRoom = computed(
  () =>
    !isCorridorRoom.value && !isElevator(props.room) && !isRoomAtRowEnd(roomStore.rooms, props.room)
)

const convertTarget = ref('')
const updateConvertTarget = (value: AcceptableValue) => {
  convertTarget.value = typeof value === 'string' ? value : ''
}
const convertTargets = computed(() =>
  roomStore.availableRooms.filter(
    (room) => room.name !== 'Corridor' && room.name.toLowerCase() !== 'vault door'
  )
)

// The backend refuses to split the unique Radio studio, so never offer it.
const canSplit = computed(
  () =>
    props.room.name.toLowerCase() !== 'radio studio' &&
    canRemodelRoom(props.room) &&
    (props.room.size ?? props.room.size_min) > props.room.size_min
)
const mergeCandidates = computed(() => getMergeCandidates(roomStore.rooms, props.room))
const busy = computed(
  () =>
    props.disabled ||
    props.isUpgrading ||
    props.isDestroying ||
    props.isRemodeling ||
    props.isConverting
)

const emit = defineEmits<{
  upgrade: []
  destroy: []
  unassignAll: []
  split: []
  merge: [otherRoomId: string]
  convert: [targetName: string]
}>()
</script>

<template>
  <div class="room-management">
    <!-- The one thing this room is for comes first. -->
    <slot />
    <template v-if="!isCorridorRoom && upgradeInfo">
      <Button
        v-if="upgradeInfo.canUpgrade"
        :disabled="busy"
        variant="secondary"
        size="sm"
        @click="emit('upgrade')"
      >
        <Icon icon="mdi:arrow-up-circle" />
        <span>Upgrade to Tier {{ upgradeInfo.nextTier }}</span>
        <span class="cost-badge">{{ upgradeInfo.upgradeCost }} caps</span>
      </Button>
      <span v-else-if="upgradeInfo.maxTier > 1" class="text-xs text-muted-foreground"
        >Max tier reached ({{ room.tier }}/{{ upgradeInfo.maxTier }})</span
      >
    </template>
    <template v-if="isCorridorRoom">
      <Select
        :model-value="convertTarget"
        :disabled="busy"
        @update:model-value="updateConvertTarget"
      >
        <SelectTrigger aria-label="Room to convert this corridor into">
          <SelectValue placeholder="Choose a room…" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="target in convertTargets" :key="target.name" :value="target.name">
            {{ target.name }} ({{ target.base_cost }} caps)
          </SelectItem>
        </SelectContent>
      </Select>
      <Button :disabled="busy || !convertTarget" size="sm" @click="emit('convert', convertTarget)">
        <Icon icon="mdi:door-open" />
        Convert Corridor
      </Button>
    </template>

    <OverflowMenu class="ml-auto" label="More room actions" up>
      <Button
        v-if="!isCorridorRoom && !isElevator(room)"
        :disabled="busy || assignedDwellerCount === 0"
        variant="ghost"
        size="sm"
        role="menuitem"
        @click="emit('unassignAll')"
      >
        <Icon icon="mdi:account-remove" />
        Unassign All
      </Button>
      <Button
        v-if="canSplit"
        :disabled="busy"
        variant="ghost"
        size="sm"
        role="menuitem"
        @click="emit('split')"
      >
        <Icon icon="mdi:arrow-split-vertical" />
        Split into {{ getRoomSegmentCount(room) }} rooms
      </Button>
      <Button
        v-for="neighbor in mergeCandidates"
        :key="neighbor.id"
        :disabled="busy"
        variant="ghost"
        size="sm"
        role="menuitem"
        @click="emit('merge', neighbor.id)"
      >
        <Icon icon="mdi:arrow-collapse-horizontal" />
        Merge {{ neighbor.coordinate_x! < room.coordinate_x! ? 'left' : 'right' }}
      </Button>
      <Button
        :disabled="busy || isVaultDoor || isInnerRoom"
        variant="ghost"
        size="sm"
        role="menuitem"
        class="text-danger"
        @click="emit('destroy')"
      >
        <Icon icon="mdi:delete" />
        Destroy Room
      </Button>
      <p v-if="isVaultDoor || isInnerRoom" class="menu-note">
        {{
          isVaultDoor
            ? 'The Vault Door is vital and cannot be destroyed.'
            : 'Remove the outer rooms first.'
        }}
      </p>
    </OverflowMenu>
  </div>
</template>

<style scoped>
.room-management {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.menu-note {
  padding: 0 0.6rem 0.35rem;
  color: var(--color-muted-foreground);
  font-size: 0.7rem;
}

.cost-badge {
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--color-theme-primary);
  border-radius: 4px;
  background: var(--color-surface-sunken);
  color: var(--color-theme-primary);
  font-size: 0.75rem;
  font-weight: bold;
}
</style>
