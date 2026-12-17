import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
import type { components } from '@/core/types/api.generated'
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

/** Vault 99's election and Vault 66's assembly session, as the board serves them. */
export type OverseerElection = components['schemas']['OverseerElectionRead']
export type AssemblySession = components['schemas']['AssemblySessionRead']

/** The board envelope: capacity, the seat, and the cases that fit on it. */
export interface PetitionBoard {
  capacity: number
  /** Ticks an unruled case may sit before affinity starts falling. */
  grace_ticks: number
  /** Whether an ignored case actually loses affinity; the counter climbs even when it does not. */
  souring_decays_affinity: boolean
  overseer: Overseer | null
  cases: PetitionCase[]
  election?: OverseerElection | null
  assembly?: AssemblySession | null
}

/** Vaults 66 and 99 govern themselves, so the player never seats or recalls anyone. */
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

/** The self-governed header's clock and last-vote lines, or null for an appointed seat. */
export function governanceLines(
  board: PetitionBoard,
  nowMs: number
): { clock: string; record: string | null } | null {
  const { election, assembly } = board
  const vote = election ?? assembly
  if (!vote) return null
  const next = election ? election.next_election_at : assembly?.next_session_at
  const seconds = next ? computeRemainingSeconds(next, nowMs) : 0
  const wait = formatDuration(seconds, { omitZeroHours: true })
  const voters = `${vote.voters} ${vote.voters === 1 ? 'voter' : 'voters'}`
  if (election) {
    const idle = next
      ? 'Votes are being counted'
      : 'First election once the Overseer’s Office stands'
    const standings = (election.tally ?? []).map((row) => `${row.name} ${row.votes}`)
    return {
      clock: `Residents elect the Overseer · ${seconds > 0 ? `Next election in ${wait}` : idle}`,
      record: election.held_at ? `Last vote: ${[...standings, voters].join(' · ')}` : null,
    }
  }
  const { case: parties, ruling, reconcile, separate, unaffordable } = assembly!
  const [won, lost] = ruling === 'reconcile' ? [reconcile, separate] : [separate, reconcile]
  const outcome = unaffordable
    ? `separated ${parties}, the vault could not pay to reconcile, ${reconcile}–${separate}`
    : `${ruling === 'reconcile' ? 'reconciled' : 'separated'} ${parties}, ${won}–${lost}`
  return {
    clock: `Residents rule by assembly · ${seconds > 0 ? `Next assembly in ${wait}` : 'The assembly meets when a petition is open'}`,
    record: parties ? `Last session: ${outcome} · ${voters}` : null,
  }
}
