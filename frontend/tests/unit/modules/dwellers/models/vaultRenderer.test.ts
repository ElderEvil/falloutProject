import { portraitDye } from '@fallout/rigby2d/hair'
import { Pose, type Skeleton } from '@fallout/rigby2d'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { drawGesture } from '../../../../../packages/rigby2d/src/gestures'
import { ASSEMBLED, REGIONS, atlasPage } from '@fallout/rigby2d/dwellers'
import { creatureFraming, creatureHeight, creatureTextureUrl } from '@fallout/rigby2d/creatures'

const animateRig = vi.hoisted(() => vi.fn(() => vi.fn()))
vi.mock('@fallout/rigby2d/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fallout/rigby2d/renderer')>()
  return { ...actual, animateRig }
})

import { animateVaultActor } from '@/modules/dwellers/models/vaultRenderer'
import { rigHeadgearForName, type RigAppearance } from '@/modules/dwellers/models/dwellerRig'

it('keeps atlas bounds and region order, including shared skin-tone layouts', () => {
  for (const [page, layout] of [
    ['characters.webp', 'characters.webp'],
    ['pets.webp', 'pets.webp'],
    ['race-ghoul-necrotic.webp', 'race-ghoul.webp'],
  ] as const) {
    const regions = Object.entries(REGIONS).filter(([, region]) => region.page === layout)
    expect(regions.length).toBeGreaterThan(0)
    expect(atlasPage(page).split('\n')).toEqual([
      page,
      'filter: Linear,Linear',
      ...regions.flatMap(([name, region]) => [name, `bounds: ${region.rect.join(',')}`]),
    ])
  }
})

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

it.each([
  ['child-male', 'wardrobe/male-child.webp'],
  ['teen-female', 'wardrobe/female-child.webp'],
])('keeps %s in child clothes whatever is equipped', (model, page) => {
  for (const outfit of [undefined, 'Vault jumpsuit', 'Swimsuit']) {
    animateVaultActor(
      canvas(),
      model,
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      false,
      false,
      outfit
    )
    const { pages } = animateRig.mock.lastCall![1]
    expect(pages.filter((name: string) => name.startsWith('wardrobe/'))).toEqual([page])
  }
})

it.each([
  'greaser-male',
  'child-female',
  'ghoul-male-sane',
  'supermutant-female-mild',
  'synth-gen1',
])('gives %s artwork for every expression', (model) => {
  animateVaultActor(canvas(), model, () => ({ clip: 'idle', speed: 1 }))
  const { skeleton } = animateRig.mock.lastCall![1]
  const head = skeleton.slots.findIndex(({ name }: { name: string }) => name === 'head')
  const faces = Object.keys(ASSEMBLED.expressions)
  expect(faces).toEqual(expect.arrayContaining(['fear', 'laugh', 'smirk', 'sick', 'dead']))
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  for (const face of faces) {
    pose.attachment[head] = face
    const { image } = pose.slotAttachment(skeleton, head)!
    expect(REGIONS[image!]).toBeDefined()
  }
})

it.each(['Snip Snip', 'greaser-male'])('draws %s in a seated clip', (model) => {
  animateVaultActor(canvas(), model, () => ({ clip: 'sit', speed: 1 }))
  const { skeleton } = animateRig.mock.lastCall![1]
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  pose.updateWorld(skeleton)
  const surface = canvas()
  const ctx = {
    canvas: surface,
    save: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
  }
  drawGesture(ctx as unknown as CanvasRenderingContext2D, surface, pose, skeleton, 'sit', 0, 160, 0)
  expect(ctx.drawImage).toHaveBeenCalledOnce()
  expect(ctx.save).toHaveBeenCalledTimes(ctx.restore.mock.calls.length)
})

it('keeps work slots without requiring tools for the first frame', () => {
  animateVaultActor(canvas(), 'piper', () => ({ clip: 'workWater', speed: 1 }))
  const rig = animateRig.mock.lastCall?.[1]
  expect(rig.pages).not.toContain('tools.webp')
  expect(rig.skeleton.slots.some((slot: { name: string }) => slot.name === 'workToolRight')).toBe(
    true
  )
})

it('passes Snip Snip tool toggles through to the robot rig', () => {
  animateVaultActor(
    canvas(),
    'Snip Snip',
    () => ({ clip: 'idle', speed: 1 }),
    undefined,
    undefined,
    undefined,
    false,
    false,
    undefined,
    undefined,
    { left: false, saw: true }
  )
  const rig = animateRig.mock.lastCall?.[1]
  const names = rig.skeleton.slots.map((slot: { name: string }) => slot.name)
  expect(names).not.toContain('farArm')
  expect(names).toContain('farLeg')
  expect(names).toContain('nearLeg')
})

