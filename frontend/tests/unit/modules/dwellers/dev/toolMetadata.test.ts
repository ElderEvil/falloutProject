import { describe, expect, it } from 'vitest'
import { Pose, readSkeletonJson, writeSkeletonJson } from '@fallout/rigby2d'
import { createStudySkeleton } from '@fallout/rigby2d/dwellers'
import { toolAttachment, workToolsForClip } from '@fallout/rigby2d/tools'
import metadataJson from '../../../../../packages/rigby2d/assets/rigby/toolMetadata.json'
import manifestJson from '../../../../../packages/rigby2d/assets/rigby/characters.json'
import controllersJson from '../../../../../packages/rigby2d/assets/legendary/controllers.json'

type HandAnchor = {
  sourceBone: string
  rigBone: string
  node: string
  hook: string
  path: string
  localPosition: number[]
  localRotation: number[]
  localScale: number[]
  rig: {
    offset: number[]
    rotation: number
    flipY: boolean
    axes: number[]
    units: string
  }
}

type ToolEntry = {
  label: string
  path: string
  sourceRect: number[]
  sourceUv: number[]
  grip: number[]
  angle: number
  handPose: 'open' | 'fist'
  fxPoint: number[]
  fxPool: string | null
  fxAngle: number
  sound: string | null
}

type ClipHand = {
  tool: string
  visible: boolean
  start: number
  end: number
}

type ClipSex = {
  rigClips: string[]
  sourceClip: string
  duration: number
  wrapMode: string
  hands: { left: ClipHand | null; right: ClipHand | null }
  fxEvents: Array<{ function: string; time: number }>
}

type ToolMetadata = {
  source: string
  units: Record<string, string | number>
  timing: string
  handBones: Record<'left' | 'right', string>
  hands: Record<'m' | 'w', Record<'left' | 'right', HandAnchor>>
  tools: Record<string, ToolEntry>
  clips: Record<string, Record<'m' | 'w', ClipSex>>
}

const metadata = metadataJson as unknown as ToolMetadata
const manifest = manifestJson as unknown as {
  tools: Record<string, { label: string; path: string; rect: number[] }>
}
const controllers = controllersJson as unknown as {
  durations: Record<'m' | 'w', Record<string, number>>
}

