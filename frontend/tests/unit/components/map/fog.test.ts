import { describe, expect, it } from 'vite-plus/test'
import { decodeExploredMask, isExploredTile } from '@/modules/map/utils/fog'

// The backend derives the mask (explored_mask in world_terrain.py, tested there); the map decodes it.
describe('atlas fog of war', () => {
  it('decodes the served row-major tiles', () => {
    const mask = decodeExploredMask('0110')
    expect(Array.from(mask)).toEqual([0, 1, 1, 0])
    expect(isExploredTile(mask, 1, 0, 2)).toBe(true)
    expect(isExploredTile(mask, 1, 1, 2)).toBe(false)
  })

  it('treats tiles off the grid as unexplored', () => {
    const mask = decodeExploredMask('1111')
    expect(isExploredTile(mask, -1, 0, 2)).toBe(false)
    expect(isExploredTile(mask, 2, 0, 2)).toBe(false)
  })
})
