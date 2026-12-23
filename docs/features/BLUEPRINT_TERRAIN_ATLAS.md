# Blueprint Terrain Atlas — realistic 3D terrain from pre-defined regions

The admin-only viewer at `/terrain-atlas` uses a bundled sample world. In production,
`/dev/terrain-atlas` is an alias with the same superuser requirement. The standalone editor
stays separate. Exploring the atlas leaves vault maps, discovery and travel state unchanged.

Supersedes, if approved: [World Generation Contract](WORLD_GENERATION_CONTRACT.md),
[World generator v2](WORLD_GENERATION_V2.md) and [Map roads and railroads](MAP_ROADS_DESIGN.md).
It keeps the shared-world invariants and multiplayer surface in [World Map](WORLD_MAP.md):
one deterministic country shared by every vault, private per-vault discovery/fog, async raids
from snapshots and no live shared-world simulation.

## Decision

The map is a **3D relief map** whose realistic geography is generated from **pre-defined
region blueprints**, not a flat drawn sheet and not the current categorical 80×80 tile atlas.

- **Region blueprints guide generation.** Authored region polygons carry elevation envelope,
  relief/mountain strength, moisture and temperature. Generator fields blend these across
  region borders, so regions read as coherent landscapes while terrain remains continuous.
- **Realistic physical layers.** A continuous heightfield is shaped with domain-warped fBm and
  ridged multifractal noise, then **hydraulically eroded**. Depression filling produces lakes
  and sea; D8 flow accumulation produces rivers; temperature/moisture/elevation/slope classify
  eight biomes. Generated roads and one rail line route over terrain cost (A\*), crossing water
  as bridges. There is **no** moisture/threshold-only biome rule and no chord-based road sketch.
- **3D view in Three.js.** A 3D terrain mesh with vertex-coloured biomes, normals/lit relief,
  water surfaces, river ribbons, road/rail ribbons, draped region boundaries, markers as DOM
  overlays and an orbit/pan/zoom camera. The prototype deliberately uses plain Three.js with a
  Vue shell + DOM overlays (not TresJS yet) so the renderer stays an imperative, testable scene
  module and markers/popovers keep their existing semantics.
- **Fog is local reveal, not whole regions.** Known places clear circular areas; walked/found
  road corridors clear strips through a Canvas reveal mask sampled by a terrain-draped fog
  shader. Unknown places stay hidden. No 6,400-cell explored grid or region-block fog.
- **All existing map behaviours remain required:** fog, markers/detail panels, travel/routes,
  raids/social markers, site filters and collectibles. The prototype shows the interaction
  silhouette (known places, filters, route preview, party marker, raid arc, collectible meter).

### Reference prototype reused

The maintainer's earlier 2D overworld lab (`proto/map-recovery`: `MapPrototypeView.vue`,
`atlasWorldgen.ts`, `DECISIONS.md`, reachable via the `OVERWORLD MAP GENERATOR` screenshot)
validated the dev-lab interaction model. This proposal keeps its best inspector ideas — live
layer toggles, terrain counts, validation report, hover terrain readout, route-cost A\* preview,
seed/stamp metadata, fog play-preview — while replacing its 2D generated tiles with the 3D
blueprint terrain pipeline. Its "biome blend is a rendering control" note maps to smooth
vertex-colour interpolation on the mesh; its shared visibility predicate remains the right
pattern for the production fog gate.

## Standalone world editor

From `frontend/`, run `pnpm run editor` and open <http://127.0.0.1:5187/>.
The editor runs on loopback with its own Vue entry and a local Vite handler. It needs
`uv` and the frontend dependencies. It uses the existing Python blueprint generator
without starting FastAPI, PostgreSQL or Redis.

- Choose a library asset and click clear ground. Green marks an available spot. Red
  indicates a conflict. Drag to orbit, right-drag to pan and scroll to zoom.
- Select an authored asset on the map or in the list to move, rotate, scale, focus
  or delete it. Up to 128 objects share the renderer’s existing asset registry.
  These are scenery. Placing a subway does not create a travel node or discovery.
- A new seed regenerates terrain, roads, rivers, locations and scatter. It keeps your
  scenery at the same coordinates. Resolve any highlighted collisions before exporting.
  Undo and redo apply within one terrain session.
- The current tab retains a draft across reloads. Use **Export world** before closing
  the tab or opening another project. The version 1 JSON contains the atlas fixture and
  a `scenery` array. Map coordinates run from 0 to 100 and rotation is in radians.
- **Open world** reconstructs the base from its seed if necessary, checks the terrain
  and placement checksums, then imports the authored layer. Keep the matching generator
  and blueprint with the project. Manually edited terrain arrays are ignored.
- To playtest a reviewed export in the game’s dev atlas, use it as
  `frontend/src/modules/map/dev/terrainAtlasFixture.json` and format it with
  `pnpm exec vp fmt src/modules/map/dev/terrainAtlasFixture.json` from `frontend/`.
  Keep your previous fixture if you want to revert. The editor never writes that file.
  The live multiplayer map and player saves are independent of these exports.

## Prototype

Run locally: `cd frontend && pnpm exec vp dev` then open `/dev/terrain-atlas`
(public dev route, fixture only, no login/backend state). URL state:
`?scenario=early|progress|unveiled`, `?filter=<site kind>`, `?place=<marker, party-1, or region-*>`.

To inspect the Blender landmarks, open `?scenario=unveiled&place=saltmarsh-ruin-01` and click
**Inspect in 3D** on the artwork. The atlas keeps the procedural meshes available while the
GLB loads and if loading fails. Both versions use the same placement and fog mask.

Edit [AtlasKit.blend](../../assets/terrain/AtlasKit.blend) in Blender 5.3. Each top-level
collection is one landmark. Keep its name and instance offset, and use one diffuse paint
color per mesh. The embedded exporter merges parts and bakes vertex colors in memory.
Run from the repository root after saving edits.

