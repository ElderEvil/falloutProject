import { computed } from 'vue'
import { useNow } from '@/core/composables/useNow'
import { parseUtcMs } from '@/core/utils/time'
import { useVaultStore } from '@/modules/vault/stores/vault'
import type { Incident } from '../models/incident'

/** Seconds an upgraded vault door still keeps an attack outside; the countdown stops with the vault. */
export function useDoorHold(incident: () => Pick<Incident, 'start_time'> | null | undefined) {
  const now = useNow(1000)
  const vaultStore = useVaultStore()
  return computed(() => {
    const start = incident()?.start_time
    if (!start) return 0
    const state = vaultStore.gameState
    const clock = state?.is_paused && state.paused_at ? parseUtcMs(state.paused_at) : now.value
    return Math.max(0, Math.ceil((parseUtcMs(start) - clock) / 1000))
  })
}
