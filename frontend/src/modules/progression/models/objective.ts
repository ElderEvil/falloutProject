/**
 * Objective/Challenge model
 *
 * Represents a challenge or objective for a vault that can be completed
 * for rewards (e.g., "Collect 100 caps", "Train 5 dwellers")
 */
import type { components } from '@/core/types/api.generated'

type ObjectiveRead = components['schemas']['ObjectiveRead']
export type ObjectiveCategory = ObjectiveRead['category']
export type ObjectiveType = NonNullable<ObjectiveRead['objective_type']>

/** Vault-scoped presentation data; progress and rewards come from the API. */
export type Objective = Omit<ObjectiveRead, 'target_amount'> & {
  vault_id: string
  target_amount?: number
  created_at?: string
  completed_at?: string
}

/**
 * Payload for creating a new objective
 */
export interface ObjectiveCreate {
  challenge: string
  total: number
  reward: string
}

/**
 * Payload for updating objective progress
 */
export interface ObjectiveProgressUpdate {
  progress: number
}

const descriptions = new Map([
  ['collect:water', 'Keep the taps running. Every drop helps the vault.'],
  ['collect:food', 'Keep the diner stocked and your residents fed.'],
  ['collect:power', 'Keep the lights on. Your vault runs on reliable power.'],
  ['collect:caps', 'Caps keep the vault moving. Add a little more to the treasury.'],
  ['collect', 'Stock up on supplies. Life underground rewards a prepared Overseer.'],
  ['assign', 'Every resident has a part to play. Give your dwellers a job.'],
  ['assign_correct', 'The right resident in the right room. Put your dwellers’ talents to work.'],
  ['build', 'Make room for a better life underground.'],
  ['train', 'Turn spare time into SPECIAL skills.'],
  ['equip', 'The wasteland doesn’t fight fair. Give your dwellers an edge.'],
  ['explore', 'There’s a whole wasteland beyond that door. Send a dweller out to explore.'],
  ['expedition', 'Send a team beyond the vault door and bring them home.'],
  ['level_up', 'Experience keeps a dweller alive. Help yours grow stronger.'],
  ['reach', 'Build a vault worth calling home.'],
  ['scrap', 'Nothing goes to waste down here. Salvage what you can.'],
])

export function objectiveDescription(objective: Objective): string | null {
  if (objective.description) return objective.description
  if (objective.objective_type === 'assign_correct' && objective.target_entity?.distinct_dwellers)
    return 'The right resident in the right room. Put different dwellers’ talents to work.'
  const resource = objective.target_entity?.resource_type
  return (
    descriptions.get(
      `${objective.objective_type ?? ''}:${typeof resource === 'string' ? resource : ''}`
    ) ??
    descriptions.get(objective.objective_type ?? '') ??
    null
  )
}

/** A starter row kept for its progress links that no longer advances the arc. */
export function isRetiredStarter(objective: Objective): boolean {
  return objective.category === 'starter' && !objective.objective_type
}

/** The guided arc stays on the current step until its reward is claimed. */
export function currentObjective(objectives: Objective[]): Objective | undefined {
  const active = objectives.filter(
    (objective) => !objective.is_completed && !isRetiredStarter(objective)
  )
  return (
    active
      .filter((objective) => objective.category === 'starter')
      .sort((a, b) => (a.sequence ?? Infinity) - (b.sequence ?? Infinity))[0] ??
    active.find((objective) => objective.progress >= objective.total) ??
    active[0]
  )
}

/** A finished objective whose reward the owner has not claimed yet. */
export function isObjectiveClaimable(objective: Objective): boolean {
  return !objective.is_completed && objective.progress >= objective.total
}

export function isOfficeObjective(objective: Objective): boolean {
  return (
    objective.objective_type === 'build' &&
    objective.target_entity?.room_type === 'overseers_office'
  )
}

