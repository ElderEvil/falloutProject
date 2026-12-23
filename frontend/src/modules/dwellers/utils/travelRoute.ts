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
