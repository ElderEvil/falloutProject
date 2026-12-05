<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { Button } from '@/core/components/ui/button'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { producesResources, isStorageRoom } from '@/modules/rooms/models/roomParts'
import { getTrainingRoomCapacity } from '@/modules/rooms/utils/room'
import { TENSION_TIER_LABEL } from '@/modules/social/models/relationship'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { useDwellerStore } from '../../stores/dweller'
import {
  getAbilityConfig,
  getDwellerDisplayName,
  isMature,
  type Dweller,
} from '../../models/dweller'
import { getSpecialBreakdown } from '../../models/specialBreakdown'
import { exclusionReason } from '../../models/eligibility'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'

const props = defineProps<{ open: boolean; dweller: Dweller; vaultId: string }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; assigned: [] }>()
const auth = useAuthStore()
const roomStore = useRoomStore()
const relationshipStore = useRelationshipStore()
const { filter, management } = useDwellerStore()
const toast = useToast()
const selectedId = ref<string | null>(null)
const loading = ref(false)
const loaded = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
// The preview is only as good as the relationship payload; say so when it did not arrive.
const tensionsUnavailable = ref(false)
let loadSequence = 0

// Whether this dweller may be posted at all is the roster layer's call, not this modal's.
// Which room — capacity, the apprentice slot, the room's tense residents — is per-room and
// stays here.
const unavailable = computed(() =>
  exclusionReason(props.dweller, isMature(props.dweller) ? 'room-worker' : 'room-apprentice')
)
const choices = computed(() =>
  roomStore.rooms
    .filter((room) => producesResources(room) || (isMature(props.dweller) && isStorageRoom(room)))
    .map((room) => {
      const residents = filter.allDwellers.filter((dweller) => dweller.room_id === room.id)
      const workers = residents.filter((dweller) => !dweller.apprentice_stat).length
      const capacity = getTrainingRoomCapacity(room)
      const baseAbility = getAbilityConfig(room.ability)!
      const ability = isStorageRoom(room)
        ? { ...baseAbility, label: 'END Protection', resourceName: 'Protection' }
        : baseAbility
      const stat =
        getSpecialBreakdown(props.dweller).find((stat) => stat.letter === ability.letter)
          ?.effective ?? 1
      const restriction =
        unavailable.value ??
        (isMature(props.dweller)
          ? workers >= capacity
            ? 'All worker slots are occupied.'
            : null
          : residents.some((dweller) => dweller.apprentice_stat)
            ? 'This room already has an apprentice.'
            : null)
      // Preview only: a tension with a resident is read from the already-fetched payload.
      const tensions = residents.flatMap((resident) => {
        const relationship = relationshipStore.getRelationshipByDwellers(
          props.dweller.id,
          resident.id
        )
        if (!relationship?.tension_tier) return []
        return [
          {
            id: resident.id,
            name: getDwellerDisplayName(resident),
            tier: TENSION_TIER_LABEL[relationship.tension_tier],
            affinity: relationship.affinity,
          },
        ]
      })
      return { room, workers, capacity, ability, stat, restriction, tensions }
    })
    .sort(
      (a, b) =>
        Number(!!a.restriction) - Number(!!b.restriction) ||
        b.stat - a.stat ||
        a.room.name.localeCompare(b.room.name)
    )
)
const selected = computed(() => choices.value.find((choice) => choice.room.id === selectedId.value))

