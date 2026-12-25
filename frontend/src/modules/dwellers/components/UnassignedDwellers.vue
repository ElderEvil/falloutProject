<script setup lang="ts">
import { notifyErrorOnce } from '@/core/utils/errorHandler'

import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useDwellerStore, compareDwellers, matchesAgeGroup } from '../stores/dweller'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useToast } from '@/core/composables/useToast'
import { Icon } from '@iconify/vue/offline'
import type { components } from '@/core/types/api.generated'
import { getRarityColor } from '@/core/models/items'
import {
  GENDER_CONFIG_MAP,
  canDepartToWasteland,
  getDwellerDisplayName,
  type DwellerShort,
} from '../models/dweller'
import { eligibleDwellers } from '../models/eligibility'
import { useVaultRoster, useVaultRosterComplete } from '../composables/useVaultRoster'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { hasFreeWorkerSlot } from '@/modules/rooms/utils/room'
import DwellerAgeBadge from './DwellerAgeBadge.vue'
import DwellerGenderBadge from './DwellerGenderBadge.vue'
import DwellerRarityBadge from './DwellerRarityBadge.vue'
import DwellerFilterPanel from './DwellerFilterPanel.vue'
import DwellerFilterGroup from './DwellerFilterGroup.vue'
import DwellerPortrait from './DwellerPortrait.vue'
import { isTapActivation, useDwellerTapMove } from '../composables/useDwellerTapMove'

type RarityFilter = 'all' | components['schemas']['RarityEnum']
type GenderFilter = 'all' | components['schemas']['GenderEnum']

const { filter: dwellerStore, management: dwellerManagementStore } = useDwellerStore()
const authStore = useAuthStore()
const toast = useToast()

// Filter preferences are now automatically loaded via useLocalStorage in the store

// Rarity and gender are specific to this compact assignment panel; age and
// sorting use the shared preferences from the Dwellers view.
const filterRarity = ref<RarityFilter>('all')
const filterGender = ref<GenderFilter>('all')

const RARITY_FILTERS: { value: RarityFilter; label: string; icon: string; accent?: string }[] = [
  { value: 'all', label: 'All', icon: 'mdi:star-circle-outline' },
  { value: 'common', label: 'Common', icon: 'mdi:star-outline', accent: getRarityColor('common') },
  { value: 'rare', label: 'Rare', icon: 'mdi:star', accent: getRarityColor('rare') },
  {
    value: 'legendary',
    label: 'Legendary',
    icon: 'mdi:star-four-points',
    accent: getRarityColor('legendary'),
  },
]

const GENDER_FILTERS: { value: GenderFilter; label: string; icon: string; accent?: string }[] = [
  { value: 'all', label: 'All', icon: 'mdi:account-multiple' },
  ...Object.entries(GENDER_CONFIG_MAP).map(([value, config]) => ({
    value: value as GenderFilter,
    label: config.label,
    icon: config.icon,
    accent: config.color,
  })),
]

// The whole vault where it is loaded, the server-filtered page otherwise — the tray must not
// sit empty because the rooms view never loaded the full roster.
const roster = useVaultRoster()

// Who may be posted at all — the same rule the room pickers use, so the tray cannot offer
// someone the picker would refuse.
const assignableDwellers = computed(
  () => eligibleDwellers(roster.value, { feature: 'roster-assignment' }).candidates
)

const hasAnyUnassigned = computed(() => assignableDwellers.value.length > 0)

// Waiting dwellers in a vault with no free slot need a new room, not a drag: say so.
// Slot counts are only trusted from the whole vault's roster.
const roomStore = useRoomStore()
const rosterComplete = useVaultRosterComplete()
const vaultIsFull = computed(
  () =>
    hasAnyUnassigned.value &&
    rosterComplete.value &&
    roomStore.rooms.length > 0 &&
    !hasFreeWorkerSlot(
      roomStore.rooms,
      roster.value.filter((dweller) => dweller.status !== 'dead')
    )
)

// Use the unfiltered roster, not the server-filtered page: a persisted race, status or
// other roster filter must not hide an assignable dweller from this tray. Ordered by the
// shared sort preference.
const unassignedDwellers = computed(() => {
  const filtered = assignableDwellers.value.filter(
    (dweller) =>
      matchesAgeGroup(dweller, dwellerStore.filterAgeGroup) &&
      (filterRarity.value === 'all' || dweller.rarity === filterRarity.value) &&
      (filterGender.value === 'all' || dweller.gender === filterGender.value)
  )

  return filtered.sort((a, b) =>
    compareDwellers(a, b, dwellerStore.sortBy, dwellerStore.sortDirection)
  )
})

