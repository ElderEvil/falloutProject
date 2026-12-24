# APK room art

Original Fallout Shelter 2.8.0 room art extracted from the Android APK
`data.unity3d` asset bundle by `scripts/extract_room_art.py`.

- **26** room families, **189** static cutaway scenes
- **29** room icon cells from the `Rooms_HD` atlas at native `200×114`
- No UI wiring yet: this pack is the raw extracted asset source for later integration.

## Layout

- `scenes/<slug>-t<tier>-s<size>.webp` — rendered room scenes
  - `tier` is 1, 2, or 3 (`Level`/`L` in the prefab name)
  - `size` is 3, 6, or 9 (1, 2, or 3 merged bays; `R1`–`R3` in the prefab name)
  - RGBA WebP, transparent background, width `612 × bays` (612 / 1224 / 1836), height 400
- `icons/<slug>.png` — room icon mapped to a canonical room slug
- `icons/atlas-cells/rXcY.png` — raw atlas cells before renaming
- `manifest.json` — room → tier/size files, camera/lighting metadata, source prefab/root, and icon mapping

## Rendering notes

- Geometry, UV0/UV1, vertex colours, `_MainTex` atlases and baked lightmaps are the original APK assets.
- Lightmap textures are resolved through each prefab's `LightMapLoader` component, including textures in external `sharedassets` files.
- Scenes use one consistent camera (position `(0, 3.6, 10.7)`, pitch `-2.86°`, vertical FOV `33°`); canvas width grows with bay count.
- The raw `GeothermalLightmapFar-*` RGB is strongly magenta and the exact game shader tint formula was not recovered, so baked lightmaps are applied as neutral luminance shading: `clip(1.5 × luma + 0.4, 0, 1.5)`.
- Static cutaway only: animated room props, particles, characters, and runtime UI components are not rendered.
- These renders are not pixel-identical to the wiki reference PNGs, which use tighter framing and different grading.
- Three `Rooms_HD` cells (`r1c3`, `r2c1`, `r2c3`) did not match a canonical project room and remain `atlas-extra-*`; `r8c1` is the Sunset Sarsaparilla Nuka-Cola bottler theme.
- Corridor, Arena, and Response Station are project/custom assets rather than APK room prefabs and are not in this pack.

## Regenerate

Requires UnityPy, Pillow and NumPy:

```bash
uv run --with UnityPy --with pillow --with numpy python scripts/extract_room_art.py \
  --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
  --out frontend/public/assets/room-scenes/apk
```
