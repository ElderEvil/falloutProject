import { describe, expect, it } from 'vite-plus/test'
import { Pose, readSkeletonJson } from '@fallout/rigby2d'
import { petClipSeconds } from '@fallout/rigby2d/pets'
import pets from '../../../../../packages/rigby2d/assets/pets/pets.json'
import { clipAfterEntrance, clipSampleTime } from '@fallout/rigby2d/renderer'
// @ts-expect-error - vendored JS modules do not publish declarations for these internals
import { AnimationState } from '../../../../../packages/rigby2d/runtime/core/state.js'
// @ts-expect-error - vendored JS modules do not publish declarations for these internals
import {
  addActorToStage,
  poseActor,
  readScene,
  ScenePlayer,
} from '../../../../../packages/rigby2d/runtime/core/scene.js'

const json = (overrides: Record<string, unknown> = {}) => ({
  skeleton: { spine: '3.8' },
  bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
  slots: [],
  skins: [{ name: 'default', attachments: {} }],
  animations: {},
  ...overrides,
})

const translate = (x: number, duration = 1) => ({
  translate: [
    { time: 0, x, y: 0 },
    { time: duration, x, y: 0 },
  ],
})

const rotate = (value: number, duration = 1) => ({
  rotate: [
    { time: 0, value },
    { time: duration, value },
  ],
})

const apply = (
  state: InstanceType<typeof AnimationState>,
  skeleton: unknown,
  pose: InstanceType<typeof Pose>
) => {
  state.apply(skeleton, pose)
  pose.updateWorld(skeleton)
}

