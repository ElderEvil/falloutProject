import type { RelationshipType, TensionTier } from './relationship'

/** The two rulings the backend catalog offers. */
export type PetitionOptionKey = 'separate' | 'reconcile'

export interface PetitionOption {
  key: PetitionOptionKey
  label: string
  detail: string
  cost_caps: number
}

/** One tension pair the board will hear; the backend ranks and truncates the list. */
export interface PetitionCase {
  relationship_id: string
  requester_id: string
  subject_id: string
  tier: TensionTier
  quote: string
  options: PetitionOption[]
  /** Ticks this case has sat unruled; the server owns the count. */
  neglected_ticks: number
}

/** Who holds the chair, and the authority that sets the board's capacity. */
export interface Overseer {
  dweller_id: string
  name: string
  authority: number
}

/** The board envelope: capacity, the seat, and the cases that fit on it. */
export interface PetitionBoard {
  capacity: number
  /** Ticks an unruled case may sit before affinity starts falling. */
  grace_ticks: number
  /** Whether an ignored case actually loses affinity; the counter climbs even when it does not. */
  souring_decays_affinity: boolean
  overseer: Overseer | null
  cases: PetitionCase[]
}

export interface PetitionRuling {
  option_key: PetitionOptionKey
  caps_spent: number
  /** Affinity after the ruling, not the delta. */
  affinity: number
  relationship_type: RelationshipType
}

/** Cost chip copy; the backend prices each option so the UI never re-derives it. */
export function petitionCostLabel(costCaps: number): string {
  return costCaps === 0 ? 'FREE' : `${costCaps} caps`
}

/** `1 case` / `2 cases`, so every board string pluralises the same way. */
export function caseCountLabel(capacity: number): string {
  return `${capacity} ${capacity === 1 ? 'case' : 'cases'}`
}

/** Past the grace the pair is losing affinity, so the line takes the warning tone. */
export function neglectSouring(
  ticks: number,
  graceTicks: number,
  decaysAffinity: boolean
): boolean {
  return decaysAffinity && ticks > graceTicks
}

/** Silent at 0, a tick count inside the grace, then the warning copy once the grace is spent. */
export function neglectLabel(
  ticks: number,
  graceTicks: number,
  decaysAffinity: boolean
): string | null {
  if (ticks < 1) return null
  if (neglectSouring(ticks, graceTicks, decaysAffinity)) return 'Souring — affinity is falling'
  return `Ignored ${ticks} ${ticks === 1 ? 'tick' : 'ticks'}`
}

/** The oversight line: `OVERSIGHT · vacant · 1 case` or `… · NAME · authority 9 · 2 cases`. */
export function oversightLabel(board: PetitionBoard): string {
  const count = caseCountLabel(board.capacity)
  if (!board.overseer) return `OVERSIGHT · vacant · ${count}`
  return `OVERSIGHT · ${board.overseer.name} · authority ${board.overseer.authority} · ${count}`
}
