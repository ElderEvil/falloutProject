import { describe, expect, it } from 'vite-plus/test'
import { neglectLabel, neglectSouring } from '@/modules/social/models/petition'

describe('neglectLabel', () => {
  it.each([
    [0, 3, null],
    [1, 3, 'Ignored 1 tick'],
    [3, 3, 'Ignored 3 ticks'],
    [4, 3, 'Souring — affinity is falling'],
    [1, 0, 'Souring — affinity is falling'],
  ] as const)('%i ticks against a %i tick grace reads %s', (ticks, grace, expected) => {
    expect(neglectLabel(ticks, grace)).toBe(expected)
    expect(neglectSouring(ticks, grace)).toBe(expected === 'Souring — affinity is falling')
  })
})