```sh
blender -b assets/terrain/AtlasKit.blend --python-exit-code 1 --python-text export.py
mv assets/terrain/atlas.glb frontend/src/modules/map/dev/landmarks/atlas.glb
cd frontend && pnpm run test:run tests/unit/modules/map/terrainAssets.test.ts
```

Files:

- `packages/terrain-atlas/src/terrain_atlas/generator.py` — pure, deterministic generator, with its number-heavy steps in `rust/`
  prototype (region raster/blend, noise, hydraulic erosion, priority-flood hydrology, D8 flow
  accumulation, river extraction, climate/biomes, anchor flattening, seeded place population,
  A\* roads/rail, checksum).
- `packages/terrain-atlas/src/terrain_atlas/data/prototype.json` — six authored region blueprints, eleven authored places
  (with roles), per-region role quotas/name pools and road/rail links for the prototype world.
- `scripts/export_terrain_prototype.py` — exports the generated fixture to
  `frontend/src/modules/map/dev/terrainAtlasFixture.json` (~639 KiB for 384×384, including base64
  elevation/water/biome layers, rivers, route segments/junctions/classes/corridors, bridge/tunnel
  spans, placement and network validation and metadata).
- `scripts/validate_terrain_prototype.py` — multi-seed validation runner: checks quotas,
  spacing/buildability, connectivity, network shape, starting discoveries and rival-distance
  heuristics for each seed; exits non-zero on failure. Defaults to 96² validation grids for fast
  sweeps (`--size 0` runs the full blueprint grid).
- `frontend/src/modules/map/terrain/contract.ts` — generic versioned terrain dataset
  interfaces, fixture import, base64 layer decoding and layer helpers (no game rules). Kept
  separate from game semantics so a renderer can consume another dataset later.
- `frontend/src/modules/map/terrain/assets/painting.ts` — painted-primitive helpers shared by
  all procedural geometry collections.
- `frontend/src/modules/map/terrain/assets/primitives.ts` — reusable procedural geometry
  builders for settlement/vault/roadside kit primitives (houses, shacks, towers, industrial
  props, vegetation, wrecks, signs, checkpoints) including the flush ground-level horizontal
  vault hatch.
- `frontend/src/modules/map/terrain/assets/story.ts` — original atomic-age roadside geometry
  builders (finned streamline diner, double-faced optimistic billboard, bulbous bubble-canopy
  car wreck, ruined ranch-house suburban block, red rocket truck stop).
- `frontend/src/modules/map/terrain/assets/settlement.ts` — original post-war settlement life
  geometry builders (corrugated scrap-wall segment, brahmin pen with two-headed stock, irrigated
  Divide farm plot with scarecrow, salvage yard with A-frame hoist, container/gantry freight
  depot).
- `frontend/src/modules/map/terrain/assets/fallout.ts` — nuclear-aftermath geometry builders
  (ash pile with charred beams and glassy shards, luminous toxic runoff pool with tipped barrel).
- `frontend/src/modules/map/terrain/assets/index.ts` — declarative detail asset registry:
  kinds, builders, conservative footprint metadata, categories and material/shadow/emissive
  profiles.
- `frontend/src/modules/map/dev/TerrainScene.ts` — Three.js scene runtime (terrain, water,
  rivers, roads, rails, region lines, fog shader, route preview, raid arc, orbit controls,
  raycast hover, marker projection, seeded placement and fog-culled instanced rendering).
- `frontend/src/modules/map/dev/RealisticTerrainPreview.vue` + `terrainFixture.ts` — dev view and
  game-specific fixture helpers; `terrainFixture.ts` keeps scenario, place-threat, travel and
  fog semantics while re-exporting the reusable dataset contract from `terrain/contract.ts`.
  Registered in `router/devRoutes.ts`.

The scene is independent of any one world. `map/terrain/contract.ts` defines `TerrainDataset`
(terrain layers, places, routes, hazards, territories, landmark sites, swamp and caravan loops) and
`TerrainScene` draws whatever dataset it receives. `map/dev/sampleDataset.ts` supplies the bundled
sample world. To show another world, build a `TerrainDataset` for it; the scene needs no changes.
Some scenery placement still looks for the sample world's region and place ids (farms, freight
depots, militia posts, the raid arc) and is skipped in worlds without them.

Worlds can grow past the 100×100 atlas in chunks (`terrain_atlas/chunks.py`, see the package README). The
export then carries `size`, `origin`, `chunks` and `expansions`; cells no chunk covers are left undrawn. This
is generator, scene and editor tooling only: the game, its map API and saved vaults do not use it yet.

### Blender asset spike (evaluated, not adopted yet)

A headless Blender 5.3.0 (Flatpak) spike generated five optional low-poly GLBs using one mesh, one
material, vertex colors (`COLOR_0`) and no textures: vault entrance (1,248 tris / ~80 KB), horizontal
ground vault hatch (572 tris / ~38 KB), Red Rocket truck stop (764 tris / ~52 KB), finned diner
(1,304 tris / ~86 KB) and ruined ranch house (872 tris / ~62 KB) — 4,760 tris / ~317 KB total.
Three.js `GLTFLoader` loaded and instanced all five with ground-centered pivots matching the atlas
unit scale. Visual comparison kept the enriched diner, vault entrance/hatch and Red Rocket as strong
candidates for an optional close-up hero-asset tier; the procedural kit remains better for repeated
neighborhood ranches (the detailed ranch alone is about the cost of the existing three-house block
at 864 tris). Spike artifacts (build script, `.blend`, `.glb`, renders, stats and report) live outside
the repository; Blender stays offline authoring with no CI dependency. Runtime remains fully
procedural until an optional glTF override loader and mobile performance measurements are added.

### Current prototype output (seed `wasteland-blueprint-v1`, 384×384)

