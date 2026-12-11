#!/usr/bin/env node
/**
 * Build the local `fallout` Iconify collection used by the world map.
 *
 * The source markers are Fallout 4 map symbols, one 128×128 SVG per site type, with
 * `fill:currentColor` so the marker's glyph colour tints them like every other icon.
 * Their origin is a third-party asset pack, so it lives outside this repository:
 * point this script at that folder, regenerate, and commit only the JSON.
 *
 *   node scripts/build-map-icons.mjs /path/to/fallout-map-icons/fo4-currentcolor
 *
 * The backend's `data/places/place_groups.json` is the source of truth for which
 * group draws which glyph; this script only converts the files it names.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const OUT = 'src/core/icons/fallout-map.json'

/** Place-group key -> source marker name (see backend/app/data/places/place_groups.json). */
const GROUPS = {
  settlement: 'map_settlement',
  city: 'map_city',
  gas_station: 'map_redrocket',
  supermarket: 'map_goodneighbor',
  factory: 'map_factory',
  metro: 'map_mta',
  military: 'map_military',
  brotherhood_outpost: 'map_bos',
  research: 'map_institute',
  power: 'map_electricaltower',
  entertainment: 'map_drivein',
  landmark: 'map_monument',
  vault_tec: 'map_vault',
  ruin: 'map_ruinedbuilding',
  region: 'map_mountains',
  exclusion_zone: 'map_radiation',
  wasteland_site: 'map_junkyard',
  observation_facility: 'map_observatory',
  vertical_refuge: 'map_tower',
}

/** Reject markup Iconify's inline rendering cannot carry (or must not). */
const FORBIDDEN = /<(?:image|text|use|script|style|foreignObject)\b|\bhref=|url\(/i

const source = process.argv[2]
if (!source) {
  console.error('usage: node scripts/build-map-icons.mjs <fo4-currentcolor directory>')
  process.exit(1)
}

const icons = {}
for (const [group, name] of Object.entries(GROUPS)) {
  const svg = readFileSync(path.join(source, `${name}.svg`), 'utf8')
  // Keep only the artwork: the <svg> root carries a fixed size and XML namespaces that
  // Iconify supplies itself, and the single <g id="surface1"> wrapper is just a shell
  // (repeating its id across every marker is invalid markup once the icons share a DOM).
  const body = svg
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/^\s*<g[^>]*>/, '')
    .replace(/<\/g>\s*$/, '')
    .trim()
  if (!body || FORBIDDEN.test(body)) {
    throw new Error(`${name}: unsupported markup in icon body`)
  }
  // One icon per line keeps the diff reviewable; the bundler re-minifies it.
  icons[name] = { body }
}

const lines = Object.entries(icons).map(
  ([name, icon]) =>
    `    ${JSON.stringify(name)}: {\n      "body": ${JSON.stringify(icon.body)}\n    }`
)
writeFileSync(
  OUT,
  `{\n  "prefix": "fallout",\n  "width": 128,\n  "height": 128,\n  "icons": {\n${lines.join(',\n')}\n  }\n}\n`
)
console.log(`${OUT}: ${Object.keys(icons).length} icons from ${Object.keys(GROUPS).length} groups`)
