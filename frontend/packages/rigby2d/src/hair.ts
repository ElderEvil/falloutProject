const cuts = {
  none: 'Original hair',
  mohawk: 'Raider mohawk',
  spikes: 'Wild spikes',
  flat: 'Flat top',
}

export function hairChoices(sex: string | undefined): typeof cuts & { bearded?: string } {
  return sex === 'male'
    ? { ...cuts, bearded: 'Mohawk + beard' }
    : { ...cuts, spikes: 'Spiked ponytail' }
}

export const naturalTints = ['black', 'blonde', 'brunette', 'brown', 'gray', 'red'] as const
export const hairDyes = ['violet', 'aurora', ...naturalTints] as const
export type HairDye = (typeof hairDyes)[number]
export function portraitCut(url?: string | null) {
  const standard = url?.match(/_Cut(Mohawk|Spikes|Flat|Bearded)\.webp$/)?.[1]
  const legendary = url?.match(
    /^\/static\/legendary_dweller_images\/(mohawk|spikes|flat|bearded)\//
  )?.[1]
  return standard?.toLowerCase() ?? legendary
}

const toneByAlias = new Map<string, 'Pale' | 'Tan' | 'Brown' | 'Ebony'>([
  ['fair', 'Pale'],
  ['light', 'Pale'],
  ['pale', 'Pale'],
  ['tan', 'Tan'],
  ['brown', 'Brown'],
  ['dark brown', 'Brown'],
  ['ebony', 'Ebony'],
])

export function portraitSkinTone(value?: string | null) {
  const key = value?.trim().toLowerCase()
  return key ? toneByAlias.get(key) : undefined
}

export function portraitTraits(url?: string | null) {
  return url?.match(
    /\/variants\/(?:adult|elder|cuts)\/FOS_Dw_Default_Human_(?:Elder_)?(?:Male|Female)_Skin(?<tone>[A-Za-z]+)_(?:Hair(?<color>[A-Za-z]+)|Cut[A-Za-z]+)\.webp$/
  )?.groups
}

export function portraitDye(url?: string | null) {
  const folder = url?.match(/^\/static\/legendary_dweller_images\/(\w+)\//)?.[1]
  const color = (folder ?? portraitTraits(url)?.color)?.trim().toLowerCase()
  return hairDyes.find((dye) => dye === color)
}

export interface HairTraits {
  hair_color?: string | null
  hair_style?: string | null
  facial_hair?: string | null
}

// Natural and premium palette stops matching the generated dye sheets.
const tints: Record<HairDye, string> = {
  black: '221e25',
  blonde: 'e5b854',
  brunette: '48261e',
  brown: '7b4b30',
  gray: 'aba7a4',
  red: 'be3b1d',
  violet: '8a0b70',
  aurora: '067375',
}

export function hairTint(dye?: HairDye) {
  return tints[dye ?? 'brown']
}

// Only use isolated hair layers. The resident keeps their own face and skin.
const styles = {
  male: {
    short: 'harkness',
    'buzz cut': 'maximus',
    wavy: 'butch-modular',
    curly: 'james',
  },
  female: {
    'buzz cut': 'maximus',
    short: 'madison-li',
    long: 'bittercup',
    ponytail: 'amata',
    curly: 'betty',
    wavy: 'moldaver',
  },
} as const

// Cropped grayscale hair layers that cover styles missing from the named portraits.
const hairLayers: Record<'male' | 'female', readonly string[]> = {
  male: ['long', 'ponytail', 'bun', 'braided', 'dreadlocks'],
  female: ['bun', 'braided', 'dreadlocks'],
}

const beards = new Map([
  ['stubble', 'features-eulogy-jones'],
  ['goatee', 'features-quest-jackall-grind'],
  ['moustache', 'features-quest-nvb-slave-01'],
  ['beard', 'features-jericho'],
])

export function ordinaryHair(
  sex: 'male' | 'female',
  traits?: HairTraits | null,
  url?: string | null
) {
  // Generated profiles say "Short Hair" and "Full Beard"; older catalogs say "short" and "beard".
  const style = traits?.hair_style
    ?.trim()
    .toLowerCase()
    .replace(/ hair$/, '')
    .replace(/^cropped$/, 'short')
  const color = traits?.hair_color?.trim().toLowerCase()
  const elder = url?.includes('/variants/elder/')
  const saved =
    color === 'graying' || color === 'white' ? 'gray' : color === 'auburn' ? 'red' : color
  const dye = elder ? 'gray' : (hairDyes.find((value) => value === saved) ?? portraitDye(url))
  const hairSource = Object.entries(styles[sex]).find(([key]) => key === style)?.[1]
  const hairStyle = style && hairLayers[sex].includes(style) ? style : undefined
  // The barbershop's fixed-color cuts cannot carry premium dyes or elder silver.
  const fixed = style && Object.hasOwn(hairChoices(sex), style) ? style : portraitCut(url)
  const cut =
    style === 'bald'
      ? 'bald'
      : elder || hairSource || hairStyle || dye === 'violet' || dye === 'aurora' || fixed === 'none'
        ? undefined
        : fixed
  const beard = traits?.facial_hair
    ?.trim()
    .toLowerCase()
    .replace(/^(light |full )/, '')
    .replace(/^mustache$/, 'moustache')
  const facialHair = sex === 'male' && beard ? beards.get(beard) : undefined
  const tint: HairDye | undefined = cut
    ? undefined
    : (dye ?? (hairSource || hairStyle ? 'brown' : undefined))
  return { cut, hairSource, hairStyle, facialHair, dye: tint }
}
