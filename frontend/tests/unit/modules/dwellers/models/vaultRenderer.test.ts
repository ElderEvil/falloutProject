import { portraitDye } from '@fallout/rigby2d/hair'
import { Pose } from '@fallout/rigby2d'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { creatureFraming, creatureHeight, creatureTextureUrl } from '@fallout/rigby2d/creatures'

const animateRig = vi.hoisted(() => vi.fn(() => vi.fn()))
vi.mock('@fallout/rigby2d/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fallout/rigby2d/renderer')>()
  return { ...actual, animateRig }
})

import { animateVaultActor } from '@/modules/dwellers/models/vaultRenderer'

const canvas = () => document.createElement('canvas')

describe('animateVaultActor creature rigs', () => {
  beforeEach(() => {
    animateRig.mockClear()
  })

  it('drives an extracted creature rig against the existing artwork URL', () => {
    const target = canvas()
    const state = () => ({ clip: 'attack', speed: 1 })
    animateVaultActor(target, 'feral-ghoul', state)

    expect(animateRig).toHaveBeenCalledTimes(1)
    const [passedCanvas, rig, passedState] = animateRig.mock.calls[0]!
    expect(passedCanvas).toBe(target)
    expect(passedState).toBe(state)
    expect(rig.pages).toEqual([])
    expect(rig.height).toBe(creatureHeight('feral-ghoul'))
    expect(rig.framing).toEqual(creatureFraming('feral-ghoul'))
    expect(rig.images).toEqual({
      'creature-feral-ghoul': creatureTextureUrl('feral-ghoul'),
    })
    expect(rig.skeleton.animations.map((entry: { name: string }) => entry.name)).toEqual(
      expect.arrayContaining(['idle', 'attack', 'hit', 'death'])
    )
  })

  it('leaves generated creatures without an APK rig on the existing fallback path', () => {
    expect(animateVaultActor(canvas(), 'glowing-ghoul', () => ({ clip: 'idle', speed: 1 }))).toBe(
      undefined
    )
    expect(animateRig).not.toHaveBeenCalled()
  })
})

it('renders child and teen rigs from the youth recipes', () => {
  for (const model of ['child-male', 'child-female', 'teen-male', 'teen-female'] as const) {
    animateVaultActor(canvas(), model, () => ({ clip: 'idle', speed: 1 }))
    expect(animateRig.mock.lastCall?.[1].skeleton.skin).toBe(model)
  }
})

it('resolves a generic preset id directly for mapped ordinary dwellers', () => {
  animateVaultActor(canvas(), 'cleric-male', () => ({ clip: 'idle', speed: 1 }))
  expect(animateRig).toHaveBeenCalledTimes(1)
  expect(animateRig.mock.lastCall?.[1].skeleton.skin).toBe('cleric-male')
})

it.each([
  ['Liam Binet', 'liam-binet'],
  ['Cait', 'cait'],
  ['The Ghoul (New Vegas)', 'the-ghoul-new-vegas'],
  ['Rex Chessman', 'cleric-male'],
  ['Frank Blitzer', 'sports-fan-male'],
  ['Victoria Watts', 'quest-victoria-watts'],
] as const)('wires the extracted preset %s into the modular rig', (name, id) => {
  animateVaultActor(canvas(), name, () => ({ clip: 'idle', speed: 1 }))
  expect(animateRig).toHaveBeenCalledTimes(1)
  expect(animateRig.mock.lastCall?.[1].skeleton.skin).toBe(id)
})

