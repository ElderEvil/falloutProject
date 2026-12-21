# Animation rollout follow-up: every available option

This is the follow-up catalog after wiring the existing Rigby2D animation pipeline through the
production game views. It inventories the locally supplied Fallout Shelter 2.8.0 extraction so the
next animation batches can be chosen without re-discovering the APK.

Current branch wiring covers the 52 assembled humanoids plus Snip Snip, cats and dogs, and seven
production surfaces: Living Vault rooms and transfers, incidents, Arena ring, arena preview,
wasteland exploration, trivia encounters, and room dweller slots. `CombatPet` drives companions in
all of those views.

## Current coverage

- **Actors wired:** 52 assembled humanoids from 49 `UniqueDwellerData` presets plus two explicit
  recipes, Snip Snip, cats (22 bones / 19 clips / 7 coats), dogs (20 bones / 38 clips including 19
  floppy-ear variants / 7 coats).
- **Surfaces wired:** `RoomDwellers.vue` production slots, `useDwellerTravel.ts` transfer canvases,
  `VaultActor.vue`, `CombatPet.vue`, `ArenaRing.vue`, `ArenaPreview.vue`, `IncidentScene.vue`,
  `WastelandScene.vue`, `TriviaEncounterScene.vue`, `RoomDwellerSlot.vue`.
- **Fallback behavior:** unsupported actors keep their portrait/badge, Living Vault off keeps the
  static path, reduced motion skips rig initialization, unavailable WebGL stays on the portrait
  fallback, and hidden actors stop rendering.
- **Launch method:** one lazy-loaded renderer module and one shared offscreen WebGL stage, drawn at
  up to 20 fps, with the shared `VaultActor` canvas/visibility wrapper.
- **Clips used in production:** idle, walk, attack and hit (with `VaultActor` also able to expose any
  named rig clip through its `clip` prop). The full extracted library contains **471 clips** across
  17 legacy controller mappings and 13 families.

## Follow-up option 1 — every pet species

The APK contains six pet species. Cats and dogs are wired; the other four reuse the same sampling
approach but need species entries in `scripts/extract_pet_motion.py` and `dev/models/petRig.ts`.

| Species | Bones | Playable clips (excl. carrier spawn) | Coats / art | Notes |
| --- | ---: | ---: | --- | --- |
| Cat (wired) | 22 | 19 | 7 coats from `atlas_Cat_01` | 3 attacks, fight stand, 11 idle variants, stand/sad, walk/run |
| Dog (wired) | 20 | 38 | 7 coats from `atlas_Dog_01` | 19 upright + 19 floppy-ear clips; 5 coats use floppy tracks |
| Macaw | 16 | 22 | `atlas_Macaw_01`, `Pet_Macaws_*` | Ground/fly walk, run-fly, fly transitions, 11 idles, 3 attacks |
| Mini Deathclaw | 21 | 9 | `Pet_MiniDeathclaw_*` | Stand/sad/walk/run, 3 idles, fight stand and attack |
| Rollerbrain | 7 | 12 | `Pet_Rollerbrain_*` | Stand/sad/walk/run, 4 idles, 3 attacks and fight stand |
| Floating Drone / Alien Drone | 9 | 8 | `atlas_FloatingDrone_01`, `Pet_FloatingDrone_*` | Ground/fly walk, fly transitions, idle/stand/sad/attack |

Every extracted pet clip currently excludes the `PetCarrier` spawn clips (6 clips in total). The
production `isFlyingPet()` helper already recognizes parrots and alien drones, so the Macaw and
Floating Drone should use the flying offset behavior.

Additional pet options after the four species:

1. **Breed/name mapping:** `PetRead` has no breed field. Extend `vaultPet()` in
   `modules/pets/models/pet.ts` with every catalog breed, named companion and alternative pose, and
   surface the closest coat in the motion lab and combat. Unknown pets keep their static badge.
