import { describe, expect, it } from 'vite-plus/test'
import {
  decodeExploredMask,
  isExploredTile,
  paddedFog,
  sameExploredMask,
} from '@/modules/map/utils/fog'

// The backend derives the mask (explored_mask in world_terrain.py, tested there); the map decodes it.
describe('atlas fog of war', () => {
  it('decodes the served row-major tiles', () => {
    const mask = decodeExploredMask('0110')
    expect(Array.from(mask)).toEqual([0, 1, 1, 0])
    expect(isExploredTile(mask, 1, 0, 2)).toBe(true)
    expect(isExploredTile(mask, 1, 1, 2)).toBe(false)
  })

  it('compares masks by tiles and length', () => {
    expect(sameExploredMask(decodeExploredMask('0110'), decodeExploredMask('0110'))).toBe(true)
    expect(sameExploredMask(decodeExploredMask('0110'), decodeExploredMask('0111'))).toBe(false)
    expect(sameExploredMask(decodeExploredMask('0110'), new Uint8Array(0))).toBe(false)
  })

  it('treats tiles off the grid as unexplored', () => {
    const mask = decodeExploredMask('1111')
    expect(isExploredTile(mask, -1, 0, 2)).toBe(false)
    expect(isExploredTile(mask, 2, 0, 2)).toBe(false)
  })

  it('pads the fog by copying only the edge cells outward, never into explored ground', () => {
    // 3x3, fog only in the top-left corner and the bottom row; the centre and the rest are explored.
    const explored = [0, 1, 1, 1, 1, 1, 0, 0, 0]
    const padded = paddedFog(explored, 3)

    const at = (x: number, y: number) => padded[y * 5 + x]
    // The original mask sits at (1, 1) unchanged: explored cells stay clear, fogged cells stay fogged.
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) expect(at(x + 1, y + 1)).toBe(explored[y * 3 + x] === 0)
    }
    // The padding repeats its nearest edge cell, corners included.
    expect([at(0, 0), at(1, 0), at(2, 0), at(4, 0)]).toEqual([true, true, false, false])
    expect([at(0, 4), at(2, 4), at(4, 4)]).toEqual([true, true, true])
    expect([at(0, 2), at(4, 2)]).toEqual([false, false])
  })
})