// Landscape phones and tablets cannot fit the tray and the room grid at card size, so the
// tray renders dense and folds its filters away while the room grid stays reachable.
const isCompact = useMediaQuery('(max-height: 620px), (pointer: coarse)')
// Layout and input are separate signals: a short desktop window gets the dense tray but
// still drags with a mouse, while a touchscreen needs tap copy regardless of its height.
const isTouch = useMediaQuery('(pointer: coarse)')

// The badge counts what the tray shows; a narrowing filter keeps the total visible so a
// zero-match filter does not read like an empty vault.
const countLabel = computed(() =>
  unassignedDwellers.value.length === assignableDwellers.value.length
    ? `${assignableDwellers.value.length}`
    : `${unassignedDwellers.value.length} / ${assignableDwellers.value.length}`
)

const hintText = computed(() =>
  isTouch.value
    ? 'Tap a dweller, then a room to assign'
    : 'Drag dwellers here to unassign them from rooms'
)

const isDraggingOver = ref(false)

const { isSelected, select } = useDwellerTapMove()

// Coarse pointers pick the dweller up; the room grid owns the assignment.
const handleTapSelect = (
  event: MouseEvent | KeyboardEvent,
  dweller: DwellerShort,
  fromKeyboard = false
) => {
  if (!fromKeyboard && !isTapActivation(event)) return
  event.stopPropagation()
  select(dweller)
  // On a touch viewport the room grid sits below the tray; folding the tray back to
  // its summary is what brings the rooms on screen for the second tap. The room
  // grid's banner keeps the picked dweller visible until they are placed.
  if (isTouch.value) isCollapsed.value = true
}

// The panel folds itself away when the roster empties and unfolds when the
// first dweller needs assigning. The watch drives off the unfiltered roster so
// a zero-match filter never hides its own controls; any other change leaves a
// manual toggle alone.
const isCollapsed = ref(!hasAnyUnassigned.value)
watch(hasAnyUnassigned, (has) => {
  isCollapsed.value = !has
})

// The summary click is intercepted so Vue state stays the single source of
// truth; letting the native disclosure toggle itself would desync from the
// bound `open` attribute and snap the panel shut on the next re-render.
const toggleCollapsed = () => {
  isCollapsed.value = !isCollapsed.value
}

const emit = defineEmits<{
  close: []
  dragStart: [dweller: DwellerShort]
  dragEnd: []
}>()

// The entrance opens this list; folding it, or placing the last dweller, puts it away.
watch(isCollapsed, (collapsed) => {
  if (collapsed) emit('close')
})

const handleDragStart = (event: DragEvent, dweller: DwellerShort) => {
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(
      'application/json',
      JSON.stringify({
        dwellerId: dweller.id,
        firstName: dweller.first_name,
        lastName: dweller.last_name,
      })
    )
  }
  emit('dragStart', dweller)
}

const handleDragEnd = () => {
  emit('dragEnd')
}

const handleDropZoneDragOver = (event: DragEvent) => {
  event.preventDefault()
  event.dataTransfer!.dropEffect = 'move'
  isDraggingOver.value = true
  // A drag over the folded panel unfolds it so the drop zone can catch it.
  isCollapsed.value = false
}

