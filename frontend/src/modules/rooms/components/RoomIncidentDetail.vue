<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { Icon } from '@iconify/vue/offline'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useDoorHold } from '@/modules/combat/composables/useDoorHold'
import { getIncidentIcon, type Incident } from '@/modules/combat/models/incident'
import type { Room } from '../models/room'
import { UNITS_PER_ROOM } from '../models/grid'
import type { RoomMainAction } from '../models/roomParts'
import { useRoomStore } from '../stores/room'
import { entrySide } from '@/modules/dwellers/models/roomIncident'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import {
  getCombatPower,
  getDwellerDisplayName,
  getStatusConfig,
  isMature,
} from '@/modules/dwellers/models/dweller'
import DwellerListRow from '@/modules/dwellers/components/DwellerListRow.vue'
import { Button } from '@/core/components/ui/button'
import { threatName } from '@/core/utils/format'
import IncidentScene from './IncidentScene.vue'
import IncidentBattleLog from './IncidentBattleLog.vue'
import RoomTabs from './RoomTabs.vue'

interface Props {
  incident: Incident
  vaultId: string
  dwellers: DwellerShort[]
  roomImageUrl?: string | null
  fallbackImageUrl?: string | null
  rooms?: Room[]
  finishing?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ viewDweller: [id: string] }>()

const authStore = useAuthStore()
const incidentStore = useIncidentStore()
const roomStore = useRoomStore()
const scene = ref<InstanceType<typeof IncidentScene>>()
const inView = useElementVisibility(() => scene.value?.$el)
const { livingVault } = useVisualEffects()
watch(
  () => (inView.value && livingVault.value ? props.incident.id : undefined),
  (id, _, cleanup) => {
    if (id) cleanup(incidentStore.registerPlayback(id, 'window'))
  }
)
// Fire has no wall to come through. Everyone else enters as the vault grid shows it.
const threatSide = computed(() => {
  const room = props.rooms?.find(({ id }) => id === props.incident.room_id)
  return props.incident.type === 'fire'
    ? 'right'
    : entrySide(room?.coordinate_x ?? 0, roomStore.shaftX, props.incident)
})
const isSendingSquad = ref(false)
// One assignment at a time: the confirm posts to the same endpoint as any
// in-flight response, so a second request would race the first.
const isAssigning = computed(() => props.finishing || isSendingSquad.value)

const doorHold = useDoorHold(() => props.incident)
const threatLabel = computed(() => threatName(props.incident.type))
const icon = computed(() => getIncidentIcon(props.incident.type))

// Six arriving helpers are allowed in addition to the room residents.
const MAX_TEAM_SIZE = 6
const currentTeamIds = computed(() =>
  incidentStore.getIncidentTeam(props.incident.id).map((member) => member.dweller_id)
)
const remainingRosterSlots = computed(() =>
  Math.max(MAX_TEAM_SIZE - currentTeamIds.value.length, 0)
)
const otherActiveIncidents = computed(() =>
  incidentStore.activeIncidents.filter(
    (incident) => incident.id !== props.incident.id && incident.vault_id === props.vaultId
  )
)
const responderTeamsLoaded = computed(
  () =>
    teamLoaded.value &&
    otherActiveIncidents.value.every((incident) => incidentStore.hasLoadedIncidentTeam(incident.id))
)
const unavailableResponderIds = computed(
  () =>
    new Set([
      ...currentTeamIds.value,
      ...otherActiveIncidents.value.flatMap((incident) =>
        incidentStore
          .getIncidentTeam(incident.id)
          .filter((member) => ['assigned', 'dispatched'].includes(member.status))
          .map((member) => member.dweller_id)
      ),
    ])
)

const availableResponders = computed(() => {
  if (!responderTeamsLoaded.value) return []
  return props.dwellers
    .filter(
      (dweller) =>
        isMature(dweller) &&
        dweller.health > 0 &&
        !unavailableResponderIds.value.has(dweller.id) &&
        dweller.room_id !== props.incident.room_id &&
        !['exploring', 'questing', 'dead', 'fighting'].includes(dweller.status) &&
        !otherActiveIncidents.value.some((incident) => incident.room_id === dweller.room_id)
    )
    .sort((a, b) => {
      const nearA = distanceFromIncident(a),
        nearB = distanceFromIncident(b)
      if (nearA !== nearB) return nearA - nearB
      return Number(b.status === 'idle') - Number(a.status === 'idle') || comparePower(a, b)
    })
})

