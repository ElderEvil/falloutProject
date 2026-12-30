<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onScopeDispose, reactive, ref, watch } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import { isOverlayBlocking } from '@/core/composables/useBlockingOverlay'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useRoomExchange } from '../composables/useRoomExchange'
import { useSound } from '@/core/composables/useSound'
import { Icon } from '@iconify/vue/offline'
import { RouterLink } from 'vue-router'
import { isBarbershop, isStorageRoom, isThemeWorkshop } from '@/modules/rooms/models/roomParts'
import type { Room } from '@/modules/rooms/models/room'
import type { DwellerShort } from '../models/dweller'
import {
  canDepartToWasteland,
  getAbilityConfig,
  getDwellerDisplayName,
  getDwellerFigureScale,
  getStatusConfig,
  isApprentice,
  orderRoomDwellers,
} from '../models/dweller'
import { workPoints } from '../models/roomWorkPoints'
import RoomPlanter from './RoomPlanter.vue'
import RoomIncidentLife from './RoomIncidentLife.vue'
import {
  cameThroughDoor,
  ENTRANCE_RUN_MS,
  entrySide,
  exchangeAction,
  invaderCount,
  invadersDown,
  type RoomAftermath,
  type RoomIncident,
} from '../models/roomIncident'
import VaultDoor from './VaultDoor.vue'
import DwellerPortrait from './DwellerPortrait.vue'
import VaultActor from './VaultActor.vue'
import { dwellerRigModel } from '../models/dwellerRig'
import { canDefendRoom } from '@/modules/combat/models/incident'
import { roomWeapon } from '@/modules/combat/models/playback'
import { incidentPanicClip, isIncidentPanicClip, LEAVING } from '../models/roomMotion'
import { vaultPetHeight, vaultPet } from '@/modules/pets/models/pet'
import { getStaticImageUrl } from '@/core/utils/image'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/core/components/ui/tooltip'
import { useVaultRoster } from '../composables/useVaultRoster'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { hasTension } from '@/modules/social/models/relationship'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { isTapActivation, useDwellerTapMove } from '../composables/useDwellerTapMove'
import { useDwellerReactions, type RushOutcome } from '../composables/useDwellerReactions'

import { VAULT_ENTRANCE, vaultMotion } from '../composables/useDwellerTravel'

interface Props {
  room?: Pick<Room, 'name' | 'category' | 'ability'> &
    Partial<Pick<Room, 'tier' | 'size' | 'size_min'>>
  incident?: RoomIncident | null
  aftermath?: RoomAftermath | null
  roomX?: number
  shaftX?: number
  residents?: DwellerShort[]
  roomId: string
  rushed?: boolean
  rushOutcome?: RushOutcome
}

const props = defineProps<Props>()

const emit = defineEmits<{
  dragStart: [dweller: DwellerShort]
  dragEnd: []
}>()

const roster = useVaultRoster()

const roomDwellers = computed(() =>
  orderRoomDwellers(
    (props.residents ?? roster.value).filter((dweller) => dweller.room_id === props.roomId)
  )
)
const { clipFor: reactionClip } = useDwellerReactions(
  () => roomDwellers.value,
  () => ({ rushed: props.rushed, rushOutcome: props.rushOutcome })
)

const { isSelected, select } = useDwellerTapMove()
// Waiting outside is not a post anyone can be moved out of.
const postId = computed(() => (props.roomId === VAULT_ENTRANCE ? undefined : props.roomId))

// A touch tap picks the dweller up; the room card's click handler owns the
// actual assignment once another room is tapped.
const handleTapSelect = (
  event: MouseEvent | KeyboardEvent,
  dweller: DwellerShort,
  fromKeyboard = false
) => {
  if (!fromKeyboard && !isTapActivation(event)) return
  event.stopPropagation()
  select(dweller, postId.value)
}

// The tile flags tension from the shared store; it loads the vault once, no polling.
const vaultStore = useVaultStore()
const relationshipStore = useRelationshipStore()
const vaultId = computed(() => vaultStore.activeVaultId ?? '')

const tensionCount = computed(() => {
  const residentIds = new Set(roomDwellers.value.map((dweller) => dweller.id))
  if (residentIds.size < 2) return 0
  return relationshipStore.relationships.filter(
    (relationship) =>
      hasTension(relationship) &&
      residentIds.has(relationship.dweller_1_id) &&
      residentIds.has(relationship.dweller_2_id)
  ).length
})

// Only adjacent partners in the same conversation can react to one another.
const conversation = computed(() => {
  const kinds = new Map<string, string>()
  if (
    !livingVault.value ||
    props.room?.category !== 'capacity' ||
    props.room.ability !== 'charisma'
  )
    return kinds
  const residents = roomDwellers.value
  for (let i = 0; i + 1 < residents.length; i += 2) {
    const a = residents[i].id
    const b = residents[i + 1].id
    const pair = relationshipStore.relationships.find(
      (r) =>
        (r.dweller_1_id === a && r.dweller_2_id === b) ||
        (r.dweller_1_id === b && r.dweller_2_id === a)
    )
    if (!pair || pair.shares_room === false) continue
    const kind = pair.ambient_kind ?? (hasTension(pair) ? pair.tension_tier : null)
    if (kind) {
      kinds.set(a, kind)
      kinds.set(b, kind)
    }
  }
  return kinds
})

const ambientOf = (id: string) =>
  livingVault.value && motion?.leavingIds?.value.has(id) ? LEAVING : conversation.value.get(id)

const tensionLink = computed(() => ({
  name: 'relationships',
  params: { id: vaultId.value },
  query: { tab: 'tensions' },
}))

// The vault is adopted asynchronously, so retry the one-time load when its id lands.
watch(
  vaultId,
  (id) => {
    if (id) void relationshipStore.ensureVaultRelationships(id)
  },
  { immediate: true }
)