- 6 regions / 48 places: 11 authored anchors plus 37 generated destinations (6 vaults, 3 major
  towns, 9 minor settlements, 5 industrial sites, 4 signals, 13 ruins, 8 caches), all on dry ground;
  25 inhabited places all road-connected. Route network: 35 logical road links (9 authored legacy
  roads, 9 corridor links from H-1/H-3/R-5, 2 loops, 12 connectors, 3 secondary connectors) with
  class split highway 7 / regional 14 / local 14, plus 2 vault trails; split into 67 rendered
  segments across 24 junctions, and 1 rail line; unique non-trail road length 479.63 units with 4
  short junction edges and 13 sub-unit segments. Required corridors are continuous; Tidewater →
  Bazaar is 54.57 units, Clinic → Ashen 43.0, Divide settlements 7.6, southern Divide → Coyote
  Wash 13.4; major towns connect without Vault 42. 70 rivers (1,623 points), 138,306 land cells /
  9,150 water cells (6.2% water), elevation range 0.196–0.835. Terrain checksum
  `a46b7db6a7bfd2e7d1db1191`, placement/route checksum `80768b723a12e618aab8d2cc`.
- Biomes by region: Juniper Highlands = forest/alpine/grassland; Rust Valley = grassland/forest;
  Saltmarsh Coast = marsh; Ashen Flats = badlands/scrub/shore; The Divide = grassland/forest/marsh;
  The Stackyards = scrub/grassland/forest.
- Pure-Python generation takes ~15 s at 384². Deterministic checksum covers elevation, water and
  biome layers; placement/route checksum covers the populated places and route geometry. Tests
  (`packages/terrain-atlas/tests/test_generator.py`) cover determinism, seed sensitivity,
  blueprint relief shaping, hydrology, dry place/route endpoints, missing-region failure, erosion
  bounds, bridge/tunnel span extraction and merging, inland-lake capping, road switchbacks,
  rail straightening/grade/water constraints, population quotas, spacing/validity, playtest
  balance and multi-seed invariants; frontend fixture helpers have a unit suite.
- Visual/interaction pass after Codex review: corrected terrain slope units (biome colours were
  being washed into rock), completed river mask before head detection and landed tributaries on
  trunks/lakes, raised resolution to 384² with resolution-independent noise, low-frequency ridge
  warp and quieter plains; shared-vertex water mesh with depth colour; directional shadows + vertex
  ambient occlusion + wet shore band; blue-gray cloud fog with hover suppressed over unrevealed
  cells; label collision culling and raised selected/home anchors; compact inspector layout with
  fog/camera controls moved onto the map so the terrain fits the 1280×800 first frame.
- Detail pass: instanced conifer trees, shrubs, boulders and settlement/industry/vault building
  clusters (reveal-masked so structures never poke through fog); river bank ribbons; generated
  bridge decks + parapets where roads cross water; rail sleepers under twin steel rails; animated
  water shader (ripples, fresnel, specular glints, shoreline foam); terrain fragment shader with
  micro-grain, slope rock strata and an optional contour layer; Details and Contours layer toggles.
- Road grounding pass: road and rail routes are densified to 0.28 map units and drape both ribbon
  edges onto terrain (no vertical smoothing), so they follow ground instead of spanning air;
  crossing detection covers lake/sea cells *and* river polylines, and every crossing becomes a
  bridged piece (generator records bridge spans; frontend also verifies against rendered water and
  river geometry). Bridge pieces use an arched deck, casing, parapets, abutments/piers down to
  terrain, with road/rail continuing across the deck. The prototype route `relay → tidewater`
  carries one long coastal bridge span; rail pieces follow the same ground/bridge split. Casing and
  pavement/rail ribbons share one reference cross-section, so narrower top ribbons interpolate from
  the wider bed edges instead of intersecting it on slopes.
- Mountain & rail pass: Sawmill Camp sits high in Juniper alpine; terrain at or above elevation
  0.70 is a tunnel cell. A\* prices tunnel boring, routes export contiguous tunnel spans (with
  abutments), and the frontend splits every route into land/bridge/tunnel pieces. Tunnel pieces
  drop the surface ribbon and get concrete portal frames with a recessed dark opening, wing walls
  and weathered hazard-stripe lintels; route previews skip tunnel spans. Steep road climbs
  (grade > 0.015) expand into compact Z-shaped switchbacks validated to stay dry; rails use greedy
  line-of-sight shortcutting with a 4% grade cap and water avoidance, keeping the line visibly
  straighter. Vegetation scatter excludes roads, rails, bridge banks and portal mouths; reset
  cameras fit the terrain bounds with margin.
- Playability / water pass: priority-flood filled every closed basin to its spill saddle, leaving
  23.6% of the map under inland lakes and sea. Blueprint sea level drops to 0.25, inland lakes are
  capped at 0.6% of the grid (keeping their lowest basin core), and tiny isolated ponds below
  0.03% are dropped while border-connected sea is untouched; water is now 6.2% of the map with a
  coastal bay and a few smaller lakes. Bridge/tunnel spans are traced from the final simplified
  route polyline rather than only the raw A\* cell path, so RDP corners or switchbacks that clip
  a river/shoreline are exported and bridged; tunnel spans separated by a short dip are merged.
- M1 population pass: the 11 authored anchors stay protected; each region carries role quotas and
  curated name pools (Juniper 7, Rust 9, Saltmarsh 5, Ashen 7, Divide 10, Stackyards 10 = 48).
  Generated sites (37) are picked deterministically from terrain suitability — slope limits,
  water/route/rock/centrality/prominence scoring, weighted per role — then validated against peer
  spacing, vault isolation, dry non-river non-tunnel cells, region membership and slope caps.
  Vaults are home, two rivals, one neutral and two abandoned; generated caches are placed after
  routes within 0.5–14 units of a road. The fixture ships a population validation report (quotas
  met, 0 spacing violations, 0 invalid, 25/25 connected). Early/progress fog scenarios include the
  nearest generated discoveries around Vault 42; the inspector surfaces population, quota,
  connectivity and constraint checks.