const handleDropZoneDragLeave = (event: DragEvent) => {
  if (
    event.relatedTarget instanceof Node &&
    (event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    return
  isDraggingOver.value = false
}

const handleDropZoneDrop = async (event: DragEvent) => {
  event.preventDefault()
  isDraggingOver.value = false

  try {
    const data = JSON.parse(event.dataTransfer!.getData('application/json'))
    const { dwellerId, firstName, lastName, currentRoomId } = data

    // Only unassign if dweller is currently in a room
    if (!currentRoomId) {
      return
    }

    await dwellerManagementStore.unassignDwellerFromRoom(dwellerId)

    toast.success(`${firstName} ${lastName} unassigned from room`)
  } catch (error) {
    notifyErrorOnce(error, 'Failed to unassign dweller')
  }
}
</script>

<template>
  <details
    class="unassigned-dwellers-panel group"
    :class="{ 'unassigned-dwellers-panel--compact': isCompact }"
    :open="!isCollapsed"
    @dragover="handleDropZoneDragOver"
    @dragleave="handleDropZoneDragLeave"
    @drop="handleDropZoneDrop"
  >
    <summary
      class="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-primary [&::-webkit-details-marker]:hidden"
      @click.prevent="toggleCollapsed"
    >
      <h3 class="panel-title">
        <Icon icon="mdi:account-multiple" class="inline h-5 w-5" :ariaHidden="true" />
        Unassigned Dwellers
        <span class="count-badge">{{ countLabel }}</span>
      </h3>
      <Icon
        icon="mdi:chevron-down"
        class="size-5 shrink-0 text-theme-primary transition-transform group-open:rotate-180"
        :ariaHidden="true"
      />
    </summary>

    <div class="panel-header">
      <div class="header-row">
        <p class="panel-subtitle text-theme-primary">
          {{ hintText }}
        </p>
        <p v-if="vaultIsFull" class="panel-subtitle text-warning" role="status">
          <Icon icon="mdi:home-alert" class="inline h-4 w-4" :ariaHidden="true" />
          Every room is full. Build or expand a room to place them.
        </p>

        <!-- Shared filter controls; age and sorting come from the Dwellers view -->
        <DwellerFilterPanel
          class="w-full"
          :collapsible="isCompact"
          :show-status-filter="false"
          :show-age-filter="true"
        >
          <template #additional-filters>
            <DwellerFilterGroup
              label="Filter by Rarity"
              icon="mdi:star-four-points"
              :options="RARITY_FILTERS"
              :model-value="filterRarity"
              @update:model-value="filterRarity = $event as RarityFilter"
            />
            <DwellerFilterGroup
              label="Filter by Gender"
              icon="mdi:gender-male-female"
              :options="GENDER_FILTERS"
              :model-value="filterGender"
              @update:model-value="filterGender = $event as GenderFilter"
            />
          </template>
        </DwellerFilterPanel>
      </div>
    </div>

    <div
      v-if="unassignedDwellers.length === 0"
      class="empty-state [&>*]:pointer-events-none"
      :class="{ 'drop-zone-active': isDraggingOver }"
    >
      <template v-if="isDraggingOver">
        <Icon icon="mdi:arrow-down-bold" class="h-12 w-12 animate-bounce text-theme-primary" />
        <p class="drop-message">Drop to unassign</p>
      </template>
      <template v-else-if="hasAnyUnassigned">
        <Icon icon="mdi:filter-off-outline" class="h-12 w-12 text-theme-primary" />
        <p>No dwellers match the filters</p>
      </template>
      <template v-else>
        <Icon icon="mdi:check-circle" class="h-12 w-12 text-theme-primary" />
        <p>All dwellers are assigned!</p>
      </template>
    </div>

    <div v-else class="dweller-grid-container">
      <div v-if="isDraggingOver" class="drop-overlay">
        <Icon icon="mdi:arrow-down-bold" class="h-12 w-12 animate-bounce" />
        <p>Drop to unassign</p>
      </div>

      <div class="dweller-grid">
        <div
          v-for="dweller in unassignedDwellers"
          :key="dweller.id"
          class="dweller-card"
          :class="{ 'dweller-card--selected': isSelected(dweller.id) }"
          v-bind="{
            'data-onboarding': canDepartToWasteland(dweller) ? 'dweller-drag-source' : undefined,
          }"
          draggable="true"
          role="button"
          tabindex="0"
          :aria-pressed="isSelected(dweller.id)"
          @click="handleTapSelect($event, dweller)"
          @keydown.enter.prevent="handleTapSelect($event, dweller, true)"
          @keydown.space.prevent="handleTapSelect($event, dweller, true)"
          @dragstart="handleDragStart($event, dweller)"
          @dragend="handleDragEnd"
        >
          <div class="dweller-top">
            <div
              class="dweller-avatar"
              :style="{ '--rarity-ring': getRarityColor(dweller.rarity) }"
            >
              <DwellerPortrait
                :resident="dweller"
                :thumbnail-url="dweller.thumbnail_url"
                :alt="getDwellerDisplayName(dweller)"
                image-class="avatar-image"
                :fallback-class="
                  isCompact ? 'h-9 w-9 text-theme-primary/60' : 'h-14 w-14 text-theme-primary/60'
                "
              />
            </div>

            <div class="dweller-heading">
              <p class="dweller-name">{{ getDwellerDisplayName(dweller) }}</p>
              <div class="dweller-meta">
                <span class="dweller-level">Lv {{ dweller.level }}</span>
                <DwellerAgeBadge :age-group="dweller.age_group" size="sm" />
                <DwellerGenderBadge v-if="!isCompact" :gender="dweller.gender" size="sm" />
                <DwellerRarityBadge :rarity="dweller.rarity" size="sm" />
              </div>
            </div>
          </div>

          <div class="dweller-stats">
            <div class="stat-item" title="Strength">
              <span class="stat-label">S</span>
              <span class="stat-value">{{ dweller.strength }}</span>
            </div>
            <div class="stat-item" title="Perception">
              <span class="stat-label">P</span>
              <span class="stat-value">{{ dweller.perception }}</span>
            </div>
            <div class="stat-item" title="Endurance">
              <span class="stat-label">E</span>
              <span class="stat-value">{{ dweller.endurance }}</span>
            </div>
            <div class="stat-item" title="Charisma">
              <span class="stat-label">C</span>
              <span class="stat-value">{{ dweller.charisma }}</span>
            </div>
            <div class="stat-item" title="Intelligence">
              <span class="stat-label">I</span>
              <span class="stat-value">{{ dweller.intelligence }}</span>
            </div>
            <div class="stat-item" title="Agility">
              <span class="stat-label">A</span>
              <span class="stat-value">{{ dweller.agility }}</span>
            </div>
            <div class="stat-item" title="Luck">
              <span class="stat-label">L</span>
              <span class="stat-value">{{ dweller.luck }}</span>
            </div>
          </div>

          <div v-if="isSelected(dweller.id)" class="selected-check" aria-hidden="true">
            <Icon icon="mdi:check-circle" class="h-5 w-5" />
          </div>

          <div v-else-if="!isTouch" class="drag-indicator">
            <Icon icon="mdi:drag" class="h-5 w-5 text-muted-foreground" />
          </div>
        </div>
      </div>
    </div>
  </details>
</template>

<style scoped>
.unassigned-dwellers-panel {
  background: rgba(0, 0, 0, 0.6);
  border: 1px solid var(--color-theme-primary);
  border-radius: 8px;
  padding: 1rem;
  margin-bottom: 1rem;
  font-family: 'Courier New', monospace;
}

.panel-header {
  margin-bottom: 1rem;
  border-bottom: 1px solid var(--color-theme-glow);
  padding-bottom: 0.5rem;
}

.header-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.75rem;
}

