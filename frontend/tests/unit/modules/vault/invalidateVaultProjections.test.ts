import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { invalidateVaultProjections, useVaultStore } from '@/modules/vault/stores/vault'
import { useStorageStore } from '@/modules/storage/stores/storage'

const nukaColaRefresh = vi.hoisted(() => vi.fn())

// The count reads storage items itself; the helper's contract is only that it
// asks the composable to re-read, so the count is stubbed at the module edge.
vi.mock('@/modules/vault/composables/useNukaColaCount', () => ({
  refreshNukaColaCount: nukaColaRefresh,
  useNukaColaCount: vi.fn(),
  countNukaColaBottles: vi.fn(),
}))

/** Fresh resolve-by-default sources; tests override the one they exercise. */
function stubSources() {
  return {
    refreshVault: vi.spyOn(useVaultStore(), 'refreshVault').mockResolvedValue(undefined),
    refreshStorage: vi.spyOn(useStorageStore(), 'refresh').mockResolvedValue('loaded'),
    nukaColaRefresh: nukaColaRefresh.mockResolvedValue(undefined),
  }
}

describe('invalidateVaultProjections', () => {
  let sources: ReturnType<typeof stubSources>

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sources = stubSources()
  })

  it('refreshes the vault, storage and Nuka-Cola count by default', async () => {
    await invalidateVaultProjections('vault-1')

    expect(sources.refreshVault).toHaveBeenCalledWith('vault-1')
    expect(sources.refreshStorage).toHaveBeenCalledWith('vault-1')
    expect(nukaColaRefresh).toHaveBeenCalledWith('vault-1')
  })

  it('runs only the sources the flags select', async () => {
    await invalidateVaultProjections('vault-1', { items: true })

    expect(sources.refreshVault).not.toHaveBeenCalled()
    expect(sources.refreshStorage).toHaveBeenCalledWith('vault-1')
    expect(nukaColaRefresh).toHaveBeenCalledWith('vault-1')
  })

  it('resolves when a source rejects and still refreshes the others', async () => {
    sources.refreshVault.mockRejectedValueOnce(new Error('vault read failed'))

    await expect(invalidateVaultProjections('vault-1')).resolves.toBeUndefined()

    expect(sources.refreshStorage).toHaveBeenCalledWith('vault-1')
    expect(nukaColaRefresh).toHaveBeenCalledWith('vault-1')
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('vault read failed'))
  })

  it('does not reject when every source fails', async () => {
    sources.refreshVault.mockRejectedValueOnce(new Error('vault down'))
    sources.refreshStorage.mockRejectedValueOnce(new Error('storage down'))
    nukaColaRefresh.mockRejectedValueOnce(new Error('count down'))

    await expect(invalidateVaultProjections('vault-1')).resolves.toBeUndefined()
    expect(console.warn).toHaveBeenCalledTimes(3)
  })

  it('does not retarget storage away from the vault it already owns', async () => {
    const storage = useStorageStore()
    storage.vaultId = 'vault-2'

    await invalidateVaultProjections('vault-1')

    // refresh() would have switched the store to vault-1 and blanked vault-2's items.
    expect(sources.refreshStorage).not.toHaveBeenCalled()
    expect(storage.vaultId).toBe('vault-2')
    // The vault payload and the bottle count are not shared state, so they still run.
    expect(sources.refreshVault).toHaveBeenCalledWith('vault-1')
    expect(nukaColaRefresh).toHaveBeenCalledWith('vault-1')
  })

  it('is a no-op for an empty vault id', async () => {
    await invalidateVaultProjections('')

    expect(sources.refreshVault).not.toHaveBeenCalled()
    expect(sources.refreshStorage).not.toHaveBeenCalled()
    expect(nukaColaRefresh).not.toHaveBeenCalled()
  })
})
