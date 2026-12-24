<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { getAbilityConfig, type SpecialKey } from '@/modules/dwellers/models/dweller'
import { eligibleDwellers } from '@/modules/dwellers/models/eligibility'
import { useVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import DwellerAssignmentRow from './DwellerAssignmentRow.vue'
import { useRoomStore } from '../stores/room'

interface Props {
  ability: string | null
  title?: string
  emptyText?: string
  /** Workers the room can hold in total. */
  capacity?: number
  /** Workers already posted there, so the picker can call the room full. */
  staffed?: number
  /** True when the room's single apprentice slot is already filled. */
  apprenticeTaken?: boolean
  /**
   * False while the roster in hand is a filtered page: capacity counts cannot be trusted,
   * so the picker refuses rather than offering a slot that may not be free.
   */
  occupancyKnown?: boolean
}

// Vue casts an absent Boolean prop to false, so the default must be explicit.
const props = withDefaults(defineProps<Props>(), { occupancyKnown: true })

const emit = defineEmits<{
  assignDweller: [dwellerId: string]
}>()

const { filter: dwellerStore } = useDwellerStore()
// The whole vault where it is loaded, the filtered page otherwise: a roster filter must not
// hide a candidate from the picker.
const rosterSource = useVaultRoster()
type AssignmentMode = 'worker' | 'apprentice'

const assignmentMode = defineModel<AssignmentMode | null>('assignmentMode', { default: null })
const picker = useTemplateRef<HTMLElement>('picker')
// The slot that opens the picker can sit at the bottom edge of the dialog.
watch(picker, (element) => element?.scrollIntoView?.({ block: 'nearest' }))

// The room's own SPECIAL drives the ranking, so the best fit is offered first.
const abilityKey = computed<SpecialKey | null>(() => {
  if (!getAbilityConfig(props.ability)) return null
  return props.ability!.toLowerCase() as SpecialKey
})

// Room rules and the room's own ranking both come from the shared layer.
const roster = computed(() => {
  const apprentice = assignmentMode.value === 'apprentice'
  // While the roster is a filtered page, a count can be short, so the picker does not claim a
  // slot is free — it offers everyone the room rules allow and lets the server hold the line.
  // Refusing the whole list instead was worse: the picker went empty on every cold open.
  const known = props.occupancyKnown !== false
  return eligibleDwellers(rosterSource.value, {
    feature: apprentice ? 'room-apprentice' : 'room-worker',
    preference: abilityKey.value,
    slots: known
      ? apprentice
        ? 1
        : (props.capacity ?? Number.POSITIVE_INFINITY)
      : Number.POSITIVE_INFINITY,
    occupied: known ? (apprentice ? (props.apprenticeTaken ? 1 : 0) : (props.staffed ?? 0)) : 0,
  })
})

const occupancyUnknown = computed(() => props.occupancyKnown === false)
const availableDwellers = computed(() => roster.value.candidates)
const blockedDwellers = computed(() => roster.value.blocked)

const pickDweller = (dwellerId: string) => {
  assignmentMode.value = null
  emit('assignDweller', dwellerId)
}

const pickerTitle = computed(
  () =>
    props.title ?? (assignmentMode.value === 'apprentice' ? 'Select Apprentice' : 'Select Worker')
)
const roomStore = useRoomStore()
const currentRoomName = (dweller: (typeof dwellerStore.dwellers)[number]): string =>
  roomStore.rooms.find((room) => room.id === dweller.room_id)?.name ?? 'Unassigned'
</script>

<template>
  <div v-if="assignmentMode" ref="picker" class="dweller-picker">
    <div class="picker-header sticky top-0 z-10 bg-surface-sunken">
      <span class="picker-title">{{ pickerTitle }}</span>
      <button
        type="button"
        class="picker-close size-11 items-center justify-center text-xl"
        aria-label="Close picker"
        @click="assignmentMode = null"
      >
        ×
      </button>
    </div>
    <p v-if="occupancyUnknown" class="picker-note">
      Slot count still loading — the room will refuse if it is full
    </p>
    <ul v-if="availableDwellers.length" class="picker-list">
      <DwellerAssignmentRow
        v-for="dweller in availableDwellers"
        :key="dweller.id"
        :dweller="dweller"
        :ability="ability"
        :current-room-name="currentRoomName(dweller)"
        @activate="pickDweller($event)"
      />
    </ul>
    <ul
      v-if="blockedDwellers.length"
      class="picker-blocked"
      aria-label="Dwellers who cannot be picked"
    >
      <li v-for="entry in blockedDwellers" :key="entry.dweller.id" class="blocked-row">
        <span class="blocked-name">
          {{ entry.dweller.first_name }} {{ entry.dweller.last_name }}
        </span>
        <span class="blocked-reason">{{ entry.reason }}</span>
      </li>
    </ul>
    <p v-if="!availableDwellers.length && !blockedDwellers.length" class="picker-empty">
      {{ emptyText ?? 'No available dwellers' }}
    </p>
  </div>
</template>

<style scoped>
.dweller-picker {
  /* One line per candidate at every width this picker is opened at. The row sheds the
     room chip, then the ability label, then the condition badges — in that order, because
     that is the order of what a chooser can do without. The name and the stat stay. */
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.4rem;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-theme-glow);
  border-radius: 4px;
  max-height: 240px;
  overflow-y: auto;
}

.picker-note {
  padding: 0.15rem 0.35rem;
  font-size: 0.6875rem;
  color: var(--color-theme-primary);
  opacity: 0.7;
}

.picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.picker-title {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--color-theme-primary);
}

.picker-close {
  display: inline-flex;
  background: transparent;
  border: none;
  color: var(--color-gray-400);
  cursor: pointer;
  padding: 0.25rem;
  border-radius: 4px;
}

.picker-close:hover,
.picker-close:focus-visible {
  color: var(--color-theme-primary);
  outline: none;
}

.picker-empty {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-gray-400);
}

.dweller-picker :deep(.dweller-list-row) {
  flex-wrap: nowrap;
}

.dweller-picker :deep(.dweller-identity) {
  flex: 1 1 auto;
  min-width: 0;
}

.dweller-picker :deep(.dweller-column-divider),
.dweller-picker :deep(.dweller-meta-badges) {
  flex-shrink: 0;
}

@container (max-width: 600px) {
  /* Both live in DwellerAssignmentRow, so the scoped attr would not reach them. */
  .dweller-picker :deep(.picker-current__room),
  .dweller-picker :deep(.picker-room-stat__label) {
    display: none;
  }
}

@container (max-width: 470px) {
  .dweller-picker :deep(.dweller-meta-badges),
  .dweller-picker :deep(.dweller-column-divider) {
    display: none;
  }
}

@container (max-width: 340px) {
  .dweller-picker :deep(.picker-current),
  .dweller-picker :deep(.picker-divider) {
    display: none;
  }
}

.picker-list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* The refusals still belong on screen: a name that vanishes without a word is
   what made room assignment feel arbitrary. */
.picker-blocked {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  margin: 0.25rem 0 0;
  padding: 0.25rem 0 0;
  border-top: 1px dashed var(--color-theme-glow);
  list-style: none;
}

.blocked-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.7rem;
  color: var(--color-gray-500);
}

.blocked-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.blocked-reason {
  flex-shrink: 0;
  color: var(--color-gray-400);
  font-style: italic;
}
</style>
