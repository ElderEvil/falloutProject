import type { AtlasPage } from '@fallout/rigby2d/renderer'
import { RAIDER_WEAPONS, type RaiderLook, type RaiderVariant } from '@/core/utils/creatureAssets'
import { bodySex, createStudySkeleton, type AssembledBody } from '@fallout/rigby2d/dwellers'

type RaiderRigLook = {
  body: AssembledBody
  expression: 'angry' | 'normal'
}

const RAIDER_RIG_LOOKS: Record<RaiderVariant, RaiderRigLook> = {
  sable: { body: 'red', expression: 'angry' },
  rook: { body: 'moldaver', expression: 'normal' },
  jinx: { body: 'bittercup', expression: 'angry' },
  gristle: { body: 'jericho', expression: 'angry' },
  brick: { body: 'preston-garvey', expression: 'normal' },
  cutter: { body: 'james', expression: 'angry' },
}

export function raiderBody(variant: RaiderVariant): AssembledBody {
  return RAIDER_RIG_LOOKS[variant].body
}

export function raiderRig(look: RaiderLook) {
  const config = RAIDER_RIG_LOOKS[look.variant]
  const skeleton = createStudySkeleton(
    config.body,
    false,
    {
      outfit: 'raider',
      expression: config.expression,
      headwear: 'none',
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
  return [
    'faces.webp',
    bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp',
    'weapons.png',
  ]
}
