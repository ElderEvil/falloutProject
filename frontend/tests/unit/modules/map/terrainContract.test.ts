import { expect, it } from 'vite-plus/test'
import { decodeTerrain } from '@/modules/map/terrain/contract'
import { currentTerrain, fixtureDataset, terrainAtlas } from '@/modules/map/dev/terrainFixture'

it('reuses the decoded fixture only for the fixture itself', () => {
  expect(currentTerrain().elevation).toBe(fixtureDataset.elevationBytes)
  const other = {
    ...terrainAtlas,
    width: 2,
    height: 2,
    elevation: 'AQIDBA==',
    water: 'AAAAAA==',
    biome: 'AAABAA==',
  }
  expect([...currentTerrain(other).elevation]).toEqual([1, 2, 3, 4])
  expect([...decodeTerrain(other).biomeBytes]).toEqual([0, 0, 1, 0])
  expect(() => decodeTerrain({ ...other, height: 3 })).toThrow(/grid/)
})
