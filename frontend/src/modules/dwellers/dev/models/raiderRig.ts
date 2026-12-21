import { raiderWeaponKind, type RaiderLook, type RaiderVariant } from '@/core/utils/creatureAssets'
import { bodySex, createStudySkeleton, type AssembledBody } from './rigbyStudy'
import type { StudyWeapon } from './studyWeapons'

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

const RAIDER_WEAPON_IDS: Record<RaiderVariant, StudyWeapon> = {
  sable: 'shotgun',
  rook: 'sword',
  jinx: 'rifle',
  gristle: 'bat',
  brick: 'pipe',
  cutter: 'cleaver',
}

export function raiderBody(variant: RaiderVariant): AssembledBody {
  return RAIDER_RIG_LOOKS[variant].body
}

export function raiderRig(look: RaiderLook) {
  const config = RAIDER_RIG_LOOKS[look.variant]
  const skeleton = createStudySkeleton(config.body, false, {
    outfit: 'raider',
    expression: config.expression,
    headwear: 'none',
  })
  const weapon = RAIDER_WEAPON_IDS[look.variant]
  if (weapon !== 'none') {
    const slot = skeleton.slots.find((candidate) => candidate.name === 'weapon')
    if (slot) slot.attachment = weapon
  }
  return skeleton
}

export function raiderAtlasPages(look: RaiderLook): string[] {
  const body = raiderBody(look.variant)
  const pages = ['faces.webp', bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp']
  if (raiderWeaponKind(look.variant)) pages.push('weapons.png')
  return pages
}
