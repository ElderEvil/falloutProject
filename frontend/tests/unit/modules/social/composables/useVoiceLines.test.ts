import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { nextTick } from 'vue'
import { useVoiceLines, disposeVoiceLines } from '@/modules/social/composables/useVoiceLines'

const state = vi.hoisted(() => ({
  created: [] as {
    url: string
    event: { value: unknown }
    start: ReturnType<typeof vi.fn>
    stopReconnect: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
  }[],
  useSse: (url: string) => {
    const { ref } = require('vue')
    const event = ref(null)
    const handle = {
      url,
      event,
      start: vi.fn(async () => undefined),
      stopReconnect: vi.fn(),
      close: vi.fn(),
    }
    state.created.push(handle)
    return handle
  },
}))

vi.mock('@/core/composables/useEventStream', () => ({ useSse: state.useSse }))
vi.mock('@/core/utils/authToken', () => ({ getAuthToken: () => 'tok' }))

function voiceLine(d1: string, d2: string, line: string) {
  return { event: 'tick', id: null, data: { type: 'voice_line', dweller_1_id: d1, dweller_2_id: d2, line } }
}

beforeEach(async () => {
  disposeVoiceLines()
  state.created.length = 0
})

describe('useVoiceLines', () => {
  it('opens one shared subscription per vault and stores a voice_line event', async () => {
    useVoiceLines('vault-1')
    await nextTick()
    const stream = state.created[0]
    expect(stream.url).toContain('/api/v1/stream/game/vault-1/ticks')

    stream.event.value = voiceLine('A', 'B', 'Bunks of a feather.')
    await nextTick()

    expect(useVoiceLines('vault-1').lineFor('A', 'B')).toBe('Bunks of a feather.')
    // The pair key is order-independent: the same line answers either ordering.
    expect(useVoiceLines('vault-1').lineFor('B', 'A')).toBe('Bunks of a feather.')
  })

  it('shares one stream across callers, not one per room', async () => {
    useVoiceLines('vault-1')
    useVoiceLines('vault-1')
    await nextTick()

    expect(state.created).toHaveLength(1)
  })

  it('ignores tick events that are not voice_line, and unmatched pairs stay absent', async () => {
    useVoiceLines('vault-1')
    await nextTick()
    const stream = state.created[0]

    stream.event.value = { event: 'tick', id: null, data: { type: 'game_tick', results: {} } }
    await nextTick()
    stream.event.value = voiceLine('A', 'B', 'Bunks of a feather.')
    await nextTick()

    expect(useVoiceLines('vault-1').lineFor('A', 'C')).toBeNull()
  })

  it('drops every line and stream on dispose', async () => {
    useVoiceLines('vault-1')
    await nextTick()
    state.created[0].event.value = voiceLine('A', 'B', 'Bunks of a feather.')
    await nextTick()
    expect(useVoiceLines('vault-1').lineFor('A', 'B')).toBe('Bunks of a feather.')

    disposeVoiceLines()

    expect(useVoiceLines('vault-1').lineFor('A', 'B')).toBeNull()
  })
})
