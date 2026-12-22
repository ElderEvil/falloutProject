#!/usr/bin/env node
/**
 * Generate the offline Iconify subset from the icon names used in `src/`.
 *
 * Every icon in the app is named by a string literal (`icon="mdi:vault"`), so the used set is
 * fully static. That is what makes shipping icons offline practical: we emit only the glyphs
 * the app references instead of a whole collection (mdi alone carries 7,638 icons plus 6,363
 * aliases), and `Icon` then resolves from local data instead of `api.iconify.design`.
 *
 * Usage:
 *   node scripts/icon-subset.mjs           # rewrite src/core/icons/offline-icons.json
 *   node scripts/icon-subset.mjs --check   # fail if the checked-in subset is stale
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(FRONTEND, 'src')
export const OUT_FILE = join(SRC, 'core', 'icons', 'offline-icons.json')

/** Collections the app may reference; anything else in the source is not an icon name. */
export const COLLECTIONS = ['fa6-solid', 'game-icons', 'lucide', 'mdi']

const ICON_LITERAL = /['"]([a-z0-9-]+):([a-z0-9-]+)['"]/g

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|vue)$/.test(entry) ? [path] : []
  })
}

/** Every `prefix:name` literal in the tree, keyed by collection. */
export function collectUsedIcons() {
  const used = new Map(COLLECTIONS.map((prefix) => [prefix, new Set()]))
  for (const file of sourceFiles(SRC)) {
    for (const [, prefix, name] of readFileSync(file, 'utf8').matchAll(ICON_LITERAL)) {
      used.get(prefix)?.add(name)
    }
  }
  return used
}

function loadCollection(prefix) {
  const path = join(FRONTEND, 'node_modules', '@iconify-json', prefix, 'icons.json')
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * Build the subset: used glyphs only, plus the alias chain each one may point at.
 * Aliases have to travel with their parent or the glyph renders blank.
 */
export function buildIconSubset() {
  const used = collectUsedIcons()
  const subset = {}
  const missing = []

  for (const [prefix, names] of used) {
    if (names.size === 0) continue
    const collection = loadCollection(prefix)
    const icons = {}
    const aliases = {}

    const include = (name, seen = new Set()) => {
      if (seen.has(name)) return
      seen.add(name)
      const icon = collection.icons?.[name]
      if (icon) {
        icons[name] = icon
        return
      }
      const alias = collection.aliases?.[name]
      if (!alias) {
        missing.push(`${prefix}:${name}`)
        return
      }
      aliases[name] = alias
      if (alias.parent) include(alias.parent, seen)
    }

    for (const name of [...names].sort()) include(name)
    subset[prefix] = {
      ...(collection.width ? { width: collection.width } : {}),
      ...(collection.height ? { height: collection.height } : {}),
      icons,
      ...(Object.keys(aliases).length > 0 ? { aliases } : {}),
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Icon names used in src/ but missing from their collection:\n  ${missing.join('\n  ')}`
    )
  }
  return subset
}

export function serializeSubset(subset) {
  return `${JSON.stringify(subset, null, 2)}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const serialized = serializeSubset(buildIconSubset())
  if (process.argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(OUT_FILE, 'utf8')
    } catch {
      // Missing file counts as stale.
    }
    if (current !== serialized) {
      console.error('src/core/icons/offline-icons.json is stale — run: node scripts/icon-subset.mjs')
      process.exit(1)
    }
    console.log('Icon subset is up to date.')
  } else {
    mkdirSync(dirname(OUT_FILE), { recursive: true })
    writeFileSync(OUT_FILE, serialized)
    const counts = Object.entries(JSON.parse(serialized))
      .map(([prefix, data]) => `${prefix}: ${Object.keys(data.icons).length}`)
      .join(', ')
    console.log(`Wrote ${OUT_FILE} (${counts})`)
  }
}
