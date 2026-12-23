import type { DetailKind } from '../../terrain/assets'
import { sceneryRadius as radius, palette, type Prop } from '../../terrain/assets'
import { sampleDataset } from '../sampleDataset'
import { terrainAtlas, voidBytes, waterBytes, worldSize } from '../terrainFixture'
import { buildDetailRouteFootprintData, footprintClearOfRoutes } from '../TerrainScene'

export const limit = 128
export const maxExpansions = 27
const expansion = /^-?\d{1,2},-?\d{1,2}(:[a-z-]+)?$/

export function parseProject(raw: string) {
  const data = JSON.parse(raw)
  const expansions: unknown[] = Array.isArray(data?.expansions) ? data.expansions : []
  const size = expansions.length && Number.isFinite(data.size) ? data.size : 100
  if (
    data?.version !== 1 ||
    typeof data.seed !== 'string' ||
    !/^[\w.-]{1,64}$/.test(data.seed) ||
    typeof data.checksum !== 'string' ||
    typeof data.placementChecksum !== 'string' ||
    !Array.isArray(data.scenery) ||
    data.scenery.length > limit ||
    !expansions.every((step) => typeof step === 'string' && expansion.test(step)) ||
    expansions.length > maxExpansions
  )
    throw Error('Choose a version 1 atlas world file.')
  const scenery: Prop[] = data.scenery.map((p: Prop) => {
    if (
      !p ||
      typeof p.kind !== 'string' ||
      !Object.hasOwn(palette, p.kind) ||
      ![p.x, p.y, p.rotation, p.scale].every(Number.isFinite) ||
      p.x < 0 ||
      p.x > size ||
      p.y < 0 ||
      p.y > size ||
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
    expansions: expansions.map(String),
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
    if (Math.min(x, y, worldSize - x, worldSize - y) < distance) return 'Outside map boundary'
    for (
      let iy = Math.floor(((y - distance) * height) / worldSize);
      iy <= Math.min(height - 1, Math.floor(((y + distance) * height) / worldSize));
      iy++
    )
      for (
        let ix = Math.floor(((x - distance) * width) / worldSize);
        ix <= Math.min(width - 1, Math.floor(((x + distance) * width) / worldSize));
        ix++
      )
        if (voidBytes?.[iy * width + ix]) return 'Outside map boundary'
        else if (waterBytes[iy * width + ix]) return 'Water inside footprint'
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

export async function generate(
  seed: string,
  expansions: readonly string[] = []
): Promise<typeof terrainAtlas> {
  const query = new URLSearchParams([['seed', seed], ...expansions.map((step) => ['add', step])])
  const response = await fetch('/generate?' + query, {
    method: 'POST',
    headers: { 'X-World-Editor': '1' },
  })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}

/** Every generated chunk plus a border, marking the empty spots that touch the map. */
export function chunkGrid(chunks: typeof terrainAtlas.chunks) {
  const atlas = Array.from({ length: 9 }, (_, i) => ({
    x: i % 3,
    y: Math.floor(i / 3),
    theme: null,
  }))
  const filled = new Map((chunks ?? atlas).map((chunk) => [`${chunk.x},${chunk.y}`, chunk]))
  const xs = [...filled.values()].map(({ x }) => x)
  const ys = [...filled.values()].map(({ y }) => y)
  const range = (values: number[]) => {
    const low = Math.min(...values) - 1
    return Array.from({ length: Math.max(...values) + 2 - low }, (_, i) => low + i)
  }
  return range(ys).map((y) =>
    range(xs).map((x) => {
      const chunk = filled.get(`${x},${y}`)
      const touches = [`${x - 1},${y}`, `${x + 1},${y}`, `${x},${y - 1}`, `${x},${y + 1}`]
      return {
        x,
        y,
        theme: chunk?.theme,
        filled: Boolean(chunk),
        open: !chunk && touches.some((key) => filled.has(key)),
      }
    })
  )
}
