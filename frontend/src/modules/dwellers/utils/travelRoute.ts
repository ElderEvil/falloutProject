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
  const points = stops.flatMap(({ x, y }, i) => {
    const next = stops[i + 1]
    const dx = next ? next.x - x : 0
    const dy = next ? next.y - y : 0
    if (next && !dx && !dy && across) return []
    const ride = across && i === 1
    const time = elapsed
    elapsed += (Math.hypot(dx, dy) * 1000) / (ride ? 145 : 230)
    return [{ x, y, time, ride, face: dx < 0 ? -1 : 1 }]
  })
  return {
    duration: Math.min(4000, elapsed),
    points: points.map(({ time, ...point }, i) => ({
      ...point,
      offset: elapsed ? time / elapsed : i,
    })),
  }
}