2. **Named companion animations:** Dogmeat, CX404, Mr. Pebbles, Stubbs, Shakespeare and other named
   pets can use dedicated look presets or the nearest coat; add a test table for each breed image
   path.
3. **Flying behavior:** hover height, banking/facing, and takeoff/landing transitions for Macaw and
   Floating Drone in arena, incidents and wasteland scenes.
4. **Pet carrier / storage UI:** use the idle/stand clips in `PetCarrierOpenModal.vue` and pet cards
   instead of static art.
5. **Pet combat semantics:** map pet attacks to `action.actor_id` hits, keep the owner’s struck pose
   separate, and add pet-specific hit/reaction feedback if a species provides a suitable clip.
6. **Pet species in the motion lab picker:** expose all six species and every coat in
   `RigbyStudyPreview.vue`, with export and round-trip tests per species.
7. **Pet inventory/animation budget:** evaluate one shared stage cost with several pets in a crowd;
   cap offscreen/invisible pet ticks and consider a lower update rate for tiny pet canvases.

## Follow-up option 2 — raiders

The APK does not ship a separate raider skeleton. Raiders are revealed as **dweller rigs wearing
the `raider` outfit**; the clip library contains `ANI_Dweller_Man_Raider_Special` and
`ANI_Dweller_Woman_Raider_Special`, and the assembled wardrobe already has `raider` entries for
every one of the 52 humanoid bodies.

Existing production presentation to replace or keep as fallback:

- `frontend/src/core/utils/creatureAssets.ts` defines six named raider variants:
  `sable`, `rook`, `jinx`, `gristle`, `brick`, `cutter` (`RAIDER_VARIANTS`, asset version 5).
- `TriviaEncounterScene.vue` uses `image_url` / `alt_image_url` through `pickRaiderPose()`.
- `IncidentScene.vue` shows the `raider_attack` threat; `RoomIncidentLife.vue` renders the invader
  pack for living-vault raids; `ArenaRing` and `ArenaPreview` accept `raider` creature keys.

Implementation path:

1. Add raider look helpers built on `createStudySkeleton(body, false, { outfit: 'raider', ... })`
   (male/female body variants, angry/neutral expression, six variant color/outfit combinations).
2. Wire the threat/attacker clips (`idle`/`attack`/`hit` via `combatActorClip`) into
   `IncidentScene.vue`, `RoomIncidentLife.vue`, `ArenaRing.vue`, `ArenaPreview.vue` and
   `TriviaEncounterScene.vue`, keeping the existing variant image as the placeholder fallback.
3. Use the two `Raider_Special` clips for the raid entrance/special beat and map armed attacker
   states if the incident action payload identifies a weapon.
4. Support multiple raiders in one room with independent phase offsets and staggered facing.
5. Add a raider branch to the follow-up test matrix: variant mapping, two-gender raid, incident
   attack/hit/idle, trivia fallback and reduced-motion fallback.
6. If exact card variant looks are required, extract the six raider art sheets into the same
   `StudyLook` format rather than tinting one outfit; keep the original variant art available while
   that work is pending.

## Follow-up option 3 — more dwellers and presets

The APK has **105 `UniqueDwellerData` presets**: 58 legendary (`L_*`), 27 quest (`Q_*`) and 20
generic/template presets. The current character builder uses 49 legendary presets for the 52
humanoids (two characters share a preset and two are explicit recipes) plus Snip Snip.

### Unused legendary presets (9)

`L_Cait`, `L_GhoulKing`, `L_HankNewVegas`, `L_LiamBinet`, `L_LucyNewVegas`, `L_OrionMoreno`,
`L_OverseerClaff`, `L_TheGhoulNewVegas`, `L_Zeke`.

### Unused quest presets (27)

