import type { TerrainAnchor, TerrainType } from '../models/terrain'

/** SVG viewBox size of the production map. */
export const MAP_UNITS = 160
/** Tile grid size of the generated atlas world. */
export const ATLAS_TILES = 80
/** SVG units per tile. */
export const UNITS_PER_TILE = MAP_UNITS / ATLAS_TILES

/**
 * Single source of truth for atlas biome colours. Values live as `@theme` tokens
 * in `assets/tailwind.css`; this maps each biome to its token so the terrain
 * render and the legend stay in sync and themes can retint them.
 */
export const ATLAS_TERRAIN_VAR: Record<TerrainType, string> = {
  wasteland: '--color-terrain-wasteland',
  forest: '--color-terrain-forest',
  ruins: '--color-terrain-ruins',
  hills: '--color-terrain-hills',
  mountains: '--color-terrain-mountains',
  water: '--color-terrain-water',
}

export const ATLAS_TERRAIN_ORDER: readonly TerrainType[] = [
  'wasteland',
  'forest',
  'ruins',
  'hills',
  'mountains',
  'water',
]

/** Scale the backend applies to registry coordinates on the wire (0-100 → 0-160). */
export const WIRE_SCALE = 1.6

/** Registry coordinate (0-100) → wire/SVG coordinate (0-160). */
export function registryToWire(coord: number): number {
  return coord * WIRE_SCALE
}

/** Wire/SVG coordinate (0-160) → atlas tile (0..tiles). */
export function wireToTile(coord: number, tiles = ATLAS_TILES): number {
  const tile = Math.round((coord / WIRE_SCALE / 100) * tiles - 0.5)
  return Math.min(tiles - 1, Math.max(0, tile))
}

/** Wire/SVG coordinate (0-160) → registry coordinate (0-100). */
export function wireToRegistry(coord: number): number {
  return coord / WIRE_SCALE
}

/**
 * Wire coordinate (0-160) → atlas tile, the documented tile-center inverse.
 * Map wire coordinates are already scaled; never feed raw registry coords here.
 */
export function registryToTile(coord: number, tiles = ATLAS_TILES): number {
  return wireToTile(coord, tiles)
}

/**
 * Shared public anchors for the atlas world, from map wire coordinates. They are
 * global (not per-vault), so geography stays shared; the API returns them
 * scaled/rounded, so this is an anchoring input, not exact registry coordinates.
 */
export function anchorsFromVaultMarkers(
  markers: ReadonlyArray<{ name: string; coord_x: number; coord_y: number }>
): TerrainAnchor[] {
  return markers.map((marker, i) => ({
    id: `seed-vault-${i}`,
    name: marker.name,
    coord_x: wireToRegistry(marker.coord_x),
    coord_y: wireToRegistry(marker.coord_y),
    terrain: 'wasteland',
  }))
}

/**
 * Anchors from real player vault slots (wire coords), so a vault always sits on
 * passable land. Global placements, so geography stays shared across vaults.
 */
export function anchorsFromPlayerVaults(
  vaults: ReadonlyArray<{
    vault_id: string
    number: number
    coord_x: number
    coord_y: number
  }>
): TerrainAnchor[] {
  return vaults.map((vault) => ({
    id: `player-vault-${vault.vault_id}`,
    name: `Vault ${vault.number}`,
    coord_x: wireToRegistry(vault.coord_x),
    coord_y: wireToRegistry(vault.coord_y),
    terrain: 'wasteland',
  }))
}

/** Merge anchor sets, dropping duplicate ids so a world can be generated once. */
export function mergeAnchors(...groups: TerrainAnchor[][]): TerrainAnchor[] {
  const byId = new Map<string, TerrainAnchor>()
  for (const group of groups) {
    for (const anchor of group) byId.set(anchor.id, anchor)
  }
  return [...byId.values()]
}

const RELIEF_GAIN = 0.02
const RELIEF_MIN = 0.6
const RELIEF_MAX = 1.4

/**
 * Light from the north-west: slopes facing it brighten, the far sides darken (world v2's elevation bytes).
 * Ground rising to the east or south faces west or north, so the gradient reads east-minus-west, south-minus-north.
 */
