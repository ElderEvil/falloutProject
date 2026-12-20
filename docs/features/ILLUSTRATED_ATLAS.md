# Illustrated Wasteland Atlas — region-first map proposal

> **Status:** design proposal + dev-only prototype (`/dev/illustrated-map`). No production
> map, snapshot, API, travel, fog or data contract has changed. This document is the contract
> to review before backend work starts.

Supersedes, if approved: [World Generation Contract](WORLD_GENERATION_CONTRACT.md),
[World generator v2](WORLD_GENERATION_V2.md) and [Map roads and railroads](MAP_ROADS_DESIGN.md).
It keeps the shared-world invariants and multiplayer surface in
[World Map](WORLD_MAP.md): one deterministic country shared by every vault, private per-vault
discovery and fog, async raids from snapshots, and no live shared-world simulation.

## Decision

Replace the simulated atlas with an **authored, illustrated regional map**.

The current map is generated from an 80×80 terrain grid: noise heightmap → hydrology →
biomes → road/rail pathfinding → painted/illustrated plate or procedural fallback → tile fog.
Every new visual tweak changes that pipeline or adds another vector/road layer on top of it.

The proposal treats geography as **editorial content**, not a simulation:

- **Regions** are hand-illustrated areas with a name, character, silhouette and lore. There is
  no elevation, moisture, biome, river-flow or slope simulation.
- **Routes** are an authored graph of trails between landmarks/regions. They exist for travel
  planning, storytelling and ink on the sheet; they are not procedurally generated roads.
- **Landmarks/places** are explicit points placed on the sheet. Authored seed places are
  placed directly; emergent places occupy reserved slots inside a region.
- **Fog of war** is **region-level**: a region is `charted`, `rumored` or `uncharted`, with the
  chart state derived server-side from the vault's home, known places and walked discovery
  routes. Trails inside charted regions show the walked route, not a 6,400-cell mask.
- The frontend keeps the proven map shell (pins, panels, popovers, modals, filters, zoom/pan,
  travel previews, raid arcs, collectibles) and renders a layered sheet: illustrated region
  plates → authored trail ink → region fog → live route/raid overlays → DOM/SVG markers.

**Prototype:** `/dev/illustrated-map` renders a six-region fixture with three chart scenarios,
seven site filters, selectable pins, region notes, trail preview, active party, incoming raid
and collectible progress. URL query keeps state: `?scenario=early|progress|unveiled`,
`?filter=<site kind>`, `?place=<marker or region-focus id>`. The prototype is dev-only and
contains no backend calls.

## Feature intake

| Question | Answer |
|---|---|
| What player action does this extend, and can existing code own it? | Reading the wasteland, choosing where to dispatch/raid, understanding what has been surveyed and what is rumoured. The existing map module owns markers, selection, panels, filters, travel preview, raids and collectibles; only the geography/fog/route-ink layer is replaced. |
| Can a catalog or configuration entry deliver it? | Mostly **yes**. The atlas is versioned catalog data (regions, routes, place slots, art) plus a validator — not a per-vault generator. New regions/landmarks should be data + art edits, not new code paths. |
| What existing behavior or maintenance work does it replace? | Retire generator v1/v2, `heightmap.py`, `road_generation.py`, terrain/road snapshot fields, `road_routes.py` terrain routing, `world_terrain.py` tile traversal, tile fog decoding/rendering, road/rail SVG layers, plate-guide/check workflow as it exists for simulated biomes. |
| What is the build cost? | Design + prototype (this branch) now. Later phases: authored atlas catalog + validator; backend atlas read/route/fog adaptation (~1–2k backend lines net of deleted generator code); frontend atlas renderer behind a flag (replacing ~1.5k lines of `AtlasTerrain`/`AtlasRoads`/`FogLayer`/`atlasProjection`, reusing `WorldMap`, markers, panels); targeted test rewrites, no changes to vault/combat/economy loops. |
| What should a playtest show? | Players can name and describe regions from the map alone; can tell charted from rumored/uncharted at a glance; find a place and see its route/time faster than today's map; route previews read as intentional journeys; fog reveals feel like discovery, not pixels; filters/panels/raids still work unchanged. |
| Who owns flags, and when does it change? | Maintainer owns `features.illustrated_atlas` (working name) and the atlas version/cutover. Old generator stays behind the flag until the new sheet passes a playtest; remove the old generator and flag after one clean release on the new atlas. |

## The sheet (player-facing model)

### Regions

Six regions is the prototype size; production can author 5–9. Each region has:

