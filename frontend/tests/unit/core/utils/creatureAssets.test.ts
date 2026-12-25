import { describe, expect, it } from 'vite-plus/test'
import {
  creatureSeed,
  getCreatureImagePath,
  getCreatureRigKey,
  invaderLookFor,
  isRaiderLook,
  RAIDER_VARIANTS,
  raiderLookFor,
  raiderVariantFromImage,
  raiderWeaponKind,
} from '@/core/utils/creatureAssets'

describe('getCreatureImagePath', () => {
  it.each([
    ['deathclaw', 'deathclaw'],
    ['radroach-swarm', 'radroach'],
    ['mole-rat-pack', 'mole-rat'],
    ['giant-radscorpion', 'radscorpion'],
    ['feral-ghoul', 'feral-ghoul'],
    ['glowing-ghoul', 'glowing-ghoul'],
    ['glowing-radroach', 'glowing-radroach'],
    ['training-eyebot', 'eyebot'],
    ['training-protectron', 'protectron'],
    ['training-mr-handy', 'mr-handy'],
    ['training-securitron', 'securitron'],
    ['yao-guai', 'yao-guai'],
    ['mirelurk', 'mirelurk'],
    ['bloatfly', 'bloatfly'],
    ['radstag', 'radstag'],
    ['night-stalker', 'night-stalker'],
  ])('maps arena catalog key %s to the %s artwork', (key, filename) => {
    const expected =
      key === 'training-mr-handy'
        ? '/static/creature_images/originals/mr-handy.webp'
        : `/static/creature_images/assembled/${filename}.webp`
    expect(getCreatureImagePath(key)).toBe(expected)
  })

  it('returns undefined for an unknown creature key', () => {
    expect(getCreatureImagePath('mystery-beast')).toBeUndefined()
  })

  it('resolves creature and arena catalog keys to the extracted rig key', () => {
    expect(getCreatureRigKey('deathclaw')).toBe('deathclaw')
    expect(getCreatureRigKey('radroach-swarm')).toBe('radroach')
    expect(getCreatureRigKey('mole-rat-pack')).toBe('mole-rat')
    expect(getCreatureRigKey('giant-radscorpion')).toBe('radscorpion')
    expect(getCreatureRigKey('training-eyebot')).toBe('eyebot')
    expect(getCreatureRigKey('training-securitron')).toBe('securitron')
    expect(getCreatureRigKey('glowing-ghoul')).toBeUndefined()
    expect(getCreatureRigKey('bloatfly')).toBeUndefined()
  })

  it('uses the seeded raider variant for raider keys', () => {
    expect(getCreatureImagePath('raider', 0)).toBe('/static/raider_images/variants/sable.webp?v=5')
  })

  it('builds deterministic raider looks with parsed variant images and weapons', () => {
    expect(raiderLookFor(0)).toEqual({ kind: 'raider', variant: 'sable' })
    expect(raiderLookFor(1)).toEqual({ kind: 'raider', variant: 'rook' })
    expect(raiderLookFor('jinx')).toEqual({ kind: 'raider', variant: 'jinx' })
    expect(raiderLookFor('Jinx_alt')).toEqual({ kind: 'raider', variant: 'jinx' })
    const seed = creatureSeed('raider#4')
    expect(raiderLookFor(seed).variant).toBe(
      RAIDER_VARIANTS[Math.abs(seed) % RAIDER_VARIANTS.length]
    )
    expect(isRaiderLook(raiderLookFor(0))).toBe(true)
    expect(isRaiderLook('sable')).toBe(false)
    // Synths join their own raids only: a raider gang never rolls one.
    const gang = Array.from({ length: 24 }, (_, i) => invaderLookFor('raider', i)!.variant)
    expect(gang.some((variant) => variant.startsWith('synth'))).toBe(false)
    expect(invaderLookFor('synth', 0)!.variant).toBe('synth-pistol')
    expect(invaderLookFor('synth', -3)!.variant).toBe('synth-rifle')
    expect(invaderLookFor('deathclaw', 0)).toBeUndefined()
    expect(raiderVariantFromImage('/static/raider_images/variants/jinx_alt.webp?v=5')).toBe('jinx')
    expect(raiderVariantFromImage('/static/raider_images/variants/sable.png')).toBe('sable')
    expect(raiderVariantFromImage('/static/foo.png')).toBeUndefined()
    expect(RAIDER_VARIANTS.map(raiderWeaponKind)).toEqual([
      'rifle',
      'melee',
      'rifle',
      'melee',
      'melee',
      'melee',
    ])
  })
})
