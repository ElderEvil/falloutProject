import type { CreatureRigKey } from '@/core/utils/creatureAssets'

export type CreatureRoutine =
  | 'goLeft'
  | 'goRight'
  | 'revive'
  | 'extinguish'
  | 'turnOn'
  | 'turnOff'
  | 'working'

export interface CreatureMotionSet {
  readonly attacks: readonly string[]
  readonly hits: readonly string[]
  readonly deaths: readonly string[]
  readonly special?: string
  readonly digIn?: string
  readonly digOut?: string
  readonly routines?: Partial<Record<CreatureRoutine, string>>
}

// Keep in sync with frontend/packages/rigby2d/assets/creatures/creatures.json.
export const CREATURE_MOTION: Record<CreatureRigKey, CreatureMotionSet> = {
  deathclaw: {
    attacks: ['attack', 'attack2', 'attack3', 'attack4', 'attackJump'],
    hits: ['hit'],
    deaths: ['death', 'death2', 'bossDeath'],
    special: 'special',
  },
  'feral-ghoul': {
    attacks: ['attack', 'attack2', 'attack3', 'attack4', 'attack5'],
    hits: ['hit'],
    deaths: ['death', 'death2', 'death3'],
    special: 'special',
  },
  'mole-rat': {
    attacks: ['attack', 'attack2', 'attack3', 'attack4'],
    hits: ['hit'],
    deaths: ['death'],
    special: 'special',
    digIn: 'digIn',
    digOut: 'digOut',
  },
  radscorpion: {
    attacks: ['attack', 'attack2', 'attack3', 'attack4', 'attack5'],
    hits: ['hit'],
    deaths: ['death', 'death2'],
    special: 'special',
    digIn: 'digIn',
    digOut: 'digOut',
  },
  radroach: {
    attacks: ['attack'],
    hits: ['hit'],
    deaths: ['death', 'death2'],
    special: 'special',
    digIn: 'digIn',
    digOut: 'digOut',
  },
  protectron: {
    attacks: ['attack'],
    hits: ['hit'],
    deaths: ['death', 'death2'],
  },
  'mr-handy': {
    attacks: ['attack'],
    hits: ['hit', 'hit2'],
    deaths: ['death'],
    special: 'special',
    routines: {
      goLeft: 'goLeft',
      goRight: 'run',
      revive: 'revive',
      extinguish: 'extinguish',
      turnOn: 'turnOn',
      working: 'working',
    },
  },
  eyebot: {
    attacks: ['attack'],
    hits: ['hit'],
    deaths: ['death'],
  },
  securitron: {
    attacks: ['attack', 'attack2'],
    hits: ['hit', 'hit2'],
    deaths: ['death'],
    special: 'special',
    routines: {
      goLeft: 'run',
      goRight: 'goRight',
      revive: 'revive',
      extinguish: 'extinguish',
      turnOn: 'turnOn',
      turnOff: 'turnOff',
      working: 'special',
    },
  },
}

const cycle = (variants: readonly string[], turn: number): string | undefined => {
  if (!variants.length) return undefined
  return variants[(Math.max(1, Math.floor(turn)) - 1) % variants.length]
}

export const creatureAttackClip = (
  key: CreatureRigKey | undefined,
  strike = 1
): string | undefined => (key ? cycle(CREATURE_MOTION[key].attacks, strike) : undefined)

export const creatureHitClip = (key: CreatureRigKey | undefined, strike = 1): string | undefined =>
  key ? cycle(CREATURE_MOTION[key].hits, strike) : undefined

export const creatureDeathClip = (
  key: CreatureRigKey | undefined,
  seed = 0
): string | undefined => {
  if (!key) return undefined
  const deaths = CREATURE_MOTION[key].deaths
  if (!deaths.length) return undefined
  return deaths[Math.abs(Math.trunc(seed)) % deaths.length]
}

export const creatureSpecialClip = (key: CreatureRigKey | undefined): string | undefined =>
  key ? CREATURE_MOTION[key].special : undefined

export const creatureDigClip = (
  key: CreatureRigKey | undefined,
  direction: 'in' | 'out'
): string | undefined => {
  if (!key) return undefined
  const motion = CREATURE_MOTION[key]
  return direction === 'in' ? motion.digIn : motion.digOut
}

export const creatureRoutineClip = (
  key: CreatureRigKey | undefined,
  routine: CreatureRoutine
): string | undefined => (key ? CREATURE_MOTION[key].routines?.[routine] : undefined)
