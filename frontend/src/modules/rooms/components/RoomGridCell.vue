<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import RoomDwellers from '@/modules/dwellers/components/RoomDwellers.vue'
import { getIncidentIcon } from '@/modules/combat/models/incident'
import type { Incident, IncidentAftermath } from '@/modules/combat/models/incident'
import type { Room } from '../models/room'
import { ENTRANCE_UNITS } from '../models/grid'
import { getAbilityConfig } from '@/modules/dwellers/models/dweller'
import { getRoomImageUrl } from '@/core/utils/image'
import { isBarbershop, isCorridor, isElevator, takesCrew } from '../models/roomParts'
import { getRoomDetailScene, getRoomGridScene } from '../models/roomScenes'
import { useFallbackImage } from '../composables/useFallbackImage'
import { getRoomSegmentCount } from '../utils/room'
import ElevatorDoors from './ElevatorDoors.vue'
import TooltipLabel from './TooltipLabel.vue'
interface Props {
  room: Room
  isInnerRoom?: boolean
  showRoomImages: boolean
  isPowerOutage: boolean
  selected: boolean
  isDraggingOver: boolean
  highlighted: boolean
  merged: boolean
  rushed?: boolean
  rushOutcome?: 'success' | 'failure' | null
  nearbyFire?: Incident
  aftermath?: IncidentAftermath
  shaftX?: number
  incident?: Incident | null
  /** Seconds the vault door still keeps the incident outside this room. */
  holdSeconds?: number
  overseerAttentionCount?: number
  petitionCaseCount?: number
  onboardingAnchor?: string
}

const props = defineProps<Props>()

// Compact grid artwork first, then the original scene and configured sprite.
const { url: roomImageUrl, onError: imageFailed } = useFallbackImage(() => [
  getRoomGridScene(props.room),
  getRoomDetailScene(props.room),
  getRoomImageUrl(props.room.image_url),
])

const emit = defineEmits<{
  click: [room: Room, event: MouseEvent | KeyboardEvent]
  upgrade: [roomId: string, event: MouseEvent]
  destroy: [roomId: string, event: MouseEvent]
  'incident-click': [incidentId: string]
  dragover: [event: DragEvent, roomId: string]
  dragleave: []
  drop: [event: DragEvent, roomId: string]
}>()

// Styles for grid placement
const gridStyle = computed(() => {
  const col = ENTRANCE_UNITS + (props.room.coordinate_x ?? 0) + 1
  const span = props.room.size || props.room.size_min
  return {
    gridRow: (props.room.coordinate_y ?? 0) + 1,
    gridColumn: `${col} / span ${span}`,
  }
})

// Template-bound helpers

const isRoomAffectedByOutage = (): boolean => {
  if (!props.isPowerOutage) return false
  return props.room.ability?.toLowerCase() !== 'strength'
}

// The stat to look for in whoever is posted here.
const abilityConfig = computed(() =>
  takesCrew(props.room) ? getAbilityConfig(props.room.ability) : null
)

const canUpgrade = (r: Room): boolean => {
  const maxTier = r.t2_upgrade_cost && r.t3_upgrade_cost ? 3 : r.t2_upgrade_cost ? 2 : 1
  return r.tier < maxTier
}

const getUpgradeCost = (r: Room): number => {
  const segments = getRoomSegmentCount(r)
  if (r.tier === 1 && r.t2_upgrade_cost) return r.t2_upgrade_cost * segments
  if (r.tier === 2 && r.t3_upgrade_cost) return r.t3_upgrade_cost * segments
  return 0
}
const upgradeLabel = computed(
  () => `Upgrade to Tier ${props.room.tier + 1} (${getUpgradeCost(props.room)} caps)`
)

const handleIncidentClick = (event: MouseEvent | KeyboardEvent) => {
  if (props.incident) {
    event.stopPropagation()
    emit('incident-click', props.incident.id)
  }
}

