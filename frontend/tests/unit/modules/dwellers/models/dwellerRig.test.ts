import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { ASSEMBLED, isAssembledBody } from '@fallout/rigby2d/dwellers'
import {
  GENERIC_RIG_MODELS,
  arenaRigModel,
  dwellerRigModel,
  genericRigModel,
  isGenericRigModel,
  isNamedRig,
  isYouthRigModel,
  makeupFaceDetail,
  YOUTH_RIG_MODELS,
  raceRigModel,
  rigDetailsForAppearance,
} from '@/modules/dwellers/models/dwellerRig'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

const dweller = (overrides: Partial<DwellerShort> = {}): DwellerShort =>
  ({
    id: '11111111-1111-4111-8111-111111111111',
    first_name: 'Ada',
    last_name: 'Lovelace',
    age_group: 'adult',
    gender: 'male',
    rarity: 'common',
    visual_attributes: { race: 'human' },
    ...overrides,
  }) as DwellerShort

interface DwellerTemplate {
  template_id: string
  first_name: string
  last_name?: string | null
  gender?: string | null
  rarity: string
}

const templateDweller = (template: DwellerTemplate): DwellerShort =>
  dweller({
    id: template.template_id,
    first_name: template.first_name,
    last_name: template.last_name ?? null,
    gender: template.gender ?? 'male',
    rarity: template.rarity.toLowerCase() as DwellerShort['rarity'],
  })

const loadTemplates = (file: string): DwellerTemplate[] =>
  JSON.parse(readFileSync(resolve('..', 'backend', 'app', 'data', 'dwellers', file), 'utf8'))

describe('assembled preset wiring', () => {
  it('keeps every assembled humanoid display name on the named rig path', () => {
    const roster = Object.entries(ASSEMBLED.characters).filter(([id]) => !isYouthRigModel(id))
    expect(roster.length).toBe(Object.keys(ASSEMBLED.characters).length - YOUTH_RIG_MODELS.length)
    const missing = roster.filter(([, character]) => !isNamedRig(character.name))
    expect(missing.map(([, character]) => character.name)).toEqual([])
  })

  it('maps all 27 quest presets and legacy aliases by name', () => {
    const quest = Object.values(ASSEMBLED.characters).filter((character) =>
      String(character.preset).startsWith('Q_')
    )
    expect(quest).toHaveLength(27)
    const mismatched = quest.filter((character) => {
      const model = dwellerRigModel(dweller({ first_name: character.name, last_name: null }))
      return model?.trim().toLowerCase() !== character.name.toLowerCase()
    })
    expect(mismatched.map((character) => character.name)).toEqual([])
    const rosterNames = new Set(
      Object.values(ASSEMBLED.characters).map((character) => character.name.toLowerCase())
    )
    for (const [alias, target] of [
      ['Colonel Autumn', 'Augustus Autumn'],
      ['Dr. Li', 'Madison Li'],
      ['Elder Lyons', 'Owyn Lyons'],
    ]) {
      expect(isNamedRig(alias)).toBe(true)
      expect(rosterNames.has(target.toLowerCase())).toBe(true)
      const [first, ...rest] = alias.split(' ')
      const model = dwellerRigModel(
        dweller({ rarity: 'legendary', first_name: first, last_name: rest.join(' ') })
      )
      expect(model).toBe(alias.toLowerCase())
    }
    expect(
      dwellerRigModel(dweller({ rarity: 'legendary', first_name: 'Snip', last_name: 'Snip' }))
    ).toBe('snip snip')
  })

  it('routes every backend rare and legendary template to a named or stable generic rig', () => {
    const raresWithoutPreset = new Set(
      [
        'Alexander Miller',
        'Amy Chandler',
        'Benjamin Price',
        'Brian Drake',
        'Bruce White',
        'Christopher Ford',
        'Dylan Adams',
        'Gabriel Davis',
        'Gabriel Hill',
        'Jack',
        'Jason Snow',
        'Jesse Warner',
        'Joan Frosts',
        'Johnny Bishop',
        'Jonathan',
        'Kathleen Jackson',
        'Kathryn King',
        'Kyle Knight',
        'Patrick Davis',
        'Richard Grant',
        'Sean Armstrong',
        'Stuart Monaghan',
        'Theresa Davidson',
        'Thong Yin',
        'Wes Englund',
        'William Warner',
      ].map((name) => name.toLowerCase())
    )
    const badRare = loadTemplates('rare.json')
      .filter((template) => {
        const fullName = `${template.first_name} ${template.last_name ?? ''}`.trim()
        const model = dwellerRigModel(templateDweller(template))
        if (raresWithoutPreset.has(fullName.toLowerCase())) {
          return !model || !isGenericRigModel(model)
        }
        return model !== fullName
      })
      .map((template) => template.template_id)
    expect(badRare).toEqual([])

    const badLegendary = loadTemplates('legendary.json')
      .filter((template) => {
        const fullName = `${template.first_name} ${template.last_name ?? ''}`.trim()
        return (
          !isNamedRig(fullName) ||
          dwellerRigModel(templateDweller(template)) !== fullName.toLowerCase()
        )
      })
      .map((template) => template.template_id)
    expect(badLegendary).toEqual([])

    const badRewards = loadTemplates('quest_rewards.json')
      .filter((template) => {
        const fullName = `${template.first_name} ${template.last_name ?? ''}`.trim()
        return (
          !isNamedRig(fullName) ||
          dwellerRigModel(templateDweller(template)) !== fullName.toLowerCase()
        )
      })
      .map((template) => template.template_id)
    expect(badRewards).toEqual([])
  })
})

