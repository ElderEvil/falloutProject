import type { DetailKind } from '../../terrain/assets'
import { sceneryRadius as radius, palette, type Prop } from '../../terrain/assets'
import { sampleDataset } from '../sampleDataset'
import { terrainAtlas, waterBytes } from '../terrainFixture'
import { buildDetailRouteFootprintData, footprintClearOfRoutes } from '../TerrainScene'

export const limit = 128

export function parseProject(raw: string) {
  const data = JSON.parse(raw)
  if (
    data?.version !== 1 ||
    typeof data.seed !== 'string' ||
    !/^[\w.-]{1,64}$/.test(data.seed) ||
    typeof data.checksum !== 'string' ||
    typeof data.placementChecksum !== 'string' ||
    !Array.isArray(data.scenery) ||
    data.scenery.length > limit
  )
    throw Error('Choose a version 1 atlas world file.')
  const scenery: Prop[] = data.scenery.map((p: Prop) => {
    if (
      !p ||
      typeof p.kind !== 'string' ||
      !Object.hasOwn(palette, p.kind) ||
      ![p.x, p.y, p.rotation, p.scale].every(Number.isFinite) ||
      p.x < 0 ||
      p.x > 100 ||
      p.y < 0 ||
      p.y > 100 ||
      p.scale < 0.5 ||
      p.scale > 2 ||
      Math.abs(p.rotation) > Math.PI * 2
    )
      throw Error('Invalid asset or transform.')
    const { kind, x, y, rotation, scale } = p
    return { kind, x, y, rotation, scale }
  })
  return {
    seed: String(data.seed),
    checksum: String(data.checksum),
    placementChecksum: String(data.placementChecksum),
    scenery,
  }
}

type Site = { kind: DetailKind; x: number; y: number; scale: number }
export function createValidator(structures: Site[]) {
  const { corridors, zones } = buildDetailRouteFootprintData(sampleDataset)
  const { width, height } = terrainAtlas
  return (p: Prop, others: Prop[]) => {
    const { x, y, rotation, kind, scale } = p
    const distance = radius(p)
    if (Math.min(x, y, 100 - x, 100 - y) < distance) return 'Outside map boundary'
    for (
      let iy = Math.floor(((y - distance) * height) / 100);
      iy <= Math.min(height - 1, Math.floor(((y + distance) * height) / 100));
      iy++
    )
      for (
        let ix = Math.floor(((x - distance) * width) / 100);
        ix <= Math.min(width - 1, Math.floor(((x + distance) * width) / 100));
        ix++
      )
        if (waterBytes[iy * width + ix]) return 'Water inside footprint'
    if (!footprintClearOfRoutes(x, y, rotation, kind, scale, corridors, zones))
      return 'Road, rail or river crossing'
    if (terrainAtlas.places.some((site) => Math.hypot(x - site.x, y - site.y) < distance + 0.4))
      return 'Too close to a location'
    const overlaps = (site: Site) => Math.hypot(x - site.x, y - site.y) < distance + radius(site)
    if (structures.some(overlaps) || others.some((site) => site !== p && overlaps(site)))
      return 'Overlaps another structure'
    return ''
  }
}

export async function generate(seed: string): Promise<typeof terrainAtlas> {
  const response = await fetch('/generate?seed=' + encodeURIComponent(seed), {
    method: 'POST',
    headers: { 'X-World-Editor': '1' },
  })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
