# APK quest rooms

Cutaway scene renders extracted from the Fallout Shelter 2.8.0 Android APK quest
room prefabs (`MSH_Quest*_L<tier>_R<bays>_optimized`) by `scripts/extract_quest_rooms.py`.

- **89** scenes across 14 quest room families: Standard interior, Industrial, Vault,
  Cave, Red Rocket, RobCo, UFO, Brotherhood of Steel, Filly, Mausoleum, Observatory
  and Enclave (the sprite-only `QuestUFO_L4_R2` prefab has no loadable meshes and is skipped;
  `mausoleum-l1-r2` has its authored root Y offset normalized to the cutaway floor and records
  `floor_shift_y` in the manifest)
- RGBA WebP, transparent background, width `612 × bays` (612 / 1224 / 1836), height 400,
  rendered through the shared vault room cutaway camera (`scripts/extract_room_art.py`)
- `manifest.json` records the source prefab/root, family, depth level, bay count and
  dimensions; `frontend/src/modules/progression/models/questRoomScenes.json` is the
  compact frontend lookup used by `questRooms.ts`

Regenerate with:

```bash
uv run --with UnityPy --with pillow --with numpy python scripts/extract_quest_rooms.py \
  --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d \
  --out frontend/public/assets/quest-rooms
```

Quest conversation lines live in `frontend/src/modules/progression/models/questDialogues.json`
and are extracted separately by `scripts/extract_quest_dialogues.py`.
