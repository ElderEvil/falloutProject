import type { RelationshipType, TensionTier } from './relationship'

/** The two rulings the backend catalog offers. */
export type PetitionOptionKey = 'separate' | 'reconcile'

export interface PetitionOption {
  key: PetitionOptionKey
  label: string
  detail: string
  cost_caps: number
}

/** The worst eligible tension pair, derived on read; null means nothing is open. */
export interface PetitionCase {
  relationship_id: string
  requester_id: string
  subject_id: string
  tier: TensionTier
  quote: string
  options: PetitionOption[]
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
