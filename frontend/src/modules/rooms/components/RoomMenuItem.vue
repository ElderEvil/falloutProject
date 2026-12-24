<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { useRoomStore } from '../stores/room'
import { getRoomSegmentCount } from '../utils/room'
import { isCorridor, isRadioRoom } from '../models/roomParts'
import { getRoomDetailScene, gridSceneForSource, getRoomIconScene } from '../models/roomScenes'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useRoute } from 'vue-router'
import { getRoomImageUrl } from '@/core/utils/image'
import { Progress } from '@/core/components/ui/progress'
import { isLivingRoom, type RoomTemplate } from '../models/room'

const props = defineProps<{
  room: RoomTemplate
}>()

const emit = defineEmits<{
  (e: 'select', room: RoomTemplate): void
}>()

const route = useRoute()
const vaultStore = useVaultStore()
const roomStore = useRoomStore()
const showRoomImage = ref(true)
// The corridor has no original icon or catalog image; its room scene doubles as the menu picture.
const previewUrl = computed(
  () =>
    getRoomIconScene(props.room) ??
    (isCorridor(props.room)
      ? gridSceneForSource(getRoomDetailScene(props.room))
      : getRoomImageUrl(props.room.image_url))
)

const categoryIcons: Record<string, string> = {
  production: 'mdi:lightning-bolt',
  capacity: 'mdi:home',
  training: 'mdi:school',
  'misc.': 'mdi:hammer-wrench',
  quests: 'mdi:book-open',
  crafting: 'mdi:hammer',
  theme: 'mdi:palette',
  arena: 'mdi:sword-cross',
  response: 'mdi:shield-account',
}

const vaultId = computed(() => route.params.id as string)
const currentVault = computed(() => {
  return vaultId.value ? vaultStore.loadedVaults[vaultId.value] : null
})

const roomCost = computed(() => {
  const sameName =
    roomStore.roomsLoadedVaultId === vaultId.value
      ? roomStore.rooms.filter((room) => room.name === props.room.name)
      : []
  const count = sameName.reduce((total, room) => total + getRoomSegmentCount(room), 0)
  const base = props.room.base_cost + count * (props.room.incremental_cost ?? 0)
  if (!(sameName.length > 0 && isRadioRoom({ name: props.room.name }))) {
    return { min: base, max: base }
  }
  // The build adopts the touched studio's tier, so legacy mixed tiers offer a price range.
  const upgradeCharge = (tier: number) =>
    (tier >= 2 ? (props.room.t2_upgrade_cost ?? 0) : 0) +
    (tier >= 3 ? (props.room.t3_upgrade_cost ?? 0) : 0)
  const costs = [...new Set(sameName.map((room) => room.tier ?? 1))].map(
    (tier) => base + upgradeCharge(tier)
  )
  return { min: Math.min(...costs), max: Math.max(...costs) }
})
const roomCostLabel = computed(() => {
  const { min, max } = roomCost.value
  return min === max ? `${min}` : `${min}-${max}`
})
const canAfford = computed(() => {
  const caps = currentVault.value?.bottle_caps ?? 0
  return caps >= roomCost.value.min
})
const capsShortfall = computed(() =>
  Math.max(0, roomCost.value.min - (currentVault.value?.bottle_caps ?? 0))
)

const currentPopulation = computed(() => currentVault.value?.dweller_count ?? 0)

const isLocked = computed(() => {
  const popRequired = props.room.population_required
  if (!popRequired) return false
  return currentPopulation.value < popRequired
})
const selectable = computed(() => !isLocked.value && canAfford.value)

const populationProgress = computed(() => {
  const popRequired = props.room.population_required
  if (!popRequired) return 100
  return Math.min(100, Math.round((currentPopulation.value / popRequired) * 100))
})
const cellsLabel = computed(() => {
  const { size_min: min, size_max: max } = props.room
  if (min === max) return min === 1 ? '1 cell' : `${min} cells`
  return `${min}-${max} cells`
})
const categoryIcon = computed(() => categoryIcons[props.room.category.toLowerCase()] ?? 'mdi:cube')

const onboardingAnchor = computed(() =>
  isLivingRoom(props.room) ? 'build-living-room' : undefined
)
</script>

