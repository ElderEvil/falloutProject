import { ref } from 'vue'
import { defineStore } from 'pinia'
import { getExitRequests, grantExit, refuseExit } from '../api/exitRequests'
import type { components } from '@/core/types/api.generated'
import { notifyErrorOnce, getErrorMessage } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerFilterStore } from './dwellerFilter'

type ExitRequest = components['schemas']['ExitRequestRead']

export const useExitRequestStore = defineStore('exitRequests', () => {
  const toast = useToast()
  const vaultStore = useVaultStore()

  const requests = ref<ExitRequest[]>([])
  const grantedExitId = ref<string | null>(null)
  const isLoading = ref(false)
  let loadSequence = 0
  let loadedVaultId: string | null = null
  /** The newest load already started when each request was answered; it may predate the answer. */
  const answeredDuring = new Map<string, number>()

  async function load(vaultId: string): Promise<void> {
    const sequence = ++loadSequence
    // Another vault's requests must never be answered from here, even if this load fails.
    if (vaultId !== loadedVaultId) requests.value = []
    loadedVaultId = vaultId
    isLoading.value = true
    try {
      const loaded = await getExitRequests(vaultId)
      if (sequence !== loadSequence) return
      requests.value = loaded.filter(
        ({ dweller_id }) => sequence > (answeredDuring.get(dweller_id) ?? 0)
      )
    } catch (error) {
      notifyErrorOnce(error, `Failed to load exit requests: ${getErrorMessage(error)}`)
    } finally {
      if (sequence === loadSequence) isLoading.value = false
    }
  }

  /** Drop an answered request, also from any load that may have been read before the answer. */
  function settle(dwellerId: string): void {
    answeredDuring.set(dwellerId, loadSequence)
    requests.value = requests.value.filter((request) => request.dweller_id !== dwellerId)
  }

  async function grant(dwellerId: string): Promise<boolean> {
    const auth = useAuthStore()
    const vaultId = vaultStore.activeVaultId
    const session = auth.sessionGeneration
    const current = () => vaultId === vaultStore.activeVaultId && session === auth.sessionGeneration
    try {
      const decision = await grantExit(dwellerId)
      if (!current()) return false
      settle(dwellerId)
      // The dweller left the vault entirely: the room must stop drawing them.
      // Resolved on demand: this store is created by a modal that only reads until a
      // decision is made, and the filter store drags in the whole dweller graph.
      grantedExitId.value = dwellerId
      if (vaultId) await useDwellerFilterStore().refreshDwellerProjections(vaultId)
      if (!current()) return false
      toast.warning(`${decision.dweller_name} walked out and did not look back.`)
      return true
    } catch (error) {
      if (!current()) return false
      notifyErrorOnce(error, `Failed to let the dweller go: ${getErrorMessage(error)}`)
      return false
    } finally {
      if (grantedExitId.value === dwellerId) grantedExitId.value = null
    }
  }

  async function refuse(dwellerId: string, happinessPenalty: number): Promise<boolean> {
    try {
      const decision = await refuseExit(dwellerId)
      settle(dwellerId)
      toast.warning(
        `${decision.dweller_name} stays. The vault loses ${happinessPenalty} happiness.`
      )
      return true
    } catch (error) {
      notifyErrorOnce(error, `Failed to refuse the request: ${getErrorMessage(error)}`)
      return false
    }
  }

  return { requests, grantedExitId, isLoading, load, grant, refuse }
})
