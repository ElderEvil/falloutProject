import type { AtlasPage } from '@fallout/rigby2d/renderer'
import { RAIDER_WEAPONS, type RaiderLook, type RaiderVariant } from '@/core/utils/creatureAssets'
import { bodySex, createStudySkeleton, type AssembledBody } from '@fallout/rigby2d/dwellers'

const raiderBodies: Record<RaiderVariant, AssembledBody> = {
  sable: 'red',
  rook: 'moldaver',
  jinx: 'bittercup',
  gristle: 'eulogy-jones',
  brick: 'quest-wyatt',
  cutter: 'chet',
}

export function raiderBody(variant: RaiderVariant): AssembledBody {
  return raiderBodies[variant]
}

export function raiderRig(look: RaiderLook) {
  const skeleton = createStudySkeleton(
    raiderBody(look.variant),
    false,
    {
      outfit: 'raider',
      expression: 'angry',
      headwear: 'none',
      hair: look.variant === 'jinx' ? 'mohawk' : undefined,
    },
    undefined,
    'live'
  )
  const slot = skeleton.slots.find((candidate) => candidate.name === 'weapon')
  if (slot) slot.attachment = RAIDER_WEAPONS[look.variant]
  return skeleton
}

export function raiderAtlasPages(look: RaiderLook): AtlasPage[] {
  const body = raiderBody(look.variant)
  const pages: AtlasPage[] = [
    'faces.webp',
    bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp',
    'weapons.png',
  ]
  if (look.variant === 'jinx') pages.push('raider-hair.webp')
  return pages
}
