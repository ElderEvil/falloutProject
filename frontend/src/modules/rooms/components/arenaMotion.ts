import { impactMs, windupMs, type PlayingCombatAction } from '@/modules/combat/models/playback'

// Measure the stationary slot, never the moving sprite or its pet. Back lanes are scaled.
function locate(slot: HTMLElement) {
  const node = slot.querySelector<HTMLElement>(':scope > .combatant-motion')
  if (!node) return undefined
  const rect = slot.getBoundingClientRect()
  return {
    node,
    x: rect.left + rect.width / 2,
    feet: rect.bottom,
    height: rect.height,
    scale: rect.height / node.offsetHeight,
  }
}

export function playArenaMotion(
  ring: HTMLElement,
  event: PlayingCombatAction,
  phase: 'prepare' | 'impact'
) {
  if (event.accelerated || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    return undefined
  const { action } = event
  const slots = new Map(
    Array.from(
      ring.querySelectorAll<HTMLElement>('[data-arena-actor]'),
      (node) => [node.dataset.arenaActor, locate(node)] as const
    )
  )
  const actor = slots.get(action.actor_id)
  if (!actor?.height) return undefined
  const animations: Animation[] = []
  const preparing = phase === 'prepare'
  const duration = (preparing ? windupMs(event) : impactMs(event)) / (event.rate ?? 1)
  const melee = ['strike', 'thrust', 'punch', 'sweep'].includes(action.effect)
  const bounds = ring.getBoundingClientRect()
  const tracers = ring.querySelectorAll<HTMLElement>('.arena-tracer')
  const translate = (x: number, y = 0) => `translate(${x}px,${y}px)`

  action.targets.forEach(({ target_id, damage }, index) => {
    const target = slots.get(target_id)
    if (!target?.height || actor === target) return
    const dx = target.x - actor.x
    const dy = target.feet - actor.feet
    const direction = Math.sign(dx)
    // One approach per swing even if a sweep hits multiple opponents.
    if (melee && index === 0) {
      const reach = actor.height * (action.effect === 'punch' ? 0.32 : 0.46) + target.height * 0.12
      const travel = (direction * Math.max(0, Math.abs(dx) - reach)) / actor.scale
      const contact = translate(travel, dy / actor.scale)
      const frames = preparing
        ? [
            { transform: 'none' },
            {
              transform: translate(travel * 0.42, (dy * 0.42) / actor.scale - actor.height * 0.06),
              offset: 0.58,
            },
            { transform: contact },
          ]
        : [
            { transform: contact },
            { transform: contact, offset: 0.23, easing: 'ease-in-out' },
            { transform: 'none' },
          ]
      animations.push(actor.node.animate(frames, { duration, fill: 'both' }))
    }
    if (!preparing && damage > 0) {
      const kick = Math.min(target.height * (action.skill ? 0.14 : 0.08), 20) / target.scale
      animations.push(
        target.node.animate(
          [
            { transform: 'none' },
            {
              transform: translate(direction * kick, -kick * 0.22),
              offset: 0.22,
              easing: 'ease-out',
            },
            { transform: 'none' },
          ],
          { duration, fill: 'both' }
        )
      )
    }
    const tracer = tracers[index]
    const projectile = ['pulse', 'blast', 'debris'].includes(action.effect)
    if (!tracer || melee || preparing !== projectile) return
    const startX = actor.x + direction * actor.height * 0.22
    const startY = actor.feet - actor.height * 0.48
    const x = target.x - startX
    const y = target.feet - target.height * 0.45 - startY
    const left = startX - bounds.left
    const top = startY - bounds.top - tracer.offsetHeight / 2
    if (projectile) {
      // The bolt arrives on the same beat as damage, sound and the hit pose.
      const rise = action.effect === 'pulse' ? 0 : Math.min(32, Math.abs(x) * 0.12)
      animations.push(
        tracer.animate(
          [
            { transform: translate(left, top), opacity: 0 },
            { transform: translate(left, top), opacity: 1, offset: 0.48 },
            { transform: translate(left + x / 2, top + y / 2 - rise), opacity: 1, offset: 0.74 },
            { transform: translate(left + x, top + y), opacity: 1 },
          ],
          { duration, fill: 'both' }
        )
      )
      return
    }
    const ray = translate(left, top) + ` rotate(${Math.atan2(y, x)}rad) scaleX(${Math.hypot(x, y)})`
    const shots = action.effect === 'burst' ? 3 : 1
    animations.push(
      tracer.animate(
        [
          { transform: ray, opacity: 1 },
          { transform: ray, opacity: 0 },
        ],
        { duration: (duration * 0.65) / shots, iterations: shots, fill: 'both' }
      )
    )
  })
  return () => animations.forEach((animation) => animation.cancel())
}
