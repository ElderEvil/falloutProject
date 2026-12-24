import { describe, expect, it } from 'vite-plus/test'
import {
  ADULT_AGE_GROUPS,
  hasLowHappiness,
  needsCare,
  type DwellerShort,
  canUseRadaway,
  getDwellerDisplayName,
  getDwellerFigureScale,
  getDwellerPortraitScale,
  getHappinessColor,
  getHappinessLevel,
  isApprentice,
  isAvailableUnassignedDweller,
  isMature,
  isSeverelyIrradiated,
  orderRoomDwellers,
  passesAsHuman,
} from '@/modules/dwellers/models/dweller'

/**
 * Regression: `isMature` checked `age_group === 'adult'` while the backend's
 * `ADULT_AGE_GROUPS` also counts elders, so every elder was refused the wasteland,
 * room assignment, and bulk actions the server would have accepted.
 */
describe('ADULT_AGE_GROUPS', () => {
  it('mirrors the backend set, elders included', () => {
    expect([...ADULT_AGE_GROUPS].sort((a, b) => a.localeCompare(b))).toEqual(['adult', 'elder'])
  })
})

describe('isAvailableUnassignedDweller', () => {
  it.each([
    [{ room_id: null, status: 'idle' }, true],
    [{ room_id: 'room-1', status: 'idle' }, false],
    [{ room_id: null, status: 'fighting' }, false],
    [{ room_id: null, status: 'exploring' }, false],
    [{ room_id: null, status: 'questing' }, false],
    [{ room_id: null, status: 'dead' }, false],
  ] as const)('treats %o as available: %o', (dweller, available) => {
    expect(isAvailableUnassignedDweller(dweller)).toBe(available)
  })
})

describe('isMature', () => {
  it.each([
    ['adult', true],
    ['elder', true],
    ['teen', false],
    ['child', false],
  ] as const)('judges %s maturity as %s', (age_group, mature) => {
    expect(isMature({ age_group })).toBe(mature)
  })
})

describe('passesAsHuman', () => {
  it.each([
    ['human', undefined, true],
    ['synth', 'gen_3', true],
    ['synth', undefined, true],
    ['ghoul', 'sane', false],
    ['super_mutant', 'behemoth', false],
    ['synth', 'gen_1', false],
    ['synth', 'gen_2', false],
  ] as const)('judges %s/%s human-presenting as %s', (race, state_of_being, passes) => {
    expect(passesAsHuman({ visual_attributes: { race, state_of_being } })).toBe(passes)
  })
})

describe('canUseRadaway', () => {
  it.each([
    ['ghoul', undefined, false],
    ['super_mutant', undefined, false],
    ['synth', 'gen_1', false],
    ['synth', 'gen_2', false],
    ['synth', undefined, false],
    ['synth', 'gen_3', true],
    ['human', undefined, true],
    ['unknown', undefined, true],
  ] as const)('judges %s/%s eligibility as %s', (race, state_of_being, eligible) => {
    expect(canUseRadaway({ visual_attributes: { race, state_of_being } })).toBe(eligible)
  })

  it('defaults a missing race to human eligibility', () => {
    expect(canUseRadaway({ visual_attributes: null })).toBe(true)
  })
})

describe('getDwellerDisplayName', () => {
  it.each([
    [{ first_name: 'Lucy', last_name: 'MacLean' }, 'Lucy MacLean'],
    [{ first_name: 'Gary', last_name: null }, 'Gary'],
    [{ first_name: 'Gary' }, 'Gary'],
    [null, ''],
    [undefined, ''],
    [{ first_name: null, last_name: 'Smith' }, ''],
  ] as const)('names %o as %j', (dweller, name) => {
    expect(getDwellerDisplayName(dweller)).toBe(name)
  })
})

describe('isSeverelyIrradiated', () => {
  it.each([
    [50, 100, true],
    [60, 100, true],
    [5, 10, true],
    [49, 100, false],
    [1, 100, false],
    [0, 100, false],
    [null, 100, false],
    [50, 0, false],
  ] as const)('judges radiation %s of %s as severe: %s', (radiation, maxHealth, severe) => {
    expect(isSeverelyIrradiated(radiation, maxHealth)).toBe(severe)
  })
})

describe('happiness', () => {
  it.each([
    [80, 'high'],
    [75, 'high'],
    [74, 'medium'],
    [50, 'medium'],
    [49, 'low'],
    [25, 'low'],
    [24, 'critical'],
  ] as const)('bands %i happiness as %s', (happiness, level) => {
    expect(getHappinessLevel(happiness)).toBe(level)
  })

  it.each([
    [80, 'var(--color-theme-primary)'],
    [60, 'var(--color-terminal-green-dark)'],
    [30, 'var(--color-warning)'],
    [10, 'var(--color-danger)'],
  ] as const)('maps %i happiness to its theme token', (happiness, color) => {
    expect(getHappinessColor(getHappinessLevel(happiness))).toBe(color)
  })
})

