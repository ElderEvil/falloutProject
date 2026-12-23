import type { Expression } from '@fallout/rigby2d/renderer'
import {
  getHappinessLevel,
  getHealthPercentage,
  isMature,
  isSeverelyIrradiated,
  NEEDS_CARE_HEALTH_PERCENT,
  type DwellerShort,
} from './dweller'

export function faceFor(clip: string, happiness?: number, defending = false): Expression {
  if (clip === 'victory') return 'smile'
  if (
    clip === 'awkward' ||
    clip === 'defeat' ||
    clip === 'extinguish' ||
    isIncidentPanicClip(clip) ||
    clip.startsWith('hit') ||
    clip.startsWith('death')
  )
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
  if (
    clip === 'walkPoisoned' ||
    clip === 'walkCrippled' ||
    clip === 'walkUnhappy' ||
    clip === 'walkEvict' ||
    clip === 'runEvict'
  )
    return 'sad'
  if (clip !== 'idle' && clip !== 'walk' && clip !== 'talk') return 'normal'
  const mood = getHappinessLevel(happiness)
  return mood === 'high' ? 'smile' : mood === 'medium' ? 'normal' : 'sad'
}

/** Weapon draw/sheathe one-shots stay within the shorter authored incident clip. */
export const WEAPON_TRANSITION_MS = { unsheathe: 1200, sheathe: 900 } as const

export type IncidentPanicDweller = Pick<DwellerShort, 'age_group' | 'is_pregnant'>

/**
 * Incident panic sprint for residents who cannot fight: children and teens
 * never respond to combat, and pregnant responders flee when not striking.
 */
export function incidentPanicClip(dweller?: IncidentPanicDweller | null): string | undefined {
  if (!dweller) return undefined
  if (!isMature(dweller)) return 'incidentChildRun'
  return dweller.is_pregnant ? 'incidentPregnantRun' : undefined
}

export function isIncidentPanicClip(clip: string | undefined): boolean {
  return clip === 'incidentChildRun' || clip === 'incidentPregnantRun'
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
