import { computed } from 'vue'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerFilterStore } from '../stores/dwellerFilter'

function rosterIsComplete(
  loadedVaultId: string | null,
  activeVaultId: string | null | undefined
): boolean {
  return Boolean(loadedVaultId && (!activeVaultId || activeVaultId === loadedVaultId))
}

/** Room occupancy source: the active vault's roster, else the filtered page. */
export function getVaultRoster() {
  const filter = useDwellerFilterStore()
  const vaultStore = useVaultStore()
  return rosterIsComplete(filter.allDwellersLoadedVaultId, vaultStore.activeVaultId)
    ? filter.allDwellers
    : filter.dwellers
}

export function useVaultRoster() {
  return computed(getVaultRoster)
}

/**
 * True when that source is the whole vault rather than a server-filtered page. Occupancy
 * counts — how many workers a room holds, whether its apprentice slot is taken — may only
 * come from a complete roster: a status filter would hide an occupant and the picker would
 * offer a slot that is not free.
 */
export function useVaultRosterComplete() {
  const filter = useDwellerFilterStore()
  const vaultStore = useVaultStore()
  return computed(() => rosterIsComplete(filter.allDwellersLoadedVaultId, vaultStore.activeVaultId))
}
