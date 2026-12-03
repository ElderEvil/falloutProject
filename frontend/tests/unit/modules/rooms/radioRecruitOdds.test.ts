import { describe, expect, it } from 'vite-plus/test'
import { describeRecruitOdds } from '@/modules/rooms/models/radioRecruitOdds'

describe('describeRecruitOdds', () => {
  it('says nothing when the vault has no radio', () => {
    expect(describeRecruitOdds(0, 0, 0)).toBeNull()
  })

  it('names the tier-3 requirement while only rare answers are possible', () => {
    expect(describeRecruitOdds(1, 0.04, 0)).toBe('Tier 1 studio · Rare 4% · Legendary: tier-3 studio only')
    expect(describeRecruitOdds(2, 0.08, 0)).toBe('Tier 2 studio · Rare 8% · Legendary: tier-3 studio only')
  })

  it('shows both odds once the studio can attract legendaries', () => {
    expect(describeRecruitOdds(3, 0.12, 0.015)).toBe('Tier 3 studio · Rare 12% · Legendary 1.5%')
  })

  it('trims trailing zeros instead of showing a false precision', () => {
    expect(describeRecruitOdds(3, 0.1, 0.02)).toBe('Tier 3 studio · Rare 10% · Legendary 2%')
    expect(describeRecruitOdds(2, 0.075, 0.005)).toBe('Tier 2 studio · Rare 7.5% · Legendary 0.5%')
  })

  it('keeps a tier-3 studio readable when its legendary chance is switched off', () => {
    expect(describeRecruitOdds(3, 0.12, 0)).toBe('Tier 3 studio · Rare 12%')
  })
})
