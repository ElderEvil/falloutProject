# APK room art

Original Fallout Shelter 2.8.0 room art extracted from the Android APK
`data.unity3d` asset bundle by `scripts/extract_room_art.py`.

- **26** room families, **189** static cutaway scenes
- **68** looping motion overlays across 17 animated room families
- **29** room icon cells from the `Rooms_HD` atlas at native `200×114`
- Wired into the room grid, detail/preview, incident scenes, dev living-vault and build menu icons.
- Standard room art resolves through the generated lookup in
  `frontend/src/modules/rooms/models/apkRoomScenes.json`; themed/faction/holiday variants and
  Corridor/Arena/Response Station keep their existing artwork.

## Layout

- `scenes/<slug>-t<tier>-s<size>.webp` — rendered room scenes
  - `tier` is 1, 2, or 3 (`Level`/`L` in the prefab name)
  - `size` is 3, 6, or 9 (1, 2, or 3 merged bays; `R1`–`R3` in the prefab name)
  - RGBA WebP, transparent background, width `612 × bays` (612 / 1224 / 1836), height 400
  - Equivalent to `4.82×` the app room frame (`127 × bays` by `83`, floor baseline row `77`)
- `motion/<scene-stem>.webp` — looping animated prop overlay cropped to the moving region of a scene
  (for example reactor pulses, workshop machines and storage props); the
  matching `motion` entry in `manifest.json` stores its normalised `x/y/width/height` box inside the
  scene frame plus `duration_ms`, `frames` and the source APK clip names
- `icons/<slug>.png` — room icon mapped to a canonical room slug
- `icons/atlas-cells/rXcY.png` — raw atlas cells before renaming
- `manifest.json` — room → tier/size files, camera/lighting metadata, source prefab/root, motion
  overlays and icon mapping

## Rendering notes

- Geometry, UV0/UV1, vertex colours, `_MainTex` atlases and baked lightmaps are the original APK assets.
- Material textures are resolved by both external file and local texture id, so same-id textures in different `sharedassets` files do not collide.
- Materials follow the original shader pass state: active-object filtering, backface culling, opaque vs alpha/additive blending, shader `_Color`/`_RLightTint` properties and vertex-alpha use on shader 18/`Entrance_light` and `/Lights`. The `Entrance_light` additive beam is scaled by `0.15` so it does not wash out the Vault Door.
- Colour is composited in linear light with sRGB texture decoding and `0.5` exposure, then encoded to sRGB for output. Classroom and Nuclear Reactor use a `1.5×` room exposure correction for their dark base palettes; the Vault Door camera is shifted `+0.725` in X to centre its 2-bay bounds.
- Scenes use one near-elevation cutaway camera (position `(0, 3.15, 50.0)`, pitch `-0.26°`, vertical FOV `7.8°`); canvas width grows with bay count.
  - The front floor edge lands at `y ≈ 371/400`, matching row `77/83` of the app room frame.
  - Ceilings and upper wall trim sit within `y ≈ 0–27/400` (`0–6/83`) depending on the room family; walls and foreground props can touch the left/right/bottom canvas edges as they do in the app frame.
- The raw `GeothermalLightmapFar-*`/`Energy2LightmapFar-*` RGB is strongly magenta and the exact game lightmap shader tint formula was not recovered, so baked lightmaps are applied as neutral luminance shading: `clip(1.5 × luma + 0.4, 0, 1.5)`.
- `scripts/relight_room_scenes.py` then restores the mood: it copies the broad colour and brightness of the matching wiki sprite onto each scene, leaving detail, alpha and the floor baseline alone.
- Vault Door, Elevator and Overseer's Office keep their wiki sprites in the game (`KEEP_SPRITE` in `scripts/build_room_scene_index.py`): the pack scenes lose the round door, the lit shaft and the cyan monitors.
- Animated props parked at the prefab origin (for example bottles on the Nuka-Cola line) are skipped in
  the static scene and rendered only through the motion overlay pass when their clip loops cleanly.
- A `--room` run renders only those scenes and leaves `manifest.json` alone.
- Static cutaway scenes stay single-frame; moving room props are layered over them as looping WebP
  overlays extracted from the prefab's legacy `Animation` clips. Particles, characters, and runtime UI
  components are not rendered.
- `scripts/extract_room_motion.py` keeps clips up to 10 seconds whose first/last frame match, samples
  them at up to 8 fps (32 frames), renders through the same camera at up to 918 px wide, applies the
  same mood gain as `relight_room_scenes.py`, and crops frames to every
  pixel that differs from the still, so a prop's rest pose never shows beside the moving one. The barbershop is skipped: its spinning pole breaks into a checkerboard.
  `RoomSceneMotion.vue` cover-fits and positions the overlay over the scene in the grid and preview,
  and follows the Living vault setting and `prefers-reduced-motion`.
- Extracted scene cleanup removes inactive prefabs, pure-black occlusion triangles, the classroom hamster/wheel props and the Vault Door dark foreground props.
- These renders are not pixel-identical to the wiki reference PNGs, which use tighter framing and different grading.
- Three `Rooms_HD` cells (`r1c3`, `r2c1`, `r2c3`) did not match a canonical project room and remain `atlas-extra-*`; `r8c1` is the Sunset Sarsaparilla Nuka-Cola bottler theme.
- Corridor, Arena, and Response Station are project/custom assets rather than APK room prefabs and are not in this pack.

## Regenerate

Requires UnityPy, Pillow and NumPy:

```bash
uv run --with UnityPy --with pillow --with numpy python scripts/extract_room_art.py \
  --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
  --out frontend/public/assets/room-scenes/apk
uv run --no-project --with numpy --with pillow --with scipy python scripts/relight_room_scenes.py
uv run --with UnityPy --with pillow --with numpy --with scipy python scripts/extract_room_motion.py \
  --pack frontend/public/assets/room-scenes/apk
python scripts/build_room_scene_index.py
uv run --project backend python scripts/optimize_room_grid_images.py
```

Worker alignment uses the extracted `RoomDwellerPosition` path endpoints projected through the same
scene camera; regenerate `frontend/src/modules/dwellers/models/roomWorkPoints.json` with
`scripts/extract_room_work_clips.py` when the APK paths or camera change.
