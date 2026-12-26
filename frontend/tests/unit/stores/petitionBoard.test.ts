import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import type { Overseer, PetitionBoard } from '@/modules/social/models/petition'

const { getBoard, appoint, issueOrder } = vi.hoisted(() => ({
  issueOrder: vi.fn(),
  getBoard: vi.fn(),
  appoint: vi.fn(),
}))

vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { getBoard, rule: vi.fn() } }))
vi.mock('@/modules/social/api/overseer', () => ({
  overseerApi: { appoint, issueOrder, recall: vi.fn() },
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const vacant: PetitionBoard = { capacity: 1, overseer: null, cases: [] }
const seated: PetitionBoard = {
  capacity: 2,
  overseer: { dweller_id: 'dweller-1', name: 'Nora', authority: 9 },
  cases: [],
}

const seat = (dwellerId: string): Overseer => ({
  dweller_id: dwellerId,
  name: 'Nora',
  authority: 9,
})

describe('petition board store seat changes', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('discards a board read started before issuance', async () => {
    const store = usePetitionBoardStore()
    const late = deferred<PetitionBoard>()
    getBoard.mockResolvedValueOnce(seated).mockReturnValueOnce(late.promise)
    await store.fetchBoard('vault-1')
    const reading = store.fetchBoard('vault-1')
    const orders = { active_key: 'rest_day' }
    issueOrder.mockResolvedValueOnce(orders)
    await store.issueOrder('vault-1', 'rest_day', 'dweller-1')
    late.resolve(seated)
    await reading
    expect(store.boardFor('vault-1')?.orders).toEqual(orders)
  })

  it('does not fetch or store the old vault board when an appoint resolves after a switch', async () => {
    const store = usePetitionBoardStore()
    const pendingSeat = deferred<Overseer>()
    appoint.mockReturnValue(pendingSeat.promise)
    getBoard.mockImplementation((vaultId: string) =>
      Promise.resolve(vaultId === 'vault-a' ? seated : vacant)
    )

    const pending = store.appoint('vault-a', 'dweller-1')
    await store.fetchBoard('vault-b')

    pendingSeat.resolve(seat('dweller-1'))
    await pending

    expect(getBoard).toHaveBeenCalledTimes(1)
    expect(getBoard).not.toHaveBeenCalledWith('vault-a')
    expect(store.boardFor('vault-a')).toBeNull()
    expect(store.boardFor('vault-b')).toEqual(vacant)
  })

  it('keeps acting true until the newest of two overlapping seat changes completes', async () => {
    const store = usePetitionBoardStore()
    const first = deferred<Overseer>()
    const second = deferred<Overseer>()
    appoint.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    getBoard.mockResolvedValue(vacant)

    const older = store.appoint('vault-1', 'dweller-1')
    const newer = store.appoint('vault-1', 'dweller-2')
    expect(store.acting).toBe(true)

    first.resolve(seat('dweller-1'))
    await older
    expect(store.acting).toBe(true)

    second.resolve(seat('dweller-2'))
    await newer
    expect(store.acting).toBe(false)
  })
})

describe('petition board seat offers', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('clears the offer the appointment answered', async () => {
    const store = usePetitionBoardStore()
    appoint.mockResolvedValue(seat('dweller-1'))
    getBoard.mockResolvedValue(vacant)

    store.offerSeat('vault-1', 'dweller-1', 'Nora')
    await store.appoint('vault-1', 'dweller-1')

    expect(store.seatOffer).toBeNull()
  })

  it('leaves a newer offer intact when the older appointment resolves', async () => {
    const store = usePetitionBoardStore()
    const pending = deferred<Overseer>()
    appoint.mockReturnValue(pending.promise)
    getBoard.mockResolvedValue(vacant)

    store.offerSeat('vault-1', 'dweller-1', 'Nora')
    const seating = store.appoint('vault-1', 'dweller-1')
    store.offerSeat('vault-1', 'dweller-2', 'Hank')
    pending.resolve(seat('dweller-1'))
    await seating

    expect(store.seatOffer).toEqual({ vaultId: 'vault-1', dwellerId: 'dweller-2', name: 'Hank' })
  })
})

describe('petition board event refresh', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('refreshes the current loaded board', async () => {
    const store = usePetitionBoardStore()
    getBoard.mockResolvedValue(seated)
    await store.fetchBoard('vault-a')

    store.refreshIfCurrent('vault-a')

    expect(getBoard).toHaveBeenCalledTimes(2)
    expect(getBoard).toHaveBeenLastCalledWith('vault-a')
    await Promise.resolve()
  })

  it('does not let a cached other vault supersede an in-flight read', async () => {
    const store = usePetitionBoardStore()
    getBoard.mockResolvedValueOnce(seated)
    await store.fetchBoard('vault-a')

    const pendingB = deferred<PetitionBoard>()
    getBoard.mockReturnValueOnce(pendingB.promise)
    const loadingB = store.fetchBoard('vault-b')
    expect(getBoard).toHaveBeenCalledTimes(2)

    store.refreshIfCurrent('vault-a')

    expect(getBoard).toHaveBeenCalledTimes(2)
    pendingB.resolve(vacant)
    await loadingB
    expect(store.boardFor('vault-b')).toEqual(vacant)
    expect(store.boardFailedFor('vault-b')).toBe(false)
    expect(store.boardFor('vault-a')).toBeNull()
  })

  it('does nothing while the current vault has no loaded board', () => {
    const store = usePetitionBoardStore()

    store.refreshIfCurrent('vault-a')

    expect(getBoard).not.toHaveBeenCalled()
  })
})