describe('work-tool attachment metadata', () => {
  it('extracts both prefab hand anchors into the Rigby hand frame', () => {
    expect(metadata.source).toContain('sharedassets261/265.assets')
    expect(metadata.handBones).toEqual({ left: 'frontHand', right: 'backHand' })
    for (const sex of ['m', 'w'] as const) {
      for (const side of ['left', 'right'] as const) {
        const anchor = metadata.hands[sex][side]
        expect(anchor.sourceBone).toBe(side === 'left' ? 'L_Hand' : 'R_Hand')
        expect(anchor.rigBone).toBe(side === 'left' ? 'frontHand' : 'backHand')
        expect(anchor.node).toBe(side === 'left' ? 'L_Tool_Root' : 'R_Tool_Root')
        expect(anchor.hook).toBe(side === 'left' ? 'L_Tool' : 'R_Tool')
        expect(anchor.path).toContain(anchor.node)
        expect(anchor.localPosition).toHaveLength(3)
        expect(anchor.localRotation).toHaveLength(4)
        expect(anchor.localScale).toEqual([1, 1, 1])
        expect(anchor.rig.offset).toHaveLength(2)
        expect(anchor.rig.axes).toHaveLength(4)
        expect(anchor.rig.rotation).toBeGreaterThan(-180)
        expect(anchor.rig.rotation).toBeLessThanOrEqual(180)
        expect(anchor.rig.flipY).toBe(true)
        const [xx, xy, yx, yy] = anchor.rig.axes
        expect(Math.hypot(xx, xy)).toBeCloseTo(1, 5)
        expect(Math.hypot(yx, yy)).toBeCloseTo(1, 5)
        expect(xx * yx + xy * yy).toBeCloseTo(0, 5)
        expect(xx * yy - xy * yx).toBeLessThan(0)
      }
    }
    expect(metadata.hands.m.left.localPosition).toEqual([-0.111824, 0.011497, 0.025])
    expect(metadata.hands.m.left.rig.offset).toEqual([0.788, -20.957])
    expect(metadata.hands.m.left.rig.rotation).toBeCloseTo(98.024, 3)
    expect(metadata.hands.w.left.rig.offset).toEqual([1.272, -13.399])
    expect(metadata.hands.w.right.rig.offset).toEqual([-0.636, -17.145])
  })

  it('extracts grip, rotation, hand pose and FX fields for every tool piece', () => {
    expect(Object.keys(metadata.tools).sort()).toEqual(Object.keys(manifest.tools).sort())
    for (const [key, tool] of Object.entries(metadata.tools)) {
      const piece = manifest.tools[key]!
      expect(tool.path).toBe(piece.path)
      expect(tool.label).toBe(piece.label)
      expect(tool.sourceRect).toHaveLength(4)
      expect(tool.sourceRect.slice(2)).toEqual(piece.rect.slice(2))
      expect(tool.sourceUv).toHaveLength(6)
      expect(tool.grip).toHaveLength(2)
      expect(tool.grip.every((value) => Number.isFinite(value))).toBe(true)
      expect(tool.grip[0]).toBeGreaterThanOrEqual(-0.5)
      expect(tool.grip[0]).toBeLessThanOrEqual(1.5)
      expect(tool.grip[1]).toBeGreaterThanOrEqual(-0.5)
      expect(tool.grip[1]).toBeLessThanOrEqual(1.5)
      expect(tool.angle).toBeGreaterThanOrEqual(-180)
      expect(tool.angle).toBeLessThanOrEqual(180)
      expect(['open', 'fist']).toContain(tool.handPose)
      expect(tool.fxPoint).toHaveLength(2)
      expect(tool.fxPoint.every((value) => Number.isFinite(value))).toBe(true)
      expect(typeof tool.fxAngle).toBe('number')
      expect(tool.fxPool === null || tool.fxPool.startsWith('FxPool')).toBe(true)
      expect(tool.sound === null || tool.sound.startsWith('AudioObjectEvent_')).toBe(true)
    }
    expect(metadata.tools.hammer).toMatchObject({
      grip: [0.472222, 0.318519],
      angle: 40,
      handPose: 'fist',
      fxPoint: [0, 0],
      fxPool: null,
    })
    expect(metadata.tools.pick_axe).toMatchObject({
      grip: [0.494413, 0.188889],
      angle: 0,
      handPose: 'fist',
    })
    expect(metadata.tools.cleaning_tool.handPose).toBe('open')
    expect(metadata.tools.fire_extinguisher).toMatchObject({
      grip: [0.914286, 0.690476],
      angle: 55.45,
      fxPoint: [0.078571, 0.866667],
      fxPool: 'FxPoolExtinguisher',
    })
    expect(metadata.tools.pistol).toMatchObject({
      fxPool: 'FxPoolGunshoot',
      sound: 'AudioObjectEvent_AN_GunShot_Single',
    })
    expect(metadata.tools.gauss_pistol_rusty.fxAngle).toBe(30)
    expect(metadata.tools.invisible_tool.grip).toEqual([0, 0])
  })

  it('maps source animation states to hands with full-clip visibility timing', () => {
    expect(metadata.timing).toContain('no tool curve paths')
    expect(Object.keys(metadata.clips)).toHaveLength(67)
    const hammer = metadata.clips.WorkingHammering!
    for (const sex of ['m', 'w'] as const) {
      expect(hammer[sex].rigClips).toEqual(['work'])
      expect(hammer[sex].duration).toBeGreaterThan(3)
      expect(hammer[sex].hands.left).toEqual({
        tool: 'hammer',
        visible: true,
        start: 0,
        end: hammer[sex].duration,
      })
      expect(hammer[sex].hands.right?.tool).toBe('radio')
      expect(hammer[sex].hands.right?.visible).toBe(true)
    }
    expect(metadata.clips.WorkingButcher!.m.hands).toMatchObject({
      left: { tool: 'meat' },
      right: { tool: 'butcher_knife' },
    })
    expect(metadata.clips.WorkingInventory!.w.hands).toMatchObject({
      left: { tool: 'paper' },
      right: { tool: 'pen' },
    })
    expect(metadata.clips.IncidentFighting!.m.rigClips).toEqual(['incidentExtinguish'])
    expect(metadata.clips.IncidentFighting!.m.hands).toMatchObject({
      left: { tool: 'fire_extinguisher', visible: true },
      right: null,
    })
    expect(metadata.clips.HangLeft!.m.hands.right).toMatchObject({
      tool: 'invisible_tool',
      visible: false,
      start: 0,
    })
    expect(metadata.clips.Walking!.m.rigClips).toEqual(['walk', 'walkUnhappy'])
    expect(metadata.clips.IncidentRun!.m.rigClips).toEqual(['incidentPregnantRun', 'incidentRun'])
    for (const [state, entry] of Object.entries(metadata.clips)) {
      for (const sex of ['m', 'w'] as const) {
        const clip = entry[sex]
        expect(clip.duration).toBeGreaterThan(0)
        expect(clip.rigClips.length).toBeGreaterThan(0)
        for (const rigClip of clip.rigClips) {
          expect(controllers.durations[sex][rigClip]).toBeCloseTo(clip.duration, 4)
        }
        expect(clip.hands.left !== null || clip.hands.right !== null).toBe(true)
        const hands = [clip.hands.left, clip.hands.right].filter(
          (hand): hand is ClipHand => hand !== null
        )
        for (const hand of hands) {
          expect(metadata.tools[hand.tool], `${state}/${sex}/${hand.tool}`).toBeDefined()
          expect(hand.start).toBe(0)
          expect(hand.end).toBe(clip.duration)
          expect(hand.visible).toBe(!hand.tool.startsWith('invisible_tool'))
        }
        for (const event of clip.fxEvents) {
          expect(event.time).toBeGreaterThanOrEqual(0)
          expect(event.time).toBeLessThanOrEqual(clip.duration)
        }
      }
    }
  })

  it('records tool FX event timing extracted from controller states', () => {
    expect(metadata.clips.WorkingGun!.m.fxEvents).toMatchObject([
      { function: 'OnWeaponShootAnimationEvent', time: 0.0621 },
      { function: 'OnWeaponShootAnimationEvent', time: 0.4467 },
    ])
    expect(metadata.clips.WorkingGun!.w.fxEvents).toMatchObject([
      { function: 'OnWeaponShootAnimationEvent', time: 0.0621 },
      { function: 'OnWeaponShootAnimationEvent', time: 0.4645 },
    ])
    expect(metadata.clips.IncidentExtinguish!.m.fxEvents).toMatchObject([
      { function: 'PlayToolFx', time: 0.01 },
    ])
    expect(metadata.clips.NukaQuantumRush!.w.fxEvents).toMatchObject([
      { function: 'TriggerNukaQuantumBottle', time: 0.655 },
    ])
  })

  it('computes Rigby hand attachments that put every tool grip on its hand anchor', () => {
    for (const sex of ['m', 'w'] as const) {
      for (const side of ['left', 'right'] as const) {
        const anchor = metadata.hands[sex][side]
        for (const [key, tool] of Object.entries(metadata.tools)) {
          const attachment = toolAttachment(key, sex, side)!
          expect(attachment).toBeDefined()
          expect(attachment.path).toBe(`tool-${key}`)
          if (key === 'pen') {
            const paper = toolAttachment('paper', sex, side)!
            expect(attachment.height).toBeCloseTo(paper.height)
          } else expect(attachment.width).toBeGreaterThanOrEqual(36)
          expect(attachment.height).toBeGreaterThan(0)
          expect(attachment.scaleX).toBe(1)
          expect(attachment.scaleY).toBe(anchor.rig.flipY ? -1 : 1)
          const gx = (tool.grip[0] - 0.5) * attachment.width
          const gy = (tool.grip[1] - 0.5) * attachment.height
          const sx = attachment.scaleX * gx
          const sy = attachment.scaleY * gy
          const rad = (attachment.rotation * Math.PI) / 180
          const x = attachment.x + Math.cos(rad) * sx - Math.sin(rad) * sy
          const y = attachment.y + Math.sin(rad) * sx + Math.cos(rad) * sy
          expect(x, `${sex}/${side}/${key}`).toBeCloseTo(anchor.rig.offset[0], 3)
          expect(y, `${sex}/${side}/${key}`).toBeCloseTo(anchor.rig.offset[1], 3)
        }
      }
    }
  })

  it('positions the selected lab tool prop with the extracted hand anchor and grip', () => {
    const rig = createStudySkeleton('piper', false, {
      expression: 'smile',
      outfit: 'original',
      headwear: 'none',
      hair: 'none',
      tool: 'pick_axe',
    })
    const pose = new Pose(rig)
    pose.reset(rig)
    const slot = rig.slots.findIndex((entry) => entry.name === 'tool')
    const attachment = pose.slotAttachment(rig, slot)!
    const expected = toolAttachment('pick_axe', 'w', 'left')!
    expect(attachment.image).toBe('tool-pick_axe')
    expect(attachment.offset.x).toBeCloseTo(expected.x, 3)
    expect(attachment.offset.y).toBeCloseTo(expected.y, 3)
    expect(attachment.offset.rotation).toBeCloseTo(expected.rotation, 3)
    expect(attachment.offset.scale_x).toBe(1)
    expect(attachment.offset.scale_y).toBe(-1)
  })

  it('shows per-clip work tools with their hand poses and hides them outside work clips', () => {
    const rig = createStudySkeleton('piper', false, undefined, undefined, 'live')
    const pose = new Pose(rig)
    const slotIndex = (name: string) => rig.slots.findIndex((entry) => entry.name === name)
    const leftTool = slotIndex('workToolLeft')
    const rightTool = slotIndex('workToolRight')
    const frontHand = slotIndex('frontHand')
    const backHand = slotIndex('backHand')
    expect(rig.bones[rig.slots[leftTool]!.bone]!.name).toBe('frontHand')
    expect(rig.bones[rig.slots[rightTool]!.bone]!.name).toBe('backHand')
    expect(leftTool).toBeLessThan(frontHand)
    expect(rightTool).toBeLessThan(backHand)
    const apply = (clip: string) => {
      const animation = rig.animations.find((entry) => entry.name === clip)!
      expect(animation).toBeDefined()
      pose.reset(rig)
      pose.apply(rig, animation, 0.1, 1)
      pose.updateWorld(rig)
    }
    const image = (index: number) => pose.slotAttachment(rig, index)?.image

    apply('idle')
    expect(image(leftTool)).toBeUndefined()
    expect(image(rightTool)).toBeUndefined()

    apply('workWater')
    expect(image(rightTool)).toBe('tool-salt_box')
    expect(image(leftTool)).toBeUndefined()
    expect(pose.attachment[backHand]).toBe('fist')
    expect(pose.attachment[frontHand]).toBe('open')

    apply('workButcher')
    expect(image(leftTool)).toBe('tool-meat')
    expect(image(rightTool)).toBe('tool-butcher_knife')
    expect(pose.attachment[frontHand]).toBe('fist')
    expect(pose.attachment[backHand]).toBe('fist')

    apply('work')
    expect(image(leftTool)).toBe('tool-hammer')
    expect(image(rightTool)).toBe('tool-radio')

    apply('workSitHammering')
    expect(image(leftTool)).toBe('tool-hammer')
    expect(image(rightTool)).toBe('tool-radio')

    apply('workOutfitTailoring')
    expect(image(leftTool)).toBe('tool-scissors')
    expect(pose.attachment[frontHand]).toBe('open')
    expect(image(rightTool)).toBeUndefined()

    apply('walk')
    expect(image(leftTool)).toBeUndefined()
    expect(image(rightTool)).toBeUndefined()
    expect(pose.attachment[backHand]).toBe('fist')

    apply('attack')
    expect(image(leftTool)).toBeUndefined()
    expect(image(rightTool)).toBeUndefined()
    expect(pose.attachment[frontHand]).toBe('fist')
    expect(pose.attachment[backHand]).toBe('fist')
  })

  it('round-trips work-tool slots and clips through the exported skeleton', () => {
    const rig = createStudySkeleton('jericho', false, undefined, undefined, 'live')
    const { json, warnings } = writeSkeletonJson(rig)
    expect(warnings).toEqual([])
    const { skeleton, warnings: reloadWarnings } = readSkeletonJson(
      JSON.parse(JSON.stringify(json))
    )
    expect(reloadWarnings).toEqual([])
    skeleton.skin = 'jericho'
    const pose = new Pose(skeleton)
    const slot = (name: string) => skeleton.slots.findIndex((entry) => entry.name === name)
    const animation = skeleton.animations.find((entry) => entry.name === 'workInventory')!
    pose.reset(skeleton)
    pose.apply(skeleton, animation, 0.1, 1)
    pose.updateWorld(skeleton)
    expect(pose.slotAttachment(skeleton, slot('workToolLeft'))?.image).toBe('tool-paper')
    expect(pose.slotAttachment(skeleton, slot('workToolRight'))?.image).toBe('tool-pen')
    expect(pose.attachment[slot('frontHand')]).toBe('fist')
    expect(pose.attachment[slot('backHand')]).toBe('fist')
  })

  it('matches clip assignments on both sexes', () => {
    for (const sex of ['m', 'w'] as const) {
      expect(workToolsForClip(sex, 'workWater')?.right?.tool).toBe('salt_box')
      expect(workToolsForClip(sex, 'workLikeNothing') ?? null).toBeNull()
    }
    expect(workToolsForClip('m', 'work')).toMatchObject({
      left: { tool: 'hammer' },
      right: { tool: 'radio' },
    })
    expect(workToolsForClip('w', 'workHarvest')?.right?.tool).toBe('garden_watering')
  })
})