<template>
  <!-- @vue-ignore -->
  <li
    @click="selectable && emit('select', room)"
    role="button"
    tabindex="0"
    :aria-disabled="!selectable"
    @keydown.enter.prevent="selectable && emit('select', room)"
    @keydown.space.prevent="selectable && emit('select', room)"
    :data-onboarding="onboardingAnchor"
    class="room-menu-item"
    :class="{
      locked: isLocked,
      affordable: !isLocked && canAfford,
      expensive: !isLocked && !canAfford,
    }"
  >
    <div class="room-item-content">
      <div class="room-header">
        <div class="room-name">{{ room.name }}</div>
        <Icon v-if="isLocked" icon="mdi:lock" class="lock-icon" />
      </div>

      <div class="room-icon">
        <img
          v-if="previewUrl && showRoomImage"
          :src="previewUrl"
          :alt="`${room.name} preview`"
          class="room-preview"
          @error="showRoomImage = false"
        />
        <Icon v-else :icon="categoryIcon" class="category-icon" />
      </div>

      <div class="room-details">
        <div class="room-detail-row">
          <div class="room-category text-theme-primary">
            <Icon :icon="categoryIcon" class="w-4 h-4" />
            <span>{{ room.category }}</span>
          </div>

          <div class="room-size text-theme-primary">
            <Icon icon="mdi:resize" class="w-4 h-4" />
            <span>{{ cellsLabel }}</span>
          </div>
        </div>

        <div class="room-detail-row">
          <div class="room-cost text-theme-primary">
            <Icon icon="mdi:coins" class="w-4 h-4" />
            <span>{{ roomCostLabel }}</span>
          </div>

          <div v-if="room.population_required" class="room-population text-theme-primary">
            <Icon icon="mdi:account-group" class="w-4 h-4" />
            <span>{{ currentPopulation }}/{{ room.population_required }}</span>
          </div>
        </div>

        <!-- @vue-ignore -->
        <Progress
          v-if="room.population_required"
          :model-value="populationProgress"
          aria-label="Population requirement progress"
          size="xs"
        />

        <p v-if="!isLocked && !canAfford" class="room-shortfall" role="status">
          <Icon icon="mdi:alert-circle-outline" class="w-4 h-4" />
          <span>Need {{ capsShortfall }} more caps</span>
        </p>
        <p v-if="!isLocked && !canAfford" class="text-xs text-theme-primary opacity-80">
          Sell stored items or destroy a room for a refund.
        </p>
      </div>
    </div>
  </li>
</template>

<style scoped>
.room-menu-item {
  padding: 1rem;
  background: var(--color-surface);
  border: 2px solid var(--color-surface-hover);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.25s ease;
  font-family: 'Courier New', monospace;
  position: relative;
  overflow: hidden;
}

.room-menu-item.affordable {
  border-color: var(--color-theme-primary);
  background: var(--color-surface-raised);
}

.room-menu-item.affordable:hover {
  border-color: var(--color-theme-primary);
  transform: translateY(-3px);
  box-shadow: 0 6px 16px var(--color-theme-glow);
  background: var(--color-surface-hover);
}

.room-menu-item.expensive {
  border-color: var(--color-warning);
  background: var(--color-surface);
  cursor: not-allowed;
}

.room-menu-item.expensive:hover {
  border-color: var(--color-warning);
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(255, 153, 0, 0.2);
}

.room-shortfall {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  color: var(--color-warning);
  font-size: 0.8rem;
  font-weight: bold;
  letter-spacing: 0.02em;
}

.room-menu-item.locked {
  border-color: var(--color-gray-600);
  opacity: 0.5;
  cursor: not-allowed;
  background: var(--color-surface-sunken);
}

.room-item-content {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  position: relative;
  z-index: 1;
}

.room-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--color-surface-hover);
}

.room-name {
  color: var(--color-theme-primary);
  font-size: 0.95rem;
  font-weight: bold;
  letter-spacing: 0.025em;
}

.lock-icon {
  width: 18px;
  height: 18px;
  color: var(--color-danger);
}

.room-icon {
  display: flex;
  justify-content: center;
  align-items: center;
  height: 64px;
  margin: 0.25rem 0;
}

.category-icon {
  width: 56px;
  height: 56px;
  color: var(--color-theme-primary);
  transition: transform 0.25s ease;
}

.room-preview {
  width: 100%;
  height: 64px;
  object-fit: contain;
  transition: transform 0.25s ease;
}

.room-menu-item:hover .category-icon,
.room-menu-item:hover .room-preview {
  transform: scale(1.1);
}

.room-details {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  font-size: 0.8rem;
}

.room-detail-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem;
}

.room-category,
.room-cost,
.room-population,
.room-size {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.room-cost {
  font-weight: bold;
}
</style>
