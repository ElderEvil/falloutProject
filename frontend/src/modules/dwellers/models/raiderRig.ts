import type { AtlasPage } from '@fallout/rigby2d/renderer'
import { RAIDER_WEAPONS, type RaiderLook, type RaiderVariant } from '@/core/utils/creatureAssets'
import { bodySex, createStudySkeleton, type AssembledBody } from '@fallout/rigby2d/dwellers'
import { isRaceBody, racePage, type RaceBody } from '@fallout/rigby2d/races'

const raiderBodies: Record<RaiderVariant, AssembledBody | RaceBody> = {
  sable: 'red',
  rook: 'moldaver',
  jinx: 'desdemona',
  gristle: 'eulogy-jones',
  brick: 'survivor-male',
  cutter: 'chet',
  'synth-pistol': 'synth-raider',
  'synth-rifle': 'synth-raider',
}

export function raiderBody(variant: RaiderVariant): AssembledBody | RaceBody {
  return raiderBodies[variant]
}

export function raiderRig(look: RaiderLook) {
  const body = raiderBody(look.variant)
  const skeleton = createStudySkeleton(
    body,
    false,
    // Synths fight bare, with the one face the Institute gave them.
    isRaceBody(body)
      ? undefined
      : {
          outfit: 'raider',
          expression: 'angry',
          headwear: 'none',
          hair: look.variant === 'jinx' ? 'mohawk' : undefined,
          ...(look.variant === 'brick' && { hairSource: 'harkness', facialHair: null }),
        },
    undefined,
    'live',
    look.variant === 'brick' ? 'brown' : undefined
  )
  const slot = skeleton.slots.find((candidate) => candidate.name === 'weapon')
  if (slot) slot.attachment = RAIDER_WEAPONS[look.variant]
  return skeleton
}

export function raiderAtlasPages(look: RaiderLook): AtlasPage[] {
  const body = raiderBody(look.variant)
  if (isRaceBody(body)) return [racePage(body), 'weapons.png']
  const pages: AtlasPage[] = [
    'faces.webp',
    bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp',
    'weapons.png',
  ]
  if (look.variant === 'jinx') pages.push('raider-hair.webp')
  if (look.variant === 'brick') pages.push('brown.webp')
  return pages
}