`Q_ENC_AngryOldWoman`, `Q_ENC_BlueGuy`, `Q_ENC_Bounty Hunter`, `Q_ENC_CrazyOldMan`,
`Q_ENC_DwellerRetireeWoman`, `Q_ENC_ExperimentLady`, `Q_ENC_ExperimentMan`, `Q_ENC_GhoulScavenger`,
`Q_ENC_GrumpyOldMan`, `Q_ENC_JackallGrind`, `Q_ENC_MelancolicOldWoman`, `Q_GhoulSalesperson`,
`Q_INS_CourseX2Square`, `Q_INS_CovenantLeader`, `Q_INS_ElderMaxson`, `Q_INS_GenericRailroad`,
`Q_INS_Paranoiac`, `Q_INS_VictoriaWatts`, `Q_INS_Wyatt`, `Q_MrManager`, `Q_NCR_LadyRanger`,
`Q_NCR_LadyRanger2`, `Q_NCR_ManRanger`, `Q_NCR_ManRanger2`, `Q_NVB_Slave01`, `Q_NVB_Slave02`,
`Q_NVB_Slave03`.

### Unused generic presets (20)

`ClericMale`, `ComedianMale`, `EmpressFemale`, `EngineerFemale`, `GreaserMale`, `KingMale`,
`KnightMale`, `LibrarianFemale`, `MovieFanFemale`, `NinjaMale`, `PrinceMale`, `ProfessorMale`,
`ScifiFanMale`, `SlasherMale`, `SoldierFemale`, `SportsFanMale`, `SurgeonFemale`, `SurvivorMale`,
`TheMayorMale`, `WrestlerMale`.

Options:

1. **Complete preset roster:** add recipes for the nine unused legendary presets first (they are
   named characters with known outfits/weapons), then the 20 generic presets for random dweller
   variety, then the 27 quest presets for encounter/NPC scenes. Each recipe resolves through the
   same `build_dweller_assets.py` pipeline; the local extraction catalog already resolves every
   preset’s outfit, hair, body, face mask, hands, skin/hair color, SPECIAL and card weights.
2. **Complete piece coverage:** the local piece catalog has **767 unique pieces from 831 records**
   across 12 classes; the current builder consumes 630 records across its ten `PIECE_CLASSES`.
   Remaining source classes are 90 `DwellerTool` pieces, 74 `DwellerHelmetMask` pieces (short UV-only
   records) and 37 `DwellerOutfitColoringMask` pieces. Adding them enables tool/weapon visuals,
   helmet-mask clipping and outfit recolouring for more outfits.
3. **Children and teens:** the APK has child faces (`Female/faces/child*.png`,
   `Male/faces/child*.png`), child outfits and masks, and `ANI_Dweller_Boy_Incident_Run` /
   `ANI_Dweller_Girl_Incident_Run`. Build child/teen proportions and a child preset recipe; use the
   existing child/teen production silhouettes as fallback.
4. **Customization-aware actors:** expose the full 18 outfits, 12 headwear choices, 5 expressions
   and color masks per actor (current production actors use original/default looks). This also
   enables equipped outfit/weapon state from saves to match the rendered actor.
5. **Generic random dwellers:** once the 20 generic presets are assembled, select from them for
   non-legendary dwellers instead of portrait-only fallbacks; add stable per-dweller model mapping
   so a save’s appearance is deterministic.
6. **Snip Snip and large headgear:** the robot rig already exists; expose both tool toggles as props
   in combat/wasteland and check the two `DwellerLargeHeadgear` pieces for unique hats.
7. **Per-character aliases:** the production vault has three display-name aliases (`Colonel
   Autumn`, `Dr. Li`, `Elder Lyons`) plus backend naming differences. Keep an explicit alias table
   and add tests as new presets are wired.

## Follow-up option 4 — deeper clip and equipment coverage

The complete clip library has 471 clips across these families:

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
| Mysterious | 7 | Bar/elevator/hidden/idle/walk/wall/win |
| Nuka Quantum | 6 | 4 actions including rush and face reconstruction |
| Hang | 6 | Left/mid/right hang poses |
| Vehicle | 3 | Nuka Truck coming/idle/leaving metadata-only clips |

Options:

