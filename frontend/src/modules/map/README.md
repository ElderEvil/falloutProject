# Map

Wasteland map module. Displays a schematic SVG map of the wasteland with location markers (home vault, dweller origins, visited places, exploration discoveries) and seeded vault markers for future raid targets.

## Routes

- `/vault/:id/map` — MapView
- `/dev/terrain-atlas` — dev-only blueprint terrain / Three.js prototype; see
  [`docs/features/BLUEPRINT_TERRAIN_ATLAS.md`](../../../../docs/features/BLUEPRINT_TERRAIN_ATLAS.md)

## Key Files

- `terrain/contract.ts` — reusable terrain dataset schema + decoding, decoupled from game semantics
- `terrain/assets/` — reusable procedural geometry builders, painting helpers and detail asset registry
- `terrain/TerrainScene.ts` — Three.js renderer with per-scene terrain and reveal data
- `terrain/vaultTerrain.ts` — snapshot and vault map adapter for the renderer
- `dev/` — game-specific dev atlas fixtures/helpers and inspector prototype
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
