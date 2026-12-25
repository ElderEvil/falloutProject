import skinsUrl from '../assets/rigby/skins.webp'
import wardrobeJson from '../assets/rigby/wardrobe.json'

type Rect = [number, number, number, number]
type Quad = { bone: string; uv: number[]; xy: number[]; outline?: [number, number][] }
type Sex = 'male' | 'female'
type Outfit = {
  /** The original sheet these clothes come from. */
  art: string
  /** Where the clothes end on the torso, when skin would show in the gap below. */
  hem?: number
  parts: Record<string, Rect>
  /** Parts that show skin, on their own or around the clothes. */
  skin: string[]
  /** Skirts and power armor are worn over a slimmer body. */
  slim?: boolean
  soles: Record<string, [number, number][]>
}
const data = wardrobeJson as unknown as {
  quads: Record<Sex, Record<string, Quad>>
  skins: Record<string, Record<string, Rect>>
  outfits: Record<string, Outfit>
  names: Record<string, Partial<Record<Sex, string>>>
}

/** Each outfit is its own small page, downloaded when somebody wears it. */
export type WardrobePage = `wardrobe/${string}.webp`
const urls = import.meta.glob<string>('../assets/rigby/wardrobe/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})
export const wardrobeImages: Record<WardrobePage | 'skins.webp', string> = {
  'skins.webp': skinsUrl,
  ...Object.fromEntries(
    Object.entries(urls).map(([path, url]) => [`wardrobe/${path.split('/').at(-1)}`, url])
  ),
}
export const wardrobePage = (outfit: string): WardrobePage => `wardrobe/${outfit}.webp`

export const WARDROBE = data.outfits
export const WARDROBE_NAMES = data.names
export const isWardrobeOutfit = (outfit: string | undefined): outfit is string =>
  !!outfit && Object.hasOwn(data.outfits, outfit)

/** The clothes an item name stands for on a body of this sex, if the game has art for it. */
export function wardrobeOutfit(name: string | null | undefined, sex: Sex): string | undefined {
  const key = name?.trim().toLowerCase() ?? ''
  return Object.hasOwn(data.names, key) ? data.names[key][sex] : undefined
}

/** Sealed suits, plate armor and full costumes leave no room for a super mutant's own boots and shoulder plate.
    Some outfits only borrow that art (a sports fan wears battle armor), so the picture counts as much as the name. */
const CLOSED_SUIT =
  /armor|paladin|robot|radiation|hazmat|alien.space|robco.rd|riot|legate|wanderer|raider|halloween|skeleton|santa/i
export const mutantKit = (body: string, outfit: string | undefined): string | undefined =>
  body.startsWith('supermutant-') &&
  isWardrobeOutfit(outfit) &&
  !CLOSED_SUIT.test(`${outfit} ${data.outfits[outfit].art}`)
    ? `${outfit.split('-')[0]}-mutant-kit`
    : undefined

/** A dressed body in the shape the rig binds: shared quads plus the soles of these shoes. */
export function wardrobeBindings(outfit: string, sex: Sex): Record<string, Quad> {
  const { parts, skin, soles } = data.outfits[outfit]
  return Object.fromEntries(
    Object.entries(data.quads[sex])
      .filter(([name]) => parts[name] || skin.includes(name))
      .map(([name, quad]) => [name, soles[name] ? { ...quad, outline: soles[name] } : quad])
  )
}

export const wornPart = (outfit: string, part: string) => `wear-${outfit}-${part}`
const skinRegion = (skin: string, part: string) => `skin-${skin}-${part}`
/** The skin that shows on or under this part of an outfit. */
export const skinPart = (skin: string, part: string, outfit: string) =>
  skinRegion(
    skin,
    data.outfits[outfit].slim && data.skins[skin][`slim-${part}`] ? `slim-${part}` : part
  )
export const isSkin = (skin: string) => Object.hasOwn(data.skins, skin)

const named = (page: string, group: Record<string, Rect>, name: (part: string) => string) =>
  Object.entries(group).map(([part, rect]) => [name(part), { page, rect }] as const)
export const wardrobeRegions = [
  ...Object.entries(data.skins).flatMap(([skin, parts]) =>
    named('skins.webp', parts, (part) => skinRegion(skin, part))
  ),
  ...Object.entries(data.outfits).flatMap(([outfit, { parts }]) =>
    named(wardrobePage(outfit), parts, (part) => wornPart(outfit, part))
  ),
]
