import { UNITS_PER_ROOM } from '@/modules/rooms/models/grid'
import type { Expression } from '@fallout/rigby2d/renderer'
import {
  getHappinessLevel,
  getHealthPercentage,
  isSeverelyIrradiated,
  NEEDS_CARE_HEALTH_PERCENT,
} from './dweller'

export function faceFor(clip: string, happiness?: number, defending = false): Expression {
  if (clip === 'victory') return 'smile'
  if (clip === 'awkward' || clip === 'defeat' || clip === 'extinguish' || clip.startsWith('hit'))
    return 'sad'
  if (defending) return 'normal'
  if (
    clip.startsWith('attack') ||
    clip === 'glare' ||
    clip === 'argue' ||
    clip === 'guard' ||
    clip === 'kick'
  )
    return 'angry'
  if (
    clip === 'dance' ||
    clip === 'laugh' ||
    clip === 'glance' ||
    clip === 'levelUp' ||
    clip === 'kiss' ||
    clip.startsWith('nuka')
  )
    return 'smile'
  if (clip === 'walkHappy') return 'smile'
  if (clip === 'walkPoisoned' || clip === 'walkCrippled' || clip === 'walkUnhappy') return 'sad'
  if (clip !== 'idle' && clip !== 'walk' && clip !== 'talk') return 'normal'
  const mood = getHappinessLevel(happiness)
  return mood === 'high' ? 'smile' : mood === 'medium' ? 'normal' : 'sad'
}

export type LocomotionClip = 'walk' | 'walkHappy' | 'walkUnhappy' | 'walkPoisoned' | 'walkCrippled'

export interface DwellerMotionState {
  health?: number
  maxHealth?: number
  radiation?: number
  happiness?: number
}

/** Pick the source walk loop for the dweller's visible condition. */
export function locomotionClip(state?: DwellerMotionState): LocomotionClip {
  if (!state) return 'walk'
  if (isSeverelyIrradiated(state.radiation, state.maxHealth ?? 0)) return 'walkPoisoned'
  if (
    state.health != null &&
    state.maxHealth &&
    getHealthPercentage({
      health: state.health,
      max_health: state.maxHealth,
      radiation: state.radiation ?? 0,
    }) < NEEDS_CARE_HEALTH_PERCENT
  )
    return 'walkCrippled'
  const mood = getHappinessLevel(state.happiness)
  if (mood === 'high') return 'walkHappy'
  if (mood === 'low' || mood === 'critical') return 'walkUnhappy'
  return 'walk'
}

const workDefaults: Record<string, string> = {
  bubble: 'workComputer',
  box: 'attack',
  lift: 'lift',
  exercise: 'workTreadmill',
  play: 'workCards',
  cook: 'workButcher',
  water: 'workWater',
  repair: 'workFactoryHammer',
  broadcast: 'workMusic',
  dance: 'dance',
  read: 'workSitWriting',
  glint: 'workInventory',
}

// Keep the two walks in step with dweller-wander and dweller-face in RoomDwellers.
export function roomClip(
  activity: string,
  phase: number,
  cycle: number,
  canWalk: boolean,
  ambient?: string,
  state?: DwellerMotionState,
  roomName?: string
) {
  if (canWalk && ((phase >= 0.1 && phase < 0.3) || (phase >= 0.7 && phase < 0.9)))
    return locomotionClip(state)
  if (phase < 0.3 || phase >= 0.7) {
    if (phase >= 0.9 && ['rest', 'speaker', 'listener', 'exercise', 'lift'].includes(activity))
      return 'stretch'
    return activity === 'power' && cycle % 3 === 2 ? 'wipe' : 'idle'
  }
  switch (activity) {
    case 'speaker':
    case 'listener': {
      const speaking = activity === (phase < 0.5 ? 'speaker' : 'listener')
      if (ambient === 'feud') return 'glare'
      if (ambient === 'rivalry' || ambient === 'friction') return speaking ? 'argue' : 'glare'
      if (ambient === 'awkward') return speaking ? 'awkward' : 'idle'
      if (ambient === 'quiet_company') return 'idle'
      if (ambient === 'romance') return speaking ? 'talk' : 'glance'
      if (ambient === 'bonding' || cycle % 4 === 2) return speaking ? 'talk' : 'laugh'
      return speaking ? 'talk' : 'idle'
    }
    case 'rest':
      return cycle % 2 ? 'stretch' : 'idle'
    case 'power':
      return cycle % 2 ? 'work' : 'workLever'
  }
  const fallback = workDefaults[activity]
  if (!fallback) return 'idle'
  return roomName ? roomWorkClip(roomName, fallback) : fallback
}

