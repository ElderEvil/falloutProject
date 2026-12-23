import type { TerrainAtlas } from '../../terrain/contract'

export async function generate(
  seed: string,
  expansions: readonly string[] = []
): Promise<TerrainAtlas> {
  const query = new URLSearchParams([['seed', seed], ...expansions.map((step) => ['add', step])])
  const response = await fetch('/generate?' + query, {
    method: 'POST',
    headers: { 'X-World-Editor': '1' },
  })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}

// Large worlds exceed sessionStorage. The local generator caches each recipe on disk.
export function saveDraft(world: TerrainAtlas, scenery: TerrainAtlas['scenery']) {
  const { seed, expansions } = world
  const data = JSON.stringify({ ...world, scenery })
  return data.length < 4_000_000
    ? data
    : JSON.stringify({ seed, expansions, recipe: true, scenery })
}

export async function restoreDraft(raw: string, build = generate): Promise<TerrainAtlas> {
  const data = JSON.parse(raw)
  if (!data.recipe) return data
  return { ...(await build(data.seed, data.expansions)), scenery: data.scenery }
}
