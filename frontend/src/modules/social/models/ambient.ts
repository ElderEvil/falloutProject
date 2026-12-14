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

const TONE_VAR: Record<AmbientTone, string> = {
  positive: 'var(--color-theme-primary)',
  warning: 'var(--color-warning)',
  danger: 'var(--color-danger)',
}

/** The theme variable a tone tints with, for surfaces that paint from CSS. */
export function toneVar(tone: AmbientTone): string {
  return TONE_VAR[tone]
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
  return { kind, text: variants[index]!, tone: toneFor(kind) }
}
