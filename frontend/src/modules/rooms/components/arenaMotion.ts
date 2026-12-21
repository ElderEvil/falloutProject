import {
  impactMs,
  isMeleeEffect,
  windupMs,
  type PlayingCombatAction,
} from '@/modules/combat/models/playback'

// Anchor each advance to a formation slot, with the offset in units of its height.
// This preserves reach when the ring resizes without making two opponents chase each other.
export type ArenaPosition = { anchor: string; offset: number }

function locate(slot: HTMLElement) {
  const node = slot.querySelector<HTMLElement>(':scope > .combatant-motion')
  const fighter = slot.closest<HTMLElement>('.ring-fighter')
  if (!node || !fighter) return undefined
  const rect = slot.getBoundingClientRect()
  return {
    node,
    fighter,
    pet: slot.querySelector<HTMLElement>('.combat-pet'),
    home: rect.left + rect.width / 2,
    x: rect.left + rect.width / 2,
    feet: rect.bottom,
    height: rect.height,
    scale: rect.height / node.offsetHeight,
  }
}

export function playArenaMotion(
  ring: HTMLElement,
  positions: Map<string, ArenaPosition>,
  event?: PlayingCombatAction | null,
  phase?: 'prepare' | 'impact' | null
) {
  if (!positions.size && !event) return undefined
  const slots = new Map(
    Array.from(
      ring.querySelectorAll<HTMLElement>('[data-arena-actor]'),
      (node) => [node.dataset.arenaActor, locate(node)] as const
    )
  )
  const animations: Animation[] = []
  const cancel = () => animations.forEach((animation) => animation.cancel())
  const bounds = ring.getBoundingClientRect()
  const preparing = phase === 'prepare'
  const duration = event ? (preparing ? windupMs(event) : impactMs(event)) / (event.rate ?? 1) : 0
  const action = phase && !event?.accelerated ? event?.action : undefined
  const actor = slots.get(action?.actor_id)
  const melee = action && isMeleeEffect(action.effect)
  for (const [id, position] of positions) {
    const slot = slots.get(id)
    const anchor = slots.get(position.anchor)
    if (slot && anchor?.height) slot.x = anchor.home + position.offset * anchor.height
    else positions.delete(id)
  }

  // A sweep hits every listed target. Approach the near edge of the group,
  // independent of the order in which the server resolved damage.
  let targetId = action?.targets[0]?.target_id
  if (melee && actor && action.targets.length > 1) {
    const direction = Math.sign((slots.get(targetId)?.home ?? actor.home) - actor.home)
    for (const { target_id } of action.targets) {
      const target = slots.get(target_id)
      const current = slots.get(targetId)
      if (target && current && (target.x - current.x) * direction < 0) targetId = target_id
    }
  }
  const opponent = slots.get(targetId)
  const start = actor?.x
  if (melee && actor?.height && opponent?.height && targetId && actor !== opponent) {
    const direction = Math.sign(opponent.home - actor.home)
    let reach = actor.height * (action.effect === 'punch' ? 0.32 : 0.46) + opponent.height * 0.12
    // Leave room for the first ally when both close on the last opponent.
    for (const ally of slots.values()) {
      if (!ally || ally === actor || ally.fighter.parentElement !== actor.fighter.parentElement)
        continue
      const allyGap = (opponent.x - ally.x) * direction
      const spacing = Math.max(actor.height, ally.height) * 0.3
      if (allyGap > 0 && Math.abs(allyGap - reach) < spacing) reach = allyGap + spacing
    }
    const gap = (opponent.x - actor.x) * direction
    if (gap > reach || gap <= 0) {
      const edge = actor.height * 0.24
      actor.x = Math.min(
        bounds.right - edge,
        Math.max(bounds.left + edge, opponent.x - direction * reach)
      )
      const anchor = positions.get(targetId)?.anchor ?? targetId
      const origin = slots.get(anchor)!
      positions.set(action.actor_id, { anchor, offset: (actor.x - origin.home) / origin.height })
    }
  }

  // Move the whole group so hits, skill targets, pets and KO labels follow their owner.
  // Keep each fighter's depth lane when teammates converge on one enemy.
  for (const slot of slots.values()) {
    if (!slot || slot.x === slot.home) continue
    const to = `${slot.x - slot.home}px 0`
    const advance = slot === actor && preparing && start != null && start !== slot.x
    const from = advance ? `${start - slot.home}px 0` : to
    animations.push(
      slot.fighter.animate([{ translate: from }, { translate: to }], {
        duration: advance ? duration : 0,
        easing: 'ease-out',
        fill: 'both',
      })
    )
  }
  if (!action || !actor?.height) return cancel
  const tracers = ring.querySelectorAll<HTMLElement>('.arena-tracer')
  const translate = (x: number, y = 0) => `translate(${x}px,${y}px)`

  // Companions move with the formation. Add one local pounce per attack, even
  // on a sweep. Limit travel so a ranged shot never sends a pet across the ring.
  if (actor.pet && opponent && !preparing) {
    const cat = actor.pet.dataset.species === 'cat'
    const reach = Math.min(Math.abs(opponent.x - actor.x), actor.height * (cat ? 0.65 : 0.49))
    const dx = (Math.sign(opponent.x - actor.x) * reach) / actor.scale
    const lift = (actor.height * (cat ? 0.24 : 0.065)) / actor.scale
    animations.push(
      actor.pet.animate(
        [
          { transform: 'none' },
          { transform: translate(dx * 0.68, -lift), offset: 0.26 },
          { transform: translate(dx, -lift * 0.36), offset: 0.46 },
          { transform: 'none' },
        ],
        { duration, easing: 'ease-out', fill: 'both' }
      )
    )
  }

  action.targets.forEach(({ target_id, damage }, index) => {
    const target = slots.get(target_id)
    if (!target?.height || actor === target) return
    const dx = target.x - actor.x
    const direction = Math.sign(dx)
    if (!preparing && damage > 0) {
      if (target.pet) {
        const recoil = (direction * target.height * 0.07) / target.scale
        animations.push(
          target.pet.animate(
            [
              { transform: 'none' },
              { transform: translate(recoil, -Math.abs(recoil) * 0.7) },
              { transform: 'none' },
            ],
            { duration }
          )
        )
      }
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
    const skill = action.skill ? action.skill_icon : null
    const projectile =
      skill === 'energy-pistol' ||
      (skill !== 'energy-rifle' && ['pulse', 'blast', 'debris'].includes(action.effect))
    if (!tracer || melee || preparing !== projectile) return
    const startX = actor.x + direction * actor.height * 0.22
    const startY = actor.feet - actor.height * 0.48
    const x = target.x - startX
    const y = target.feet - target.height * 0.45 - startY
    const left = startX - bounds.left - (projectile ? tracer.offsetWidth / 2 : 0)
    const top = startY - bounds.top - tracer.offsetHeight / 2
    if (projectile) {
      // The bolt arrives on the same beat as damage, sound and the hit pose.
      const rise =
        action.effect === 'pulse' || skill === 'energy-pistol'
          ? 0
          : Math.min(32, Math.abs(x) * 0.12)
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
    // Keep left-facing sweeps on the same side of the ±π angle boundary.
    const angle = (dy: number) => (x < 0 ? Math.PI + Math.atan2(-dy, -x) : Math.atan2(dy, x))
    const width = tracer.offsetWidth
    const rayAt = (dy: number) =>
      translate(left, top) + ` rotate(${angle(dy)}rad) scaleX(${Math.hypot(x, dy) / width})`
    const ray = rayAt(y)
    if (skill === 'energy-rifle') {
      const spread = target.height * 0.2
      animations.push(
        tracer.animate(
          [
            { transform: rayAt(y - spread), opacity: 0.6 },
            { transform: ray, opacity: 1, offset: 0.35 },
            { transform: rayAt(y + spread), opacity: 0 },
          ],
          { duration, fill: 'both' }
        )
      )
      return
    }
    const burst = skill === 'heavy-flamer' || (!skill && action.effect === 'burst')
    const shots = skill === 'heavy-automatic' ? 5 : burst ? 3 : 1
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
  return cancel
}
