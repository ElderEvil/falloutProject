import type { Pose, Skeleton } from '../runtime'

const held = new Set(['cook', 'water', 'repair', 'broadcast', 'lift', 'read', 'extinguish'])
export const gestures = new Set([
  ...held,
  'victory',
  'defeat',
  'operate',
  'wipe',
  'stretch',
  'doze',
  'laugh',
  'glance',
  'awkward',
  'glare',
  'argue',
])

// Layer planted gestures over breathing, keeping both feet planted.
export function poseGesture(pose: Pose, skeleton: Skeleton, clip: string, time: number) {
  const arm = skeleton.bones.findIndex((bone) => bone.name === 'frontArm')
  if (arm < 0) return
  if (held.has(clip) || clip === 'victory') {
    for (const side of ['frontHand', 'backHand']) {
      if (side === 'backHand' && clip !== 'victory' && clip !== 'extinguish') continue
      const slot = skeleton.slots.findIndex((s) => s.name === side)
      if (slot >= 0) pose.attachment[slot] = 'fist'
    }
  }
  const turn = (name: string, angle: number) => {
    const index = skeleton.bones.findIndex((bone) => bone.name === name)
    if (index >= 0) pose.local[index].rotation += angle
  }
  if (clip === 'cook' || clip === 'water' || clip === 'repair' || clip === 'broadcast') {
    const stroke = Math.sin(time * 5)
    const speaking = clip === 'broadcast'
    const flick = clip === 'cook' ? Math.max(0, Math.cos(time * 4)) ** 6 : 0
    turn('head', speaking ? stroke * 4 : -11)
    turn('torso', speaking ? 0 : -6)
    turn('frontArm', speaking ? 42 : 37 + stroke * 4)
    turn('frontForearm', speaking ? 83 : clip === 'water' ? 33 : 48 + flick * 21 + stroke * 5)
    turn('backArm', speaking ? 29 + 20 * stroke : 16)
    turn('backForearm', speaking ? 55 + 14 * stroke : 16)
    return
  }
  if (clip === 'laugh' || clip === 'glance' || clip === 'awkward') {
    const nod = Math.sin(time * (clip === 'laugh' ? 17 : 5))
    turn('head', clip === 'laugh' ? 12 + nod * 6 : clip === 'glance' ? -4 + nod * 4 : -18)
    turn('torso', clip === 'laugh' ? 5 + nod * 3 : clip === 'glance' ? -6 : 5)
    turn('frontArm', 12)
    turn('frontForearm', clip === 'laugh' ? 92 : 37)
    return
  }
  if (clip === 'argue' || clip === 'glare') {
    turn('torso', -9)
    turn('head', 5)
    turn('frontArm', clip === 'argue' ? 46 : 19)
    turn('frontForearm', clip === 'argue' ? 70 + 21 * Math.sin(time * 8) : 92)
    return
  }
  if (clip === 'doze') {
    turn('head', -22 + Math.cos(time * 2) * 4)
    turn('torso', -7)
    return
  }
  if (clip === 'stretch') {
    const reach = Math.sin(Math.min(1, time / 0.85) * Math.PI)
    turn('frontArm', -139 * reach)
    turn('backArm', 141 * reach)
    turn('head', 12 * reach)
    return
  }
  if (clip === 'lift' || clip === 'read') {
    const curl = (1 - Math.cos(time * 4.2)) / 2
    turn('frontArm', clip === 'lift' ? 12 + 18 * curl : 46)
    turn('frontForearm', clip === 'lift' ? 18 + 103 * curl : 59)
    if (clip === 'read') {
      turn('head', -17 + Math.sin(time * 3) * 3)
      turn('backArm', 21)
      turn('backForearm', 82)
    }
    return
  }
  if (clip === 'extinguish') {
    const flinch = Math.max(0, 1 - time * 3)
    const sweep = 10 * Math.sin(time * 5)
    turn('torso', 30 * flinch - 12)
    turn('head', 15 * flinch - 9)
    turn('frontArm', 39 - 20 * flinch)
    turn('frontForearm', 50)
    turn('backArm', 49)
    turn('backForearm', 39 + sweep)
    return
  }
  if (clip === 'operate') {
    const reach = Math.min(1, time * 5)
    const tap = Math.sin(time * 9)
    turn('torso', -6 * reach)
    turn('head', -9 * reach)
    turn('backArm', (42 + 5 * tap) * reach)
    turn('backForearm', (52 + 8 * tap) * reach)
    turn('frontArm', (46 - 5 * tap) * reach)
    turn('frontForearm', (44 - 9 * tap) * reach)
    return
  }
  if (clip === 'wipe') {
    const lift = Math.sin(Math.min(1, time / 1.4) * Math.PI)
    turn('frontArm', 76 * lift)
    turn('frontForearm', 105 * lift)
    turn('head', -12 * lift)
    return
  }
  if (clip === 'defeat') {
    const bow = Math.sin((Math.min(1, time / 0.55) * Math.PI) / 2)
    turn('torso', -11 * bow)
    turn('head', -17 * bow)
    turn('frontArm', 13 * bow)
    turn('backArm', 11 * bow)
    return
  }
  const lift = Math.min(1, time / 0.28, Math.max(0, (1.65 - time) / 0.4))
  if (!lift) return
  const pump = Math.sin(time * 13)
  pose.local[arm].rotation -= (113 + 11 * pump) * lift
  // The near arm swings out behind the shoulder. Mirror the sleeve and
  // wrist together, then bend the elbow up in the reflected coordinates.
  pose.local[arm].scale_x *= -1
  const elbow = skeleton.bones.findIndex((b) => b.name === 'frontForearm')
  const wrist = skeleton.bones.findIndex((b) => b.name === 'frontHand')
  pose.local[elbow].rotation = -pose.local[elbow].rotation + (24 - 5 * pump) * lift
  pose.local[wrist].rotation *= 1 - lift
  const fist = skeleton.slots.findIndex((s) => s.name === 'frontHand')
  pose.attachment[fist] = 'raised'
  if (!pose.slotAttachment(skeleton, fist)) pose.attachment[fist] = 'fist'
  turn('head', 8 * lift)
  turn('backArm', (116 + 11 * pump) * lift)
  turn('backForearm', (28 - 5 * pump) * lift)
}

