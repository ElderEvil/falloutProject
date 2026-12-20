import { ATLAS_TILES } from './atlasProjection'

/**
 * Fog of war as the backend serves it with the vault map: one row-major string of
 * "1" (explored) and "0" tiles. The backend owns the derivation (`explored_mask` in
 * world_terrain.py) because routing reads the same mask. A presentation aid on the
 * map, not an authorization boundary.
 */
export function decodeExploredMask(encoded: string): Uint8Array {
  return Uint8Array.from(encoded, (tile) => (tile === '1' ? 1 : 0))
}

/** Whether two masks carry the same explored tiles, without allocating. */
export function sameExploredMask(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function isExploredTile(
  mask: Uint8Array,
  x: number,
  y: number,
  tiles = ATLAS_TILES
): boolean {
  if (x < 0 || x >= tiles || y < 0 || y >= tiles) return false
  return mask[y * tiles + x] === 1
}

/**
 * The fog mask padded by one cell on every side, row-major over (tiles + 2)²: each padding cell repeats its
 * nearest edge cell, so the blur fades at the map's border instead of into it. Inner cells are the mask itself,
 * so explored ground never gains fog.
 */
export function paddedFog(explored: ArrayLike<number>, tiles: number): boolean[] {
  const size = tiles + 2
  const clamp = (v: number) => Math.min(tiles - 1, Math.max(0, v - 1))
  return Array.from(
    { length: size * size },
    (_, i) => explored[clamp(Math.floor(i / size)) * tiles + clamp(i % size)] !== 1
  )
}