describe('generic dweller rigs', () => {
  it('keeps all twenty extracted presets wired to the assembled atlas', () => {
    expect(GENERIC_RIG_MODELS).toHaveLength(20)
    expect(new Set(GENERIC_RIG_MODELS).size).toBe(20)
    for (const id of GENERIC_RIG_MODELS) {
      expect(isGenericRigModel(id)).toBe(true)
      expect(isAssembledBody(id)).toBe(true)
      expect(ASSEMBLED.characters[id].preset).not.toMatch(/^L_|^Q_/)
    }
  })

  it('picks a stable, sex-matched generic preset for a dweller id', () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const male = genericRigModel(id, 'male')
    const female = genericRigModel(id, 'female')
    expect(male).toBe(genericRigModel(id, 'male'))
    expect(ASSEMBLED.characters[male].sex).toBe('male')
    expect(ASSEMBLED.characters[female].sex).toBe('female')
    expect(male).not.toMatch(/^quest-/)
    expect(female).not.toMatch(/^quest-/)
  })

  it('keeps legendary dwellers on their named rig and aliases', () => {
    expect(
      dwellerRigModel(dweller({ rarity: 'legendary', first_name: 'Piper', last_name: null }))
    ).toBe('piper')
    expect(
      dwellerRigModel(dweller({ rarity: 'legendary', first_name: 'Colonel', last_name: 'Autumn' }))
    ).toBe('colonel autumn')
  })

  it('animates legendary dwellers who have no preset of their own', () => {
    // Bred and promoted legendaries keep ordinary names; they used to freeze into a still portrait.
    for (const first_name of ['Christopher', 'Nicholas']) {
      const model = dwellerRigModel(dweller({ rarity: 'legendary', first_name, last_name: null }))
      expect(isGenericRigModel(model!)).toBe(true)
    }
  })

  it('maps ordinary adult humanoids and human-passing synths to generic rigs', () => {
    expect(dwellerRigModel(dweller())).toBe(genericRigModel(dweller().id, 'male'))
    expect(dwellerRigModel(dweller({ age_group: 'elder', gender: 'female' }))).toBe(
      genericRigModel(dweller().id, 'female')
    )
    expect(
      dwellerRigModel(dweller({ visual_attributes: { race: 'synth', state_of_being: 'gen_3' } }))
    ).toBe(genericRigModel(dweller().id, 'male'))
  })

  it('maps human children and teens to child/teen rigs and leaves non-human ones on the fallback', () => {
    expect(dwellerRigModel(null)).toBeUndefined()
    expect(dwellerRigModel(dweller({ age_group: 'child', gender: 'male' }))).toBe('child-male')
    expect(dwellerRigModel(dweller({ age_group: 'child', gender: 'female' }))).toBe('child-female')
    expect(dwellerRigModel(dweller({ age_group: 'teen', gender: 'male' }))).toBe('teen-male')
    expect(dwellerRigModel(dweller({ age_group: 'teen', gender: 'female' }))).toBe('teen-female')
    expect(
      dwellerRigModel(dweller({ age_group: 'child', visual_attributes: { race: 'ghoul' } }))
    ).toBeUndefined()
  })
})

