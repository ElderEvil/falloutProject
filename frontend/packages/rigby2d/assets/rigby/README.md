# Rigby2D dweller study

See the [package guide](../../README.md) for imports, asset locations and tests.

Preview: `/dev/dweller-motion-lab` (development only, no login or backend required).
Start from `frontend/` with:

```sh
pnpm install --frozen-lockfile
pnpm exec vp dev --port 5174 --strictPort
```

The existing generated API types are used; no backend contracts changed.

## Pets

Open [Cat](http://localhost:5174/dev/dweller-motion-lab?pet=cat),
[Dog](http://localhost:5174/dev/dweller-motion-lab?pet=dog), or another species with
`?pet=macaw`, `?pet=mini-deathclaw`, `?pet=rollerbrain` or `?pet=drone`, or choose **Pets**.
The picker exposes all 47 `PetPiece` artworks: 19 cats, 22 dogs, 3 macaws, and one each for
mini deathclaw, rollerbrain and alien drone. Dog breeds marked with floppy ears use the
paired `FloppyEars` motion set; upright breeds use the standard set. Idle includes standing,
sad, combat stance and the available idle variations. Attack has up to three variants.
Walk and Run use the original 30 Hz clips, with ground and flight variants for macaws and
drones. The lab repeats each action for inspection.

Export Rig JSON, Atlas and pet artwork together. Rebuild the pet assets from the project root
with `uv run --with UnityPy --with numpy --with pillow python scripts/extract_pet_motion.py`.
The importer reads every `PetPiece` sprite rect, its atlas texture and the six skinned pet
rigs from the supplied 2.8.0 bundle, projects joint rotations into the screen plane, and
preserves the skinned mesh weights and bind poses. It writes `pets.json`, `pets.webp` and
`petLooks.json` (breed and named-companion aliases). `vaultPet()` uses that table directly for
all breed and catalog names; unknown pets keep their static badge.

## Modular roster

Open [the motion lab](http://localhost:5174/dev/dweller-motion-lab) or
[Wilzig](http://localhost:5174/dev/dweller-motion-lab?dweller=wilzig).
The Character picker lists each of the 109 dwellers once. Previous and Next wrap through the
alphabetical list and keep the current phase. Crowd shows 36 poses of the selected character.
The 112 humanoids have expression, outfit, hair, headwear, face detail, piercing, tattoo and weapon controls. Snip Snip uses three
robot layers with independent left tool and saw arm toggles.

### Motion data

`scripts/extract_fallout_dweller_motion.py` reads the local Fallout Shelter 2.8.0
OBB bundle (`data.unity3d`) and writes `../legendary/clips.json`,
`../legendary/controllers.json` and `../legendary/avatarMotion.json`.

- `clips.json` holds 244 extracted clips per gender (including legacy, melee,
  specialist, weapon kicks, room work, reactions, status locomotion and the
  streamed mysterious-stranger / Nuka truck driver clips), sampled at 30 fps
  exactly like the source `AnimationClip` keys. All 244 are mapped by
  `sourceMotion.ts` and selectable in the motion lab, including the 65 work clips,
  12 challenge states and the remaining status/incident/event states. Each row stores projected root X/Y, torso and
  head angles, then thigh, shin, foot, upper arm and forearm angles for the near
  side followed by the far side. The mysterious and Nuka truck clips come from
  their own Mecanim avatars and stay opt-in lab/flavor clips; the Nuka truck
  road translation is replaced by the bind root position.
- `controllers.json` holds the real `AnimationController` state tables for
  `Prefab_Dweller_Man_Avatar` (240 states / 324 events) and
  `Prefab_Dweller_Woman_Avatar` (242 states / 319 events), including wrap mode,
  crossfade duration and timed event callbacks.

| Source clip key | AnimationController state | Legacy clip                                                       | Man / Woman frames |
| --------------- | ------------------------- | ----------------------------------------------------------------- | -----------------: |
| idle            | Idle                      | ANI_Dweller_{Man,Woman}_Idle                                      |            47 / 47 |
| walk            | Walking                   | ANI_Dweller_{Man,Woman}_Walk02                                    |            28 / 28 |
| run             | Running                   | ANI_Dweller_{Man,Woman}_Run                                       |            17 / 21 |
| attack          | FightFist                 | ANI_Dweller_{Man,Woman}_Fight_Punch                               |            65 / 68 |
| attackGun       | FightGun                  | ANI_Dweller_{Man,Woman}_Fight_Gun                                 |            27 / 27 |
| attackRifle     | FightRifle                | ANI_Dweller_{Man,Woman}_Fight_Rifle                               |            30 / 30 |
| idleGun         | FightIdleGun              | ANI_Dweller_Man_Fight_Gun_idle / ANI_Dweller_Woman_Fight_Gun_Idle |            23 / 31 |
| walkGun         | FightWalkGun              | ANI_Dweller_{Man,Woman}_Fight_Gun_Walk                            |            29 / 29 |
| idleRifle       | FightIdleRifle            | ANI_Dweller_{Man,Woman}_Fight_Rifle_Idle                          |            31 / 23 |
| walkRifle       | FightWalkRifle            | ANI_Dweller_{Man,Woman}_Fight_Rifle_Walk                          |            30 / 30 |
| runGun          | FightRunningGun           | ANI_Dweller_{Man,Woman}_Fight_Gun_Run                             |            23 / 21 |
| runRifle        | FightRunningRifle         | ANI_Dweller_{Man,Woman}_Fight_Rifle_Run                           |            22 / 22 |
| dance           | Dancing                   | ANI_Dweller_{Man,Woman}_Working_Dancing                           |            64 / 50 |
| sit             | WorkingSit                | ANI_Dweller_{Man,Woman}_Working_Sit                               |            32 / 42 |
| work            | WorkingHammering          | ANI_Dweller_{Man,Woman}_Working_Hammering                         |          103 / 104 |
| hit             | FistHit                   | ANI_Dweller_{Man,Woman}_Fight_Punch_Reaction                      |            42 / 38 |
| talk            | Talking                   | ANI_Dweller_{Man,Woman}_Working_Talking                           |          144 / 146 |
| special         | CombatSpecial             | ANI_Dweller_{Man,Woman}_Raider_Special                            |          137 / 137 |

Equipping a weapon switches the Idle/Walk/Run/Attack clocks to the matching armed
source state (`FightIdleGun`, `FightWalkGun`, `FightRunningGun`, `FightGun`, etc.)
instead of overriding an arm pose. Equipment bodies also expose the extracted
Dance, Sit, Work, Hit and Talk clips as preview loops; chair props are still
not drawn, work hand tools use `toolMetadata.json`, and Hit repeats until more one-shot
playback semantics are added. The
preview also shows the active FOS state, clip, wrap mode, 0.1 s blend and timed
event cues from the controller table.

The round-trip projection uses the XY plane at 150 pixels per source unit
(effective 100 pixels per model unit including the prefab 1.5 root scale), with
image Y pointing down. The exported runtime appends the opening pose to close
each loop.

### Artwork and export

`../legendary/cast.json` contains attachment pivots in 160 × 300 portrait coordinates.
Each entry owns five consecutive cells of `cast.webp`, read across 21 columns in the order
far arm, far leg, near leg, chest with head, near arm. Snip Snip uses only the first three slots.
Keep the catalog and texture in the same order. Export the selected JSON and atlas with
`cast.webp`. The browser study uses Rigby2D and requires no Unity installation.

Only Snip Snip uses this sheet in the lab. The original cast order still resolves numbered
links such as `?dweller=card-52` to their modular characters.

## Butch walk

Open [Butch](http://localhost:5174/dev/dweller-motion-lab?dweller=butch) for the traveling walk.
Toggle **Travel** to inspect it in place. The 28 intervals cover 0.9333 seconds
(`ANI_Dweller_Man_Walk02`). To reproduce travel outside the lab, advance the root
160 rig units per cycle in the facing direction; the preview supplies horizontal
movement and wraps offscreen.

Butch uses the `L_Butch` preset. The original travel study is archived in `docs/assets/dweller-rig/`.

## Artwork

The preview uses the generated WebP pages, `weapons.png` and `../legendary/cast.webp`. These are the
original sheet references for the weapon page and earlier experiments.

| Local page         | Original filename                                         | SHA-256                                                          |
| ------------------ | --------------------------------------------------------- | ---------------------------------------------------------------- |
| outfits.png        | Mobile - Fallout Shelter - Items - Male Outfits.png       | 6512282686049253ee024121f0d6f8e329064a3e65cfa0c732f392f0e8b8a875 |
| outfits-female.png | Mobile - Fallout Shelter - Items - Female Outfits.png     | af363a80dd9caf5704910caee7bb0a2bd46b04995dcad39774deb107113710c2 |
| accessories.png    | Mobile - Fallout Shelter - Items - Outfit Accessories.png | a21934bedb21372637a6dc049024161db2ce8dc585c2118a13900af7394c75ac |
| weapons.png        | Mobile - Fallout Shelter - Items - Weapons and Items.png  | 5e1673111962eefef52f85f7941a222cf3429be5ba70afa9f712a8e75fa4cffe |

`necks.png` is a three-cell skin-tone underlay drawn behind the torso collar and head to close the
transparent neck gap on the male, female and Butch equipment rigs.

`../chet-head.webp` is the existing experimental cutout of Chet. See its adjacent README for source
and extraction details. `../amata-head.png` is cropped from Amata's legendary-dweller card in
`/home/elder/Downloads/fallout-asset-batch/fos_legendary.png` (SHA-256
`f443dcd5ba8714c2d579478841eb205765248fa1a0d251f82227e5a8b26eb522`); the crop keeps the head and
neck and stops above the Vault 101 collar.

### Assembled modular characters

`scripts/build_dweller_assets.py` joins the official Fallout Shelter 2.8.0 APK pieces into complete
rigged characters and writes the generated files beside the pages above:

- `characters.webp` — lossless packed atlas of original body parts, heads, hands and optional coat panels.
- `faces.webp` — expressions, hair and headwear overlays. Eleven expressions: seven original sheets, plus fear,
  laugh, smirk and skeptical, which join the eyes of one original face to the mouth of another (`FACE_MIXES`).
  Children use only the two faces drawn for them. The page must stay under 8192 pixels tall.
- `face-details.webp` — sex-cropped face-detail masks (makeup, freckles, scars, wrinkles, eyepatch,
  face paint, glasses, goggles, monocle and masks).
- `hair-styles.webp` — sex-cropped grayscale hair layers (long, ponytail, bun, braided, dreadlocks) that
  `build-barbershop-dyes.mjs` paints into every dye sheet, gradients included. Source art only; the game loads the dye sheets.
- `raider-hair.webp` — dyed cuts, a matching beard and separate facial details.
- `outfits.webp` and `outfits-female.webp` — alternate outfits with matching gloves and skin tones.
- `tools.webp` — the 90 APK `DwellerTool` hand props (88 unique paths), exposed through the `tools` manifest.
- `toolMetadata.json` — work-tool grip anchors, tool rotations/hand poses, prefab hand anchors,
  per-state tool assignments, full-clip visibility windows and tool FX event timing, generated by
  `scripts/extract_tool_metadata.py`.
- `outfit-masks.webp` — 37 tintable `DwellerOutfitColoringMask` regions plus the `outfitMasks` source-outfit mapping; `characters.json` records each outfit's `outfitColors` palette, and masked cloth is tinted during assembly.
- `characters.json` — per-character rectangles, palette, provenance, helmet/outfit masks, source bones, local vertices and UVs.
  The two `DwellerLargeHeadgear` pieces are resolved from their source outfits: the bishop's
  `mitre` is the default headwear and the mayor's `top_hat` is layered over the monocle.

The recipes live in `scripts/dweller_characters.json`. One hundred and six entries resolve APK presets by
`UniqueDwellerData` name, covering all 105 presets (58 legendary, 20 generic and 27 quest).
S. Lyons Cross and Star Paladin Cross share the same preset. Gentleman and Red use explicit pieces
matched to their cards. Quest and generic presets keep readable lab names. A recipe can also override `outfit`, `hair`, `body`,
`helmet`, `helmetMask`, `faceMask`, `glovesOpen`, `glovesFist`, `skin`, `hairColor`, `sex` or
`expression`. Add an entry and rerun:

```sh
uv run --with UnityPy --with pillow --with numpy python scripts/build_dweller_assets.py \
  --out frontend/packages/rigby2d/assets/rigby
```

The default `--bundle` points at the local extracted APK (`data.unity3d`). The builder consumes
all 12 APK piece classes (831 records, 767 unique paths): outfits, bodies, hair, faces, masks,
helmets, helmet masks, glove/hand poses, large headgear, tools and outfit coloring masks. It reads
the male and female avatar meshes from their skinned renderers. It projects each quad onto the
512×256 sheet using the mesh UVs. Inverse bind matrices locate the joint centres. Local positions
are relative to pelvis height, with the longitudinal axis of each limb expressed as a fraction of
the distance to its child joint. This lets the same attachments fit the equipment skeleton.

The builder assigns connected artwork to the matching UV region and falls back to the tinted
body for uncovered slots. It checks coverage at both ends of the arm segments and at each wrist.
The thigh, shin and foot use the complete source quads. The thigh draws over the shin
and the shin draws over the foot, preserving details that cross a joint.
Boots follow their animated ankles and coat panels follow the two skirt joints.
The generated files must be rebuilt together. A new sheet layout or source mesh topology
requires checking the importer. Face layers still follow the shared head canvas conventions.

Walk and Run use half the original vertical pelvis travel, including armed variants.
Each boot has support points derived from its opaque pixels. A two-bone solve bends the knee
when a rotated boot crosses the floor, preserving the ankle's horizontal position and shoe angle.
Toggle **Original APK stride** to compare the extracted tracks at the current playback phase.
The selected motion is included in the exported JSON.

After rebuilding faces or hair styles, run `node scripts/build-barbershop-dyes.mjs` from `frontend/` to refresh the dyed layers.

### Ghouls, super mutants and synths

`race-*.webp` and `races.json` hold the non-human bodies, exposed as `@fallout/rigby2d/races`. They are the
original dweller pieces with another skin: the game's own ghoul mask, feral ghoul, Gen 1 and Gen 2 synth art, and
its own expressions, hair, hats and outfits. The game has no super mutants, so theirs is the same art in green with
a heavier head, plus thicker parts at runtime (`bulk`). Rebuild from the repository root with the APK bundle:

```bash
uv run --with UnityPy --with pillow --with numpy python scripts/build_race_rigs.py
```

Each race page holds its heads, default clothes and only those wardrobe pieces that show skin. Everything else comes
from the shared outfit pages. `race-<race>-<tone>.webp` repaints a whole page in the same layout, so changing skin
tone only swaps the picture. Gen 3 synths have no art here: they wear ordinary human bodies.

### Work-tool attachment metadata

`scripts/extract_tool_metadata.py` reads the APK `DwellerTool`, `DwellerToolList` (`tool_list`) and
both avatar prefabs and writes `toolMetadata.json` beside the tool atlas:

```sh
uv run --with UnityPy --with pillow --with numpy python scripts/extract_tool_metadata.py \
  --out frontend/packages/rigby2d/assets/rigby
```

- `hands.m|w.left|right` holds the `L_Tool_Root` / `R_Tool_Root` local transforms and their
  Rigby-space `rig.offset` (px in the hand bone frame, 160 px per pelvis height), `rig.rotation`
  (degrees, counter-clockwise relative to the hand bone's X axis), `rig.flipY` and exact local axes.
  Left maps to `frontHand`, right to `backHand`.
- `tools` keys match `characters.json`'s `tools` manifest. Each entry stores `grip` (normalized
  from the tool sprite's bottom-left), source rotation `angle` (`DwellerTool.m_angle`), `handPose`
  (`open` or `fist`), muzzle `fxPoint`, `fxPool`, `fxAngle`, and the referenced `sound` event.
- `clips` lists every controller state that maps a tool, per sex: `rigClips`, `sourceClip`,
  `duration`, `wrapMode`, `hands.left|right` (`tool`, `visible`, `start`, `end`) and tool-related
  `fxEvents` from the controller table. The source `AnimationClip` assets contain no tool curve
  paths or tool visibility events, so mapped tools are visible for the whole state clip
  (`[0, duration]`) and `invisible_tool` is marked `visible: false`. States omitted from `clips`
  have no tool mapping.

To position a tool sprite on a hand bone, scale its source rect to the desired `(w, h)` and use
`P = [(0.5 - grip.x) * w, (0.5 - grip.y) * h]`, `a = (rig.rotation - angle) in radians`,
`sy = rig.flipY ? -1 : 1`; the Rigby attachment offset is
`[rig.offset.x + cos(a) * P.x - sin(a) * sy * P.y, rig.offset.y + sin(a) * P.x + cos(a) * sy * P.y]`
with `rotation = rig.rotation - angle`, `scaleX = 1` and `scaleY = sy`.
`../../src/toolMotion.ts` implements this calculation; `createStudySkeleton` attaches
`workToolLeft` / `workToolRight` slots and drives their visibility and hand poses from the clip
metadata, and production humanoid rigs include `tools.webp` in their loaded atlas pages.

The lab opens on Piper. The builder packs expression and hair/headwear layers separately,
deduplicates identical textures and uses the same head mesh for both layers. Open helmets
resolve their `DwellerHelmetMask` alpha to clip hair cleanly, while opaque helmets can hide an
expression. Choose No headwear to inspect it. The motion lab also exposes a **Tool prop** picker
for the 90 extracted `DwellerTool` sprites.

Use **Close-up** to inspect the lower lip and ears. Hair and hats cover earrings.
Choosing a raider cut removes the hat. Putting on a hat restores the original hair.
The male **Mohawk + beard** preset replaces the original facial overlay.
The hand-authored `adornments.svg` holds the jewelry and tattoo layers. Try Raider
for torso ink or Combat armor for both arm sections. Selections stay in the lab
and can be exported with the rig.

Outfit and Headwear are independent. For a complete set, select the matching helmet in
Headwear. The builder resolves these helmets from outfit references in the bundle.
`../../src/studyWeapons.ts` defines the weapon sheet bounds, grip, scale and hand offset.
The grip determines which source clips play for idle, walk, run, attack and hit reactions. Firearms
use the gun or rifle source sets; melee weapons (bat, cleaver, sword, pipe, pickaxe, hydrant, knife)
use their dedicated locomotion, combo and reaction clips.

Use `?dweller=piper`, `?dweller=butch`, `?dweller=amata`, `?dweller=lucy` or `?dweller=snip-snip`.
The modular rigs use `../legendary/avatarMotion.json`, generated by
`scripts/extract_fallout_dweller_motion.py` alongside the simpler motion banks. The extractor
samples all 17 avatar joints at 30 Hz. Each track contains local X and Y in units of resting
pelvis height, then rotation in degrees. Constant channels store one value. Bone lengths and
the torso and skirt offsets come from each prefab's bind pose. The lab still supplies weapon
art, grip offsets and hand pose selection. `?dweller=legendary&cast=red`
opens modular Red.

## What is exercised

- The real Rigby2D v0.3.0 runtime, pinned in `frontend/packages/rigby2d/runtime` with upstream licenses.
- Seventeen avatar joints, separate draw-order slots, 19 alternate outfits plus a female-only maternity
  outfit, 19 headwear choices (12 shared plus 7 human-only APK pieces) and 19 weapons (12 firearms
  plus 7 melee weapons), plus child/teen
  humanoid recipes from the APK child costume and face sets.
- 112 modular humanoids generated by
  `scripts/build_dweller_assets.py` into packed atlases with tinted skin/hair, composited head
  layers, uncovered-slot body fallbacks and optional coat panels.
- Idle/walk/attack, pause, scrub, speed, mirroring, joint overlay, and 36 independently posed actors.
- Skin swapping without changing the current pose or animation phase.
- JSON serialization and parsing through the actual runtime, including on the Reload button.
- CPU update/draw-submission measurements. These are **not GPU time or an FPS guarantee**.
- Pausing animation when the document is hidden; reduced-motion users start with playback paused.

## Limits and export

The modular humanoids use the extracted male and female avatar tracks. The controller tables are in `controllers.json`. The lab exposes locomotion,
armed locomotion, attacks and selected loops and reactions. Expressions are manually selected.
Cloth simulation, audio, automatic lip sync and gameplay event delivery are outside the preview.

Export Rig JSON and Atlas separately and place them alongside `characters.webp`, `faces.webp`,
`face-details.webp`, `brown.webp`, `raider-hair.webp`, `adornments.svg`, `outfits.webp`,
`outfits-female.webp`, `weapons.png` and `cast.webp`.
Runtime JSON round-trip is tested. Importing/editing the complete bundle in the external Rigby2D
editor is **not yet verified**.

## Production animation and development vault preview

Open `/dev/living-vault` to try Piper and Amata with companions, or use the production
rooms directly. The shared `VaultActor` and `CombatPet` components draw supported
legendary dwellers, all six pet species with their breed coats, and six raider variants built
from assembled bodies in the raider outfit with their equipped weapons. Raiders keep their
seed-stable silhouettes, use the `Raider_Special` entrance beat and their armed attack clips,
and fall back to the original variant artwork under reduced motion or unavailable WebGL.
One shared WebGL stage draws visible actors at up to 20 frames per
second, following the vault controls, travel routes, combat playback and reduced-motion
fallback. Unsupported actors keep their portraits and badges.

The `/dev/dweller-motion-lab` and `/dev/living-vault` routes remain development tools;
their shared rig modules and extracted assets now also back the production animation.
See `docs/features/ANIMATION_EXPANSION.md` for the follow-up catalog of raiders, presets and
deeper clips.
