import type { Expression } from '@fallout/rigby2d/renderer'
import {
  getHappinessLevel,
  getHealthPercentage,
  isMature,
  isSeverelyIrradiated,
  NEEDS_CARE_HEALTH_PERCENT,
  type DwellerShort,
} from './dweller'
import roomWorkClipData from './roomWorkClips.json'

// Dwellers never sneer or scowl: the angry and smirk faces belong to raiders (`raiderRig`).
const SAVED_EXPRESSION_FACES: Readonly<Record<string, Expression>> = {
  neutral: 'normal',
  stoic: 'normal',
  smiling: 'smile',
  laughing: 'laugh',
  proud: 'smile',
  heroic: 'smile',
  mischievous: 'smile',
  flirty: 'smile',
  angry: 'normal',
  frustrated: 'sad',
  determined: 'normal',
  skeptical: 'skeptical',
  suspicious: 'skeptical',
  sad: 'sad',
  terrified: 'fear',
  shocked: 'fear',
  confused: 'skeptical',
  awkward: 'sad',
}

/** Map the persisted appearance expression onto the nearest authored rig face. */
export function faceForExpression(expression?: string | null): Expression | undefined {
  const key = expression?.trim().toLowerCase()
  return key ? SAVED_EXPRESSION_FACES[key] : undefined
}

export function faceFor(
  clip: string,
  happiness?: number,
  defending = false,
  savedExpression?: string | null,
  irradiated = false
): Expression {
  const saved = faceForExpression(savedExpression)
  if (clip.startsWith('death')) return 'dead'
  if (clip === 'cower' || isIncidentPanicClip(clip) || clip.startsWith('hit')) return 'fear'
  if (clip === 'victory') return 'smile'
  if (['awkward', 'defeat', 'incidentExtinguish', 'extinguish'].includes(clip)) return 'sad'
  if (clip.startsWith('attack') || ['glare', 'argue', 'guard', 'kick'].includes(clip))
    return 'normal'
  if (defending || clip.startsWith('incident')) return 'normal'
  if (clip === 'laugh' || clip === 'kiss') return clip
  if (['dance', 'glance', 'levelUp', 'walkHappy'].includes(clip) || clip.startsWith('nuka'))
    return 'smile'
  if (clip === 'walkPoisoned') return 'sick'
  if (
    ['walkCrippled', 'walkConcussed', 'walkUnhappy', 'walkEvict', 'runEvict', 'idleEvict'].includes(
      clip
    )
  )
    return 'sad'
  if (irradiated) return 'sick'
  if (saved) return saved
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

export type LocomotionClip =
  | 'walk'
  | 'walkHappy'
  | 'walkUnhappy'
  | 'walkPoisoned'
  | 'walkCrippled'
  | 'walkConcussed'

/** Below this share of health a limp turns into a stagger. */
const STAGGER_HEALTH_PERCENT = 25

/** `data-ambient` of a dweller whose request to leave the vault is still open. */
export const LEAVING = 'leaving'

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
  if (state.health != null && state.maxHealth) {
    const health = getHealthPercentage({
      health: state.health,
      max_health: state.maxHealth,
      radiation: state.radiation ?? 0,
    })
    if (health < STAGGER_HEALTH_PERCENT) return 'walkConcussed'
    if (health < NEEDS_CARE_HEALTH_PERCENT) return 'walkCrippled'
  }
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
  roomName?: string,
  room?: RoomWorkClipOptions
) {
  const walking = canWalk && ((phase >= 0.1 && phase < 0.3) || (phase >= 0.7 && phase < 0.9))
  // Someone who asked to leave has downed tools and waits for an answer.
  if (ambient === LEAVING) return walking ? 'walkEvict' : 'idleEvict'
  if (walking) return locomotionClip(state)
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
      if (ambient === 'romance') return !speaking ? 'glance' : cycle % 3 === 2 ? 'kiss' : 'talk'
      if (ambient === 'bonding' || cycle % 4 === 2) return speaking ? 'talk' : 'laugh'
      return speaking ? 'talk' : 'idle'
    }
    case 'rest':
      return cycle % 2 ? 'stretch' : 'idle'
    case 'power':
      return roomName
        ? roomWorkClip(roomName, cycle % 2 ? 'work' : 'workLever', room)
        : cycle % 2
          ? 'work'
          : 'workLever'
  }
  const fallback = workDefaults[activity]
  if (!fallback) return 'idle'
  return roomName ? roomWorkClip(roomName, fallback, room) : fallback
}

export interface RoomWorkClipOptions {
  tier?: number
  /** Room footprint size in grid units (3, 6 or 9). */
  size?: number | null
  /** Zero-based worker slot in the room's ordered occupancy. */
  slot?: number
}

type RoomWorkClipTable = Record<string, Record<string, Record<string, string[]>>>
const roomClipTable = (roomWorkClipData as { rooms: RoomWorkClipTable }).rooms
const ROOM_ALIASES: Record<string, string> = { storage: 'storage room' }
// BuildingGun travels between stations and reaches behind the fixed room slot. The others
// need a machine, rope, bar or barber chair that the room art does not have, so they would float.
const ROOM_CLIP_OVERRIDES: Record<string, string> = {
  workBuildingGun: 'workInventory',
  workLegMachine: 'workHammerCurls',
  workBicycle: 'workTreadmill',
  workStair: 'workTreadmill',
  workRope: 'workHammerCurls',
  workBar: 'workHammerCurls',
  // These cross the room or lean on a bar, so the dweller would leave the slot or hang in the air.
  workEasel: 'workBoxing',
  workBowling: 'workPingPong',
  workDrunk: 'workDrinking',
  workBarberFace: 'workFactoryMend',
  workBarberHaircut: 'workFactoryMend',
}

function nearestKey(keys: number[], wanted: number) {
  return keys.reduce((best, key) => (Math.abs(key - wanted) < Math.abs(best - wanted) ? key : best))
}

function roomWorkClips(roomName: string, options: RoomWorkClipOptions) {
  const name = roomName.trim().toLowerCase()
  const room = roomClipTable[ROOM_ALIASES[name] ?? name]
  if (!room) return undefined
  const sections = Math.min(3, Math.max(1, Math.ceil((options.size ?? 3) / 3)))
  const sectionKey = String(
    nearestKey(
      Object.keys(room)
        .map(Number)
        .sort((a, b) => a - b),
      sections
    )
  )
  const tiers = room[sectionKey]
  if (!tiers) return undefined
  const tier = Math.min(3, Math.max(1, Math.round(options.tier ?? 1)))
  const tierKey = String(
    nearestKey(
      Object.keys(tiers)
        .map(Number)
        .sort((a, b) => a - b),
      tier
    )
  )
  return tiers[tierKey]
}

/** Pick the room's APK work clip for the room tier, footprint and worker slot. */
export function roomWorkClip(
  roomName: string,
  fallback = 'idle',
  options: RoomWorkClipOptions = {}
): string {
  const clips = roomWorkClips(roomName, options)
  if (!clips?.length) return fallback
  const slot = Math.max(0, Math.floor(options.slot ?? 0))
  const clip = clips[slot % clips.length]
  return ROOM_CLIP_OVERRIDES[clip] ?? clip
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
