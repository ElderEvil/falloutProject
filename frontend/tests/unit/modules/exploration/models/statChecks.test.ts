import { expect, it } from 'vite-plus/test'
import { checkClip, checkReaction } from '@/modules/exploration/models/statChecks'
import { STATE_FOR_CLIP } from '@fallout/rigby2d/motion'
import { gestures } from '../../../../../packages/rigby2d/src/gestures'

it.each(['strength', 'perception', 'endurance', 'charisma', 'intelligence', 'agility', 'luck'])(
  'acts out a %s check with a clip the rig can play',
  (stat) => {
    const clip = checkClip(stat)!
    expect(clip in STATE_FOR_CLIP || gestures.has(clip)).toBe(true)
  }
)

it('reacts only to rolls', () => {
  expect(checkReaction(true)).toBe('victory')
  expect(checkReaction(false)).toBe('defeat')
  expect(checkReaction(null)).toBeUndefined()
  expect(checkClip(null)).toBeUndefined()
})
