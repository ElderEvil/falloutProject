import { describe, expect, it } from 'vite-plus/test'
import {
  CREATURE_MOTION,
  creatureAttackClip,
  creatureDeathClip,
  creatureDigClip,
  creatureHitClip,
  creatureRoutineClip,
  creatureSpecialClip,
} from '@/modules/combat/models/creatureMotion'
import creatures from '../../../../packages/rigby2d/assets/creatures/creatures.json'

const rigs = creatures as unknown as Record<string, { clips: Record<string, unknown> }>

describe('creatureMotion', () => {
  it('maps every creature rig to clips that exist in the extracted asset bank', () => {
    expect(Object.keys(CREATURE_MOTION).sort()).toEqual(Object.keys(rigs).sort())
    for (const [key, motion] of Object.entries(CREATURE_MOTION)) {
      const clips = rigs[key]!.clips
      const names = [
        ...motion.attacks,
        ...motion.hits,
        ...motion.deaths,
        motion.special,
        motion.digIn,
        motion.digOut,
        ...Object.values(motion.routines ?? {}),
      ].filter((name): name is string => Boolean(name))
      expect(names.filter((name) => !(name in clips))).toEqual([])
    }
  })

  it('cycles attacks and reactions, varies deaths, and exposes dig and robot routines', () => {
    expect(creatureAttackClip('feral-ghoul', 1)).toBe('attack')
    expect(creatureAttackClip('feral-ghoul', 2)).toBe('attack2')
    expect(creatureAttackClip('feral-ghoul', 6)).toBe('attack')
    expect(creatureAttackClip('mole-rat', 4)).toBe('attack4')
    expect(creatureAttackClip(undefined, 1)).toBeUndefined()

    expect(creatureHitClip('mr-handy', 1)).toBe('hit')
    expect(creatureHitClip('mr-handy', 2)).toBe('hit2')
    expect(creatureHitClip('mr-handy', 3)).toBe('hit')
    expect(creatureHitClip('deathclaw', 4)).toBe('hit')

    expect(creatureDeathClip('deathclaw', 0)).toBe('death')
    expect(creatureDeathClip('deathclaw', 1)).toBe('death2')
    expect(creatureDeathClip('deathclaw', 2)).toBe('bossDeath')
    expect(creatureDeathClip('feral-ghoul', 2)).toBe('death3')
    expect(creatureDeathClip(undefined, 0)).toBeUndefined()

    expect(creatureDigClip('radscorpion', 'in')).toBe('digIn')
    expect(creatureDigClip('mole-rat', 'out')).toBe('digOut')
    expect(creatureDigClip('deathclaw', 'out')).toBeUndefined()
    expect(creatureSpecialClip('deathclaw')).toBe('special')
    expect(creatureSpecialClip('protectron')).toBeUndefined()
    expect(creatureRoutineClip('mr-handy', 'goLeft')).toBe('goLeft')
    expect(creatureRoutineClip('mr-handy', 'working')).toBe('working')
    expect(creatureRoutineClip('securitron', 'turnOff')).toBe('turnOff')
    expect(creatureRoutineClip('eyebot', 'turnOn')).toBeUndefined()
  })
})
