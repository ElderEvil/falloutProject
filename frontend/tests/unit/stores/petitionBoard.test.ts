import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import type { Overseer, PetitionBoard } from '@/modules/social/models/petition'

const { getBoard, appoint } = vi.hoisted(() => ({ getBoard: vi.fn(), appoint: vi.fn() }))

vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { getBoard, rule: vi.fn() } }))
vi.mock('@/modules/social/api/overseer', () => ({
  overseerApi: { appoint, recall: vi.fn() },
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