1. **Room activity to rig clips:** map production room categories/abilities to work clips
   (`bartender`, `chemistry`, `hammering`, `dancing`, `sit`, `talk`, `eating`, etc.) instead of the
   current generic `work` loop; keep the CSS activity accents as overlays.
2. **Weapon-aware combat:** `studyWeapons.ts` already defines 12 firearms (pistol, revolver, scoped
   revolver, laser pistol, alien blaster; hunting/assault/sniper/shotgun/combat shotgun/lever-action/
   laser rifle). Map equipped weapon category to gun/rifle/melee controller clips and render the
   weapon attachment during attacks.
3. **Locomotion states:** use `walk_happy`, `walk_unhappy`, `walk_concussed`, `walk_crippled`,
   `walk_poisoned`, `run_evict`, `walk_evict` based on dweller health/happiness/status; use
   `pregnant_incident_run` and incident reactions in room scenes.
4. **Incident/death/level-up reactions:** wire `extinguish`, `fight_kick`, `sheathe/unsheathe`,
   `death` and `level_up` clips to existing incident/outcome/notification beats; progression
   visibility still follows the existing modal/toast contract.
5. **Raid and mysterious visitors:** use `Raider_Special`, mysterious clips and `Nuka Truck` metadata
   as separate flavor actors where those events exist, with explicit fallbacks when no legacy
   curves are available.
6. **Full 17 controller states:** the motion lab already exposes all 17 mapped controller states;
   production currently uses a subset. Use the controller event tables for audio/action timing.

## Follow-up option 5 — remaining game surfaces and actors

Priority order for extending wiring beyond the current seven surfaces:

1. **Raid viewer / defence preview:** animate the challenger and door guards in
   `RaidFightViewer.vue` / `RaidDefencePreview.vue` if they carry fighter identity; otherwise add
   a compact staged fight using the existing raid journal events.
2. **Vault door and unassigned dwellers:** animate the explorer figure in `VaultDoor.vue` and
   `ExplorerCard`/`ExplorerSummaryCard` when the figure is large enough to read; keep small rows as
   portraits.
3. **Map/vault markers:** low-priority; markers are icon-sized and should stay static for legibility.
4. **Chat/detail portraits:** keep static portraits for text-heavy surfaces; optionally use idle
   loops only in a large focused pane.
5. **Creature enemies:** the APK contains additional fighter rigs/clips beyond pets:
   Ghoul (12 clips), Mole Rat (12), Protectron (7), Mr. Handy (13), Deathclaw boss (4) plus
   `RadroachFighter`, `DeathclawFighter`, `RadscorpionFighter`, `ProtectronFighter`,
   `MoleratFighter`, `SecuritronFighter` and `EyebotFighter` classes. Extending extraction to these
   would animate the existing static creature sprites in incidents, arena and wasteland combat.
6. **Audio sync:** the APK also holds 1,217 `AudioClip` objects and controller timed events;
   combine later with a curated audio subset rather than bundling everything.

## Suggested sequencing and acceptance

1. **Batch A:** remaining pets (Macaw, Mini Deathclaw, Rollerbrain, Floating Drone) + all pet breed
   mapping in the motion lab and CombatPet; test each species/coat, flying offsets, reduced motion.
2. **Batch B:** raider looks and combat wiring across incident, living-vault raid, arena and trivia;
   preserve existing raider art until each look is visually checked.
3. **Batch C:** 9 unused legendary presets then 20 generic presets; expose full preset roster in the
   dev lab and verify each assembled sprite, bindings, fallbacks and name aliases.
4. **Batch D:** complete piece classes (tools/helmet masks/coloring masks), customization overlays,
   child/teen rigs and weapon-aware combat.
5. **Batch E:** deeper clip mappings (work/locomotion/incident/death), creature rigs and optional
   audio event sync.

For every batch keep the existing invariants: static fallback for unsupported actors, no rig load
under reduced motion or disabled Living Vault, one shared stage, lazy-loaded renderer, deterministic
asset extraction, and tests for both the animated path and the fallback path.
