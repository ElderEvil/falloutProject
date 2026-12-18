# World generator v2: a height map, and roads between the places that matter

Status: **in progress, 2026-12-18.** Slice 1 (the pure generator, `services/map/heightmap.py`) has landed. Maintainer decisions:
- v2 is a new generator, not a layer on v1.
- Highways join the major place groups.

Extends [WORLD_GENERATION_CONTRACT.md](WORLD_GENERATION_CONTRACT.md) and
[MAP_ROADS_DESIGN.md](MAP_ROADS_DESIGN.md).

## Why a new world moves nobody

Nothing a player owns is placed by terrain:
- **Vaults** sit at `vault_slots.slot_coords(index)`, a fixed scattered grid.
- **Seed places** sit at `schematic_coords(name)`.
- **Fog** is rebuilt on every read from the home, the known places and the walked trails (`discovery.vault_explored`).

So switching worlds changes what lies *between* those points. It doesn't change where anything is. v2 has only one hard
duty: every vault slot and every registry place must stand on passable ground.

## Generation (`GENERATOR_VERSION = 2`; v1 stays reproducible)

1. **Elevation.** A low-frequency continental fBm, plus ridged multifractal noise for two or three mountain ranges,
   domain-warped so the ranges bend. It's normalized to 0–1 and **persisted** as one byte per cell. Roads, the plate
   guide and relief shading all read it.
2. **Keep-clear anchors.** These are all 100 slot coordinates and every catalog place coordinate, fingerprinted in the
   recipe. v1 had anchors that never shaped terrain; in v2 they deliberately do. Within a small radius of each anchor,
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

## Roads v5 on v2

- **Highways** join the seed places of the `city`, `settlement` and `vault_tec` groups. The network is a minimum
  spanning tree, plus two or three loop edges that most shorten detours. Paths are A* over
  terrain cost × (1 + k·slope). Mountains are impassable. A river crossing pays a bridge cost and is drawn as a
  bridge.
- **Country roads** run from every other public seed place to the nearest network vertex, within a length cap.
  Today's `connect_places` spurs become the fallback for whatever is still unlinked.
- **One or two railroads** run between the farthest-apart cities.
- The recipe reads public seed rows, which are fixed catalog data, never vaults or discoveries. Tollbooths re-derive
  from the new roads; the feature is dark in production.

## Rollout without a broken map

1. **Generator v2 as pure functions, with tests.** v1 code and checksums stay untouched.
2. **Snapshot storage and an activation step.**
   - New snapshot columns hold `elevation` and `rivers`, with a migration.
   - The game reads `world.generator_version` from config, and the default stays 1.
   - A new command, `fo-cli world activate --version 2`, does the following in one transaction:
     1. It generates the v2 snapshot and roads v5.
     2. It moves any registry place that lands on blocked ground to the nearest passable cell, and reports each move.
     3. It reconnects places.
     4. It fails without writing if any check fails.
3. **Roads v5** from place hubs, with slope costs.
4. **Frontend.**
   - Add the `mountains` colour and a river layer.
   - Shade relief from elevation for the procedural fallback.
   - Regenerate the types.
5. **Plate v2.** The guide gains a hillshade and the rivers. Astra repaints the plate, and it is checked and shipped
   keyed by the v2 checksum before activation.
6. **Production.** Deploy dark, run `activate`, then flip the config. Spatial runs in progress keep their planned routes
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
- **Flag owner:** the maintainer decides when to activate v2 in production. The `world.generator_version` config is
  removed once v1 is retired.
