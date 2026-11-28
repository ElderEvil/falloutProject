import type { components } from '@/core/types/api.generated'

export type EnvoySignal = components['schemas']['EnvoySignalRead']
export type EnvoyFiling = components['schemas']['EnvoyFilingRead']
export type EnvoyRelation = components['schemas']['EnvoyRelationRead']
export type EnvoyConfig = components['schemas']['EnvoyConfigRead']
/** One war raid as this vault sees it. */
export type Raid = components['schemas']['RaidRead']
export type RaidStatus = components['schemas']['RaidStatus']
export type DiplomaticFilingKind = components['schemas']['DiplomaticFilingKind']
export type DiplomaticFilingStatus = components['schemas']['DiplomaticFilingStatus']
export type VaultRelationStatus = components['schemas']['VaultRelationStatus']

/** The three rungs a filing can offer; HAIL and the 2b kinds are not treaties. */
export type TreatyKind = 'ACCORD' | 'COMPACT' | 'CEASEFIRE'

const TREATY_KINDS: readonly TreatyKind[] = ['ACCORD', 'COMPACT', 'CEASEFIRE']

export function isTreatyKind(kind: DiplomaticFilingKind): kind is TreatyKind {
  return (TREATY_KINDS as readonly string[]).includes(kind)
}

/** Server ladder eligibility: ACCORD from CONTACT/truce, COMPACT from ACCORD, CEASEFIRE from WAR. */
export function proposedTreaty(status: VaultRelationStatus): TreatyKind | null {
  if (status === 'CONTACT' || status === 'CEASEFIRE') return 'ACCORD'
  if (status === 'ACCORD') return 'COMPACT'
  if (status === 'WAR') return 'CEASEFIRE'
  return null
}

/** A declaration is legal once met; UNMET and the already-at-war pair have nothing to declare. */
export function canDeclareWar(status: VaultRelationStatus): boolean {
  return status !== 'UNMET' && status !== 'WAR'
}