const ROOM_WORK_CLIPS: Record<string, string> = {
  'power generator': 'workLever',
  'nuclear reactor': 'workLever',
  'water treatment': 'workWater',
  'water purification': 'workWater',
  diner: 'workButcher',
  garden: 'workHarvest',
  'radio studio': 'workMusic',
  'science lab': 'workChemistry',
  medbay: 'workComputer',
  'outfit workshop': 'workOutfitTailoring',
  // BuildingGun travels between stations and reaches behind the fixed room slot.
  'weapon workshop': 'workInventory',
  barbershop: 'workBarberHaircut',
  classroom: 'workTeaching',
  'weight room': 'lift',
  'fitness room': 'workTreadmill',
  'athletics room': 'workTreadmill',
  'game room': 'workCards',
  storage: 'workInventory',
  'storage room': 'workInventory',
  armory: 'attack',
}

/** Detail cards lack a room activity, so unknown rooms default to idle. */
export function roomWorkClip(roomName: string, fallback = 'idle'): string {
  return ROOM_WORK_CLIPS[roomName.trim().toLowerCase()] ?? fallback
}

// The same numbered idle is a different action for each species. Avoid travelling
// tricks (especially the cat's roll) inside a stationary, wall-bounded slot.
const catIdles = ['Idle08', 'Idle03', 'Idle01', 'Idle06']
const dogIdles = ['Idle04', 'Idle05', 'Idle02', 'Idle06']
export function companionClip(species: string, action: string, phase: number, cycle: number) {
  if (species === 'macaw' || species === 'drone') {
    if (action.startsWith('walk')) return species === 'macaw' ? 'Run_Fly' : 'Walk_Fly'
    return 'Walk_Fly'
  }
  if (action.startsWith('walk')) return 'Walk'
  if (species !== 'cat' && species !== 'dog') return 'Idle01'
  if (phase < 0.3 || phase >= 0.7) return 'Stand'
  if (action === 'doze') return species === 'dog' ? 'Idle06' : 'Idle03'
  const idles = species === 'dog' ? dogIdles : catIdles
  return idles[cycle % idles.length]
}

// Horizontal work points measured on the grid art, in percent. Rows are tiers,
// columns are single, double and triple rooms. Multiple points share a room.
const stations: Record<string, number[][][]> = {
  'power generator': [
    [[25], [14, 74], [40, 77]],
    [[57], [56, 73], [31, 67]],
    [[34], [55, 75], [32, 70]],
  ],
  'nuclear reactor': [
    [[43], [33, 74], [24, 47, 77]],
    [[55], [21, 68], [25, 52, 73]],
    [[50], [24, 68], [8, 44, 74]],
  ],
  medbay: [
    [[29], [42, 71], [25, 61, 79]],
    [
      [23, 46],
      [42, 66],
      [29, 60, 71],
    ],
    [[32], [38, 68], [30, 58, 71]],
  ],
  'science lab': [
    [
      [47, 70],
      [31, 74],
      [22, 59, 76],
    ],
    [[48], [25, 70], [18, 54, 74]],
    [
      [30, 57],
      [25, 56, 72],
      [24, 57, 75],
    ],
  ],
  garden: [
    [[56], [43, 79], [29, 52, 79]],
    [[54], [29, 76], [24, 51, 75]],
    [[52], [27, 76], [23, 50, 74]],
  ],
  'water treatment': [
    [
      [29, 75],
      [18, 73],
      [29, 49, 80],
    ],
    [
      [32, 67],
      [27, 73],
      [15, 49, 81],
    ],
    [[44], [20, 73], [19, 48, 79]],
  ],
  'water purification': [
    [
      [26, 67],
      [27, 62],
      [24, 41, 77],
    ],
    [[44], [27, 71], [24, 49, 80]],
    [[57], [34, 76], [26, 53, 83]],
  ],
  diner: [
    [
      [22, 62],
      [14, 33, 79],
      [21, 40, 74],
    ],
    [[55], [21, 49, 80], [24, 55, 85]],
    [
      [20, 60],
      [36, 78],
      [20, 46, 65, 86],
    ],
  ],
  'radio studio': [
    [[67], [36, 84], [25, 54, 77]],
    [[61], [18, 39, 78], [14, 56, 74]],
    [
      [48, 69],
      [13, 39, 72],
      [14, 46, 76],
    ],
  ],
}

export function workPoints(
  room: { name: string; tier?: number; size?: number | null; size_min?: number | null } | undefined,
  width: number,
  height: number
) {
  if (!room) return []
  const segments = (room.size ?? room.size_min ?? UNITS_PER_ROOM) / UNITS_PER_ROOM
  const anchors = stations[room.name.trim().toLowerCase()]?.[(room.tier ?? 1) - 1]?.[segments - 1]
  if (!anchors) return []
  // object-fit:cover centres the 127/255/383 by 83 artwork. Discard cropped machines.
  const paintedWidth = Math.max(width, (height * (128 * segments - 1)) / 83)
  return anchors
    .map((x) => width / 2 + (x / 100 - 0.5) * paintedWidth)
    .filter((x) => x >= 0 && x <= width)
}
