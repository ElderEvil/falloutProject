# World generator v2: a height map, and roads between the places that matter

Status: **in progress, 2026-12-18.** Backend slices 1–3 have landed: the generator (`services/map/heightmap.py`),
storage with an explicit build step, and the planned road network. Maintainer decisions:
- v2 is a new generator, not a layer on v1.
- Highways join the major place groups.

Extends [WORLD_GENERATION_CONTRACT.md](WORLD_GENERATION_CONTRACT.md) and
[MAP_ROADS_DESIGN.md](MAP_ROADS_DESIGN.md).

## Why a new world moves nobody

Nothing a player owns is placed by terrain:
- **Vaults** sit at `vault_slots.slot_coords(index)`, a fixed scattered grid.
- **Seed places** sit at `schematic_coords(name)`, nudged off rows already in the registry when seeded. Only the
  registry knows where each one ended up, so v2 reads places from it, not from the catalog.
- **Fog** is rebuilt on every read from the home, the known places and the walked trails (`discovery.vault_explored`).

So switching worlds changes what lies *between* those points. It doesn't change where anything is. v2 has only one hard
duty: every vault slot and every registry place must stand on passable ground.

## Generation (`GENERATOR_VERSION = 2`; v1 stays reproducible)

1. **Elevation.** A low-frequency continental fBm, plus ridged multifractal noise for two or three mountain ranges,
   domain-warped so the ranges bend. It's normalized to 0–1 and **persisted** as one byte per cell. Roads, the plate
   guide and relief shading all read it.
2. **Keep-clear anchors.** These are all 100 slot coordinates and every registry place where it stands at build time,
   stored in the recipe (so the world stays reproducible from its own row). v1 had anchors that never shaped terrain; in v2 they deliberately do. Within a small radius of each anchor,
   elevation is eased into the buildable band, so the anchor is never water or mountains. Slots are public placement,
   taken or free, so occupancy still never enters the recipe.
3. **Hydrology.** Depressions are filled, then flow is accumulated downhill (D8).
   - Basins below sea level become **lakes**, which are `water` terrain.
   - Cells with high flow become **rivers**. Rivers are a persisted polyline layer, not water cells. They are fordable
     at a travel cost, so a river never cuts a vault off from the world.
4. **Biomes from height and moisture.** Moisture is noise plus nearness to water.
   - Top ridges become `mountains`, a new terrain type. It is impassable on foot and never on the plate guide's
     buildable band.
   - The upper band becomes `hills`.
   - Moist lowland becomes `forest`.
   - `ruins` come from their own noise on flat lowland.
   - Everything else is `wasteland`.
5. **Passes.** Ranges are noise, so one can close around an anchor. Rather than tune numbers per seed, the shortest
   way out of any walled-in anchor is lowered to hill height, and a lake in the way becomes a ford.
6. **Validation.** This replaces v1's checks, and generation fails loudly if any fails:
   - Every anchor is passable.
   - All slots sit in one traversable component.
   - Water and mountain shares stay within bounds.
   - The same recipe gives the same checksum.

## Roads on v2 (`RoadPlan`)

The road recipe is `ROAD_VERSION = 5`. Without a plan, v1 roads are generated exactly as before (v5 changes only
planned worlds). Upgrade a built world's roads with the `Build world` workflow's `upgrade_roads` input, which runs
`fo-cli backfill world-roads --upgrade --version N` and then reconnects the places. The workflow builds only v2 and
later; a v1 world keeps its geometry but its stored layer is still v4, so before switching back to v1 run
`fo-cli backfill world-roads --upgrade --version 1` (then `connect-world-places`) by hand.

- **Highways** join the seed places of the `city`, `settlement` and `vault_tec` groups: nearest-first spanning
  tree, plus up to fourteen (`HUB_LOOPS`) loops on new corridors. Paths are A* over terrain cost plus a cost per elevation
  step, so they take valleys and passes. Mountains and water are impassable; rivers are crossed freely (bridges
  are a drawing concern for the frontend).
