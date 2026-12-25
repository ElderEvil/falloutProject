<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoomStore } from '../stores/room'
import { isCorridor } from '../models/roomParts'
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
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'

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
    !isCorridorRoom.value &&
    props.room.name.toLowerCase() !== 'elevator' &&
    !isRoomAtRowEnd(roomStore.rooms, props.room)
)

// What the door does against attacks now, and what the next upgrade buys.
const doorBenefit = computed(() => {
  const config = roomStore.gridConfig
  if (!props.isVaultDoor || !config?.door_hold_seconds_per_tier) return null
  const at = (tier: number) =>
    `holds attackers outside for ${(tier - 1) * config.door_hold_seconds_per_tier} s and lowers their strength by ${(tier - 1) * config.door_difficulty_per_tier}`
  const { tier } = props.room
  const now = tier > 1 ? `This door ${at(tier)}.` : 'Attackers break straight through this door.'
  const next = props.upgradeInfo?.canUpgrade ? props.upgradeInfo.nextTier : null
  return next ? `${now} Tier ${next} ${at(next)}.` : now
})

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
  <div class="section room-management">
    <h3 class="section-title compact-modal:sr-only">
      <Icon icon="mdi:cog" class="h-5 w-5" />
      Management
    </h3>
    <p v-if="doorBenefit" class="mb-2 text-xs text-theme-primary">{{ doorBenefit }}</p>
    <div class="actions-grid">
      <slot />
      <Button
        v-if="!isCorridorRoom && upgradeInfo?.canUpgrade"
        @click="emit('upgrade')"
        :disabled="busy"
        variant="secondary"
        size="sm"
        class="action-btn action-btn--upgrade justify-start text-left"
      >
        <span class="flex min-w-0 items-center gap-1">
          <Icon icon="mdi:arrow-up-circle" class="h-4 w-4" />
          <span>Upgrade to Tier {{ upgradeInfo.nextTier }}</span>
        </span>
        <span class="cost-badge shrink-0">{{ upgradeInfo.upgradeCost }} caps</span>
      </Button>
      <Button
        v-else-if="!isCorridorRoom && upgradeInfo && upgradeInfo.maxTier > 1"
        disabled
        variant="secondary"
        size="sm"
        class="action-btn action-btn--upgrade justify-start"
      >
        <Icon icon="mdi:arrow-up-circle" class="h-4 w-4" />
        <span>Max tier reached ({{ room.tier }}/{{ upgradeInfo.maxTier }})</span>
      </Button>
      <Button
        v-if="!isCorridorRoom"
        @click="emit('unassignAll')"
        :disabled="busy || assignedDwellerCount === 0"
        variant="secondary"
        size="sm"
        class="action-btn justify-start"
      >
        <Icon icon="mdi:account-remove" class="h-4 w-4" />
        Unassign All
      </Button>

      <template v-if="isCorridorRoom">
        <Select
          :model-value="convertTarget"
          :disabled="busy"
          @update:model-value="updateConvertTarget"
        >
          <SelectTrigger class="action-btn" aria-label="Room to convert this corridor into">
            <SelectValue placeholder="Choose a room…" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="target in convertTargets" :key="target.name" :value="target.name">
              {{ target.name }} ({{ target.base_cost }} caps)
            </SelectItem>
          </SelectContent>
        </Select>
        <Button
          :disabled="busy || !convertTarget"
          @click="emit('convert', convertTarget)"
          variant="secondary"
          size="sm"
          class="action-btn justify-start"
        >
          <Icon icon="mdi:door-open" class="h-4 w-4" />
          Convert Corridor
        </Button>
      </template>

      <Button
        v-if="canSplit"
        :disabled="busy"
        @click="emit('split')"
        variant="secondary"
        size="sm"
        class="action-btn justify-start"
      >
        <Icon icon="mdi:arrow-split-vertical" class="h-4 w-4" />
        Split into {{ getRoomSegmentCount(room) }} rooms
      </Button>
      <Button
        v-for="neighbor in mergeCandidates"
        :key="neighbor.id"
        :disabled="busy"
        @click="emit('merge', neighbor.id)"
        variant="secondary"
        size="sm"
        class="action-btn justify-start"
      >
        <Icon icon="mdi:arrow-collapse-horizontal" class="h-4 w-4" />
        Merge {{ neighbor.coordinate_x! < room.coordinate_x! ? 'left' : 'right' }}
      </Button>

      <TooltipProvider v-if="isVaultDoor" :delay-duration="200">
        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              disabled
              variant="secondary"
              size="sm"
              class="action-btn destroy-btn justify-start"
            >
              <Icon icon="mdi:delete" class="h-4 w-4" />
              Destroy Room
            </Button>
          </TooltipTrigger>
          <TooltipContent>The Vault Door is vital and cannot be destroyed.</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <Button
        v-else
        @click="emit('destroy')"
        :disabled="busy || isInnerRoom"
        variant="secondary"
        size="sm"
        class="action-btn destroy-btn justify-start"
      >
        <Icon icon="mdi:delete" class="h-4 w-4" />
        Destroy Room
      </Button>
      <span v-if="isInnerRoom && !isVaultDoor" class="col-span-full text-xs"
        >Remove the outer rooms first.</span
      >
    </div>
  </div>
</template>

<style scoped>
.section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--color-theme-primary);
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  margin: 0;
}

.section-title :deep(svg) {
  width: 0.875rem;
  height: 0.875rem;
}

.actions-grid {
  display: flex;
  flex-wrap: nowrap;
  gap: 0.5rem;
  overflow-x: auto;
  padding: 0.25rem 0 0;
}

/* A phone in portrait has room for a second row, so nothing hides off the side. */
@media (max-width: 639px) {
  .actions-grid {
    flex-wrap: wrap;
  }
}

.action-btn {
  flex: 1 0 auto;
  height: 2.25rem;
  white-space: nowrap;
}

.action-btn.destroy-btn {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

.action-btn.destroy-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
  box-shadow: none;
}

.cost-badge {
  margin-left: auto;
  white-space: nowrap;
  padding: 0.125rem 0.5rem;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-theme-primary);
  color: var(--color-theme-primary);
  border-radius: 4px;
  font-size: 0.75rem;
  font-weight: bold;
}
</style>
