# Nuclear Reactor room study

These original Blender renders are candidates for the Production room set in PR #1693.
The generator builds every mesh, material and light from scratch. It reads no game files
or external artwork. The public illustration manifest and runtime remain unchanged.

| Tier | Size 3 | Size 6 | Size 9 |
| --- | --- | --- | --- |
| 1 | ![Green core](nuclear-reactor-t1-s3-blender-v1.webp) | ![Single monitor](nuclear-reactor-t1-s6-blender-v1.webp) | ![Coolant bay](nuclear-reactor-t1-s9-blender-v1.webp) |
| 2 | ![Cooling coils](nuclear-reactor-t2-s3-blender-v1.webp) | ![Three monitors](nuclear-reactor-t2-s6-blender-v1.webp) | ![Upgraded tanks](nuclear-reactor-t2-s9-blender-v1.webp) |
| 3 | ![Shielded core](nuclear-reactor-t3-s3-blender-v1.webp) | ![Status lights](nuclear-reactor-t3-s6-blender-v1.webp) | ![Pressure gauges](nuclear-reactor-t3-s9-blender-v1.webp) |

## Rebuild

Run from the repository root with Blender 5.3 in a fresh background process.
The script resets the scene for each render and overwrites matching output files.

```sh
blender -b --factory-startup --python-exit-code 1 -P scripts/render_reactor.py -- /tmp/reactors
```

Append a tier and size such as `3 9` for one frame. Each invocation saves editable
Blender scenes alongside the WebPs. Keep the .blend files outside the public build.
The frames measure 1024×1024, 1536×768 and 1536×512. Check the foreground rail
and foot placement with dwellers overlaid before selecting this set for the grid.