describe('roster attention predicates', () => {
  const dweller = {
    status: 'idle',
    health: 100,
    max_health: 100,
    radiation: 0,
    happiness: 50,
    effective_max_health: 100,
  } as DwellerShort

  it.each([
    [{}, false],
    [{ effective_max_health: 120 }, false],
    [{ health: 59, effective_max_health: 120 }, true],
    [{ health: 60, effective_max_health: 120 }, false],
    [{ radiation: 20, effective_max_health: 80 }, true],
    [{ status: 'dead', health: 0, radiation: 20 }, false],
  ] as const)('flags care needs from the 50% ceiling plus radiation (%o)', (patch, care) => {
    expect(needsCare({ ...dweller, ...patch })).toBe(care)
  })

  it.each([
    [{}, false],
    [{ happiness: 49 }, true],
    [{ happiness: 10 }, true],
    [{ status: 'dead', happiness: 10 }, false],
  ] as const)('flags low happiness below the exclusive fifty boundary (%o)', (patch, low) => {
    expect(hasLowHappiness({ ...dweller, ...patch })).toBe(low)
  })
})

describe('orderRoomDwellers', () => {
  it('orders by level, then name, whatever order the roster arrives in', () => {
    const rows = [
      { id: 'c', first_name: 'Cara', level: 4 },
      { id: 'a', first_name: 'Amy', level: 9, apprentice_stat: 'strength' },
      { id: 'b2', first_name: 'Bob', level: 7 },
      { id: 'b1', first_name: 'Abe', level: 7 },
    ]
    const expected = ['b1', 'b2', 'c', 'a']
    // The roster's order follows the Dwellers page sort; a room's order must not.
    expect(orderRoomDwellers(rows).map((d) => d.id)).toEqual(expected)
    expect(orderRoomDwellers([...rows].reverse()).map((d) => d.id)).toEqual(expected)
  })

  it('moves apprentices last', () => {
    const apprentice = { id: 'apprentice', apprentice_stat: 'strength' }
    const workerA = { id: 'worker-a', apprentice_stat: null }
    const workerB = { id: 'worker-b' }

    expect(orderRoomDwellers([apprentice, workerA, workerB]).map((d) => d.id)).toEqual([
      'worker-a',
      'worker-b',
      'apprentice',
    ])
  })

  it.each([
    [{ apprentice_stat: 'strength' }, true],
    [{ apprentice_stat: null }, false],
    [{}, false],
    [null, false],
  ] as const)('detects apprentices by apprentice_stat only (%o)', (dweller, apprentice) => {
    expect(isApprentice(dweller)).toBe(apprentice)
  })
})

describe('standing figure height relative to an adult', () => {
  it.each([
    ['child', 0.6],
    ['teen', 0.85],
    ['adult', 1],
    ['elder', 1],
  ] as const)('scales a %s without requiring visual attributes', (age_group, scale) => {
    expect(getDwellerFigureScale({ age_group })).toBe(scale)
  })
  it.each([
    ['super_mutant', 'mild', 1.1],
    ['super_mutant', 'average', 1.18],
    ['super_mutant', 'behemoth', 1.3],
    ['super_mutant', null, 1.18],
    ['ghoul', 'sane', 1],
    ['synth', 'gen_3', 1],
  ] as const)('scales %s %s', (race, state_of_being, scale) => {
    expect(getDwellerFigureScale({ visual_attributes: { race, state_of_being } })).toBe(scale)
  })
  it('combines height with the portrait scale used by arena, incident and roster figures', () => {
    expect(getDwellerPortraitScale({})).toBe(1)
    expect(getDwellerPortraitScale({ visual_attributes: { height: 'tall' } })).toBeCloseTo(1.04)
    expect(
      getDwellerPortraitScale({
        age_group: 'child',
        visual_attributes: { race: 'human', height: 'short' },
      })
    ).toBeCloseTo(0.8 * 0.96)
    expect(
      getDwellerPortraitScale({
        visual_attributes: { race: 'super_mutant', state_of_being: 'behemoth', height: 'tall' },
      })
    ).toBeCloseTo(1.18 * 1.04)
  })

  it('combines height with age or mutation and defaults missing data to adult size', () => {
    expect(getDwellerFigureScale({})).toBe(1)
    expect(
      getDwellerFigureScale({
        age_group: 'teen',
        visual_attributes: { race: 'human', height: 'short' },
      })
    ).toBeCloseTo(0.85 * 0.96)
    expect(
      getDwellerFigureScale({
        visual_attributes: { race: 'super_mutant', state_of_being: 'behemoth', height: 'tall' },
      })
    ).toBeCloseTo(1.3 * 1.04)
  })
})