const roomsById = computed(() => new Map((props.rooms ?? []).map((room) => [room.id, room])))
const comparePower = (a: DwellerShort, b: DwellerShort) =>
  (b.combat_power ?? getCombatPower(b)) - (a.combat_power ?? getCombatPower(a)) ||
  getDwellerDisplayName(a).localeCompare(getDwellerDisplayName(b)) ||
  a.id.localeCompare(b.id)

// Estimate proximity from the vault grid; this is selection priority, not an ETA.
const distanceFromIncident = (dweller: DwellerShort): number => {
  const source = dweller.room_id ? roomsById.value.get(dweller.room_id) : undefined
  const target = roomsById.value.get(props.incident.room_id)
  if (
    source?.coordinate_x == null ||
    source.coordinate_y == null ||
    target?.coordinate_x == null ||
    target.coordinate_y == null
  )
    return Infinity
  const sourceCenter = source.coordinate_x + (source.size ?? source.size_min) / 2
  const targetCenter = target.coordinate_x + (target.size ?? target.size_min) / 2
  return (
    Math.abs(sourceCenter - targetCenter) / UNITS_PER_ROOM +
    Math.abs(source.coordinate_y - target.coordinate_y)
  )
}
const posting = (dweller: DwellerShort) =>
  dweller.room_id ? (roomsById.value.get(dweller.room_id)?.name ?? 'Assigned room') : 'Unassigned'
const proximity = (dweller: DwellerShort) => {
  const source = dweller.room_id ? roomsById.value.get(dweller.room_id) : undefined
  const target = roomsById.value.get(props.incident.room_id)
  if (!Number.isFinite(distanceFromIncident(dweller))) return null
  const floors = Math.abs(source!.coordinate_y! - target!.coordinate_y!)
  return floors === 0 ? 'Same floor' : `${floors} floor${floors === 1 ? '' : 's'} away`
}
const helperBatchSize = computed(() => Math.min(3, remainingRosterSlots.value))
const bestResponders = computed(() =>
  [...availableResponders.value].sort(comparePower).slice(0, helperBatchSize.value)
)
// Suggestions stage a reviewed selection instead of dispatching three dwellers on
// one click. The list shows each candidate's posting, proximity and power, so the
// overseer can swap or drop anyone before confirming.
const selectedResponderIds = ref<string[]>([])
const selectedResponders = computed(() =>
  selectedResponderIds.value
    .map((id) => availableResponders.value.find((dweller) => dweller.id === id))
    .filter((dweller): dweller is DwellerShort => Boolean(dweller))
)
const trainingNames = computed(() =>
  selectedResponders.value
    .filter((d) => d.status === 'training')
    .map((d) => d.first_name)
    .join(', ')
)
const squadPower = computed(() =>
  selectedResponders.value.reduce((sum, d) => sum + getCombatPower(d), 0)
)
const isSelected = (dwellerId: string) => selectedResponderIds.value.includes(dwellerId)
const isSelectionFull = computed(
  () => selectedResponderIds.value.length >= remainingRosterSlots.value
)
const tab = ref<string | number>('helpers')
const tabs = computed(() => [
  { value: 'helpers', label: `Helpers · ${availableResponders.value.length} free` },
  { value: 'log', label: `Battle log ${props.incident.events.length}` },
])
const clearSelection = () => {
  selectedResponderIds.value = []
}
const suggestSquad = () => {
  if (isAssigning.value || !responderTeamsLoaded.value || !remainingRosterSlots.value) return
  selectedResponderIds.value = bestResponders.value.map((dweller) => dweller.id)
  tab.value = 'helpers'
}
const toggleResponder = (dwellerId: string) => {
  if (isAssigning.value || !responderTeamsLoaded.value) return
  if (isSelected(dwellerId)) {
    selectedResponderIds.value = selectedResponderIds.value.filter((id) => id !== dwellerId)
    return
  }
  if (isSelectionFull.value) return
  selectedResponderIds.value = [...selectedResponderIds.value, dwellerId]
}
// A poll can remove (or return) candidates under an open selection; keep only
// still-available dwellers so a stale id is never sent.
watch(
  () => props.incident.id,
  () => clearSelection()
)
// Rounds run on the vault tick, so the journal starts empty by design; the
// overlay explains whether the next tick will fight or whether help is needed.
const roomResidentCount = computed(
  () =>
    props.dwellers.filter(
      (dweller) =>
        dweller.room_id === props.incident.room_id &&
        isMature(dweller) &&
        dweller.health > 0 &&
        dweller.status !== 'dead'
    ).length
)
const awaitingLabel = computed(() => {
  const fought = props.incident.events.some((event) =>
    ['turn', 'round', 'containment'].includes(event.kind)
  )
  if (fought) return null
  return roomResidentCount.value > 0 || currentTeamIds.value.length > 0
    ? 'Waiting for the first round.'
    : 'No responders in the room — send help to start the fight.'
})

