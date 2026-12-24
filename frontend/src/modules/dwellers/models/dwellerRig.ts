import { portraitSkinTone, portraitTraits, type HairTraits } from '@fallout/rigby2d/hair'
import { creatureSeed } from '@/core/utils/creatureAssets'
import { getDwellerDisplayName, passesAsHuman } from './dweller'

// Generic human templates extracted from the 20 APK generic presets.
const GENERIC_MALE = [
  'cleric-male',
  'comedian-male',
  'greaser-male',
  'king-male',
  'knight-male',
  'ninja-male',
  'prince-male',
  'professor-male',
  'scifi-fan-male',
  'slasher-male',
  'sports-fan-male',
  'survivor-male',
  'the-mayor-male',
  'wrestler-male',
] as const

const GENERIC_FEMALE = [
  'empress-female',
  'engineer-female',
  'librarian-female',
  'movie-fan-female',
  'soldier-female',
  'surgeon-female',
] as const

export type GenericRigModel = (typeof GENERIC_MALE)[number] | (typeof GENERIC_FEMALE)[number]
export const GENERIC_RIG_MODELS: readonly GenericRigModel[] = [...GENERIC_MALE, ...GENERIC_FEMALE]

// Child and teen humanoids use the APK child costume/face recipes, scaled by CSS.
export const YOUTH_RIG_MODELS = ['child-male', 'child-female', 'teen-male', 'teen-female'] as const
export type YouthRigModel = (typeof YOUTH_RIG_MODELS)[number]

export function isYouthRigModel(value: string): value is YouthRigModel {
  return (YOUTH_RIG_MODELS as readonly string[]).includes(value)
}

export function youthRigModel(
  ageGroup: string | null | undefined,
  gender?: string | null
): YouthRigModel | undefined {
  const age = String(ageGroup ?? '').toLowerCase()
  if (age !== 'child' && age !== 'teen') return undefined
  return `${age}-${String(gender ?? '').toLowerCase() === 'female' ? 'female' : 'male'}`
}

// Named modular dwellers resolve through the renderer, which owns the assembled
// atlas. Keeping this list lightweight avoids loading characters.json eagerly.
const NAMED_RIG_NAMES = new Set<string>([
  '76 overseer',
  'abraham washington',
  'akira katana',
  'allistair tenpenny',
  'amata',
  'ameritus jones',
  'andre grande',
  'angry old woman',
  'augustus autumn',
  'betty',
  'bittercup',
  'blue guy',
  'bounty hunter',
  'brandy valentino',
  'butch',
  'cait',
  'carlos the great',
  'chet',
  'colonel autumn',
  'confessor cromwell',
  'conrad kellogg',
  'cooper howard',
  'covenant leader',
  'crazy old man',
  'danielle hart',
  'desdemona',
  'dr. henry',
  'dr. jackall and mr. grind',
  'dr. li',
  'dweller retiree woman',
  'ed the ghoul',
  'elder lyons',
  'elder maxson',
  'eulogy jones',
  'experiment lady',
  'experiment man',
  'frank blitzer',
  'galahad swingsalot',
  'gentleman',
  'ghoul king',
  'ghoul salesperson',
  'ghoul scavenger',
  'grumpy old man',
  'hank',
  'hank (new vegas)',
  'harkness',
  'heywood yalaff',
  'james',
  'jericho',
  'laurel divinitus',
  'legate',
  'liam binet',
  'luc the human',
  'lucas simms',
  'lucy (new vegas)',
  'lucy maclean',
  'ma june',
  'madison li',
  'martha dewey',
  'max throttle',
  'maximus',
  'melancholic old woman',
  'moira brown',
  'moldaver',
  'mr. burke',
  'mr. house',
  'mr. manager',
  'ncr lady ranger',
  'ncr lady ranger 2',
  'ncr man ranger',
  'ncr man ranger 2',
  'nick valentine',
  'norm',
  'nvb slave 02',
  'nvb slave 03',
  'old longfellow',
  'olive rosenfeld',
  'orion moreno',
  'oscar blood',
  'overseer claff',
  'owyn lyons',
  'paladin',
  'paladin danse',
  'paranoiac',
  'piper',
  'preston garvey',
  'prospero leonard',
  'red',
  'regs',
  'rex chessman',
  'rock hardscrabble',
  's. lyons cross',
  'sarah lyons',
  'scribe rothchild',
  'scribe valdez',
  'shamus rumple',
  'slavey mcslavesalot',
  'snip snip',
  'snake oil salesman',
  'star paladin cross',
  'stephanie',
  'tenderloin fauntleroy',
  'the ghoul',
  'the ghoul (new vegas)',
  'three dog',
  'tina wrenchley',
  'vera majors',
  'victoria watts',
  'wilzig',
  'wyatt',
  'x2 square',
  'zeke',
])

