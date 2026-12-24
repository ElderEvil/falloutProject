import { isMeleeWeapon, muzzles } from '@fallout/rigby2d/weapons'
import { exchangeStrike } from '../models/roomIncident'

export const flightMs = 160
const sparkMs = 180

// Mouth or claw measured from bottom centre of the assembled art, in fractions
// of its width and height. Lift is relative to the defender's height.
const strikes: Record<string, { forward: number; up: number; tilt: number; lift: number }> = {
  radroach: { forward: 0.39, up: 0.34, tilt: -6, lift: 0.09 },
  'mole-rat': { forward: 0.47, up: 0.45, tilt: -5, lift: 0.18 },
  'feral-ghoul': { forward: 0.4, up: 0.38, tilt: 12, lift: 0 },
  deathclaw: { forward: 0.47, up: 0.43, tilt: 8, lift: 0 },
  radscorpion: { forward: 0.42, up: 0.35, tilt: 4, lift: 0 },
}

function creatureStrike(
  art: HTMLElement | SVGSVGElement,
  defender: DOMRect,
  dir: number,
  impactX: number
) {
  const pose = strikes[art.dataset.creature ?? '']
  if (!pose) return undefined
  const box = art.getBoundingClientRect()
  const dx = box.width * pose.forward
  const dy = box.height * pose.up
  const angle = (pose.tilt * Math.PI) / 180
  const lift = pose.lift * defender.height
  // Rotate the contact point about the feet. The pack itself mirrors local X.
  const gap = dir * (impactX - box.left - box.width / 2)
  const reach = Math.max(0, gap - dx * Math.cos(angle) - dy * Math.sin(angle))
  const impactY = box.bottom - lift - dy * Math.cos(angle) + dx * Math.sin(angle)
  const recoverMs = 220
  function move(ms: number) {
    if (ms >= recoverMs) {
      art.style.removeProperty('translate')
      art.style.removeProperty('rotate')
      return
    }
    const progress = ms < 0 ? 1 + ms / flightMs : 1 - ms / recoverMs
    const weight = Math.sin((progress * Math.PI) / 2)
    art.style.translate = `calc(-50% + ${weight * reach}px) ${-lift * weight}px`
    art.style.rotate = `${pose.tilt * weight}deg`
  }
  return { move, impactY }
}

export function roomMuzzle(actor: HTMLCanvasElement | null, bounds: DOMRect, dir: number) {
  const weapon = actor?.dataset.weapon
  const muzzle =
    actor && weapon && actor.dataset.clip?.startsWith('attack') && !isMeleeWeapon(weapon)
      ? muzzles.get(actor)
      : undefined
  const gun = actor?.getBoundingClientRect()
  return gun && muzzle
    ? {
        x: gun.left - bounds.left + gun.width * (dir > 0 ? muzzle.x : 1 - muzzle.x),
        y: gun.top - bounds.top + gun.height * muzzle.y,
      }
    : null
}