export function shadeRelief(
  rgba: Uint8ClampedArray,
  elevation: number[],
  width: number,
  height: number
): void {
  const at = (x: number, y: number) =>
    elevation[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const facing = at(x + 1, y) - at(x - 1, y) + at(x, y + 1) - at(x, y - 1)
      const shade = Math.min(RELIEF_MAX, Math.max(RELIEF_MIN, 1 + facing * RELIEF_GAIN))
      const idx = (y * width + x) * 4
      for (let c = 0; c < 3; c++) rgba[idx + c] = rgba[idx + c] * shade
    }
  }
}

/**
 * A river course (backend ``river_courses``: already smoothed, meandering and joined) as a closed SVG path:
 * the left bank downstream, then the right bank back up, each half the point's width from the centreline.
 */
export function riverRibbon(points: [number, number][], widths: number[]): string {
  if (points.length < 2) return ''
  const left: string[] = []
  const right: string[] = []
  const fmt = (x: number, y: number) => `${+x.toFixed(3)},${+y.toFixed(3)}`
  points.forEach(([x, y], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)]
    const [bx, by] = points[Math.min(points.length - 1, i + 1)]
    const length = Math.hypot(bx - ax, by - ay) || 1
    const half = widths[i] / 2
    const nx = ((by - ay) / length) * half
    const ny = (-(bx - ax) / length) * half
    left.push(fmt(x + nx, y + ny))
    right.unshift(fmt(x - nx, y - ny))
  })
  return `M${left.join('L')}L${right.join('L')}Z`
}

export interface RiverCrossing {
  x: number
  y: number
  /** The road's heading through the crossing, in degrees. */
  angle: number
  /** The river's width where the road crosses it. */
  span: number
}

type Line = [number, number][]

/** Where segment a crosses segment b, as the fraction along each, or null. */
function crossing(a0: number[], a1: number[], b0: number[], b1: number[]): [number, number] | null {
  const [rx, ry] = [a1[0] - a0[0], a1[1] - a0[1]]
  const [sx, sy] = [b1[0] - b0[0], b1[1] - b0[1]]
  const denom = rx * sy - ry * sx
  if (!denom) return null
  const [qx, qy] = [b0[0] - a0[0], b0[1] - a0[1]]
  const t = (qx * sy - qy * sx) / denom
  const u = (qx * ry - qy * rx) / denom
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null
}

const bounds = (line: Line) => {
  const xs = line.map(([x]) => x)
  const ys = line.map(([, y]) => y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/**
 * Bridges for each road: every place its line crosses a river course, spanning the river's width there.
 * Crossings closer than `gap` along one road (a road skimming a meander) share the first bridge.
 */
export function riverCrossings(
  roads: Line[],
  rivers: { points: Line; widths: number[] }[],
  gap = 2
): RiverCrossing[][] {
  const courses = rivers.map((river) => ({ ...river, box: bounds(river.points) }))
  return roads.map((road) => {
    const [x0, y0, x1, y1] = bounds(road)
    const near = courses.filter(
      ({ box }) => box[0] <= x1 && box[2] >= x0 && box[1] <= y1 && box[3] >= y0
    )
    const found: RiverCrossing[] = []
    for (let i = 1; i < road.length; i++) {
      const [a0, a1] = [road[i - 1], road[i]]
      for (const { points, widths } of near) {
        for (let j = 1; j < points.length; j++) {
          const hit = crossing(a0, a1, points[j - 1], points[j])
          if (!hit) continue
          const [t, u] = hit
          const x = a0[0] + (a1[0] - a0[0]) * t
          const y = a0[1] + (a1[1] - a0[1]) * t
          if (found.some((bridge) => Math.hypot(bridge.x - x, bridge.y - y) < gap)) continue
          found.push({
            x,
            y,
            angle: (Math.atan2(a1[1] - a0[1], a1[0] - a0[0]) * 180) / Math.PI,
            span: widths[j - 1] + (widths[j] - widths[j - 1]) * u,
          })
        }
      }
    }
    return found
  })
}