- M2 network pass: road planning builds mandatory authored links first, then a terrain-cost MST
  over the three major towns (Bazaar, Rivet Junction, Chalkwater), alternative loop links for
  remaining major-town pairs and regional hubs (Clinic, Tidewater), and connector links from
  generated inhabited sites to the cheapest of their nearest weighted hubs. A* discounts existing
  road-corridor cells so later routes share trunks; two concealed trails serve the abandoned
  vaults. Planned paths are decomposed at shared cells and place cells into a real graph of 16
  junctions + place nodes, exported as 51 route segments with corridor-shared geometry drawn once.
  The preview uses the same graph, so intersections and shared trunks route correctly; logical link
  count stays at 30 (target 24–32) with 3 loops and 2 trails.
- M3 read pass: marker hierarchy follows camera distance (country overview ≥125, regional 75–124,
  local <75) with an on-map tier label. Overview shows home, major towns, non-abandoned vaults,
  landmark ruins and the selected/party pins; regional adds minor settlements, industry, signals,
  ruins and abandoned vaults; local adds caches. Nearby pins collapse into count cluster badges
  (greedy screen-space grouping, protected home/selected/party stay individual); clicking a
  cluster focuses the camera on its centroid via `focusOn` and reveals the local tier. Region labels
  cull against visible pins and clusters. The partially-charted scenario is route-distance based
  (near-home network ≤60 travel units plus at least one site per region = 24/48 known), and fog
  corridor reveal traverses the place/junction graph between known places instead of filtering by
  raw segment endpoints.
- M4 inhabit pass: details now come from a reusable instanced structure kit keyed by place role,
  with cleared footprints around every site. Home/threat vaults get concrete portal frames, blast doors and
  approach slabs while quieter abandoned/serviced vaults use a laid-flat horizontal vault
  hatch (hinge oriented away from the approach trail, rotated footprint nudged clear of rivers
  and water, with a short worn-earth access spur drawn from the trail to offset hatches such as
  Buried Silo); major towns get houses, shacks, water tower, radio mast, warehouse and fence
  segments around the perimeter; minor settlements get shacks, farmhouse, water tower, storage tank
  and fences; industry gets warehouses, smokestacks, tanks and wrecks; signals get lattice masts and
  service huts; ruins get broken foundations/walls plus burnt vehicles; caches get crate/barrel
  stashes. Wasteland scatter adds dead trees across biomes and burned-out wrecks along roads,
  layered under the same fog reveal mask and Details toggle.
- M5 prove pass: added a multi-seed validation runner and playtest validation fields to the
  population report (`earlyDiscoveries` = 7 places within 15 travel units using road distance or
  straight-line fallback, `rivalCount` = 2 rival vaults, `nearestRivalDistance` = 17.7). Three
  reference seeds pass at 96² in ~0.95 s each with quotas met, 0 spacing/invalid violations, 25/25
  inhabited connected, nearest rival >15 units and eastern corridor ≤75 units. The **Partly
  charted** scenario covers all six regions (24/48 known); **Early survey** has at least three
  discoveries inside 15 units. Reference 384² generation remains ≈17 s with instanced detail kits,
  baked shadows, fog-culled detail updates and baked reveal masks; the validation script exits
  non-zero on any invariant failure.
- M6a road hierarchy slice: `prototype.json` gained `road_corridors` H-1 (Slagworks → Rivet
  Junction → Chalkwater → Bazaar) and H-3 (Tidewater → Shipbreaker Yard → Stackyard Freight Depot →
  Bazaar). Paths now carry `road_class` (highway/regional/local/trail) and corridor membership;
  A* uses class slope/water/corridor weights with an admissible heuristic scaled by the minimum
  corridor multiplier, and non-home routes pay an avoidance penalty around Vault 42. Shared graph
  segments take the highest class precedence and merge corridor IDs. Rendering uses class-specific
  widths/surfaces: highways are dark charcoal asphalt with a faded yellow centerline, regional
  roads grey asphalt, local roads packed ochre dirt, trails narrow muted tracks; the legend and
  inspector show all four classes. Tests cover the eastern corridor distance, major-town
  connectivity with Vault 42 removed and shared-segment highway precedence.
- M7a western/southern roads pass: added required regional corridor R-5 (Clinic → Ashen settlement
  → Divide settlement 01 → Coyote Wash); fixed duplicate/fixed-intent resolution before A* and
  made required corridor failures raise with corridor ID + waypoint pair. Added a bounded
  secondary connector pass on the split graph (nearby settlement/industry/signal pairs, detour
  ratio ≥1.4, ≥25% route improvement, ≤85% corridor overlap, max 5 accepted; 3 accepted on the
  reference seed), target-aware local/regional connector classes, and trail tunnel avoidance.
  Conservative junction cleanup merges nearby same-class junction-only edges (<0.75 units) while
  protecting named places/class transitions/bridge and tunnel touches, dedupes and recomputes
  spans/lengths. Network statistics now report road length by class, unique road length, short
  segments/junction edges, required corridor connectivity/distances and maximum settlement detour
  (1.98 reference). Validation enforces corridor-tagged continuity and uses road-only major-town
  connectivity.
- M7b roadside & junction polish: class-specific road meshes now sit in per-class groups, so
  local roads and trails hide at country overview and remain visible once zoomed in; region
  boundary ribbons fade to 10% opacity in local view. Road intersections receive terrain-draped
  radial junction pads colored by the highest incident road class, covering overlapping pavement
  edges and centerline crossings. Corridor shields (H-1/H-3 highways, R-5 regional) appear as DOM
  overlays at regional/local zoom and cull against nearby marker clusters. Roadside scatter gains
  instanced ruined service stations with nearby wreck clusters, highway signs, lattice pylons
  along highways, and checkpoint booths/barriers near major-town approaches.
