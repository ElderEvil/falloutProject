import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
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

/** One candidate's count in Vault 99's last election. */
export interface ElectionTally {
  dweller_id: string
  name: string
  votes: number
}

/** Vault 99's election clock and last result; both times stay null until the Office stands. */
export interface OverseerElection {
  held_at: string | null
  next_election_at: string | null
  voters: number
  tally: ElectionTally[]
}

/** Vault 66's last assembly session; times stay null until the first petition is ruled. */
export interface AssemblySession {
  held_at: string | null
  next_session_at: string | null
  voters: number
  ruling: PetitionOptionKey | null
  /** The two parties, e.g. `Ada Vance and Bea Cole`. */
  case: string | null
  separate: number
  reconcile: number
  /** The vote was to reconcile, but the vault could not pay, so the pair was separated. */
  unaffordable: boolean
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
  /** Set only in Vault 99: the residents elect the Overseer, so the player cannot seat or recall. */
  election?: OverseerElection | null
  /** Set only in Vault 66: no Overseer; the residents' assembly rules the worst case each day. */
  assembly?: AssemblySession | null
}

/** Vault 66 and Vault 99 choose their own government, so the player never seats or recalls anyone. */
export function selfGoverned(board: PetitionBoard | null | undefined): boolean {
  return Boolean(board?.election || board?.assembly)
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
  if (board.assembly) return `OVERSIGHT · assembly · ${count}`
  if (!board.overseer) return `OVERSIGHT · vacant · ${count}`
  const standing = board.election ? 'elected' : `authority ${board.overseer.authority}`
  return `OVERSIGHT · ${board.overseer.name} · ${standing} · ${count}`
}

/** `Next election in 5h 12m`, or why there is no clock yet. */
export function electionClockLabel(election: OverseerElection, nowMs: number): string {
  if (!election.next_election_at) return 'First election once the Overseer’s Office stands'
  const seconds = computeRemainingSeconds(election.next_election_at, nowMs)
  return seconds > 0
    ? `Next election in ${formatDuration(seconds, { omitZeroHours: true })}`
    : 'Votes are being counted'
}

/** `Last vote: Ada 4 · Bea 2 · 7 voters`, or null before the first ballot. */
export function electionTallyLabel(election: OverseerElection): string | null {
  if (!election.held_at) return null
  const standings = election.tally.map((row) => `${row.name} ${row.votes}`).join(' · ')
  const voters = `${election.voters} ${election.voters === 1 ? 'voter' : 'voters'}`
  return standings ? `Last vote: ${standings} · ${voters}` : `Last vote: ${voters}`
}

/** `Next assembly in 5h 12m`, or when it will meet. */
export function assemblyClockLabel(assembly: AssemblySession, nowMs: number): string {
  const seconds = assembly.next_session_at
    ? computeRemainingSeconds(assembly.next_session_at, nowMs)
    : 0
  return seconds > 0
    ? `Next assembly in ${formatDuration(seconds, { omitZeroHours: true })}`
    : 'The assembly meets when a petition is open'
}

/** `Last session: separated Ada and Bea, 3–2 · 5 voters`, or null before the first ruling. */
export function assemblyRecordLabel(assembly: AssemblySession): string | null {
  if (!assembly.held_at || !assembly.case) return null
  const voters = `${assembly.voters} ${assembly.voters === 1 ? 'voter' : 'voters'}`
  if (assembly.unaffordable) {
    return `Last session: voted ${assembly.reconcile}–${assembly.separate} to reconcile ${assembly.case}, but the vault could not pay, so they were separated · ${voters}`
  }
  const [verb, won, lost] =
    assembly.ruling === 'reconcile'
      ? ['reconciled', assembly.reconcile, assembly.separate]
      : ['separated', assembly.separate, assembly.reconcile]
  return `Last session: ${verb} ${assembly.case}, ${won}–${lost} · ${voters}`
}
