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
import { isRaceBody, racePage, raceSkin, RACES, type RaceBody } from '@fallout/rigby2d/races'
import { WARDROBE, wardrobeOutfit, mutantKit, wardrobePage } from '@fallout/rigby2d/wardrobe'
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
import {
  animateRig,
  type AtlasPage,
  type PlaybackState,
  type RigCue,
} from '@fallout/rigby2d/renderer'
import {
  isGenericRigModel,
  isYouthRigModel,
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
  institutePistol: 'InstitutePistol',
  alienBlaster: 'InstitutePistol',
  laserRifle: 'InstituteRifle',
}

// Bodies whose hat, mask or crown belongs to an outfit drawn on another sheet.
const SIGNATURE_OUTFITS: Readonly<Record<string, readonly string[]>> = {
  'sarah-lyons': ['female-powerarmor', 'female-powerarmor-51'],
  'star-paladin-cross': ['female-powerarmor', 'female-powerarmor-51'],
  'ninja-male': ['male-ninjasuit'],
  'professor-male': ['male-professorspecial'],
  'movie-fan-female': ['female-moviefanfemalespecial'],
  'king-male': ['male-king'],
  'knight-male': ['male-knightspecial'],
  'comedian-male': ['male-comedianmalespecial'],
  'empress-female': ['female-empress'],
  'librarian-female': ['female-librarianfemalespecial'],
  'slasher-male': ['male-slasherspecial'],
  'scifi-fan-male': ['male-scifispecial'],
  'the-mayor-male': ['male-mayorspecial'],
  'prince-male': ['male-prince'],
}

const specialistKicks: Partial<Record<StudyWeapon, string>> = {
  minigun: 'kickMinigun',
  gatlingLaser: 'kickGatlin',
  missile: 'kickMissile',
  fatMan: 'kickFatMan',
  flamer: 'kickFlamer',
  junkJet: 'kickJunkJet',
  laserPistol: 'kickInstitutePistol',
  institutePistol: 'kickInstitutePistol',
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
  robotTools?: RobotTools,
  onCue?: (cue: RigCue) => void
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
  const wears = (name?: string | null) => wardrobeOutfit(name, sex === 'w' ? 'female' : 'male')
  const outfit = maternity ? 'maternity' : outfitName?.trim()
  // Without an equipped outfit synths wear the Institute uniform; other races keep the clothes of their state.
  // The first generation is a bare machine, so it goes without.
  const uniform =
    body?.startsWith('synth-') && !body.startsWith('synth-gen1')
      ? 'Advanced Institute jumper'
      : character && (ordinary || !outfit)
        ? 'Vault jumpsuit'
        : undefined
  // Every other outfit is cut for an adult body.
  const youth = typeof model === 'string' && isYouthRigModel(model)
  const rigOutfit = youth
    ? wears('Child clothes')
    : character || race
      ? (wears(outfit) ?? wears(uniform))
      : undefined
  const armored = character?.outfit?.endsWith('/power_armor.png')
  // A named dweller in their own costume keeps its helmet, unless they chose a new haircut.
  const signature = SIGNATURE_OUTFITS[body ?? '']
  const ownCostume =
    !ordinary &&
    (!rigOutfit ||
      (signature ? signature.includes(rigOutfit) : WARDROBE[rigOutfit].art === character?.outfit))
  const ownHeadwear = character?.helmet && ownCostume && !cut ? 'original' : 'none'
  const headwear = maternity
    ? 'none'
    : (rigHeadgearForName(appearance?.headgear, !race) ?? ownHeadwear)
  const sealedHeadwear = rigHeadgearCoversFace(headwear)
  const details = race
    ? undefined
    : rigDetailsForAppearance(appearance, {
        elder: ordinary && !!portraitUrl?.includes('/variants/elder/'),
        // Named dwellers keep the glasses, mask or beard drawn into their own face.
        ownFace: !ordinary && !!character?.faceMask,
      })
  const masked = details?.faceDetails.includes('surgical-mask')
  const hasDetails = Boolean(
    details &&
    (details.faceDetails.length ||
      details.earrings ||
      details.septum ||
      details.lip ||
      details.tattoo)
  )
  const build = race ? undefined : appearance?.build
  const hairStyle = race ? undefined : traits?.hairStyle
  const look =
    (character || race) &&
    (cut || rigOutfit || headwear !== 'none' || hasDetails || Boolean(build) || hairStyle)
      ? {
          hair: sealedHeadwear ? 'none' : (cut ?? 'none'),
          hairSource: traits?.hairSource,
          ...(hairStyle ? { hairStyle } : {}),
          facialHair:
            sealedHeadwear || masked ? null : traits ? (traits.facialHair ?? null) : undefined,
          headwear,
          outfit: rigOutfit ?? 'original',
          skin: body && isRaceBody(body) ? raceSkin(body, appearance?.skin_tone) : undefined,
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
    if (rigOutfit) pages.push('skins.webp', wardrobePage(rigOutfit))
    const kit = mutantKit(body ?? '', rigOutfit)
    if (kit) pages.push(wardrobePage(kit))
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
  const displayScale =
    arena && armored && (!look || headwear === 'original') ? 1.1 : (race?.build?.height ?? 1)
  const isPet = typeof model !== 'string' && !raider
  const grid = canvas.closest('.room-grid')
  const room = grid && canvas.closest('.room-dwellers')
  const cadence = grid
    ? () => {
        if (grid.classList.contains('room-grid--covered')) return 'paused' as const
        if (room?.hasAttribute('data-scene')) return 'normal' as const
        return isPet ? ('light' as const) : ('ambient' as const)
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
    ready,
    onCue
  )
}