// Each preset supplies a matching face and hands. Clothing is selected separately.
const palettes = {
  Pale: ['greaser-male', 'movie-fan-female'],
  Tan: ['wrestler-male', 'engineer-female'],
  Brown: ['survivor-male', 'surgeon-female'],
  Ebony: ['sports-fan-male', 'soldier-female'],
} as const satisfies Record<string, readonly [GenericRigModel, GenericRigModel]>

interface PortraitIdentity {
  thumbnail_url?: string | null
  image_url?: string | null
}

export function genericRigModel(
  id: string,
  gender?: string | null,
  skin?: string | null
): GenericRigModel {
  const female = gender?.toLowerCase() === 'female'
  const tone = portraitSkinTone(skin)
  if (tone) return palettes[tone][female ? 1 : 0]
  const pool = female ? GENERIC_FEMALE : GENERIC_MALE
  return pool[Math.abs(creatureSeed(id)) % pool.length]
}

// Arena snapshots carry portrait URLs even when the full appearance is absent.
function portraitTone(person: PortraitIdentity) {
  return portraitTraits(person.thumbnail_url ?? person.image_url)?.tone
}

export function isGenericRigModel(value: string): value is GenericRigModel {
  return (GENERIC_RIG_MODELS as readonly string[]).includes(value)
}

export function isNamedRig(name: string): boolean {
  return NAMED_RIG_NAMES.has(name.trim().toLowerCase())
}

/**
 * Rig model passed to VaultActor. Named dwellers keep their name so the
 * renderer resolves the matching assembled preset; everyone else, including legendary
 * dwellers without a preset of their own, uses a stable generic or race body.
 */
export interface RigDweller extends PortraitIdentity {
  id: string
  first_name?: string | null
  last_name?: string | null
  age_group?: string | null
  rarity?: string | null
  gender?: string | null
  visual_attributes?: {
    skin_tone?: string | null
    race?: string | null
    state_of_being?: string | null
  } | null
}

const RACE_STATES: Readonly<Record<string, { name: string; states: readonly string[] }>> = {
  ghoul: { name: 'ghoul', states: ['sane', 'wild', 'feral'] },
  super_mutant: { name: 'supermutant', states: ['average', 'mild', 'behemoth'] },
  synth: { name: 'synth', states: ['gen2', 'gen1'] },
}

/**
 * Rig for a visibly non-human adult. The stock portrait decides, so the actor matches the picture
 * beside it; custom portraits fall back to race, state and gender. Gen 3 synths never get one:
 * their rig would reveal them.
 */
export function raceRigModel(
  person: Pick<RigDweller, 'gender' | 'visual_attributes' | keyof PortraitIdentity>
): string | undefined {
  const race = RACE_STATES[person.visual_attributes?.race ?? '']
  if (!race || passesAsHuman(person)) return undefined
  const portrait = /FOS_Dw_Default_((?:Ghoul|SuperMutant|Synth)_\w+)\./.exec(
    person.thumbnail_url ?? person.image_url ?? ''
  )?.[1]
  const drawn = portrait?.toLowerCase().replaceAll('_', '-')
  if (drawn?.startsWith(race.name) && !drawn.includes('gen3')) return drawn
  const saved = person.visual_attributes?.state_of_being?.replace('gen_', 'gen') ?? ''
  const state = race.states.includes(saved) ? saved : race.states[0]
  if (state === 'gen1') return 'synth-gen1'
  return `${race.name}-${person.gender?.toLowerCase() === 'female' ? 'female' : 'male'}-${state}`
}

