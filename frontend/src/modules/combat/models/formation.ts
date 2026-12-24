export interface Fighter {
  id: string
  /** Centre of the fighter's own place in the row, in pixels. */
  home: number
  height: number
  /** Melee reach in body heights, set once the fighter has closed in. */
  reach?: number
}

/** Two bodies side by side, as a share of their combined height. */
const ELBOW_ROOM = 0.24

/**
 * How far each fighter stands from home. Melee fighters queue up at the target in the order
 * they closed in; anyone left standing in that queue steps back instead of vanishing behind it.
 */
export function combatShifts(engaged: Fighter[], waiting: Fighter[], target: number, edge: number) {
  const placed: (Fighter & { at: number })[] = []
  const nearestFirst = [...waiting].sort((a, b) => b.home - a.home)
  for (const fighter of [...engaged, ...nearestFirst]) {
    const { home, height, reach } = fighter
    let at = reach === undefined ? home : Math.max(home, target - height * reach)
    // Everyone placed so far only ever pushes to the left, so one pass from the right settles it.
    for (const other of [...placed].sort((a, b) => b.at - a.at)) {
      const room = (height + other.height) * ELBOW_ROOM
      // A crowded row already overlaps at home. Do not spread fighters who are both waiting.
      const space =
        reach === undefined && other.reach === undefined
          ? Math.min(room, Math.abs(home - other.home))
          : room
      if (Math.abs(other.at - at) < space) at = other.at - space
    }
    placed.push({ ...fighter, at })
  }
  // Out of floor: close the whole row up evenly rather than stacking the back of it on the edge.
  const row = placed.sort((a, b) => a.at - b.at)
  const [rear, front] = [row[0], row.at(-1)]
  if (rear && front) {
    const wall = Math.min(rear.home, edge + rear.height * ELBOW_ROOM)
    if (rear.at < wall) {
      const squeeze = Math.max(0, front.at - wall) / (front.at - rear.at || 1)
      for (const fighter of row) fighter.at = front.at - (front.at - fighter.at) * squeeze
    }
  }
  return new Map(placed.map(({ id, home, at }) => [id, at - home]))
}
