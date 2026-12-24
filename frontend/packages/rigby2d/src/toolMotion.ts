import raw from '../assets/rigby/toolMetadata.json'

export type ToolSex = 'm' | 'w'
export type ToolSide = 'left' | 'right'
export type ToolHandPose = 'open' | 'fist'

type HandAnchor = {
  rigBone: string
  rig: {
    offset: [number, number]
    rotation: number
    flipY: boolean
    axes: [number, number, number, number]
  }
}

export type ToolMetadata = {
  hands: Record<ToolSex, Record<ToolSide, HandAnchor>>
  tools: Record<
    string,
    {
      grip: [number, number]
      angle: number
      handPose: ToolHandPose
      sourceRect: [number, number, number, number]
    }
  >
  clips: Record<
    string,
    Record<
      ToolSex,
      {
        rigClips: string[]
        hands: Record<
          ToolSide,
          { tool: string; visible: boolean; start: number; end: number } | null
        >
      }
    >
  >
}

export type ToolAttachment = {
  path: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  scaleX: number
  scaleY: number
}

type SlotTimelines = Record<string, { attachment: Array<{ time: number; name: string }> }>

export const toolMetadata = raw as unknown as ToolMetadata

const round = (value: number) => Math.round(value * 1e4) / 1e4
const attachmentCache = new Map<string, ToolAttachment>()
const slotAttachmentCache = new Map<string, Record<string, ToolAttachment>>()
const toolsByHand: Record<ToolSide, Set<string>> = {
  left: new Set(),
  right: new Set(),
}
const toolsForClip: Record<ToolSex, Record<string, ToolMetadata['clips'][string]['m']['hands']>> = {
  m: {},
  w: {},
}

for (const entry of Object.values(toolMetadata.clips)) {
  for (const sex of ['m', 'w'] as const) {
    for (const clip of entry[sex].rigClips) toolsForClip[sex][clip] = entry[sex].hands
    for (const side of ['left', 'right'] as const) {
      const hand = entry[sex].hands[side]
      if (hand && hand.visible && !hand.tool.startsWith('invisible_tool'))
        toolsByHand[side].add(hand.tool)
    }
  }
}

/** Rigby-region attachment for one DwellerTool on a hand anchor. */
export function toolAttachment(
  key: string,
  sex: ToolSex,
  side: ToolSide
): ToolAttachment | undefined {
  const tool = toolMetadata.tools[key]
  const anchor = toolMetadata.hands[sex]?.[side]
  if (!tool || !anchor) return undefined
  const cacheKey = `${sex}:${side}:${key}`
  const cached = attachmentCache.get(cacheKey)
  if (cached) return { ...cached }
  const [, , sourceWidth, sourceHeight] = tool.sourceRect
  // Keep the narrow pen at the same scale as the paper in the other hand.
  const width = Math.min(120, Math.max(key === 'pen' ? 0 : 36, sourceWidth * 0.45))
  const height = (width * sourceHeight) / sourceWidth
  const alpha = ((anchor.rig.rotation - tool.angle) * Math.PI) / 180
  const px = (0.5 - tool.grip[0]) * width
  const py = (0.5 - tool.grip[1]) * height
  const sy = anchor.rig.flipY ? -1 : 1
  const attachment: ToolAttachment = {
    path: `tool-${key}`,
    x: round(anchor.rig.offset[0] + Math.cos(alpha) * px - Math.sin(alpha) * sy * py),
    y: round(anchor.rig.offset[1] + Math.sin(alpha) * px + Math.cos(alpha) * sy * py),
    width: round(width),
    height: round(height),
    rotation: round(anchor.rig.rotation - tool.angle),
    scaleX: 1,
    scaleY: sy,
  }
  attachmentCache.set(cacheKey, attachment)
  return { ...attachment }
}

/** Default-skin attachments for a hand's work-tool slot. */
export function toolSlotAttachments(sex: ToolSex, side: ToolSide): Record<string, ToolAttachment> {
  const cacheKey = `${sex}:${side}`
  if (!slotAttachmentCache.has(cacheKey)) {
    const entries: Record<string, ToolAttachment> = {}
    for (const key of [...toolsByHand[side]].sort()) {
      const attachment = toolAttachment(key, sex, side)
      if (attachment) entries[key] = attachment
    }
    slotAttachmentCache.set(cacheKey, entries)
  }
  return { ...slotAttachmentCache.get(cacheKey)! }
}

/** Tool assignments for a rig clip, or undefined when the clip has no tool mapping. */
export function workToolsForClip(sex: ToolSex, clip: string) {
  return toolsForClip[sex][clip]
}

/** Add tool-slot visibility and per-hand pose timelines to a rig animation. */
export function setWorkTools(sex: ToolSex, clip: string, animation: { slots?: SlotTimelines }) {
  const hands = workToolsForClip(sex, clip)
  if (!hands) return
  const setSlot = (slot: string, name: string) => {
    animation.slots = { ...animation.slots, [slot]: { attachment: [{ time: 0, name }] } }
  }
  for (const side of ['left', 'right'] as const) {
    const assignment = hands[side]
    if (!assignment) continue
    const tool = toolMetadata.tools[assignment.tool]
    if (!tool) continue
    setSlot(side === 'left' ? 'frontHand' : 'backHand', tool.handPose)
    if (assignment.visible && !assignment.tool.startsWith('invisible_tool'))
      setSlot(side === 'left' ? 'workToolLeft' : 'workToolRight', assignment.tool)
  }
}