describe('Rigby2D runtime regressions', () => {
  it('preserves stepped curves on imported IK keys', () => {
    const rig = readSkeletonJson(
      json({
        bones: [
          { name: 'root' },
          { name: 'target', parent: 'root', x: 10 },
          { name: 'upper', parent: 'root', length: 10 },
          { name: 'lower', parent: 'upper', length: 10, x: 10 },
        ],
        ik: [{ name: 'reach', order: 0, bones: ['upper', 'lower'], target: 'target', mix: 0 }],
        animations: {
          grab: {
            ik: {
              reach: [
                { time: 0, mix: 0, bendPositive: true, curve: 'stepped' },
                { time: 1, mix: 1, bendPositive: true },
              ],
            },
          },
        },
      })
    ).skeleton
    const animation = rig.animations.find((entry) => entry.name === 'grab')!
    const pose = new Pose(rig)
    pose.apply(rig, animation, 0.5, 1)
    expect(pose.ik[0].mix).toBe(0)
    pose.apply(rig, animation, 1, 1)
    expect(pose.ik[0].mix).toBe(1)
  })

  it('remaps skin IK membership when a bone removal drops a constraint', () => {
    const rig = readSkeletonJson(
      json({
        bones: [
          { name: 'root' },
          { name: 'victim', parent: 'root' },
          { name: 'survivor', parent: 'root' },
          { name: 'limb', parent: 'root', length: 10 },
        ],
        ik: [
          { name: 'drop', order: 0, bones: ['limb'], target: 'victim' },
          { name: 'keep', order: 1, bones: ['limb'], target: 'survivor' },
        ],
        skins: [
          { name: 'default', attachments: {} },
          { name: 'alt', attachments: {}, ik: ['keep'] },
        ],
      })
    ).skeleton
    expect(rig.findSkin('alt')!.ik).toEqual([1])
    rig.removeBone(rig.boneIndex('victim')!)
    expect(rig.findSkin('alt')!.ik).toEqual([0])
  })

  it('keeps per-skin deformations separate and scales the first deformation by alpha', () => {
    const mesh = (path: string) => ({
      type: 'mesh',
      path,
      uvs: [0, 0, 1, 0, 0, 1],
      triangles: [0, 1, 2],
      vertices: [0, 0, 10, 0, 0, 10],
    })
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }],
        slots: [{ name: 'mesh', bone: 'root', attachment: 'm' }],
        skins: [
          { name: 'default', attachments: {} },
          { name: 'A', attachments: { mesh: { m: mesh('a') } } },
          { name: 'B', attachments: { mesh: { m: mesh('b') } } },
        ],
        animations: {
          morph: {
            deform: {
              A: { mesh: { m: [{ time: 0, offset: 0, vertices: [10, 0, 0, 0, 0, 0] }] } },
              B: { mesh: { m: [{ time: 0, offset: 0, vertices: [0, 20, 0, 0, 0, 0] }] } },
            },
          },
        },
      })
    ).skeleton
    rig.skin = 'A'
    const animation = rig.animations.find((entry) => entry.name === 'morph')!
    const pose = new Pose(rig)
    pose.reset(rig)
    pose.apply(rig, animation, 0, 1)
    pose.updateWorld(rig)
    const first = pose.worldVertices(rig, 0, pose.slotAttachment(rig, 0)!)
    expect(first[0]).toBeCloseTo(10)
    expect(first[1]).toBeCloseTo(0)

    rig.skin = 'B'
    pose.reset(rig)
    pose.apply(rig, animation, 0, 1)
    pose.updateWorld(rig)
    const second = pose.worldVertices(rig, 0, pose.slotAttachment(rig, 0)!)
    expect(second[0]).toBeCloseTo(0)
    expect(second[1]).toBeCloseTo(20)

    rig.skin = 'A'
    pose.reset(rig)
    pose.apply(rig, animation, 0, 0.25)
    pose.updateWorld(rig)
    const faded = pose.worldVertices(rig, 0, pose.slotAttachment(rig, 0)!)
    expect(faded[0]).toBeCloseTo(2.5)
    expect(faded[1]).toBeCloseTo(0)
  })

  it('keeps default-skin deformations off named skins with the same attachment name', () => {
    const mesh = (path: string) => ({
      type: 'mesh',
      path,
      uvs: [0, 0, 1, 0, 0, 1],
      triangles: [0, 1, 2],
      vertices: [0, 0, 10, 0, 0, 10],
    })
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }],
        slots: [{ name: 'mesh', bone: 'root', attachment: 'm' }],
        skins: [
          { name: 'default', attachments: { mesh: { m: mesh('default') } } },
          { name: 'A', attachments: { mesh: { m: mesh('a') } } },
        ],
        animations: {
          morph: {
            deform: {
              default: { mesh: { m: [{ time: 0, offset: 0, vertices: [10, 0, 0, 0, 0, 0] }] } },
            },
          },
        },
      })
    ).skeleton
    rig.skin = 'A'
    const pose = new Pose(rig)
    pose.reset(rig)
    pose.apply(rig, rig.animations[0], 0, 1)
    pose.updateWorld(rig)
    const active = pose.worldVertices(rig, 0, pose.slotAttachment(rig, 0)!)
    expect(active[0]).toBeCloseTo(0)
    expect(active[1]).toBeCloseTo(0)

    rig.skin = null
    pose.reset(rig)
    pose.apply(rig, rig.animations[0], 0, 1)
    pose.updateWorld(rig)
    const base = pose.worldVertices(rig, 0, pose.slotAttachment(rig, 0)!)
    expect(base[0]).toBeCloseTo(10)
  })

  it('fades omitted transform-constraint channels toward setup after a transition', () => {
    const rig = readSkeletonJson(
      json({
        bones: [
          { name: 'root' },
          { name: 'source', parent: 'root', x: 100 },
          { name: 'target', parent: 'root' },
        ],
        transform: [
          {
            name: 'follow',
            bones: ['target'],
            target: 'source',
            rotateMix: 0,
            translateMix: 0,
            scaleMix: 0,
            shearMix: 0,
          },
        ],
        animations: {
          reach: {
            transform: {
              follow: [{ time: 0, rotateMix: 0, translateMix: 1, scaleMix: 0, shearMix: 0 }],
            },
          },
          idle: { bones: { root: rotate(0) } },
        },
      })
    ).skeleton
    const reach = rig.animations.find((entry) => entry.name === 'reach')!
    const idle = rig.animations.find((entry) => entry.name === 'idle')!
    const target = rig.boneIndex('target')!
    const pose = new Pose(rig)
    pose.reset(rig)
    pose.apply(rig, reach, 0, 1)
    pose.updateWorld(rig)
    expect(pose.world[target].tx).toBeCloseTo(100)

    pose.apply(rig, idle, 0, 0.5, true)
    pose.updateWorld(rig)
    expect(pose.world[target].tx).toBeCloseTo(50)

    pose.apply(rig, idle, 0, 1, true)
    pose.updateWorld(rig)
    expect(pose.world[target].tx).toBeCloseTo(0)
  })

  it('keeps lower-track channels when an upper track crossfades', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          low: { bones: { bone: translate(10) } },
          upperA: { bones: { bone: rotate(0) } },
          upperB: { bones: { bone: rotate(90) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'low', true, 0)
    state.setAnimation(rig, 1, 'upperA', false, 0)
    state.update(rig, 0.1)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(10)

    state.setAnimation(rig, 1, 'upperB', false, 1)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(10)
    expect(pose.local[1].rotation).toBeCloseTo(45)

    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(10)
    expect(pose.local[1].rotation).toBeCloseTo(90)
  })

  it('uses entry time scale when deciding queued transitions', () => {
    const rig = readSkeletonJson(
      json({
        animations: {
          a: { bones: { bone: translate(0) } },
          b: { bones: { bone: translate(10) } },
        },
      })
    ).skeleton
    const paused = new AnimationState()
    paused.play(rig, 'a', false, 0)
    paused.current.timeScale = 0
    paused.addAnimation(rig, 0, 'b', false, 0, 1)
    paused.update(rig, 1)
    expect(paused.current.name).toBe('a')
    expect(paused.currentTime()).toBe(0)

    const fast = new AnimationState()
    fast.play(rig, 'a', false, 0)
    fast.current.timeScale = 2
    fast.addAnimation(rig, 0, 'b', false, 0, 1)
    fast.update(rig, 0.6)
    expect(fast.current.name).toBe('b')
    expect(fast.currentTime()).toBeCloseTo(0.1)

    const split = new AnimationState()
    split.play(rig, 'a', false, 0)
    split.current.timeScale = 2
    split.addAnimation(rig, 0, 'b', false, 0, 1)
    split.update(rig, 0.5)
    split.update(rig, 0.1)
    expect(split.current.name).toBe('b')
    expect(split.currentTime()).toBeCloseTo(0.1)
  })

  it('limits outgoing event delivery to the fade duration', () => {
    const rig = readSkeletonJson(
      json({
        animations: {
          a: {
            bones: { bone: translate(0, 2) },
            events: [
              { time: 0.25, name: 'early' },
              { time: 0.75, name: 'late' },
            ],
          },
          b: { bones: { bone: translate(10) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const events: string[] = []
    state.addListener({
      event: (_entry: unknown, event: { name: string }) => events.push(event.name),
    })
    state.play(rig, 'a', false, 0)
    state.setAnimation(rig, 0, 'b', false, 0.5)
    state.update(rig, 1)
    expect(events).toEqual(['early'])
    expect(state.current.name).toBe('b')
  })

  it('validates scene depth against the requested focal distance', () => {
    const scene = readScene({ focal: 100, depth: { background: -100, close: -50 } })
    expect(scene.focal).toBe(100)
    expect(scene.depth).toEqual({ close: -50 })
  })

  it('keys scene actor poses by actor instance instead of file id', () => {
    const stage = readSkeletonJson(
      json({
        animations: {
          shot: { bones: { root: rotate(0) } },
        },
      })
    ).skeleton
    addActorToStage(stage, { id: 'hero', name: 'Hero', at: [0, 0] })
    addActorToStage(stage, { id: 'hero', name: 'Hero Two', at: [60, 0] })
    const doc = readSkeletonJson(
      json({
        animations: { idle: { bones: { bone: rotate(0) } } },
      })
    ).skeleton
    const player = new ScenePlayer(stage, new Map([['hero', doc]]))
    player.play('shot')
    const layers: Array<{ name: string; tx: number }> = []
    player.forEachLayer((_doc, pose, actor) => {
      layers.push({ name: actor.name, tx: pose.placement.tx })
    })
    expect(layers).toEqual([
      { name: 'Hero', tx: 0 },
      { name: 'Hero Two', tx: 60 },
    ])
  })

  it('fades outgoing channels toward setup during an actor crossfade', () => {
    const stage = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'anchor', parent: 'root' }],
        animations: { shot: { bones: { root: rotate(0) } } },
      })
    ).skeleton
    const doc = readSkeletonJson(
      json({
        animations: {
          slide: { bones: { bone: translate(10) } },
          turn: { bones: { bone: rotate(90) } },
        },
      })
    ).skeleton
    const actor = {
      id: 'a',
      name: 'A',
      bone: 'anchor',
      slot: 's',
      source: null,
      skin: null,
      flip: false,
      clips: {
        shot: [
          { animation: 'slide', start: 0, in: 0, out: 1, speed: 1, loops: 1, blend: 0 },
          { animation: 'turn', start: 1, in: 0, out: 1, speed: 1, loops: 1, blend: 1 },
        ],
      },
    }
    const stagePose = new Pose(stage)
    const pose = new Pose(doc)
    poseActor(stage, stagePose, actor, doc, 'shot', 1.5, pose)
    expect(pose.local[1].x).toBeCloseTo(5)
    expect(pose.local[1].rotation).toBeCloseTo(45)
  })

  it('consumes every queued transition crossed by one update', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          a: { bones: { bone: translate(0) } },
          b: { bones: { bone: translate(10) } },
          c: { bones: { bone: translate(30) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    state.play(rig, 'a', false, 0)
    state.addAnimation(rig, 0, 'b', false, 0)
    state.addAnimation(rig, 0, 'c', false, 0)
    state.update(rig, 2.5)
    expect(state.current.name).toBe('c')
    expect(state.currentTime()).toBeCloseTo(0.5)
  })

  it('stops outgoing event delivery at the queued transition boundary', () => {
    const rig = readSkeletonJson(
      json({
        animations: {
          a: {
            bones: { bone: translate(0, 2) },
            events: [{ time: 1.5, name: 'late' }],
          },
          b: { bones: { bone: translate(10) } },
        },
      })
    ).skeleton
    const first = new AnimationState()
    const events: string[] = []
    first.addListener({
      event: (_entry: unknown, event: { name: string }) => events.push(event.name),
    })
    first.play(rig, 'a', false, 0)
    first.addAnimation(rig, 0, 'b', false, 0, 1)
    first.update(rig, 1.75)
    expect(events).toEqual([])
    expect(first.current.name).toBe('b')
    expect(first.currentTime()).toBeCloseTo(0.75)

    const split = new AnimationState()
    const splitEvents: string[] = []
    split.addListener({
      event: (_entry: unknown, event: { name: string }) => splitEvents.push(event.name),
    })
    split.play(rig, 'a', false, 0)
    split.addAnimation(rig, 0, 'b', false, 0, 1)
    split.update(rig, 1)
    split.update(rig, 0.75)
    expect(splitEvents).toEqual([])
    expect(split.current.name).toBe('b')
    expect(split.currentTime()).toBeCloseTo(0.75)
  })

  it('keeps the displayed blend continuous when a fade is interrupted', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          a: { bones: { bone: translate(0) } },
          b: { bones: { bone: translate(10) } },
          c: { bones: { bone: translate(30) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'a', false, 0)
    state.setAnimation(rig, 0, 'b', false, 1)
    state.update(rig, 0.25)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(2.5)

    state.setAnimation(rig, 0, 'c', false, 1)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(2.5)

    state.update(rig, 1)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(30)
  })

  it('fades omitted upper-track channels toward the lower-track pose', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          low: { bones: { bone: translate(10) } },
          high: { bones: { bone: translate(30) } },
          turn: { bones: { bone: rotate(90) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'low', true, 0)
    state.setAnimation(rig, 1, 'high', false, 0)
    state.update(rig, 0.1)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(30)

    state.setAnimation(rig, 1, 'turn', false, 1)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(20)
    expect(pose.local[1].rotation).toBeCloseTo(45)

    state.update(rig, 0.49)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(10.2, 1)
    state.update(rig, 0.01)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(10)
  })

  it('keeps an unchanged pose during a partial-alpha upper-track crossfade', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          low: { bones: { bone: translate(0) } },
          upperA: { bones: { bone: translate(40) } },
          upperB: { bones: { bone: translate(40) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'low', true, 0)
    state.setAnimation(rig, 1, 'upperA', false, 0)!.alpha = 0.5
    state.update(rig, 0.1)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(20)

    state.setAnimation(rig, 1, 'upperB', false, 1)!.alpha = 0.5
    for (const step of [0, 0.25, 0.25, 0.49, 0.01]) {
      state.update(rig, step)
      apply(state, rig, pose)
      expect(pose.local[1].x).toBeCloseTo(20)
    }
  })

  it('keeps physics constraint coordinates finite across a layered crossfade', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'flag', parent: 'root', length: 50 }],
        physics: [{ name: 'sway', order: 0, bone: 'flag', x: 1, y: 0, rotate: 1 }],
        animations: {
          low: { bones: { root: translate(0) } },
          highA: { bones: { root: rotate(0) } },
          highB: { bones: { root: rotate(5) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'low', true, 0)
    state.setAnimation(rig, 1, 'highA', false, 0)
    state.setAnimation(rig, 1, 'highB', false, 1)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(Number.isFinite(pose.world[0].tx)).toBe(true)
    expect(Number.isFinite(pose.world[0].ty)).toBe(true)
    expect(Number.isFinite(pose.world[1].tx)).toBe(true)
  })

  it('weights incoming and outgoing entries by their own alpha', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          low: { bones: { bone: translate(0) } },
          upperA: { bones: { bone: translate(40) } },
          upperB: { bones: { bone: translate(40) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'low', true, 0)
    state.setAnimation(rig, 1, 'upperA', false, 0)!.alpha = 0.5
    state.update(rig, 0.1)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(20)

    state.setAnimation(rig, 1, 'upperB', false, 1)!.alpha = 1
    state.update(rig, 0)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(20)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(30)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(40)
  })

  it('keeps identical tool attachments selected during partial-alpha fades', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'hand', parent: 'root' }],
        slots: [{ name: 'tool', bone: 'hand', attachment: null }],
        skins: [{ name: 'default', attachments: {} }],
        animations: {
          low: { bones: { hand: translate(0) } },
          toolA: {
            bones: { hand: translate(0) },
            slots: { tool: { attachment: [{ time: 0, name: 'hammer' }] } },
          },
          toolB: {
            bones: { hand: translate(0) },
            slots: { tool: { attachment: [{ time: 0, name: 'hammer' }] } },
          },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'low', true, 0)
    state.setAnimation(rig, 1, 'toolA', false, 0)!.alpha = 0.5
    state.update(rig, 0.1)
    apply(state, rig, pose)
    expect(pose.attachment[0]).toBe('hammer')
    state.setAnimation(rig, 1, 'toolB', false, 1)!.alpha = 0.5
    for (const step of [0, 0.25, 0.25, 0.5]) {
      state.update(rig, step)
      apply(state, rig, pose)
      expect(pose.attachment[0]).toBe('hammer')
    }
  })

  it('fades channels omitted by the incoming animation toward setup', () => {
    const rig = readSkeletonJson(
      json({
        bones: [{ name: 'root' }, { name: 'bone', parent: 'root' }],
        animations: {
          a: { bones: { bone: translate(10) } },
          b: { bones: { bone: rotate(90) } },
        },
      })
    ).skeleton
    const state = new AnimationState()
    const pose = new Pose(rig)
    state.play(rig, 'a', false, 0)
    state.setAnimation(rig, 0, 'b', false, 1)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(5)
    expect(pose.local[1].rotation).toBeCloseTo(45)
    state.update(rig, 0.5)
    apply(state, rig, pose)
    expect(pose.local[1].x).toBeCloseTo(0)
    expect(pose.local[1].rotation).toBeCloseTo(90)
  })

  it('holds death and robot power-off clips on their final sample', () => {
    expect(clipSampleTime('death', 0.5, 2)).toBe(0.5)
    expect(clipSampleTime('death2', 3, 2)).toBe(2)
    expect(clipSampleTime('bossDeath', 5, 2)).toBe(2)
    expect(clipSampleTime('turnOff', 5, 2)).toBe(2)
    expect(clipSampleTime('dead', 5, 2)).toBe(2)
    expect(clipSampleTime('attack', 5, 2)).toBe(1)
    expect(clipSampleTime('idle', 5, 2)).toBe(1)
  })

  it('plays a pet entrance once and then idles', () => {
    expect(clipAfterEntrance('CarrierSpawn', false)).toBe('CarrierSpawn')
    expect(clipAfterEntrance('CarrierSpawn', true)).toBe('Idle01')
    expect(clipAfterEntrance('Stand', true)).toBe('Stand')
  })

  it.each([
    ['cat', 'Abyssinian'],
    ['dog', 'Husky'],
    ['macaw', 'Macaw'],
    ['mini-deathclaw', 'BabyDeathclaw'],
    ['rollerbrain', 'Rollerbrain'],
    ['drone', 'AlienDrone'],
  ] as const)('keeps only the closing hop of the %s carrier clip', (species, coat) => {
    // The full clip runs over five seconds, three of them with the pet hidden in its box.
    const seconds = petClipSeconds({ species, coat }, 'CarrierSpawn')
    expect(seconds).toBeGreaterThan(0.1)
    expect(seconds).toBeLessThan(1.5)
  })

  it.each(
    Object.entries(pets).flatMap(([species, rig]) =>
      Object.entries(rig.clips)
        .filter(([key]) => key.startsWith('CarrierSpawn'))
        .map(([key, clip]) => ({ species, key, clip, clips: rig.clips }))
    )
  )('lands the $species $key hop upright where its idle starts', ({ key, clip, clips }) => {
    const idle = (clips as Record<string, typeof clip>)[key.replace('CarrierSpawn', 'Idle01')]!
    const [x, y, angle] = clip.tracks[0]!.map((track) => track.at(-1)!)
    const [idleX, idleY, idleAngle] = idle.tracks[0]!.map((track) => track[0]!)
    expect(x).toBeCloseTo(idleX!, 1)
    expect(y).toBeCloseTo(idleY!, 1)
    expect(Math.cos(((angle! - idleAngle!) * Math.PI) / 180)).toBeGreaterThan(0.8)
  })
})
