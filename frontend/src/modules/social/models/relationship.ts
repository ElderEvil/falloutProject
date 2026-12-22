/**
 * TypeScript models for dweller relationships
 */

import type { components } from '@/core/types/api.generated'

export type RelationshipType =
  | 'acquaintance'
  | 'friend'
  | 'romantic'
  | 'partner'
  | 'MARRIED'
  | 'rival'
  | 'ex'

export const PARTNER_LINKED_RELATIONSHIP_TYPES: readonly RelationshipType[] = ['partner', 'MARRIED']

export const COMMITTED_RELATIONSHIP_TYPES: readonly RelationshipType[] = [
  ...PARTNER_LINKED_RELATIONSHIP_TYPES,
  'romantic',
]

export type RelationshipVariant =
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'default'
  | 'primary'
  | 'secondary'
  | 'outline'

export const RELATIONSHIP_TYPE_VARIANT: Record<RelationshipType, RelationshipVariant> = {
  acquaintance: 'outline',
  friend: 'success',
  romantic: 'warning',
  partner: 'info',
  MARRIED: 'primary',
  rival: 'danger',
  ex: 'default',
}

export const RELATIONSHIP_TYPE_LABEL: Record<RelationshipType, string> = {
  acquaintance: 'Acquaintance',
  friend: 'Friend',
  romantic: 'Romantic',
  partner: 'Partner',
  MARRIED: 'Married',
  rival: 'Rival',
  ex: 'Ex',
}

export function isRelationshipType(
  type: RelationshipType,
  types: readonly RelationshipType[]
): boolean {
  return types.includes(type)
}

/** Affinity bands the backend derives on read; a pair in one is a tension. */
export type TensionTier = 'friction' | 'rivalry' | 'feud'

export const TENSION_TIER_LABEL: Record<TensionTier, string> = {
  friction: 'Friction',
  rivalry: 'Rivalry',
  feud: 'Feud',
}

/** Triage order: a feud outranks a rivalry, which outranks friction. */
export const TENSION_TIER_RANK: Record<TensionTier, number> = {
  feud: 3,
  rivalry: 2,
  friction: 1,
}

export interface Relationship {
  id: string
  dweller_1_id: string
  dweller_2_id: string
  relationship_type: RelationshipType
  affinity: number // -100-100; negative is rivalry
  bond_change_per_tick?: number
  bond_tick_seconds?: number
  conception_potential?: 'possible' | 'race' | 'age' | 'gender'
  same_race?: boolean
  average_charisma?: number
  can_make_partners?: boolean
  discomfort_severity?: 'mild' | 'moderate' | 'strong'
  discomfort_source?: 'feral' | 'mutant' | 'behemoth' | 'synth_gen_1' | 'synth_gen_2'
  tension_tier?: TensionTier | null
  tension_next_at?: number | null
  shares_room?: boolean
  in_living_quarters?: boolean
  social_blocker?: string | null
  /** What the tick names the pair doing in its shared room; null when apart or idle. */
  ambient_kind?: components['schemas']['VaultRelationshipRead']['ambient_kind']
  /** What the pair was last seen doing, and when; null when they have never interacted. */
  ambient_last_kind?: components['schemas']['VaultRelationshipRead']['ambient_last_kind']
  ambient_last_at?: components['schemas']['VaultRelationshipRead']['ambient_last_at']
  /** An LLM-voiced line for the pair's latest transition; null until one lands. */
  ambient_line?: components['schemas']['VaultRelationshipRead']['ambient_line']
  created_at?: string
  updated_at?: string
}

/** Whether the pair currently sits in a tension band (the Tensions tab predicate). */
export function hasTension(relationship: Relationship): boolean {
  return relationship.tension_tier != null
}

/** Tensions board order: worst tier first, then the lowest affinity. */
export function compareTensions(a: Relationship, b: Relationship): number {
  const rank = (relationship: Relationship) =>
    relationship.tension_tier ? TENSION_TIER_RANK[relationship.tension_tier] : 0
  return rank(b) - rank(a) || a.affinity - b.affinity
}

export interface CompatibilityScore {
  dweller_1_id: string
  dweller_2_id: string
  score: number // 0.0 - 1.0
  special_score: number
  happiness_score: number
  level_score: number
  proximity_score: number
}
export interface RelationshipCreate {
  dweller_1_id: string
  dweller_2_id: string
}

export function affinityAfterBreakup(affinity: number) {
  return Math.max(0, affinity - 30)
}