describe('animateVaultActor weapon clips', () => {
  beforeEach(() => {
    animateRig.mockClear()
  })

  const equipped = (clip: string, weapon: Parameters<typeof animateVaultActor>[4]): string => {
    animateVaultActor(canvas(), 'cleric-male', () => ({ clip, speed: 1 }), undefined, weapon)
    const state = animateRig.mock.lastCall?.[2] as () => { clip: string }
    return state().clip
  }

  it.each([
    ['hit', 'bat', 'hitBat'],
    ['hitMelee', 'cleaver', 'hitCleaver'],
    ['hitRifle', 'pipe', 'hitPipe'],
    ['hit', 'pickaxe', 'hitPickaxe'],
    ['hit', 'hydrant', 'hitHydrant'],
    ['hit', 'knife', 'hitKnife'],
    ['hitMelee', 'sword', 'hitMelee'],
    ['hit', 'minigun', 'hitMinigun'],
    ['hit', 'gatlingLaser', 'hitGatlin'],
    ['hit', 'missile', 'hitMissile'],
    ['hit', 'fatMan', 'hitFatMan'],
    ['hit', 'flamer', 'hitFlamer'],
    ['hit', 'junkJet', 'hitJunkJet'],
    ['hitGun', 'laserPistol', 'hitInstitutePistol'],
    ['hitGun', 'alienBlaster', 'hitInstitutePistol'],
    ['hitRifle', 'laserRifle', 'hitInstituteRifle'],
  ] as const)('maps %s with %s to %s', (clip, weapon, expected) => {
    expect(equipped(clip, weapon)).toBe(expected)
  })

  it.each([
    ['bat', 'kick'],
    ['pistol', 'kick'],
    ['rifle', 'kickRifle'],
    ['shotgun', 'kickRifle'],
    ['minigun', 'kickMinigun'],
    ['gatlingLaser', 'kickGatlin'],
    ['missile', 'kickMissile'],
    ['fatMan', 'kickFatMan'],
    ['flamer', 'kickFlamer'],
    ['junkJet', 'kickJunkJet'],
    ['laserPistol', 'kickInstitutePistol'],
    ['alienBlaster', 'kickInstitutePistol'],
    ['laserRifle', 'kickInstituteRifle'],
  ] as const)('maps kick with %s to %s', (weapon, expected) => {
    expect(equipped('kick', weapon)).toBe(expected)
  })

  it('keeps melee locomotion and attack variant suffixes on equipped weapons', () => {
    expect(equipped('idle', 'pickaxe')).toBe('idlePickaxe')
    expect(equipped('walk', 'hydrant')).toBe('walkHydrant')
    expect(equipped('run', 'knife')).toBe('runKnife')
    expect(equipped('attackBat', 'pickaxe')).toBe('attackPickaxe')
    expect(equipped('attackBat2', 'pickaxe')).toBe('attackPickaxe2')
    expect(equipped('attackBat3', 'pickaxe')).toBe('attackPickaxe3')
    expect(equipped('attackSword2', 'cleaver')).toBe('attackCleaver2')
    expect(equipped('attackSword3', 'cleaver')).toBe('attackCleaver3')
  })
})

it.each([
  ['Sarah Lyons', true, 1.1, 2],
  ['Piper', true, 1, 2],
  ['Sarah Lyons', false, 1, 1],
] as const)(
  'frames %s in arena=%s without changing vault sprites',
  (name, arena, scale, resolution) => {
    animateVaultActor(
      canvas(),
      name,
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      arena
    )
    expect(animateRig.mock.lastCall?.[1]).toMatchObject({ displayScale: scale, resolution })
  }
)

it.each([
  ['engineer-female', 'cuts', 'CutMohawk', 'raider-hair.webp', 'female-mohawk'],
  ['king-male', 'cuts', 'CutBearded', 'raider-hair.webp', 'male-beard'],
  ['engineer-female', 'adult', 'HairAurora', 'aurora.webp', 'amata-dye-aurora'],
  ['king-male', 'adult', 'HairRed', 'red.webp', 'butch-modular-dye-red'],
])('applies saved %s %s %s to the live rig', (model, folder, style, page, layer) => {
  animateRig.mockClear()
  const sex = model.endsWith('-female') ? 'Female' : 'Male'
  const url = `/static/dweller_thumbnails/variants/${folder}/FOS_Dw_Default_Human_${sex}_SkinPale_${style}.webp`
  animateVaultActor(canvas(), model, () => ({ clip: 'idle', speed: 1 }), undefined, undefined, url)
  const [, rig] = animateRig.mock.calls[0]!
  expect(rig.pages).toContain(page)
  const pose = new Pose(rig.skeleton)
  pose.reset(rig.skeleton)
  const hat = rig.skeleton.slots.findIndex((slot) => slot.name === 'headwear')
  if (hat >= 0) pose.attachment[hat] = 'original'
  expect(
    rig.skeleton.slots.map((_, index) => pose.slotAttachment(rig.skeleton, index)?.image)
  ).toContain(layer)
})

it('ignores malformed portrait names with repeated hair segments', () => {
  expect(
    portraitDye(
      '/static/dweller_thumbnails/variants/adult/FOS_Dw_Default_Human_Male_SkinPale_HairBlack_HairRed.webp'
    )
  ).toBeUndefined()
})