/** Named rewards use the same single-item format as backend settlement. */
export function objectiveRewardDetails(reward: string) {
  const [rawPrefix, value, itemName] = reward.split(':')
  const prefix = rawPrefix.toLowerCase()
  if ((prefix === 'weapon' || prefix === 'outfit') && value) {
    return {
      kind: 'item' as const,
      name: itemName ?? value,
      itemType: prefix,
      rarity: itemName ? value : 'common',
    }
  }
  if (prefix === 'dweller' && value) return { kind: 'dweller' as const, name: value }
  // Currency rewards show the caps glyph when the reward is caps (matching the
  // navbar metric and REWARD_TYPE_META.caps); anything else keeps the gift glyph.
  const isCaps = reward.toLowerCase().includes('caps')
  return { kind: 'currency' as const, name: reward, icon: isCaps ? 'mdi:coins' : 'mdi:gift' }
}

/** Joined clause list: "a", "a and b", "a, b and c". */
function joinClauses(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function withThousands(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Fixed output order for the resource rewards a claim can grant. */
const RESOURCE_ORDER = ['food', 'water', 'power'] as const

/**
 * Player-facing summary of a batch claim: totals per reward kind instead of one
 * line per objective. Parses the same reward string grammar as the backend.
 */
export function summarizeObjectiveRewards(rewards: string[]): string | null {
  let caps = 0
  let xp = 0
  let lunchboxes = 0
  let petCarriers = 0
  const resources = new Map<string, number>()
  const items: string[] = []
  const dwellers: string[] = []
  const other: string[] = []

  for (const reward of rewards) {
    const text = reward.trim()
    if (text.includes(':')) {
      const segments = text.split(':')
      const kind = segments[0]!.toLowerCase()
      if (kind === 'weapon' || kind === 'outfit') items.push(segments[segments.length - 1]!.trim())
      else if (kind === 'dweller') dwellers.push(segments[segments.length - 1]!.trim())
      else other.push(text)
      continue
    }
    const [rawAmount, ...label] = text.split(/\s+/)
    const amount = Number(rawAmount)
    const noun = label.join(' ').toLowerCase()
    if (!Number.isInteger(amount) || amount <= 0) {
      other.push(text)
      continue
    }
    if (noun === 'caps') caps += amount
    else if (RESOURCE_ORDER.some((kind) => kind === noun)) {
      resources.set(noun, (resources.get(noun) ?? 0) + amount)
    } else if (noun === 'xp' || noun === 'experience') xp += amount
    else if (noun === 'lunchbox' || noun === 'lunchboxes') lunchboxes += amount
    else if (noun === 'pet carrier' || noun === 'pet carriers') petCarriers += amount
    else other.push(text)
  }

  const parts: string[] = []
  if (caps > 0) parts.push(`${withThousands(caps)} caps`)
  for (const kind of RESOURCE_ORDER) {
    const amount = resources.get(kind)
    if (amount) parts.push(`${withThousands(amount)} ${kind}`)
  }
  if (xp > 0) parts.push(`${withThousands(xp)} XP`)
  if (lunchboxes > 0) parts.push(`${lunchboxes} ${lunchboxes === 1 ? 'lunchbox' : 'lunchboxes'}`)
  if (petCarriers > 0)
    parts.push(`${petCarriers} pet ${petCarriers === 1 ? 'carrier' : 'carriers'}`)
  if (items.length > 2) parts.push(`${items.length} items`)
  else parts.push(...items)
  if (dwellers.length === 1) parts.push(`${dwellers[0]} (new dweller)`)
  else if (dwellers.length > 1) parts.push(`${dwellers.length} new dwellers`)
  parts.push(...other)

  return parts.length > 0 ? joinClauses(parts) : null
}

/** Existing game surfaces relevant to each objective, without inventing new routes. */
export function objectiveActionPath(objective: Objective, vaultId: string): string {
  const vault = `/vault/${vaultId}`
  switch (objective.objective_type) {
    case 'train':
      return `${vault}/training`
    case 'expedition':
      return `${vault}/quests`
    case 'explore':
      return `${vault}/exploration`
    case 'scrap':
    case 'equip':
      return `${vault}/storage`
    case 'collect':
      return objective.target_entity?.resource_type === 'caps' ? `${vault}/exploration` : vault
    case 'reach':
      return objective.target_entity?.reach_type === 'dweller_count'
        ? `${vault}/relationships`
        : `${vault}/dwellers`
    case 'assign':
    case 'assign_correct':
    case 'level_up':
      return `${vault}/dwellers`
    default:
      return vault
  }
}