const attentionCount = computed(() =>
  props.room.name.toLowerCase() === "overseer's office" ? (props.overseerAttentionCount ?? 0) : 0
)
// The desk lives inside the Office, so the tile has to say that something is on it.
const petitionCount = computed(() =>
  props.room.name.toLowerCase() === "overseer's office" ? (props.petitionCaseCount ?? 0) : 0
)

// 1-unit cells (elevator, vault door, etc.) render icon-only — text would not fit.
const isSmallCell = computed(() => (props.room.size ?? props.room.size_min ?? 3) <= 1)
const doorsFailed = ref(false)
const showsDoors = computed(
  () => props.showRoomImages && !doorsFailed.value && isElevator(props.room)
)

const cellTitle = computed(() => {
  const tier = props.room.tier ? ` (Tier ${props.room.tier})` : ''
  return `${props.room.name}${tier}`
})

function handleDragLeave(event: DragEvent): void {
  if (
    event.relatedTarget instanceof Node &&
    (event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    return
  emit('dragleave')
}
</script>

<template>
  <!-- @vue-ignore -->
  <div
    :style="gridStyle"
    class="room built-room"
    :class="{
      selected,
      'drag-over': isDraggingOver,
      'has-incident': !!incident,
      'has-tier': !!room.tier,
      highlighted,
      'room-merge-pulse': merged,
      'room-rush-success': rushed && rushOutcome === 'success',
      'room-rush-fail': rushed && rushOutcome === 'failure',
      'power-outage': isRoomAffectedByOutage(),
    }"
    :aria-label="isSmallCell ? cellTitle : undefined"
    :data-onboarding="onboardingAnchor"
    draggable="false"
    role="button"
    tabindex="0"
    @click="emit('click', room, $event)"
    @keydown.enter.prevent="emit('click', room, $event)"
    @keydown.space.prevent="emit('click', room, $event)"
    @dragover="emit('dragover', $event, room.id)"
    @dragleave="handleDragLeave"
    @drop="emit('drop', $event, room.id)"
  >
    <div class="room-content">
      <!-- Room Image (toggleable) -->
      <ElevatorDoors
        v-if="showsDoors"
        class="room-background-image"
        :label="room.name"
        @error="doorsFailed = true"
      />
      <img
        v-else-if="showRoomImages && roomImageUrl"
        :src="roomImageUrl"
        :alt="room.name"
        class="room-background-image"
        :class="isCorridor(room) ? 'object-fill' : 'object-cover'"
        draggable="false"
        :fetchpriority="room.name.trim().toLowerCase() === 'vault door' ? 'high' : 'auto'"
        decoding="async"
        @error="imageFailed"
      />
      <!-- 1-unit cells (elevator, corridors saved before they were 3 units): icon only, no text -->
      <div v-if="isSmallCell && !showsDoors" class="small-cell-icon">
        <Icon
          :icon="room.name.toLowerCase() === 'corridor' ? 'mdi:door-open' : 'mdi:elevator'"
          class="small-cell-icon-svg"
        />
      </div>
      <!-- Regular rooms: compact header -->
      <TooltipLabel v-else-if="!isSmallCell" :label="cellTitle">
        <div class="room-info-overlay">
          <div class="room-header">
            <h3 class="room-name">{{ room.name }}</h3>
            <span v-if="abilityConfig" class="room-ability">
              <Icon
                :icon="abilityConfig.icon"
                class="ability-icon"
                :class="{ 'ability-icon--drag-over': isDraggingOver }"
              />
              <span
                v-if="isDraggingOver && abilityConfig"
                class="drag-ability-letter"
                role="img"
                :aria-label="`Assign a dweller with high ${abilityConfig.label}`"
                >{{ abilityConfig.letter }}</span
              >
            </span>
          </div>
          <div v-if="room.tier && !incident" class="room-tier">T{{ room.tier }}</div>
        </div>
      </TooltipLabel>
      <div v-if="isDraggingOver" class="drop-indicator">
        <Icon icon="mdi:account-plus" class="h-6 w-6" />
        <span>{{ isBarbershop(room) ? 'Open to choose a client' : 'Drop to assign' }}</span>
        <span v-if="abilityConfig" class="drop-ability">
          {{ abilityConfig.letter }} · {{ abilityConfig.label }}
        </span>
      </div>
      <span v-if="attentionCount" class="overseer-alert-badge">
        {{ attentionCount }}
        <span class="sr-only">items need attention</span>
      </span>
      <TooltipLabel
        v-if="petitionCount"
        :label="`${petitionCount} ${petitionCount === 1 ? 'petition awaits' : 'petitions await'} a ruling`"
      >
        <span class="petition-badge">
          <Icon icon="mdi:gavel" class="petition-badge-icon" />
          {{ petitionCount }}
          <span class="sr-only">petitions await a ruling</span>
        </span>
      </TooltipLabel>
      <div v-if="selected" class="room-actions">
        <TooltipLabel v-if="canUpgrade(room)" :label="upgradeLabel">
          <button
            @click="emit('upgrade', room.id, $event)"
            class="upgrade-button"
            :aria-label="upgradeLabel"
          >
            <Icon icon="mdi:arrow-up-circle" class="h-5 w-5" />
            <span class="upgrade-cost">{{ getUpgradeCost(room) }}</span>
          </button>
        </TooltipLabel>
        <TooltipLabel :label="isInnerRoom ? 'Remove the outer rooms first.' : 'Destroy Room'">
          <button
            @click="emit('destroy', room.id, $event)"
            class="destroy-button"
            :disabled="isInnerRoom"
            aria-label="Destroy room"
          >
            <Icon icon="mdi:delete" class="h-5 w-5" />
          </button>
        </TooltipLabel>
      </div>

      <!-- Display dwellers in room -->
      <div class="room-dwellers-container">
        <RoomDwellers
          :roomId="room.id"
          :room="room"
          :room-x="room.coordinate_x ?? 0"
          :shaft-x="shaftX"
          :incident="holdSeconds ? undefined : (incident ?? nearbyFire)"
          :aftermath="aftermath"
          :rushed="rushed"
          :rush-outcome="rushOutcome"
        />
      </div>

      <!-- Incident action -->
      <TooltipLabel v-if="incident" :label="`Fight ${incident.type.replace(/_/g, ' ')}`">
        <button
          type="button"
          class="incident-badge"
          :aria-label="
            holdSeconds
              ? `Prepare for ${incident.type.replace(/_/g, ' ')}: the vault door still holds`
              : `Fight ${incident.type.replace(/_/g, ' ')} in ${room.name}`
          "
          @click="handleIncidentClick"
          @keydown.enter.stop.prevent="handleIncidentClick"
          @keydown.space.stop.prevent="handleIncidentClick"
        >
          <Icon :icon="getIncidentIcon(incident.type)" class="incident-badge-icon" />
          <span class="incident-badge-label">{{
            holdSeconds ? `HOLDS ${holdSeconds}s` : 'FIGHT'
          }}</span>
        </button>
      </TooltipLabel>
    </div>
  </div>
</template>

<style scoped>
.built-room {
  z-index: 2;
}

.room-content {
  container-type: inline-size;
  padding: 0;
  text-align: center;
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 100%;
  overflow: hidden;
  background: linear-gradient(135deg, rgba(50, 50, 50, 0.9), rgba(30, 30, 30, 0.9));
}

.room-background-image {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
  pointer-events: none;
  -webkit-user-drag: none;
}

.room-info-overlay {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  background: rgba(0, 0, 0, 0.85);
  padding: 2px 4px;
  border-radius: 0 0 4px 4px;
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  box-sizing: border-box;
}

.small-cell-icon {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.small-cell-icon-svg {
  width: 24px;
  height: 24px;
  color: var(--color-theme-primary);
  filter: drop-shadow(0 0 4px rgb(from var(--color-theme-primary) r g b / 0.4));
}

.room-name {
  font-size: 0.7rem;
  color: var(--color-theme-primary);
  font-weight: 600;
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.8);
  /* The cell centres its content; the name reads better anchored to the tile's
     left edge, next to the tier badge on the right. */
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
  margin: 0;
  line-height: 1.2;
}

/* A single-segment room is only a few percent of the floor wide; wrap its name
   instead of cutting two rooms down to the same "Living r…". */
@container (max-width: 200px) {
  .room-name {
    font-size: 0.6rem;
    line-height: 1.05;
    white-space: normal;
    overflow: visible;
    overflow-wrap: anywhere;
    text-overflow: clip;
  }
}

.room-tier {
  font-size: 0.55rem;
  color: var(--color-warning);
  font-weight: 700;
  text-shadow: 1px 1px 3px rgba(0, 0, 0, 0.8);
  background: color-mix(in srgb, var(--color-warning) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-warning) 40%, transparent);
  border-radius: 3px;
  padding: 0 3px;
  line-height: 1.3;
  flex-shrink: 0;
  white-space: nowrap;
}

