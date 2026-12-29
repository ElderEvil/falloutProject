import { canDepartToWasteland } from '@/modules/dwellers/models/dweller'
import { isLivingRoom } from '@/modules/rooms/models/room'
import type { Objective } from './objective'

/**
 * Stable teaching IDs. These are the only keys persisted in the per-vault teaching
 * ledger; changing a lesson's wording never changes its ID.
 */
export type LessonId =
  | 'orientation.resources'
  | 'orientation.generator'
  | 'orientation.staffing'
  | 'orientation.housing'
  | 'orientation.weapon'
  | 'orientation.outfit'
  | 'orientation.departure.crew'
  | 'orientation.departure.drag'
  | 'orientation.departure'

/** How a lesson is presented and acknowledged. */
export type LessonKind = 'tap' | 'inspection' | 'objective-explanation'

/** Result of a pure eligibility check. */
export type TeachingEligibility = 'eligible' | 'unknown' | { blocked: string }

export interface SnapshotVault {
  bottle_caps: number
}

export interface SnapshotRoom {
  name: string
  category: string
  base_cost: number
  incremental_cost?: number | null
}

export interface SnapshotBuiltRoom {
  category: string
}

export interface SnapshotDweller {
  id: string
  age_group: string
  status: string
  health: number
}

/**
 * A loaded snapshot the pure eligibility checks read. Eligibility never fetches,
 * queries the DOM, mutates, schedules or claims; it only inspects this snapshot.
 * Absent data must read as `unknown`, never as an empty-but-valid state.
 */
export interface TeachingSnapshot {
  vault: SnapshotVault | null
  buildableRooms: readonly SnapshotRoom[]
  builtRooms: readonly SnapshotBuiltRoom[]
  roomsLoaded: boolean
  dwellers: readonly SnapshotDweller[]
  dwellersLoaded: boolean
  objectives: readonly Objective[]
}

export interface OnboardingLesson {
  id: LessonId
  chapter: number
  kind: LessonKind
  title: string
  body: string
  templateKeys?: readonly string[]
  /** `data-onboarding` anchors on the relevant screen; first present wins. */
  anchors?: string[]
  /** Vault-relative path the action lives on; `''` is the vault home (construction). */
  route?: string
  /** Label for the fallback navigation action when no anchor is on screen. */
  routeLabel?: string
  /** Pure; `eligible` may highlight, `blocked`/`unknown` fall back to navigation. */
  eligibility: (snapshot: TeachingSnapshot) => TeachingEligibility
}

const OBJECTIVE_KEYS = {
  staffing: [
    'starter:assign a dweller correctly#v3',
    'starter:assign a dweller correctly#v2',
    'starter:assign a dweller correctly',
  ],
  housing: [
    'starter:build a living quarters#v3',
    'starter:build a living quarters#v2',
    'starter:build a living quarters',
  ],
  weapon: ['starter:equip a weapon#v3', 'starter:equip a weapon'],
  outfit: ['starter:equip an outfit#v3', 'starter:equip an outfit'],
  departure: ['starter:send a dweller exploring#v3', 'starter:send a dweller exploring'],
} as const

const MATURE_AGE_GROUPS = new Set(['adult', 'elder'])
const AWAY_STATUSES = new Set(['exploring', 'questing'])

const alwaysEligible = (): TeachingEligibility => 'eligible'

const hasObjective = (snapshot: TeachingSnapshot, templateKeys: readonly string[]): boolean =>
  snapshot.objectives.some(
    (objective) => objective.template_key != null && templateKeys.includes(objective.template_key)
  )

const objectiveEligibility =
  (templateKeys: readonly string[]) =>
  (snapshot: TeachingSnapshot): TeachingEligibility =>
    hasObjective(snapshot, templateKeys) ? 'eligible' : 'unknown'

const isMature = (dweller: SnapshotDweller): boolean => MATURE_AGE_GROUPS.has(dweller.age_group)

// Shared with the roster cards that carry the drag-source anchor, so the step the guide
// asks for and the card it highlights agree.
const canDepart = canDepartToWasteland

// Mirrors backend get_room_build_price: catalog cost plus an increment per existing room
// in the same category, so an already-built vault raises the next Living Quarters above base.
const livingQuartersPrice = (snapshot: TeachingSnapshot): number | undefined => {
  const template = snapshot.buildableRooms.find(isLivingRoom)
  if (!template || typeof template.incremental_cost !== 'number') return undefined
  if (!snapshot.roomsLoaded) return undefined
  const category = template.category.trim().toLowerCase()
  const existing = snapshot.builtRooms.filter(
    (room) => room.category.trim().toLowerCase() === category
  ).length
  return template.base_cost + existing * template.incremental_cost
}

const housingEligibility = (snapshot: TeachingSnapshot): TeachingEligibility => {
  if (!hasObjective(snapshot, OBJECTIVE_KEYS.housing)) return 'unknown'
  const price = livingQuartersPrice(snapshot)
  if (price === undefined) return 'unknown'
  const caps = snapshot.vault?.bottle_caps ?? 0
  return caps >= price
    ? 'eligible'
    : { blocked: `Not enough caps for a Living room (need ${price})` }
}

