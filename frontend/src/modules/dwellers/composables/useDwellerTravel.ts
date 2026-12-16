import { nextTick, watch, type Ref } from 'vue'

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

  watch(
    () => roster.value.map((dweller) => `${dweller.id}:${dweller.room_id ?? ''}`).join('|'),
    () => {
      const before = rooms
      rooms = new Map(roster.value.map((dweller) => [dweller.id, dweller.room_id ?? null]))
      if (!enabled.value || before.size === 0) return
      for (const [id, room] of rooms) {
        const was = before.get(id)
        if (!was || !room || was === room) continue
        const from = avatarOf(id)
        if (from) walk(id, from)
      }
    },
    { flush: 'pre', immediate: true }
  )
}

/** Clean up once an animation ends; a cancelled one (its node left the page) rejects, which is fine. */
function settle(animation: Animation, cleanup: () => void): Promise<void> {
  return animation.finished.then(cleanup, cleanup)
}

function walk(id: string, from: HTMLElement): void {
  const start = from.getBoundingClientRect()
  const ghost = from.cloneNode(true) as HTMLElement
  if (typeof ghost.animate !== 'function') return
  ghost.removeAttribute('data-dweller-id')
  ghost.setAttribute('aria-hidden', 'true')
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
  })
  document.body.append(ghost)

  void nextTick(() => {
    const to = avatarOf(id)
    if (!to) {
      void settle(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400 }), () =>
        ghost.remove()
      )
      return
    }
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
    to.style.visibility = 'hidden'
    void settle(
      ghost.animate(frames, {
        duration: Math.min(2500, 500 + Math.hypot(dx, dy) * 1.2),
        easing: 'linear',
      }),
      () => {
        ghost.remove()
        to.style.visibility = ''
      }
    )
  })
}
