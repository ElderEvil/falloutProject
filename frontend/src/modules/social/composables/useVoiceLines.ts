/**
 * Live LLM-voiced lines for social milestone bubbles.
 *
 * The backend generates dweller-voice lines asynchronously (dramatiq) and
 * publishes each one as a `voice_line` event on the same tick stream the vault
 * already listens to. This composable keeps ONE shared `useSse` subscription per
 * vault (mirroring the Tier 2 detached-scope fix) so every room band sees the
 * same lines instead of each opening its own connection.
 *
 * State is module-scoped and lives in a detached `effectScope(true)`, so the
 * subscription survives a RoomDwellers unmount — otherwise navigating away
 * would tear the stream down and lines would stop arriving mid-hold.
 */

import { effectScope, ref, watch, type Ref } from 'vue'
import { useSse, type UseSseReturn } from '@/core/composables/useEventStream'
import { getAuthToken } from '@/core/utils/authToken'

function pairKey(a: string, b: string): string {
  return [a, b].sort().join('|')
}

/** The most recent voiced line per pair, keyed by the order-independent pair key. */
const pairLines = new Map<string, string>()

/** Bumped each time a line lands, so components can re-read `lineFor` reactively. */
const version = ref(0)

let scope: ReturnType<typeof effectScope> | null = null
const subscriptions = new Map<string, UseSseReturn>()

function applyLine(dweller1Id: string, dweller2Id: string, line: string): void {
  const key = pairKey(dweller1Id, dweller2Id)
  if (pairLines.get(key) !== line) {
    pairLines.set(key, line)
    version.value++
  }
}

export interface UseVoiceLines {
  /** The live line for a pair, or null before one lands (catalog fallback is the caller's job). */
  lineFor: (dweller1Id: string, dweller2Id: string) => string | null
  /** Increments when a new line lands; watch it to upgrade a visible/queued bubble. */
  version: Ref<number>
}

/**
 * Shared voice-line source: one SSE subscription per vault, in a detached scope.
 * Callers in the same vault share the module singleton, so only the first call
 * opens the connection.
 */
export function useVoiceLines(vaultId: string): UseVoiceLines {
  if (vaultId && !subscriptions.has(vaultId)) {
    if (!scope) scope = effectScope(true)
    scope.run(() => {
      const base = import.meta.env.VITE_API_BASE_URL ?? ''
      const stream = useSse(`${base}/api/v1/stream/game/${vaultId}/ticks`, {
        headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
      })
      subscriptions.set(vaultId, stream)
      watch(
        () => stream.event.value,
        (evt) => {
          if (!evt || evt.event !== 'tick') return
          const data = evt.data as
            | {
                type?: string
                dweller_1_id?: string
                dweller_2_id?: string
                line?: string
              }
            | null
          if (data?.type !== 'voice_line' || !data.line) return
          if (!data.dweller_1_id || !data.dweller_2_id) return
          applyLine(data.dweller_1_id, data.dweller_2_id, data.line)
        }
      )
      void stream.start()
    })
  }
  return {
    lineFor: (d1, d2) => pairLines.get(pairKey(d1, d2)) ?? null,
    version,
  }
}

/** Test hook: tear down every shared stream and the detached scope — fresh suite. */
export function disposeVoiceLines(): void {
  for (const stream of subscriptions.values()) {
    stream.stopReconnect()
    stream.close()
  }
  subscriptions.clear()
  scope?.stop()
  scope = null
  pairLines.clear()
  version.value = 0
}