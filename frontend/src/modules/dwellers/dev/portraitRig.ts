import type { Motion } from './dwellerRig'
import palette from './assets/palette.json'
const { sin, cos, PI } = Math
type Point = [number, number]

// Periodic Catmull–Rom interpolation keeps the velocity continuous across the loop.
function sample(p: number, keys: number[]) {
  const progress = p * keys.length
  const i = Math.floor(progress)
  const t = progress - i
  const a = keys[(i + keys.length - 1) % keys.length]
  const b = keys[i]
  const c = keys[(i + 1) % keys.length]
  const d = keys[(i + 2) % keys.length]
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}

// Pivot all upper-body layers around the belt, leaving foot contacts unchanged.
export function leanTorso(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  motion: Motion
) {
  if (motion === 'idle') return
  ctx.translate(x, y)
  ctx.rotate((motion === 'run' ? 0.05 : 0.032) * sin(angle))
  ctx.translate(-x, -y)
}

export const referenceFrame = 5
// The existing portraits are measured at twice their native 150 × 300 size. Keep every cut in
// that coordinate system, including the different sole angles of the two boots.
export function renderPortrait(
  ctx: CanvasRenderingContext2D,
  portrait: HTMLImageElement,
  slim: boolean,
  phase: number,
  motion: Motion
) {
  const idle = motion === 'idle'
  const run = motion === 'run'
  const cycle = (phase + 1) % 1
  const angle = 2 * PI * cycle
  const bob = idle ? 2 * sin(angle) : (run ? 10 : 6) * sin(2 * angle)
  const swing = idle ? 0.25 + 0.02 * sin(angle) : (run ? 0.41 : 0.29) * (1 - cos(angle))
  const { suit } = palette.portrait
  const belt = (slim ? 337 : 341) + bob
  ctx.save()
  ctx.scale(0.5, 0.5)
  ctx.lineJoin = 'round'

  function cut(path: string, x: number, y: number, turn: number, toX = x, toY = y + bob) {
    ctx.save()
    ctx.translate(toX, toY)
    ctx.rotate(turn)
    ctx.translate(-x, -y)
    ctx.clip(new Path2D(path))
    ctx.drawImage(portrait, 0, 0, 300, 600)
    ctx.restore()
  }

  function leg(near: boolean) {
    const p = (cycle + (near ? 0 : 0.5)) % 1
    const stride = slim ? 101 : 64
    const start = slim ? 190 : 137
    const back = slim ? 520 : 472
    const front = slim ? 542 : 515
    // Interpolate through heel strike, flat stance, toe-off and the lifted foot.

    const toe = slim ? 0.88 : 1.04
    const contact = run ? 0.32 : near ? 7 / 16 : 5 / 16
    const swingPhase = Math.max(0, (p - contact) / (1 - contact))
    const rise = Math.min(1, swingPhase / 0.27)
    const fall = Math.min(1, Math.max(0, (swingPhase - 0.28) / 0.58))
    const pitch = idle
      ? 0
      : (near ? 0.56 : toe) * (rise * rise * (3 - 2 * rise) - fall * fall * (3 - 2 * fall))
    const turn = near ? pitch : pitch - toe
    const anchorX = near ? start : start - stride
    const anchorY = near ? front : back
    const footX = idle
      ? near
        ? 131
        : 183
      : start - stride * (p <= 0.5 ? 2 * p : sample(p, [0, 0.25, 0.5, 0.75, 1, 0.96, 0.44, 0.01]))
    // Project the heel and toe contact points after rotating the painted boot.
    const sole: Point[] = near
      ? slim
        ? [
            [-4, 30],
            [40, 31],
            [52, 26],
          ]
        : [
            [-10, 70],
            [68, 70],
            [75, 65],
          ]
      : slim
        ? [
            [-23, 15],
            [3, 41],
            [15, 49],
            [25, 52],
          ]
        : [
            [-43, 81],
            [-39, 87],
            [-31, 95],
            [-27, 97],
            [-17, 98],
          ]
    const depth = Math.max(...sole.map(([x, y]) => x * sin(turn) + y * cos(turn)))
    // Set down the leading heel before the other foot lifts. The rear boot
    // is already in the air at the source pose, 1/16 of a cycle after toe-off.
    const airborne = Math.max(0, sin(2 * PI * (p - 7 / 16)))
    const floor = slim ? 573 : 585
    const gap = floor - back - (slim ? 52 : 98)
    const lift = idle
      ? 0
      : run
        ? Math.max(0, sin(2 * PI * (p - 0.33)) + 0.33) * 54
        : airborne * (gap / sin(PI / 8) + (slim ? 42 : 22) * Math.max(0, p - 0.5) * 3)
    const footY = floor - depth - lift

    const hipX = near ? (slim ? 138 : 104) : 184
    const kneeX =
      (hipX + footX) / 2 +
      (idle
        ? 3
        : sample(p, [
            slim ? 17 : 3,
            9,
            7,
            5,
            slim ? (near ? 8 : 16) : 7,
            slim ? 16 : 21,
            slim ? 24 : 32,
            16,
          ])) +
      (run ? 13 : 0)
    const kneeY = (belt + footY) / 2 + (slim ? 8 : 3) + (idle ? 0 : airborne * (slim ? 5 : 3))
    const radius = slim ? 23 : near ? 34 : 29
    const left = near ? (slim ? 99 : 76) : 137
    const right = near ? (slim ? 174 : 137) : slim ? 220 : 208
    const cuff = slim ? 12 : near ? 34 : 27
    const tilt = turn + (near ? -0.08 : 0.82)
    const cx = cuff * cos(tilt)
    const cy = cuff * sin(tilt)
    const tangent = (footX - hipX) * 0.09
    // Follow the shin into the cuff, including when the ankle lifts behind the knee.
    const shinX = (kneeX - footX) * 0.36
    const shinY = (kneeY - footY) * 0.36
    const round = Math.min(18, (footY - kneeY) * 0.38)
    ctx.beginPath()
    ctx.moveTo(left, belt - 4)
    ctx.bezierCurveTo(
      left - (near ? (slim ? 12 : 20) : 0),
      belt + 34,
      kneeX - radius - tangent,
      kneeY - round,
      kneeX - radius,
      kneeY
    )
    ctx.bezierCurveTo(
      kneeX - radius + tangent,
      kneeY + round,
      footX - cx + shinX - (slim ? 13 : 0),
      footY - cy + shinY,
      footX - cx,
      footY - cy + 3
    )
    ctx.lineTo(footX + cx, footY + cy + 3)
    ctx.bezierCurveTo(
      footX + cx + shinX + (slim ? 7 : 0),
      footY + cy + shinY,
      kneeX + radius + tangent,
      kneeY + round,
      kneeX + radius,
      kneeY
    )
    ctx.bezierCurveTo(
      kneeX + radius - tangent,
      kneeY - round,
      right + (near ? 14 : slim ? 20 : -9),
      belt + 38,
      right,
      belt - (!near && !slim ? 16 : 4)
    )
    ctx.closePath()
    ctx.fillStyle = suit
    ctx.strokeStyle = palette.portrait.trouserOutline
    ctx.lineWidth = 4
    ctx.fill()
    ctx.stroke()
    if (near) {
      // Blend the tops of the thighs into the pelvis beneath the waistband.
      ctx.beginPath()
      ctx.ellipse(slim ? 161 : 136, belt + 6, 38, 16, 0, 0, PI * 2)
      ctx.fill()
    }
    const path = near
      ? slim
        ? 'M176 541 Q192 547 204 537 L267 559 V590 H170Z'
        : 'M102 510 Q130 528 171 509 L231 537 V590 H97Z'
      : slim
        ? 'M50 495 L80 512 Q86 522 102 522 L129 581 H45Z'
        : 'M0 456 L57 448 Q62 471 99 492 L77 578 H0Z'
    if (near && !slim) {
      // The painted boot ends at a horizontal crop. Round off the tread under it.
      ctx.save()
      ctx.translate(footX, footY)
      ctx.rotate(turn)
      ctx.fillStyle = palette.portrait.sole
      ctx.fill(new Path2D('M-16 59 Q-13 70 -8 70 H10 L16 68 Q74 74 76 64 L75 58Z'))
      ctx.restore()
    }
    cut(path, anchorX, anchorY, turn, footX, footY)
  }

  // The far arm passes behind both the torso and the moving thighs.
  // Lead the shoulder slightly while preserving the painted mid-step at angle zero.
  ctx.save()
  leanTorso(ctx, 150, belt, angle, motion)
  const lead = idle ? 0 : (sin(angle) * (1 + cos(angle))) / 2
  if (slim) {
    // Complete the hidden half of the sleeve before the wrist clears the hip.
    ctx.translate(194, 221 + bob)
    ctx.rotate(swing * 0.52 + 0.32 * lead)
    ctx.translate(-194, -221)
    ctx.lineWidth = 4
    ctx.strokeStyle = palette.portrait.sleeveOutline
    const sleeve = new Path2D('M183 239 Q197 283 204 351 L229 346 Q219 272 199 234Z')
    ctx.fillStyle = palette.portrait.sleeve
    ctx.fill(sleeve)
    ctx.stroke(sleeve)
    const wrist = new Path2D('M206 351 Q208 371 232 383 L241 356 L226 345Z')
    ctx.fillStyle = palette.portrait.wrist
    ctx.fill(wrist)
    ctx.stroke(wrist)
    cut('M227 345 L227 368 L235 397 L269 416 V344Z', 0, 0, 0, 0, 0)
  } else {
    cut('M198 212 L206 323 L196 366 L234 425 H300 V210Z', 199, 228, swing * 0.85 + 0.19 * lead)
  }

  ctx.restore()

  // The round pelvis sits behind the thighs, under the belt, without a visible seam.
  ctx.fillStyle = suit
  ctx.beginPath()
  ctx.ellipse(slim ? 158 : 135, belt + 15, 49, 34, 0, 0, PI * 2)
  ctx.fill()
  leg(false)
  leg(true)
  leanTorso(ctx, 150, belt, angle, motion)
  // Complete the shoulder underneath the sleeve as it pivots away from the torso.
  ctx.beginPath()
  ctx.ellipse(slim ? 191 : 186, 251 + bob, 25, 43, -0.27, 0, PI * 2)
  ctx.fillStyle = slim ? suit : palette.portrait.hip
  ctx.fill()
  ctx.stroke()
  if (slim) {
    cut(
      'M0 0 H300 V282 H212 L222 332 Q206 386 98 332 Q105 307 127 292 Q117 274 117 255 L101 202 H0Z',
      150,
      200,
      0
    )
    ctx.beginPath()
    ctx.moveTo(118, 253 + bob)
    ctx.quadraticCurveTo(116, 274 + bob, 127, 292 + bob)
    ctx.quadraticCurveTo(105, 307 + bob, 99, 332 + bob)
    ctx.stroke()
    cut('M23 241 L110 197 Q153 198 125 258 L88 365 L86 408 H18Z', 118, 220, -swing)
  } else {
    cut('M0 0 H300 V206 H202 L211 328 L169 363 L65 338 L98 237 L58 192 H0Z', 150, 200, 0)
    cut('M0 210 Q124 152 109 242 L61 355 L77 412 L51 436 H0Z', 83, 220, -swing)
  }
  ctx.restore()
}