export function dwellerRigModel(dweller: RigDweller | null | undefined): string | undefined {
  if (!dweller) return undefined
  const age = dweller.age_group ?? 'adult'
  if (age === 'child' || age === 'teen') {
    return passesAsHuman(dweller) ? youthRigModel(age, dweller.gender) : undefined
  }
  if (!['adult', 'elder'].includes(age)) return undefined
  const name = getDwellerDisplayName(dweller)
  const named = isNamedRig(name)
  if (!named) {
    const race = raceRigModel(dweller)
    if (race) return race
  }
  if (named) return dweller.rarity === 'legendary' ? name.trim().toLowerCase() : name
  if (!passesAsHuman(dweller)) return undefined
  return genericRigModel(
    dweller.id,
    dweller.gender,
    dweller.visual_attributes?.skin_tone ?? portraitTone(dweller)
  )
}

export type RigAppearance = HairTraits & {
  skin_tone?: string | null
  /**
   * Persisted narrative headgear. Saved expressions set the actor's resting
   * face while strong action/mood clips still take precedence.
   */
  headgear?: string | null
  expression?: string | null
  height?: string | null
  build?: string | null
  makeup?: string | null
  distinguishing_features?: string[] | null
  accessory?: string | null
}
export type FighterAppearances = ReadonlyMap<string, RigAppearance | null | undefined>

export interface RigAppearanceDetails {
  faceDetails: string[]
  earrings?: string
  septum?: string
  lip?: string
  tattoo?: string
}

const normalizeTrait = (value?: string | null) =>
  (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-_\s]+/g, ' ')

// The art only covers the head, so marks placed elsewhere stay descriptive.
const OFF_FACE =
  /\b(arms?|forearms?|hands?|wrists?|fingers?|knuckles?|legs?|thighs?|knees?|foot|feet|chest|back|neck|shoulders?|torso|stomach|abdomen|ribs?|hips?)\b/
const JEWELRY =
  /pierc|\brings?\b|earring|\bhoops?\b|\bstuds?\b|\bcuff\b|horseshoe|labret|snake ?bites?\b/
const UNDRAWN_PIERCING = /\b(eyebrow|brow|tongue|navel|belly|cheek|nipple|bridge)\b/

/** Map the free-form makeup field onto an extracted face-mask overlay. */
export function makeupFaceDetail(makeup?: string | null): string | undefined {
  const value = normalizeTrait(makeup)
  if (!value || ['none', 'no makeup', 'natural', 'bare'].includes(value)) return undefined
  if (/glitter|sparkle|shimmer/.test(value)) return 'glitter'
  if (/skull|skeleton|bone/.test(value)) return 'skull'
  if (/war\s*paint|face\s*paint|bandit|smear|eye\s*black|camouflage/.test(value))
    return 'face-paint'
  if (/green|festival|clown|jester/.test(value)) return 'makeup-02'
  if (/kiss|heart|cherry|rouge/.test(value)) return 'makeup-04'
  if (/freckle|beauty/.test(value)) return 'makeup-03'
  if (/dark|smoky|smokey|goth|glam|dramatic|eyeliner|eyeshadow|winged|evening/.test(value))
    return 'makeup-06'
  if (/liner|soft|subtle/.test(value)) return 'makeup-05'
  return 'makeup'
}

// First match wins, so the specific names come before plain glasses.
const FACE_ACCESSORIES: readonly (readonly [RegExp, string])[] = [
  [/\bclown nose\b/, 'clown-nose'],
  [/\b(surgical|medical|surgeons?) mask\b/, 'surgical-mask'],
  [/\b(thief|bandit|domino) mask\b/, 'bandit-mask'],
  [/\bmonocle\b/, 'monocle'],
  [/\bgoggles\b/, 'goggles'],
  [/\baviators?\b/, 'aviators'],
  [/\b(sunglasses|shades)\b/, 'sunglasses'],
  [/\bcat ?eye\b.*\bglasses\b/, 'cat-eye-glasses'],
  [/\bround\b.*\b(glasses|spectacles)\b/, 'round-glasses'],
  [/\b(eye)?glasses\b|\bspectacles\b/, 'glasses'],
]
const NOT_WORN = /\b(forehead|neck|pocket|belt|hand|broken|magnifying|without|no)\b/

