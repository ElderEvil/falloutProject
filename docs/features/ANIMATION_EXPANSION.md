# Animation rollout follow-up: every available option

This is the follow-up catalog after wiring the existing Rigby2D animation pipeline through the
production game views. It inventories the locally supplied Fallout Shelter 2.8.0 extraction so the
next animation batches can be chosen without re-discovering the APK.

Current branch wiring covers the 112 assembled humanoids (including child and teen recipes) plus Snip Snip, all six pet species
(47 breeds/coats), the six raider variants, and seven production surfaces: Living Vault rooms and
transfers, incidents, Arena ring, arena preview, wasteland exploration, trivia encounters, and
room dweller slots. `CombatPet` drives companions in all of those views.

## Shared animation package

The motion lab and production actors use [@fallout/rigby2d](../../frontend/packages/rigby2d/README.md).
Add new motion sources and rigs under `frontend/packages/rigby2d/`. Keep raider presets in
`frontend/src/modules/dwellers/models/raiderRig.ts` and gameplay clip selection in the app.
The [asset guide](../../frontend/packages/rigby2d/assets/rigby/README.md) covers regeneration.

## Current coverage

- **Actors wired:** 112 assembled humanoids from all 105 `UniqueDwellerData` presets (58 legendary, 20 generic and 27 quest; one legendary preset is shared by two humanoids), two explicit recipes, child/teen recipes, plus Snip Snip, and every APK pet species: cats (22 bones / 19 clips / 19 breeds), dogs
  (20 bones / 38 clips including 19 floppy-ear variants / 22 breeds), macaws (16 bones / 22 clips /
  3 breeds), mini deathclaws (21 bones / 9 clips / 1 breed), rollerbrains (7 bones / 12 clips /
  1 breed) and alien drones (9 bones / 8 clips / 1 breed). `vaultPet()` maps all 47 `PetPiece`
  breeds plus every backend catalog/named companion alias.
- **Raiders wired:** six seeded variants (`sable`, `rook`, `jinx`, `gristle`, `brick`, `cutter`)
  mapped to assembled bodies in the `raider` outfit with their reference weapons (sawed-off
  shotgun, sword, rifle, bat, pipe, cleaver). Stable cached look objects avoid renderer resets, and
  the `Raider_Special` (`CombatSpecial`) clip backs raid entrances and alternate trivia poses.
- **Surfaces wired:** `RoomDwellers.vue` production slots, `useDwellerTravel.ts` transfer canvases,
  `VaultActor.vue`, `CombatPet.vue`, `ArenaRing.vue`, `ArenaPreview.vue`, `IncidentScene.vue`,
  `RoomIncidentLife.vue`, `WastelandScene.vue`, `TriviaEncounterScene.vue`, `RoomDwellerSlot.vue`.
  Raider rigs drive incidents, living-vault raids, arena slots/ring and trivia encounters, keeping
  the existing static variant artwork as fallback.
- **Room/travel motion polish:** `RoomDwellers.vue` shares one `.dweller-figure` timeline across each
  owner and pet (facing, trailing offset, activity accents and arrival pause), measures occupant
  rows to cap wander spans and pull the pet anchor inward when walls would clip it, and suppresses
  walk clips/sway on negligible displacement. Travel ghosts mirror the wrapper, keep the pet's trail
  on the correct side and apply a route-stride multiplier to rig walk clips; rest uses `sit`.
- **Fallback behavior:** unsupported actors keep their portrait/badge, Living Vault off keeps the
  static path, reduced motion skips rig initialization, unavailable WebGL stays on the portrait
  fallback, and hidden actors stop rendering.
- **Launch method:** one lazy-loaded renderer module and one shared offscreen WebGL stage, drawn at
  up to 20 fps, with the shared `VaultActor` canvas/visibility wrapper.
