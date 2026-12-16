import {
  computed,
  nextTick,
  onScopeDispose,
  provide,
  ref,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue'
import { travelRoute } from '../utils/travelRoute'

interface Placed {
  id: string
  room_id?: string | null
}

interface Controls {
  paused?: Ref<boolean>
  speed?: Ref<number>
  debug?: Ref<boolean>
}

export const vaultMotion: InjectionKey<{
  enabled: Ref<boolean>
  paused: Ref<boolean>
  speed: Ref<number>
}> = Symbol('vaultMotion')

const avatarOf = (id: string) => document.querySelector<HTMLElement>(`[data-dweller-id="${id}"]`)

export function useDwellerTravel(
  roster: Ref<readonly Placed[]>,
  enabled: Ref<boolean>,
  controls: Controls = {}
) {
  const hidden = ref(false)
  const paused = computed(() => hidden.value || !!controls.paused?.value)
  const speed = controls.speed ?? ref(1)
  provide(vaultMotion, { enabled, paused, speed })
  const walks = new Map<string, () => void>()
  const animations = new Set<Animation>()
  const stopAll = () => [...walks.values()].forEach((stop) => stop())
  const visibility = () => {
    hidden.value = document.hidden
  }
  watch(
    enabled,
    (on, _, cleanup) => {
      if (!on) return
      visibility()
      document.addEventListener('visibilitychange', visibility)
      cleanup(() => {
        document.removeEventListener('visibilitychange', visibility)
        stopAll()
      })
    },
    { immediate: true }
  )
  function sync(animation: Animation) {
    animation.playbackRate = speed.value
    if (paused.value) animation.pause()
    else if (animation.playState === 'paused') animation.play()
  }
  watch([paused, speed], () => animations.forEach(sync))
  onScopeDispose(stopAll)

  // Measure before Vue moves the avatar, then locate the new room after the patch.
  watch(
    () => new Map(roster.value.map((d) => [d.id, d.room_id])),
    (rooms, before) => {
      if (!enabled.value) return
      for (const [id, was] of before) {
        const room = rooms.get(id)
        if (room === was) continue
        walks.get(id)?.()
        const from = avatarOf(id)
        if (!from || !room || !was || typeof from.animate !== 'function') continue
        const start = from.getBoundingClientRect()
        const ghost = inertCopy(from)
        void nextTick(() => {
          const to = avatarOf(id)
          if (enabled.value && to) walk(id, ghost, start, to)
        })
      }
    }
  )

  function walk(id: string, ghost: HTMLElement, start: DOMRect, to: HTMLElement) {
    const end = to.getBoundingClientRect()
    const shaft = document.querySelector('[data-shaft]')?.getBoundingClientRect()
    const { points, duration } = travelRoute(
      start,
      end,
      shaft ? shaft.left + shaft.width / 2 : start.left + start.width / 2
    )
    const origin = points[0]
    const anchor = to.getAttribute('data-onboarding')
    to.removeAttribute('data-onboarding')
    to.style.visibility = 'hidden'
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
    const path = controls.debug?.value ? drawRoute(points) : null
    const active: Animation[] = []
    function play(node: Element, frames: Keyframe[]) {
      const animation = node.animate(frames, { duration })
      active.push(animation)
      animations.add(animation)
      sync(animation)
      return animation
    }
    const image = ghost.querySelector<HTMLElement>('.portrait-clip-all, .portrait-fallback')
    if (image) {
      ghost.classList.add('walking')
      play(image, footfalls(points))
      play(
        image,
        points.map(({ offset, face }) => ({ offset, scale: `${face} 1`, easing: 'steps(1, end)' }))
      )
    }
    const trip = play(
      ghost,
      points.map(({ x, y, offset, ride }) => ({
        offset,
        transform: `translate(${x - origin.x}px, ${y - origin.y}px)`,
        easing: ride ? 'ease-in-out' : 'linear',
      }))
    )
    const observer = new MutationObserver(() => {
      if (!to.isConnected) stop()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    function stop() {
      if (walks.get(id) !== stop) return
      walks.delete(id)
      observer.disconnect()
      for (const animation of active) {
        animations.delete(animation)
        animation.cancel()
      }
      path?.remove()
      ghost.remove()
      to.style.visibility = ''
      if (anchor !== null) to.setAttribute('data-onboarding', anchor)
    }
    walks.set(id, stop)
    void trip.finished.then(stop, stop)
  }
}

function drawRoute(points: { x: number; y: number }[]) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'fixed inset-0 z-50 size-full pointer-events-none')
  const path = document.createElementNS(svg.namespaceURI, 'polyline')
  path.setAttribute('points', points.map(({ x, y }) => `${x},${y}`).join(' '))
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'var(--color-warning)')
  path.setAttribute('stroke-dasharray', '6 3')
  svg.append(path)
  document.body.append(svg)
  return svg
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

// Split each horizontal leg into whole strides, planting both feet before a ride.
function footfalls(points: ReturnType<typeof travelRoute>['points']): Keyframe[] {
  const frames: Keyframe[] = []
  for (const [i, point] of points.entries()) {
    frames.push({ offset: point.offset, transform: 'none' })
    const next = points[i + 1]
    if (!next || point.ride) continue
    const steps = Math.max(1, Math.round(Math.abs(next.x - point.x) / 18))
    for (let step = 0; step < steps; step++) {
      const at = (phase: number) =>
        point.offset + ((next.offset - point.offset) * (step + phase)) / steps
      frames.push(
        { offset: at(0.5), transform: `translateY(-3px) rotate(${step % 2 ? -3 : 3}deg)` },
        { offset: at(0.93), transform: 'scale(1.04, .94)' }
      )
    }
  }
  return frames
}