.room-header {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.room-ability {
  display: inline-flex;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.drag-ability-letter {
  display: none;
  width: 14px;
  height: 14px;
  align-items: center;
  justify-content: center;
  color: var(--color-theme-accent);
  font-size: 0.75rem;
  font-weight: bold;
  line-height: 1;
}

.ability-icon {
  width: 14px;
  height: 14px;
  color: var(--color-theme-primary);
  flex-shrink: 0;
  transition:
    color 120ms ease,
    transform 120ms ease;
}

.ability-icon--drag-over {
  color: var(--color-theme-accent);
  transform: scale(1.35);
  filter: drop-shadow(0 0 4px var(--color-theme-glow));
}

.room-dwellers-container {
  position: relative;
  margin-top: auto;
  padding: 5px;
  z-index: 3;
}

.room-dwellers-container:has(> .room-dwellers--living) {
  display: contents;
}

.drop-indicator {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  color: var(--color-theme-primary);
  font-size: 0.875rem;
  font-weight: bold;
  pointer-events: none;
  z-index: 10;
}

.drop-ability {
  font-size: 0.75rem;
  color: var(--color-theme-accent);
}

@container (max-width: 160px) {
  .drop-indicator,
  .room-ability:has(.drag-ability-letter) .ability-icon {
    display: none;
  }

  .drag-ability-letter {
    display: inline-flex;
  }
}

.overseer-alert-badge {
  position: absolute;
  top: 0.35rem;
  right: 0.35rem;
  min-width: 1.25rem;
  border: 1px solid color-mix(in srgb, var(--color-warning) 80%, transparent);
  border-radius: 9999px;
  background: rgb(0 0 0 / 0.75);
  color: var(--color-warning);
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1.25rem;
  text-align: center;
  z-index: 6;
}

/* Petitions sit bottom-left: the top-right corner already belongs to the tier,
   the attention badge and the selected-room action row. */
.petition-badge {
  position: absolute;
  left: 0.35rem;
  bottom: 0.35rem;
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0 0.4rem;
  border: 1px solid color-mix(in srgb, var(--color-danger) 75%, transparent);
  border-radius: 9999px;
  background: rgb(0 0 0 / 0.75);
  color: var(--color-danger);
  font-size: 0.7rem;
  font-weight: 700;
  line-height: 1.3rem;
  z-index: 6;
}

.petition-badge-icon {
  width: 0.8rem;
  height: 0.8rem;
}

/* The alert badge shares the top-right corner with the tier badge, so drop it
   below the tier. */
.built-room.has-tier .overseer-alert-badge {
  top: 1.25rem;
}

.room-actions {
  position: absolute;
  bottom: 5px;
  right: 5px;
  display: flex;
  gap: 8px;
  align-items: center;
  z-index: 5;
}

.upgrade-button {
  background: none;
  border: 1px solid var(--color-warning);
  border-radius: 4px;
  cursor: pointer;
  color: var(--color-warning);
  padding: 4px 8px;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 0.75rem;
  transition: all 0.2s;
}

.upgrade-button:hover {
  background: color-mix(in srgb, var(--color-warning) 10%, transparent);
  box-shadow: 0 0 8px color-mix(in srgb, var(--color-warning) 50%, transparent);
}

.upgrade-cost {
  font-weight: bold;
}

.destroy-button {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--color-danger);
  padding: 4px;
  transition: all 0.2s;
}

.destroy-button:hover {
  color: var(--color-danger);
  transform: scale(1.1);
}

.room.has-incident {
  border: 1px solid var(--color-danger);
  box-shadow:
    inset 0 0 12px color-mix(in srgb, var(--color-danger) 30%, transparent),
    0 0 15px color-mix(in srgb, var(--color-danger) 60%, transparent);
  animation: incident-pulse 2s ease-in-out infinite;
}

@keyframes incident-pulse {
  0%,
  100% {
    box-shadow:
      inset 0 0 12px color-mix(in srgb, var(--color-danger) 30%, transparent),
      0 0 15px color-mix(in srgb, var(--color-danger) 60%, transparent);
  }
  50% {
    box-shadow:
      inset 0 0 12px color-mix(in srgb, var(--color-danger) 30%, transparent),
      0 0 30px color-mix(in srgb, var(--color-danger) 90%, transparent);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ability-icon {
    transition: none;
  }

  .ability-icon--drag-over {
    transform: none;
  }

  .room.has-incident {
    animation: none;
  }
}

/* Sits in the room's top strip in place of the tier badge; the header keeps
   clear of it so the fight button never covers the room name. */
.built-room.has-incident .room-info-overlay {
  padding-right: 5.35rem;
}

.incident-badge {
  position: absolute;
  top: 0.35rem;
  right: 0.35rem;
  max-width: calc(100% - 0.7rem);
  box-sizing: border-box;
  z-index: 8;
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.2rem 0.4rem;
  border: 1px solid var(--color-danger);
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-danger) 15%, var(--color-surface-sunken));
  color: var(--color-danger);
  cursor: pointer;
  transition:
    background 0.2s,
    box-shadow 0.2s;
}

