import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
import type { components } from '@/core/types/api.generated'

export type RadioContact = components['schemas']['RadioContact']
export type RadioCode = components['schemas']['RadioCode']
export type Holotape = components['schemas']['HolotapeRead']
export type EnvoySignal = components['schemas']['EnvoySignalRead']
export type EnvoyFiling = components['schemas']['EnvoyFilingRead']
export type EnvoyRelation = components['schemas']['EnvoyRelationRead']
export type RaidDefence = components['schemas']['RaidDefenceRead']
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

/** One line of a stored raid fight: a hit, the loot hand-off, or the outcome. */
export type RaidJournalEntry = components['schemas']['RaidJournalEntry']

/** The server's loot terms, so no sheet or list invents a number or an item name. */
export interface RaidLootTerms {
  pct: number
  min: number
  max: number
  itemName: string
  baseXp: number
  winXp: number
}

export function raidLootTerms(config: EnvoyConfig | null | undefined): RaidLootTerms | null {
  if (!config) return null
  return {
    pct: config.raid_loot_pct,
    min: config.raid_loot_min,
    max: config.raid_loot_max,
    itemName: config.raid_item_name,
    baseXp: config.raid_base_xp,
    winXp: config.raid_win_xp,
  }
}

export function raidXpTerms(baseXp: number, winXp: number): string {
  return `When guards fight another overseer’s party, each survivor earns ${baseXp} XP on a loss or ${winXp} XP on a win.`
}

export function raidCountdown(raid: Raid, now: number): string {
  const seconds = computeRemainingSeconds(raid.resolves_at, now)
  if (!seconds) return raid.incoming ? 'Arriving now' : 'Returning now'
  return `${raid.incoming ? 'Arrives' : 'Returns'} in ${formatDuration(seconds, { includeSeconds: true })}`
}

/** "100 caps · Scrap Metal (Ada)" — what a settled raid brought back, whichever side reads it. */
export function raidLootLabel(raid: Raid): string {
  const parts: string[] = []
  if (raid.loot_caps > 0) parts.push(`${raid.loot_caps} caps${raid.incoming ? ' taken' : ''}`)
  if (raid.loot_item)
    parts.push(raid.loot_carrier ? `${raid.loot_item} (${raid.loot_carrier})` : raid.loot_item)
  if (raid.xp_per_survivor > 0) parts.push(`+${raid.xp_per_survivor} XP per survivor`)
  return parts.join(' · ')
}

// Reports contain names for the viewer's side only, without IDs to match them to combatants.
export function raidResultLabel(raid: Raid, lethal: boolean | null = null): string {
  const parts = [raidLootLabel(raid)].filter(Boolean)
  if (raid.casualties.length) {
    const label = lethal === null ? 'Casualties' : lethal ? 'Lost' : 'Wounded'
    parts.push(`${label}: ${raid.casualties.join(', ')}`)
  }
  return parts.length ? parts.join(' · ') : 'No losses'
}

export type RaidRecon = components['schemas']['RaidReconRead']

export type GuardReport =
  | { state: 'checking' }
  | { state: 'ready'; estimate: string }
  | { state: 'unavailable'; reason: string }

export function guardEstimate(report: RaidRecon): string {
  const { band, min_power: low, max_power_exclusive: high } = report
  if (band === 'unguarded') return 'No guards detected'
  if (low == null) return `Light · under ${high} power`
  if (high == null) return `Elite · ${low}+ power`
  return `${band === 'strong' ? 'Strong' : 'Steady'} · ${low} to under ${high} power`
}

export function canSendTape(signal: EnvoySignal): boolean {
  return ['CONTACT', 'ACCORD', 'COMPACT'].includes(signal.status)
}