- M8 travel semantics pass: route planning now returns a full route plan with class-weighted
  travel cost (highway ×0.75, regional ×1.0, local ×1.25, trail ×1.65), ETA, distance, ordered
  traversal-aware segments, road-class length mix, bridge/tunnel counts, cumulative hazard
  exposure, travel-time-weighted average danger and danger label. Danger combines class exposure
  with deterministic fixture-only hazard fields around Glasslight Crater, industrial sites, rival
  vaults and badlands/marsh biomes; an optional danger weight minimizes travel cost plus cumulative
  exposure, producing a safer alternative path when it reduces risk within 1.6× travel cost.
  Selected-place notes show fastest route, safer alternative, road mix and crossings; the sidebar
  adds three playtest presets (First expedition, Dangerous crossing, Rival territory).
- M8.1 correctness pass: `revealedRoutes` now decomposes the eligible graph into biconnected
  blocks and reveals a block only when at least two distinct access vertices reach known places
  (unknown place nodes blocked), so junction-only loops never leak fog; reverse traversal metadata
  reports swapped `from`/`to` endpoints and adjacent segments chain cleanly. Corridor shields gate
  on the Roads layer and on fog reveal, and local/trail bridge decks, piers, abutments, rails and
  tunnel portals live under their road-class groups so overview zoom hides them with their roads.
  Route danger is consistently time-weighted average hazard rate with cumulative exposure kept
  separate. Travel playtests establish a valid discovery state, protect and label the off-road
  Survey Cache 08 waypoint (plus its offset and return leg), offer a Fastest/Safer route toggle
  that swaps the preview geometry, road mix and crossings, and show destination threat separately
  from road exposure; launching a playtest resets an incompatible site filter so its destination
  and waypoint stay visible. Selected marker labels outrank overlapping region labels.
- M9a pre-war world storytelling pass: settlement structure kits validate rotated, scaled
  footprints against densified road/rail corridors (real class widths) plus bridge/portal
  clearance zones instead of the endpoint road-mask disk; corner cells also check water/slope.
  M4/M7b houses, shacks, water towers, warehouses, chimneys, tanks, fences, ruins and all four
  signal masts spawn around places again, with overlapping candidates rejected (M9b's coverage
  pass below expands these further). A separate seeded roadside story pass reuses M7b service
  stations, highway signs, lattice pylons and wreck clusters while adding original 1950s
  retrofuturist silhouettes: three finned streamline diners on major-town highway/regional
  approaches (cream body, aqua butterfly roof, tail fin, starburst pylon), six faded
  double-faced optimistic billboards (sunburst, atom orbit, rocket skyline, rust tears), twelve
  bulbous bubble-canopy car wrecks along highway/regional shoulders plus station aprons, and
  three ruined suburban ranch blocks (Bazaar/Rivet approaches plus a Cedar Pass outlying block)
  with pastel roofs, carport, TV antenna, cul-de-sac crescent and roofless foundation stub, plus
  one hero Red Rocket truck stop (cream station, red canopy, twin pumps, taller rocket pylon and
  short gravel driveway) on a highway/regional corridor using an independent seed so earlier
  scatter stays stable.
  Three service stations and four lattice pylons are seeded along highway/regional corridors
  using the existing M7b assets. Hero footprints clear natural scatter and validate scaled
  rotated extents against roads, pins, water and slopes so sightlines remain readable; all
  remain fog-masked and gated by the Details layer. Deterministic scatter regression tests
  cover rotated/scaled footprint rejection, portal zones, mast spawn and corridor clearance.
  Visual acceptance was rechecked with labels, markers and terminal UI hidden at overview and
  local close-ups.
- M9b post-war settlement life pass: expanded coverage pass guarantees per-role kit minimums
  (major towns >=4 houses, >=2 shacks, 1 water tower; minor settlements >=3 shacks, house,
  water tower, tank; industry >=2 warehouses, 2 chimneys, 2 tanks; signals mast+house; ruins 2
  ruins+wreck; cache stash) over a 1-5.2 unit search radius. Reference seed now carries 25
  houses, 34 shacks, 12 water towers, 10 warehouses, 10 chimneys, 18 tanks, 35 ruins, 30 wrecks,
  14 fence pieces and 4 signal masts. Distinct seeded surroundings: 36 corrugated scrap-wall
  segments form broken fortified rings around major towns and minor settlements (respecting road
  gates and sightlines); 6 brahmin pens sit around rural Divide / Juniper / Saltmarsh / Ashen
  settlements; 3 irrigated crop plots with scarecrow hug Divide riverbanks just outside the
  river-bank clearance; 5 salvage yards and 4 container/gantry freight depots occupy Stackyards
  and Rust Valley industrial/settlement edges. All use instanced detail meshes under the
  Details/fog masks, add no interactive pins, validate rotated/scaled footprints against road,
  rail, bridge/tunnel-portal and river corridors (river ribbon half-width + 0.18 bank margin),
  and a global exact rotated-footprint pass clears trees/bushes/rocks/dead trees inside every
  placed structure/story footprint (including suburban corners). Deterministic scatter tests
  assert minimum coverage, actual bridge/portal-zone clearance, dry-land river clearance,
  riverbank farm placement, zero vegetation inside footprints, and seeded placement counts;
  visual acceptance rechecked clean vs overlays at overview and local close-ups.
- M10 nuclear aftermath pass: exported deterministic `HAZARD_ZONES` (Glasslight Crater blast
  radius 18/strength 0.9, 5 industrial runoff sites radius 9/0.5, 2 rival vaults radius 7/0.35)
  plus `environmentalHazardAt`/`contaminationAt` (adds badlands/marsh baseline 0.1) are now the
  single shared field for terrain/water/vegetation visuals and `routeDanger` travel exposure.
  Terrain vertex colors add localized ash/scorch halos, concentric blast rings and a glassy
  trinitite core at Glasslight Crater while leaving healthy green valleys and snowy peaks clean.
  Water vertices carry `aContamination` into the shader for sickly green/turquoise toxic water,
  scum flecks and glow near industrial runoff; river ribbon vertices are tinted where they pass
  near hazard zones (proximity-based dispatch, not simulated flow). 49 seeded ash piles and 15
  toxic runoff pools sit around hazard sites (clear of
  roads, rails, portals, rivers, structures and story landmarks, clearing natural scatter
  beneath them). Living trees in high contamination (>0.24) convert to dead trees, bushes
  (>0.34) drop out, and extra charred snags spawn around hazard zones, while the clinic valley
  and highest snowy peak remain hazard-free for contrast. Visual acceptance checked clean vs
  overlays at overview and local close-ups.

