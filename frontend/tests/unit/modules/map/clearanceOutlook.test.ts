import { describe, expect, it } from 'vite-plus/test'
import {
  formatPower,
  getClearanceOutlook,
  sumCombatPower,
} from '@/modules/map/utils/clearanceOutlook'
import type { ClearanceProfile } from '@/modules/map/utils/clearanceOutlook'

const base: ClearanceProfile = {
  partyCount: 2,
  partyPower: 10,
  minParty: 2,
  requiredPower: 10,
  completePower: 13,
}

describe('getClearanceOutlook', () => {
  it('blocks a party below the hard minimum even with enormous power', () => {
    expect(getClearanceOutlook({ ...base, partyCount: 1, partyPower: 1000 })).toEqual({
      band: 'blocked',
      shortfall: 1,
    })
  })

  it.each([
    ['below required', 9.99, 'repelled'],
    ['exactly required', 10, 'costly'],
    ['just below complete', 12.99, 'costly'],
    ['exactly complete', 13, 'clean'],
    ['above complete', 20, 'clean'],
  ])('evaluates %s', (_, partyPower, band) => {
    expect(getClearanceOutlook({ ...base, partyPower })?.band).toBe(band)
  })

  it('evaluates fractional thresholds', () => {
    const profile = { ...base, requiredPower: 10.4, completePower: 13.5 }
    expect(getClearanceOutlook({ ...profile, partyPower: 10.39 })?.band).toBe('repelled')
    expect(getClearanceOutlook({ ...profile, partyPower: 13.49 })?.band).toBe('costly')
    expect(getClearanceOutlook({ ...profile, partyPower: 13.5 })?.band).toBe('clean')
  })

  it('keeps float noise below the complete threshold costly', () => {
    const completePower = 6 * 1.3
    expect(completePower).toBeGreaterThan(7.8)
    expect(
      getClearanceOutlook({ ...base, partyPower: 7.8, requiredPower: 6, completePower })?.band
    ).toBe('costly')
  })

  it('reports a shortfall only when blocked', () => {
    expect(getClearanceOutlook({ ...base, partyCount: 1 })?.shortfall).toBe(1)
    expect(getClearanceOutlook(base)?.shortfall).toBe(0)
  })

  it.each([
    ['a zero minimum', { ...base, minParty: 0 }],
    ['zero required power', { ...base, requiredPower: 0 }],
    ['complete below required', { ...base, completePower: 9 }],
    ['a non-finite power', { ...base, partyPower: Number.NaN }],
    ['a non-finite threshold', { ...base, completePower: Number.POSITIVE_INFINITY }],
  ])('returns null for %s', (_, profile) => {
    expect(getClearanceOutlook(profile)).toBeNull()
  })
})

describe('sumCombatPower', () => {
  it('matches the resolver compensated sum at a band boundary', () => {
    const partyPower = sumCombatPower([2.8, 5.6, 4.6])
    expect(partyPower).toBe(13)
    expect(
      getClearanceOutlook({
        partyCount: 3,
        partyPower,
        minParty: 3,
        requiredPower: 10,
        completePower: 13,
      })?.band
    ).toBe('clean')
  })

  it('sums an empty party to zero', () => {
    expect(sumCombatPower([])).toBe(0)
  })
})

describe('formatPower', () => {
  it.each([
    [13, '~13'],
    [12.999, '~12.99'],
    [9.999, '~9.99'],
    [7.8, '~7.8'],
    [6 * 1.3, '~7.8'],
  ])('floors and marks %s as %s', (value, expected) => {
    expect(formatPower(value)).toBe(expected)
  })
})
