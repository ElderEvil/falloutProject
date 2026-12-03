import { describe, expect, it } from 'vite-plus/test'
import { describeRecruitOdds } from '@/modules/rooms/models/radioRecruitOdds'

describe('describeRecruitOdds', () => {
  it('says nothing when the vault has no radio', () => {
    expect(describeRecruitOdds(0, 0, 0)).toBeNull()
  })

  it('names the upgrade while only rare answers are possible', () => {
    expect(describeRecruitOdds(1, 0.04, 0)?.headline).toBe(
      'Tier 1 studio · Rare 4% · Legendary answers need an upgraded studio'
    )
  })

  it('shows both odds once the studio can attract legendaries, including tier 2', () => {
    expect(describeRecruitOdds(2, 0.08, 0.005)?.headline).toBe(
      'Tier 2 studio · Rare 8% · Legendary 0.5%'
    )
    expect(describeRecruitOdds(3, 0.12, 0.015)?.headline).toBe(
      'Tier 3 studio · Rare 12% · Legendary 1.5%'
    )
  })

  it('trims trailing zeros instead of showing a false precision', () => {
    expect(describeRecruitOdds(3, 0.1, 0.02)?.headline).toBe(
      'Tier 3 studio · Rare 10% · Legendary 2%'
    )
  })

  it('never recommends an upgrade that does not exist', () => {
    expect(describeRecruitOdds(3, 0.12, 0)?.headline).toBe('Tier 3 studio · Rare 12%')
  })

  it('qualifies the odds as fresh-recruit odds, because recycling skips the roll', () => {
    expect(describeRecruitOdds(3, 0.12, 0.015)?.note).toBe(
      'Fresh recruits only — recycled survivors keep their own rarity.'
    )
  })
})
