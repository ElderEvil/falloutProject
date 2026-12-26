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

/** The Office's order desk: what runs, when the next may be given, and what is on offer. */
export type OrderDesk = components['schemas']['OverseerOrdersRead']
export type OrderOption = components['schemas']['OverseerOrderOptionRead']
export type OverseerCandidate = components['schemas']['OverseerCandidateRead']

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
  /** Absent in Vault 66, which has no Overseer. */
  orders?: OrderDesk | null
}

/** Vaults 66 and 99 govern themselves, so the player never seats or recalls anyone. */
export function selfGoverned(board: PetitionBoard | null | undefined): boolean {
  return Boolean(board?.election || board?.assembly)
}

/** Where the daily order stands: whether one may be given now, how long until then, and why not. */
export function orderStatus(
  desk: OrderDesk,
  nowMs: number
): { open: boolean; wait: string | null; text: string } {
  if (desk.paused)
    return { open: false, wait: null, text: 'Vault paused. Resume it to give an order.' }
  const seconds = desk.next_order_at ? computeRemainingSeconds(desk.next_order_at, nowMs) : 0
  if (seconds <= 0) return { open: true, wait: null, text: '' }
  const wait = formatDuration(seconds, { omitZeroHours: true })
  return { open: false, wait, text: `Next order in ${wait}.` }
}

/** Past the grace, waiting costs the pair their friendship. */
export function gettingWorse(board: PetitionBoard, petition: PetitionCase): boolean {
  return board.souring_decays_affinity && petition.neglected_ticks > board.grace_ticks
}

/** The one decision waiting in the Office, most urgent first, and the tab that holds it. */
export function officeHint(
  board: PetitionBoard | null,
  nowMs: number
): { text: string; tab: 'order' | 'complaints' } | null {
  if (!board) return null
  if (board.cases.some((petition) => gettingWorse(board, petition)))
    return { text: 'Complaint getting worse', tab: 'complaints' }
  if (board.orders && !board.overseer && !selfGoverned(board))
    return { text: 'Choose an Overseer', tab: 'order' }
  if (board.orders && board.overseer && orderStatus(board.orders, nowMs).open)
    return { text: 'Choose today’s order', tab: 'order' }
  return board.cases.length ? { text: 'Review a complaint', tab: 'complaints' } : null
}

/** `one complaint` / `two complaints`: how many a leader can hear at a time. */
export function complaintsHeard(capacity: number): string {
  return capacity === 1 ? 'one complaint' : `${capacity === 2 ? 'two' : capacity} complaints`
}

export interface PetitionRuling {
  option_key: PetitionOptionKey
  caps_spent: number
  /** Affinity after the ruling, not the delta. */
  affinity: number
  relationship_type: RelationshipType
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
    clock: `Residents vote on the first complaint, you decide the rest · ${seconds > 0 ? `Next vote in ${wait}` : 'They meet when there is a complaint'}`,
    record: parties ? `Last vote: ${outcome} · ${voters}` : null,
  }
}
