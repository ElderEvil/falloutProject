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

export function isExploredTile(
  mask: Uint8Array,
  x: number,
  y: number,
  tiles = ATLAS_TILES
): boolean {
  if (x < 0 || x >= tiles || y < 0 || y >= tiles) return false
  return mask[y * tiles + x] === 1
}
