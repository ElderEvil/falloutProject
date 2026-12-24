import ghoulUrl from '../assets/rigby/race-ghoul.webp'
import ghoulGlowingUrl from '../assets/rigby/race-ghoul-glowing.webp'
import ghoulNecroticUrl from '../assets/rigby/race-ghoul-necrotic.webp'
import hatsUrl from '../assets/rigby/race-hats.webp'
import supermutantUrl from '../assets/rigby/race-supermutant.webp'
import supermutantDarkUrl from '../assets/rigby/race-supermutant-dark.webp'
import supermutantGreenUrl from '../assets/rigby/race-supermutant-green.webp'
import synthUrl from '../assets/rigby/race-synth.webp'
import synthDarkUrl from '../assets/rigby/race-synth-dark.webp'
import synthMetalUrl from '../assets/rigby/race-synth-metal.webp'
import racesJson from '../assets/rigby/races.json'

type Rect = [number, number, number, number]
type RaceData = {
  name: string
  sex: 'male' | 'female'
  /** Bodies with the same skin share their rendered clothes. */
  skin: string
  /** Bodies with the same hair share their hats. */
  hats: string
  /** How much thicker than a human each part is. */
  bulk: Record<string, number>
  /** Head size, how far each shoulder moves out and overall height, against a human's. */
  build?: { head: number; shoulder: number; height: number }
  bindings: Record<
    string,
    { bone: string; xy: number[]; uv: number[]; outline?: [number, number][] }
  >
  // Race hair, masks and hats are never part of a preset, unlike those of named dwellers.
  helmet?: null
  hair?: null
  faceMask?: null
}
export type RaceBody = keyof typeof racesJson.characters

/** Ghouls, super mutants and synths dressed in the original dweller art. */
export const RACES = racesJson.characters as unknown as Record<RaceBody, RaceData>
export const RACE_IDS = Object.keys(RACES) as RaceBody[]
export const isRaceBody = (body: string): body is RaceBody => Object.hasOwn(RACES, body)
/** Ordinary dwellers whose clothes the races share wherever no skin shows. */
export const RACE_DONORS = { male: 'comedian-male', female: 'librarian-female' } as const

/** Repainted copies of a whole race page. They keep its layout, so they need no regions of their own. */
const tonePages = {
  'race-ghoul-necrotic.webp': ghoulNecroticUrl,
  'race-ghoul-glowing.webp': ghoulGlowingUrl,
  'race-supermutant-green.webp': supermutantGreenUrl,
  'race-supermutant-dark.webp': supermutantDarkUrl,
  'race-synth-dark.webp': synthDarkUrl,
  'race-synth-metal.webp': synthMetalUrl,
}
export const raceImages = {
  'race-ghoul.webp': ghoulUrl,
  'race-supermutant.webp': supermutantUrl,
  'race-synth.webp': synthUrl,
  'race-hats.webp': hatsUrl,
  ...tonePages,
}
/** The page whose regions describe this one. */
export const layoutPage = (page: string) =>
  Object.hasOwn(tonePages, page) ? page.replace(/-[a-z]+\.webp$/, '.webp') : page

// Saved skin tones (backend `skin_tone_options`); the rest wear the base paint.
const TONES: Readonly<Record<string, Record<string, keyof typeof tonePages>>> = {
  ghoul: {
    mottled: 'race-ghoul-necrotic.webp',
    necrotic: 'race-ghoul-necrotic.webp',
    glowing: 'race-ghoul-glowing.webp',
  },
  supermutant: {
    'light green': 'race-supermutant-green.webp',
    green: 'race-supermutant-green.webp',
    'dark green': 'race-supermutant-dark.webp',
  },
  synth: {
    'synthetic dark': 'race-synth-dark.webp',
    'metallic silver': 'race-synth-metal.webp',
    'exposed component': 'race-synth-metal.webp',
  },
}
export function racePage(body: RaceBody, skinTone?: string | null): keyof typeof raceImages {
  const race = body.split('-')[0] as 'ghoul' | 'supermutant' | 'synth'
  const tone = skinTone?.trim().toLowerCase().replaceAll('_', ' ') ?? ''
  return Object.hasOwn(TONES[race], tone) ? TONES[race][tone] : `race-${race}.webp`
}
/** The skin layer under a race's clothes, in the same tone as its head. */
export function raceSkin(body: RaceBody, skinTone?: string | null) {
  const tone = /^race-[a-z]+(-[a-z]+)?\.webp$/.exec(racePage(body, skinTone))?.[1] ?? ''
  return RACES[body].skin + tone
}
const options = racesJson.options as unknown as Record<string, Record<string, Record<string, Rect>>>
export const raceRegions = Object.entries(options).flatMap(([page, groups]) =>
  Object.entries(groups).flatMap(([group, parts]) =>
    Object.entries(parts).map(([part, rect]) => [`${group}-${part}`, { page, rect }] as const)
  )
)