/** Glasses and masks worn on the face; anything pushed up or carried stays descriptive. */
export function faceAccessoryDetail(accessory?: string | null): string | undefined {
  const value = normalizeTrait(accessory)
  if (NOT_WORN.test(value)) return undefined
  return FACE_ACCESSORIES.find(([name]) => name.test(value))?.[1]
}

/**
 * Map persisted appearance fields onto visuals already available in the rig:
 * extracted face-mask overlays and the lab's piercing/tattoo adornments.
 * Free-form traits without matching artwork (for example birthmarks or
 * prosthetic limbs) stay descriptive only; eye colour has no rig asset.
 */
export function rigDetailsForAppearance(
  appearance?: RigAppearance | null,
  { elder = false, ownFace = false } = {}
): RigAppearanceDetails {
  const faceDetails: string[] = []
  let earrings: string | undefined
  let septum: string | undefined
  let lip: string | undefined
  let tattoo: string | undefined
  const addDetail = (detail: string | undefined) => {
    if (detail && !faceDetails.includes(detail)) faceDetails.push(detail)
  }
  let accessory = faceAccessoryDetail(appearance?.accessory)
  if (elder) addDetail('wrinkles')
  addDetail(makeupFaceDetail(appearance?.makeup))
  for (const raw of appearance?.distinguishing_features ?? []) {
    const feature = normalizeTrait(raw)
    if (/\b(tattoo(s|ed)?|ink)\b/.test(feature)) {
      if (/atom|orbit|science/.test(feature)) tattoo ??= 'atom'
      else if (/bolt|lightning|voltage/.test(feature)) tattoo ??= 'bolt'
      else tattoo ??= 'rose'
      continue
    }
    if (!OFF_FACE.test(feature)) {
      if (/\bscar(s|red|ring)?\b/.test(feature))
        addDetail(
          /\bnose\b/.test(feature)
            ? 'scar-nose'
            : /\b(eye|eyebrow|brow)\b/.test(feature)
              ? 'scar-eye'
              : 'scar'
        )
      if (/\bwrinkle(s|d)?\b/.test(feature)) addDetail('wrinkles')
      if (/\bfreckle(s|d)?\b|\bmoles?\b/.test(feature)) addDetail('freckles')
    }
    accessory ??= faceAccessoryDetail(feature)
    if (/\beye ?patch\b/.test(feature)) addDetail('eyepatch')
    if (/\b(war|face) ?paint\b/.test(feature)) addDetail('face-paint')
    if (/^skull$|\bskull\b.*\b(paint|makeup)\b/.test(feature)) addDetail('skull')
    if (/\b(nose|septum)\b/.test(feature) && JEWELRY.test(feature))
      septum ??= /horseshoe/.test(feature) ? 'horseshoe' : 'ring'
    else if (/\bear(s|lobes?|rings?)?\b/.test(feature) && JEWELRY.test(feature))
      earrings ??= /\bhoops?\b|\bring\b/.test(feature)
        ? 'hoop'
        : /\bdrops?\b|garnet/.test(feature)
          ? 'drop'
          : 'stud'
    else if (
      /\blips?\b|labret|snake ?bites?\b|\bcuff piercing\b/.test(feature) &&
      JEWELRY.test(feature)
    )
      lip ??= /cuff/.test(feature) ? 'cuff' : /bite/.test(feature) ? 'bites' : 'labret'
    else if (/^(\w+ )?(piercings?|pierced)$/.test(feature) && !UNDRAWN_PIERCING.test(feature))
      earrings ??= 'stud'
  }
  // Worn over scars and makeup. A surgical mask also hides the mouth and nose jewelry.
  if (ownFace) accessory = undefined
  addDetail(accessory)
  if (accessory === 'surgical-mask') septum = lip = undefined
  return {
    faceDetails,
    ...(earrings ? { earrings } : {}),
    ...(septum ? { septum } : {}),
    ...(lip ? { lip } : {}),
    ...(tattoo ? { tattoo } : {}),
  }
}

