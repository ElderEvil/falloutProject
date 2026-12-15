import { describe, expect, it } from 'vite-plus/test'
import {
  AMBIENT_KINDS,
  AMBIENT_KIND_LABEL,
  AMBIENT_LINES,
  ambientLine,
  bubbleLine,
  isAmbientKind,
  lastSeenLine,
  relativeTime,
  toneFor,
} from '@/modules/social/models/ambient'
import type { Relationship } from '@/modules/social/models/relationship'

const pair = (
  ambient_kind?: string | null,
  a = 'dweller-a',
  b = 'dweller-b',
  ambient_last_kind: string | null = ambient_kind ?? null
): Relationship => ({
  id: 'rel-1',
  dweller_1_id: a,
  dweller_2_id: b,
  relationship_type: 'friend',
  affinity: 40,
  shares_room: true,
  ambient_kind,
  ambient_last_kind,
})

describe('toneFor', () => {
  it.each([
    ['bonding', 'positive'],
    ['romance', 'positive'],
    ['quiet_company', 'positive'],
    ['awkward', 'warning'],
    ['friction', 'danger'],
    ['rivalry', 'danger'],
    ['feud', 'danger'],
  ] as const)('reads %s as %s', (kind, tone) => {
    expect(toneFor(kind)).toBe(tone)
  })

  it('has copy for every kind', () => {
    for (const kind of AMBIENT_KINDS) {
      expect(AMBIENT_LINES[kind].length).toBeGreaterThan(0)
      for (const line of AMBIENT_LINES[kind]) expect(line).not.toBe('')
      expect(AMBIENT_KIND_LABEL[kind]).not.toBe('')
    }
  })
})

describe('isAmbientKind', () => {
  it.each([
    ['a known kind', 'bonding', true],
    ['a missing kind', null, false],
    ['an unknown kind', 'picnic', false],
  ] as const)('%s', (_name, value, expected) => {
    expect(isAmbientKind(value)).toBe(expected)
  })
})

describe('ambientLine', () => {
  it('picks one variant from the kind catalog with its tone', () => {
    const line = ambientLine(pair('bonding'))

    expect(line).not.toBeNull()
    expect(AMBIENT_LINES.bonding).toContain(line!.text)
    expect(line!.tone).toBe('positive')
  })

  it('keeps the same variant for a pair across polls', () => {
    const first = ambientLine(pair('romance'))?.text
    const again = ambientLine(pair('romance'))?.text
    const reversed = ambientLine(pair('romance', 'dweller-b', 'dweller-a'))?.text

    expect(first).toBe(again)
    // The row may order its dwellers either way; the pair still reads the same.
    expect(reversed).toBe(first)
  })

  it('spreads variants across pairs so one line does not describe every room', () => {
    const texts = new Set(
      Array.from({ length: 12 }, (_, index) =>
        ambientLine(pair('bonding', `dweller-${index}`, `dweller-${index}-b`))
      ).map((line) => line!.text)
    )

    expect(texts.size).toBeGreaterThan(1)
  })

  it.each([
    ['a pair without a kind', pair(null)],
    ['a pair below the field', pair(undefined)],
    ['a kind the catalog does not know', pair('picnic')],
  ])('returns null for %s', (_name, relationship) => {
    expect(ambientLine(relationship)).toBeNull()
  })
})

describe('bubbleLine', () => {
  it('prefers the LLM-voiced ambient_line over the catalog copy', () => {
    const relationship = { ...pair('bonding'), ambient_line: 'Bunks of a feather.' }

    expect(bubbleLine(relationship)).toBe('Bunks of a feather.')
  })

  it('ignores a voiced line whose journal kind is no longer the current kind', () => {
    // initiate_romance flips the kind without writing a journal row.
    const relationship = {
      ...pair('romance', 'dweller-a', 'dweller-b', 'bonding'),
      ambient_line: 'Bunks of a feather.',
    }

    expect(bubbleLine(relationship)).toBe(ambientLine(relationship)!.text)
  })

  it('falls back to the catalog copy when no line has landed', () => {
    const relationship = pair('bonding')

    expect(bubbleLine(relationship)).toBe(ambientLine(relationship)!.text)
  })

  it('returns null when there is neither a line nor a known kind', () => {
    expect(bubbleLine(pair(null))).toBeNull()
  })
})

describe('relativeTime', () => {
  // Local-constructed base: Intl renders the >=7d fallback in viewer-local time, so a
  // UTC ISO base makes the calendar expectation timezone-dependent. Local noon minus
  // whole-day offsets keeps the expected date stable in every TZ.
  const now = new Date(2026, 11, 14, 12, 0, 0)
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

  it.each([
    ['under two minutes', ago(90_000), 'just now'],
    ['exactly two minutes', ago(120_000), '2 minutes ago'],
    ['just under an hour', ago(59 * 60_000), '59 minutes ago'],
    ['an hour', ago(60 * 60_000), 'an hour ago'],
    ['just under a day', ago(23 * 3_600_000), '23 hours ago'],
    ['a day', ago(24 * 3_600_000), 'a day ago'],
    ['just under a week', ago(6 * 24 * 3_600_000 + 23 * 3_600_000), '6 days ago'],
    ['a week old', ago(8 * 24 * 3_600_000), 'Dec 6'],
  ])('reads a moment %s as %s', (_name, at, expected) => {
    expect(relativeTime(at, now)).toBe(expected)
  })

  it('reads an unparseable moment as nothing', () => {
    expect(relativeTime('not-a-date', now)).toBe('')
  })
})

describe('lastSeenLine', () => {
  // Same local-noon base as relativeTime: the feud case crosses the Intl date
  // fallback, which renders in viewer-local time.
  const now = new Date(2026, 11, 14, 12, 0, 0)

  it.each([
    ['bonding', 'last seen bonding, an hour ago'],
    ['romance', 'last seen romance, 3 hours ago'],
    ['quiet_company', 'last seen quiet company, 2 days ago'],
    ['awkward', 'last seen an awkward silence, just now'],
    ['friction', 'last seen a sharp exchange, 5 days ago'],
    ['rivalry', 'last seen a standoff, 2 minutes ago'],
    ['feud', 'last seen not speaking, Dec 1'],
  ] as const)('remembers %s as %s', (kind, expected) => {
    const offset: Record<AmbientKindCase, number> = {
      bonding: 60 * 60_000,
      romance: 3 * 3_600_000,
      quiet_company: 2 * 24 * 3_600_000,
      awkward: 60_000,
      friction: 5 * 24 * 3_600_000,
      rivalry: 2 * 60_000,
      feud: 13 * 24 * 3_600_000,
    }
    const at = new Date(now.getTime() - offset[kind]).toISOString()
    expect(lastSeenLine(kind, at, now)).toBe(expected)
  })

  it('stays silent when half the memory is missing or unknown', () => {
    const at = new Date(now.getTime() - 3_600_000).toISOString()
    expect(lastSeenLine(null, at, now)).toBeNull()
    expect(lastSeenLine(undefined, at, now)).toBeNull()
    expect(lastSeenLine('picnic', at, now)).toBeNull()
    expect(lastSeenLine('bonding', null, now)).toBeNull()
    expect(lastSeenLine('bonding', undefined, now)).toBeNull()
    expect(lastSeenLine('bonding', 'not-a-date', now)).toBeNull()
  })
})

type AmbientKindCase = (typeof AMBIENT_KINDS)[number]
