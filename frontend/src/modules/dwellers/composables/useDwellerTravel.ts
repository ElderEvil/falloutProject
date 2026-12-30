import {
  computed,
  nextTick,
  onScopeDispose,
  provide,
  reactive,
  ref,
  shallowReactive,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue'
import { isFlyingSpecies } from '@/modules/pets/models/pet'
import elevatorDoors from '@/modules/rooms/models/elevatorDoors.json'
import {
  doorCourse,
  doorFrameAt,
  liftSchedule,
  travelRoute,
  type DoorCourse,
  type DoorStop,
} from '../utils/travelRoute'

interface Placed {
  id: string
  status?: string
  room_id?: string | null
}

interface Controls {
  grantedExitId?: Ref<string | null>
  /** Residents whose request to leave is still unanswered. */
  leavingIds?: Ref<ReadonlySet<string>>
  /** Residents put back because their move was refused; they never really left. */
  revertedMoves?: ReadonlySet<string>
  paused?: Ref<boolean>
  speed?: Ref<number>
  debug?: Ref<boolean>
  /** Residents without a room who wait on the ground outside the door. */
  waitingIds?: Ref<ReadonlySet<string>>
}

export interface RoomPose {
  clip?: string
  activity: string
  activityLabel?: string
  ambient?: string
  slot: number
  planter?: boolean
  style: Record<string, string>
}

export const vaultMotion: InjectionKey<{
  roomPoses?: Map<string, (id: string) => RoomPose | undefined>
  grantedExitId?: Ref<string | null>
  leavingIds?: Ref<ReadonlySet<string>>
  arrivingIds?: Set<string>
  landedIds?: Set<string>
  enabled: Ref<boolean>
  paused: Ref<boolean>
  speed: Ref<number>
}> = Symbol('vaultMotion')

// A departing Vue node may already be unmounted when the route starts.
// Keep the walk renderer available as long as the source canvas is retained.
export const travelRenderers = new WeakMap<
  HTMLCanvasElement,
  (
    copy: HTMLCanvasElement,
    options: { stride: number; running: boolean; evict?: boolean }
  ) => (() => void) | undefined
>()

const outside = Symbol('wasteland')
// The entrance is a few steps wide; at full pace a goodbye would be over in a blink.
const STROLL_MS = 900
/** The room id of residents waiting outside the vault door. */
export const VAULT_ENTRANCE = 'vault-entrance'
const roomBox = (avatar: HTMLElement | null) =>
  avatar?.closest('.room-content, section')?.getBoundingClientRect()
const explorerOf = (id: string) => document.querySelector<HTMLElement>(`[data-explorer="${id}"]`)
const avatarOf = (id: string) => document.querySelector<HTMLElement>(`[data-dweller-id="${id}"]`)

export function useDwellerTravel(
  roster: Ref<readonly Placed[]>,
  enabled: Ref<boolean>,
  controls: Controls = {}
) {
  const hidden = ref(false)
  const paused = computed(() => hidden.value || !!controls.paused?.value)
  const speed = controls.speed ?? ref(1)
  // Vue's class binding owns `:class` on the resident; travel state lives here so a
  // re-render while someone is walking cannot scrub `.arriving`/`.landed`.
  const arrivingIds = reactive(new Set<string>())
  const landedIds = reactive(new Set<string>())
  provide(vaultMotion, {
    enabled,
    paused,
    speed,
    grantedExitId: controls.grantedExitId,
    leavingIds: controls.leavingIds,
    arrivingIds,
    landedIds,
    roomPoses: shallowReactive(new Map()),
  })
  const walks = new Map<string, () => void>()
  const animations = new Set<Animation>()
  // Riders share the lift doors, so one animation per door covers every stop still ahead of it.
  const doorRuns = new Map<
    Element,
    { animation: Animation; stops: DoorStop[]; course: DoorCourse }
  >()
  const stopAll = () => {
    for (const stop of [...walks.values()]) stop()
    for (const { animation } of doorRuns.values()) {
      animations.delete(animation)
      animation.cancel()
    }
    doorRuns.clear()
  }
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
    if (animation.playState === 'finished') return
    if (paused.value) animation.pause()
    else if (animation.playState === 'paused') animation.play()
  }
  function swingDoors(strip: Element, stop: DoorStop) {
    const run = doorRuns.get(strip)
    const now = Number(run?.animation.currentTime ?? 0)
    const pending = (run?.stops ?? [])
      .map((planned) => planned.map((ms) => ms - now) as DoorStop)
      .filter((planned) => planned[3] > 0)
    const stops = [...pending, stop]
    const course = doorCourse(
      stops,
      run ? doorFrameAt(run.course, now) : 0,
      elevatorDoors.frames - 1
    )
    if (run) {
      animations.delete(run.animation)
      run.animation.cancel()
    }
    const animation = strip.animate(doorKeyframes(course), { duration: course.at(-1)![0] })
    animations.add(animation)
    doorRuns.set(strip, { animation, stops, course })
    sync(animation)
    const settle = () => {
      animations.delete(animation)
      if (doorRuns.get(strip)?.animation === animation) doorRuns.delete(strip)
    }
    void animation.finished.then(settle, settle)
  }
  watch([paused, speed], () => animations.forEach(sync))
  onScopeDispose(stopAll)

  // Measure before Vue moves the avatar, then locate the new room after the patch.
  watch(
    () =>
      new Map(
        roster.value.map((d) => [
          d.id,
          d.status === 'exploring'
            ? outside
            : (d.room_id ?? (controls.waitingIds?.value.has(d.id) ? VAULT_ENTRANCE : null)),
        ])
      ),
    (rooms, before, cleanup) => {
      if (!enabled.value || typeof HTMLElement.prototype.animate !== 'function') return
      let stale = false
      cleanup(() => {
        stale = true
      })
      const dropped = [...before.keys()].filter((id) => !rooms.has(id))
      for (const [id, was] of before) {
        const room = rooms.get(id)
        const removed = !rooms.has(id)
        if (!removed && room === was) continue
        walks.get(id)?.()
        if (controls.revertedMoves?.has(id)) continue
        // Filter changes and deaths also remove residents from the roster.
        if (
          removed &&
          (controls.grantedExitId?.value !== id || dropped.length !== 1 || !rooms.size)
        )
          continue
        const leaving = removed || room === outside
        const returning = !removed && was === outside
        if (!leaving && !returning && (!room || !was)) continue
        // Setting out from the entrance, or coming home to it, never passes the vault door.
        const outdoors = (leaving || returning) && [was, room].includes(VAULT_ENTRANCE)
        const outward = leaving || room === VAULT_ENTRANCE
        // The door also opens for anyone walking between the entrance and a room.
        const crossing =
          (was === VAULT_ENTRANCE) !== (room === VAULT_ENTRANCE) &&
          !(was === outside || room === outside)
        const door =
          leaving || returning || crossing
            ? document.querySelector<HTMLElement>('[data-vault-door]')
            : null
        if ((leaving || returning) && !door) continue
        const from = avatarOf(id)
        // Keep a reference to the departing node across Vue's patch. On return,
        // prefer the new room avatar so the traveller carries the same badges.
        const source = from ?? explorerOf(id)
        const startBox = source?.getBoundingClientRect()
        const sourceRoom = roomBox(from)
        void nextTick(() => {
          if (stale || !enabled.value) return
          const to = removed ? null : avatarOf(id)
          // Only the front of the queue is drawn; the rest set out as they will arrive.
          const unseen = was === VAULT_ENTRANCE ? to : null
          const traveller = (returning ? to : from) ?? source ?? explorerOf(id) ?? unseen
          if (!traveller || (!to && !door)) return
          const endBox = to?.getBoundingClientRect()
          const threshold =
            door && doorThreshold(door, endBox ?? startBox ?? traveller.getBoundingClientRect())
          // An unassigned explorer crosses just the door chamber.
          const inner =
            threshold &&
            new DOMRect(threshold.right + 50, threshold.top, threshold.width, threshold.height)
          const start = returning ? threshold : removed && !was ? inner : (startBox ?? inner)
          const end = removed ? threshold : (endBox ?? (leaving ? threshold : inner))
          if (!start || !end) return
          walk(id, traveller, start, end, to, outdoors ? null : door, outward, sourceRoom, removed)
        })
      }
    }
  )

  function walk(
    id: string,
    traveller: HTMLElement,
    start: DOMRect,
    end: DOMRect,
    to: HTMLElement | null,
    door: HTMLElement | null,
    leaving: boolean,
    sourceRoom?: DOMRect,
    evict = false
  ) {
    // The walk lives in the grid's stacking context, so modals and the control bar paint over it.
    const anchorEl = to ?? door ?? entranceEl()
    const scene = anchorEl?.closest<HTMLElement>('[data-vault-scene]')
    if (!scene) return
    const ghost = inertCopy(traveller)
    const stopActors: (() => void)[] = []
    // Match the rig's stride cadence to the route's 230 px/s floor speed.
    const running = !door && !!to && !to.closest('[data-vault-entrance]')
    // Run loops take 17–21 frames at 30 fps, compared with 28 for walking.
    const seconds = (running ? 19 : 28) / 30
    const stride = Math.max(1, Math.min(3, (230 * seconds) / (0.9 * Math.max(24, start.height))))
    const originals = traveller.querySelectorAll('canvas')
    ghost.querySelectorAll('canvas').forEach((copy, index) => {
      const source = originals[index]
      if (!source) return
      // A modal can pause the room before its first frame. Start the walk even then.
      if (source.dataset.clip) {
        copy.classList.remove('invisible')
        copy.getContext('2d')?.drawImage(source, 0, 0)
      }
      // Flying pets use the Run flight variants even when the owner walks to the door.
      const dispose = travelRenderers.get(source)?.(copy, {
        stride,
        running: running || isFlyingSpecies(source.dataset.pet),
        evict,
      })
      if (dispose) stopActors.push(dispose)
    })
    const sceneOrigin = () => {
      const box = scene.getBoundingClientRect()
      return {
        x: box.left + scene.clientLeft - scene.scrollLeft,
        y: box.top + scene.clientTop - scene.scrollTop,
      }
    }
    const o = sceneOrigin()
    const shaft = document.querySelector('[data-shaft]')?.getBoundingClientRect()
    const route = travelRoute(
      start,
      end,
      shaft ? shaft.left + shaft.width / 2 : start.left + start.width / 2
    )
    // The heavy cog takes its time. A leaver walks while it rolls open and reaches the
    // threshold no sooner than it clears, then it reseals; a returner waits for it to open.
    const walking = door ? Math.max(route.duration, leaving ? DOOR_OPEN_MS : DOOR_CLOSE_MS) : 0
    const duration = door
      ? walking + (leaving ? DOOR_CLOSE_MS : DOOR_OPEN_MS)
      : Math.max(route.duration, running ? 0 : STROLL_MS)
    const lead = door && !leaving ? DOOR_OPEN_MS : 0
    const points = route.points.map((point) => ({
      ...point,
      offset: door ? (lead + point.offset * walking) / duration : point.offset,
    }))
    const origin = points[0]
    const anchor = to?.getAttribute('data-onboarding')
    if (to) {
      to.classList.add('arriving')
      arrivingIds.add(id)
      to.removeAttribute('data-onboarding')
      to.style.visibility = 'hidden'
    }
    ghost.removeAttribute('data-explorer')
    ghost.classList.remove('invisible')
    ghost.classList.add('dweller-avatar')
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${start.left - o.x}px`,
      top: `${start.top - o.y}px`,
      width: `${start.width}px`,
      height: `${start.height}px`,
      margin: '0',
      zIndex: '60',
      pointerEvents: 'none',
      animation: 'none',
      transformOrigin: 'center bottom',
      translate: 'none',
    })
    const corridor = document.createElement('div')
    corridor.className = 'pointer-events-none absolute top-0 left-0 z-[15]'
    corridor.style.width = `${scene.scrollWidth}px`
    corridor.style.height = `${scene.scrollHeight}px`
    // A static mask leaves a narrow jamb at each crossed wall. Only the portrait moves.
    const walls = [sourceRoom, roomBox(to)].flatMap((box, i) => {
      if (!box) return []
      const next = i ? points.at(-2)! : points[1]
      const x = next.x < box.left ? box.left : box.right
      return [cutout(x - 1 - o.x, box.top - o.y, x + 1 - o.x, box.bottom - o.y)]
    })
    if (door && !entranceEl()) {
      const edge = door.getBoundingClientRect()
      walls.push(
        cutout(
          edge.left - 24 - o.x,
          edge.bottom - start.height - 6 - o.y,
          edge.right + Math.max(0, (start.width - edge.width) / 2) - o.x,
          edge.bottom + 6 - o.y
        )
      )
    }
    // The outline itself hides anyone who has walked off past the entrance.
    if (walls.length || entranceEl())
      corridor.style.clipPath = `polygon(${['evenodd', '0 0', '100% 0', '100% 100%', '0 100%', '0 0', ...walls].join(',')})`
    corridor.append(ghost)
    scene.append(corridor)
    if (import.meta.env.DEV && controls.debug?.value) corridor.append(drawRoute(points, o))
    const active: Animation[] = []
    function play(node: Element, frames: Keyframe[], ms = duration) {
      const animation = node.animate(frames, { duration: ms })
      active.push(animation)
      animations.add(animation)
      sync(animation)
      return animation
    }
    function faceTraveller(node: Element) {
      play(
        node,
        points.map(({ offset, face }) => ({ offset, scale: `${face} 1`, easing: 'steps(1, end)' }))
      )
    }
    const image = ghost.querySelector<HTMLElement>(
      '.portrait-clip-all, .portrait-fallback, canvas[data-body]:not(.invisible)'
    )
    const figure = ghost.querySelector<HTMLElement>('.dweller-figure') ?? image
    if (image) {
      ghost.classList.add('walking')
      image.style.transformOrigin = 'center bottom'
      if (!image.matches('canvas')) play(image, footfalls(points, start.height))
    }
    if (figure) faceTraveller(figure)
    if (ghost.querySelector('canvas[data-pet]:not(.invisible)')) ghost.classList.add('walking')
    const cog = door?.querySelector('svg')
    if (cog) {
      const open = 'translateX(-85%) rotate(-135deg)'
      const peak = leaving ? walking / duration : DOOR_OPEN_MS / duration
      const opening = leaving ? Math.max(0, peak - DOOR_OPEN_MS / duration) : 0
      play(cog, [
        { offset: opening, transform: 'none', easing: 'ease-in-out' },
        { offset: peak, transform: open, easing: 'ease-in-out' },
        { offset: Math.min(1, peak + DOOR_CLOSE_MS / duration), transform: 'none' },
      ])
    }
    // Scale around the soles after translating. A separate CSS scale would also
    // shrink the distance travelled when a crowded room fits smaller figures.
    const resize = start.height ? end.height / start.height - 1 : 0
    const trip = play(
      ghost,
      (leaving ? [...points, { ...points.at(-1)!, offset: 1 }] : points).map(
        ({ x, y, offset, ride }) => ({
          offset,
          transform:
            `translate(${x - origin.x}px, ${y - origin.y}px)` +
            (resize ? ` scale(${1 + resize * offset})` : ''),
          easing: ride ? 'ease-in-out' : 'linear',
        })
      )
    )
    // Inside the lift the rider is out of sight; the shaft doors and floor lamps
    // track the car instead.
    const shaftCells = [...document.querySelectorAll<HTMLElement>('[data-shaft]')]
    const boarding = points.findIndex((p) => p.ride)
    const [from, onto] = [points[boarding]?.y ?? 0, points[boarding + 1]?.y ?? 0]
    const floorCells = shaftCells
      .map((cell) => ({ cell, box: cell.getBoundingClientRect() }))
      .filter(({ box: cell }) => {
        const y = cell.top + cell.height / 2
        return (
          y >= Math.min(from, onto) - cell.height / 2 && y <= Math.max(from, onto) + cell.height / 2
        )
      })
      .sort((a, b) => (from < onto ? a.box.top - b.box.top : b.box.top - a.box.top))
    const floors = floorCells.map(({ box }) => box)
    const lift = liftSchedule(
      points,
      floors.map((cell) => cell.top + cell.height / 2)
    )
    if (lift) {
      const fade = Math.min(0.03, (lift.alight - lift.board) / 4)
      play(ghost, [
        { offset: lift.board, opacity: 1 },
        { offset: lift.board + fade, opacity: 0 },
        { offset: lift.alight - fade, opacity: 0 },
        { offset: lift.alight, opacity: 1 },
      ])
      // The doors part as the rider arrives and close behind them. The arrival doors wait until
      // the car has left, even when the ride is shorter than the clip.
      const left = lift.board + fade
      const swing = (cell: HTMLElement | undefined, open: number, close: number, after = 0) => {
        const strip = cell?.querySelector('[data-elevator-doors]')
        if (!strip) return
        const [opened, closing] = [open * duration, close * duration]
        const from = Math.max(after * duration, opened - elevatorDoors.openMs)
        swingDoors(strip, [from, opened, closing, closing + elevatorDoors.closeMs])
      }
      swing(floorCells[0]?.cell, lift.board, left)
      if (floorCells.length > 1)
        swing(floorCells.at(-1)?.cell, lift.alight, lift.alight + fade, left)
      // Like a floor indicator: each lamp holds until the car reaches the next floor,
      // then the arrival floor blinks as the doors open.
      const pulse = 140 / duration
      floors.forEach((cell, i) => {
        const lamp = document.createElement('span')
        lamp.className =
          'absolute size-2 -translate-x-1/2 rounded-full bg-warning opacity-0 shadow-[0_0_6px_var(--color-warning)]'
        lamp.style.left = `${cell.left + cell.width / 2 - o.x}px`
        lamp.style.top = `${cell.top + 4 - o.y}px`
        corridor.append(lamp)
        const on = lift.lamps[i]
        const next = lift.lamps[i + 1]
        const spans = next === undefined ? [0, 2, 4].map((n) => on + pulse * n) : [on]
        play(
          lamp,
          spans.flatMap((onset) => [
            { offset: Math.min(1, onset), opacity: 0 },
            { offset: Math.min(1, onset), opacity: 1 },
            { offset: Math.min(1, next ?? onset + pulse), opacity: 1 },
            { offset: Math.min(1, next ?? onset + pulse), opacity: 0 },
          ])
        )
      })
    }
    // The overlay scrolls with the scene. Follow the anchor so rooms that shift inside the
    // scene (a banner collapsing above the grid) move the whole route with them.
    const planned = anchorEl?.getBoundingClientRect()
    let follow = 0
    const track = () => {
      const now = anchorEl?.getBoundingClientRect()
      const moved = sceneOrigin()
      if (now && planned)
        corridor.style.translate = `${now.left - planned.left - moved.x + o.x}px ${now.top - planned.top - moved.y + o.y}px`
      follow = requestAnimationFrame(track)
    }
    track()
    const observer = new MutationObserver(() => {
      if (!anchorEl?.isConnected) stop()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    function reveal() {
      for (const dispose of stopActors.splice(0)) dispose()
      cancelAnimationFrame(follow)
      corridor.remove()
      arrivingIds.delete(id)
      if (!to) return
      to.classList.remove('arriving')
      to.style.visibility = ''
      if (anchor != null) to.setAttribute('data-onboarding', anchor)
    }
    function stop() {
      if (walks.get(id) !== stop) return
      walks.delete(id)
      observer.disconnect()
      for (const animation of active) {
        animations.delete(animation)
        animation.cancel()
      }
      reveal()
      landedIds.delete(id)
      to?.classList.remove('landed')
    }
    walks.set(id, stop)
    void trip.finished.then(() => {
      if (walks.get(id) !== stop) return undefined
      if (!to?.isConnected || !enabled.value) return stop()
      reveal()
      to.classList.add('landed')
      landedIds.add(id)
      const settle = play(
        to,
        [
          { scale: '1 1' },
          { offset: 0.22, scale: '1.1 .86' },
          { offset: 0.6, scale: '.97 1.04' },
          { scale: '1 1' },
        ],
        360
      )
      return settle.finished.then(stop, stop)
    }, stop)
  }
}

const DOOR_OPEN_MS = 2000
const DOOR_CLOSE_MS = 1200

function doorKeyframes(course: DoorCourse): Keyframe[] {
  const end = course.at(-1)![0]
  return course.map(([ms, frame], i) => ({
    offset: ms / end,
    transform: `translateX(${(-100 * frame) / elevatorDoors.frames}%)`,
    easing: `steps(${Math.max(1, Math.abs((course[i + 1]?.[1] ?? frame) - frame))})`,
  }))
}

function drawRoute(points: { x: number; y: number }[], origin: { x: number; y: number }) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'absolute inset-0 z-50 size-full pointer-events-none')
  const path = document.createElementNS(svg.namespaceURI, 'polyline')
  path.setAttribute('points', points.map(({ x, y }) => `${x - origin.x},${y - origin.y}`).join(' '))
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'var(--color-warning)')
  path.setAttribute('stroke-dasharray', '6 3')
  svg.append(path)
  return svg
}

/** The walking copy is scenery: no focus stop, no onboarding anchor, no second dweller id. */
function inertCopy(from: HTMLElement): HTMLElement {
  const ghost = from.cloneNode(true)
  if (!(ghost instanceof HTMLElement)) throw new TypeError('Expected an avatar element')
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
function footfalls(points: ReturnType<typeof travelRoute>['points'], height: number): Keyframe[] {
  const frames: Keyframe[] = []
  for (const [i, point] of points.entries()) {
    frames.push({ offset: point.offset, transform: 'none' })
    const next = points[i + 1]
    if (!next || point.ride) continue
    const steps = Math.max(1, Math.round(Math.abs(next.x - point.x) / Math.max(18, height * 0.45)))
    for (let step = 0; step < steps; step++) {
      const at = (phase: number) =>
        point.offset + ((next.offset - point.offset) * (step + phase)) / steps
      frames.push(
        { offset: at(0.5), transform: `rotate(${step % 2 ? -3 : 3}deg) scaleY(1.02)` },
        { offset: at(0.93), transform: 'scale(1.04, .94)' }
      )
    }
  }
  return frames
}

const entranceEl = () => document.querySelector<HTMLElement>('[data-vault-entrance]')

function doorThreshold(door: HTMLElement, figure: DOMRect) {
  const box = door.getBoundingClientRect()
  const ground = entranceEl()?.getBoundingClientRect()
  return new DOMRect(
    // Past the ground outside, or in the doorway when the scene has none.
    ground ? ground.left - figure.width : box.left + (box.width - figure.width) / 2,
    box.bottom - figure.height,
    figure.width,
    figure.height
  )
}

function cutout(left: number, top: number, right: number, bottom: number) {
  return `${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px, 0 0`
}
