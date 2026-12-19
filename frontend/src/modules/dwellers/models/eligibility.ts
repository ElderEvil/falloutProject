import {
  ADULT_AGE_GROUPS,
  UNAVAILABLE_STATUSES,
  isMature,
  canDepartToWasteland,
  passesAsHuman,
  type DwellerShort,
  type SpecialKey,
} from './dweller'

/**
 * One place that answers "who may go here", for every surface that offers a dweller.
 *
 * The rules were copied per screen — each with its own idea of "available" and none of
 * them able to say why a name was missing. This layer keeps the rules and the copy
 * together: a picker that cannot explain an exclusion is a bug here, not there.
 */
export type RosterFeature =
  | 'quest-party'
  | 'room-worker'
  | 'room-apprentice'
  /** May be posted to some room at all: present, and not already posted somewhere. */
  | 'roster-assignment'
  /** May be moved into a room from wherever they are now — an existing post is no bar. */
  | 'room-move'
  | 'overseer'
  | 'departure'
  /** Barbershop worker: mature and not dead — away statuses are allowed. */
  | 'barbershop-barber'
  /** Barbershop customer: as the barber, and must pass as human. */
  | 'barbershop-client'
  /** Raid party roster, matching `canDepartToWasteland`. */
  | 'raid-party'
  /** Combat zone contender: mature, idle or working. */
  | 'combat-zone'
  /** Chat exploration command: the card and toast gate only on maturity. */
  | 'chat-command'

export interface RosterContext {
  feature: RosterFeature
  /**
   * How many the target can hold in total. Selections already made consume it, so a
   * full party leaves every unselected dweller blocked.
   */
  slots?: number
  /** Ids already chosen: never blocked by capacity. */
  selected?: readonly string[]
  /** Slots already taken by someone outside this roster (a staffed room, say). */
  occupied?: number
  /** SPECIAL stat the target values, used to rank the candidates. */
  preference?: SpecialKey | null
  /**
   * A server-side answer when the feature has one (quest eligibility). A dweller outside
   * it is not offered and is not explained: no screen ever had copy for that exclusion, and
   * inventing some here would change what the player reads.
   */
  eligibleIds?: readonly string[]
}

export interface BlockedDweller {
  dweller: DwellerShort
  /** Why this name cannot be offered. Shown verbatim by the picker. */
  reason: string
}

export interface RosterResult {
  candidates: DwellerShort[]
  blocked: BlockedDweller[]
}

/** Where a dweller is, in the words the roster already uses. */
const AWAY_REASONS: Record<string, string> = {
  dead: 'Dead',
  questing: 'On a quest',
  exploring: 'In the wasteland',
  fighting: 'In the ring',
  raiding: 'On a raid',
  training: 'In training',
}

const FULL_REASONS: Record<RosterFeature, string> = {
  'quest-party': 'Party is full',
  'room-worker': 'Room is full',
  'room-apprentice': 'Apprentice slot taken',
  'roster-assignment': 'No free slot',
  'room-move': 'Room is full',
  overseer: 'The chair is taken',
  departure: 'No free slot',
  'barbershop-barber': 'Barber chair is taken',
  'barbershop-client': 'No free slot',
  'raid-party': 'Party is full',
  'combat-zone': 'No free slot',
  'chat-command': 'No free slot',
}

const name = (dweller: DwellerShort) =>
  `${dweller.first_name} ${dweller.last_name}`.trim().toLowerCase()

/** The fields a rule actually reads, so a full `Dweller` can be tested without a cast. */
export type RosterSubject = Pick<
  DwellerShort,
  'status' | 'age_group' | 'health' | 'room_id' | 'visual_attributes'
>

function awayReason(dweller: RosterSubject): string | null {
  if (dweller.status === 'dead') return 'Dead'
  if (UNAVAILABLE_STATUSES.has(dweller.status) || dweller.status === 'training') {
    return AWAY_REASONS[dweller.status] ?? 'Away from the vault'
  }
  return null
}

