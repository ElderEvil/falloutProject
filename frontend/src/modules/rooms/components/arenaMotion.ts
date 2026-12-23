import {
  approachMs,
  hasDamage,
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
  petTargets: Map<string, string>,
  event?: PlayingCombatAction | null,
  phase?: 'prepare' | 'impact' | null
) {
  if (!positions.size && !petTargets.size && !event) return undefined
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

  // Keep a companion near its own opponent, even when its owner fires
  // from the back row. Measure before applying the owner's translation.
  const advance = preparing && actor && start != null ? actor.x - start : 0
  let distance = Math.abs(advance)
  const moves: { node: HTMLElement; from: number; to: number }[] = []
  const assisting = action && hasDamage(action)
  let petContact = 0
  const priorTarget = slots.get(petTargets.get(action?.actor_id ?? ''))
  if (
    assisting &&
    actor?.pet &&
    actor.pet.dataset.species !== 'drone' &&
    targetId &&
    opponent &&
    opponent !== actor
  )
    petTargets.set(action.actor_id, targetId)
  for (const [id, target] of petTargets) {
    const slot = slots.get(id)
    const foe = slots.get(target)
    if (!slot?.pet || !foe?.height || !slot.scale) {
      petTargets.delete(id)
      continue
    }
    const dog = slot.pet.dataset.species === 'dog'
    const pet = slot.pet.getBoundingClientRect()
    const home = pet.left + pet.width / 2
    const direction = Math.sign(foe.home - slot.home)
    const offset = (x: number, owner: number) => {
      // In close quarters keep pets on opposite sides of the fighters' feet.
      const gap = Math.abs(x - owner)
      const reach =
        gap < slot.height * 0.7 ? gap + slot.height * 0.08 : slot.height * (dog ? 0.34 : 0.26)
      return (x - direction * reach - home - owner + slot.home) / slot.scale
    }
    const to = offset(foe.x, slot.x)
    // Keep the resting position independent of the selected attack's reach.
    if (slot === actor && event?.petAttack && assisting) {
      const contact = pet.width * event.petAttack.reach + foe.height * 0.09
      const held = home + to * slot.scale + slot.x - slot.home
      petContact = (foe.x - direction * contact - held) / slot.scale
    }
    let from = to
    if (preparing && start != null) {
      if (slot === actor) from = priorTarget ? offset(priorTarget.x, start) : 0
      else if (foe === actor) from = offset(start, slot.x)
    }
    const travel = (to - from) * slot.scale + (slot === actor ? advance : 0)
    distance = Math.max(distance, Math.abs(travel))
    moves.push({ node: slot.pet, from, to })
  }

  // Move the whole group so hits, skill targets, pets and KO labels follow their owner.
  // Keep each fighter's depth lane when teammates converge on one enemy.
  for (const slot of slots.values()) {
    if (!slot || slot.x === slot.home) continue
    const to = slot.x - slot.home
    moves.push({ node: slot.fighter, from: slot === actor ? to - advance : to, to })
  }
  const run = actor && preparing ? approachMs(distance, actor.height, duration) : 0
  if (run) event?.startRun?.(run)
  for (const { node, from, to } of moves) {
    animations.push(
      node.animate([{ translate: `${from}px 0` }, { translate: `${to}px 0` }], {
        id: run && from !== to ? 'combat-run' : 'combat-step',
        duration: from === to ? 0 : run || duration,
        fill: 'both',
      })
    )
  }
  if (!action || !actor?.height) return cancel
  const tracers = ring.querySelectorAll<HTMLElement>('.arena-tracer')
  const translate = (x: number, y = 0) => `translate(${x}px,${y}px)`

  // Reach contact exactly at the phase boundary, then settle beside the opponent.
  if (assisting && actor.pet && opponent && actor.pet.dataset.species !== 'drone') {
    if (event?.petAttack) {
      const contact = translate(petContact)
      animations.push(
        actor.pet.animate(
          { transform: preparing ? ['none', contact] : [contact, 'none'] },
          { duration, delay: run, easing: 'ease-in-out', fill: 'both' }
        )
      )
    } else if (!preparing) {
      const cat = actor.pet.dataset.species === 'cat'
      const dx = (Math.sign(opponent.home - actor.home) * actor.height * 0.09) / actor.scale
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
      (skill !== 'energy-rifle' &&
        [
          'pulse',
          'blast',
          'debris',
          'gauss',
          'railway',
          'dart',
          'discharge',
          'arc',
          'missile',
        ].includes(action.effect))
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
        action.effect === 'arc'
          ? Math.min(48, Math.abs(x) * 0.22)
          : ['pulse', 'missile', 'gauss', 'railway', 'dart', 'discharge'].includes(action.effect) ||
              skill === 'energy-pistol'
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
          { duration, delay: run, fill: 'both' }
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
