# Map

Wasteland map module. Displays a schematic SVG map of the wasteland with location markers (home vault, dweller origins, visited places, exploration discoveries) and seeded vault markers for future raid targets.

## Routes

- `/vault/:id/map` — MapView

## Key Files

- `views/MapView.vue` — main map view with SidePanel + polling, the filter command bar and actionable header counters
- `stores/map.ts` — map state management (locations, vault markers, polling)
- `services/mapService.ts` — API service layer for map endpoints
- `models/map.ts` — TypeScript type aliases for map schemas
- `components/WorldMap.vue` — inline SVG map with grid lines and markers, plus the on-map filter command bar above the pane
- `components/AtlasTerrain.vue` — renders terrain from the backend world snapshot
- `components/AtlasRoads.vue` — renders backend highway/country centerlines below fog,
  with zoom-aware detail. All road paint composites through one isolated opacity group
  with opaque strokes, so shared endpoints and crossings never stack alpha. Close zoom
  adds pre-war route shields instead of text labels; mid zoom adds highway dashes and
  deterministic region-name stencils. A faint survey graticule sits under the roads.
  No client generation or travel effects.
- `components/MapMarker.vue` — individual location/vault marker on the SVG
- `components/MarkerDetailModal.vue` — detail modal with dweller links

## Marker art

Site-type glyphs are the `fallout` icon collection (`core/icons/fallout-map.json`), registered
by `icons.ts` when this route mounts. That keeps ~53 kB of marker art in the map chunk instead
of the boot payload; `place_groups.json` in the backend catalogue names the glyph per archetype,
and `core/icons/server-icons.ts` is the allow-list both sides are tested against.

The artwork is a third-party Fallout 4 marker set, so the source SVGs are not committed.
Regenerate after changing the mapping in `scripts/build-map-icons.mjs`:

```bash
node scripts/build-map-icons.mjs /path/to/fallout-map-icons/fo4-currentcolor
```

Only flat `currentColor` path markup is accepted — no `<image>`, `href` or ids — because every
glyph is inlined into the marker's own `<svg>`, where ids must stay unique.
