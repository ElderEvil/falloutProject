import { onScopeDispose, reactive, watch } from 'vue'
import type { DwellerShort } from '../models/dweller'

export type RushOutcome = 'success' | 'failure' | null | undefined

export type DwellerReactionClip = 'levelUp' | 'nukaRush' | 'awkward'

// Authored clip lengths (controllers.json durations) capped to short room beats.
export const DWELLER_REACTION_MS: Record<DwellerReactionClip, number> = {
  levelUp: 1600,
  nukaRush: 3600,
  awkward: 1400,
}

interface RushReactionProps {
  rushed?: boolean
  rushOutcome?: RushOutcome
}

/**
 * Transient rig overrides for authoritative room events: level-ups from the
 * roster and rush outcomes from the room store. Each clip plays once and then
 * falls back to the actor's normal room state; nothing here invents gameplay.
 */
export function useDwellerReactions(
  dwellers: () => readonly (Pick<DwellerShort, 'id' | 'level'> | null | undefined)[],
  rush: () => RushReactionProps
) {
  const reactions = reactive(new Map<string, DwellerReactionClip>())
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const levels = new Map<string, number>()

  function trigger(id: string, clip: DwellerReactionClip) {
    const pending = timers.get(id)
    if (pending !== undefined) clearTimeout(pending)
    reactions.set(id, clip)
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id)
        if (reactions.get(id) === clip) reactions.delete(id)
      }, DWELLER_REACTION_MS[clip])
    )
  }

  function triggerAll(clip: DwellerReactionClip) {
    for (const dweller of dwellers()) if (dweller?.id) trigger(dweller.id, clip)
  }

  watch(
    () =>
      dwellers()
        .filter((dweller): dweller is Pick<DwellerShort, 'id' | 'level'> => !!dweller)
        .map((dweller) => `${dweller.id}:${dweller.level ?? 1}`)
        .join('|'),
    () => {
      const entries = dwellers()
        .filter((dweller): dweller is Pick<DwellerShort, 'id' | 'level'> => !!dweller)
        .map((dweller) => [dweller.id, dweller.level ?? 1] as const)
      const present = new Set(entries.map(([id]) => id))
      for (const id of [...levels.keys()]) if (!present.has(id)) levels.delete(id)
      for (const [id, level] of entries) {
        const previous = levels.get(id)
        if (previous !== undefined && level > previous) trigger(id, 'levelUp')
        levels.set(id, level)
      }
    },
    { immediate: true }
  )

  watch(
    () => {
      const { rushed, rushOutcome } = rush()
      return rushed && rushOutcome ? rushOutcome : null
    },
    (outcome) => {
      if (outcome) triggerAll(outcome === 'success' ? 'nukaRush' : 'awkward')
    },
    { immediate: true }
  )

  onScopeDispose(() => {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    reactions.clear()
  })

  return {
    clipFor: (id: string | null | undefined) => (id ? reactions.get(id) : undefined),
  }
}