const teamFetchSettled = ref(false)
const teamLoaded = computed(
  () => teamFetchSettled.value && incidentStore.hasLoadedIncidentTeam(props.incident.id)
)

const loadTeam = async (): Promise<void> => {
  teamFetchSettled.value = false
  if (!authStore.token) {
    teamFetchSettled.value = true
    return
  }
  const incidentId = props.incident.id
  await incidentStore.fetchIncidentTeam(props.vaultId, incidentId)
  if (props.incident.id === incidentId) {
    teamFetchSettled.value = true
  }
}

const retryTeams = async () => {
  const missing = otherActiveIncidents.value.filter(
    (i) => !incidentStore.hasLoadedIncidentTeam(i.id)
  )
  await Promise.all([
    loadTeam(),
    ...missing.map((i) => incidentStore.fetchIncidentTeam(props.vaultId, i.id)),
  ])
}

onMounted(loadTeam)
watch(() => props.incident.id, loadTeam)
// A poll can remove (or return) candidates under an open selection; keep only
// still-available dwellers so a stale id is never sent.
watch(availableResponders, (available) => {
  if (!selectedResponderIds.value.length) return
  const availableIds = new Set(available.map((dweller) => dweller.id))
  selectedResponderIds.value = selectedResponderIds.value.filter((id) => availableIds.has(id))
})
// Capacity can shrink under an open selection too, when a poll reports helpers who joined
// meanwhile. Trim to the surviving slots so the confirmed squad never outsizes the fight.
watch(remainingRosterSlots, (slots) => {
  if (selectedResponderIds.value.length > slots) {
    selectedResponderIds.value = selectedResponderIds.value.slice(0, slots)
  }
})

const send = async (dwellerIds: string[]) => {
  if (!authStore.token || !dwellerIds.length) return
  await incidentStore.assignResponders(
    props.vaultId,
    props.incident.id,
    dwellerIds,
    authStore.token
  )
}

const sendSelected = async () => {
  if (isAssigning.value || !responderTeamsLoaded.value || !selectedResponders.value.length) return
  // Clamp at the boundary as well: the watcher trims reactively, but the request itself must never
  // carry more dwellers than the fight has slots for.
  const dwellerIds = selectedResponders.value
    .slice(0, remainingRosterSlots.value)
    .map((dweller) => dweller.id)
  if (!dwellerIds.length) return
  isSendingSquad.value = true
  try {
    await send(dwellerIds)
    clearSelection()
  } finally {
    isSendingSquad.value = false
  }
}

const mainAction = computed<RoomMainAction | null>(() => {
  if (!availableResponders.value.length) return null
  const blocked = isAssigning.value || !responderTeamsLoaded.value
  return selectedResponders.value.length
    ? {
        label: `Send ${selectedResponders.value.length} selected`,
        icon: 'mdi:account-arrow-right',
        disabled: blocked,
        run: sendSelected,
      }
    : {
        label: 'Suggest squad',
        icon: 'mdi:account-group',
        disabled: blocked || !remainingRosterSlots.value,
        run: suggestSquad,
      }
})
defineExpose({ mainAction })
</script>

