import { firearms, type StudyWeapon } from './studyWeapons'
import clips from '../assets/legendary/clips.json'
import controllerData from '../assets/legendary/controllers.json'

export type SourceSex = 'm' | 'w'
export type SourceClip =
  | 'idle'
  | 'walk'
  | 'run'
  | 'attack'
  | 'attackGun'
  | 'attackRifle'
  | 'idleGun'
  | 'walkGun'
  | 'idleRifle'
  | 'walkRifle'
  | 'runGun'
  | 'runRifle'
  | 'dance'
  | 'sit'
  | 'work'
  | 'hit'
  | 'talk'
  | 'special'

export type EquipmentClip =
  | 'idle'
  | 'walk'
  | 'run'
  | 'attack'
  | 'dance'
  | 'sit'
  | 'work'
  | 'hit'
  | 'talk'
  | 'special'

export type SourceEvent = {
  function: string
  time: number
  type: string
  objectRef: string | null
  stringParam: string | null
  floatParam: number
  intParam: number
}

type ControllerState = {
  state: string
  clip: string
  transitionDuration: number
  wrapMode: string
  events: SourceEvent[]
}

type ControllerData = {
  durations: Record<SourceSex, Record<SourceClip, number>>
  controllers: Record<
    SourceSex,
    { prefabRoot: string; objectPathId: number; states: ControllerState[] }
  >
}

const controllers = controllerData as unknown as ControllerData
const banks = clips as unknown as Record<SourceSex, Record<SourceClip, number[][]>>

export const STATE_FOR_CLIP: Record<SourceClip, string> = {
  idle: 'Idle',
  walk: 'Walking',
  run: 'Running',
  attack: 'FightFist',
  attackGun: 'FightGun',
  attackRifle: 'FightRifle',
  idleGun: 'FightIdleGun',
  walkGun: 'FightWalkGun',
  idleRifle: 'FightIdleRifle',
  walkRifle: 'FightWalkRifle',
  runGun: 'FightRunningGun',
  runRifle: 'FightRunningRifle',
  dance: 'Dancing',
  sit: 'WorkingSit',
  work: 'WorkingHammering',
  hit: 'FistHit',
  talk: 'Talking',
  special: 'CombatSpecial',
}

export function sourceRows(sex: SourceSex, clip: SourceClip) {
  return banks[sex][clip]
}

export function sourceDuration(sex: SourceSex, clip: SourceClip) {
  return controllers.durations[sex][clip]
}

export function equipmentClip(clip: EquipmentClip, selected: StudyWeapon): SourceClip {
  const weapon = selected === 'none' ? 'none' : firearms[selected].grip
  if (clip === 'attack')
    return weapon === 'pistol' ? 'attackGun' : weapon === 'rifle' ? 'attackRifle' : 'attack'
  if (clip === 'idle')
    return weapon === 'pistol' ? 'idleGun' : weapon === 'rifle' ? 'idleRifle' : 'idle'
  if (clip === 'walk')
    return weapon === 'pistol' ? 'walkGun' : weapon === 'rifle' ? 'walkRifle' : 'walk'
  if (clip === 'run')
    return weapon === 'pistol' ? 'runGun' : weapon === 'rifle' ? 'runRifle' : 'run'
  return clip
}

export function controllerState(sex: SourceSex, clip: SourceClip) {
  const state = STATE_FOR_CLIP[clip]
  return controllers.controllers[sex].states.find((entry) => entry.state === state)
}

export function sourceEvents(sex: SourceSex, clip: SourceClip) {
  return controllerState(sex, clip)?.events ?? []
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smoothstep = (t: number) => {
  const x = clamp01(t)
  return x * x * (3 - 2 * x)
}

/**
 * The third Fight_Punch hit swings the far arm overhead in the source clip.
 * On the fixed three-quarter card rigs that arm is drawn in front of the face,
 * so fold the overhead raise into a straight third punch while keeping the
 * source timing and the rest of the clip untouched.
 */
export function flattenAttackOverhead(frames: number[][]): number[][] {
  const rows = frames.map((row) => row.slice())
  const count = rows.length
  const start = 0.42
  const rise = 0.08
  const hold = 0.68
  const end = 0.93
  const guardArm = rows[Math.min(count - 1, Math.round(end * count))][12]
  const guardFore = rows[Math.min(count - 1, Math.round(end * count))][13]
  for (let i = 0; i < count; i++) {
    const phase = i / count
    if (phase < start || phase > end) continue
    const row = rows[i]
    if (phase < start + rise) {
      const t = smoothstep((phase - start) / rise)
      row[12] = row[12] + (90 - row[12]) * t
      row[13] = row[13] + (93 - row[13]) * t
    } else if (phase <= hold) {
      const t = smoothstep((phase - start - rise) / (hold - start - rise))
      row[12] = 90 + 2 * t
      row[13] = 93 + 3 * t
    } else {
      const t = smoothstep((phase - hold) / (end - hold))
      row[12] = row[12] + (guardArm - row[12]) * t
      row[13] = 96 + (guardFore - 96) * Math.pow(t, 2.4)
    }
  }
  return rows
}
