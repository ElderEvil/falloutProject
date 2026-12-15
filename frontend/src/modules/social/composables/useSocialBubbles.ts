/**
 * Socialization bubbles: the noticing surface for ambient-kind changes.
 *
 * Watches the relationship store and enqueues a transient bubble whenever a
 * pair's `ambient_kind` changes between reads — a new kind, a different kind,
 * or a kind ending (feud → null reads as the last-seen line) — and once more when
 * the worker's voiced line lands for an unchanged kind. This rides whatever merge
 * puts the store's rows in front of us.
 *
 * State is module-scoped so every room band shares one watcher and one queue;
 * each RoomDwellers instance claims queued bubbles for its own dwellers.
 */

import { effectScope, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { Relationship } from '../models/relationship'
import {
  ambientLine,
  bubbleLine,
  isAmbientKind,
  lastSeenLine,
  toneForKind,
  voicedLine,
  type AmbientTone,
} from '../models/ambient'
import { useRelationshipStore } from '../stores/relationship'

export interface SocialBubbleEvent {
  id: number
  dweller1Id: string
  dweller2Id: string
  /** Catalog copy the bubble shows; never empty. */
  text: string
  tone: AmbientTone
}

/** Events waiting for their room's band to free up. */
const queue = ref<SocialBubbleEvent[]>([])
const muted = useLocalStorage<boolean>('social_bubbles_muted', false)
/** Cap the wait: a busy vault drops the oldest moments, it never becomes a pinball machine. */
const MAX_QUEUED = 8
/** How long a bubble holds once fully faded in, in ms. */
export const BUBBLE_HOLD_MS = 4000

let nextId = 0
let scope: ReturnType<typeof effectScope> | null = null
const lastSeen = new Map<string, { kind: string | null; voiced: string | null }>()

function pairKey(relationship: Relationship): string {
  return [relationship.dweller_1_id, relationship.dweller_2_id].sort().join('|')
}

function lineFor(
  relationship: Relationship,
  previous: string | null
): { text: string; tone: AmbientTone } | null {
  const ambient = ambientLine(relationship)
  const text = bubbleLine(relationship)
  if (text) {
    // A voiced line carries no tone of its own; borrow the live read's, else the remembered kind.
    const kind = previous ?? relationship.ambient_last_kind ?? ambient?.kind ?? null
    return { text, tone: ambient?.tone ?? toneForKind(kind) ?? 'positive' }
  }
  // The kind just ended (e.g. feud → null): the catalog still speaks through the last-seen line.
  const seen = previous != null ? lastSeenLine(previous, relationship.ambient_last_at) : null
  return seen ? { text: seen, tone: toneForKind(previous) ?? 'positive' } : null
}

/** Identity of the voiced line on screen: its journal row's timestamp plus the text. */
function voicedKey(relationship: Relationship): string | null {
  const voiced = voicedLine(relationship)
  return voiced ? `${relationship.ambient_last_at ?? ''}|${voiced}` : null
}

function diffRelationships(relationships: Relationship[]): void {
  for (const relationship of relationships) {
    const key = pairKey(relationship)
    const before = lastSeen.get(key)
    const kind = relationship.ambient_kind ?? null
    const voiced = voicedKey(relationship)
    lastSeen.set(key, { kind, voiced })
    // A pair met for the first time is context, not a moment. A kind change bubbles, and so does a
    // voiced line landing for an unchanged kind — the worker writes it a tick after the change — once.
    if (!before || muted.value) continue
    const previous = before.kind
    const kindChanged = kind !== previous && (isAmbientKind(kind) || isAmbientKind(previous))
    const newlyVoiced = kind === previous && voiced !== null && voiced !== before.voiced
    if (!kindChanged && !newlyVoiced) continue
    const line = lineFor(relationship, previous)
    if (!line) continue
    if (queue.value.length >= MAX_QUEUED) queue.value.shift()
    queue.value.push({
      id: ++nextId,
      dweller1Id: relationship.dweller_1_id,
      dweller2Id: relationship.dweller_2_id,
      text: line.text,
      tone: line.tone,
    })
  }
}

/**
 * Shared bubble source: one watcher, one queue, every room band reads from it.
 *
 * The watcher lives in a root (detached) effect scope created once per module, not during
 * RoomDwellers' setup, so unmounting the first room band that happened to call this does not
 * stop it — otherwise navigating to Relationships and back kills bubbles.
 */
export function useSocialBubbles() {
  if (!scope) {
    scope = effectScope(true)
    scope.run(() => {
      const store = useRelationshipStore()
      watch(
        () => store.relationships,
        (relationships) => diffRelationships(relationships),
        { deep: true, immediate: true }
      )
    })
  }
  return { queue, muted }
}

/** Test hook: tear down the shared detached scope so a suite starts with a fresh watcher. */
export function disposeSocialBubbles(): void {
  scope?.stop()
  scope = null
}

/** Test hook: forget every pair and drop the backlog, so a test starts clean. */
export function resetSocialBubbles(): void {
  queue.value = []
  lastSeen.clear()
  nextId = 0
}
