import {
  attackVariantClip,
  equipmentClip,
  meleeReactionClip,
  type SpecialistFamily,
} from '@fallout/rigby2d/motion'
import { firearms, isMeleeWeapon, meleeFamilies, type StudyWeapon } from '@fallout/rigby2d/weapons'
import {
  ASSEMBLED,
  ASSEMBLED_IDS,
  bodySex,
  type AssembledBody,
  createStudySkeleton,
} from '@fallout/rigby2d/dwellers'
import { isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import { petRig, type PetLook } from '@fallout/rigby2d/pets'
import {
  creatureFraming,
  creatureHeight,
  creatureImageName,
  creatureRig,
  creatureTextureUrl,
  isCreatureKey,
} from '@fallout/rigby2d/creatures'
import { animateRig, type AtlasPage, type PlaybackState } from '@fallout/rigby2d/renderer'
import { raiderAtlasPages, raiderBody, raiderRig } from './raiderRig'

// Alternate names used by the vault's legendary templates.
const aliases = new Map([
  ['colonel autumn', 'augustus autumn'],
  ['dr. li', 'madison li'],
  ['elder lyons', 'owyn lyons'],
])

function resolveBody(model: string): AssembledBody | 'snip-snip' | undefined {
  const key = model.trim().toLowerCase()
  if (key === 'snip snip') return 'snip-snip'
  const name = aliases.get(key) ?? key
  return ASSEMBLED_IDS.find(
    (id) => id.toLowerCase() === name || ASSEMBLED.characters[id].name.toLowerCase() === name
  )
}

const heavyClips: Partial<Record<StudyWeapon, SpecialistFamily>> = {
  minigun: 'Minigun',
  gatlingLaser: 'Gatlin',
  missile: 'Missile',
  fatMan: 'FatMan',
  flamer: 'Flamer',
  junkJet: 'JunkJet',
}

const specialistReactions: Partial<Record<StudyWeapon, SpecialistFamily>> = {
  ...heavyClips,
  laserPistol: 'InstitutePistol',
  alienBlaster: 'InstitutePistol',
  laserRifle: 'InstituteRifle',
}

const specialistKicks: Partial<Record<StudyWeapon, string>> = {
  minigun: 'kickMinigun',
  gatlingLaser: 'kickGatlin',
  missile: 'kickMissile',
  fatMan: 'kickFatMan',
  flamer: 'kickFlamer',
  junkJet: 'kickJunkJet',
  laserPistol: 'kickInstitutePistol',
  alienBlaster: 'kickInstitutePistol',
  laserRifle: 'kickInstituteRifle',
}

// Reactions follow the weapon held by the person struck, independent of the incoming shot.
function equippedClip(clip: string, weapon: StudyWeapon) {
  if (weapon === 'none') {
    if (clip === 'idle') return 'guard'
    if (clip.startsWith('hit')) return 'hit'
    if (clip.startsWith('attack')) return 'attack'
    return clip
  }
  const grip = firearms[weapon].grip
  if (clip.startsWith('hit')) {
    if (grip === 'melee' && isMeleeWeapon(weapon)) return meleeReactionClip(meleeFamilies[weapon])
    const specialist = specialistReactions[weapon]
    if (specialist) return `hit${specialist}`
    return grip === 'rifle' ? 'hitRifle' : 'hitGun'
  }
  if (clip.startsWith('attack')) {
    const base = equipmentClip('attack', weapon, heavyClips[weapon])
    const variant = /(\d)$/.exec(clip)?.[1]
    return variant ? attackVariantClip(base, Number(variant)) : base
  }
  if (clip === 'kick') {
    if (specialistKicks[weapon]) return specialistKicks[weapon]
    return grip === 'rifle' ? 'kickRifle' : 'kick'
  }
  if (clip === 'idle' || clip === 'walk' || clip === 'run') {
    if (grip === 'melee') return equipmentClip(clip, weapon)
    if (clip !== 'idle') return clip
    return grip === 'rifle' ? 'idleRifle' : 'idleGun'
  }
  return clip
}

export function animateVaultActor(
  canvas: HTMLCanvasElement,
  model: string | PetLook | RaiderLook,
  state: () => PlaybackState,
  ready?: (visible: boolean) => void,
  weapon?: StudyWeapon,
  portraitUrl?: string | null,
  arena = false,
  pregnant = false
) {
  const raider = isRaiderLook(model)
  const creature = typeof model === 'string' && isCreatureKey(model) ? model : undefined
  const body = typeof model === 'string' && !creature ? resolveBody(model) : undefined
  if (!body && !raider && !creature && typeof model === 'string') return undefined
  const robot = body === 'snip-snip'
  const sex = bodySex(raider ? raiderBody(model.variant) : (body ?? 'male'))
  const color = portraitUrl?.match(/^\/static\/legendary_dweller_images\/(violet|aurora)\//)?.[1]
  const dye = body && (color === 'violet' || color === 'aurora') ? color : undefined
  const cut = portraitUrl?.match(
    /^\/static\/legendary_dweller_images\/(mohawk|spikes|flat|bearded)\//
  )?.[1]
  const character = body && !robot ? ASSEMBLED.characters[body] : undefined
  const maternity = pregnant && character?.sex === 'female'
  const armored = character?.outfit?.endsWith('/power_armor.png')
  const look =
    character && (cut || maternity)
      ? {
          hair: cut ?? 'none',
          headwear: 'none',
          outfit: maternity ? 'pregnant' : 'original',
          expression: character.expression,
        }
      : undefined
  const skeleton = creature
    ? creatureRig(creature)
    : typeof model === 'string'
      ? createStudySkeleton(body!, false, look, undefined, 'live', dye)
      : raider
        ? raiderRig(model)
        : petRig(model)
  const pages: AtlasPage[] = creature
    ? []
    : raider
      ? raiderAtlasPages(model)
      : [robot ? 'cast.webp' : body ? 'characters.webp' : 'pets.webp']
  if (look) {
    pages.push('faces.webp')
    if (cut) pages.push('raider-hair.webp')
    if (maternity) pages.push('outfits-female.webp')
  }
  if (dye) pages.push(`${dye}.webp`)
  const images = creature
    ? { [creatureImageName(creature)]: creatureTextureUrl(creature) ?? '' }
    : undefined
  const height = creature ? creatureHeight(creature) : robot ? 300 : body || raider ? 390 : 460
  const framing = creature ? creatureFraming(creature) : undefined
  const hand = skeleton.slots.find((slot) => slot.name === 'weapon')
  const equipped = hand && weapon
  if (hand && equipped && equipped !== 'none') {
    hand.attachment = equipped
    if (!raider) pages.push('weapons.png')
    canvas.dataset.weapon = equipped
  } else delete canvas.dataset.weapon
  // The enclosed power helmet sits lower than the hair on the standard rig.
  const displayScale = arena && armored && !look ? 1.1 : 1
  return animateRig(
    canvas,
    { skeleton, pages, height, sex, images, framing, displayScale, resolution: arena ? 2 : 1 },
    equipped
      ? () => {
          const playback = state()
          return { ...playback, clip: equippedClip(playback.clip, equipped) }
        }
      : state,
    ready
  )
}