// Headwear shared by humans and the non-human race pages built with the APK rigs.
const RACE_HEADGEAR_BY_NAME: Readonly<Record<string, string>> = {
  'baseball cap': 'baseballUniform',
  'combat helmet': 'combat_armor',
  'cowboy hat': 'cowboy_hat',
  'duster hat': 'RottedDuster',
  'enclave officer cap': 'EnclaveOfficerUniform',
  'gas mask': 'hazmat',
  'hazmat helmet': 'hazmat',
  'military beret': 'military_cap',
  'military cap': 'military_cap',
  'military helmet': 'military',
  'ncr ranger helmet': 'ncr_ranger',
  'power armor helmet': 'PowerArmor_51',
  'pre war cowboy hat': 'PrewarCowboyOutfit',
  'prewar cowboy hat': 'PrewarCowboyOutfit',
  'security helmet': 'VaultSecurityOutfit_{sex}_helmet',
  't 51 helmet': 'PowerArmor_51',
  'vault security helmet': 'VaultSecurityOutfit_{sex}_helmet',
  'vault tec helmet': 'VaultSecurityOutfit_{sex}_helmet',
}

const HUMAN_HEADGEAR_BY_NAME: Readonly<Record<string, string>> = {
  bandana: 'bandana',
  'bowler hat': 'bowler_hat',
  fedora: 'fedora',
  ushanka: 'ushanka',
  beanie: 'beanie',
  'newsboy cap': 'newsboy_cap',
  'hooded coat': 'hooded_coat',
}

const RIG_HEADGEAR_BY_NAME: Readonly<Record<string, string>> = {
  ...RACE_HEADGEAR_BY_NAME,
  ...HUMAN_HEADGEAR_BY_NAME,
}

/**
 * Map persisted appearance headgear onto the nearest assembled rig headwear key.
 * Unknown/cosmetic options stay unwired rather than inventing artwork. The
 * human-only pieces are not part of the prepared race atlases yet.
 */
export function rigHeadgearForName(
  name: string | null | undefined,
  allowHumanHeadwear = true
): string | undefined {
  const key = name?.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')
  if (!key) return undefined
  return (allowHumanHeadwear ? RIG_HEADGEAR_BY_NAME : RACE_HEADGEAR_BY_NAME)[key]
}

/** Full-face rig coverings hide the separate hair and facial-hair layers. */
export function rigHeadgearCoversFace(rigHeadwear: string | undefined): boolean {
  return (
    rigHeadwear === 'hazmat' ||
    rigHeadwear === 'ncr_ranger' ||
    rigHeadwear === 'PowerArmor_51' ||
    rigHeadwear === 'hooded_coat'
  )
}

export interface ArenaRigFighter extends PortraitIdentity {
  id: string
  name: string
  gender?: string | null
  race?: string | null
  age_group?: string | null
}

/** Rig model for an arena fighter; keeps the caller's name casing for named rigs. */
export function arenaRigModel(
  fighter: ArenaRigFighter | null | undefined,
  appearance?: RigAppearance | null
): string | undefined {
  if (!fighter) return undefined
  const age = fighter.age_group ?? 'adult'
  if (age === 'child' || age === 'teen') {
    return passesAsHuman({ visual_attributes: { race: fighter.race } })
      ? youthRigModel(age, fighter.gender)
      : undefined
  }
  if (!['adult', 'elder'].includes(age)) return undefined
  if (isNamedRig(fighter.name)) return fighter.name
  const race = raceRigModel({ ...fighter, visual_attributes: { race: fighter.race } })
  if (race) return race
  return genericRigModel(fighter.id, fighter.gender, appearance?.skin_tone ?? portraitTone(fighter))
}