- a fixed id (data string, not a Python enum), display name, subtitle and short field note;
- a drawn silhouette/path in shared atlas coordinates, interior illustration and palette class;
- a focus point for naming/focusing, and neighbor relationships used for rumours;
- a status on a vault's sheet:

| Region state | What the player sees | Marker visibility |
|---|---|---|
| `charted` | Full illustration, region name, field note and routes; charted landmarks. | Places in the region follow existing known/unlocked/visibility rules; filters apply. |
| `rumored` | Sketch/ghost of the art, ink veil and hatch, name with “Rumored · sketch only”; lore is second-hand. | No landmarks yet; the region can be entered from the region list to read what is known. |
| `uncharted` | Dark ink wash + hatch; outline only; “Uncharted · survey pending”. | Nothing revealed. |

Derivation is server-side and pure per read, as tile fog is today:

- `charted`: home is in the region, or the vault knows/unlocks at least one location in it, or a
  discovery route has walked into it.
- `rumored`: adjacent to a charted region on the authored atlas graph and not yet charted.
- `uncharted`: otherwise.

A location's visibility remains gated by the existing discovery/unlock rules even inside a
charted region. Fog toggling (`fogDisabled` superuser/dev control) still shows everything for
review. No new persisted fog table is required: chart states are derived from the same
existing data that produced `explored_mask`, exposed as a per-region state map on the vault
map read.

### Landmarks, trails and travel

- **Place entity stays one thing.** `WorldLocation` (and the places registry) remains the
  single record for places, groups, descriptions, unlock state, loot and detail panels. It
  gains `region_id`, explicit `atlas_x`/`atlas_y` coordinates and an optional authored
  placement key. There are no duplicate "landmark" rows to keep in sync.
- **Authored coordinates replace hash coordinates.** Seed places carry authored positions;
  emergent names take the first free reserved slot in the appropriate region (chosen from the
  discovery context), never a hash-derived coordinate with collision nudges. Validation fails
  loudly if a place has no valid slot.
- **Route graph.** `AtlasRoute` records link endpoint ids (places or plain waypoints) with a
  drawn polyline and optional kind (`trail`, `track`, `supply line` — art/identity only, no
  simulated terrain cost). The graph is connected and validated. Base trail ink is drawn under
  fog, so routes are discovered as regions are charted.
- **Travel planner.** Dispatch/route preview walks the authored graph (shortest weighted
  path). Straight off-road legs use the same normalized 0–100 coordinate space for distance,
  with no water/mountain blockage simulation; ETA keeps the existing distance→hours dispatch
  formula so economies do not shift in the same change. Free-roam steering remains continuous
  in atlas space and writes trail points as today. Tollbooth stops and combat-zone placement
  attach to authored waypoint ids/route positions instead of generated road vertices (they
  remain feature-flagged; see open decisions).
- **Discovery trails** already persist real walked waypoints. Historic points stay valid in
  the same 0–100 coordinate space; new walks follow the atlas sheet. Existing discovery
  events, expedition routes and raid countdown logic do not need a new state machine.

### Overlays that stay

Markers and interaction stay on the DOM/SVG side of the map, matching today's accessibility
and test surface:

- home vault, discovered/visited/known places with icons, shapes, group colors and badges;
- other players' vaults, raidable/raid-inbound indicators, vault signals, combat zone and
  tollbooths where enabled;
- live explorers/parties, discovery trails, dispatch preview routes, active route animation;
- marker detail modal/popovers, list panel, jump/filter controls, legend, collectibles and
  unlock notices, deep links (`/vault/:id/map?place=<id>`).

The prototype shows the same silhouette of interaction on fixtures: pins are real buttons,
filter chips drive counts, selection updates the note sheet, preview/party/raid routes are
distinct inks, and the region list mirrors chart states. Zoom/pan and the full detail modal
are intentionally left to the production phase; the prototype's map is fixed-aspect.

## Data and API proposal

### Authored atlas catalog (backend-owned, versioned)

Checked-in data under a versioned atlas folder (for example
`backend/app/data/atlas/<version>/atlas.json`) plus art assets referenced by key. The catalog
is the single source of truth for the shared country:

```
AtlasVersion { version, checksum, title, regions[], routes[], place_slots[] }
AtlasRegion  { id, name, subtitle, lore, path, label{x,y}, neighbor_ids[], art_key }
AtlasRoute   { id, from_ref, to_ref, points[[x,y]...], kind }
PlaceSlot    { id, region_id, x, y, reserved_for? }
```