describe('animateVaultActor pregnant rigs', () => {
  beforeEach(() => {
    animateRig.mockClear()
  })

  it('dresses pregnant female rigs in the maternity outfit and loads the female outfit page', () => {
    animateVaultActor(
      canvas(),
      'piper',
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      false,
      true
    )
    const rig = animateRig.mock.lastCall?.[1]
    expect(rig.skeleton.skin).toBe('piper')
    expect(rig.pages).toContain('wardrobe/female-pregnant.webp')
    expect(rig.pages).toContain('faces.webp')
    expect(rig.skeleton.animations.map((entry: { name: string }) => entry.name)).toContain(
      'incidentPregnantRun'
    )
  })

  it.each([
    ['original', 'headwear', 'piper-faces-none'],
    ['violet', 'headwear', 'piper-dye-violet-none'],
    ['red', 'headwear', 'piper-dye-red-none'],
    ['mohawk', 'hair', 'female-mohawk'],
  ] as const)(
    'keeps %s hair with maternity clothes during facial changes',
    (style, layer, image) => {
      animateVaultActor(
        canvas(),
        'piper',
        () => ({ clip: 'idle', speed: 1 }),
        undefined,
        undefined,
        `/static/legendary_dweller_images/${style}/piper.png`,
        false,
        true
      )
      const rig = animateRig.mock.lastCall?.[1]
      expect(rig.pages).toContain('wardrobe/female-pregnant.webp')
      const skeleton: Skeleton = rig.skeleton
      const pose = new Pose(skeleton)
      pose.reset(skeleton)
      const index = skeleton.slots.findIndex((slot) => slot.name === layer)
      if (layer === 'headwear') pose.attachment[index] = 'original'
      expect(pose.slotAttachment(skeleton, index)?.image).toBe(image)
    }
  )

  it('does not apply the maternity outfit to normal or male rigs', () => {
    animateVaultActor(canvas(), 'piper', () => ({ clip: 'idle', speed: 1 }))
    expect(animateRig.mock.lastCall?.[1].pages).toContain('wardrobe/female-jumpsuit.webp')
    animateVaultActor(
      canvas(),
      'jericho',
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      false,
      true
    )
    expect(animateRig.mock.lastCall?.[1].pages).not.toContain('wardrobe/female-pregnant.webp')
  })
})