// Snapshot both actors at launch so recoil cannot drag the bolt off course.
export function roomStrike(canvas: HTMLCanvasElement, tick: number) {
  const room = canvas.parentElement
  if (!room || tick < 3) return undefined
  const front = room.dataset.intrusion === 'left'
  const defenders = room.querySelectorAll<HTMLElement>('[data-defender]')
  const defender = (rank: number) => room.querySelector<HTMLElement>(`[data-defender="${rank}"]`)
  const foes = room.querySelectorAll<HTMLElement>('.invader:not(.down)')
  const strike = exchangeStrike(tick, defenders.length, foes.length)
  if (!strike) return undefined
  const { incoming, source, target: index } = strike
  const attacker = incoming ? foes[source] : defender(source)
  const target = incoming ? defender(index) : foes[index]
  if (!attacker || !target) return undefined
  const actor = attacker.querySelector<HTMLCanvasElement>('canvas[data-body],canvas[data-raider]')
  const weapon = actor?.dataset.weapon
  const ctx = canvas.getContext('2d')
  const bounds = canvas.getBoundingClientRect()
  if (!ctx || !bounds.width || !bounds.height) return undefined
  const box = (
    target.querySelector('.invader-art[data-creature]') ?? target
  ).getBoundingClientRect()
  const dir = incoming === front ? 1 : -1
  const creature = attacker.querySelector<HTMLElement | SVGSVGElement>(
    '.invader-art[data-creature]'
  )
  const x = box.left - bounds.left + box.width / 2 - dir * box.height * 0.1
  const lunge = creature && creatureStrike(creature, box, dir, x + bounds.left)
  const y = (lunge?.impactY ?? box.top + box.height * 0.46) - bounds.top
  const size = Math.min(box.height, attacker.getBoundingClientRect().height) * 0.115
  const style = getComputedStyle(canvas)
  const laser = ['laserPistol', 'institutePistol', 'laserRifle'].includes(weapon ?? '')
  const color = style.getPropertyValue(laser ? '--color-danger' : '--color-warning')
  ctx.setTransform(canvas.width / bounds.width, 0, 0, canvas.height / bounds.height, 0, 0)
  ctx.lineCap = 'round'
  const start = roomMuzzle(actor, bounds, dir)
  const claw = creature?.dataset.creature
  const slash = (p: number) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(dir * size, size)
    ctx.globalAlpha = 1 - p
    ctx.fillStyle = 'white'
    const length = claw === 'deathclaw' ? 1.8 : 1.25
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath()
      ctx.moveTo(i * 0.5 - 1, -length + p)
      ctx.quadraticCurveTo(i * 0.5 + 0.65, 0, i * 0.5 + 1, length + p)
      ctx.quadraticCurveTo(i * 0.5 + 0.15, 0, i * 0.5 - 1, -length + p)
      ctx.fill()
    }
    ctx.restore()
  }
  const burst = (cx: number, cy: number, p: number) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(size, size)
    ctx.globalAlpha = 1 - p
    ctx.strokeStyle = color
    ctx.lineWidth = 0.22
    ctx.beginPath()
    for (let i = 0; i < 7; i++) {
      ctx.rotate((2 * Math.PI) / 7)
      ctx.moveTo(p, 0)
      ctx.lineTo((i % 2 ? 0.72 : 1.18) + p * 0.5, 0)
    }
    ctx.stroke()
    ctx.fillStyle = 'white'
    ctx.beginPath()
    ctx.arc(0, 0, 0.52 * (1 - p), 0, 2 * Math.PI)
    ctx.fill()
    ctx.restore()
  }
  return (ms: number) => {
    ctx.clearRect(0, 0, bounds.width, bounds.height)
    lunge?.move(ms)
    if (
      !attacker.isConnected ||
      !target.isConnected ||
      target.classList.contains('down') ||
      attacker.classList.contains('down')
    )
      return
    if (ms >= 0) {
      if (ms >= sparkMs) return
      if (claw === 'deathclaw' || claw === 'feral-ghoul') slash(ms / sparkMs)
      else burst(x, y, ms / sparkMs)
      return
    }
    if (!start) return
    const p = 1 + ms / flightMs
    burst(start.x, start.y, p)
    if ((x - start.x) * dir <= 0) return
    const dx = x - start.x
    const dy = y - start.y
    ctx.beginPath()
    const rounds = weapon === 'shotgun' || weapon === 'minigun' ? 3 : 1
    for (let i = 0; i < rounds; i++) {
      const tip = weapon === 'minigun' ? p - i * 0.24 : p
      if (tip <= 0) continue
      const tail = laser ? 0 : Math.max(0, tip - (rounds === 1 ? 0.32 : 0.14))
      const rise = weapon === 'shotgun' ? dy + (i - 1) * size : dy
      ctx.moveTo(start.x + tail * dx, start.y + tail * rise)
      ctx.lineTo(start.x + tip * dx, start.y + tip * rise)
    }
    ctx.lineWidth = size * (laser ? 0.37 : 0.2)
    ctx.strokeStyle = color
    ctx.stroke()
    if (laser) {
      ctx.lineWidth = size * 0.13
      ctx.strokeStyle = 'white'
      ctx.stroke()
    }
  }
}
