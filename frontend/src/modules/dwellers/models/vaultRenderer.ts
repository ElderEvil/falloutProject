import { ordinaryHair, portraitCut, portraitDye } from '@fallout/rigby2d/hair'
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
  isAssembledBody,
  type AssembledBody,
  createStudySkeleton,
} from '@fallout/rigby2d/dwellers'
import { isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import type { RobotTools } from '@fallout/rigby2d/cast'
import { isRaceBody, racePage, RACES, type RaceBody } from '@fallout/rigby2d/races'
import { petRig, type PetLook } from '@fallout/rigby2d/pets'
export { petClipKey } from '@fallout/rigby2d/pets'
import {
  creatureFraming,
  creatureHeight,
  creatureImageName,
  creatureRig,
  creatureTextureUrl,
  isCreatureKey,
} from '@fallout/rigby2d/creatures'
import { animateRig, type AtlasPage, type PlaybackState } from '@fallout/rigby2d/renderer'
import {
  isGenericRigModel,
  rigDetailsForAppearance,
  rigHeadgearCoversFace,
  rigHeadgearForName,
  type RigAppearance,
} from './dwellerRig'
import { raiderAtlasPages, raiderBody, raiderRig } from './raiderRig'

// Alternate names used by the vault's legendary templates.
const aliases = new Map([
  ['colonel autumn', 'augustus autumn'],
  ['dr. li', 'madison li'],
  ['elder lyons', 'owyn lyons'],
])

function resolveBody(model: string): AssembledBody | RaceBody | 'snip-snip' | undefined {
  const key = model.trim().toLowerCase()
  if (isRaceBody(key)) return key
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

// Gameplay outfit catalog names mapped to the nearest assembled wardrobe key.
// Order matters: specific catalogs (power armor, jumpsuits, vault security) win.
const OUTFIT_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/power armor/i, 'PowerArmor_51'],
  [/vault security/i, 'VaultSecurityOutfit_{sex}'],
  [/handyman|mechanic|engineer|robco|factory/i, 'handyman'],
  [/vault 33/i, 'Vault33Suit_{sex}'],
  [/vault(?: suit| jumpsuit)|\bvault suit\b|\bjumpsuit\b/i, 'jumpsuit'],
  [/courser|institute|synth/i, 'Courser'],
  [/hazmat|radiation suit|rad helmet/i, 'hazmat'],
  [/enclave/i, 'EnclaveOfficerUniform'],
  [/ncr\b/i, 'ncr_ranger'],
  [/brotherhood|\bbos\b|scribe|initiate|\brobe\b|clergy|confessor|elder|pilgrim/i, 'scribe'],
  [/raider|metal armor|spike armor/i, 'raider'],
  [
    /combat armor|battle armor|leather armor|merc gear|mercenary|firefighter|robot armor|synth armor/i,
    'combat_armor',
  ],
  [/cowboy/i, 'PrewarCowboyOutfit'],
  [
    /duster|trench coat|longcoat|sheriff|bounty hunter|survivor|wasteland gear|explorer gear|travelwear/i,
    'RottedDuster',
  ],
  [
    /gambler|formal|\bsuit\b|nightwear|wedding|\bdress\b|provocateur|attire|casualwear|relaxedwear|socialite|schoolmarm|waitress|rocker/i,
    'gambler',
  ],
  [/lab coat|scientist|doctor|medic|surgeon|chemist|science/i, 'lab'],
  [/baseball|sports fan|wrestler|athletic/i, 'baseballUniform'],
  [/military|fatigues|commander|officer|soldier|uniform/i, 'military'],
]