async function loadChoices() {
  const sequence = ++loadSequence
  selectedId.value = null
  error.value = null
  if (!props.open) return
  loading.value = true
  loaded.value = false
  try {
    if (!auth.token) throw new Error('Sign in again to load rooms.')
    const [roomResult, , tensionLoaded] = await Promise.all([
      roomStore.fetchRooms(props.vaultId, true),
      filter.fetchAllDwellers(props.vaultId, true),
      relationshipStore.ensureVaultRelationships(props.vaultId),
    ])
    if (sequence !== loadSequence) return
    if (roomResult !== 'loaded') throw new Error('Rooms changed while loading. Try again.')
    tensionsUnavailable.value = !tensionLoaded
    loaded.value = true
  } catch (cause) {
    if (sequence === loadSequence)
      error.value = getErrorMessage(cause, 'Could not load rooms. Try again.')
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}
watch(() => [props.open, props.dweller.id, props.vaultId], loadChoices, { immediate: true })

async function assignSelected() {
  const choice = selected.value
  if (!choice || choice.restriction || saving.value || !auth.token) return
  saving.value = true
  error.value = null
  try {
    await management.assignDwellerToRoom(props.dweller.id, choice.room.id)
    toast.success(`${getDwellerDisplayName(props.dweller)} assigned to ${choice.room.name}`)
    emit('assigned')
    emit('update:open', false)
  } catch (cause) {
    error.value = getErrorMessage(cause, 'Could not assign this dweller. Try again.')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <TerminalModal
    :open="open"
    title="Choose a room"
    size="xl"
    max-height="80"
    :show-close="!saving"
    @update:open="!saving && emit('update:open', $event)"
  >
    <div
      class="flex flex-col gap-3 overflow-y-auto overscroll-contain p-5"
      :aria-busy="loading || saving"
    >
      <p class="text-theme-primary">
        {{ getDwellerDisplayName(dweller) }} · {{ isMature(dweller) ? 'Worker' : 'Apprentice' }}
      </p>
      <p class="text-sm text-muted-foreground">
        Compare the SPECIAL each room uses. Highest effective stat appears first. Training, Arena,
        and the Response Station have separate controls. Storage workers still need housing space in
        Living Quarters.
      </p>
      <p v-if="loading" role="status">Loading rooms and occupancy…</p>
      <div v-else-if="error" role="alert" class="flex flex-col gap-2">
        <p class="text-danger">{{ error }}</p>
        <Button v-if="!saving && !loaded" variant="outline" @click="loadChoices">Try again</Button>
      </div>
      <p v-if="unavailable" role="status">{{ unavailable }}</p>
      <template v-if="!loading && loaded">
        <p v-if="!choices.length" role="status">
          No assignable rooms yet. Build one in the vault to assign this dweller.
        </p>
        <div v-for="choice in choices" :key="choice.room.id" class="flex flex-col gap-1">
          <Button
            variant="outline"
            class="h-auto w-full whitespace-normal py-3"
            :aria-pressed="selectedId === choice.room.id"
            :aria-label="`${choice.room.name}, tier ${choice.room.tier}, ${choice.ability.label} ${choice.stat}, ${choice.workers} of ${choice.capacity} workers`"
            :aria-describedby="
              choice.restriction ? `room-restriction-${choice.room.id}` : undefined
            "
            :disabled="!!choice.restriction || saving"
            @click="selectedId = choice.room.id"
          >
            <span class="flex w-full flex-wrap items-center justify-between gap-2 text-left">
              <span
                >{{ selectedId === choice.room.id ? '✓ ' : '' }}{{ choice.room.name }} · Tier
                {{ choice.room.tier }}</span
              >
              <span
                >{{ choice.ability.label }} {{ choice.stat }} · {{ choice.workers }}/{{
                  choice.capacity
                }}
                workers</span
              >
            </span>
          </Button>
          <p
            v-if="choice.restriction"
            :id="`room-restriction-${choice.room.id}`"
            class="text-sm text-muted-foreground"
          >
            {{ choice.restriction }}
          </p>
          <ul v-if="choice.tensions.length" class="flex flex-col gap-0.5 pl-1 text-xs text-danger">
            <li v-for="tension in choice.tensions" :key="tension.id">
              <span aria-hidden="true">⚠</span> {{ tension.name }} · {{ tension.tier }} · affinity
              {{ tension.affinity }}
            </li>
          </ul>
          <p v-else-if="tensionsUnavailable" class="pl-1 text-xs text-warning">
            Tension data did not load; this room's warnings may be missing.
          </p>
        </div>
      </template>
      <p v-if="selected" role="status" class="text-sm">
        {{ selected.room.name }}: {{ selected.ability.label }} {{ selected.stat }} contributes to
        {{
          isStorageRoom(selected.room)
            ? 'vault-wide weapon protection.'
            : `this room's ${selected.ability.resourceName.toLowerCase()} production.`
        }}
        <template v-if="!isMature(dweller)"
          >As an apprentice, this dweller also trains {{ selected.ability.label }}.</template
        >
        Assignment changes only when you confirm.
      </p>
    </div>
    <template #footer>
      <Button variant="secondary" :disabled="saving" @click="emit('update:open', false)"
        >Cancel</Button
      >
      <Button
        :aria-label="selected ? `Assign to ${selected.room.name}` : 'Select a room'"
        :disabled="loading || saving || !selected || !!selected.restriction"
        @click="assignSelected"
      >
        {{ saving ? 'Assigning…' : selected ? 'Confirm assignment' : 'Select a room' }}
      </Button>
    </template>
  </TerminalModal>
</template>
