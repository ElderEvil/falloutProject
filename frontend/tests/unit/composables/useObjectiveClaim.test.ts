import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import axios from '@/core/plugins/axios'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { useObjectivesStore } from '@/modules/progression/stores/objectives'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useObjectiveClaim } from '@/modules/progression/composables/useObjectiveClaim'
import type { Objective } from '@/modules/progression/models/objective'

vi.mock('@/core/plugins/axios')
vi.mock('@/core/composables/useSound', () => ({ useSound: () => ({ playSound: vi.fn() }) }))
vi.mock('@/modules/vault/composables/useNukaColaCount', () => ({
  refreshNukaColaCount: vi.fn().mockResolvedValue(undefined),
}))

const objective = {
  id: 'objective-1',
  category: 'daily',
  progress: 0,
  total: 1,
  is_completed: false,
} as Objective

describe('useObjectiveClaim', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useAuthStore().token = 'token-1'
    useVaultStore().gameState = { is_paused: true }
  })

  it.each(['single', 'batch'])(
    'ignores a %s claim after the vault session resets',
    async (mode) => {
      const store = useObjectivesStore()
      store.objectivesVaultId = 'vault-1'
      store.objectives = [objective, { ...objective, id: 'another' }]
      vi.mocked(axios.post).mockImplementation(async () => {
        useVaultStore().clearSession()
        return { data: { is_completed: true, recruited_dweller_id: 'new' } }
      })
      const refresh = vi
        .spyOn(useDwellerFilterStore(), 'refreshDwellerProjections')
        .mockResolvedValue(undefined)
      const flow = useObjectiveClaim({ value: 'vault-1' })
      const callback = vi.fn()
      const result =
        mode === 'single'
          ? await flow.claim(objective.id, callback)
          : await flow.claimAll([objective.id, 'another'])
      expect(result).toEqual(mode === 'single' ? undefined : [])
      expect(axios.post).toHaveBeenCalledTimes(1)
      expect(store.objectives[0].is_completed).toBe(false)
      expect(callback).not.toHaveBeenCalled()
      expect(refresh).not.toHaveBeenCalled()
    }
  )

  it('refreshes the vault caps and roster after a successful claim', async () => {
    useObjectivesStore().objectives = [objective]
    const dwellers = useDwellerFilterStore()
    const vault = useVaultStore()

    vi.mocked(axios.post).mockImplementation(async (url) => {
      if (String(url).includes('/claim')) {
        return { data: { progress: 1, total: 1, is_completed: true } }
      }
      return { data: {} }
    })
    vi.mocked(axios.get).mockImplementation(async (url) => {
      const target = String(url)
      if (target.startsWith('/api/v1/vaults/')) {
        return { data: { id: 'vault-1', bottle_caps: 750 } }
      }
      if (target.startsWith('/api/v1/dwellers/vault/')) {
        return { data: [{ id: 'dweller-1', first_name: 'Lucy', health: 90 }] }
      }
      return { data: [] }
    })

    await useObjectiveClaim({ value: 'vault-1' }).claim('objective-1')

    await vi.waitFor(() => {
      expect(vault.loadedVaults['vault-1']?.bottle_caps).toBe(750)
      expect(dwellers.dwellers).toEqual([expect.objectContaining({ id: 'dweller-1', health: 90 })])
    })
  })

  it('refreshes the full roster for the claimed recruit even with an empty filtered page', async () => {
    useObjectivesStore().objectives = [objective]
    const roster = useDwellerFilterStore()
    roster.setFilterStatus('working')
    vi.mocked(axios.post).mockResolvedValue({
      data: { progress: 1, total: 1, is_completed: true, recruited_dweller_id: 'arrival' },
    })
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (String(url).startsWith('/api/v1/dwellers/vault/')) {
        return {
          data: String(url).includes('status=working')
            ? []
            : [{ id: 'arrival', first_name: 'Juno', health: 50 }],
        }
      }
      return { data: [] }
    })
    const claimed = vi.fn()
    await useObjectiveClaim({ value: 'vault-1' }).claim('objective-1', claimed)
    expect(claimed).toHaveBeenCalledWith(
      expect.objectContaining({ recruited_dweller_id: 'arrival' })
    )
    await vi.waitFor(() => expect(roster.allDwellers[0]?.id).toBe('arrival'))
    expect(roster.dwellers).toEqual([])
  })

  it('does not refresh the vault or roster when the claim fails', async () => {
    useObjectivesStore().objectives = [objective]
    vi.mocked(axios.post).mockRejectedValue({ response: { status: 409, data: { detail: 'Gone' } } })

    const actions = useObjectiveClaim({ value: 'vault-1' })
    await actions.claim('objective-1')

    expect(actions.error.value).toBe('Gone')
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('claimAll returns every claim that landed', async () => {
    const second = { ...objective, id: 'objective-2' }
    useObjectivesStore().objectives = [objective, second]
    vi.mocked(axios.post).mockResolvedValue({
      data: { progress: 1, total: 1, is_completed: true },
    })

    const claimed = await useObjectiveClaim({ value: 'vault-1' }).claimAll([
      'objective-1',
      'objective-2',
    ])

    expect(claimed.map((item) => item.id)).toEqual(['objective-1', 'objective-2'])
    expect(claimed.every((item) => item.is_completed)).toBe(true)
  })

  it('claimAll keeps the claims granted before a failure and reports the error', async () => {
    const second = { ...objective, id: 'objective-2' }
    useObjectivesStore().objectives = [objective, second]
    vi.mocked(axios.post).mockImplementation(async (url) => {
      if (String(url).includes('/objective-2/')) {
        throw { response: { status: 409, data: { detail: 'Storage is full' } } }
      }
      return { data: { progress: 1, total: 1, is_completed: true } }
    })

    const actions = useObjectiveClaim({ value: 'vault-1' })
    const claimed = await actions.claimAll(['objective-1', 'objective-2'])

    expect(claimed.map((item) => item.id)).toEqual(['objective-1'])
    expect(actions.error.value).toBe('Storage is full')
  })
})