Coordinates stay in the existing **0–100 registry space**; the sheet scales to the canvas
(the prototype uses a 1600×1000 authored canvas and the same percentage positioning). Keeping
the coordinate space means marker payloads, travel distances, raid targets, trail history and
deep links need no unit migration.

`PlaceGroup` / place-group catalog stays as-is for icons, danger and site-type filters.
Regions are atlas geography, not a replacement for site archetypes.

### Replace the snapshot read

`WorldSnapshotRead` (`terrain[]`, `elevation[]`, `river_courses[]`, `rivers[]`, `roads{}`,
`slots[]`) is replaced by an `AtlasRead` (version, checksum, regions, routes, refs). The
backend still serves one shared read per atlas version; per-vault map reads include:

- `chart_states: Record<regionId, "charted" | "rumored" | "uncharted">`
- existing location/vault/player-vault/expedition/collectible payloads (same schemas)
- `trail_route_ids` if the frontend needs to highlight found routes; otherwise routes are
  simply under the region fog layer.

No terrain grid, explored mask, elevation bytes or road overlays ride the wire anymore.

### Validation (authoring guardrails)

An atlas check (CLI + tests) fails builds on: invalid/missing region art keys; region paths
crossing or falling outside the sheet; a place/waypoint outside its region; overlapping
landmark slots; a route referencing an unknown endpoint; disconnected route graph (every
place/region reachable from every other); duplicate region ids; a route polyline leaving the
sheet; missing labels/lore/focus keys. This replaces generator determinism and land-safe
checks with editorial guarantees. The same checksum keys art assets and test fixtures.

### Migration / cutover

Because the atlas changes positions, derivations and travel paths, it cuts over as a
versioned replacement, not a live in-place mutation:

1. Land catalog + validator + pure read/render code behind `features.illustrated_atlas`
   (default off). Old generator/snapshot/road code keeps working unchanged while off.
2. Author the live atlas sheet; map every existing registry place to `region_id` +
   coordinates via name-keyed import; seed new worlds from the same catalog.
3. When the flag flips: derive chart states for existing vaults, render the new sheet, route
   new dispatches/raids over the authored graph. Active runs keep their persisted route
   geometry/ETA until they finish; historic trail polylines remain valid in 0–100 space.
   Existing vault slots map to authored anchors. No user, dweller, inventory or vault data is
   deleted.
4. After one clean release, remove old generator modules, snapshot terrain/elevation/roads
   fields/tables, tile fog helpers and road/rail overlay components. Old docs move to
   `docs/archive/` once the active contract is updated.

## Impact inventory (for build planning)

Backend modules that read simulated terrain/roads/snapshots today:

- generation: `services/map/world_generation.py` (340 lines), `heightmap.py` (444),
  `road_generation.py` (638);
- terrain/road helpers: `utils/world_terrain.py`, `utils/road_routes.py`;
- snapshot: `models/world_snapshot.py`, `schemas/world_snapshot.py`,
  `crud/world_snapshot.py`, `services/world_snapshot_service.py`,
  `api/v1/endpoints/map.py`;
- map reads/discovery: `services/map/reads.py` (570), `discovery.py` (318),
  `bio_registration.py` (238);
- spatial consumers: `services/exploration_service.py` (route planning, roaming, tollbooths),
  `services/exploration/expedition.py`, `site_offers.py`, `envoy_service.py` proximity checks;
- CLI/plate tooling: `app/cli/backfills.py` world commands, `scripts/world_plate.py`, road/
  world backfill docs and worker tasks that read snapshots;
- tests: about 20 backend test files mention generation/roads/snapshots, plus spatial map/
  travel suites that will need atlas fixtures.

Frontend modules replaced or rewritten:

- `modules/map/components/AtlasTerrain.vue`, `AtlasRoads.vue`, `FogLayer.vue`,
  `utils/atlasProjection.ts`, `utils/fog.ts` tile mask, `stores/map.ts` worldSnapshot/explored
  fields → an `AtlasSheet` layer (art, region fog, routes) driven by atlas/chart payloads;
- `WorldMap.vue` filters/marker gating switch from explored tiles to chart states; zoom/pan,
  markers, panels, modals, `MapView`, tests stay;
- existing map tests touching terrain/roads/atlas projection (~10–15 files) are replaced by
  atlas validation/chart-state/route tests; the 35-file map suite mostly stays as-is.

No backend/economy mechanic changes are required for the map redesign itself.

## Art direction

