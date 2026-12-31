import { ref, type Ref } from 'vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { getErrorMessage, handleStoreError } from '@/core/utils/errorHandler'
import { useSound } from '@/core/composables/useSound'
import { useObjectivesStore } from '../stores/objectives'
import type { Objective } from '../models/objective'

/** Shared owner-claim flow: guard, request, guidance refresh, pending state and
 * error handling. Callers pass their own success feedback via `onClaimed` so the
 * toast/modal stays local. */
export function useObjectiveClaim(vaultId: Ref<string | null>) {
  const objectivesStore = useObjectivesStore()
  const vaultStore = useVaultStore()
  const dwellerStore = useDwellerStore()
  const auth = useAuthStore()
  const { playSound } = useSound()
  const claiming = ref(false)
  const error = ref<string | null>(null)

  function refreshAfterClaim(id: string, claims: Objective[]): void {
    void objectivesStore
      .fetchObjectives(id)
      .catch((err) => handleStoreError(err, 'Failed to refresh objective guidance'))
    if (!auth.token) return
    void vaultStore
      .refreshVault(id)
      .catch((err) => handleStoreError(err, 'Failed to refresh claimed rewards'))
    // A new arrival must appear even when a filter hides them on the active roster page.
    if (claims.some((claim) => claim.recruited_dweller_id)) {
      void dwellerStore.filter.refreshDwellerProjections(id)
      return
    }
    void dwellerStore.filter
      .fetchDwellersByVault(id)
      .catch((err) => handleStoreError(err, 'Failed to refresh the dweller roster'))
  }

  async function claim(
    objectiveId: string,
    onClaimed?: (claimed: Objective) => void
  ): Promise<void> {
    const id = vaultId.value
    if (!id || claiming.value) return
    const isCurrent = objectivesStore.captureSession()
    claiming.value = true
    error.value = null
    try {
      const claimed = await objectivesStore.completeObjective(id, objectiveId)
      if (vaultId.value !== id || !isCurrent()) return
      playSound('objectiveClaim')
      onClaimed?.(claimed)
      refreshAfterClaim(id, [claimed])
    } catch (err) {
      if (vaultId.value === id && isCurrent()) error.value = getErrorMessage(err)
      return
    } finally {
      claiming.value = false
    }
  }

  /** Claim every earned objective in order; returns the claims that landed, so the
   * caller can summarise them. A failure stops the loop but keeps what was granted. */
  async function claimAll(objectiveIds: string[]): Promise<Objective[]> {
    const id = vaultId.value
    if (!id || claiming.value || objectiveIds.length === 0) return []
    const isCurrent = objectivesStore.captureSession()
    claiming.value = true
    error.value = null
    const claimed: Objective[] = []
    try {
      for (const objectiveId of objectiveIds) {
        if (vaultId.value !== id || !isCurrent()) break
        claimed.push(await objectivesStore.completeObjective(id, objectiveId))
      }
    } catch (err) {
      if (vaultId.value === id && isCurrent()) error.value = getErrorMessage(err)
    } finally {
      claiming.value = false
    }
    if (vaultId.value !== id || !isCurrent()) return []
    if (claimed.length > 0) {
      playSound('objectiveCollect')
      refreshAfterClaim(id, claimed)
    }
    return claimed
  }

  const clearError = (): void => {
    error.value = null
  }

  return { claiming, error, claim, claimAll, clearError }
}
