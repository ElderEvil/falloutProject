import { expect, it } from 'vitest'
import { Pose } from '@fallout/rigby2d'
import { ASSEMBLED, ASSEMBLED_IDS, createStudySkeleton } from '@fallout/rigby2d/dwellers'
import { gripPoint, poseGesture } from '../../../../packages/rigby2d/src/gestures'
import { roomClip } from '@/modules/dwellers/models/roomMotion'

it.each(['Piper', 'Butch'])(
  'keeps both extinguisher grips closed during the sweep for %s',
  (name) => {
    const id = ASSEMBLED_IDS.find((key) => ASSEMBLED.characters[key].name === name)!
    const rig = createStudySkeleton(id, false, undefined, undefined, 'live')
    const pose = new Pose(rig)
    for (const t of [0, 0.4, 0.9, 1.6]) {
      pose.reset(rig)
      pose.apply(
        rig,
        rig.animations.find((a) => a.name === 'idle')!,
        t,
        1
      )
      poseGesture(pose, rig, 'extinguish', t)
      pose.updateWorld(rig)
      for (const side of ['frontHand', 'backHand'] as const) {
        const slot = rig.slots.findIndex((s) => s.name === side)
        expect(pose.attachment[slot]).toBe('fist')
        const points = pose.worldVertices(rig, slot, pose.slotAttachment(rig, slot)!)
        const grip = gripPoint(pose, rig, side)!
        expect(grip.x).toBeCloseTo((points[0] + points[2] + points[4] + points[6]) / 4)
        expect(grip.y).toBeCloseTo((points[1] + points[3] + points[5] + points[7]) / 4)
      }
    }
  }
)

it.each(['cook', 'repair', 'water', 'broadcast'])('uses %s only during the work stop', (task) => {
  expect([0.2, 0.4, 0.8, 0.95].map((phase) => roomClip(task, phase, 0, true))).toEqual([
    'walk',
    task,
    'walk',
    'idle',
  ])
})
