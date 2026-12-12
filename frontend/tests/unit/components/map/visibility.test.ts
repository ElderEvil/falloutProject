import { describe, expect, it } from 'vite-plus/test'
import { createCabinet, createLocation } from '../../helpers/mapFixtures'
import { isHintLocation, isKnownLocation, lootDestinations } from '@/modules/map/utils/visibility'

describe('discovery-only visibility', () => {
  it('treats unlocked locations and the home vault as known', () => {
    expect(isKnownLocation({ type: 'discovery', is_unlocked: true })).toBe(true)
    expect(isKnownLocation({ type: 'home_vault', is_unlocked: false })).toBe(true)
    expect(isKnownLocation({ type: 'origin' })).toBe(true)
  })

  it('treats locked non-signal locations as hints', () => {
    expect(isKnownLocation({ type: 'discovery', is_unlocked: false })).toBe(false)
    expect(isHintLocation({ type: 'discovery', is_unlocked: false })).toBe(true)
  })

  it('never treats the home vault or a vault signal as a hint', () => {
    expect(isHintLocation({ type: 'home_vault', is_unlocked: false })).toBe(false)
    expect(isHintLocation({ type: 'vault' })).toBe(false)
    expect(isHintLocation({ type: 'discovery', is_unlocked: true })).toBe(false)
  })
})

describe('lootDestinations', () => {
  it('offers only missing pieces with a known destination in this vault', () => {
    const cabinet = createCabinet()
    const sites = [
      createLocation(),
      createLocation({ id: 'claimed' }),
      createLocation({ id: 'hidden', is_unlocked: false }),
    ]
    expect(lootDestinations(sites, [cabinet])).toEqual(
      new Map([['Missing bobbleheads', new Set(['loc-1'])]])
    )
    expect(lootDestinations(sites.slice(1), [cabinet]).size).toBe(0)
  })

  it('counts each site once per material across repeated rolls and skips home and locked places', () => {
    const roll = {
      item_type: 'junk',
      rarity: 'common',
      junk_types: ['steel'],
      weapon_types: [],
      signature: false,
    }
    const clear_state = {
      clearable: true,
      cleared: false,
      clear_count: 0,
      tier: 1,
      time_remaining_seconds: 0,
      danger: 1,
      min_party: 1,
      required_power: 1,
      complete_power: 2,
      xp_per_survivor: 1,
      loot_preview: [roll, roll],
    }
    const options = lootDestinations(
      [
        createLocation({ id: 'mill', clear_state }),
        createLocation({ id: 'depot', clear_state }),
        createLocation({ id: 'home', type: 'home_vault', clear_state }),
        createLocation({ id: 'hidden', is_unlocked: false, clear_state }),
      ],
      []
    )
    expect(options.get('Steel')).toEqual(new Set(['mill', 'depot']))
    expect(options.get('Junk')).toEqual(new Set(['mill', 'depot']))
  })
})
