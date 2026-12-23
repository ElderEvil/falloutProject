# terrain-atlas

Standalone, deterministic blueprint-guided terrain generator used by the terrain atlas
prototype. See `docs/features/BLUEPRINT_TERRAIN_ATLAS.md` for the design.

Run from the repository root:

```sh
# Run the package tests
uv run --project packages/terrain-atlas pytest packages/terrain-atlas/tests

# Export the prototype fixture used by the dev viewer / editor
uv run --project packages/terrain-atlas python scripts/export_terrain_prototype.py

# Validate the prototype across deterministic seeds
uv run --project packages/terrain-atlas python scripts/validate_terrain_prototype.py
```

## Rust core

Noise, erosion, blurring and chunk blending live in `rust/` and are imported as `terrain_atlas._core`. Siting,
roads, rivers and themes stay in Python. `uv run` builds the core and rebuilds it when `rust/` changes. Without
Rust installed, the first build downloads a private copy of the toolchain, which takes longer.

A seed must keep giving the same world, so keep the order of floating-point operations when editing it.

```sh
cd packages/terrain-atlas && cargo fmt --check && cargo clippy --release -- -D warnings
```

## Growing the world

The atlas is a 3x3 block of chunks, from `0,0` to `2,2`. `terrain_atlas.chunks` adds more, one at a time,
to any empty spot that touches the map:

```bash
uv run --project packages/terrain-atlas python scripts/export_terrain_prototype.py \
  --add 3,1 --add=3,2:glass-crater --add=-1,0 --out /tmp/grown.json
```

- Existing land never changes. Heights and climate match at the seam and fade into the new theme.
- Rivers that ran off the map continue in the new chunk. Water only flows downhill, into the sea, a lake
  or the next map edge.
- Wet land feeds more rivers than dry land, and land behind a ridge gets less rain (wind blows from the west).
- Places and roads follow the atlas siting rules and join the existing road network.
- Without a theme, one that suits the neighbours' climate and height is picked. Themes are data:
  `src/terrain_atlas/data/themes.json`.

The seed, blueprint and ordered `--add` list reproduce a world exactly. Order matters, because each chunk
adapts to the ones already there. `pnpm run editor` in `frontend/` does the same with buttons.

## Storing a world in the game

`--game-map` writes the coarse map the backend travels over. The backend stores it as its own world version, next
to the one in use:

```bash
uv run --project packages/terrain-atlas python scripts/export_terrain_prototype.py --game-map /tmp/world.json
cd backend && uv run fo-cli backfill import-world /tmp/world.json --version 3
```

Importing does not switch the game over. `ATLAS_WORLD_VERSION` still stops at 2, because vaults and places keep
their old positions and some of those would stand in water or on mountains.
