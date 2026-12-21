import { expect, it } from 'vite-plus/test'
import * as contract from '@/modules/map/terrain/contract'
import * as fixture from '@/modules/map/dev/terrainFixture'

it('shares one decoded atlas across the contract and existing fixture imports', () => {
  expect(fixture.terrainAtlas).toBe(contract.terrainAtlas)
  expect(fixture.biomeCounts).toBe(contract.biomeCounts)
  expect(fixture.decodeBase64Bytes).toBe(contract.decodeBase64Bytes)
  expect(fixture.currentTerrain).toBe(contract.currentTerrain)

  const terrain = contract.currentTerrain()
  expect(terrain.elevation).toBe(fixture.elevationBytes)
  expect(terrain.water).toBe(fixture.waterBytes)
  expect(terrain.biome).toBe(fixture.biomeBytes)
})

it('uses the supplied terrain metadata while retaining the decoded fixture layers', () => {
  const ref = { ...contract.terrainAtlas, seaLevel: 0.25, biomes: ['test'] }
  const terrain = contract.currentTerrain(ref)
  expect(terrain.seaLevel).toBe(ref.seaLevel)
  expect(terrain.biomes).toBe(ref.biomes)
  expect(terrain.elevation).toBe(contract.elevationBytes)
  expect(terrain.water).toBe(contract.waterBytes)
  expect(terrain.biome).toBe(contract.biomeBytes)
})
