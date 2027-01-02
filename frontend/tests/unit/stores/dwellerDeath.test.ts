import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createToastMock } from '../helpers/mocks'
import { setActivePinia, createPinia } from 'pinia'
import axios from '@/core/plugins/axios'
import { audioManager } from '@/core/audio/audioManager'

vi.mock('@/core/plugins/axios')
vi.mock('@/core/audio/audioManager', () => ({ audioManager: { play: vi.fn() } }))
const mockToast = createToastMock()
vi.mock('@/core/composables/useToast', () => ({
  useToast: () => mockToast,
}))
vi.mock('@/modules/dwellers/stores/dwellerFilter', () => ({
  useDwellerFilterStore: () => ({
    dwellers: [],
    detailedDwellers: {},
    refreshDwellerProjections: vi.fn().mockResolvedValue(undefined),
  }),
}))

import { useDwellerDeathStore } from '@/modules/dwellers/stores/dwellerDeath'
import { useVaultStore, type VaultWithNumbers } from '@/modules/vault/stores/vault'

function deferred<T = unknown>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('DwellerDeath Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  describe('State', () => {
    it('should initialize with empty state', () => {
      const store = useDwellerDeathStore()
      expect(store.deadDwellers).toEqual([])
      expect(store.graveyardDwellers).toEqual([])
      expect(store.deadLoadingCount).toBe(0)
      expect(store.isDeadLoading).toBe(false)
    })
  })

  describe('fetchDeadDwellers', () => {
    it('should fetch dead dwellers and update state', async () => {
      const mockDead = [
        { id: 'd1', first_name: 'John', last_name: 'Doe', level: 5, cause_of_death: 'Radiation' },
        { id: 'd2', first_name: 'Jane', last_name: 'Smith', level: 3, cause_of_death: 'Combat' },
      ]
      vi.mocked(axios.get).mockResolvedValueOnce({ data: mockDead })

      const store = useDwellerDeathStore()
      const result = await store.fetchDeadDwellers('vault-1')
      expect(axios.get).toHaveBeenCalledWith('/api/v1/dwellers/vault/vault-1/dead')
      expect(store.deadDwellers).toEqual(mockDead)
      expect(result).toEqual(mockDead)
      expect(store.isDeadLoading).toBe(false)
    })

    it('should handle errors gracefully', async () => {
      vi.mocked(axios.get).mockRejectedValueOnce(new Error('Network error'))

      const store = useDwellerDeathStore()
      const result = await store.fetchDeadDwellers('vault-1')
      expect(result).toEqual([])
      expect(store.deadDwellers).toEqual([])
      expect(store.isDeadLoading).toBe(false)
    })

    it('should track loading count correctly with concurrent calls', async () => {
      vi.mocked(axios.get).mockResolvedValue({ data: [] })

      const store = useDwellerDeathStore()
      const p1 = store.fetchDeadDwellers('vault-1')
      const p2 = store.fetchDeadDwellers('vault-1')
      expect(store.deadLoadingCount).toBe(2)
      expect(store.isDeadLoading).toBe(true)
      await Promise.all([p1, p2])
      expect(store.deadLoadingCount).toBe(0)
      expect(store.isDeadLoading).toBe(false)
    })

    it('should ignore a stale dead-dweller response after a newer request', async () => {
      const firstResponse = deferred()
      const freshDead = [{ id: 'fresh', first_name: 'Fresh', last_name: 'Dweller' }]
      const staleDead = [{ id: 'stale', first_name: 'Stale', last_name: 'Dweller' }]

      vi.mocked(axios.get)
        .mockReturnValueOnce(firstResponse.promise as never)
        .mockResolvedValueOnce({ data: freshDead })
      const store = useDwellerDeathStore()
      const firstRequest = store.fetchDeadDwellers('vault-1')
      const secondRequest = store.fetchDeadDwellers('vault-1')
      await secondRequest
      expect(store.deadDwellers).toEqual(freshDead)
      firstResponse.resolve({ data: staleDead })
      await firstRequest
      expect(store.deadDwellers).toEqual(freshDead)
    })
  })

  describe('fetchGraveyardDwellers', () => {
    it('should fetch graveyard dwellers and update state', async () => {
      const mockGraveyard = [
        {
          id: 'd3',
          first_name: 'Dead',
          last_name: 'Dweller',
          level: 10,
          cause_of_death: 'Old age',
        },
      ]
      vi.mocked(axios.get).mockResolvedValueOnce({ data: mockGraveyard })

      const store = useDwellerDeathStore()
      const result = await store.fetchGraveyardDwellers('vault-1')
      expect(axios.get).toHaveBeenCalledWith('/api/v1/dwellers/vault/vault-1/graveyard')
      expect(store.graveyardDwellers).toEqual(mockGraveyard)
      expect(result).toEqual(mockGraveyard)
    })

    it('should handle errors gracefully', async () => {
      vi.mocked(axios.get).mockRejectedValueOnce(new Error('Network error'))
      const store = useDwellerDeathStore()
      const result = await store.fetchGraveyardDwellers('vault-1')
      expect(result).toEqual([])
    })
  })

  describe('getRevivalCost', () => {
    it('should fetch revival cost', async () => {
      const mockCost = { caps_cost: 500, stimpak_cost: 2 }
      vi.mocked(axios.get).mockResolvedValueOnce({ data: mockCost })

      const store = useDwellerDeathStore()
      const result = await store.getRevivalCost('d1')
      expect(axios.get).toHaveBeenCalledWith('/api/v1/dwellers/d1/revival_cost')
      expect(result).toEqual(mockCost)
    })

    it('returns no quote when the API rejects a permanent memorial', async () => {
      vi.mocked(axios.get).mockRejectedValueOnce({
        response: {
          status: 400,
          data: { detail: 'Dweller is permanently dead and cannot be revived' },
        },
      })

      const store = useDwellerDeathStore()
      const result = await store.getRevivalCost('d1')
      expect(result).toBeNull()
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(mockToast.error).toHaveBeenCalledWith(
        'Failed to get revival cost for dweller d1: Dweller is permanently dead and cannot be revived'
      )
    })
  })

  describe('reviveDweller', () => {
    it('should revive a dweller and remove from deadDwellers', async () => {
      const mockResponse = {
        dweller: { id: 'd1', first_name: 'John', last_name: 'Doe' },
        caps_spent: 500,
        remaining_caps: 500,
        stimpaks_used: 2,
      }
      vi.mocked(axios.post).mockResolvedValueOnce({ data: mockResponse })

      const store = useDwellerDeathStore()
      store.deadDwellers = [
        { id: 'd1', first_name: 'John', last_name: 'Doe', level: 5 },
        { id: 'd2', first_name: 'Other', last_name: 'Dead', level: 3 },
      ]
      const result = await store.reviveDweller('d1')
      expect(axios.post).toHaveBeenCalledWith('/api/v1/dwellers/d1/revive')
      expect(result).toEqual(mockResponse)
      expect(store.deadDwellers).toHaveLength(1)
      expect(store.deadDwellers[0].id).toBe('d2')
      expect(audioManager.play).toHaveBeenCalledWith('dwellerRevive', 'sfx')
    })

    it('should return null on error', async () => {
      vi.mocked(axios.post).mockRejectedValueOnce({
        response: { status: 400, data: { detail: 'Not enough caps' } },
      })

      const store = useDwellerDeathStore()
      const result = await store.reviveDweller('d1')
      expect(result).toBeNull()
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(mockToast.error).toHaveBeenCalledWith('Failed to revive dweller d1: Not enough caps')
      expect(audioManager.play).not.toHaveBeenCalled()
    })

    it('ignores caps from a response after the session changed', async () => {
      const vaultStore = useVaultStore()
      vaultStore.activeVaultId = 'v1'
      vaultStore.loadedVaults = {
        v1: { id: 'v1', bottle_caps: 1000 } as unknown as VaultWithNumbers,
      }
      const applyCaps = vi.spyOn(vaultStore, 'applyCaps')
      const pending = deferred()
      vi.mocked(axios.post).mockReturnValueOnce(pending.promise as never)

      const call = useDwellerDeathStore().reviveDweller('d1')
      vaultStore.clearSession()
      pending.resolve({
        data: {
          dweller: { id: 'd1', first_name: 'John', last_name: 'Doe' },
          caps_spent: 500,
          remaining_caps: 500,
        },
      })
      await call
      expect(applyCaps).not.toHaveBeenCalled()
      expect(audioManager.play).not.toHaveBeenCalled()
    })

    it('still succeeds when only the vault refresh fails afterwards', async () => {
      const revival = {
        dweller: { id: 'd1', first_name: 'John' },
        caps_spent: 5,
        remaining_caps: 5,
      }
      vi.mocked(axios.post).mockResolvedValueOnce({ data: revival })
      const vaultStore = useVaultStore()
      vaultStore.activeVaultId = 'v1'
      vaultStore.loadedVaults = {
        v1: { id: 'v1', bottle_caps: 10 } as unknown as VaultWithNumbers,
      }
      vi.spyOn(vaultStore, 'refreshVault').mockRejectedValueOnce(new Error('Network error'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(await useDwellerDeathStore().reviveDweller('d1')).toEqual(revival)
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('applies the remaining caps to the active vault', async () => {
      vi.mocked(axios.post).mockResolvedValueOnce({
        data: {
          dweller: { id: 'd1', first_name: 'John', last_name: 'Doe' },
          caps_spent: 500,
          remaining_caps: 500,
        },
      })
      const vaultStore = useVaultStore()
      vaultStore.activeVaultId = 'v1'
      vaultStore.loadedVaults = {
        v1: { id: 'v1', bottle_caps: 1000 } as unknown as VaultWithNumbers,
      }

      const refresh = vi.spyOn(vaultStore, 'refreshVault').mockResolvedValueOnce(undefined)

      await useDwellerDeathStore().reviveDweller('d1')
      expect(vaultStore.loadedVaults.v1.bottle_caps).toBe(500)
      expect(refresh).toHaveBeenCalledWith('v1')
    })
  })
})
