# terrain-atlas

Standalone, deterministic, stdlib-only blueprint-guided terrain generator used by the
terrain atlas prototype. See `docs/features/BLUEPRINT_TERRAIN_ATLAS.md` for the design.

Run from the repository root:

```sh
# Run the package tests
uv run --project packages/terrain-atlas pytest packages/terrain-atlas/tests

# Export the prototype fixture used by the dev viewer / editor
uv run --project packages/terrain-atlas python scripts/export_terrain_prototype.py

# Validate the prototype across deterministic seeds
uv run --project packages/terrain-atlas python scripts/validate_terrain_prototype.py
```