// Living vault prototype: each dweller drifts on its own rhythm, seeded from its id so a
// re-render never restarts or reshuffles the walk.
const motion = inject(vaultMotion, null)
const livingVault = motion?.enabled ?? useVisualEffects().livingVault
const incidents = useIncidentStore()
const owner = computed(() => props.aftermath && incidents.playbackOwner(props.aftermath.incidentId))
const scene = computed<RoomIncident | null | undefined>((previous) => {
  if (!livingVault.value) return null
  if (owner.value === 'grid' && previous?.id === props.aftermath?.incidentId) return previous
  return props.incident
})
const showDoor = computed(
  () => livingVault.value && props.room?.name.trim().toLowerCase() === 'vault door'
)
const side = computed(() => entrySide(props.roomX ?? 0, props.shaftX, scene.value))
// Residents of the incident room drop their work and hold the line, facing the way the threat came in.
const fighting = computed(
  () =>
    scene.value?.room_id === props.roomId &&
    (scene.value.status === 'active' || scene.value.status === 'spreading')
)
const firefighting = computed(() => fighting.value && scene.value?.type === 'fire')
const threatFace = computed(() => (side.value === 'left' ? -1 : 1))
const intrusion = computed(() => fighting.value && !firefighting.value)
const remaining = computed(() => {
  const fight = scene.value
  if (!fight || !intrusion.value) return 0
  const count = invaderCount(fight.difficulty)
  return count - invadersDown(fight.progress, count)
})
const effects = ref<HTMLCanvasElement | null>(null)
// They cross the entrance first, which the grid draws outside this room.
const throughDoor = computed(() => showDoor.value && !!scene.value && cameThroughDoor(scene.value))
const { playSound } = useSound()
const defenders = computed(() => {
  const eligible = roomDwellers.value.filter(canDefendRoom)
  return side.value === 'left' ? eligible : eligible.reverse()
})
const step = useRoomExchange(
  // Re-form before striking again if a combatant leaves during a shot.
  () =>
    remaining.value && defenders.value.length
      ? [scene.value?.id, side.value, remaining.value, ...defenders.value.map((d) => d.id)].join(
          ':'
        )
      : undefined,
  effects,
  () => {
    // The open incident scene plays its own impact cues; the covered grid behind it stays quiet.
    const canvas = effects.value
    if (!canvas || canvas.closest('.room-grid--covered')) return
    const { top, bottom, left, right } = canvas.getBoundingClientRect()
    if (bottom <= 0 || right <= 0 || top >= window.innerHeight || left >= window.innerWidth) return
    playSound('incidentHit', 'sfx')
  },
  () => (throughDoor.value ? scene.value?.id : undefined),
  () => (owner.value === 'grid' ? props.aftermath?.outcome : undefined),
  () => {
    if (props.aftermath) incidents.finishPlayback(props.aftermath.incidentId)
  }
)
function defenderRank(dweller: DwellerShort) {
  const rank = defenders.value.indexOf(dweller)
  return rank < 0 ? undefined : rank
}
function defenderAction(index: number) {
  const dweller = roomDwellers.value[index]
  if (dweller && (dweller.status === 'dead' || dweller.health <= 0))
    return { clip: 'deathWasteland' }
  if (firefighting.value) {
    return { clip: incidentPanicClip(dweller) ?? 'extinguish' }
  }
  if (intrusion.value) {
    const panic = incidentPanicClip(dweller)
    // Children and teens never join the backend defense; they flee instead.
    const rank = dweller && defenderRank(dweller)
    if (rank === undefined) return { clip: panic, facing: 'left' as const }
    const action = exchangeAction(step.value, rank, false, defenders.value.length, remaining.value)
    if (panic && action.clip === 'idle') return { clip: panic }
    if (dweller && step.value < 3 && action.clip === 'idle' && roomWeapon(dweller) !== 'none')
      return { clip: 'incidentUnsheathe' }
    return action
  }
  const reaction = dweller && reactionClip(dweller.id)
  if (reaction) return { clip: reaction }
  return { clip: outcome.value ?? undefined }
}
function defenderWeapon(index: number) {
  const dweller = roomDwellers.value[index]
  if (!dweller || !intrusion.value) return undefined
  const clip = defenderAction(index).clip
  if (isIncidentPanicClip(clip) || clip === 'deathWasteland') return undefined
  return roomWeapon(dweller)
}
function petClip(index: number) {
  if (
    firefighting.value ||
    (!fighting.value && outcome.value === 'defeat') ||
    roomDwellers.value[index]?.status === 'dead'
  )
    return 'Stand_Sad'
  if (intrusion.value)
    return defenderAction(index).clip === 'attack' ? 'Fight_Attack' : 'Fight_Stand'
}
// A finished incident gets a short beat, a cheer or a slump; its loot glints until collected.
const outcome = ref<'victory' | 'defeat' | null>(null)
let outcomeTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () =>
    livingVault.value && !owner.value && props.aftermath?.outcome !== 'unknown'
      ? props.aftermath?.incidentId
      : undefined,
  (incidentId) => {
    const ended = props.aftermath?.outcome
    if (!incidentId || (ended !== 'victory' && ended !== 'defeat')) return
    clearTimeout(outcomeTimer)
    outcome.value = ended
    outcomeTimer = setTimeout(() => (outcome.value = null), 1600)
  }
)
onScopeDispose(() => clearTimeout(outcomeTimer))
const lootWaiting = computed(
  () => livingVault.value && !owner.value && !!props.aftermath?.unclaimed.length
)
const explorers = computed(() =>
  (props.residents ?? roster.value).filter(
    (d) => d.status === 'exploring' || (!d.room_id && d.id === motion?.grantedExitId?.value)
  )
)
function activity(dweller: DwellerShort) {
  const room = props.room
  if (!room || !dweller.room_id) return 'look'
  if (room.category === 'capacity' && room.ability === 'charisma') {
    const index = roomDwellers.value.indexOf(dweller)
    if (index % 2) return 'listener'
    return roomDwellers.value[index + 1] ? 'speaker' : 'rest'
  }
  if (dweller.status === 'idle') return 'look'
  if (
    room.category === 'crafting' ||
    isThemeWorkshop(room) ||
    isBarbershop(room) ||
    isStorageRoom(room)
  )
    return 'glint'
  if (room.category === 'production') {
    switch (room.ability) {
      case 'strength':
        return 'power'
      case 'intelligence':
        return 'bubble'
      case 'agility':
        return room.name.trim().toLowerCase() === 'garden' ? 'water' : 'cook'
      case 'charisma':
        return 'broadcast'
      case 'perception':
        return 'repair'
      default:
        return 'glint'
    }
  }
  if (room.category === 'training') {
    switch (room.ability) {
      case 'strength':
        return 'lift'
      case 'intelligence':
        return 'read'
      case 'charisma':
        return 'dance'
      case 'perception':
        return 'box'
      case 'luck':
        return 'play'
      default:
        return 'exercise'
    }
  }
  return 'look'
}

