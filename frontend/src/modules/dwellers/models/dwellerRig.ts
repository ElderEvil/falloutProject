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
 * Rig model passed to VaultActor. Legendary and named dwellers keep their name
 * so the renderer resolves the matching assembled preset; unnamed adult
 * humanoids use a stable generic preset.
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

export function dwellerRigModel(dweller: RigDweller | null | undefined): string | undefined {
  if (!dweller) return undefined
  const age = dweller.age_group ?? 'adult'
  if (age === 'child' || age === 'teen') {
    return passesAsHuman(dweller) ? youthRigModel(age, dweller.gender) : undefined
  }
  if (!['adult', 'elder'].includes(age)) return undefined
  if (dweller.rarity === 'legendary') {
    return getDwellerDisplayName(dweller).trim().toLowerCase() || undefined
  }
  if (!passesAsHuman(dweller)) return undefined
  const name = getDwellerDisplayName(dweller)
  if (isNamedRig(name)) return name
  return genericRigModel(
    dweller.id,
    dweller.gender,
    dweller.visual_attributes?.skin_tone ?? portraitTone(dweller)
  )
}

export type RigAppearance = HairTraits & { skin_tone?: string | null }
export type FighterAppearances = ReadonlyMap<string, RigAppearance | null | undefined>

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
  if (!passesAsHuman({ visual_attributes: { race: fighter.race } })) return undefined
  if (isNamedRig(fighter.name)) return fighter.name
  return genericRigModel(fighter.id, fighter.gender, appearance?.skin_tone ?? portraitTone(fighter))
}
