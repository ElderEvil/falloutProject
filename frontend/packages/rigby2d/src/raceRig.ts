import ghoulUrl from '../assets/rigby/race-ghoul.webp'
import supermutantUrl from '../assets/rigby/race-supermutant.webp'
import synthUrl from '../assets/rigby/race-synth.webp'
import gen3Url from '../assets/rigby/race-synth-gen3.webp'
import racesJson from '../assets/rigby/races.json'

type Rect = [number, number, number, number]
type RaceData = {
  page: keyof typeof raceImages
  sex: 'male' | 'female'
  /** Top of the head above the floor, in resting pelvis heights. */
  crown: number
  /** Joint offsets from the human resting pose, in resting pelvis heights. */
  fit: Record<string, number[]>
  lengths: Record<string, number>
  offsets: Record<string, number[]>
  bindings: Record<
    string,
    { bone: string; xy: number[]; uv: number[]; outline?: [number, number][] }
  >
  parts: Record<string, Rect>
}
export type RaceBody = keyof typeof racesJson

/** Ghouls, super mutants and synths cut into the same named parts as a human dweller. */
export const RACES = racesJson as unknown as Record<RaceBody, RaceData>
export const RACE_IDS = Object.keys(racesJson) as RaceBody[]
export const isRaceBody = (body: string): body is RaceBody => Object.hasOwn(RACES, body)

export const raceImages = {
  'race-ghoul.webp': ghoulUrl,
  'race-supermutant.webp': supermutantUrl,
  'race-synth.webp': synthUrl,
  'race-synth-gen3.webp': gen3Url,
}
export const racePage = (body: RaceBody) => RACES[body].page
export const raceRegions = RACE_IDS.flatMap((body) =>
  Object.entries(RACES[body].parts).map(
    ([part, rect]) => [`${body}-${part}`, { page: racePage(body), rect }] as const
  )
)