const routineLabels: Record<ReturnType<typeof activity>, string> = {
  speaker: 'Chatting',
  listener: 'Chatting',
  rest: 'Resting',
  look: 'Looking around',
  glint: 'Working',
  power: 'Generating power',
  bubble: 'Lab work',
  water: 'Watering plants',
  cook: 'Cooking',
  broadcast: 'Broadcasting',
  repair: 'Maintaining equipment',
  lift: 'Lifting weights',
  read: 'Studying',
  dance: 'Dancing',
  box: 'Boxing',
  play: 'Playing cards',
  exercise: 'Exercising',
}

function activityLabel(dweller: DwellerShort, index: number) {
  if (dweller.status === 'dead' || dweller.health <= 0) return 'Deceased'
  if (fighting.value) {
    if (isIncidentPanicClip(defenderAction(index).clip)) return 'Taking cover'
    return firefighting.value ? 'Putting out a fire' : 'Defending the vault'
  }
  if (outcome.value === 'victory') return 'Celebrating'
  if (outcome.value === 'defeat') return 'Recovering'
  if (ambientOf(dweller.id) === LEAVING) return 'Waiting to leave'
  if (!dweller.room_id || dweller.room_id === VAULT_ENTRANCE) return 'Waiting outside'
  if (!livingVault.value || !props.room) return getStatusConfig(dweller.status).label
  if (dweller.status === 'idle') return routineLabels[activity(dweller)]
  if (isStorageRoom(props.room)) return 'Checking inventory'
  if (props.room?.category === 'crafting') return 'Crafting'
  return routineLabels[activity(dweller)]
}

function wanderSeed(id: string) {
  let seed = 0
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0
  return seed
}

function roomSlot(dweller: DwellerShort) {
  const workers = roomDwellers.value.filter((resident) => !isApprentice(resident))
  return Math.max(0, workers.indexOf(dweller))
}

// Neighbours in the living quarters share a clock and take opposite roles.
function motionSeed(dweller: DwellerShort) {
  const partner = roomDwellers.value[roomDwellers.value.indexOf(dweller) - 1]
  return wanderSeed(activity(dweller) === 'listener' && partner ? partner.id : dweller.id)
}

function cycleSeconds(dweller: DwellerShort, seed: number) {
  return activity(dweller) === 'look' ? 4 + (seed % 4) * 0.8 : 8 + (seed % 4)
}

function direction(dweller: DwellerShort, seed: number) {
  if (activity(dweller) === 'speaker') return 1
  if (activity(dweller) === 'listener') return -1
  if (activity(dweller) === 'power')
    return roomDwellers.value.indexOf(dweller) < roomDwellers.value.length / 2 ? 1 : -1
  return seed % 2 === 0 ? 1 : -1
}

function wanderStride(spanPx: number, duration: number) {
  const speedPx = spanPx / (duration * 0.2)
  // Keep short shuffles proportional to travel so feet do not slide in narrow rooms.
  return speedPx < 1.5 ? 0 : Math.min(0.9, speedPx / 55)
}

type WanderBounds = {
  routeShare: number
  facing: number
  span: number
  stride: number
  anchor?: number
  planterStyle?: { left: string; width: string; height: string }
}
const band = ref<Element | null>(null)
const inView = useElementVisibility(() => (fighting.value ? bandElement() : null))
watch(
  () =>
    inView.value && !isOverlayBlocking.value && !motion?.paused.value && fighting.value
      ? scene.value?.id
      : undefined,
  (id, _, cleanup) => {
    if (id) cleanup(incidents.registerPlayback(id, 'grid'))
  }
)
const wanderBounds = reactive<Record<string, WanderBounds>>({})
let bandObserver: ResizeObserver | undefined

function bandElement(): HTMLElement | null {
  const raw = band.value as unknown
  if (raw instanceof HTMLElement) return raw
  const inner = (raw as { $el?: unknown } | null)?.$el
  return inner instanceof HTMLElement ? inner : null
}

