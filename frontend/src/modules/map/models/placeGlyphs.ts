/** Inked place pictograms (src/assets/map/icons, see its README): which glyph a place prints, tinted by family.
 *
 * Each SVG keeps its own ink and cream edge and leaves one accent as `currentColor`; the accent takes the
 * place's family colour (groupColors.ts), so the legend and the map agree. The image is a data URL built
 * from our own static files, so the marker needs no innerHTML.
 */

const GLYPHS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('@/assets/map/icons/*.svg', {
      eager: true,
      query: '?raw',
      import: 'default',
    })
  ).map(([path, svg]) => [path.slice(path.lastIndexOf('/') + 1, -4), svg])
)

/** Whole words in a bio place's name that pick a drawing, in priority order. */
const BIO_WORDS: readonly [string, string][] = [
  ['bridge', 'span'],
  ['relay', 'mast'],
  ['mill', 'rotor'],
  ['camp', 'tent'],
]
const BIO_FALLBACKS = ['cairn', 'slab', 'rubble'] as const
const UNGROUPED = 'wasteland_site'

/** FNV-1a over the name, so the same place always draws the same stone. */
function nameHash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

function bioGlyph(name: string): string {
  const words = name
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const hit = BIO_WORDS.find(([word]) => words.includes(word))
  if (hit) return hit[1]
  return words.length ? BIO_FALLBACKS[nameHash(words.join(' ')) % BIO_FALLBACKS.length] : UNGROUPED
}

/** The pictogram a place prints, or null to keep the plain icon (an unknown group). */
export function placeGlyphKey(
  type: string,
  groupKey: string | null | undefined,
  name: string
): string | null {
  if (type === 'home_vault') return 'home_vault'
  if (groupKey && groupKey !== UNGROUPED) return groupKey in GLYPHS ? groupKey : null
  return bioGlyph(name)
}

const resolved = new Map<string, string>()

/** `var(--token)` to its concrete colour: a data-URL image cannot read the page's custom properties. */
function concrete(color: string): string {
  const token = /^var\((--[\w-]+)\)$/.exec(color)?.[1]
  if (!token) return color
  if (!resolved.has(token)) {
    resolved.set(
      token,
      getComputedStyle(document.documentElement).getPropertyValue(token).trim() || 'currentColor'
    )
  }
  return resolved.get(token)!
}

const urls = new Map<string, string>()

/** A tinted data URL for a glyph, or null when there is no such drawing. */
export function placeGlyphSrc(key: string | null, accent: string): string | null {
  const svg = key ? GLYPHS[key] : undefined
  if (svg === undefined) return null
  const fill = concrete(accent)
  const cacheKey = `${key}|${fill}`
  if (!urls.has(cacheKey)) {
    urls.set(
      cacheKey,
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replaceAll('currentColor', fill))}`
    )
  }
  return urls.get(cacheKey)!
}