### Prototype controls shown

- Fog scenario bar (Early survey / Partly charted / Fully charted) updates local reveal texture,
  known markers, road-corridor reveal and party/raid visibility. Partly charted shows 24 of 48
  known places connected by the road graph; Early survey shows 5 around Vault 42.
- Semantic zoom: Country overview / Regional view / Local view label in the camera controls; pins
  appear in priority tiers and nearby hidden sites collapse into clickable count clusters that zoom
  into their area. Protected home, selected place, party and active raid markers stay visible.
  Local roads/trails hide in country overview, corridor shields appear from regional view, and
  region boundaries fade in local view.
- Inspector validation also reports starting finds within 15 travel units and rival vaults
  (count + nearest distance) alongside quotas, connectivity, spacing, invalid placements and
  network shape.
- Selected-place route summaries show distance, class-weighted ETA, travel-time-weighted danger,
  road mix, bridge/tunnel crossings, destination threat and a safer alternative with a
  Fastest/Safer toggle that updates the highlighted route. Travel playtest buttons establish the
  required known set and switch between First expedition (Vault 42 → Chalkwater, off-road Survey
  Cache 08 waypoint, return leg), Dangerous crossing (Vault 42 → Clinic) and Rival territory
  (Vault 42 → Vault 12).
- Layer toggles: Fog, Regions, Rivers, Roads, Rails, Details, Contours; camera Reset view / Top view.
- Route legend distinguishes Highway, Regional, Local and Trail; the inspector reports road class
  totals, corridor links, junctions, unique road length, short junction links, secondary connector
  count and the Tidewater → Bazaar eastern corridor length.
- Details layer shows role-specific settlement/industry/vault/ruin kits (including flush horizontal
  vault hatches), the pre-war Red Rocket truck stop, dead trees, service-station ruins, highway
  signs, power pylons, checkpoints, roadside wrecks and existing vegetation/rock scatter.
- Site filters with counts; selecting a place draws its A\* road-network preview in gold and
  shows region, terrain, elevation, travel hours, collectible meter or raid callout.
- DOM pins projected from 3D; party marker on the home→Coyote Wash road; incoming raid arc from
  Vault 12 when charted; region labels/sidebar with blueprint summaries and biome shares.
- Hover raycast readout: coordinates, biome, elevation index and region.
- Sidebar inspection: terrain counts by biome, validation summary and collectible progress.

Not in the prototype: backend/D1 persistence or API, production rendering chunks/LOD, detail
modal reuse, zoom-to-region animation, meaningful travel-duration parity, editing blueprints in
the browser, seed/regenerate buttons (fixture exported from the backend prototype), real
per-vault known-state or combat/expedition gameplay integration.

## Generator design (prototype → production)

### Blueprint catalog (package-owned, versioned)

`packages/terrain-atlas/src/terrain_atlas/data/<version>.json`:

```json
{
  "version": 1,
  "seed": "wasteland-blueprint-v1",
  "width": 384, "height": 384,
  "sea_level": 0.25,
  "erosion": { "droplets_per_cell": 1.25, "steps": 26, "radius": 2 },
  "biomes": ["alpine", "rock", "marsh", "shore", "forest", "grassland", "scrub", "badlands"],
  "regions": [{
    "id": "juniper", "name": "Juniper Highlands",
    "polygon": [[0,0],[36,0],...],
    "label": [24,11],
    "base_height": 0.53, "relief": 0.25, "ridge": 0.4,
    "moisture": 0.72, "temperature": 0.46
  }],
  "places": [{ "id": "home", "name": "Vault 42", "region_id": "divide", "x": 56, "y": 67, "role": "vault" }],
  "road_links": [["home", "clinic"], ...],
  "rail_links": [["foundry", "bazaar"]]
}
```

- Region polygons tile the 100×100 registry space; validation fails on gaps/overlaps outside
  tolerance. Region ids are data strings, never enums.
- `base_height/relief/ridge/moisture/temperature` are blended with a blurred region mask across
  borders so transitions are continuous and blueprint-driven.
- Seed + blueprint + version + grid config produce deterministic output; checksum/version keyed
  snapshots like today. Coordinates stay 0–100 registry space so markers, travel distance and
  deep links keep their unit; 3D rendering maps registry to the world mesh.
- Places are authored anchors **plus seeded generated destinations**: authored anchors keep
  identity/role/story and are flattened to dry buildable ground; regions author role quotas and
  curated name pools, while the generator scores candidate cells against slope, water, routes,
  rock, prominence and centrality to place the rest. Validation rejects water, river, tunnel and
  steep cells, enforces peer spacing/isolation and checks regional quotas. Production vault slots
  remain a separate fixed shared grid snapped to dry land so multiplayer capacity stays independent
  of the showcase vaults.
- Road/rail topology is authored as required links between place ids (or region hubs), while the
  **route geometry is generated** by terrain-cost A\*; rails use a much higher slope/water penalty
  than roads, shortcut to stay straight within a grade cap, and roads add switchbacks on steep
  gradients. Production adds bridge/tunnel records where paths cross water or bore high terrain
  and preserves the existing tollbooth/combat-zone anchors as authored waypoint features.

### Pipeline (each step pure/deterministic)