// Assembled hands are textured quads. Their centre moves with the skin and
// wrist rotation, and is offset from the bone origin at the sleeve.
export function gripPoint(pose: Pose, skeleton: Skeleton, name: 'frontHand' | 'backHand') {
  const slot = skeleton.slots.findIndex((s) => s.name === name)
  if (slot < 0) return undefined
  const attachment = pose.slotAttachment(skeleton, slot)
  const vertices = attachment && pose.worldVertices(skeleton, slot, attachment)
  if (vertices?.length === 8)
    return { x: (vertices[0] + vertices[4]) / 2, y: (vertices[1] + vertices[5]) / 2 }
  const joint = pose.world[skeleton.slots[slot].bone]
  return { x: joint.tx, y: joint.ty }
}

/** Clips authored for a chair that the room art does not provide. */
export const seated = new Set([
  'sit',
  'doze',
  'levelUpSit',
  'workCards',
  'workSitButtons',
  'workSitDrinking',
  'workSitHammering',
  'workSitWriting',
])

export function drawGesture(
  ctx: CanvasRenderingContext2D,
  surface: HTMLCanvasElement,
  pose: Pose,
  skeleton: Skeleton,
  clip: string,
  time: number,
  size: number,
  pad: number
) {
  // Robots have no hips to seat, so they go without a stool.
  const hips = pose.world[skeleton.bones.findIndex(({ name }) => name === 'pelvis')]
  if (hips && seated.has(clip)) {
    ctx.save()
    ctx.scale(ctx.canvas.width / size, ctx.canvas.height / size)
    const floor = size - pad - 4
    // Wider than the hips, so the seat shows on both sides of any outfit.
    const seat = size - hips.ty + 10
    ctx.translate(hips.tx + 2, seat)
    ctx.strokeStyle = '#14100c'
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    const shape = (x: number, y: number, width: number, height: number, color: string) => {
      ctx.beginPath()
      ctx.roundRect(x, y, width, height, 2)
      ctx.fillStyle = color
      ctx.fill()
      ctx.stroke()
    }
    shape(-18, 6, 5, floor - seat - 6, '#5b4a3a')
    shape(13, 6, 5, floor - seat - 6, '#5b4a3a')
    shape(-16, 24, 32, 4, '#5b4a3a')
    shape(-24, 0, 48, 9, '#874a33')
    ctx.restore()
  }
  ctx.drawImage(
    surface,
    0,
    surface.height - ctx.canvas.height,
    ctx.canvas.width,
    ctx.canvas.height,
    0,
    0,
    ctx.canvas.width,
    ctx.canvas.height
  )
  // Ground the props in the same hand joint for every outfit and facing.
  if (held.has(clip)) {
    const hand = gripPoint(pose, skeleton, 'frontHand')
    if (!hand) return
    ctx.save()
    ctx.scale(ctx.canvas.width / size, ctx.canvas.height / size)
    ctx.translate(hand.x, size - hand.y)
    if (clip === 'cook') {
      ctx.fillStyle = '#242734'
      ctx.fillRect(-4, -2, 25, 4)
      ctx.beginPath()
      ctx.ellipse(31, -2, 19, 11, 0, 0, Math.PI)
      ctx.fill()
      // A short ballistic arc follows the upward flick of the pan.
      const t = ((time * 4) % (2 * Math.PI)) / 2.8
      const toss = t < 1 ? 4 * t * (1 - t) : 0
      ctx.translate(31, -5 - 28 * toss)
      ctx.rotate(Math.PI * Math.min(1, t))
      ctx.fillStyle = '#f4bc55'
      ctx.fillRect(-13, -3, 26, 6)
    } else if (clip === 'water') {
      const tilt = 0.35 + 0.25 * Math.sin(time * 3)
      ctx.rotate(tilt)
      ctx.fillStyle = '#508f81'
      ctx.fillRect(-7, 0, 25, 21)
      ctx.fillStyle = '#afd9bb'
      ctx.fillRect(-8, 0, 27, 4)
      ctx.rotate(-0.48)
      ctx.fillRect(5, 16, 30, 5)
      ctx.fillRect(32, 13, 5, 11)
      ctx.translate(36, 19)
      ctx.rotate(0.48 - tilt)
      ctx.fillStyle = '#8fddff'
      for (let i = 0; i < 6; i++) {
        const drop = (time * 1.7 + i / 6) % 1
        ctx.fillRect(drop * 5, drop * drop * 33, 3, 4)
      }
    } else if (clip === 'broadcast') {
      ctx.rotate(-0.32)
      ctx.fillStyle = '#202732'
      ctx.fillRect(-3, -12, 7, 23)
      ctx.fillStyle = '#c6ccd1'
      ctx.beginPath()
      ctx.arc(0, -15, 8, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#3d454d'
      ctx.fillRect(-7, -16, 14, 3)
    } else if (clip === 'repair') {
      ctx.rotate(0.9 + 0.47 * Math.sin(time * 5))
      ctx.fillStyle = '#bcc7c7'
      ctx.fillRect(-3, -24, 6, 36)
      ctx.fillRect(-10, -24, 20, 6)
      for (const x of [-10, 4]) ctx.fillRect(x, -34, 6, 12)
      ctx.fillStyle = '#c43c20'
      ctx.fillRect(-4, 0, 8, 13)
    } else if (clip === 'extinguish') {
      const nozzle = gripPoint(pose, skeleton, 'backHand') ?? hand
      const dx = nozzle.x - hand.x
      const dy = hand.y - nozzle.y
      ctx.strokeStyle = '#24232a'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(4, 6)
      ctx.quadraticCurveTo(dx * 0.7, 23, dx, dy + 3)
      ctx.stroke()
      ctx.fillStyle = '#24232a'
      ctx.fillRect(-6, 4, 13, 4)
      ctx.fillRect(-2, 1, 4, 6)
      ctx.fillStyle = '#cf3926'
      ctx.beginPath()
      ctx.roundRect(-8, 8, 16, 29, 4)
      ctx.fill()
      ctx.lineWidth = 1.2
      ctx.stroke()
      ctx.fillStyle = '#862925'
      ctx.fillRect(4, 11, 3, 23)
      ctx.fillStyle = '#ffe7ba'
      ctx.fillRect(-7, 16, 13, 8)
      ctx.translate(dx, dy)
      ctx.rotate(0.24 - Math.sin(time * 5) * 0.16)
      ctx.fillStyle = '#25282a'
      ctx.fillRect(3, -2, 11, 5)
      ctx.fillRect(12, -4, 5, 9)
      if (time > 0.35) {
        for (let i = 0; i < 10; i++) {
          const t = (time * 2 + i / 10) % 1
          ctx.globalAlpha = 1 - t
          ctx.fillStyle = '#ecf7fc'
          ctx.beginPath()
          ctx.arc(17 + 22 * t, Math.sin(i * 7) * t * 11, 3 + 6 * t, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    } else if (clip === 'lift') {
      ctx.fillStyle = '#aeb9bf'
      ctx.fillRect(-15, -2, 30, 4)
      for (const x of [-12, 12]) {
        ctx.fillStyle = '#182028'
        ctx.fillRect(x - 4, -10, 8, 20)
        ctx.fillStyle = '#61727b'
        ctx.fillRect(x - 2, -8, 4, 16)
      }
    } else {
      ctx.rotate(-0.4)
      ctx.fillStyle = '#862e26'
      ctx.fillRect(-6, -19, 30, 22)
      ctx.fillStyle = '#f6e2b2'
      ctx.fillRect(-4, -18, 26, 3)
      ctx.fillRect(7, -15, 2, 17)
    }
    ctx.restore()
  }
}
