/**
 * What the terminal calls things.
 *
 * The wire values (`ACCORD`, `COMPACT`, `CEASEFIRE`) are the backend's enum and stay as they are;
 * these are the words a player reads. "Compact" is archaic English and "envoy" is diplomatic
 * jargon — a wasteland radio room would say pact, alliance and truce.
 */
import type { DiplomaticFilingKind, TreatyKind, VaultRelationStatus } from './envoy'

/** The rung a pair stands on, in plain words. */
export const STATUS_LABEL: Record<VaultRelationStatus, string> = {
  UNMET: 'NO LINE',
  CONTACT: 'LINE OPEN',
  ACCORD: 'TRADE PACT',
  COMPACT: 'ALLIANCE',
  CEASEFIRE: 'TRUCE',
  WAR: 'AT WAR',
}

/** A filing's kind, as the sender reads it. */
export const FILING_LABEL: Record<DiplomaticFilingKind, string> = {
  HAIL: 'HAIL',
  ACCORD: 'TRADE PACT',
  COMPACT: 'ALLIANCE',
  CEASEFIRE: 'TRUCE',
  DEMAND: 'DEMAND',
  EMBARGO: 'EMBARGO',
  DECLARATION: 'DECLARATION',
}
/** The three offers that move the ladder. */
export const TREATY_LABEL: Record<TreatyKind, string> = {
  ACCORD: 'TRADE PACT',
  COMPACT: 'ALLIANCE',
  CEASEFIRE: 'TRUCE',
}