.panel-title {
  color: var(--color-theme-primary);
  font-size: 1.25rem;
  font-weight: bold;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--color-theme-primary);
  color: var(--color-terminal-background);
  font-size: 0.875rem;
  font-weight: bold;
  min-width: 24px;
  height: 24px;
  border-radius: 12px;
  padding: 0 0.5rem;
}

.panel-subtitle {
  font-size: 0.875rem;
  margin-top: 0.25rem;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  color: var(--color-theme-glow);
  gap: 0.5rem;
  transition: all 0.3s ease;
  border: 2px dashed transparent;
  border-radius: 8px;
  min-height: 120px;
}

.empty-state.drop-zone-active {
  border-color: var(--color-theme-primary);
  background: var(--color-theme-glow);
  box-shadow: 0 0 20px var(--color-theme-glow);
}

.drop-message {
  color: var(--color-theme-primary);
  font-weight: bold;
  font-size: 1.125rem;
}

.dweller-grid-container {
  position: relative;
}

.drop-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--color-theme-glow);
  border: 3px dashed var(--color-theme-primary);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--color-theme-primary);
  font-size: 1.25rem;
  font-weight: bold;
  gap: 1rem;
  z-index: 10;
  pointer-events: none;
}

.dweller-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 0.875rem;
  max-height: 440px;
  overflow-y: auto;
  /* Room for the hover lift and its shadow inside the scroll clip. */
  padding: 0.25rem 0.5rem 0.5rem 0;
}

.dweller-grid::-webkit-scrollbar {
  width: 8px;
}

.dweller-grid::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.3);
  border-radius: 4px;
}

.dweller-grid::-webkit-scrollbar-thumb {
  background: var(--color-theme-primary);
  border-radius: 4px;
}

.dweller-grid::-webkit-scrollbar-thumb:hover {
  background: var(--color-theme-accent);
}