@container (max-width: 200px) {
  .built-room.has-incident .room-info-overlay {
    padding-right: 2rem;
  }
  .incident-badge {
    padding: 0.2rem;
  }
  .incident-badge-label {
    display: none;
  }
}

.incident-badge:hover {
  background: color-mix(in srgb, var(--color-danger) 30%, var(--color-surface-sunken));
  box-shadow: 0 0 12px color-mix(in srgb, var(--color-danger) 60%, transparent);
}

.incident-badge-icon {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
}

.incident-badge-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: 'Courier New', monospace;
  font-size: 0.7rem;
  font-weight: bold;
  letter-spacing: 0.1em;
}

.built-room.has-incident .overseer-alert-badge {
  top: 2.125rem;
}

/* A single tile needs the full header width. Put badges below it. */
@container (max-width: 110px) {
  .room-info-overlay,
  .built-room.has-incident .room-info-overlay {
    padding-inline: 2px;
  }
  .room-header {
    gap: 1px;
  }
  .room-name {
    font-size: 0.57rem;
    letter-spacing: -0.055em;
  }
  .upgrade-cost {
    display: none;
  }
  .room-actions {
    gap: 2px;
    right: 2px;
  }
  .upgrade-button {
    padding: 3px;
  }
  .room-tier {
    position: absolute;
    top: 100%;
    right: 4px;
  }
  .incident-badge,
  .built-room.has-tier .overseer-alert-badge {
    top: 2.25rem;
  }
  .built-room.has-incident .overseer-alert-badge {
    right: auto;
    left: 0.35rem;
  }
}

/* Power outage child overrides */
.room.power-outage .room-name {
  color: var(--color-gray-500);
}
</style>