describe('named and arena rig models', () => {
  it('keeps rare template names on their matching modular presets', () => {
    expect(
      dwellerRigModel(
        dweller({ rarity: 'rare', first_name: 'Frank', last_name: 'Blitzer', gender: 'male' })
      )
    ).toBe('Frank Blitzer')
    expect(
      dwellerRigModel(
        dweller({ rarity: 'rare', first_name: 'Victoria', last_name: 'Watts', gender: 'female' })
      )
    ).toBe('Victoria Watts')
    expect(arenaRigModel({ id: 'x', name: 'Piper', gender: 'female' })).toBe('Piper')
    expect(arenaRigModel({ id: 'x', name: 'Frank Blitzer', gender: 'male' })).toBe('Frank Blitzer')
  })

  it('maps unnamed arena fighters to sex-matched generic rigs and skips non-humans', () => {
    const id = '33333333-3333-4333-8333-333333333333'
    expect(arenaRigModel({ id, name: 'Alice', gender: 'female' })).toBe(
      genericRigModel(id, 'female')
    )
    expect(arenaRigModel({ id, name: 'Bob', gender: 'male' })).toBe(genericRigModel(id, 'male'))
    expect(arenaRigModel({ id, name: 'Ghoul', race: 'ghoul' })).toBe('ghoul-male-sane')
    expect(arenaRigModel({ id, name: 'Kid', age_group: 'child', gender: 'female' })).toBe(
      'child-female'
    )
    expect(arenaRigModel({ id, name: 'Teen', age_group: 'teen', gender: 'male' })).toBe('teen-male')
    expect(arenaRigModel(null)).toBeUndefined()
  })
})

it.each([
  ['male', 'Pale', 'greaser-male'],
  ['male', 'Tan', 'wrestler-male'],
  ['male', 'Brown', 'survivor-male'],
  ['male', 'Ebony', 'sports-fan-male'],
  ['female', 'Pale', 'movie-fan-female'],
  ['female', 'Tan', 'engineer-female'],
  ['female', 'Brown', 'surgeon-female'],
  ['female', 'Ebony', 'soldier-female'],
])('matches %s %s residents to the same palette in the vault and arena', (gender, tone, model) => {
  const sex = gender === 'male' ? 'Male' : 'Female'
  const thumbnail_url = `/static/dweller_thumbnails/variants/adult/FOS_Dw_Default_Human_${sex}_Skin${tone}_HairRed.webp`
  const attrs = { race: 'human', skin_tone: tone }
  expect(dwellerRigModel(dweller({ gender, visual_attributes: attrs }))).toBe(model)
  expect(arenaRigModel({ id: 'other', name: 'Ada', gender, thumbnail_url })).toBe(model)
})

it('uses saved tone aliases and preserves named identities', () => {
  const visual_attributes = { race: 'human', skin_tone: 'Dark Brown' }
  expect(dwellerRigModel(dweller({ rarity: 'rare', visual_attributes }))).toBe('survivor-male')
  expect(
    dwellerRigModel(dweller({ first_name: 'Frank', last_name: 'Blitzer', visual_attributes }))
  ).toBe('Frank Blitzer')
})

