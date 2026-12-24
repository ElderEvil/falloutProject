import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Pose } from '@fallout/rigby2d'
import { createStudySkeleton, REGIONS } from '@fallout/rigby2d/dwellers'
import { RACES, raceSkin, type RaceBody } from '@fallout/rigby2d/races'
import {
  isSkin,
  isWardrobeOutfit,
  skinPart,
  WARDROBE,
  wardrobeImages,
  wardrobeOutfit,
  wardrobePage,
  wornPart,
} from '@fallout/rigby2d/wardrobe'
import { describe, expect, it } from 'vitest'

const catalog = resolve(__dirname, '../../../../../../backend/app/data/items/outfits')
const names = readdirSync(catalog)
  .filter((file) => file.endsWith('.json'))
  .flatMap((file) => JSON.parse(readFileSync(resolve(catalog, file), 'utf8')) as { name: string }[])
  .map(({ name }) => name)

describe('wardrobe', () => {
  it('has clothes for every outfit of the item catalog on both sexes', () => {
    expect(names.length).toBeGreaterThan(150)
    const missing = names.flatMap((name) =>
      (['male', 'female'] as const)
        .filter((sex) => !isWardrobeOutfit(wardrobeOutfit(name, sex)))
        .map((sex) => `${name} (${sex})`)
    )
    expect(missing).toEqual([])
  })

  it('tells similar names apart and ignores case', () => {
    expect(wardrobeOutfit('T-60f power armor', 'male')).toBe('male-powerarmor-60')
    expect(wardrobeOutfit(' t-51a POWER armor ', 'male')).toBe('male-powerarmor-51')
    expect(wardrobeOutfit('Expert jumpsuit', 'male')).toBe('male-handymanjumpsuit')
    expect(wardrobeOutfit("Tunnel Snakes' outfit", 'male')).toBe('male-butch')
  })

  it.each([null, undefined, '', 'constructor', 'Unknown wasteland rags'])(
    'has no clothes for %s',
    (name) => {
      expect(wardrobeOutfit(name, 'male')).toBeUndefined()
    }
  )

  it('has a page and a drawable region for every part of every outfit', () => {
    const outfits = Object.keys(WARDROBE)
    expect(outfits.filter((outfit) => !wardrobeImages[wardrobePage(outfit)])).toEqual([])
    const regions = outfits.flatMap((outfit) => [
      ...Object.keys(WARDROBE[outfit].parts).map((part) => wornPart(outfit, part)),
      ...WARDROBE[outfit].skin.map((part) =>
        skinPart(`human-${outfit.split('-')[0]}`, part, outfit)
      ),
    ])
    expect(regions.filter((region) => !REGIONS[region])).toEqual([])
  })

  it.each([
    ['female-swingdress', 'skin-human-female-slim-torso'],
    ['female-powerarmor', 'skin-human-female-slim-torso'],
    ['female-raiderarmor', 'skin-human-female-torso'],
  ])('wears %s over %s', (outfit, skin) => {
    const look = { outfit, expression: 'normal', headwear: 'none' }
    const rig = createStudySkeleton('movie-fan-female', false, look, undefined, 'live')
    const pose = new Pose(rig)
    pose.reset(rig)
    const image = (name: string) =>
      pose.slotAttachment(
        rig,
        rig.slots.findIndex((slot) => slot.name === name)
      )?.image
    expect(image('torsoSkin')).toBe(skin)
    expect(image('torso')).toBe(`wear-${outfit}-torso`)
  })

  it('gives human skin the colour of the head and leaves painted race skin alone', () => {
    const colour = (body: Parameters<typeof createStudySkeleton>[0], skin?: string) => {
      const look = { outfit: 'male-raiderarmor', expression: 'normal', headwear: 'none', skin }
      const rig = createStudySkeleton(body, false, look, undefined, 'live')
      return [...rig.slots.find(({ name }) => name === 'torsoSkin')!.color]
    }
    expect(colour('survivor-male')).not.toEqual([1, 1, 1, 1])
    expect(colour('supermutant-male-average')).toEqual([1, 1, 1, 1])
  })

  it('has a skin for every race and tone', () => {
    for (const body of Object.keys(RACES) as RaceBody[])
      for (const tone of [undefined, 'fair', 'medium', 'tan', 'dark', 'pale'])
        expect(isSkin(raceSkin(body, tone)), `${body} ${tone}`).toBe(true)
  })
})

it('hides the skin below a belted coat but keeps a bare midriff', () => {
  const lowest = (outfit: string) => {
    const rig = createStudySkeleton('librarian-female', false, {
      outfit: wardrobeOutfit(outfit, 'female')!,
      headwear: 'none',
      expression: 'normal',
    })
    const slot = rig.slots.findIndex(({ name }) => name === 'torsoSkin')
    const pose = new Pose(rig)
    pose.reset(rig)
    const { uvs } = pose.slotAttachment(rig, slot) as unknown as { uvs: number[] }
    return Math.max(...uvs.filter((_, i) => i % 2))
  }
  expect(lowest('Expert lab coat')).toBeLessThan(0.8)
  expect(lowest('Raider armor')).toBeGreaterThan(0.9)
})
