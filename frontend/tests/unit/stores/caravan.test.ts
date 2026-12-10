import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { useCaravanStore } from '@/modules/caravan/stores/caravan'
import { caravanService } from '@/modules/caravan/services/caravanService'
import type {
  CaravanBuyResult,
  CaravanState,
  CaravanStockLine,
} from '@/modules/caravan/services/caravanService'

const authState = vi.hoisted(() => ({ generation: 0 }))
const applyCaps = vi.hoisted(() => vi.fn())

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({
    get sessionGeneration() {
      return authState.generation
    },
  }),
}))

vi.mock('@/modules/vault/stores/vault', () => ({
  useVaultStore: () => ({ applyCaps }),
}))

vi.mock('@/modules/caravan/services/caravanService', () => ({
  caravanService: {
    fetchState: vi.fn(),
    buy: vi.fn(),
  },
}))

vi.mock('@/core/utils/errorHandler', () => ({
  handleStoreError: vi.fn(() => 'error'),
}))

const line = (name = 'Sword'): CaravanStockLine => ({
  item_name: name,
  rarity: 'common',
  item_type: 'weapon',
  quantity: 2,
  remaining: 2,
  unit_price: 10,
})

const stateFor = (caps = 100): CaravanState => ({
  status: 'in_town',
  merchant: { id: 'merchant', name: 'Trader', title: 'Wandering merchant', specialty: 'weapons' },
  stock: [line()],
  bottle_caps: caps,
  departure_at: '2026-12-10T12:00:00Z',
  next_arrival_at: '2026-12-10T16:00:00Z',
})

const receipt = (caps = 90): CaravanBuyResult => ({
  item_name: 'Sword',
  quantity: 1,
  caps_spent: 10,
  bottle_caps: caps,
  remaining: 1,
})

describe('caravan store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authState.generation = 0
    setActivePinia(createPinia())
  })

  it('ignores a late load after switching vaults', async () => {
    const old = Promise.withResolvers<CaravanState>()
    vi.mocked(caravanService.fetchState)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(stateFor(200))
    const store = useCaravanStore()

    const stale = store.load('vault-a')
    await store.load('vault-b')
    old.resolve(stateFor(100))
    await stale

    expect(store.vaultId).toBe('vault-b')
    expect(store.state?.bottle_caps).toBe(200)
  })

  it('folds the receipt into the shelf and the canonical vault balance', async () => {
    vi.mocked(caravanService.fetchState).mockResolvedValue(stateFor())
    vi.mocked(caravanService.buy).mockResolvedValue(receipt())
    const store = useCaravanStore()
    await store.load('vault-a')

    const result = await store.buy('Sword', 1)

    expect(result?.bottle_caps).toBe(90)
    expect(store.state?.bottle_caps).toBe(90)
    expect(store.stock[0]?.remaining).toBe(1)
    expect(applyCaps).toHaveBeenCalledWith('vault-a', 90)
  })

  it('refuses an overlapping purchase while one is pending', async () => {
    const pending = Promise.withResolvers<CaravanBuyResult>()
    vi.mocked(caravanService.fetchState).mockResolvedValue(stateFor())
    vi.mocked(caravanService.buy).mockReturnValueOnce(pending.promise)
    const store = useCaravanStore()
    await store.load('vault-a')

    const first = store.buy('Sword', 1)
    expect(await store.buy('Sword', 1)).toBeNull()
    expect(caravanService.buy).toHaveBeenCalledTimes(1)

    pending.resolve(receipt())
    await first
  })

  it('applies a late receipt to its own vault, not the page now open', async () => {
    const pending = Promise.withResolvers<CaravanBuyResult>()
    vi.mocked(caravanService.fetchState).mockImplementation(async (id) =>
      stateFor(id === 'vault-a' ? 100 : 200)
    )
    vi.mocked(caravanService.buy).mockReturnValueOnce(pending.promise)
    const store = useCaravanStore()
    await store.load('vault-a')

    const buying = store.buy('Sword', 1)
    await store.load('vault-b')
    pending.resolve(receipt())

    expect(await buying).toBeNull()
    expect(store.state?.bottle_caps).toBe(200)
    expect(applyCaps).toHaveBeenCalledWith('vault-a', 90)
  })

  it('drops a receipt after an account switch', async () => {
    const pending = Promise.withResolvers<CaravanBuyResult>()
    vi.mocked(caravanService.fetchState).mockResolvedValue(stateFor())
    vi.mocked(caravanService.buy).mockReturnValueOnce(pending.promise)
    const store = useCaravanStore()
    await store.load('vault-a')

    const buying = store.buy('Sword', 1)
    authState.generation += 1
    pending.resolve(receipt())

    expect(await buying).toBeNull()
    expect(store.state?.bottle_caps).toBe(100)
    expect(applyCaps).not.toHaveBeenCalled()
  })
})