/** The single per-dweller rule table. Returns the blocking reason, or null when eligible. */
export function exclusionReason(dweller: RosterSubject, feature: RosterFeature): string | null {
  const away = awayReason(dweller)

  switch (feature) {
    case 'quest-party':
      // A party may take anyone on the floor: idle, working or socializing.
      return away

    case 'roster-assignment':
      // The tray and the drag sources: children belong here too, since a child posted to a
      // production room takes its apprentice slot.
      if (away) return away
      return dweller.room_id ? 'Already posted to a room' : null

    case 'room-move':
      // Moving from one room to another: where they are now is irrelevant, only their state.
      return away

    case 'room-worker':
    case 'room-apprentice': {
      if (away) return away
      if (dweller.room_id) return 'Already posted to a room'
      const mature = isMature(dweller)
      if (feature === 'room-worker' && !mature) return 'Children cannot work a room'
      if (feature === 'room-apprentice' && mature) return 'Only children can apprentice'
      return null
    }

    case 'overseer':
      if (away) return away
      return isMature(dweller) ? null : 'Only adults can hold the chair'

    case 'departure': {
      if (!ADULT_AGE_GROUPS.has(dweller.age_group)) return 'Children cannot leave the vault'
      if (away) return away
      return dweller.health > 0 ? null : 'Too badly hurt to travel'
    }

    case 'barbershop-barber':
      if (dweller.status === 'dead') return 'Dead'
      return isMature(dweller) ? null : 'Only adults can be a barber'

    case 'barbershop-client':
      if (dweller.status === 'dead') return 'Dead'
      if (!isMature(dweller)) return 'Only adults can be a customer'
      return passesAsHuman(dweller) ? null : 'Only humans can be a customer'

    case 'raid-party':
      // canDepartToWasteland owns the rule; this only explains a refusal.
      if (canDepartToWasteland(dweller)) return null
      if (!ADULT_AGE_GROUPS.has(dweller.age_group)) return 'Children cannot leave the vault'
      if (UNAVAILABLE_STATUSES.has(dweller.status)) {
        return AWAY_REASONS[dweller.status] ?? 'Away from the vault'
      }
      return 'Too badly hurt to travel'

    case 'combat-zone':
      if (away) return away
      if (!isMature(dweller)) return 'Only adults can fight'
      return dweller.status === 'idle' || dweller.status === 'working' ? null : 'Not ready to fight'

    case 'chat-command':
      return isMature(dweller) ? null : 'Too young for the wasteland'
  }
}

/** Rank: on the floor first, then socializing, working, and everyone else. */
function statusRank(status: string): number {
  if (status === 'idle') return 0
  if (status === 'resting') return 1
  if (status === 'working') return 2
  return 3
}

/**
 * Split a roster into what can be offered and what cannot, each exclusion carrying its
 * reason. Pure: callers pass the roster they already hold, no stores and no HTTP.
 */
export function eligibleDwellers(
  roster: readonly DwellerShort[],
  context: RosterContext
): RosterResult {
  const selected = new Set(context.selected ?? [])
  const cleared = context.eligibleIds ? new Set(context.eligibleIds) : null
  const preference = context.preference ?? null
  const taken = selected.size + (context.occupied ?? 0)
  const outOfSlots = context.slots !== undefined && context.slots - taken <= 0

  const candidates: DwellerShort[] = []
  const blocked: BlockedDweller[] = []

  for (const dweller of roster) {
    // The server's clearance is checked first: a name it did not clear never had a row,
    // selected or not. The slots above the list keep a committed pick removable.
    if (cleared && !cleared.has(dweller.id)) continue

    // A committed pick stays offered whatever happens to it next: hiding it would leave the
    // player unable to take it back out.
    if (selected.has(dweller.id)) {
      candidates.push(dweller)
      continue
    }

    const reason =
      exclusionReason(dweller, context.feature) ??
      (outOfSlots ? FULL_REASONS[context.feature] : null)

    if (reason) blocked.push({ dweller, reason })
    else candidates.push(dweller)
  }

  candidates.sort((a, b) => {
    const rank = statusRank(a.status) - statusRank(b.status)
    if (rank !== 0) return rank
    if (preference) {
      const fit = (b[preference] ?? 0) - (a[preference] ?? 0)
      if (fit !== 0) return fit
    }
    const level = (b.level ?? 1) - (a.level ?? 1)
    if (level !== 0) return level
    return name(a).localeCompare(name(b))
  })

  blocked.sort((a, b) => name(a.dweller).localeCompare(name(b.dweller)))

  return { candidates, blocked }
}
