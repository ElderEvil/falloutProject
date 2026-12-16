import { nextTick, onScopeDispose, watch, type Ref } from 'vue'

interface Placed {
  id: string
  room_id?: string | null
}

const avatarOf = (id: string) => document.querySelector<HTMLElement>(`[data-dweller-id="${id}"]`)

/**
 * Living vault prototype: when a dweller changes rooms, a copy of the avatar walks from the old
 * room card to the new one instead of the portrait jumping (FLIP across containers).
 *
 * The watcher flushes before the grid re-renders, so the old avatar is still in place to measure
 * and clone; the new one is measured after the render. A straight line for now: routing through
 * elevators is the next step if the prototype earns it.
 */
export function useDwellerTravel(roster: Ref<readonly Placed[]>, enabled: Ref<boolean>) {
  let rooms = new Map<string, string | null>()
  // One walk per dweller; ending one puts its avatar back exactly as it was.
  const walks = new Map<string, () => void>()
  const stopAll = () => [...walks.values()].forEach((stop) => stop())

  watch(
    () => roster.value.map((dweller) => `${dweller.id}:${dweller.room_id ?? ''}`).join('|'),
    () => {
      const before = rooms
      rooms = new Map(roster.value.map((dweller) => [dweller.id, dweller.room_id ?? null]))
      if (!enabled.value || before.size === 0) return
      for (const [id, room] of rooms) {
        const was = before.get(id)
        if (!was || !room || was === room) continue
        // A move undone mid-walk (a failed drop rolls back) starts from the hidden arrival:
        // finish the old walk first so the new one starts from a visible avatar.
        walks.get(id)?.()
        const from = avatarOf(id)
        if (from) walk(id, from, walks)
      }
    },
    { flush: 'pre', immediate: true }
  )
  watch(enabled, (on) => on || stopAll())
  onScopeDispose(stopAll)
}

/** Clean up once an animation ends; a cancelled one (its node left the page) rejects, which is fine. */
function settle(animation: Animation, cleanup: () => void): Promise<void> {
  return animation.finished.then(cleanup, cleanup)
}

/** The walking copy is scenery: no focus stop, no onboarding anchor, no second dweller id. */
function inertCopy(from: HTMLElement): HTMLElement {
  const ghost = from.cloneNode(true) as HTMLElement
  for (const node of [ghost, ...ghost.querySelectorAll<HTMLElement>('*')]) {
    node.removeAttribute('tabindex')
    node.removeAttribute('data-onboarding')
    node.removeAttribute('data-dweller-id')
  }
  ghost.setAttribute('inert', '')
  ghost.setAttribute('aria-hidden', 'true')
  return ghost
}

function walk(id: string, from: HTMLElement, walks: Map<string, () => void>): void {
  const start = from.getBoundingClientRect()
  const ghost = inertCopy(from)
  if (typeof ghost.animate !== 'function') return
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${start.left}px`,
    top: `${start.top}px`,
    width: `${start.width}px`,
    height: `${start.height}px`,
    margin: '0',
    zIndex: '60',
    pointerEvents: 'none',
    animation: 'none',
    translate: 'none',
    visibility: '',
  })
  document.body.append(ghost)

  // The hidden arrival must not be picked as an onboarding target while the copy walks.
  let arrival: HTMLElement | null = null
  let anchor: string | null = null
  const stop = () => {
    if (walks.get(id) !== stop) return
    walks.delete(id)
    ghost.remove()
    if (!arrival) return
    arrival.style.visibility = ''
    if (anchor !== null) arrival.setAttribute('data-onboarding', anchor)
  }
  walks.set(id, stop)

  void nextTick(() => {
    if (walks.get(id) !== stop) return
    const to = avatarOf(id)
    if (!to) {
      void settle(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400 }), stop)
      return
    }
    arrival = to
    anchor = to.getAttribute('data-onboarding')
    to.removeAttribute('data-onboarding')
    to.style.visibility = 'hidden'

    const end = to.getBoundingClientRect()
    const dx = end.left - start.left
    const dy = end.top - start.top
    const image = ghost.querySelector<HTMLElement>('.avatar-image')
    if (image) Object.assign(image.style, { animation: 'none', scale: dx < 0 ? '-1 1' : '1 1' })
    // A light step bob along the way reads as walking rather than sliding.
    const steps = 10
    const frames = Array.from({ length: steps + 1 }, (_, i) => ({
      transform: `translate(${(dx * i) / steps}px, ${(dy * i) / steps - (i % 2 ? 3 : 0)}px)`,
    }))
    void settle(
      ghost.animate(frames, {
        duration: Math.min(2500, 500 + Math.hypot(dx, dy) * 1.2),
        easing: 'linear',
      }),
      stop
    )
  })
}