const departureEligibility = (snapshot: TeachingSnapshot): TeachingEligibility => {
  if (!hasObjective(snapshot, OBJECTIVE_KEYS.departure)) return 'unknown'
  if (!snapshot.dwellersLoaded) return 'unknown'
  const mature = snapshot.dwellers.filter(isMature)
  if (mature.length === 0) return { blocked: 'Grow the vault to send an adult out' }
  if (mature.some(canDepart)) return 'eligible'
  if (mature.every((dweller) => AWAY_STATUSES.has(dweller.status))) {
    return { blocked: 'Your dwellers are away; they will return soon' }
  }
  if (mature.some((dweller) => dweller.health <= 0)) {
    return { blocked: 'Treat a wounded dweller before sending them out' }
  }
  return { blocked: 'No dweller is free to explore' }
}

export const ORIENTATION_CHAPTERS = [
  { title: 'Take command', outcome: 'Know what keeps your community running.' },
  { title: 'Welcome someone', outcome: 'More living space makes room for a new resident.' },
  { title: 'Prepare equipment', outcome: 'A deliberate loadout helps your explorer survive.' },
  { title: 'First departure', outcome: 'Keep building while your explorer travels.' },
] as const

/** The authored orientation arc; the only source of teaching order. */
export const ORIENTATION_STEPS: readonly OnboardingLesson[] = [
  {
    id: 'orientation.resources',
    chapter: 0,
    kind: 'tap',
    title: 'Check your reserves',
    body: 'Select Power, Food or Water to see its history. Check the Diner and Water Treatment before sending a worker away.',
    anchors: ['resource-power'],
    eligibility: alwaysEligible,
  },
  {
    id: 'orientation.generator',
    chapter: 0,
    kind: 'tap',
    title: 'Open the Power Generator',
    body: 'Open the generator to see its crew and output. Strength helps these workers produce power; other rooms use different SPECIAL stats. Next, review who is suited to each job.',
    anchors: ['room-power'],
    eligibility: alwaysEligible,
  },
  {
    id: 'orientation.staffing',
    chapter: 0,
    kind: 'inspection',
    title: 'Understand SPECIAL staffing',
    body: 'Open Dwellers and compare a worker’s SPECIAL with their room. Your starting crew is already matched, so there is no need to move anyone just for the guide. Next, make room for a newcomer.',
    templateKeys: OBJECTIVE_KEYS.staffing,
    anchors: ['nav-dwellers'],
    route: 'dwellers',
    routeLabel: 'Open Dwellers',
    eligibility: objectiveEligibility(OBJECTIVE_KEYS.staffing),
  },
  {
    id: 'orientation.housing',
    chapter: 1,
    kind: 'objective-explanation',
    title: 'Build another Living room',
    body: 'Choose Build → Living room. Place it beside your existing Living room to expand it, or build a separate one. Then claim your new dweller here.',
    templateKeys: OBJECTIVE_KEYS.housing,
    anchors: ['build-living-room', 'build'],
    route: '',
    routeLabel: 'Open Vault',
    eligibility: housingEligibility,
  },
  {
    id: 'orientation.weapon',
    chapter: 2,
    kind: 'objective-explanation',
    title: 'Arm your explorer',
    body: 'On a healthy adult’s profile, open Equipment and choose a weapon. Compare damage and the SPECIAL stat each weapon uses.',
    templateKeys: OBJECTIVE_KEYS.weapon,
    anchors: ['dweller-weapon', 'dweller-equipment-tab', 'nav-dwellers'],
    route: 'dwellers',
    routeLabel: 'Open Dwellers',
    eligibility: objectiveEligibility(OBJECTIVE_KEYS.weapon),
  },
  {
    id: 'orientation.outfit',
    chapter: 2,
    kind: 'objective-explanation',
    title: 'Dress for the wasteland',
    body: 'In Equipment, select Outfit. Wasteland gear boosts Endurance. You can also choose another outfit for its SPECIAL bonuses.',
    templateKeys: OBJECTIVE_KEYS.outfit,
    anchors: ['dweller-outfit', 'dweller-equipment-tab', 'nav-dwellers'],
    route: 'dwellers',
    routeLabel: 'Open Dwellers',
    eligibility: objectiveEligibility(OBJECTIVE_KEYS.outfit),
  },
  {
    id: 'orientation.departure.crew',
    chapter: 3,
    kind: 'tap',
    title: 'Pick your explorer',
    body: 'Select Wasteland on your equipped adult’s profile, or find them at the vault door using the waiting badge. Sending a room worker reduces production.',
    templateKeys: OBJECTIVE_KEYS.departure,
    anchors: ['dweller-drag-source', 'dweller-departure'],
    route: '',
    routeLabel: 'Open Vault',
    eligibility: departureEligibility,
  },
  {
    id: 'orientation.departure.drag',
    chapter: 3,
    kind: 'tap',
    title: 'Drag them to The Wasteland',
    body: 'Drag your explorer to the dashed “The Wasteland” panel above the rooms. Drop when it says “Release to send!” or use Wasteland on their profile. Check supplies and heading before departure.',
    templateKeys: OBJECTIVE_KEYS.departure,
    anchors: ['wasteland', 'dweller-departure'],
    route: '',
    routeLabel: 'Open Vault',
    eligibility: departureEligibility,
  },
  {
    id: 'orientation.departure',
    chapter: 3,
    kind: 'objective-explanation',
    title: 'Send a dweller exploring',
    body: 'Sending a worker leaves their production room short, so choose someone whose room can spare them for the run; the guide will suggest something useful to do while they are away.',
    templateKeys: OBJECTIVE_KEYS.departure,
    anchors: ['wasteland', 'dweller-departure'],
    route: '',
    routeLabel: 'Open Vault',
    eligibility: departureEligibility,
  },
]