describe('animateVaultActor equipped outfits', () => {
  beforeEach(() => {
    animateRig.mockClear()
  })

  it('loads the matching outfit page for male and female equipped outfits', () => {
    animateVaultActor(
      canvas(),
      'piper',
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      false,
      false,
      'Combat armor'
    )
    expect(animateRig.mock.lastCall?.[1].pages).toContain('wardrobe/female-combatarmor.webp')

    animateVaultActor(
      canvas(),
      'jericho',
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      false,
      false,
      'Lab coat'
    )
    expect(animateRig.mock.lastCall?.[1].pages).toContain('wardrobe/male-labcoat.webp')
  })

  it('lets the maternity outfit override the equipped outfit', () => {
    animateVaultActor(
      canvas(),
      'piper',
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      false,
      true,
      'Combat armor'
    )
    const rig = animateRig.mock.lastCall?.[1]
    expect(rig.pages).toContain('wardrobe/female-pregnant.webp')
    const skeleton: Skeleton = rig.skeleton
    const pose = new Pose(skeleton)
    pose.reset(skeleton)
    const index = skeleton.slots.findIndex((slot) => slot.name === 'headwear')
    pose.attachment[index] = 'original'
    expect(pose.slotAttachment(skeleton, index)?.image).toBe('piper-faces-none')
  })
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
    ['hitGun', 'institutePistol', 'hitInstitutePistol'],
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
    ['institutePistol', 'kickInstitutePistol'],
    ['laserRifle', 'kickInstituteRifle'],
  ] as const)('maps kick with %s to %s', (weapon, expected) => {
    expect(equipped('kick', weapon)).toBe(expected)
  })

  it.each([
    ['walk', 'pistol', 'walkGun'],
    ['run', 'rifle', 'runRifle'],
    ['run', 'minigun', 'runMinigun'],
    ['walk', 'laserRifle', 'walkInstituteRifle'],
  ] as const)('uses %s with %s', (clip, weapon, expected) => {
    expect(equipped(clip, weapon)).toBe(expected)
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
  ['Sarah Lyons', true, 1, 2],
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

it('shares live motion tracks without sharing mutable actor slots', () => {
  function actor(): Skeleton {
    animateVaultActor(canvas(), 'piper', () => ({ clip: 'idle', speed: 1 }))
    return animateRig.mock.lastCall![1].skeleton
  }
  const a = actor()
  const b = actor()
  expect(a.slots).not.toBe(b.slots)
  for (const clip of ['idle', 'attack', 'walk']) {
    const motion = a.animations.find((entry) => entry.name === clip)
    expect(motion).toBeDefined()
    expect(motion === b.animations.find((entry) => entry.name === clip)).toBe(true)
  }
})

it('pauses covered grid actors and keeps incident playback at full speed', () => {
  const grid = document.createElement('div')
  grid.className = 'room-grid'
  grid.innerHTML = '<div class="room-dwellers"><canvas></canvas></div>'
  animateVaultActor(grid.querySelector('canvas')!, 'piper', () => ({ clip: 'idle', speed: 1 }))
  const timing = animateRig.mock.lastCall![1].cadence
  expect(timing()).toBe('ambient')
  grid.firstElementChild!.setAttribute('data-scene', 'fight')
  expect(timing()).toBe('normal')
  grid.className = 'room-grid room-grid--covered'
  expect(timing()).toBe('paused')
})

function renderResident(
  model: string,
  url: string,
  appearance?: RigAppearance,
  outfit: string | null = null,
  pregnant = false
) {
  const state = () => ({ clip: 'idle', speed: 1 })
  animateVaultActor(
    canvas(),
    model,
    state,
    undefined,
    undefined,
    url,
    false,
    pregnant,
    outfit,
    appearance
  )
  return animateRig.mock.lastCall![1]
}

it('gives an ordinary elder a vault suit and gray hair and dresses named residents without gear too', () => {
  const url =
    '/static/dweller_thumbnails/variants/elder/FOS_Dw_Default_Human_Elder_Male_SkinEbony_HairGray.webp'
  const rig = renderResident('sports-fan-male', url, {
    hair_style: 'Short Hair',
    hair_color: 'red',
  })
  expect(rig.pages).toContain('gray.webp')
  expect(rig.pages).toContain('wardrobe/male-jumpsuit.webp')
  const pose = new Pose(rig.skeleton)
  pose.reset(rig.skeleton)
  const torso = rig.skeleton.slots.findIndex((slot) => slot.name === 'torso')
  expect(pose.slotAttachment(rig.skeleton, torso)?.image).toBe('wear-male-jumpsuit-torso')
  expect(renderResident('Frank Blitzer', '').pages).toContain('wardrobe/male-jumpsuit.webp')
})

it('uses saved ordinary hair when a custom portrait has no color hint', () => {
  const render = (model: string, url: string) =>
    renderResident(model, url, { hair_color: 'Red' }).pages
  expect(render('engineer-female', 'custom.webp')).toContain('red.webp')
  expect(render('Piper', 'custom.webp')).not.toContain('red.webp')
  expect(
    render('engineer-female', '/variants/cuts/FOS_Dw_Default_Human_Female_SkinTan_CutFlat.webp')
  ).not.toContain('red.webp')
})

it.each([
  ['greaser-male', 'Long Hair', 'hair-style-male-long-dye-red'],
  ['greaser-male', 'Ponytail', 'hair-style-male-ponytail-dye-red'],
  ['greaser-male', 'Bun', 'hair-style-male-bun-dye-red'],
  ['greaser-male', 'Braided Hair', 'hair-style-male-braided-dye-red'],
  ['greaser-male', 'Dreadlocks', 'hair-style-male-dreadlocks-dye-red'],
  ['engineer-female', 'Bun', 'hair-style-female-bun-dye-red'],
  ['engineer-female', 'Braided Hair', 'hair-style-female-braided-dye-red'],
  ['engineer-female', 'Dreadlocks', 'hair-style-female-dreadlocks-dye-red'],
])('maps saved layered hairstyle %s %s onto %s', (model, hair_style, expected) => {
  const { skeleton, pages } = renderResident(model, '', {
    hair_style,
    hair_color: 'red',
  })
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  const index = skeleton.slots.findIndex((slot: { name: string }) => slot.name === 'headwear')
  expect(pose.slotAttachment(skeleton, index)?.image).toBe(expected)
  expect(pages).toContain('red.webp')
})

it.each(['violet', 'aurora'])('keeps the paid %s gradient on extracted styles', (hair_color) => {
  const rig = renderResident('engineer-female', '', { hair_style: 'Bun', hair_color })
  expect(attachmentImage(rig.skeleton)('headwear')).toBe(`hair-style-female-bun-dye-${hair_color}`)
  expect(rig.pages).toContain(`${hair_color}.webp`)
})

it('keeps named portrait hair layers for styles already extracted from presets', () => {
  const { skeleton, pages } = renderResident('engineer-female', '', {
    hair_style: 'Long Hair',
    hair_color: 'red',
  })
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  const index = skeleton.slots.findIndex((slot: { name: string }) => slot.name === 'headwear')
  expect(pose.slotAttachment(skeleton, index)?.image).toBe('bittercup-dye-red')
  expect(pages).toContain('red.webp')
})

it('keeps saved layered styles under an elder gray tint and lets headgear cover them', () => {
  const url = '/variants/elder/FOS_Dw_Default_Human_Elder_Male_SkinPale_HairRed.webp'
  const { skeleton, pages } = renderResident('greaser-male', url, {
    hair_style: 'Long Hair',
    hair_color: 'black',
  })
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  const index = skeleton.slots.findIndex((slot: { name: string }) => slot.name === 'headwear')
  expect(pose.slotAttachment(skeleton, index)?.image).toBe('hair-style-male-long-dye-gray')
  expect(pages).toContain('gray.webp')

  const covered = renderResident('greaser-male', '', {
    hair_style: 'Long Hair',
    headgear: 'Beanie',
  })
  expect(attachmentImage(covered.skeleton)('headwear')).toBe('comedian-male-faces-beanie')
})

it.each([
  ['greaser-male', 'bald', 'beard', undefined, 'features-jericho'],
  ['movie-fan-female', 'long', 'None', 'bittercup-dye-red', undefined],
  ['wrestler-male', 'short', 'mustache', 'harkness-dye-red', 'features-quest-nvb-slave-01'],
  ['greaser-male', 'Buzz Cut', 'Light Stubble', 'maximus-dye-red', 'features-eulogy-jones'],
  ['survivor-male', 'Short Hair', 'Goatee', 'harkness-dye-red', 'features-quest-jackall-grind'],
  ['sports-fan-male', 'Wavy Hair', 'Full Beard', 'butch-modular-dye-red', 'features-jericho'],
  ['wrestler-male', 'Mohawk', 'Moustache', 'male-mohawk', 'features-quest-nvb-slave-01'],
  ['engineer-female', 'Curly Hair', 'Full Beard', 'betty-dye-red', undefined],
  ['engineer-female', 'Buzz Cut', 'None', 'maximus-dye-red', undefined],
  ['soldier-female', 'Long Hair', 'None', 'bittercup-dye-red', undefined],
])(
  'maps %s %s and %s without preset accessories',
  (model, hair_style, facial_hair, hair, features) => {
    const sex = model.endsWith('-male') ? 'Male' : 'Female'
    const url = `/variants/adult/FOS_Dw_Default_Human_${sex}_SkinPale_HairBlack.webp`
    const { skeleton, pages } = renderResident(model, url, {
      hair_style,
      facial_hair,
      hair_color: 'red',
    })
    const pose = new Pose(skeleton)
    pose.reset(skeleton)
    const image = (name: string) => {
      const index = skeleton.slots.findIndex((slot: { name: string }) => slot.name === name)
      return index < 0 ? undefined : pose.slotAttachment(skeleton, index)?.image
    }
    expect(image('hair') ?? image('headwear')).toBe(hair)
    expect(image('features')).toBe(features)
    expect(pages.includes('raider-hair.webp')).toBe(Boolean(features || image('hair')))
  }
)

const humanHeadwear = [
  ['Bandana', 'bandana'],
  ['Bowler Hat', 'bowler_hat'],
  ['Fedora', 'fedora'],
  ['Ushanka', 'ushanka'],
  ['Beanie', 'beanie'],
  ['Newsboy Cap', 'newsboy_cap'],
  ['Hooded Coat', 'hooded_coat'],
] as const

it.each([
  ['Baseball Cap', 'baseballUniform'],
  ['Combat Helmet', 'combat_armor'],
  ['Gas Mask', 'hazmat'],
  ['Cowboy Hat', 'cowboy_hat'],
  ['Cowboy hat', 'cowboy_hat'],
  ['Military Beret', 'military_cap'],
  ['Security Helmet', 'VaultSecurityOutfit_{sex}_helmet'],
  ['Vault-Tec Helmet', 'VaultSecurityOutfit_{sex}_helmet'],
  ['NCR ranger helmet', 'ncr_ranger'],
  ['T-51 helmet', 'PowerArmor_51'],
  ['Power Armor Helmet', 'PowerArmor_51'],
  ['Enclave officer cap', 'EnclaveOfficerUniform'],
  ['Pre-war cowboy hat', 'PrewarCowboyOutfit'],
  ['Hazmat helmet', 'hazmat'],
  ...humanHeadwear,
])('maps persisted headgear %s to rig headwear %s', (name, expected) => {
  expect(rigHeadgearForName(name)).toBe(expected)
})

it.each([
  null,
  undefined,
  '',
  '   ',
  'None',
  'Normal',
  'Tattered Bandana',
  'Institute Hood',
  'Scrapped Metal Helmet',
])('leaves unsupported headgear %s unwired', (name) => {
  expect(rigHeadgearForName(name)).toBeUndefined()
})

it.each(humanHeadwear)('keeps %s off race rigs', (name) => {
  expect(rigHeadgearForName(name, false)).toBeUndefined()
  const rig = renderResident('ghoul-male-feral', '', { headgear: name })
  expect(rig.pages).not.toContain('race-hats.webp')
})

it.each(humanHeadwear)('renders persisted human headgear %s as %s', (name, key) => {
  const rig = renderResident('engineer-female', '', {
    headgear: name,
    facial_hair: 'Full Beard',
    hair_style: 'Mohawk',
    hair_color: 'red',
  })
  const image = attachmentImage(rig.skeleton)
  expect(image('headwear')).toBe(`engineer-female-faces-${key}`)
  expect(rig.pages).toContain('faces.webp')
  expect(image('hair')).toBeUndefined()
})

it('applies saved makeup, distinguishing features and build to human rigs', () => {
  const rig = renderResident(
    'engineer-female',
    '',
    {
      makeup: 'glitter',
      build: 'overweight',
      distinguishing_features: ['scar', 'septum piercing', 'lip ring', 'rose tattoo'],
    },
    'Combat armor'
  )
  const pose = new Pose(rig.skeleton)
  pose.reset(rig.skeleton)
  const image = (name: string) => {
    const index = rig.skeleton.slots.findIndex((slot: { name: string }) => slot.name === name)
    return index < 0 ? undefined : pose.slotAttachment(rig.skeleton, index)?.image
  }
  expect(image('faceDetail0')).toBe('face-detail-female-glitter')
  expect(image('faceDetail1')).toBe('face-detail-female-scar')
  expect(rig.pages).toContain('face-details.webp')
  expect(rig.pages).toContain('adornments.svg')
  expect(image('septum')).toBe('ring')
  expect(image('lip')).toBe('labret')
  expect(image('frontArmInk')).toBe('rose-upperArm')
})

const headwearOf = (model: string, outfit: string | null, appearance?: RigAppearance) => {
  const { skeleton } = renderResident(model, '', appearance, outfit)
  return skeleton.slots.find((slot: { name: string }) => slot.name === 'headwear')?.attachments[0]
    .image
}

it.each([
  ['piper', "Piper's outfit", 'piper'],
  ['three dog', "Three Dog's outfit", 'three-dog'],
  ['legate', 'Legate armor', 'legate'],
  ['Preston Garvey', 'Minuteman uniform', 'preston-garvey'],
  ['Lucas Simms', "Sheriff's duster", 'lucas-simms'],
  ['Eulogy Jones', "Eulogy Jones' suit", 'eulogy-jones'],
  ['Nick Valentine', "Valentine's trench coat", 'nick-valentine'],
  ['Ed the Ghoul', 'RobCo R&D suit', 'ed-the-ghoul'],
  ['Paladin Danse', "Paladin Danse's power armor", 'paladin-danse'],
  ['Sarah Lyons', 'T-51f power armor', 'sarah-lyons'],
  ['Star Paladin Cross', 'T-51f power armor', 'star-paladin-cross'],
  ['Sarah Lyons', 'T-45a power armor', 'sarah-lyons'],
  ['Star Paladin Cross', 'T-45a power armor', 'star-paladin-cross'],
  ['Akira Katana', 'Ninja outfit', 'ninja-male'],
  ['Ameritus Jones', 'Professor outfit', 'professor-male'],
  ['Brandy Valentino', 'Movie fan outfit', 'movie-fan-female'],
  ['Carlos the Great', 'Medieval ruler outfit', 'king-male'],
  ['Galahad Swingsalot', 'Knight armor', 'knight-male'],
  ['Heywood Yalaff', 'Comedian outfit', 'comedian-male'],
  ['Laurel Divinitus', 'Republic robes', 'empress-female'],
  ['Martha Dewey', 'Librarian outfit', 'librarian-female'],
  ['Oscar Blood', 'Horror fan outfit', 'slasher-male'],
  ['Prospero Leonard', 'Sci-fi fan outfit', 'scifi-fan-male'],
  ['Shamus Rumple', 'Mayor outfit', 'the-mayor-male'],
  ['Tenderloin Fauntleroy', 'Nobility outfit', 'prince-male'],
])('keeps the signature headwear of %s in %s only', (model, outfit, body) => {
  expect(headwearOf(model, outfit)).toBe(`${body}-faces-original`)
  expect(headwearOf(model, outfit, { build: 'slim' })).toBe(`${body}-faces-original`)
  expect(headwearOf(model, 'Lab coat', { build: 'slim' })).toBe(`${body}-faces-none`)
  expect(headwearOf(model, outfit, { headgear: 'Combat Helmet' })).toBe(
    `${body}-faces-combat_armor`
  )
})

it('leaves a signature hat off another outfit drawn on the same sheet', () => {
  expect(headwearOf('Akira Katana', 'Raider armor')).toBe('ninja-male-faces-none')
})

it('does not give an ordinary dweller the hat of the preset they are drawn with', () => {
  expect(headwearOf('ninja-male', 'Ninja outfit')).toBe('ninja-male-faces-none')
})

it('shows a new haircut instead of the signature hat', () => {
  const url = '/variants/cuts/FOS_Dw_Default_Human_Female_SkinTan_CutFlat.webp'
  const { skeleton } = renderResident('piper', url, { build: 'slim' }, "Piper's outfit")
  const names = skeleton.slots.map((slot: { name: string }) => slot.name)
  expect(names).toContain('hair')
  expect(names).not.toContain('headwear')
})

it('still lets saved headgear and mapped outfits replace signature headwear', () => {
  const headwear = (appearance: RigAppearance, outfit: string) => {
    const { skeleton } = renderResident('piper', '', appearance, outfit)
    return JSON.stringify(
      skeleton.slots.find((slot: { name: string }) => slot.name === 'headwear')?.attachments
    )
  }
  const saved = headwear({ build: 'slim', headgear: 'Combat Helmet' }, "Piper's outfit")
  expect(saved).toContain('piper-faces-combat_armor')
  expect(headwear({ build: 'slim' }, 'Combat armor')).toContain('piper-faces-none')
})

it('widens the human rig for heavier builds without changing the average rig', () => {
  const torsoWidth = (rig: ReturnType<typeof renderResident>) => {
    const pose = new Pose(rig.skeleton)
    pose.reset(rig.skeleton)
    pose.updateWorld(rig.skeleton)
    const torso = rig.skeleton.slots.findIndex((slot: { name: string }) => slot.name === 'torso')
    const quad = pose.quads(rig.skeleton).find((entry: { slot: number }) => entry.slot === torso)!
    const xs = quad.positions.map(([x]: [number, number]) => x)
    return Math.max(...xs) - Math.min(...xs)
  }
  const average = renderResident('greaser-male', '')
  const slim = renderResident('greaser-male', '', { build: 'slim' })
  const heavy = renderResident('greaser-male', '', { build: 'overweight' })
  expect(torsoWidth(slim)).toBeLessThan(torsoWidth(average))
  expect(torsoWidth(heavy)).toBeGreaterThan(torsoWidth(average))
})

it.each(['ear piercing', 'septum piercing', 'lip ring', 'rose tattoo'])(
  'loads the adornment art for %s and skips it otherwise',
  (feature) => {
    const pages = (distinguishing_features: string[]) =>
      renderResident('greaser-male', '', { distinguishing_features }).pages
    expect(pages([feature])).toContain('adornments.svg')
    expect(pages(['scar'])).not.toContain('adornments.svg')
  }
)

it('draws ink on the skin and under the clothes', () => {
  const { skeleton } = renderResident(
    'Akira Katana',
    '',
    { distinguishing_features: ['rose tattoo'] },
    'Ninja outfit'
  )
  const names = skeleton.slots.map((slot: { name: string }) => slot.name)
  for (const part of ['torso', 'frontArm', 'frontForearm']) {
    expect(names.indexOf(`${part}Ink`)).toBeGreaterThan(names.indexOf(`${part}Skin`))
    expect(names.indexOf(`${part}Skin`)).toBeGreaterThan(-1)
    expect(names.indexOf(`${part}Ink`)).toBeLessThan(names.indexOf(part))
  }
  const shirt = renderResident(
    'Heywood Yalaff',
    '',
    { distinguishing_features: ['rose tattoo'] },
    'Comedian outfit'
  ).skeleton.slots.map((slot: { name: string }) => slot.name)
  expect(shirt).toContain('frontForearmInk')
  expect(shirt).not.toContain('torsoInk')
})

it('does not apply human face details, layered hair or build scaling to race rigs', () => {
  const rig = renderResident('ghoul-male-sane', '', {
    makeup: 'glitter',
    build: 'overweight',
    hair_style: 'Long Hair',
    distinguishing_features: ['scar', 'septum piercing'],
  })
  const names = rig.skeleton.slots.map((slot: { name: string }) => slot.name)
  expect(names.some((name) => name.startsWith('faceDetail'))).toBe(false)
  expect(names).not.toContain('septum')
  expect(attachmentImage(rig.skeleton)('headwear') ?? '').not.toContain('hair-style')
})

function attachmentImage(skeleton: ReturnType<typeof renderResident>['skeleton']) {
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  return (name: string) => {
    const index = skeleton.slots.findIndex((slot: { name: string }) => slot.name === name)
    return index < 0 ? undefined : pose.slotAttachment(skeleton, index)?.image
  }
}

it('restores the haircut texture when maternity hides saved headgear', () => {
  const rig = renderResident(
    'engineer-female',
    '',
    {
      headgear: 'Combat Helmet',
      hair_style: 'Mohawk',
    },
    null,
    true
  )
  expect(attachmentImage(rig.skeleton)('hair')).toBe('female-mohawk')
  expect(rig.pages).toContain('raider-hair.webp')
})

it.each([
  ['Combat Helmet', 'male-beard'],
  ['Power Armor Helmet', undefined],
  ['Hooded Coat', undefined],
])('respects beard visibility for the bearded cut with %s', (headgear, expected) => {
  const rig = renderResident('greaser-male', 'resident_CutBearded.webp', { headgear })
  const image = attachmentImage(rig.skeleton)
  expect(image('hair')).toBeUndefined()
  expect(image('features')).toBe(expected)
  expect(rig.pages.includes('raider-hair.webp')).toBe(Boolean(expected))
})

it('preserves legendary facial features with a custom cut and no helmet', () => {
  const rig = renderResident('jericho', '/static/legendary_dweller_images/mohawk/Jericho.webp')
  expect(attachmentImage(rig.skeleton)('features')).toBe('features-jericho')
})

it('renders persisted headgear on live rigs and preserves equipped outfits', () => {
  const { skeleton, pages } = renderResident(
    'engineer-female',
    '/variants/adult/FOS_Dw_Default_Human_Female_SkinPale_HairBlack.webp',
    { headgear: 'Combat Helmet', hair_style: 'Mohawk', hair_color: 'red' },
    'Lab coat'
  )
  const image = attachmentImage(skeleton)
  expect(image('headwear')).toBe('engineer-female-faces-combat_armor')
  expect(image('hair')).toBeUndefined()
  expect(pages).toContain('faces.webp')
  expect(pages).not.toContain('raider-hair.webp')
  expect(image('torso')).toContain('-labcoat-torso')
})

it('keeps open helmets compatible with facial hair and hides facial hair under sealed helmets', () => {
  const open = renderResident('greaser-male', 'custom.webp', {
    headgear: 'Combat Helmet',
    facial_hair: 'Full Beard',
    hair_color: 'red',
  })
  const openSlot = attachmentImage(open.skeleton)
  expect(openSlot('headwear')).toBe('comedian-male-faces-combat_armor')
  expect(openSlot('features')).toBe('features-jericho')
  expect(open.pages).toContain('raider-hair.webp')

  const sealed = renderResident('greaser-male', 'custom.webp', {
    headgear: 'Power Armor Helmet',
    facial_hair: 'Full Beard',
    hair_color: 'red',
  })
  const sealedSlot = attachmentImage(sealed.skeleton)
  expect(sealedSlot('headwear')).toBe('comedian-male-faces-PowerArmor_51')
  expect(sealedSlot('features')).toBeUndefined()
  expect(sealed.pages).not.toContain('raider-hair.webp')
})

it('drops persisted headgear under the maternity outfit', () => {
  const rig = renderResident(
    'piper',
    '/static/dweller_thumbnails/base/FOS_Dw_Piper.webp',
    { headgear: 'Combat Helmet' },
    null,
    true
  )
  const pose = new Pose(rig.skeleton)
  pose.reset(rig.skeleton)
  const index = rig.skeleton.slots.findIndex((slot: { name: string }) => slot.name === 'headwear')
  expect(pose.slotAttachment(rig.skeleton, index)?.image).toBe('piper-faces-none')
  expect(rig.pages).toContain('wardrobe/female-pregnant.webp')
})

it('keeps paid gradients when older generated traits conflict', () => {
  const url = '/variants/adult/FOS_Dw_Default_Human_Male_SkinPale_HairAurora.webp'
  expect(
    renderResident('greaser-male', url, { hair_style: 'Mohawk', hair_color: 'aurora' }).pages
  ).toContain('aurora.webp')
})

it.each(['Piper', 'Butch', 'Sarah Lyons', 'engineer-female', 'greaser-male'])(
  'returns %s to the classic jumpsuit after unequipping the Vault 33 suit',
  (model) => {
    function torsoImage(outfit: string | null) {
      const { skeleton } = renderResident(model, '', undefined, outfit)
      const pose = new Pose(skeleton)
      pose.reset(skeleton)
      const torso = skeleton.slots.findIndex((slot) => slot.name === 'torso')
      return pose.slotAttachment(skeleton, torso)?.image
    }
    expect(torsoImage('Vault 33 suit')).toContain('-vault33suit-torso')
    expect(torsoImage(null)).toContain('-jumpsuit-torso')
    expect(torsoImage('Vault jumpsuit')).toBe(torsoImage(null))
  }
)

it('fits both classic male sleeves and trouser legs to their own joints', () => {
  const { skeleton } = renderResident('Butch', '', undefined, 'Vault jumpsuit')
  const pose = new Pose(skeleton)
  pose.reset(skeleton)
  for (const side of ['front', 'back']) {
    for (const part of ['Arm', 'Forearm', 'Thigh', 'Shin', 'Foot']) {
      const index = skeleton.slots.findIndex((slot) => slot.name === side + part)
      expect(pose.slotAttachment(skeleton, index)?.image).toContain('-jumpsuit-')
    }
  }

  const run = skeleton.animations.find((clip) => clip.name === 'run')!
  for (let frame = 0; frame < run.duration * 30; frame++) {
    pose.reset(skeleton)
    pose.apply(skeleton, run, frame / 30, 1)
    pose.updateWorld(skeleton)
    for (const { slot, positions } of pose.quads(skeleton)) {
      const { name, bone } = skeleton.slots[slot]
      if (!/^(front|back)(Arm|Forearm|Thigh|Shin)$/.test(name)) continue
      const from = pose.world[bone]
      const to = pose.world[skeleton.bones.findIndex((b) => b.parent === bone)]
      // Native meshes are asymmetric. Both joints must remain within the limb quad.
      for (const joint of [from, to]) {
        const cross = positions.map(([x, y], i) => {
          const [nx, ny] = positions[(i + 1) % positions.length]
          return (nx - x) * (joint.ty - y) - (ny - y) * (joint.tx - x)
        })
        expect(cross.every((value) => value >= 0) || cross.every((value) => value <= 0)).toBe(true)
      }
    }
  }
})

it('draws a super mutant in equipped clothes, a hat and its saved skin tone', () => {
  const outfit = 'Vault Suit'
  const model = 'supermutant-male-average'
  animateVaultActor(
    canvas(),
    model,
    () => ({ clip: 'walk', speed: 1 }),
    undefined,
    'rifle',
    '/static/dweller_images/base/FOS_Dw_Default_SuperMutant_Male_Average.webp',
    false,
    false,
    outfit,
    { skin_tone: 'Dark Green', headgear: 'Cowboy Hat' }
  )
  const rig = animateRig.mock.lastCall?.[1]
  expect(rig.pages).toEqual([
    'race-supermutant-dark.webp',
    'race-hats.webp',
    'skins.webp',
    'wardrobe/male-jumpsuit.webp',
    'wardrobe/male-mutant-kit.webp',
    'weapons.png',
  ])
  expect(rig).toMatchObject({ humanoid: true, sex: 'm', displayScale: 1.05 })
  expect(rig.skeleton.skin).toBe(model)
})

it.each([
  ['synth-male-gen2', '', 'male-institute-jumpsuit'],
  ['synth-female-gen2-alt', undefined, 'female-institute-jumpsuit'],
  ['synth-male-gen2', 'Lab coat', 'male-labcoat'],
])('dresses %s with outfit %s in %s', (model, outfit, expected) => {
  const state = () => ({ clip: 'idle', speed: 1 })
  animateVaultActor(canvas(), model, state, undefined, undefined, undefined, false, false, outfit)
  expect(animateRig.mock.lastCall?.[1].pages).toContain(`wardrobe/${expected}.webp`)
})

it.each([
  ['ghoul-male-feral', 'race-ghoul.webp'],
  ['synth-gen1', 'race-synth.webp'],
])('leaves %s without equipped clothes in its own body', (model, page) => {
  animateVaultActor(canvas(), model, () => ({ clip: 'idle', speed: 1 }))
  expect(animateRig.mock.lastCall?.[1].pages).toEqual([page])
})

it('draws a behemoth taller than a human', () => {
  animateVaultActor(canvas(), 'supermutant-male-behemoth', () => ({ clip: 'idle', speed: 1 }))
  expect(animateRig.mock.lastCall?.[1].displayScale).toBeGreaterThan(1)
})

it('draws a saved accessory and wrinkles for elders', () => {
  const rig = renderResident(
    'greaser-male',
    '/static/dweller_images/variants/elder/FOS_Dw_Default_Human_Elder_Male_SkinPale_HairGray.webp',
    { accessory: 'Monocle' }
  )
  expect(attachmentImage(rig.skeleton)('faceDetail0')).toBe('face-detail-male-wrinkles')
  expect(attachmentImage(rig.skeleton)('faceDetail1')).toBe('face-detail-male-monocle')
  expect(rig.pages).toContain('face-details.webp')
})

it.each(['survivor-male', 'greaser-male'])(
  'does not bake the glasses or beard of %s into a hat',
  (model) => {
    const { skeleton } = renderResident(model, '', { headgear: 'cowboy hat', accessory: 'Glasses' })
    expect(attachmentImage(skeleton)('headwear')).toBe('comedian-male-faces-cowboy_hat')
    expect(attachmentImage(skeleton)('faceDetail0')).toBe('face-detail-male-glasses')
  }
)

it('keeps a bald dweller bald under a hat', () => {
  const { skeleton } = renderResident('survivor-male', '', {
    hair_style: 'bald',
    headgear: 'Bandana',
  })
  expect(attachmentImage(skeleton)('headwear')).toBe('sports-fan-male-faces-bandana')
})

it('keeps the glasses a named dweller already wears', () => {
  const { skeleton } = renderResident('Dr. Henry', '', { accessory: 'Aviators' })
  expect(skeleton.slots.some(({ name }) => name.startsWith('faceDetail'))).toBe(false)
})

it('hides a beard behind a surgical mask', () => {
  const { skeleton } = renderResident('greaser-male', '', {
    facial_hair: 'Full Beard',
    accessory: 'Surgical Mask',
  })
  expect(skeleton.slots.some(({ name }) => name === 'features')).toBe(false)
})
