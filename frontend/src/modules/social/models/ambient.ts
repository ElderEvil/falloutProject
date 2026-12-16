/**
 * Ambient interactions: what a co-located pair is doing right now.
 *
 * The backend names the interaction (`ambient_kind`) and never sends a sentence —
 * the copy below is part of the interface, so it follows the styleguide's
 * relationship language rules rather than backend strings. A pair keeps one
 * variant across polls (see `ambientLine`), so the room band does not flicker.
 */

import type { Relationship } from './relationship'

export type AmbientKind =
  | 'bonding'
  | 'romance'
  | 'quiet_company'
  | 'awkward'
  | 'friction'
  | 'rivalry'
  | 'feud'

export const AMBIENT_KINDS: readonly AmbientKind[] = [
  'bonding',
  'romance',
  'quiet_company',
  'awkward',
  'friction',
  'rivalry',
  'feud',
]

/** Whether a wire value names a kind this catalog can put into words. */
export function isAmbientKind(value: string | null | undefined): value is AmbientKind {
  return value != null && (AMBIENT_KINDS as readonly string[]).includes(value)
}

/** Copy per kind. Every variant reads as the pair's state, never as a partner's role. */
export const AMBIENT_LINES: Record<AmbientKind, readonly string[]> = {
  bonding: ['sharing a joke', 'catching up', 'trading stories'],
  romance: ['stealing a glance', 'leaning close', 'sharing a quiet smile'],
  quiet_company: ['sitting in easy silence', 'shoulder to shoulder'],
  awkward: ['an awkward silence', 'shuffling past each other'],
  friction: ['a sharp exchange', 'needling each other'],
  rivalry: ['a standoff', 'trading barbs'],
  feud: ['not speaking', 'a cold war of glares'],
}

/**
 * One stable label per kind, for sentences that name the activity (the last-seen
 * memory line). Deliberately distinct from the `AMBIENT_LINES` variants, which
 * describe the pair *doing* it — memory reads as a fact, not a scene.
 */
export const AMBIENT_KIND_LABEL: Record<AmbientKind, string> = {
  bonding: 'bonding',
  romance: 'romance',
  quiet_company: 'quiet company',
  awkward: 'an awkward silence',
  friction: 'a sharp exchange',
  rivalry: 'a standoff',
  feud: 'not speaking',
}

/** Tone the chip takes: the tension kinds reuse the danger the triage already owns. */
export type AmbientTone = 'positive' | 'warning' | 'danger'

const TONE_BY_KIND: Record<AmbientKind, AmbientTone> = {
  bonding: 'positive',
  romance: 'positive',
  quiet_company: 'positive',
  awkward: 'warning',
  friction: 'danger',
  rivalry: 'danger',
  feud: 'danger',
}

/** Theme tone for a kind; `toneVar` and `toneClass` turn it into a token. */
export function toneFor(kind: AmbientKind): AmbientTone {
  return TONE_BY_KIND[kind]
}

/** Tone for a possibly-unknown kind string; null when the value is not an ambient kind. */
export function toneForKind(kind: string | null | undefined): AmbientTone | null {
  return isAmbientKind(kind) ? toneFor(kind) : null
}

const TONE_VAR: Record<AmbientTone, string> = {
  positive: 'var(--color-theme-primary)',
  warning: 'var(--color-warning)',
  danger: 'var(--color-danger)',
}

/** The theme variable a tone tints with, for surfaces that paint from CSS. */
export function toneVar(tone: AmbientTone): string {
  return TONE_VAR[tone]
}

// In the room band the line itself does not fit beside the portraits (it truncated mid-word),
// so the band shows a tinted speech mark and the line rides its tooltip and accessible name.
const TONE_ICON: Record<AmbientTone, string> = {
  positive: 'mdi:chat-outline',
  warning: 'mdi:chat-question-outline',
  danger: 'mdi:chat-alert-outline',
}

export function toneIcon(tone: AmbientTone): string {
  return TONE_ICON[tone]
}

const TONE_CLASS: Record<AmbientTone, string> = {
  positive: 'text-theme-primary/70',
  warning: 'text-warning/80',
  danger: 'text-danger/80',
}

/** The text colour a tone takes on the relationship card line. */
export function toneClass(tone: AmbientTone): string {
  return TONE_CLASS[tone]
}

export interface AmbientLine {
  kind: AmbientKind
  text: string
  tone: AmbientTone
}

/**
 * Order-independent FNV-1a over both ids: a pair hashes the same whichever way
 * the row orders its dwellers, so the variant is stable for the life of the pair.
 */
function hashPair(a: string, b: string): number {
  const seed = [a, b].sort().join('|')
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * The line a pair's ambient kind reads as, or null when the pair has no kind the
 * catalog knows. Callers own the `shares_room` gate — the backend already only
 * names co-located pairs.
 */
export function ambientLine(relationship: Relationship): AmbientLine | null {
  const kind = relationship.ambient_kind
  if (!isAmbientKind(kind)) return null
  const variants = AMBIENT_LINES[kind]
  const index = hashPair(relationship.dweller_1_id, relationship.dweller_2_id) % variants.length
  return { kind, text: variants[index], tone: toneFor(kind) }
}

/**
 * The line a pair reads as, preferring the LLM-voiced `ambient_line` when the newest
 * journal row describes the pair's current kind, and falling back to the catalog copy
 * otherwise (e.g. `initiate_romance` changes the kind without writing a journal row).
 */
export function bubbleLine(relationship: Relationship): string | null {
  return voicedLine(relationship) ?? ambientLine(relationship)?.text ?? null
}

/** The LLM-voiced line, only while the newest journal row still describes the current kind. */
export function voicedLine(relationship: Relationship): string | null {
  const voiced = relationship.ambient_line
  const kind = relationship.ambient_last_kind
  return voiced && kind != null && kind === relationship.ambient_kind ? voiced : null
}

/**
 * How long ago a moment was, at the coarseness the memory line needs: under
 * two minutes reads as "just now", then minutes, hours, days, and finally the
 * date itself for anything older than a week. No dependency — eight lines.
 */
export function relativeTime(at: string, now: Date = new Date()): string {
  const then = new Date(at).getTime()
  if (Number.isNaN(then)) return ''
  const minutes = Math.floor((now.getTime() - then) / 60_000)
  if (minutes < 2) return 'just now'
  if (minutes < 60) return `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return days === 1 ? 'a day ago' : `${days} days ago`
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(then)
}

/**
 * The memory line for a pair no longer doing the thing: "last seen bonding, an
 * hour ago". Null when either half is missing, the kind is unknown to this
 * catalog, or the timestamp is unparseable — a half-remembered cue is no cue.
 */
export function lastSeenLine(
  kind: string | null | undefined,
  at: string | null | undefined,
  now: Date = new Date()
): string | null {
  if (!isAmbientKind(kind) || at == null) return null
  const ago = relativeTime(at, now)
  return ago === '' ? null : `last seen ${AMBIENT_KIND_LABEL[kind]}, ${ago}`
}