<template>
  <!-- The scene and its tabs lay out straight in the window, like any other room. -->
  <section class="contents">
    <header class="flex shrink-0 flex-wrap items-center gap-2">
      <Icon :icon="icon" class="h-6 w-6 shrink-0 text-danger" />
      <h3 class="text-base font-semibold text-terminal-green">{{ threatLabel }}</h3>
      <p v-if="awaitingLabel && !doorHold" class="ml-auto text-xs text-terminal-green-dim">
        {{ awaitingLabel }}
      </p>
    </header>

    <div v-if="doorHold" class="relative shrink-0 overflow-hidden rounded border border-danger">
      <img
        v-if="roomImageUrl ?? fallbackImageUrl"
        :src="roomImageUrl ?? fallbackImageUrl ?? undefined"
        alt=""
        class="w-full opacity-40"
      />
      <p role="status" class="bg-surface-sunken/85 p-3 text-sm text-danger">
        The vault door is holding. The fight starts in <strong>{{ doorHold }} s</strong>: send
        defenders now.
      </p>
    </div>
    <IncidentScene
      v-else
      ref="scene"
      :show-ending="finishing"
      class="shrink-0"
      :threat-side="threatSide"
      :care-vault-id="finishing ? undefined : vaultId"
      :incident="incident"
      :dwellers="dwellers"
      :room-image-url="roomImageUrl ?? null"
      :fallback-image-url="fallbackImageUrl ?? null"
      :team="teamLoaded ? incidentStore.getIncidentTeam(incident.id) : undefined"
      @view-dweller="emit('viewDweller', $event)"
      @playback-complete="incidentStore.finishPlayback"
    />

    <RoomTabs v-model="tab" :tabs="tabs" class="incident-tabs">
      <template #log><IncidentBattleLog :events="incident.events" /></template>
      <template #helpers>
        <p
          v-if="selectedResponders.length"
          class="sticky top-0 z-10 bg-surface flex flex-wrap items-center gap-x-3 text-xs"
        >
          <strong class="text-theme-primary">+{{ squadPower }} POW</strong>
          <span>{{ selectedResponders.map((d) => d.first_name).join(', ') }}</span>
          <span v-if="trainingNames" class="font-bold text-warning"
            >Training stops for {{ trainingNames }}</span
          >
          <Button variant="ghost" size="xs" :disabled="isAssigning" @click="clearSelection">
            Clear
          </Button>
        </p>
        <template v-if="availableResponders.length">
          <p v-if="!selectedResponders.length" class="text-xs text-muted-foreground">
            {{ remainingRosterSlots }} {{ remainingRosterSlots === 1 ? 'place' : 'places' }} free.
            The nearest come first.
          </p>
          <ul class="flex flex-col gap-2">
            <DwellerListRow
              v-for="dweller in availableResponders"
              :key="dweller.id"
              :dweller="dweller"
              :clickable="false"
              class="flex-wrap gap-2 [&_.dweller-identity]:w-auto [&_.dweller-identity]:flex-1"
              :class="{ 'border-theme-primary/60': isSelected(dweller.id) }"
            >
              <template #middle>
                <div
                  class="order-last flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
                >
                  <span
                    class="flex items-center gap-1"
                    :class="getStatusConfig(dweller.status).color"
                  >
                    <Icon :icon="getStatusConfig(dweller.status).icon" class="size-3.5" />
                    {{ getStatusConfig(dweller.status).label }}
                  </span>
                  <span>{{ posting(dweller) }}</span>
                  <span v-if="proximity(dweller)">{{ proximity(dweller) }}</span>
                  <span class="flex items-center gap-1">
                    <Icon icon="mdi:heart" class="h-3.5 w-3.5 text-danger" />
                    {{ dweller.health }}/{{ dweller.max_health }}
                  </span>
                  <span class="flex items-center gap-1">
                    <Icon icon="mdi:sword" class="h-3.5 w-3.5" />
                    POW {{ getCombatPower(dweller) }}
                  </span>
                  <span class="tabular-nums">· Lv {{ dweller.level }}</span>
                </div>
              </template>
              <template #actions>
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="
                    isAssigning ||
                    !responderTeamsLoaded ||
                    (!isSelected(dweller.id) && isSelectionFull)
                  "
                  :aria-pressed="isSelected(dweller.id)"
                  @click="toggleResponder(dweller.id)"
                >
                  <Icon v-if="isSelected(dweller.id)" icon="mdi:check" class="mr-1" />
                  {{ isSelected(dweller.id) ? 'Selected' : 'Select' }}
                </Button>
              </template>
            </DwellerListRow>
          </ul>
        </template>
        <p v-else-if="!responderTeamsLoaded" role="status" class="text-xs text-terminal-green-dim">
          Waiting for incident teams to load before choosing responders.
          <Button
            v-if="teamFetchSettled && !finishing"
            size="sm"
            variant="secondary"
            @click="retryTeams"
            >Retry</Button
          >
        </p>
        <p v-else class="text-xs text-terminal-green-dim">
          All available adults are already defending or away.
        </p>
      </template>
    </RoomTabs>
  </section>
</template>

<style scoped>
.incident-tabs {
  min-height: 9rem;
}
</style>