describe('raceRigModel', () => {
  const person = (race: string, state?: string, extra: object = {}) => ({
    id: 'd1',
    gender: 'male',
    visual_attributes: { race, state_of_being: state },
    ...extra,
  })
  const portrait = (file: string) => ({ image_url: `/static/dweller_images/base/${file}.webp` })

  it.each([
    [person('ghoul', 'feral'), 'ghoul-male-feral'],
    [person('ghoul', undefined, { gender: 'female' }), 'ghoul-female-sane'],
    [person('super_mutant', 'behemoth'), 'supermutant-male-behemoth'],
    [person('synth', 'gen_1', { gender: 'female' }), 'synth-gen1'],
    [person('synth', 'gen_2', { gender: 'female' }), 'synth-female-gen2'],
  ])('falls back to race, state and gender (%#)', (dweller, model) => {
    expect(dwellerRigModel(dweller)).toBe(model)
  })

  it('matches the stock portrait shown beside the actor', () => {
    const alt = portrait('FOS_Dw_Default_SuperMutant_Male_Mild_Alt')
    expect(dwellerRigModel(person('super_mutant', 'mild', alt))).toBe('supermutant-male-mild-alt')
  })

  it('never reveals a synth that passes as human', () => {
    const drawn = portrait('FOS_Dw_Default_Synth_Male_Gen3')
    for (const state of ['gen_3', undefined]) {
      expect(raceRigModel(person('synth', state, drawn))).toBeUndefined()
      expect(isGenericRigModel(dwellerRigModel(person('synth', state, drawn))!)).toBe(true)
    }
  })

  it('keeps named presets, children and humans on their own rigs', () => {
    const named = person('ghoul', 'sane', { first_name: 'The', last_name: 'Ghoul' })
    expect(dwellerRigModel({ ...named, rarity: 'legendary' })).toBe('the ghoul')
    expect(dwellerRigModel({ ...named, rarity: 'rare' })).toBe('The Ghoul')
    expect(dwellerRigModel(person('ghoul', 'sane', { age_group: 'child' }))).toBeUndefined()
    expect(raceRigModel(person('human'))).toBeUndefined()
  })
})

