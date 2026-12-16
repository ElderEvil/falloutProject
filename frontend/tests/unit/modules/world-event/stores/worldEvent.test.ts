import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { setActivePinia, createPinia } from 'pinia'
import { handleStoreError } from '@/core/utils/errorHandler'
import { worldEventService } from '@/modules/world-event/services/worldEventService'
import { useWorldEventStore } from '@/modules/world-event/stores/worldEvent'

vi.mock('@/core/utils/errorHandler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/utils/errorHandler')>()),
  handleStoreError: vi.fn(),
}))

vi.mock('@/modules/world-event/services/worldEventService', () => ({
  worldEventService: { getEvent: vi.fn() },
}))

describe('world event store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('builds the bounty ladder from the tiered reward and marks the reached tiers', async () => {
    vi.mocked(worldEventService.getEvent).mockResolvedValue({
      event_id: 'e1',
      target_amount: 8,
      progress_amount: 4,
      participant_count: 2,
      contribution: 1,
      reward: [
        { at: 2, reward_type: 'caps', amount: 100 },
        { at: 4, reward_type: 'caps', amount: 200 },
        { at: 8, reward_type: 'caps', amount: 400 },
      ],
    })
    const store = useWorldEventStore()
    await store.load('v1')

    expect(store.progressPercent).toBe(50)
    expect(store.tiers).toEqual([
      { at: 2, caps: 100, reached: true },
      { at: 4, caps: 200, reached: true },
      { at: 8, caps: 400, reached: false },
    ])
  })

  it('keeps a failed background poll silent', async () => {
    vi.mocked(worldEventService.getEvent).mockRejectedValue(new Error('offline'))
    const store = useWorldEventStore()

    await expect(store.load('v1', { silent: true })).resolves.toBeUndefined()
    expect(handleStoreError).not.toHaveBeenCalled()
  })

  it('drops a slow response for a vault the player already left', async () => {
    let resolveA: (value: unknown) => void = () => {}
    vi.mocked(worldEventService.getEvent)
      .mockReturnValueOnce(new Promise((resolve) => (resolveA = resolve)) as never)
      .mockResolvedValueOnce({ event_id: 'e1', contribution: 7 } as never)
    const store = useWorldEventStore()

    const first = store.load('vault-a')
    await store.load('vault-b')
    resolveA({ event_id: 'e1', contribution: 1 })
    await first

    expect(store.vaultId).toBe('vault-b')
    expect(store.event?.contribution).toBe(7)
  })
})
