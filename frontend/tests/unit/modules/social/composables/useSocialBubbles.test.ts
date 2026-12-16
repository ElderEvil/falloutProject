import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { nextTick } from 'vue'
import { useSocialBubbles, resetSocialBubbles } from '@/modules/social/composables/useSocialBubbles'
import { ambientLine, lastSeenLine, toneFor } from '@/modules/social/models/ambient'
import type { Relationship } from '@/modules/social/models/relationship'

interface TestRelationship {
  id: string
  dweller_1_id: string
  dweller_2_id: string
  ambient_kind: string | null
  ambient_last_at: string | null
  ambient_last_kind?: string | null
  ambient_line?: string | null
}

const state = vi.hoisted(() => ({ store: null as unknown }))

vi.mock('@/modules/social/stores/relationship', async () => {
  const { reactive } = await import('vue')
  const store = reactive({ relationships: [] as TestRelationship[] })
  state.store = store
  return { useRelationshipStore: () => store }
})

const store = () => state.store as { relationships: TestRelationship[] }

const pair = (
  id: string,
  a: string,
  b: string,
  overrides: Partial<TestRelationship> = {}
): TestRelationship => ({
  id,
  dweller_1_id: a,
  dweller_2_id: b,
  ambient_kind: null,
  ambient_last_at: null,
  ...overrides,
})

async function seed(pairs: TestRelationship[]) {
  store().relationships.splice(0, store().relationships.length, ...pairs)
  await nextTick()
  // One quiet pass: first sightings populate the baseline without bubbling.
  bubbles.queue.value = []
}

const bubbles = useSocialBubbles()

beforeEach(async () => {
  bubbles.muted.value = false
  resetSocialBubbles()
  await seed([])
})

describe('useSocialBubbles', () => {
  it('bubbles when a pair gains an ambient kind', async () => {
    await seed([pair('r1', 'd1', 'd2')])
    expect(bubbles.queue.value).toHaveLength(0)

    const next = pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' })
    store().relationships.splice(0, 1, next)
    await nextTick()

    const expected = ambientLine(next as unknown as Relationship)!
    expect(bubbles.queue.value).toHaveLength(1)
    expect(bubbles.queue.value[0]).toMatchObject({
      dweller1Id: 'd1',
      dweller2Id: 'd2',
      text: expected.text,
      tone: expected.tone,
    })
  })

  it('bubbles the LLM-voiced ambient_line when one has landed', async () => {
    await seed([pair('r1', 'd1', 'd2')])

    const next = {
      ...pair('r1', 'd1', 'd2', { ambient_kind: 'bonding', ambient_last_kind: 'bonding' }),
      ambient_line: 'Bunks of a feather.',
    }
    store().relationships.splice(0, 1, next)
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(1)
    expect(bubbles.queue.value[0]).toMatchObject({
      text: 'Bunks of a feather.',
      tone: 'positive',
    })
  })

  it('bubbles a voiced line that lands after the kind change, exactly once', async () => {
    const at = new Date().toISOString()
    const changed = { ambient_kind: 'bonding', ambient_last_kind: 'bonding', ambient_last_at: at }
    await seed([pair('r1', 'd1', 'd2')])
    // The kind changes while the worker has not voiced the row yet: catalog copy bubbles.
    store().relationships.splice(0, 1, pair('r1', 'd1', 'd2', changed))
    await nextTick()
    expect(bubbles.queue.value).toHaveLength(1)

    // A later fetch carries the voiced line for the same, unchanged kind; repeats must not re-bubble.
    for (let fetch = 0; fetch < 3; fetch++) {
      store().relationships.splice(
        0,
        1,
        pair('r1', 'd1', 'd2', { ...changed, ambient_line: 'Bunks of a feather.' })
      )
      await nextTick()
    }

    expect(bubbles.queue.value.map((b) => b.text)).toEqual([
      ambientLine({ ...pair('r1', 'd1', 'd2', changed) } as unknown as Relationship)!.text,
      'Bunks of a feather.',
    ])
  })

  it('stays silent for a voiced line already present at first sighting', async () => {
    const voiced = {
      ambient_kind: 'bonding',
      ambient_last_kind: 'bonding',
      ambient_line: 'Bunks of a feather.',
    }
    await seed([pair('r1', 'd1', 'd2', voiced)])

    store().relationships.splice(0, 1, pair('r1', 'd1', 'd2', voiced))
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(0)
  })

  it('stays silent when the kind is unchanged across ticks', async () => {
    await seed([pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' })])

    // New object, same kind — the deep watch fires, the kind differs not.
    store().relationships.splice(0, 1, pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' }))
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(0)
  })

  it('stays silent for a pair seen for the first time', async () => {
    await seed([pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' })])

    store().relationships.push(pair('r2', 'd3', 'd4', { ambient_kind: 'romance' }))
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(0)
  })

  it('bubbles when a kind changes from one to another', async () => {
    await seed([pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' })])

    store().relationships.splice(0, 1, pair('r1', 'd1', 'd2', { ambient_kind: 'friction' }))
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(1)
    expect(bubbles.queue.value[0]!.tone).toBe(toneFor('friction'))
  })

  it('speaks through the last-seen line when a feud ends', async () => {
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString()
    await seed([pair('r1', 'd1', 'd2', { ambient_kind: 'feud', ambient_last_at: at })])

    // The ending row carries the tombstone timestamp in ambient_last_at (as the API returns it).
    const endedAt = new Date().toISOString()
    store().relationships.splice(
      0,
      1,
      pair('r1', 'd1', 'd2', { ambient_kind: null, ambient_last_at: endedAt })
    )
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(1)
    expect(bubbles.queue.value[0]!.text.startsWith('last seen not speaking')).toBe(true)
    expect(lastSeenLine('feud', at)).toContain('last seen not speaking')
  })

  it('honors the mute preference', async () => {
    await seed([pair('r1', 'd1', 'd2')])
    bubbles.muted.value = true

    store().relationships.splice(0, 1, pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' }))
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(0)
  })

  it('caps the queue at 8, dropping the oldest moment', async () => {
    const pairs = Array.from({ length: 10 }, (_, i) => pair(`r${i}`, `a${i}`, `b${i}`))
    await seed(pairs)

    store().relationships.splice(
      0,
      pairs.length,
      ...pairs.map((p) => ({ ...p, ambient_kind: 'bonding' }))
    )
    await nextTick()

    expect(bubbles.queue.value).toHaveLength(8)
    expect(bubbles.queue.value[0]!.dweller1Id).toBe('a2')
    expect(bubbles.queue.value[7]!.dweller1Id).toBe('a9')
  })

  it('drops the backlog on reset', async () => {
    await seed([pair('r1', 'd1', 'd2')])
    store().relationships.splice(0, 1, pair('r1', 'd1', 'd2', { ambient_kind: 'bonding' }))
    await nextTick()
    expect(bubbles.queue.value).toHaveLength(1)

    resetSocialBubbles()

    expect(bubbles.queue.value).toHaveLength(0)
  })
})