- **Clips used in production:** idle, walk (including unhappy status walks), attack, weapon kicks,
  armed gun/rifle and melee attacks with combo variants, weapon-specific melee and specialist hit
  reactions, armed melee locomotion, hit and the raider `special` beat, plus the pregnant
  `incidentPregnantRun` panic sprint during emergencies (with `VaultActor` also able to expose any
  named rig clip through its `clip` prop). Event-driven room beats play `levelUp` when a resident's
  authoritative level rises and `nukaRush` / `awkward` on room rush success/failure in the grid
  rooms and open room previews, then return to the resident's normal room clip. During incidents,
  children and teens use the `incidentChildRun` panic sprint instead of fighting, pregnant
  responders keep `incidentPregnantRun`, and a responder reduced to zero HP holds `deathWasteland`
  without a weapon in the live incident scene. Armed room defenders draw with `incidentUnsheathe`
  as an intrusion opens, and live rigs play `incidentUnsheathe` / `incidentSheathe` one-shots when
  an equipped weapon changes (holding the old weapon through the sheathe). The full extracted
  library contains **244 clips per gender** across 18 legacy controller mappings and 13 families,
  plus the 10 opt-in streamed mysterious-stranger and Nuka truck driver clips.
- **Pregnancy appearance:** `DwellerReadLess.is_pregnant` marks active mothers on roster reads;
  female assembled rigs carry the APK maternity outfit (`pregnant.png`), keep their normal face,
  hair, dye and custom cut, and drop headgear while pregnant. Ordinary walking stays on the normal
  status walk; pregnant responders use the panic sprint only during incidents/raids.
- **Equipped outfits and weapons:** `DwellerReadLess.outfit_name` (and arena fighter/roster
  reads) mirrors the equipped outfit from saves, and production rigs map catalog outfit names to
  the nearest assembled wardrobe key (maternity still takes precedence). Equipping or unequipping
  gear refreshes the dweller projections so rooms update immediately. Wasteland/trivia scenes,
  room preview slots and Arena setup now carry equipped weapons alongside outfit looks.

## Follow-up option 1 — every pet species (complete)

The APK contains six pet species and 47 real `PetPiece` pieces (plus 4 placeholders). All six
rigs, every breed/coat texture and every playable clip are extracted and wired through the shared
rig pipeline, production `VaultActor`/`CombatPet`, and the motion lab picker.

| Species | Bones | Playable clips (incl. carrier spawn) | Breeds / art | Notes |
| --- | ---: | ---: | ---: | --- |
| Cat | 22 | 20 | 19 | 3 attacks, fight stand, 11 idles, stand/sad, walk/run, carrier spawn |
| Dog | 20 | 40 | 22 | 19 upright + 19 floppy-ear clips and both carrier spawns; 15 floppy-eared breeds use the paired motion set |
| Macaw | 16 | 23 | 3 | Ground/fly walk, run-fly, fly transitions, 11 idles, 3 attacks, carrier spawn |
| Mini Deathclaw | 21 | 10 | 1 | Stand/sad/walk/run, 3 idles, fight stand, attack, carrier spawn |
| Rollerbrain | 7 | 13 | 1 | Stand/sad/walk/run, 4 idles, 3 attacks, fight stand, carrier spawn |
| Floating Drone / Alien Drone | 9 | 9 | 1 | Ground/fly walk, fly transitions, idle/stand/sad/attack, carrier spawn |

The extracted pet clips include the authored `PetCarrier` spawn clips normalized as
`CarrierSpawn` (dogs also carry `CarrierSpawn_floppy` for floppy-eared breeds). `PetPiece` metadata is the source
of truth for breed sprite rects (`pet_atlas0..6`); `pets.webp` packs all 47 pieces with normalized
clip keys (`Stand`, `Walk`, `Idle01`, `Fight_Attack`, plus flight clips where the species has them).
`isFlyingPet()` keeps parrots and alien drones on the flying offset; `vaultPet()` resolves all
breeds and named companions from `petLooks.json`.

