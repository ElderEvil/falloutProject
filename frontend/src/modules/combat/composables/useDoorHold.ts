import { computed, ref, watch } from 'vue'
import { useNow } from '@/core/composables/useNow'
import { parseUtcMs } from '@/core/utils/time'
import { useVaultStore } from '@/modules/vault/stores/vault'
import type { Incident } from '../models/incident'

/** Seconds an upgraded vault door still keeps an attack outside; the countdown stops with the vault. */
export function useDoorHold(incident: () => Pick<Incident, 'start_time'> | null | undefined) {
  const now = useNow(1000)
  const vaultStore = useVaultStore()
  // Resuming defers the start; until that reaches us, the countdown seen during the pause stays frozen.
  const frozen = ref<{ start: string; clock: number }>()
  watch(
    () => [incident()?.start_time, vaultStore.gameState] as const,
    ([start, state]) => {
      if (start && state?.is_paused && state.paused_at)
        frozen.value = { start, clock: parseUtcMs(state.paused_at) }
    },
    { immediate: true, flush: 'sync' }
  )
  return computed(() => {
    const start = incident()?.start_time
    if (!start) return 0
    const clock = frozen.value?.start === start ? frozen.value.clock : now.value
    return Math.max(0, Math.ceil((parseUtcMs(start) - clock) / 1000))
  })
}
