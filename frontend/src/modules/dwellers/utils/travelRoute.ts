type Box = { left: number; top: number; width: number; height: number }

function center(box: Box) {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

/** Viewport coordinates. Each point describes the leg leaving it. */
export function travelRoute(from: Box, to: Box, shaftX: number) {
  const a = center(from)
  const b = center(to)
  // The copy scales about its feet. Follow the floor even when the destination
  // has less standing room and a different centre height.
  b.y += (to.height - from.height) / 2
  const across = Math.abs(a.y - b.y) > Math.max(from.height, to.height) / 2
  const stops = across ? [a, { x: shaftX, y: a.y }, { x: shaftX, y: b.y }, b] : [a, b]
  let elapsed = 0
  let face = b.x < a.x ? -1 : 1
  const points = stops.flatMap(({ x, y }, i) => {
    const next = stops[i + 1]
    const dx = next ? next.x - x : 0
    const dy = next ? next.y - y : 0
    if (next && !dx && !dy && across) return []
    const ride = across && i === 1
    const time = elapsed
    elapsed += (Math.hypot(dx, dy) * 1000) / (ride ? 145 : 230)
    if (dx) face = Math.sign(dx)
    return [{ x, y, time, ride, face }]
  })
  return {
    duration: Math.min(4000, elapsed),
    points: points.map(({ time, ...point }, i) => ({
      ...point,
      offset: elapsed ? time / elapsed : i,
    })),
  }
}

/**
 * The lift leg as animation offsets: when the rider boards and alights, and when the
 * car passes each floor's lamp (given by its centre y), in the order the car passes.
 */
export function liftSchedule(points: ReturnType<typeof travelRoute>['points'], lampYs: number[]) {
  const i = points.findIndex((point) => point.ride)
  const from = points[i]
  const to = points[i + 1]
  if (!from || !to || to.y === from.y) return null
  const share = (y: number) => Math.min(1, Math.max(0, (y - from.y) / (to.y - from.y)))
  return {
    board: from.offset,
    alight: to.offset,
    lamps: lampYs
      .map((y) => from.offset + (to.offset - from.offset) * share(y))
      .sort((a, b) => a - b),
  }
}

/** One stop of the lift, in ms: the doors start to part, stand open, start to close, are shut. */
export type DoorStop = [from: number, open: number, close: number, shut: number]

/** A stop that begins before the last one has shut keeps the doors open for both. */
export function mergeDoorStops(stops: DoorStop[]): DoorStop[] {
  const merged: DoorStop[] = []
  for (const stop of [...stops].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && stop[0] < last[3]) {
      last[1] = Math.min(last[1], stop[1])
      last[2] = Math.max(last[2], stop[2])
      last[3] = Math.max(last[3], stop[3])
    } else merged.push([...stop])
  }
  return merged
}

/** The door's course from now on: at each time in ms, which frame of the strip shows (0 is shut). */
export type DoorCourse = [ms: number, frame: number][]

/** Plans the stops from the frame showing now, so doors caught closing reverse instead of jumping. */
export function doorCourse(stops: DoorStop[], frame: number, last: number): DoorCourse {
  const closing = stops.find((stop) => stop[2] <= 0)
  const ahead = mergeDoorStops(stops.filter((stop) => stop[2] > 0))
  const course: DoorCourse = [[0, frame]]
  if (closing && ahead[0] && ahead[0][0] < closing[3]) ahead[0][0] = 0
  else if (closing) course.push([closing[3], 0])
  for (const [from, open, close, shut] of ahead) {
    if (open > 0) course.push([Math.max(0, from), course.at(-1)![1]], [open, last])
    course.push([close, last], [shut, 0])
  }
  return course
}

/** The frame showing at `ms`, stepping one whole frame at a time like the strip does. */
export function doorFrameAt(course: DoorCourse, ms: number): number {
  const next = course.findIndex(([at]) => at > ms)
  if (next < 1) return course.at(-1)![1]
  const [[start, a], [end, b]] = [course[next - 1], course[next]]
  return a + Math.trunc((b - a) * ((ms - start) / (end - start)))
}