- **Country roads** run from every other seed place (NPC vaults included) to the nearest network vertex, farthest
  first. A place within a driveway (`MAX_ACCESS_LENGTH`) gets its `connect_places` spur instead.
- **Village roads** then join neighbouring places (within `STOP_LINK_RANGE`, at most two links each, `STOP_LINKS`
  in all) when the route opens a new corridor, so settled areas form loops instead of dead-end spurs.
- Straightening follows the ground: a stretch may become one line only if its elevation stays within
  `GRADE_TOLERANCE` of a steady grade, so highways and the railroad keep to the pass they were routed through.
- The meander never bends a road away from the places it serves: hub cells and driveway joins are pinned vertices.
- **One railroad** runs between the two hubs farthest apart.
- Each place's road role is recorded in its anchor id (`place:hub:`, `place:stop:`, `place:`), so `backfill_roads`
  rebuilds the same plan from the stored row. Tollbooths re-derive from the new roads; the feature is dark in
  production.

## Rollout without a broken map

1. **Generator v2 as pure functions, with tests.** v1 code and checksums stay untouched.
2. **Snapshot storage and a build step.**
   - Nullable snapshot columns hold `elevation` and `rivers` (NULL is the true value for v1).
   - The game reads `ATLAS_WORLD_VERSION` (default 1). Switched to a version that is not built, the map read fails
     with a conflict instead of generating lazily.
   - `fo-cli backfill build-world --version 2` builds the world once around the live registry, then adds access
     spurs. Every place is an anchor, so no place lands blocked and none has to move. The world commits before its
     spurs; both steps are idempotent, so a failure in between is finished by rerunning the command.
   - Runtime treats `mountains` as blocked like water (`world_terrain.BLOCKED`).
3. **Roads** from place hubs, with slope costs.
4. **Frontend.**
   - Add the `mountains` colour and a river layer.
   - Shade relief from elevation for the procedural fallback.
   - Regenerate the types.
5. **Plate v2.** The guide gains a hillshade and the rivers. Astra repaints the plate, and it is checked and shipped
   keyed by the v2 checksum before activation.
6. **Production.** Deploy dark, build, export, paint, then flip the config. The plate must be painted from
   production's own build: every registry place is an anchor and its elevation enters the checksum, so a world
   built from another registry gets another checksum.

   ```bash
   kubectl -n fallout exec deployment/backend -- uv run fo-cli backfill build-world --version 2
   kubectl -n fallout exec deployment/backend -- uv run fo-cli backfill export-world --version 2 --out /tmp/world-v2.json
   kubectl -n fallout exec deployment/backend -- cat /tmp/world-v2.json > world-v2.json
   uv run --project backend python scripts/world_plate.py guide guide.png --world world-v2.json
   ```

   The **Build world** workflow runs the build and the export and uploads the JSON as an artifact. Ship
   `plate-<checksum>.webp` (checked with `--world world-v2.json --write`), then set the repository variable
   `ATLAS_WORLD_VERSION=2` and redeploy: the deploy writes it into `backend-env` for the API and the worker
   (unset means 1). Setting it back to 1 and redeploying returns to v1; both worlds stay stored. Spatial runs in progress keep their planned routes
   and finish on them. A straight leg that now meets water already falls back to `nearest_land`.

## Intake answers

- **What it replaces:** the hub heuristic in road generation (10 geometric hubs), and most access spurs.
- **Cost:** roughly 900–1,300 backend lines plus tests, and around 150 frontend lines. The biggest pieces are the
  generator and roads v5.
- **What a playtest should show:**
  - Roads visibly link towns.
  - Routes bend around mountains and cross rivers at bridges.
  - No vault or place sits on water or mountains.
  - Travel times stay in today's range.
- **Flag owner:** the maintainer decides when to switch production to v2. `ATLAS_WORLD_VERSION` is removed once v1
  is retired.