.dweller-card {
  position: relative;
  background: rgba(0, 0, 0, 0.4);
  border: 1px solid var(--color-theme-glow);
  border-radius: 6px;
  padding: 1rem;
  cursor: grab;
  transition: all 0.2s ease;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.dweller-card:hover {
  border-color: var(--color-theme-primary);
  background: rgba(0, 0, 0, 0.6);
  transform: translateY(-2px);
  box-shadow: 0 4px 8px var(--color-theme-glow);
  z-index: 1;
}

.dweller-card:active {
  cursor: grabbing;
  opacity: 0.7;
}

.dweller-top {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.dweller-avatar {
  position: relative;
  width: 56px;
  height: 56px;
  flex-shrink: 0;
}

.avatar-image {
  width: 56px;
  height: 56px;
  object-fit: cover;
  border-radius: 50%;
  border: 2px solid var(--rarity-ring, var(--color-theme-primary));
}

.dweller-heading {
  flex: 1;
  min-width: 0;
}

.dweller-name {
  color: var(--color-theme-primary);
  font-weight: bold;
  font-size: 0.9375rem;
  margin-bottom: 0.25rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 1.25rem;
}

.dweller-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem 0.5rem;
  row-gap: 0.4rem;
}

.dweller-level {
  margin-right: 0.25rem;
  color: var(--color-theme-primary);
  opacity: 0.7;
  font-size: 0.6875rem;
  font-weight: 600;
  white-space: nowrap;
}

.dweller-stats {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 0.25rem;
  padding-top: 0.625rem;
  border-top: 1px solid var(--color-theme-glow);
}

.stat-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.125rem;
  font-size: 0.625rem;
}

.stat-label {
  color: var(--color-theme-primary);
  opacity: 0.6;
  font-weight: bold;
}

.stat-value {
  color: var(--color-theme-primary);
  font-weight: bold;
  font-size: 0.75rem;
}

.drag-indicator {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  opacity: 0.5;
}

.dweller-card:hover .drag-indicator {
  opacity: 1;
}

.dweller-card--selected {
  border-color: var(--color-theme-primary);
  box-shadow: 0 0 12px var(--color-theme-glow);
}

.selected-check {
  position: absolute;
  top: 0.375rem;
  right: 0.375rem;
  color: var(--color-theme-primary);
}

/* === Compact tray (landscape phones, tablets) ===
   The tray and the room grid cannot both fit at card size in a ~400px-tall viewport,
   so the tray renders dense, keeps two rows in view, and folds its filters away. */
.unassigned-dwellers-panel--compact {
  padding: 0.5rem;
  margin-bottom: 0.5rem;
}

.unassigned-dwellers-panel--compact .panel-header {
  margin-bottom: 0.5rem;
  padding-bottom: 0.25rem;
}

.unassigned-dwellers-panel--compact .header-row {
  gap: 0.5rem;
}

.unassigned-dwellers-panel--compact .panel-title {
  font-size: 1rem;
}

.unassigned-dwellers-panel--compact .panel-subtitle {
  margin-top: 0;
  font-size: 0.75rem;
}

.unassigned-dwellers-panel--compact .dweller-grid {
  grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
  gap: 0.5rem;
  max-height: 11rem;
  padding: 0.125rem 0.375rem 0.375rem 0;
}

.unassigned-dwellers-panel--compact .dweller-card {
  gap: 0.375rem;
  padding: 0.5rem;
}

.unassigned-dwellers-panel--compact .dweller-top {
  gap: 0.5rem;
}

.unassigned-dwellers-panel--compact .dweller-avatar,
.unassigned-dwellers-panel--compact .avatar-image {
  width: 36px;
  height: 36px;
}

.unassigned-dwellers-panel--compact .dweller-name {
  margin-bottom: 0;
  font-size: 0.8125rem;
  padding-right: 1rem;
}

.unassigned-dwellers-panel--compact .dweller-level {
  margin-right: 0;
  font-size: 0.625rem;
}

.unassigned-dwellers-panel--compact .dweller-meta {
  gap: 0.25rem 0.3rem;
  row-gap: 0.2rem;
}

.unassigned-dwellers-panel--compact .dweller-stats {
  padding-top: 0.25rem;
}

.unassigned-dwellers-panel--compact .stat-label {
  font-size: 0.5625rem;
}

.unassigned-dwellers-panel--compact .stat-value {
  font-size: 0.6875rem;
}

.unassigned-dwellers-panel--compact .drag-indicator {
  display: none;
}
</style>