1. **Region masks** — point-in-polygon rasterization, box blur and normalized weights.
2. **Base height** — domain-warped fBm macro field + ridged multifractal mountains weighted by
   `relief`/`ridge`, plus fine detail. Anchor flattening before erosion.
3. **Hydraulic erosion** — seeded droplet simulation (inertia, capacity, erode/deposit speeds,
   evaporation, gravity, brush radius), height clamped. Anchor flattening re-applied lightly so
   places survive erosion.
4. **Hydrology** — priority-flood depression fill from boundaries/sea level; oversized inland lakes
   are shrunk to their deepest core and tiny ponds dropped, leaving border-connected sea intact;
   water depth yields lake/sea surfaces; D8 steepest-descent receivers; flow accumulation; traced
   river polylines with width from log flow (threshold scaled to grid cells). River proximity feeds
   climate moisture.
5. **Climate & biomes** — temperature from region bias − lapse rate + latitude/noise; moisture
   from region bias + distance-to-water + river proximity + noise; slope from height gradient;
   classify alpine → rock → marsh → shore → forest → grassland → scrub → badlands.
6. **Places & routes** — snap/validate authored anchors; generate secondary places per region role
   quotas from suitability/weighted spacing selection (with a relaxed-spacing retry and reported
   deficits, never relaxing dry/buildability rules); plan the road network: authored links → major-
   town MST → loops (remaining town pair + hub alternatives) → weighted nearest-hub connectors →
   abandoned-vault trails; A\* uses elevation slope + water-crossing cost, tunnel boring cost and
   an existing-road corridor discount; split shared paths at junctions/places into graph segments
   with RDP simplification, bridge/tunnel span extraction, switchbacks and rail straightening;
   post-route cache placement; route length/travel metadata.
7. **Validation** — every cell covered by one region, all places on dry buildable ground, route
   endpoints land-safe, route network coverage, quota/spacing/connectivity population report,
   water/mountain share bounds, biome/relief sanity, deterministic terrain + placement/route
   checksums. Report surfaced in dev inspector (as in the reference prototype).
8. **Export / persistence** — snapshot stores elevation, water surface, biome arrays, rivers,
   road segments/junctions/trails, rails, bridges/tunnels, places with roles, population and
   network validation, region polygons/summaries and checksums.

Production execution belongs in the backend build/CLI/worker path (one snapshot per world
version), not per request. Pure-Python 384² takes ~15 s; a production grid (target 384²–512²)
should either run offline build once or move core noise/erosion to numpy/compiled acceleration if
build time matters — dependency choice is an open decision. Frontend never generates; it imports
typed fixture only for the dev prototype.

## Three.js renderer design

- **Decision:** plain Three.js scene module + Vue shell/DOM overlays. Evaluated TresJS: it is
  healthy and Vue-native, but this map is mostly one imperative terrain mesh/groups with custom
  shader and projection callbacks; a plain scene module keeps lifecycle/disposal explicit and
  avoids making every vertex/tile a Vue component. TresJS remains a candidate if the team wants
  declarative scene composition later; renderer data contract stays the same.
- **Layers (bottom → top):** terrain mesh (vertex-colour biomes + snow/rock/underwater blends,
  computed normals, lit by hemisphere + directional sun; skirted slab) → water mesh (wet cells at
  filled surface, shallow/deep vertex colour, transparent specular) → river ribbons → road casing
  + road ribbon (trails drawn narrower in the same layer) → rail bed + twin steel ribbons → region boundary ribbons → route preview ribbon
  and raid arc tube → fog ShaderMaterial (reveal texture × procedural cloud noise, discard when
  clear) → DOM marker pins, region labels, hover readout, sidebar/modal surfaces.
- **Fog reveal:** a 256² Canvas mask draws soft circles around known places and strokes along
  revealed road/trail polylines; uploaded as a CanvasTexture to the terrain-draped fog mesh.
  Revealed state derives from the same vault knowledge/trail data as today (home, known places,
  walked routes). The prototype fakes road-corridor reveal from known road endpoints; production
  uses walked discovery trail points + known/unlocked place gaps. Server stays the visibility
  authority; the client mask only paints what the server already authorizes.
- **Markers:** DOM buttons projected each frame from registry coordinates to screen pixels
  (`Vector3.project(camera)`), so pins/labels/focus rings/modals/popovers stay accessible and
  reuse the production map's panel patterns. Pins carry the existing family colour tokens;
  home/selected/party/raid states use shape + ring/badge as non-colour cues.
- **Camera:** Perspective + OrbitControls (damped orbit, right-drag pan, wheel zoom, polar clamp,
  target clamp); Reset view / Top view for map reading. Terrain relief is exaggerated for map
  readability (prototype `HEIGHT_SCALE = 18` over a 100-unit sheet).
- **Hover:** raycast against terrain; readout shows registry coords, biome, elevation index and
  region, matching the reference lab's inspect-on-hover behaviour.
- **Production hardening:** chunked terrain meshes at 384²–512² with LOD (full grid for overview,
  split/higher detail when zoomed), transferable binary arrays/tiles instead of base64 JSON,
  lazy-loaded renderer chunk, DPR cap, render-on-change instead of continuous full loop when
  camera is idle, WebGL2 feature check and a fallback (top-down shaded relief canvas or current
  SVG map behind the flag). Prototype fixture is ~610 KiB for 384²; 512² should be chunked/fetched
  rather than embedded.

## Travel, fog, filters and retained behaviours

- **Travel & dispatch:** generated road polylines + bridge metadata become the routing graph;
  `road_routes`/terrain traversal switch to a single shared cost model (terrain slope/water/
  bridge + road discount) used by generation validation, dispatch A\*, route preview and ETA.
  Preserve the existing straight-line/land fallback and active-run route geometry. Tollbooths
  and combat zones anchor to authored route waypoints/place features instead of generated road
  vertices; feature flags stay as they are.
- **Raids/social:** vault coordinates/place registry stay 0–100, raid targets and arcs use the
  same projected marker points; no snapshot-state authority leaks.
