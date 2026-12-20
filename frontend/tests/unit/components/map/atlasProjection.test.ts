import { describe, expect, it } from 'vite-plus/test'
import {
  ATLAS_TILES,
  MAP_UNITS,
  UNITS_PER_TILE,
  anchorsFromPlayerVaults,
  anchorsFromVaultMarkers,
  mergeAnchors,
  registryToTile,
  registryToWire,
  wireToTile,
  shadeRelief,
  riverRibbon,
  riverCrossings,
} from '@/modules/map/utils/atlasProjection'

describe('atlasProjection', () => {
  it('maps tiles into the 160-unit viewBox', () => {
    expect(MAP_UNITS).toBe(160)
    expect(ATLAS_TILES).toBe(80)
    expect(UNITS_PER_TILE).toBe(2)
  })

  it('converts registry → wire and wire → tile across the whole map', () => {
    expect(registryToWire(50)).toBe(80)
    // Wire coords are scaled 1.6x; the centre must stay the centre.
    expect(registryToTile(registryToWire(0))).toBe(0)
    expect(registryToTile(registryToWire(50))).toBe(40)
    expect(registryToTile(registryToWire(100))).toBe(79)
    expect(registryToTile(80)).toBe(40)
    expect(wireToTile(160)).toBe(79)
  })

  it('clamps out-of-range wire coords into the grid', () => {
    expect(registryToTile(-10)).toBe(0)
    expect(registryToTile(999)).toBe(79)
  })

  it('converts seeded vault signals to registry-space anchors', () => {
    const anchors = anchorsFromVaultMarkers([{ name: 'Vault 1', coord_x: 80, coord_y: 64 }])
    expect(anchors[0]?.coord_x).toBe(50)
    expect(anchors[0]?.coord_y).toBe(40)
    expect(anchors[0]?.terrain).toBe('wasteland')
  })

  it('converts player vault slots to registry-space anchors for preview use', () => {
    const player = anchorsFromPlayerVaults([
      { vault_id: 'v1', number: 121, coord_x: 108.3, coord_y: 85.5 },
    ])
    expect(player[0]?.id).toBe('player-vault-v1')
    expect(player[0]?.coord_x).toBeCloseTo(67.69, 1)
    const merged = mergeAnchors(
      anchorsFromVaultMarkers([{ name: 'S', coord_x: 80, coord_y: 80 }]),
      player,
      player
    )
    expect(merged).toHaveLength(2)
  })

  it('merges seeded and player anchors without dropping either set', () => {
    // Anchor-set composition only: this does not generate terrain and does not
    // prove occupancy-independence of the rendered world. Full terrain-stability
    // coverage belongs to the backend-owned generation contract (Python lane),
    // not to this interim TS presentation path.
    const before = anchorsFromVaultMarkers([{ name: 'S', coord_x: 80, coord_y: 80 }])
    const withPlayer = mergeAnchors(
      anchorsFromVaultMarkers([{ name: 'S', coord_x: 80, coord_y: 80 }]),
      anchorsFromPlayerVaults([{ vault_id: 'v1', number: 999, coord_x: 20, coord_y: 20 }])
    )
    expect(before).toHaveLength(1)
    expect(withPlayer).toHaveLength(2)
  })

  it('shades relief from elevation: flat land keeps its colour, slopes facing the north-west light brighten', () => {
    // 3x1 strip rising eastwards: the middle cell's slope faces west, towards the light, so it brightens.
    const rising = new Uint8ClampedArray(3 * 4).fill(100)
    shadeRelief(rising, [0, 50, 100], 3, 1)
    expect(rising[4]).toBeGreaterThan(100)
    expect(rising[7]).toBe(100)

    // 1x3 strip rising southwards: its slope faces north, towards the light, so it brightens too.
    const southward = new Uint8ClampedArray(3 * 4).fill(100)
    shadeRelief(southward, [0, 50, 100], 1, 3)
    expect(southward[4]).toBeGreaterThan(100)

    const falling = new Uint8ClampedArray(3 * 4).fill(100)
    shadeRelief(falling, [100, 50, 0], 3, 1)
    expect(falling[4]).toBeLessThan(100)

    const flat = new Uint8ClampedArray(3 * 4).fill(100)
    shadeRelief(flat, [40, 40, 40], 3, 1)
    expect([...flat]).toEqual(new Array(12).fill(100))
  })

  it('outlines a river course as a closed ribbon as wide as each point says', () => {
    const d = riverRibbon(
      [
        [0, 0],
        [10, 0],
      ],
      [2, 6]
    )
    // Left bank out (y - w/2), right bank back (y + w/2), closed.
    expect(d).toBe('M0,-1L10,-3L10,3L0,1Z')
    expect(riverRibbon([[1, 2]], [1])).toBe('')
  })

  it('bridges each river a road crosses, as wide as the river there, once per crossing', () => {
    const river = {
      points: [
        [5, -10],
        [5, 10],
      ] as [number, number][],
      widths: [2, 6],
    }
    const [straight, skimming, dry] = riverCrossings(
      [
        [
          [0, 0],
          [10, 0],
        ],
        // Crosses back and forth within the gap: one bridge.
        [
          [4, 5],
          [6, 5],
          [4, 5.5],
        ],
        [
          [20, 0],
          [30, 0],
        ],
      ],
      [river]
    )
    expect(straight).toEqual([{ x: 5, y: 0, angle: 0, span: 4 }])
    expect(skimming).toHaveLength(1)
    expect(dry).toEqual([])
  })
})