describe('rig appearance details', () => {
  it.each([
    ['dark', 'makeup-06'],
    ['smoky eyeshadow', 'makeup-06'],
    ['glitter', 'glitter'],
    ['skull', 'skull'],
    ['war paint', 'face-paint'],
    ['green festival', 'makeup-02'],
    ['kiss marks', 'makeup-04'],
    ['freckles', 'makeup-03'],
    ['soft liner', 'makeup-05'],
    ['classic', 'makeup'],
    ['', undefined],
    ['none', undefined],
    ['natural', undefined],
  ] as const)('maps makeup %j to %s', (makeup, expected) => {
    expect(makeupFaceDetail(makeup)).toBe(expected)
  })

  it('maps supported distinguishing features to existing face and jewelry art', () => {
    expect(
      rigDetailsForAppearance({
        distinguishing_features: [
          'battle scar',
          'eyepatch',
          'freckles',
          'mole',
          'rose tattoo',
          'ear piercing',
          'septum piercing',
          'lip ring',
        ],
      })
    ).toEqual({
      faceDetails: ['scar', 'eyepatch', 'freckles'],
      earrings: 'stud',
      septum: 'ring',
      lip: 'labret',
      tattoo: 'rose',
    })
    expect(
      rigDetailsForAppearance({
        makeup: 'glitter',
        distinguishing_features: [
          'atom tattoo',
          'nose horseshoe piercing',
          'cuff piercing',
          'birthmark',
        ],
      })
    ).toEqual({
      faceDetails: ['glitter'],
      septum: 'horseshoe',
      lip: 'cuff',
      tattoo: 'atom',
    })
    expect(
      rigDetailsForAppearance({ distinguishing_features: ['bolt tattoo', 'prosthetic limb'] })
    ).toEqual({
      faceDetails: [],
      tattoo: 'bolt',
    })
    expect(rigDetailsForAppearance({})).toEqual({ faceDetails: [] })
  })

  it.each([
    ['skull tattoo', { faceDetails: [], tattoo: 'rose' }],
    ['skull face paint', { faceDetails: ['face-paint', 'skull'] }],
    ['skull', { faceDetails: ['skull'] }],
    ['skull necklace', { faceDetails: [] }],
    ['red scarf', { faceDetails: [] }],
    ['scar on left arm', { faceDetails: [] }],
    ['burn_scar', { faceDetails: ['scar'] }],
    ['Scarred cheek', { faceDetails: ['scar'] }],
    ['mole on neck', { faceDetails: [] }],
    ['eye_patch', { faceDetails: ['eyepatch'] }],
    ['piercing eyes', { faceDetails: [] }],
    ['piercing blue gaze', { faceDetails: [] }],
    ['piercing', { faceDetails: [], earrings: 'stud' }],
    ['multiple piercings', { faceDetails: [], earrings: 'stud' }],
    ['eyebrow piercing', { faceDetails: [] }],
    ['earrings', { faceDetails: [], earrings: 'stud' }],
    ['gold hoop earrings', { faceDetails: [], earrings: 'hoop' }],
    ['ear cuff', { faceDetails: [], earrings: 'stud' }],
    ['nose_ring', { faceDetails: [], septum: 'ring' }],
    ['heart lip ring', { faceDetails: [], lip: 'labret' }],
    ['snake bites', { faceDetails: [], lip: 'bites' }],
    ['mosquito bites', { faceDetails: [] }],
    ['wedding ring', { faceDetails: [] }],
  ])('maps the feature %j without false matches', (feature, expected) => {
    expect(rigDetailsForAppearance({ distinguishing_features: [feature] })).toEqual(expected)
  })

  it.each([
    ['Glasses', ['glasses']],
    ['Round Glasses', ['round-glasses']],
    ['cat-eye glasses', ['cat-eye-glasses']],
    ['Sunglasses', ['sunglasses']],
    ['Aviators', ['aviators']],
    ['Goggles', ['goggles']],
    ['Monocle', ['monocle']],
    ['Surgical Mask', ['surgical-mask']],
    ['Bandit Mask', ['bandit-mask']],
    ['Clown Nose', ['clown-nose']],
    ['Goggles (worn on forehead)', []],
    ['Gas Mask', []],
    ['magnifying glasses', []],
    ['Pistol', []],
    ['None', []],
  ])('maps the accessory %s', (accessory, faceDetails) => {
    expect(rigDetailsForAppearance({ accessory })).toEqual({ faceDetails })
  })

  it('wears one accessory over scars and wrinkles', () => {
    expect(
      rigDetailsForAppearance(
        {
          accessory: 'Monocle',
          distinguishing_features: ['wears glasses', 'scar across the nose', 'scar over left eye'],
        },
        { elder: true }
      ).faceDetails
    ).toEqual(['wrinkles', 'scar-nose', 'scar-eye', 'monocle'])
    expect(
      rigDetailsForAppearance({ distinguishing_features: ['thick glasses'] }).faceDetails
    ).toEqual(['glasses'])
  })

  it('hides mouth and nose jewelry behind a surgical mask', () => {
    expect(
      rigDetailsForAppearance({
        accessory: 'Surgical Mask',
        distinguishing_features: ['lip ring', 'septum piercing', 'ear piercing'],
      })
    ).toEqual({ faceDetails: ['surgical-mask'], earrings: 'stud' })
  })

  it('keeps missing and unsupported features out of the rig look', () => {
    expect(rigDetailsForAppearance(null)).toEqual({ faceDetails: [] })
    expect(
      rigDetailsForAppearance({ distinguishing_features: ['birthmark', 'prosthetic limb', ''] })
    ).toEqual({ faceDetails: [] })
  })
})