- **Sheet language:** a recovered survey atlas — warm cream/ochre ink and engraved serif
  region names on a dark oilcloth/parchment ground, hand-inked region vignettes (pines,
  foundry stacks, marsh creeks, craters, chalk mesas, scaffold blocks), a neatline, survey
  ticks, fold creases, grain and a compass rose. The terminal's phosphor green is reserved
  for *live* things: home, selected region outline, route inks, markers and UI affordances.
- **Composition:** region silhouettes and vignettes are authored vector art; palette derives
  from existing theme tokens (`--color-terrain-*`, `--color-family-*`, surfaces, fog) so the
  sheet still follows FO3/FNV/FO4 themes. Region labels are serif display text inside the SVG
  (the one typographic departure inside the illustrated sheet); all UI chrome stays mono.
- **Layers (bottom → top):** paper/graticule → region plates + vignettes → base trail ink →
  region fog veils → region outlines/labels → live preview/party/raid inks → DOM marker pins
  → note sheet/sidebar. Fog veils and region plates cross-fade; route inks march; both honour
  `prefers-reduced-motion`.
- **Marker identity:** marker families keep existing colour tokens; home has a double-ring
  shield; explorers use a pulsing square to distinguish parties from places; raids carry a
  warning border and crossed-swords badge. Non-colour cues (shape, badge, label) carry status.
- **Prototype finding to review:** serif region titles on the dark sheet read as a recoverable
  physical map rather than a dashboard, while green pins stay instantly scannable. Painted
  WebP plates remain an alternative if hand-vector illustration is too costly; SVG keeps theme
  retinting and crisp zoom at small scale.

## Prototype scope and findings

Included on this branch:

- `/dev/illustrated-map` route registered under Screen fixtures, fixture-only data;
- six region illustrations, three chart scenarios, fog reveal cross-fades, region/label focus;
- 12 fixture markers across six families, real filter chips with counts, selectable pins,
  note sheet, region list synced to chart state, collectible progress;
- authored trail graph with shortest-path preview, active party route and incoming raid arc;
- mobile and reduced-motion CSS paths; no hardcoded colours or raw native controls (repo
  guards pass).

Not in the prototype: backend/persistence, authoring UI, zoom/pan, detail modal, real
filters/popovers, per-region markers from real data, custom fonts, painted plates.

**Sign-off wanted from the prototype before backend work:** region count/shape/names and art
density; serif labels vs all-mono; chart-state legibility (rumored vs uncharted); route inks
and marker pulse intensity; how much of the old marker detail UI should stay modal vs move
into the note sheet.

## Delivery order

1. **Design doc + dev prototype** — this branch. Iterate visuals with the maintainer.
2. **Lock atlas contract + authoring validator** — finalize region/route/slot schema, art-key
   convention, coordinate retention and validation script/tests; author the first full sheet.
3. **Backend atlas read model** — catalog load/versioning, atlas read endpoint replacing
   world snapshot fields, chart-state derivation, route-graph planner adapted into
   exploration/travel, behind the flag; update map/exploration tests with atlas fixtures.
4. **Frontend production sheet** — replace terrain/road/fog layers with the atlas renderer
   behind the flag; wire real markers, filters, panels, routes, popovers, modal; keep all
   existing map behaviors and a11y tests green; screenshot/visual regression in Playwright.
5. **Cutover and retire** — flip flag for playtest, migrate auth/place/test data, then remove
   old generator/roads/tile fog/plate tooling, archive superseded docs, update README and
   `WORLD_MAP_PLAN.md`.

## Open decisions (need sign-off)

1. **Art pipeline:** vector SVG authored in-repo (prototype direction) vs painted raster
   plates vs a hybrid (vector UI/region outlines + painted interiors). Who illustrates the
   first full sheet?
2. **Sheet size:** six regions as prototyped, or a specific region count/names per narrative
   needs? Should the sheet keep one compact continent cluster or cover more of the canvas?
3. **Coordinates:** keep the 0–100 registry space for compatibility (recommended) vs move to
   authored canvas units and migrate all marker payloads.
4. **Travel/routes:** route-graph travel everywhere vs graph with straight off-road fallback
   (recommended for roam); whether tollbooth stops and combat-zone placement survive on
   authored route waypoints now or are parked with the road feature flag.
5. **Fog granularity:** region-level chart states only (recommended; prototype) vs authored
   sub-region masks for partial reveal inside large regions.
6. **Marker detail UX:** keep the existing detail modal/popovers unchanged on top of the sheet
   (recommended) vs fold the prototype's note sheet into production.
7. **Historic trails:** keep legacy event trail points as-is in 0–100 space (recommended) vs
   re-route them to authored trails at cutover.