// Measure the rendered row so each trip stops before the avatar or its trailing
// pet canvas reaches a room wall, even with several occupants in a narrow room.
function measureWander() {
  const host = bandElement()
  if (!host || !livingVault.value) return
  const width = host.clientWidth
  if (!width) return
  const avatars = new Map<string, HTMLElement>()
  host.querySelectorAll<HTMLElement>('.dweller-avatar[data-dweller-id]').forEach((el) => {
    const id = el.dataset.dwellerId
    if (id) avatars.set(id, el)
  })
  const occupants = Math.max(1, roomDwellers.value.length)
  const next: Record<string, WanderBounds> = {}
  const points = workPoints(props.room, width, host.clientHeight)
  for (const dweller of roomDwellers.value) {
    const el = avatars.get(dweller.id)
    if (!el) continue
    const seed = motionSeed(dweller)
    const duration = cycleSeconds(dweller, seed)
    const avatarWidth = el.offsetWidth
    const left = el.offsetLeft - host.scrollLeft
    const right = width - (left + avatarWidth)
    const pet = dweller.pet && vaultPet(dweller.pet)
    // The stride sway rotates the whole figure a few degrees around its feet.
    const buffer = Math.max(6, avatarWidth * 0.1)
    let anchor: number | undefined
    let overhang = 0
    if (pet && avatarWidth > 0) {
      // The avatar is 1:2. Reserve half the square pet frame on either side
      // of its centre, including when the owner turns at the wall.
      const halfFrame = avatarWidth * vaultPetHeight(pet.species)
      const clear = Math.min(left, right) - buffer + avatarWidth / 2
      const offset = Math.max(0, Math.min(avatarWidth * 0.62, clear - halfFrame))
      overhang = Math.max(0, offset + halfFrame - avatarWidth / 2)
      anchor = (offset / avatarWidth) * 100
    }
    const cap = ((1.4 * (0.75 + (seed % 5) / 10)) / Math.sqrt(occupants)) * 16
    const task = activity(dweller)
    const centre = left + avatarWidth / 2
    const handReach = avatarWidth * (task === 'water' || task === 'cook' ? 0.82 : 0.51)
    const target =
      task === 'look'
        ? undefined
        : points.reduce<number | undefined>(
            (best, x) =>
              best === undefined || Math.abs(x - centre) < Math.abs(best - centre) ? x : best,
            undefined
          )
    const desired = target === undefined ? direction(dweller, seed) : target < centre ? -1 : 1
    const margin = task === 'cook' || task === 'water' ? avatarWidth * 0.52 : buffer
    const out =
      (desired > 0 ? right : left) < margin && (desired > 0 ? left : right) >= margin
        ? -desired
        : desired
    const edge = out > 0 ? right : left
    // The midpoint between neighbouring slots is the furthest safe work position.
    const neighbour = avatars.get(roomDwellers.value[roomDwellers.value.indexOf(dweller) + out]?.id)
    const clearance = neighbour
      ? (out > 0
          ? neighbour.offsetLeft - el.offsetLeft - avatarWidth
          : el.offsetLeft - neighbour.offsetLeft - neighbour.offsetWidth) / 2
      : edge
    const planter = task === 'water' && clearance >= avatarWidth * 0.55
    const reserve = planter ? avatarWidth * 0.55 : 0
    const reach =
      task === 'speaker' || task === 'listener'
        ? Math.max(cap, clearance - avatarWidth * 0.35)
        : target === undefined
          ? cap
          : Math.min(duration * 10, Math.abs(target - centre) - handReach)
    const travel = Math.max(
      0,
      Math.min(reach, clearance - reserve, edge - Math.max(overhang + buffer, margin))
    )
    const span = wanderStride(travel, duration) ? travel : 0
    const planterStyle = planter
      ? {
          left: `${left + avatarWidth / 2 + out * (span + handReach)}px`,
          width: `${avatarWidth * 0.4}px`,
          height: `${el.offsetHeight * 0.11}px`,
        }
      : undefined
    next[dweller.id] = {
      routeShare: span / width,
      facing: out,
      span,
      stride: wanderStride(span, duration),
      anchor,
      planterStyle,
    }
  }
  for (const key of Object.keys(wanderBounds)) if (!(key in next)) delete wanderBounds[key]
  Object.assign(wanderBounds, next)
}

// The detail scene scales the same route to its own floor and keeps the grid cadence.
watch(
  () => props.roomId,
  (roomId, _, cleanup) => {
    const poses = motion?.roomPoses
    if (!poses) return
    poses.set(roomId, (id) => {
      const index = roomDwellers.value.findIndex((d) => d.id === id)
      const resident = roomDwellers.value[index]
      if (!resident || !livingVault.value) return
      const bounds = wanderBounds[id]
      if (!bounds) return
      const style = wanderStyle(resident)
      delete style['--wander-span']
      style['--route-share'] = String(bounds.routeShare)
      return {
        clip: defenderAction(index).clip,
        activity: activity(resident),
        activityLabel: activityLabel(resident, index),
        ambient: ambientOf(id),
        slot: roomSlot(resident),
        planter: !fighting.value && !!bounds.planterStyle,
        style,
      }
    })
    cleanup(() => poses.delete(roomId))
  },
  { immediate: true }
)

function observeBand() {
  bandObserver?.disconnect()
  bandObserver = undefined
  const host = bandElement()
  if (!host || typeof ResizeObserver === 'undefined') return
  bandObserver = new ResizeObserver(() => measureWander())
  bandObserver.observe(host)
}

onMounted(() => {
  observeBand()
  void nextTick(measureWander)
})
watch(band, () => {
  observeBand()
  void nextTick(measureWander)
})
watch(
  () =>
    `${livingVault.value ? 1 : 0}:${props.room?.name}:${props.room?.tier}:${props.room?.size}:${roomDwellers.value
      .map((d) => `${d.id}:${activity(d)}:${getDwellerFigureScale(d)}:${d.pet?.id ?? ''}`)
      .join('|')}`,
  () => void nextTick(measureWander)
)
onScopeDispose(() => bandObserver?.disconnect())

// Each figure is half as wide as it is tall. Fit the actual mix of bodies
// instead of shrinking everyone as if the room were full of behemoths.
const rowWidth = computed(() =>
  roomDwellers.value.reduce((width, dweller) => width + getDwellerFigureScale(dweller) / 2, 0)
)

function wanderStyle(dweller: DwellerShort): Record<string, string> {
  const occupants = Math.max(1, roomDwellers.value.length)
  const seed = motionSeed(dweller)
  // Keep the trip inside the room even in compact single-unit rooms, while
  // scaling each actor's share down as the room fills.
  const spanRem = (1.4 * (0.75 + (seed % 5) / 10)) / Math.sqrt(occupants)
  const duration = cycleSeconds(dweller, seed)
  const bounds = wanderBounds[dweller.id]
  const out = bounds?.facing ?? direction(dweller, seed)
  const stride = bounds?.stride ?? wanderStride(spanRem * 16, duration)
  const style: Record<string, string> = {
    '--row-width': String(rowWidth.value),
    '--row-gaps': String(occupants - 1),
    '--figure-scale': String(getDwellerFigureScale(dweller)),
    '--play':
      motion?.paused.value || (!fighting.value && reactionClip(dweller.id)) ? 'paused' : 'running',
    '--speed': String(motion?.speed.value ?? 1),
    '--wander-span':
      bounds !== undefined
        ? `${bounds.span === 0 ? 0 : Number((out * bounds.span).toFixed(2))}px`
        : `calc(${out} * min(var(--wander-limit, 18cqw), ${spanRem.toFixed(2)}rem))`,
    '--wander-face': String(out),
    '--wander-duration': `${duration}s`,
    '--wander-delay': `-${seed % 9}s`,
    '--wander-stride': stride.toFixed(2),
  }
  const pet = dweller.pet && vaultPet(dweller.pet)
  if (pet) style['--pet-width'] = `${vaultPetHeight(pet.species) * 200}%`
  if (bounds?.anchor !== undefined) style['--pet-anchor'] = `${bounds.anchor.toFixed(2)}%`
  return style
}