Remaining pet polish options:

1. **Flying behavior (complete):** Macaw and Floating Drone use their `Walk_To_Fly` /
   `Fly_To_Walk` takeoff/landing transitions, `Walk_Fly` hover and `Run_Fly` macaw movement clips
   across arena, incidents, wasteland/trivia scenes, room previews and Living Vault rooms. Flight
   hover height, gentle bob and facing-aware banking are styled in `CombatPet`; ground pets keep
   their planted shadows and scales.
2. **Pet carrier / storage UI (complete):** `PetFigure.vue` backs the carrier reveal
   (`PetCarrierOpenModal.vue`: the renderer plays `CarrierSpawn`, the clip's closing hop into view, once and settles into `Idle01`) and
   stored-pet cards (`StorageItemCard.vue`, `Stand`)
   with the shared pet rig, keeping the catalog image and paw fallback when Living Vault is
   off, reduced motion is set, or the pet has no rig.
3. **Pet combat semantics (partial):** `useCombatPlayback` schedules the companion strike before windup from the
   owner’s authoritative damaging `action.actor_id` across Arena, incidents and expedition sites,
   and keeps hits on the owner out of the pet’s attack state. No species ships a hit-reaction clip,
   and actual pet damage/targeting still requires server-authored combat events.
4. **Pet animation budget (complete):** pets in the vault grid always use the spread, batched ~10 Hz
   cadence (`'light'` in `renderer.ts`), even when few actors are visible. Fights keep the regular
   20 Hz cadence; offscreen and covered pets do not draw.

## Follow-up option 2 — raiders (complete)

The APK does not ship a separate raider skeleton. Raiders are **dweller rigs wearing the `raider`
outfit**; `Raider_Special` (`ANI_Dweller_Man_Raider_Special` /
`ANI_Dweller_Woman_Raider_Special`) is now part of `clips.json`, `controllers.json` and
`avatarMotion.json`. The assembled wardrobe has `raider` entries for all 52 humanoid bodies.

Implemented:

- `creatureAssets.ts` owns the six `RAIDER_VARIANTS` and returns cached, stable raider look objects
  with deterministic seeded variant selection and variant-level weapon kinds. Static
  `raiderVariantPath()` artwork remains the fallback.
- `raiderRig.ts` builds each variant from an assembled body wearing `raider` outfit, keeps
  `raiderAtlasPages()` in sync with `faces.webp` / `outfits*.webp` / `weapons.png`, and equips the
  reference weapon (sawed-off shotgun, sword, rifle, bat, pipe, cleaver). All six static raider
  artwork variants remain unchanged for fallback.
- `IncidentScene.vue` renders the raider threat with its rig and armed attack/hit clips;
  `RoomIncidentLife.vue` renders multiple raiders in the raided room with the `special` entrance
  beat; `ArenaRing.vue` and `ArenaPreview.vue` render raider opponents with independent facing and
  weapon-aware attack clips; `TriviaEncounterScene.vue` renders the seeded raider and selects the
  `special` clip for alternate action poses (query strings stripped before pose checks).
- Reduced motion, unavailable WebGL and disabled Living Vault keep the original raider variant
  artwork. Cached look objects and `VaultActor` model-key watches keep animations from restarting or
  flashing fallback sprites during reactive updates.
- The lab weapon list now includes four melee weapons (`bat`, `cleaver`, `sword`, `pipe`) alongside
  the 12 firearms, so raider equipment can be inspected on any body.

Remaining raider polish:

1. **Exact card-art variants:** Jinx and Brick use the assembled skin and hair closest to their cards.
   An exact match for all six (Rook's fringe, Cutter's spikes, Gristle's stubble, the rusty armour)
   needs new rig part sheets drawn from the card art.
2. **Per-variant recolor:** add tint/colour masks if distinct variant outfits are needed beyond the
   assembled bodies.
3. **Room melee grooves (complete):** rooms pass each raider's weapon, so bat, sword, pipe and cleaver
   raiders use their own attack clips.

## Follow-up option 3 — more dwellers and presets

The APK has **105 `UniqueDwellerData` presets**: 58 legendary (`L_*`), 27 quest (`Q_*`) and 20
generic/template presets. The character builder uses all 105 presets for 108 humanoids (one
legendary preset is shared and two characters are explicit recipes) plus Snip Snip.

### Legendary presets (9, complete)

`L_Cait`, `L_GhoulKing`, `L_HankNewVegas`, `L_LiamBinet`, `L_LucyNewVegas`, `L_OrionMoreno`,
`L_OverseerClaff`, `L_TheGhoulNewVegas`, `L_Zeke` are assembled in the modular roster and motion lab.

### Quest presets (27, complete)

`Q_ENC_AngryOldWoman`, `Q_ENC_BlueGuy`, `Q_ENC_Bounty Hunter`, `Q_ENC_CrazyOldMan`,
`Q_ENC_DwellerRetireeWoman`, `Q_ENC_ExperimentLady`, `Q_ENC_ExperimentMan`, `Q_ENC_GhoulScavenger`,
`Q_ENC_GrumpyOldMan`, `Q_ENC_JackallGrind`, `Q_ENC_MelancolicOldWoman`, `Q_GhoulSalesperson`,
`Q_INS_CourseX2Square`, `Q_INS_CovenantLeader`, `Q_INS_ElderMaxson`, `Q_INS_GenericRailroad`,
`Q_INS_Paranoiac`, `Q_INS_VictoriaWatts`, `Q_INS_Wyatt`, `Q_MrManager`, `Q_NCR_LadyRanger`,
`Q_NCR_LadyRanger2`, `Q_NCR_ManRanger`, `Q_NCR_ManRanger2`, `Q_NVB_Slave01`, `Q_NVB_Slave02`,
`Q_NVB_Slave03` are assembled in the modular roster and motion lab. The Bounty Hunter recipe uses
the male treasure-hunter outfit, Wyatt uses a male hair piece (the source preset points at a female
hair), and the Retiree Woman preset has no outfit reference so it uses the standard costume path.

### Generic presets (20, complete)

`ClericMale`, `ComedianMale`, `EmpressFemale`, `EngineerFemale`, `GreaserMale`, `KingMale`,
`KnightMale`, `LibrarianFemale`, `MovieFanFemale`, `NinjaMale`, `PrinceMale`, `ProfessorMale`,
`ScifiFanMale`, `SlasherMale`, `SoldierFemale`, `SportsFanMale`, `SurgeonFemale`, `SurvivorMale`,
`TheMayorMale`, `WrestlerMale` are assembled in the modular roster and motion lab.

Options:

1. **Complete preset roster (complete):** all 105 APK presets (legendary, generic and quest) are
   assembled and wired in production. Random adult humanoids use the 20 generic presets by
   sex/skin/id hash; named rare, legendary and quest-reward templates resolve to their matching
   assembled characters (including the Colonel Autumn, Dr. Li and Elder Lyons aliases and Snip
   Snip); and all 27 quest presets resolve by name through the renderer (only Victoria Watts is
   currently used by a dweller template). Regression tests guard every assembled roster name and
   every backend dweller template. Each recipe resolves through
   the same `build_dweller_assets.py` pipeline; the local extraction catalog already resolves
   every preset’s outfit, hair, body, face mask, hands, skin/hair color, SPECIAL and card weights.
2. **Complete piece coverage (complete):** the local piece catalog has **767 unique pieces from
   831 records** across all 12 classes, and `build_dweller_assets.py` now consumes all of them.
   - 90 `DwellerTool` pieces pack into `tools.webp` and the `tools` manifest, while
     `toolMetadata.json` carries the prefab hand anchors, grip anchors, rotations, hand poses,
     per-state tool mapping and FX timing; humanoid rigs expose `workToolLeft`/`workToolRight`
     slots that show the source tools during work clips (the motion lab also exposes a Tool prop
     selector and exports the tool slot).
   - 74 `DwellerHelmetMask` pieces now resolve from helmet references and clip hair inside open
     helmets during `build_head`.
   - 37 `DwellerOutfitColoringMask` pieces pack into tintable `outfit-masks.webp` with an
     `outfitMasks` source-outfit mapping for recolouring; each `DwellerOutfit` palette is
     captured in `characters.json` (`outfitColors`) and the masked cloth is tinted during
     asset assembly.
3. **Children and teens (complete):** the APK child faces, child costume sheets and
   `ANI_Dweller_Boy_Incident_Run` / `ANI_Dweller_Girl_Incident_Run` now back four assembled
   child/teen recipes (`child-male`, `child-female`, `teen-male`, `teen-female`). Production actors
   use them with the existing 0.6/0.85 figure scales; static silhouettes remain the fallback when
   rigs are disabled or for non-human children.
4. **Customization-aware actors (human presentation complete):** equipped outfit names and
   current weapons flow from saves into production rigs (with maternity precedence and
   hair/dye preservation). Saved expressions now set the resting face while action and mood
   clips keep precedence, and every human appearance-editor headgear option maps to an
   extracted APK piece (bandana, bowler hat, fedora, ushanka, beanie, newsboy cap and
   hooded coat join the shared outfit/helmet headwear). Outfit coloring masks now tint the
   masked cloth regions with each source outfit's APK color palette, so special and generic
   presets match their authored colors. Character height scales standing figures and portrait
   cells; free-form build values adjust human rig volume (slim through overweight, clamped).
   Makeup and distinguishing features map from extracted APK face masks and the lab's existing
   adornments: makeup, freckles/beauty marks, scars, eyepatches, face paint, piercings
   (earrings, septum, lip) and tattoos. `accessory` draws glasses, sunglasses, goggles, a monocle,
   surgical and bandit masks or a clown nose; the canonical names live in `face_accessory_options`
   and only AI-generated appearances set them today. Elders get wrinkles. Saved hair styles missing from the named portrait
   donors now use the sex-cropped `hair-styles.webp` layers baked into each dye sheet
   (long, ponytail, bun, braided and dreadlocks), while the existing donor layers remain for
   short, wavy, curly and buzz cuts. Eye colour has no rig artwork and remains descriptive
   only, as do features without matching art such as birthmarks and prosthetic limbs. The new
   human-only headwear pieces await a separate race-atlas rebuild; race-specific headgear and
   hair layers remain future work.
5. **Generic random dwellers:** the 20 generic and 27 quest presets are assembled, and ordinary
   adult human/synth dwellers now get a stable id-hashed generic preset across rooms, incidents,
   arena and exploration; named rare/quest templates keep their exact preset. Ghouls, super
   mutants and Gen 1/2 synths use bodies built from the original game art (30 bodies, `races.json`), with
   the same clips, expressions, hats and equipped outfits as humans and their saved skin tone. Without an
   equipped outfit they wear clothes that fit their state of being. Gen 3 synths use a human rig, so
   their identity stays hidden. Non-human children stay on the portrait fallback.
6. **Snip Snip and large headgear (complete):** the robot rig exposes both tool toggles as
   `robotTools` props on `VaultActor` / `animateVaultActor`, defaulting to both shown. The two
   `DwellerLargeHeadgear` pieces resolve from their source outfits — `mitre` for the bishop outfit
   and `top_hat` (layered with the monocle) for the mayor outfit.
7. **Per-character aliases:** the production vault has three display-name aliases (`Colonel
   Autumn`, `Dr. Li`, `Elder Lyons`) plus backend naming differences. Keep an explicit alias table
   and add tests as new presets are wired.

## Follow-up option 4 — deeper clip and equipment coverage

The complete clip library has 244 clips per gender across these families:

| Family | Clips | Examples/options |
| --- | ---: | --- |
| Fight | 232 | 120 actions covering weapon moves, idles, runs, reactions and kicks; 3 attacks per weapon, melee/rifle/gun families |
| Work | 135 | 71 actions: bar, barbershop, bartender, baseball, bicycle, bowling, chemistry, computer, dancing, factory, lab, music, pinball, pool, tailoring, etc. |
| Challenge | 22 | 12 actions: agility dodge/jump/duck/idle, endurance barrels, hacking, perception, pickaxe, rocks |
| Locomotion | 21 | 11 actions including walk/run, happy/unhappy/concussed/poisoned/crippled/evict locomotion |
| Incident | 19 | 9 actions including extinguish, fight kicks, sheathe/unsheathe, pregnant incident run |
| Death | 12 | 7 actions (default, pose, wasteland, wasteland pose, 02–04) |
| Level up | 4 | 2 actions (cheer and sitting) |
| Combat | 2 | Cowering reaction |
| Special | 2 | Man/Woman `Raider_Special` |
| Mysterious | 7 | Bar/elevator/hidden/idle/walk/wall/win — streamed Mecanim clips on the `Dweller_Mysterious_Avatar` rig |
| Nuka Quantum | 6 | 4 actions including rush and face reconstruction |
| Nuka truck driver | 3 | Coming/idle/leaving — streamed Mecanim clips on the `ANI_Dweller_Nuka_Avatar` rig, with vehicle root travel normalized to the bind root |
| Hang | 6 | Left/mid/right hang poses |
| Vehicle | 3 | `ANI_Truck_*` coming/idle/leaving — 3D truck body clips, metadata-only for the 2D pipeline |

Options:

1. **Room activity to rig clips (complete for APK rooms):** `roomWorkClips.json` maps all
   22 rooms with `RoomDwellerPosition` data — production, training, crafting, storage,
   Barbershop, Lounge and Game room — by merged footprint, upgrade tier and ordered worker
   slot. It is extracted by `scripts/extract_room_work_clips.py` from the APK room section
   prefabs, and `roomWorkClip`/`roomClip` pick each dweller's tier/size/slot clip
   deterministically (for example Diner shifts through cleaning, sit-writing, inventory,
   cooking and butchering as the room grows and upgrades; power, water, science, lounge and
   workshop behaviors use their authored controls/computer/pipes/bartender/singing states).
   Slots draw the source work tools from `toolMetadata.json` with the extracted hand anchors,
   grips, rotations and hand poses. `BuildingGun` is substituted with `workInventory` in
   fixed room slots because it travels between stations; rooms without APK position data
   (Arena, Response Station, Living Quarters social beats) keep their previous fallbacks and
   the CSS activity accents stay as overlays.
2. **Weapon-aware combat:** `studyWeapons.ts` defines 12 firearms (pistol, revolver, scoped
   revolver, laser pistol, alien blaster; hunting/assault/sniper/shotgun/combat shotgun/lever-action/
   laser rifle) plus 7 melee weapons (bat, cleaver, sword, pipe, pickaxe, fire hydrant bat, kitchen
   knife). Raider and dweller combat now map equipped weapons to dedicated melee/specialist attacks,
   combo variants, reactions, weapon kicks and armed locomotion; every catalog family exception in
   [`COMBAT_ANIMATION_MATRIX.md`](../frontend/COMBAT_ANIMATION_MATRIX.md) (pickaxe, ripper, gauss,
   railway, tranq, assaultron head, Fat Man/missile, plasma/alien/pulse, etc.) has its own effect
   profile. Remaining controller states are extracted too: unarmed/incident fight idles,
   generic/extra work loops, and the woman-only unhappy walk; duplicate state aliases reuse their
   existing clips.
3. **Locomotion states (partial):** room walks and transfers use `walk_happy`, `walk_unhappy`,
   `walk_crippled` and `walk_poisoned`; granted exit requests walk out through the vault door with
   `walk_evict`. Below 25% health the limp becomes `walk_concussed`, and a dweller whose exit
   request is unanswered stops working and waits with `idle_evict` / `walk_evict`. `run_evict`
   stays motion-lab-only because no gameplay state selects it yet. `pregnant_incident_run` and incident reactions are wired in
   room scenes.
   Expedition stat checks use the `challenge*` clips (`statChecks.ts`): the dweller acts out the
   option under the pointer or focus, then cheers or slumps on the server's `check_passed`.
   Romantic pairs in living quarters blow a `kiss` every third exchange.
4. **Incident/death/level-up reactions (complete):** `extinguish`, outcome cheers/slumps,
   room rush results, roster level-ups, youth/pregnancy panic sprints, the incident death pose,
   unarmed incident kicks and `incidentUnsheathe` / `incidentSheathe` weapon transitions are wired;
   progression visibility still follows the existing modal/toast contract.
5. **Mysterious visitors (clips extracted):** the seven mysterious-stranger clips and three
   Nuka truck driver clips are sampled from the APK's streamed Mecanim data into `clips.json` /
   `avatarMotion.json`, exposed as opt-in Flavor motions in the motion lab (`?clip=`) and kept out
   of live production rigs. Wiring the flavor actors into gameplay is still open; the 3D
   `ANI_Truck_*` body clips remain metadata-only.
6. **Full controller states (complete):** `sourceMotion` maps all 244 extracted clips,
   including all 65 work loops and 10 streamed flavor clips, and the motion lab exposes the base
   toggles, Work motion (65 loops), Challenge motion (12 states), attack/reaction/flavor selects
   and a State motion selector for the remaining status walks, weapon locomotion, incident,
   level-up, Nuka rush, hang and kiss states. The state panel shows each clip's controller events
   and their timed cues; tool props follow the work clips through `toolMetadata.json`. Further
   optional audio synchronisation remains under item 5 below.

## Follow-up option 6 — room prop animation overlays (complete)

The static APK room scenes now carry the prefab's moving props as looping WebP overlays:

- `scripts/extract_room_art.py` loads each room prefab's node tree and resolves legacy
  `Animation` components/clips onto descendant transforms (`RoomScene`), keeping the existing
  static cutaway render path unchanged.
- `scripts/extract_room_motion.py` selects clips up to 10 seconds whose first/last poses match, reuses
  the authored per-owner loop phase, samples up to 8 fps (32 frames), renders through the room camera
  at up to 918 px wide, applies the `relight_room_scenes.py` mood gain, crops to every
  pixel that differs from the still and writes 68 overlays (`frontend/public/assets/room-scenes/apk/motion/*.webp`, ~1.8 MB)
  across 17 room families (the barbershop's spinning pole does not render cleanly and stays still). Non-looping clips (for example the Nuka-Cola conveyor bottles) stay on
  the static scene rather than popping at loop wrap.
- `manifest.json` stores each asset's normalised `motion` box/duration/source clips;
  `apkRoomScenes.json` publishes the compact lookup through `getRoomSceneMotion` and
  `roomMotionBox`.
- `RoomSceneMotion.vue` cover-fits the overlay inside `RoomGridCell` and `RoomPreviewSection`
  (matching the base scene's `object-fit: cover` crop), stays behind dwellers/UI, and renders
  nothing when Living vault is off or under `prefers-reduced-motion`.

## Follow-up option 5 — remaining game surfaces and actors

Priority order for extending wiring beyond the current seven surfaces:

1. **Raid viewer / defence preview (complete):** `RaidFightViewer.vue` stages the journal
   fighters with deterministic rigs (the last revealed hit plays `attack` on its actor and
   `hit` on its target, and the outcome settles `victory`/`defeat`); `RaidDefencePreview.vue`
   shows each door guard with an `idle` rig. Both fall back to a silhouette when Living Vault
   or WebGL is unavailable.
2. **Vault door and explorer surfaces (complete):** the door-returning explorer anchors in
   `VaultDoor.vue` and the figures in `ExplorerCard.vue` / `ExplorerSummaryCard.vue` use
   `DwellerFigure` (animated `VaultActor` rig with the static portrait fallback). Small roster and
   text rows stay static portraits.
3. **Map/vault markers:** low-priority; markers are icon-sized and should stay static for legibility.
4. **Chat/detail portraits:** keep static portraits for text-heavy surfaces; optionally use idle
   loops only in a large focused pane.
5. **Creature enemies (complete):** all nine APK creature rigs are extracted and wired through
   `VaultActor`, incidents, Arena and the wasteland. `scripts/extract_creature_motion.py` now samples
   every clip from each rig's `AnimationController`: deathclaw 12, feral ghoul 12, mole rat 11,
   radscorpion 13, radroach 9, protectron 6, Mr. Handy 12, eyebot 5 and securitron 13, adding extra
   attacks and deaths plus dig-in/out, revive, extinguish, turn-on/off, go-left/right and working.
   Production wiring cycles attack/hit/death variants, plays dig-in/out for burrowing incidents and
   uses robot working, power-on/off and movement clips in Arena and incidents.
6. **Audio sync (partial):** the existing curated audio manager now backs combat impact and
   outcome cues across Arena, wasteland sites, incident scenes, visible grid skirmishes and the
   raid journal replay. Structured combat plays one weapon, creature or skill cue on impact.
   Specialist weapons (minigun, gatling, Institute rifle/pistol) add their authored follow-up shots,
   at least 60 ms apart; catch-up playback and reduced motion keep only the impact cue.
   Focused room rigs play authored work cues from the controller event table
   (`sourceCuesBetween` + `rigCues.ts`). Music also follows the source banks for category-specific
   room rush themes, the Radio Studio playlist, the Objectives report playlist and quest
   discovery/failure notifications. Quest dungeons now use per-quest location ambience beds
   (`quest_standard`, `quest_industrial`, `quest_cave`, `quest_vault` with the elevator fallback)
   plus APK room-selection, dialogue, dialogue-choice, objective-update and loot cues. A curated
   interface subset also covers stimpack/RadAway use, dweller revival, barbershop saves, room
   destroy/merge and map discoveries. The APK still holds 1,217 `AudioClip` objects; any further
   extracted audio needs an approved curated subset rather than bundling everything.

## Suggested sequencing and acceptance

1. **Batch A (complete):** all six pet species, 47 breed/coat textures, all playable clips, named
   companion aliases in `vaultPet()`, motion lab picker, and production `VaultActor`/`CombatPet`
   wiring; each species/breed has round-trip tests and reduced-motion fallback.
2. **Batch B (complete):** six raider variants, equipped reference weapons, `Raider_Special`
   entrance/alternate-pose beat, combat wiring across incident, living-vault raid, arena and trivia,
   visual QA fixes for facing/sizing/fallback sprites, and reduced-motion/WebGL fallback tests.
3. **Batch C (complete):** all 105 presets are in the dev lab and wired in production: random
   adult dwellers use the generic presets, named rare/legendary/quest-reward templates resolve to
   their assembled characters, and all 27 quest presets resolve by name (only Victoria Watts is
   currently used by a template).
4. **Batch D:** complete piece classes (tools/helmet masks/coloring masks, complete),
   customization overlays, child/teen rigs and weapon-aware combat.
5. **Batch E:** deeper clip mappings (work/locomotion/incident/death), creature rigs and optional
   audio event sync.

For every batch keep the existing invariants: static fallback for unsupported actors, no rig load
under reduced motion or disabled Living Vault, one shared stage, lazy-loaded renderer, deterministic
asset extraction, and tests for both the animated path and the fallback path.