/** Resolve a player-equipped outfit name to an assembled rig wardrobe key. */
export function rigOutfitForName(name: string | null | undefined): string | undefined {
  const normalized = (name ?? '').trim()
  if (!normalized) return undefined
  return OUTFIT_RULES.find(([pattern]) => pattern.test(normalized))?.[1]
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
    if (clip !== 'idle') return equipmentClip(clip, weapon, heavyClips[weapon])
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
  pregnant = false,
  outfitName?: string | null,
  appearance?: RigAppearance | null,
  robotTools?: RobotTools
) {
  const raider = isRaiderLook(model)
  const creature = typeof model === 'string' && isCreatureKey(model) ? model : undefined
  const body = typeof model === 'string' && !creature ? resolveBody(model) : undefined
  if (!body && !raider && !creature && typeof model === 'string') return undefined
  const robot = body === 'snip-snip'
  const sex = bodySex(raider ? raiderBody(model.variant) : (body ?? 'male'))
  // Match the incoming id, since named rares can share an underlying generic body.
  const ordinary = typeof model === 'string' && isGenericRigModel(model)
  const race = body && isRaceBody(body) ? RACES[body] : undefined
  const character = body && isAssembledBody(body) ? ASSEMBLED.characters[body] : undefined
  const sheet = body && isRaceBody(body) ? racePage(body, appearance?.skin_tone) : undefined
  const traits =
    ordinary && character ? ordinaryHair(character.sex, appearance, portraitUrl) : undefined
  const cut = traits ? traits.cut : race ? undefined : portraitCut(portraitUrl)
  const dye = traits ? traits.dye : character ? portraitDye(portraitUrl) : undefined
  const maternity = pregnant && (character ?? race)?.sex === 'female'
  const rigOutfit = maternity
    ? 'pregnant'
    : character
      ? (rigOutfitForName(outfitName) ??
        (ordinary || !outfitName?.trim() ? 'Vault33Suit_{sex}' : undefined))
      : // Without an equipped outfit a race keeps the clothes of its state of being.
        race && rigOutfitForName(outfitName)
  const armored = character?.outfit?.endsWith('/power_armor.png')
  // A named dweller in their own costume keeps its helmet, unless they chose a new haircut.
  const ownHeadwear = character?.helmet && !rigOutfit && !cut ? 'original' : 'none'
  const headwear = maternity
    ? 'none'
    : (rigHeadgearForName(appearance?.headgear, !race) ?? ownHeadwear)
  const sealedHeadwear = rigHeadgearCoversFace(headwear)
  const details = race ? undefined : rigDetailsForAppearance(appearance)
  const hasDetails = Boolean(
    details &&
    (details.faceDetails.length ||
      details.earrings ||
      details.septum ||
      details.lip ||
      details.tattoo)
  )
  const build = race ? undefined : appearance?.build
  const look =
    (character || race) && (cut || rigOutfit || headwear !== 'none' || hasDetails || Boolean(build))
      ? {
          hair: sealedHeadwear ? 'none' : (cut ?? 'none'),
          hairSource: traits?.hairSource,
          facialHair: sealedHeadwear ? null : traits ? (traits.facialHair ?? null) : undefined,
          headwear,
          outfit: rigOutfit ?? 'original',
          expression: character?.expression ?? 'normal',
          ...(build ? { build } : {}),
          ...(details?.faceDetails.length ? { faceDetails: details.faceDetails } : {}),
          ...(details?.earrings ? { earrings: details.earrings } : {}),
          ...(details?.septum ? { septum: details.septum } : {}),
          ...(details?.lip ? { lip: details.lip } : {}),
          ...(details?.tattoo ? { tattoo: details.tattoo } : {}),
        }
      : undefined
  const skeleton = creature
    ? creatureRig(creature)
    : typeof model === 'string'
      ? createStudySkeleton(body!, false, look, robotTools, 'live', dye)
      : raider
        ? raiderRig(model)
        : petRig(model)
  const pages: AtlasPage[] = creature
    ? []
    : raider
      ? raiderAtlasPages(model)
      : [robot ? 'cast.webp' : (sheet ?? (body ? 'characters.webp' : 'pets.webp'))]
  if (look) {
    if (!race) pages.push('faces.webp')
    if (look.faceDetails?.length) pages.push('face-details.webp')
    if (look.earrings || look.septum || look.lip || look.tattoo) pages.push('adornments.svg')
    if (race && headwear !== 'none') pages.push('race-hats.webp')
    // The assembled slots account for maternity, built-in beards and helmet coverage.
    if (skeleton.slots.some(({ name }) => name === 'hair' || name === 'features'))
      pages.push('raider-hair.webp')
    if (rigOutfit)
      pages.push(bodySex(body ?? 'male') === 'w' ? 'outfits-female.webp' : 'outfits.webp')
  }
  if (dye && !look) pages.push('faces.webp')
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
  const displayScale = arena && armored && (!look || headwear === 'original') ? 1.1 : 1
  const grid = canvas.closest('.room-grid')
  const room = grid && canvas.closest('.room-dwellers')
  const cadence = grid
    ? () => {
        if (grid.classList.contains('room-grid--covered')) return 'paused' as const
        return room?.hasAttribute('data-scene') ? ('normal' as const) : ('ambient' as const)
      }
    : undefined
  return animateRig(
    canvas,
    {
      skeleton,
      pages,
      height,
      humanoid: Boolean(raider || (body && !robot)),
      sex,
      images,
      framing,
      displayScale,
      cadence,
      resolution: arena ? 2 : 1,
    },
    equipped
      ? () => {
          const playback = state()
          return { ...playback, clip: equippedClip(playback.clip, equipped) }
        }
      : state,
    ready
  )
}