const failedPetImages = reactive(new Set<string>())
const petImageUrl = (pet: NonNullable<DwellerShort['pet']>): string | null =>
  getStaticImageUrl(pet.image_url)

const apprenticeLabel = (dweller: DwellerShort): string =>
  getAbilityConfig(dweller.apprentice_stat)?.label ?? dweller.apprentice_stat ?? ''

const handleDragStart = (event: DragEvent, dweller: DwellerShort) => {
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(
      'application/json',
      JSON.stringify({
        dwellerId: dweller.id,
        firstName: dweller.first_name,
        lastName: dweller.last_name,
        currentRoomId: postId.value,
      })
    )
  }
  emit('dragStart', dweller)
}

const handleDragEnd = () => {
  emit('dragEnd')
}
</script>

<template>
  <component
    v-if="roomDwellers.length > 0 || showDoor || scene || lootWaiting"
    :is="showDoor ? VaultDoor : 'div'"
    ref="band"
    v-bind="showDoor ? { explorers } : {}"
    class="room-dwellers"
    :class="{ 'room-dwellers--living': livingVault }"
    :data-intrusion="intrusion ? side : undefined"
    :data-scene="fighting ? 'fight' : (outcome ?? undefined)"
    :style="fighting ? { '--threat-face': threatFace } : undefined"
  >
    <span v-if="lootWaiting" class="loot-glint" aria-hidden="true">✦</span>
    <canvas
      v-if="step >= 0"
      ref="effects"
      class="room-effects pointer-events-none absolute inset-0 z-2 size-full"
      width="1024"
      height="288"
      aria-hidden="true"
    />
    <RoomIncidentLife
      v-if="scene"
      :key="scene.id"
      :incident="scene"
      :step="step"
      :fallen="owner === 'grid' && aftermath?.outcome === 'victory' && step === 3"
      :defenders="defenders.length"
      :side="side"
      :nearby="scene.room_id !== roomId"
      :style="throughDoor ? { '--approach': `${ENTRANCE_RUN_MS}ms` } : undefined"
    />
    <template v-if="livingVault">
      <template v-for="resident in roomDwellers" :key="resident.id">
        <RoomPlanter
          v-if="!fighting && wanderBounds[resident.id]?.planterStyle"
          :style="wanderBounds[resident.id].planterStyle"
        />
      </template>
    </template>
    <Tooltip v-for="(dweller, index) in roomDwellers" :key="dweller.id">
      <TooltipTrigger as-child>
        <div
          class="dweller-avatar"
          role="group"
          :style="livingVault ? wanderStyle(dweller) : undefined"
          v-bind="{
            'data-dweller-id': dweller.id,
            'data-defender': intrusion ? defenderRank(dweller) : undefined,
            'data-ambient': ambientOf(dweller.id),
            'data-activity': livingVault && !fighting && !outcome ? activity(dweller) : undefined,
            'data-onboarding': canDepartToWasteland(dweller) ? 'dweller-drag-source' : undefined,
          }"
          :class="{
            'dweller-avatar--figure': livingVault,
            'order-first':
              intrusion && side === 'right' && incidentPanicClip(dweller) === 'incidentChildRun',
            'order-last':
              intrusion && side === 'left' && incidentPanicClip(dweller) === 'incidentChildRun',
            'dweller-avatar--still': livingVault && wanderBounds[dweller.id]?.stride === 0,
            arriving: motion?.arrivingIds?.has(dweller.id),
            landed: motion?.landedIds?.has(dweller.id),
            'dweller-avatar--apprentice': isApprentice(dweller),
            'dweller-avatar--selected': isSelected(dweller.id),
          }"
          draggable="true"
          tabindex="0"
          @click="handleTapSelect($event, dweller)"
          @keydown.enter.prevent="handleTapSelect($event, dweller, true)"
          @keydown.space.prevent="handleTapSelect($event, dweller, true)"
          @dragstart="handleDragStart($event, dweller)"
          @dragend="handleDragEnd"
          :aria-label="`${getDwellerDisplayName(dweller)} (Lv${dweller.level})${
            isApprentice(dweller) ? `, apprentice in ${apprenticeLabel(dweller)}` : ''
          }${dweller.pet ? `, pet ${dweller.pet.name}` : ''}`"
        >
          <div class="dweller-figure">
            <slot name="figure" :dweller="dweller" :fighting="fighting" :living="livingVault">
              <template v-if="livingVault && dwellerRigModel(dweller)">
                <VaultActor
                  :model="dwellerRigModel(dweller)"
                  :portrait-url="dweller.thumbnail_url"
                  :appearance="dweller.visual_attributes"
                  :happiness="dweller.happiness"
                  :health="dweller.health"
                  :max-health="dweller.max_health"
                  :radiation="dweller.radiation"
                  :pregnant="dweller.is_pregnant"
                  :outfit="dweller.outfit_name"
                  :room-name="room?.name"
                  :room-tier="room?.tier"
                  :room-size="room?.size ?? room?.size_min"
                  :room-slot="roomSlot(dweller)"
                  :fighting="fighting"
                  v-bind="defenderAction(index)"
                  :weapon="defenderWeapon(index)"
                >
                  <DwellerPortrait
                    :thumbnail-url="dweller.thumbnail_url"
                    :alt="getDwellerDisplayName(dweller)"
                    :full-figure="livingVault"
                    image-class="size-full"
                    fallback-class="h-10 w-10 icon-primary"
                  />
                </VaultActor>
              </template>
              <DwellerPortrait
                v-else
                :thumbnail-url="dweller.thumbnail_url"
                :alt="getDwellerDisplayName(dweller)"
                :full-figure="livingVault"
                :image-class="livingVault ? 'size-full' : 'avatar-image'"
                fallback-class="h-10 w-10 icon-primary"
              />
            </slot>
            <slot
              v-if="dweller.pet"
              name="pet"
              :pet="dweller.pet"
              :fighting="fighting"
              :living="livingVault"
            >
              <template v-if="livingVault && vaultPet(dweller.pet)">
                <VaultActor
                  :model="vaultPet(dweller.pet)"
                  :fighting="fighting"
                  :clip="petClip(index)"
                >
                  <span
                    class="dweller-pet pointer-events-none absolute top-0 left-0 z-2 flex size-3.5 items-center justify-center overflow-hidden rounded-full border border-theme-glow bg-surface-sunken text-theme-primary"
                    aria-hidden="true"
                  >
                    <img
                      v-if="petImageUrl(dweller.pet) && !failedPetImages.has(dweller.pet.id)"
                      :src="petImageUrl(dweller.pet) ?? undefined"
                      class="size-full object-cover"
                      alt=""
                      @error="failedPetImages.add(dweller.pet.id)"
                    />
                    <Icon icon="lucide:paw-print" v-else class="dweller-pet-fallback size-3" />
                  </span>
                </VaultActor>
              </template>
              <span
                v-else
                class="dweller-pet pointer-events-none absolute top-0 left-0 z-2 flex size-3.5 items-center justify-center overflow-hidden rounded-full border border-theme-glow bg-surface-sunken text-theme-primary"
                aria-hidden="true"
              >
                <img
                  v-if="petImageUrl(dweller.pet) && !failedPetImages.has(dweller.pet.id)"
                  :src="petImageUrl(dweller.pet) ?? undefined"
                  class="size-full object-cover"
                  alt=""
                  @error="failedPetImages.add(dweller.pet.id)"
                />
                <Icon icon="lucide:paw-print" v-else class="dweller-pet-fallback size-3" />
              </span>
            </slot>
          </div>
          <div class="dweller-level">{{ dweller.level }}</div>
          <span v-if="isApprentice(dweller)" class="apprentice-badge" aria-hidden="true">
            <Icon icon="mdi:school-outline" />
          </span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        {{ getDwellerDisplayName(dweller) }} (Lv{{ dweller.level }}) ·
        {{ activityLabel(dweller, index) }}
        <template v-if="isApprentice(dweller)">
          · Apprentice {{ apprenticeLabel(dweller) }}
        </template>
        <template v-if="dweller.pet"> · Pet {{ dweller.pet.name }} </template>
      </TooltipContent>
    </Tooltip>
    <RouterLink
      v-if="tensionCount"
      :to="tensionLink"
      class="tension-chip"
      :aria-label="`${tensionCount} tension ${tensionCount === 1 ? 'pair' : 'pairs'} in this room. Open the Tensions board`"
      @click.stop
    >
      <Icon icon="mdi:alert-outline" class="tension-chip-icon" :ariaHidden="true" />
      TENSION
    </RouterLink>
  </component>
</template>

<style scoped>
.room-dwellers {
  display: flex;
  gap: 0.25rem;
  flex-wrap: nowrap;
  justify-content: space-evenly;
  align-items: center;
  margin-top: 0.5rem;
  padding: 0.5rem;
  width: 100%;
  overflow-x: auto;
}

/* Small triage marker; it sits in the dweller band, so it must not resize it. */
.tension-chip {
  flex: none;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
  padding: 0 0.25rem;
  border: 1px solid color-mix(in srgb, var(--color-danger) 70%, transparent);
  border-radius: 3px;
  background: color-mix(in srgb, var(--color-danger) 18%, rgb(0 0 0 / 0.85));
  color: var(--color-danger);
  font-family: 'Courier New', monospace;
  font-size: 0.55rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.4;
  text-decoration: none;
}

.tension-chip:hover,
.tension-chip:focus-visible {
  background: color-mix(in srgb, var(--color-danger) 32%, rgb(0 0 0 / 0.85));
  outline: 1px solid var(--color-danger);
  outline-offset: 1px;
}

.tension-chip-icon {
  width: 0.65rem;
  height: 0.65rem;
}

/* The grid and lab both position this band against the room interior.
   Leave space for the head tilt, focus ring and the floor shadow. */
.room-dwellers--living {
  position: absolute;
  inset: auto 0 0;
  z-index: 3;
  --adult-height: calc(var(--worker-share) * 100%);
  height: 100%;
  margin: 0;
  align-items: flex-end;
  padding: 0 4px;
  pointer-events: none;
  --worker-gap: 2px;
  gap: var(--worker-gap);
  scrollbar-width: none;
}

.room-dwellers--living .tension-chip {
  pointer-events: auto;
}
.dweller-avatar.dweller-avatar--figure {
  flex: none;
  --fitted-height: min(
    var(--adult-height),
    calc((100cqw - 8px - var(--row-gaps) * var(--worker-gap)) / var(--row-width))
  );
  /* Reserve the trailing pet's mirrored canvas overhang at both walls. */
  --wander-limit: max(0px, calc(50cqw - 4px - 0.56 * var(--fitted-height) * var(--figure-scale)));
  height: calc(var(--fitted-height) * var(--figure-scale));
  /* Rest the feet on the APK scene floor baseline (row 371/400 = 7.25% above
     the bottom); the level badge still has room below the feet. */
  bottom: 7.25%;
  margin-bottom: 0;
  pointer-events: auto;
  width: auto;
  min-width: 0;
  max-width: none;
  aspect-ratio: 1 / 2;
  border: 0;
  overflow: visible;
  transform-origin: center bottom;
}

.dweller-avatar--figure:not(:hover, :focus-visible, .dweller-avatar--selected) {
  box-shadow: none;
}

/* One place for every body and room width: centred on the feet, resting on the floor line. */
.dweller-avatar--figure .dweller-level {
  right: 50%;
  bottom: -5px;
  translate: 50% 0;
  padding: 1px 3px;
  border-radius: 3px;
}

.dweller-avatar--figure .apprentice-badge {
  right: -5px;
}
.dweller-avatar--figure .dweller-pet {
  left: -5px;
}
.dweller-figure {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  transform-origin: center bottom;
}
.dweller-avatar--figure .dweller-figure > .portrait-fallback {
  height: 100%;
  align-items: flex-end;
}

@container (max-width: 190px) {
  .room-dwellers--living {
    --worker-gap: 0px;
  }
  .dweller-avatar--figure .dweller-level {
    font-size: 9px;
    padding: 1px;
  }
}

/* Living vault: walk out, pause, walk back, facing the way of travel. Individual
   translate/scale properties so the hover and selection transforms still compose. */
.room-dwellers--living .dweller-avatar {
  animation: dweller-wander calc(var(--wander-duration) / var(--speed)) ease-in-out
    calc(var(--wander-delay) / var(--speed)) infinite var(--play);
}

.room-dwellers--living .dweller-avatar::before,
.dweller-avatar.walking::before {
  content: '';
  position: absolute;
  inset: auto 10% 0;
  height: 6px;
  background: radial-gradient(ellipse, var(--color-surface-sunken), transparent 70%);
  pointer-events: none;
}

.room-dwellers--living .dweller-avatar :deep(canvas[data-pet]) {
  right: calc(var(--pet-anchor, 62%) + (100% - var(--pet-width, 100%)) / 2);
}

.room-dwellers--living .dweller-figure {
  --stride-name: dweller-stride;
  animation-name: dweller-face, var(--stride-name);
  animation-duration: calc(var(--wander-duration) / var(--speed));
  animation-delay: calc(var(--wander-delay) / var(--speed));
  animation-iteration-count: infinite;
  animation-timing-function: steps(1, end), linear, linear;
  animation-play-state: var(--play);
}
.room-dwellers--living .dweller-avatar--still .dweller-figure {
  --stride-name: none;
}

.room-dwellers--living:has(
    :is([data-activity='speaker'], [data-activity='listener']):is(:hover, :focus-visible)
  )
  :is(
    [data-activity='speaker'],
    [data-activity='listener'],
    [data-activity='speaker'] .dweller-figure,
    [data-activity='listener'] .dweller-figure
  ),
.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible),
.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible) .dweller-figure {
  animation-play-state: paused;
}

.room-dwellers--living .dweller-avatar.arriving,
.room-dwellers--living .dweller-avatar.arriving .dweller-figure,
.room-dwellers--living .dweller-avatar.arriving::after {
  animation-play-state: paused;
}

/* Work between strides. Each avatar owns only one activity accent. */
.room-dwellers--living [data-activity]::after {
  position: absolute;
  top: 22%;
  right: -4px;
  pointer-events: none;
  color: var(--color-theme-primary);
  font: bold 13px/1 monospace;
  text-shadow: 0 0 4px currentColor;
  animation: glint calc(3.7s / var(--speed)) ease-in-out calc(var(--wander-delay) / var(--speed))
    infinite var(--play);
}
.room-dwellers--living [data-activity='power']::after,
.room-dwellers--living [data-activity='glint']::after {
  content: '✦';
  color: var(--color-warning);
}
.room-dwellers--living [data-activity='bubble']::after {
  content: '';
  width: 7px;
  height: 7px;
  border: 1px solid currentColor;
  border-radius: 50%;
  box-shadow: 0 0 4px currentColor;
  animation-name: drift;
}
.room-dwellers--living [data-activity='rest']::after {
  content: 'z';
  animation-name: drift;
  animation-duration: calc(7s / var(--speed));
}
.room-dwellers--living
  :is([data-activity='lift'], [data-activity='exercise'], [data-activity='box'])
  .dweller-figure:not(:has(canvas[data-body]:not(.invisible))) {
  animation-name: dweller-face, var(--stride-name), reps;
  animation-composition: replace, replace, add;
}
.room-dwellers--living [data-activity='rest'] .dweller-figure {
  animation-name: dweller-face, var(--stride-name), breathe;
  animation-composition: replace, replace, add;
  animation-duration:
    calc(var(--wander-duration) / var(--speed)), calc(var(--wander-duration) / var(--speed)),
    calc(4s / var(--speed));
}
.room-dwellers--living [data-activity='look'] .dweller-figure {
  animation-name: look, var(--stride-name);
}

/* Keep crowded defenders out of the invaders' lane. Wide creatures need room even against one defender. */
.room-dwellers[data-intrusion='left']:has(.invader-art[data-creature]) {
  padding-left: 32%;
}
.room-dwellers[data-intrusion='right']:has(.invader-art[data-creature]) {
  padding-right: 32%;
}
.room-dwellers[data-intrusion='left']:has(.dweller-avatar ~ .dweller-avatar) {
  padding-left: 42%;
}
.room-dwellers[data-intrusion='right']:has(.dweller-avatar ~ .dweller-avatar) {
  padding-right: 42%;
}
.room-dwellers[data-intrusion] .dweller-figure:has(canvas[data-body]:not(.invisible)) {
  animation: none;
}
.room-dwellers[data-intrusion] .dweller-avatar :deep(canvas[data-pet]) {
  --pet-anchor: -48%;
  transition: translate calc(0.24s / var(--speed)) ease-out;
}
.room-dwellers[data-intrusion] .dweller-avatar :deep(canvas[data-clip='Fight_Attack']) {
  translate: 32% 0;
}
/* Incident: hold ground facing the threat, lean into the fight and take hits. */
.room-dwellers[data-scene] .dweller-avatar {
  z-index: 1;
  animation: none;
}
.room-dwellers[data-scene='fight'] .dweller-figure {
  scale: var(--threat-face) 1;
  animation: brace calc(1.1s / var(--speed)) ease-in-out calc(var(--wander-delay) / 9) infinite
    var(--play);
}
.room-dwellers[data-scene='victory'] .dweller-figure {
  animation: cheer calc(0.4s / var(--speed)) ease-out 3 var(--play);
}
.room-dwellers[data-scene='defeat'] .dweller-figure {
  animation: slump calc(1.6s / var(--speed)) ease-out both var(--play);
}
.loot-glint {
  position: absolute;
  right: 12%;
  bottom: 8px;
  z-index: 2;
  color: var(--color-caps);
  font: bold 16px/1 monospace;
  text-shadow: 0 0 6px currentColor;
  pointer-events: none;
  animation: glint calc(1.8s / var(--speed)) ease-in-out infinite var(--play);
}
@keyframes brace {
  0%,
  100% {
    rotate: 0deg;
    filter: none;
  }
  40% {
    rotate: calc(var(--threat-face) * 7deg);
  }
  70% {
    filter: brightness(1.8);
  }
  74% {
    filter: none;
  }
}
@keyframes cheer {
  50% {
    translate: 0 -10px;
  }
}
@keyframes slump {
  40%,
  80% {
    rotate: -6deg;
    translate: 0 3px;
    filter: grayscale(0.7);
  }
}
@keyframes glint {
  0%,
  65%,
  100% {
    opacity: 0;
    transform: scale(0.2) rotate(-40deg);
  }
  80% {
    opacity: 1;
    transform: scale(1.2) rotate(40deg);
  }
}
@keyframes drift {
  0%,
  60% {
    opacity: 0;
    transform: translateY(16px) scale(0.45);
  }
  75% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translateY(-2px) scale(1.1);
  }
}
@keyframes reps {
  0%,
  5%,
  10%,
  15%,
  45%,
  50%,
  55%,
  60%,
  100% {
    scale: 1;
  }
  2.5%,
  7.5%,
  12.5%,
  47.5%,
  52.5%,
  57.5% {
    scale: 1.04 0.89;
  }
}
@keyframes breathe {
  0%,
  100% {
    scale: 1 1;
  }
  50% {
    scale: 1 0.94;
  }
}
@keyframes look {
  0%,
  6%,
  9%,
  50%,
  56%,
  69.9%,
  95%,
  100% {
    scale: var(--wander-face) 1;
  }
  7%,
  8%,
  51%,
  55%,
  70%,
  94% {
    scale: calc(-1 * var(--wander-face)) 1;
  }
}

.room-dwellers--living .dweller-avatar.landed::after {
  content: '';
  inset: auto auto 1px 42%;
  width: 6px;
  height: 5px;
  border: 0;
  border-radius: 50%;
  color: var(--color-theme-primary);
  background: currentColor;
  box-shadow:
    -6px -1px 2px currentColor,
    6px -2px 2px currentColor;
  animation: dust calc(0.36s / var(--speed)) ease-out both var(--play);
}
@keyframes dust {
  0% {
    opacity: 0;
    transform: scale(0.3);
  }
  25% {
    opacity: 0.8;
  }
  100% {
    opacity: 0;
    transform: translateY(-6px) scale(2.2, 1.4);
  }
}

/* One short stride in each direction, planted throughout both pauses. */
@keyframes dweller-stride {
  0%,
  10%,
  30%,
  70%,
  90%,
  100% {
    transform: none;
  }
  20% {
    transform: rotate(3deg) scaleY(1.02);
  }
  80% {
    transform: rotate(-3deg) scaleY(1.02);
  }
  28%,
  88% {
    transform: scale(1.04, 0.94);
  }
}

.dweller-avatar {
  position: relative;
  flex: 0 1 40px;
  min-width: 28px;
  max-width: 40px;
  aspect-ratio: 1;
  cursor: grab;
  transition: transform 0.2s;
  border: 1px solid var(--color-theme-glow);
  border-radius: 4px;
  overflow: hidden;
}

.dweller-avatar--apprentice {
  border-color: var(--badge-age-teen);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--badge-age-teen) 70%, transparent),
    0 0 8px color-mix(in srgb, var(--badge-age-teen) 35%, transparent);
}

.apprentice-badge {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px;
  border-bottom-left-radius: 3px;
  background: var(--badge-age-teen);
  color: var(--color-surface-sunken);
  line-height: 0;
}

.apprentice-badge :deep(svg) {
  width: 0.6rem;
  height: 0.6rem;
}

.dweller-avatar:hover {
  transform: scale(1.1);
  border-color: var(--color-theme-primary);
  box-shadow: 0 0 8px var(--color-theme-glow);
}

.dweller-avatar--apprentice:hover {
  border-color: var(--badge-age-teen);
  box-shadow: 0 0 8px color-mix(in srgb, var(--badge-age-teen) 55%, transparent);
}

.dweller-avatar:active {
  cursor: grabbing;
  opacity: 0.7;
}

.avatar-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.dweller-level {
  position: absolute;
  bottom: 0;
  right: 0;
  background: var(--color-surface-sunken);
  color: color-mix(in srgb, var(--color-theme-primary) 35%, white);
  font-size: 0.625rem;
  font-weight: bold;
  padding: 0 2px;
  line-height: 1;
  border-top-left-radius: 2px;
}

.icon-primary {
  color: var(--color-theme-primary);
}

.dweller-avatar--selected {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 2px;
  box-shadow: 0 0 12px var(--color-theme-glow);
}
</style>

<style>
/* Both the vault and room details use these phases to select clips in VaultActor. */
@keyframes dweller-wander {
  0%,
  10% {
    translate: 0;
  }
  30%,
  70% {
    translate: var(--wander-span) 0;
  }
  90%,
  100% {
    translate: 0;
  }
}

@keyframes dweller-face {
  0%,
  69.9% {
    scale: var(--wander-face) 1;
  }
  70%,
  89.9% {
    scale: calc(var(--wander-face) * -1) 1;
  }
  90%,
  100% {
    scale: var(--wander-face) 1;
  }
}
</style>