- **Filters/collectibles:** unchanged categories/groups; markers gate on known/revealed state;
  collectible caches are place entries with progress meters.
- **Detail UI:** reuse `MarkerDetailModal`, popovers, list panel, legend, filters/deep links in
  production; prototype uses the compact note sheet as an iteration surface and keeps modal
  reuse as an open decision.

## Impact inventory

Backend (retire/replace): `services/map/world_generation.py` (340 lines), `heightmap.py` (444),
`road_generation.py` (638), `utils/world_terrain.py`, `utils/road_routes.py`,
`models/schemas/crud/world_snapshot.py`, `services/world_snapshot_service.py`,
`services/map/reads.py`/`discovery.py` (fog/tile derivation), `fo-cli` world/road backfills and
`scripts/world_plate.py`. Spatial consumers to update: `exploration_service.py`,
`services/exploration/{expedition,site_offers,tollbooths}.py`, `envoy_service.py`, caravan/raid
proximity checks; ~20 backend test files mention generator/roads/snapshot and need atlas fixtures.
New: `packages/terrain-atlas/src/terrain_atlas/generator.py`, blueprint data + validator, new snapshot payload/model
or versioned atlas tables, route/bridge persistence, travel planner. The verified prototype core
is ~850 lines; production estimate ~1.5–2.5k lines net of deleted code plus tests.

Frontend: new `TerrainScene.ts` + renderer components (~1k prototype lines, production perhaps
similar plus fallback), replacing `AtlasTerrain.vue`/`AtlasRoads.vue`/`FogLayer.vue`/
`atlasProjection.ts` tile fog/terrain view and `worldSnapshot`/`explored` store fields; map
markers/panels/modals/filters/selection reused. Adds `three` (0.186.0, ~150k gz) and `@types/three`
dev dependency; lazy-loaded behind dev/map flag and subject to bundle budget in production. Update
~10–15 map test files; keep marker/panel test families. No backend API changes in prototype;
production needs `types:generate` after snapshot schema changes.

Cutover/rollout: new generator/snapshot version behind flag (`features.terrain_atlas` or
`ATLAS_WORLD_VERSION` replacement); old world remains servable until built; place registry maps to
authored anchors by normalized name; in-flight runs finish on persisted routes; no user/vault/
inventory deletion. After playtest and one clean release remove old generator/roads/plate tooling
and archive superseded docs.

## Feature intake

| Question | Answer |
|---|---|
| Player action extended / existing code ownership | Reading terrain, planning exploration and raids over realistic relief; map module owns overlays/panels, new terrain layer owns geography. |
| Catalog/config delivery | Yes: authored region blueprints + place anchors + route links are versioned data; styles/palette are theme tokens; generator code stays generic. |
| Replaces | Old categorical 80×80 terrain, v2 heightmap/hydrology/biome rules, procedural road/rail recipes, plate guide workflow, tile fog rendering, 2D road/terrain SVG layers. |
| Production/test/integration cost | Design + prototype now; later generator/snapshot/travel rewrite (~1.5–2.5k backend lines net), Three renderer + fallback, ~15 backend and ~10–15 frontend test files adapted. |
| Playtest evidence | Relief reads as a real landscape; regions feel distinct and boundaries blend naturally; rivers/lakes sit in valleys; roads follow valleys and cross water at bridges; known-place fog reveals feel local; markers/filters/raids/details stay responsive and legible at 3D angles. |
| Flag owner / removal | Maintainer owns atlas flag/version; old generator removed after new world is built, playtested and active one release. |

## Delivery order

1. **Design + dev prototype** — this branch (doc, backend generator prototype, fixture, Three.js
   `/dev/terrain-atlas`). Iterate blueprint shape/parameters and visual direction with maintainer.
2. **Lock contract + validation** — finalize blueprint schema/versioning, grid resolution target,
   validation report, coordinate/bridge/travel cost decisions, production fixture pipeline.
3. **Backend atlas** — productionize generator (grid/erosion/hydrology/roads/rail/bridges),
   snapshot persistence/read payload, travel planner and known-state fog consumption behind flag;
   build first full world; tests/validation green.
4. **3D renderer production** — chunked/LOD terrain, lazy Three chunk, DOM overlays/modals/panels
   reused, camera/a11y/reduced-motion, fallback path, Playwright visual + interaction specs.
5. **Cutover and retire** — build/cut over world, flip flag after playtest, remove old generator/
   roads/tile fog/plate tooling, archive superseded docs.

## Open decisions (need sign-off)

1. **Production grid/relief:** resolution and height exaggeration/LOD target (prototype 384²,
   3D scale 18); whether erosion runs pure Python offline or adds numpy/compiled acceleration.
2. **Renderer stack:** plain Three.js scene module (prototype direction) vs TresJS declarative
   scene before production; required WebGL fallback/tier for low-end/mobile/Tauri.
3. **Art direction:** palette/lighting of the 3D relief (current dark olive/ochre, no atmospheric
   effects vs sky/fog/shadow polish); whether DOM labels should hide at overview and show at zoom.
4. **Regions & places:** final count/names/shapes; how emergent discovery names pick authored or
   generated place slots; refining placement weights/role quotas after playtest; whether vault
   slots remain fixed grid anchors or authored anchors.
5. **Travel semantics:** road discount/ETA formula under terrain cost, off-road straight vs
   cost model for roaming, bridge/tollbooth/combat-zone persistence.
6. **Fog presentation:** local reveal radii/corridor width and whether unknown region outlines
   stay visible over fog; animation of reveal transitions.
7. **Detail UX:** keep production marker detail modal/popovers unchanged on top of the terrain
   vs migrate parts of the note-sheet sidebar.
8. **Authoring workflow:** manual JSON only vs `/dev/map-lab` regeneration controls (seed/count/
   regenerate) built on the reference prototype's lab once backend generation is wireable.
