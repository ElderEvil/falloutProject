import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import {
  caravanService,
  type CaravanBuyResult,
  type CaravanMerchant,
  type CaravanState,
  type CaravanStockLine,
} from '../services/caravanService'

/**
 * The visiting caravan: who is in town, what is on the cart, and what is left after a sale.
 * The server derives the schedule, so this store never invents an arrival — it only asks.
 */
export const useCaravanStore = defineStore('caravan', () => {
  const authStore = useAuthStore()
  const vaultStore = useVaultStore()
  const vaultId = ref<string | null>(null)
  const state = ref<CaravanState | null>(null)
  const loading = ref(false)
  const buying = ref<string | null>(null)
  const error = ref<string | null>(null)
  let loadGeneration = 0

  const inTown = computed(() => state.value?.status === 'in_town')
  const merchant = computed<CaravanMerchant | null>(() => state.value?.merchant ?? null)
  const stock = computed<CaravanStockLine[]>(() => state.value?.stock ?? [])
  const caps = computed(() => state.value?.bottle_caps ?? 0)
  const departureAt = computed(() => state.value?.departure_at ?? null)
  const nextArrivalAt = computed(() => state.value?.next_arrival_at ?? null)

  async function load(id: string): Promise<void> {
    // A poll that starts while a purchase is in flight would read the pre-receipt shelf.
    if (buying.value && vaultId.value === id) return
    const generation = ++loadGeneration
    const session = authStore.sessionGeneration
    const switched = vaultId.value !== id
    vaultId.value = id
    if (switched) state.value = null
    loading.value = true
    error.value = null
    try {
      const next = await caravanService.fetchState(id)
      if (
        generation !== loadGeneration ||
        session !== authStore.sessionGeneration ||
        vaultId.value !== id
      ) {
        return
      }
      state.value = next
    } catch (cause) {
      if (
        generation !== loadGeneration ||
        session !== authStore.sessionGeneration ||
        vaultId.value !== id
      ) {
        return
      }
      error.value = handleStoreError(cause, 'Could not reach the caravan')
    } finally {
      if (generation === loadGeneration) loading.value = false
    }
  }

  /** Buy and fold the receipt back into the shelf, so the row and the caps move without a refetch. */
  async function buy(itemName: string, quantity: number): Promise<CaravanBuyResult | null> {
    const id = vaultId.value
    if (!id || buying.value) return null
    const session = authStore.sessionGeneration
    // Invalidate loads already in flight; their shelf predates this receipt.
    loadGeneration += 1
    loading.value = false
    buying.value = itemName
    error.value = null
    try {
      const receipt = await caravanService.buy(id, itemName, quantity)
      if (session !== authStore.sessionGeneration) return null
      // The canonical vault header reads the vault store, not this page's copy.
      vaultStore.applyCaps(id, receipt.bottle_caps)
      if (vaultId.value !== id) return null
      const current = state.value
      if (current) {
        state.value = {
          ...current,
          bottle_caps: receipt.bottle_caps,
          stock: current.stock.map((line) =>
            line.item_name === receipt.item_name ? { ...line, remaining: receipt.remaining } : line
          ),
        }
      }
      return receipt
    } catch (cause) {
      if (session === authStore.sessionGeneration && vaultId.value === id) {
        error.value = handleStoreError(cause, 'The trade fell through')
      }
      return null
    } finally {
      buying.value = null
    }
  }

  function reset(): void {
    loadGeneration += 1
    vaultId.value = null
    state.value = null
    error.value = null
    loading.value = false
    buying.value = null
  }

  return {
    vaultId,
    state,
    loading,
    buying,
    error,
    inTown,
    merchant,
    stock,
    caps,
    departureAt,
    nextArrivalAt,
    load,
    buy,
    reset,
  }
})
