# Living vault: dweller animation lab

Status: shipped on by default (Preferences → Living vault; never under reduced motion). The dev lab at
`/dev/living-vault` stays the place to tune motion and figure sizes.
Goal: the vault should feel inhabited, so that dwellers visibly walk, ride the elevator and do their jobs,
without new systems on the backend.

> **2026-12-21 production update:** The maintainer directed the Rigby2D character and pet rigs extracted
> from the locally supplied Fallout Shelter 2.8.0 export into the live game. Production now renders supported
> legendary dwellers, all six pet species with their breed coats, and six raider variants in vault rooms, transfers, incidents, arena and exploration scenes, with
> static portrait/image fallbacks for unsupported actors, disabled Living Vault, reduced motion and
> unavailable WebGL. Original CSS/SVG still owns fire, loot, room effects and overlays. This update
> supersedes the original-art and no-WebGL constraints in the historical rules and acceptance list below.
> The complete follow-up option catalog is in [`ANIMATION_EXPANSION.md`](ANIMATION_EXPANSION.md).
>
> **Movement polish (2026-12-21):** `RoomDwellers.vue` wraps the figure and its pet in one
> `.dweller-figure` timeline so facing, stride sway, room activity and pet canvas share a phase;
> `.arriving` pauses both the wander and figure timelines so the destination never walks backward on
> reveal. Travel ghosts mirror the same wrapper and `useDwellerTravel` passes a route-stride speed
> factor to rig ghosts. `measureWander()` measures each occupied row against real room walls to cap
> wander span, pull the pet anchor inward in tight/narrow rooms (for example Storage with two
> occupants) and suppress walk clips/sway when displacement is negligible. Living-quarters rest uses
> the rig's existing `sit` clip.

## Room routines

The vault grid and `/dev/living-vault` use the same room clock. `RoomDwellers.vue` measures
the available space between neighbours and walls, places fixed panels where they fit, and
sets facing and travel. `roomMotion.ts` selects clips from the CSS animation phase. Keep
its walk intervals (10–30% and 70–90%) aligned with the wander, stride and facing keyframes.
The middle 40% is for stationary activity. A tight slot can skip walking entirely.

- Work loops come from `roomWorkClips.json`, extracted from the APK's `RoomDwellerPosition`
  components and keyed by room, merged width, tier and ordered worker slot. Power rooms split
  their crew across computer, inventory, pipe, button and lever jobs; Diner adds cleaning,
  sit-writing, serving, drinking and butchering as it grows; Medbay, Science Lab, water,
  garden, storage, workshop, Lounge, Game room and training rooms use their authored work
  states (bartending, singing, boxing, treadmill, teaching, cards, hammering and so on).
  `roomWorkPoints.json` comes from the same components' path endpoints projected through the
  APK room scene camera, giving each worker slot its horizontal station on the rendered scene.
- Room previews use the same slot clip table as the grid. Each slot receives its own
  footprint and tier work animation.
- Granting an exit request sends the dweller through the vault door with `walkEvict`
  when the living vault is on. Their pet follows with its walk loop.
- Room walks and transfers show severe radiation first, then health below 50%, then
  high happiness. Pets keep their own gait while following the dweller.
- Pairs in living quarters face each other, trade speaking turns, then sit or doze.
  Existing relationship data adds laughter, glances, awkward pauses or arguments.
- Expressions follow activity first, then happiness during idle, walking and conversation.
  The angry and smirk faces are reserved for raiders; `faceFor` never returns them.
  Non-legendary residents keep their existing portraits.
- Work points in `roomMotion.ts` are horizontal percentages of the room art by tier and
  merge width. Project them through the centered cover crop before selecting a station.
  Dogs and cats share the arena frame proportions for movement and combat.
  Walls, pets and adjacent workers limit travel, so a worker may face a distant machine
  and use a local panel instead of reaching it.
- Training room activities still choose the CSS station and wander role, while the rig work
  clip comes from the room's footprint/tier slot table.
- Fire interrupts work with a two-handed extinguisher and a crouching pet. Intruders still trigger
  combat. Victory and defeat briefly override the normal routine.
- Cats and dogs follow their owner and cycle through species-specific idle clips.

These routines are cosmetic. The Rigby2D renderer layers gestures on the existing poses
and draws held props at the hand joint. Unsupported residents keep their portrait fallback.
Run `tests/e2e/living-vault.spec.ts` to check the room clock and incident transitions.

## Vault entrance

Every floor is drawn with `ENTRANCE_UNITS` extra columns on its left; saved room coordinates do not change.
The top floor's strip is `VaultEntrance.vue`: residents without a room wait there, five shown and the rest behind
the "waiting" badge, which opens the unassigned list. Dropping a worker on it unassigns them. Walks between the
entrance and a room open the vault door; explorers leave and return past the left edge. Door attackers cross the
strip for `ENTRANCE_RUN_MS` before the vault door room draws them, and the fight's clock starts that much later.
While an upgraded door holds (`useDoorHold`), attackers bang on it from the strip and the door room stays calm.
Art: `scripts/build_vault_entrance.py`.

## Ground rules (read first)

1. **Art:** original CSS, SVG, AI dweller portraits, room backgrounds and Iconify icons remain the static
   fallback layer. Animated actors use the locally supplied Fallout Shelter 2.8.0 rigs/atlases under
   `frontend/packages/rigby2d/assets` (maintainer-directed for this rollout), rendered through the
   shared `VaultActor` / Rigby2D pipeline. Do not substitute unrelated external art; keep fallbacks intact.
2. **Where it lives:** the labs (`/dev/living-vault`, `/dev/dweller-motion-lab`) remain development routes
   and share the production components. Production follows the Preferences switch
   `visual-effects:living-vault` (`useVisualEffects().livingVault`, on by default) and never runs the
   animated rigs under `prefers-reduced-motion`.
3. **Ownership** — The dwellers module owns Vue components, visibility, fallbacks and the
   `models/vaultRenderer.ts` adapter. The private [@fallout/rigby2d package](../../frontend/packages/rigby2d/README.md)
   owns skeletons, animation tracks, atlas loading and the shared WebGL stage. Keep the adapter
   behind the dynamic import in `VaultActor.vue` so static views can skip the renderer.
4. **One implementation:** the lab drives the *same* composables and CSS that production uses
   (`useDwellerTravel.ts`, the wander CSS in `RoomDwellers.vue`), so whatever looks right in the lab ships
   by flipping the switch. Don't fork a lab-only copy of the motion code.
5. **Performance:** animate `transform`/`opacity`/`translate`/`scale` only; no layout reads inside
   animation frames; pause everything when `document.hidden`; the full lab scene (about 3 floors and 12
   dwellers) must stay smooth on a mid laptop. The Web Animations API and CSS keyframes are enough; don't
   add a dependency.
6. **Repo rules:** single quotes, no semicolons; repo components (`Button`, `Switch`, `Card`, …), never a
   raw `<button>` (`node scripts/check-raw-controls.mjs`); Tailwind utilities plus scoped CSS, with
   `:style` only for per-dweller CSS custom properties; `pnpm run icons:subset` after adding icons.

## Lab page: `/dev/living-vault`

`frontend/src/modules/dwellers/views/LivingVaultLab.vue`, registered next to the other dev routes with
`devTitle` and `devDescription` meta so it lists itself on `/dev`.

- **Scene:** a fixture vault of four floors laid out with the real grid constants from
  `rooms/models/grid.ts` (`UNITS_PER_ROOM`, `SHAFT_X`, room widths 1, 2 and 3), with the elevator shaft at
  `SHAFT_X`, a vault door on the top floor and room backgrounds from `roomGridImages.json`.
- **Rooms:** room cards render real `RoomDwellers`-style avatars with `data-dweller-id`, so
  `useDwellerTravel` finds them exactly as it does on the real grid.
- **Dwellers:** load portraits from `GET /api/v1/dwellers/read_data/` when the local backend is up (as
  `AssetGalleryView.vue` does), else use `DwellerPortrait`'s fallback. The lab includes 19 residents with
  room, level, activity and facing.
- **Controls:** room tiers 1–3, play/pause; speed (0.5×, 1×, 2×); simulate reduced motion; "move a random dweller";
  "move to…" for a chosen dweller; "send to the wasteland" and "come home"; "room-seeking burst" (four
  simultaneous moves); a debug overlay that draws the route polyline.

## Animation work, in priority order

Each step is a separate commit, so it can be judged and kept or dropped on its own.

1. **Routed walk.** Replace the straight-line ghost in `useDwellerTravel` with a route: walk along the
   floor to the shaft, ride the elevator vertically, then walk to the target room. When the rooms share a
   floor, walk straight along it.
   - Put the geometry in a pure, DOM-free helper, `dwellers/utils/travelRoute.ts`, that turns from and to
     rects plus the shaft x into waypoints. Unit-test it.
   - Walking speed is constant in px/s; the ride is slower and has its own easing. Cap the total at about
     4s, scaling speed up for long trips rather than lengthening them.
   - Face the direction of travel on each leg. While riding, face forward with no bob.
2. **Walk feel.** Make the walk read as walking:
   - a step bob tied to distance, not time;
   - ±3° sway;
   - a small squash on footfall;
   - a soft ground shadow (an SVG or CSS ellipse) that stays on the floor line while the body bobs.
   The same feel applies to the in-room wander from the prototype.
3. **Doors and the wasteland.** Avatars enter and leave a room through its edge, clipped by the room box,
   not by fading in mid-room. Sending a dweller to the wasteland walks them to the vault door, which
   opens (an SVG cog door rotating). Coming home plays the reverse. The lift doors play the
   original APK clip and part at the boarding and arrival floors (`scripts/build_elevator_doors.py`).
4. **Working idles by room type.** Small, original, CSS/SVG overlays near the avatar, at most one per
   dweller, staggered by the id seed:
   - production rooms: a tool glint or progress tick;
   - training rooms: rep bounces;
   - living quarters: a slow breathing scale and occasional "z";
   - medbay and science: a flask bubble;
   - idle or unassigned: looks around, turning left and right.
   - Map room types through the existing room category data. Don't hardcode names twice.
5. **Arrival beat.** On arrival, a one-shot settle squash and a tiny dust puff. Skip it when reduced motion
   is simulated.

Out of scope: a real frame-by-frame walk cycle, sound, and canvas or WebGL rewrites. Backend changes are
out too: room changes already arrive through the roster (`useVaultRoster`).

## Incidents in the room

Only with the living vault on; the FIGHT badge, its click and its pulse stay as they were. All of it is
frontend-only and reads the incident data the grid already has.

- **Invaders** (`RoomIncidentLife.vue`): one to three creatures by difficulty (`invaderCount`), using the
  existing creature art at dweller-relative scale, entering from the side away from the elevator shaft
  (`entrySide`). Burrowers (radroaches, mole rats) rise from the floor. One falls each time progress
  passes another share of the target (`invadersDown`). Raiders look angry while defenders stay neutral until hit.
  Melee raiders lead and remaining invaders close the gap. The shared room clock (`useRoomExchange`) alternates strikes, pet lunges, hit
  reactions and recovery. It never awards kills or changes health. Raiders use their variant
  weapons. Legendary defenders use representative gear from the roster's `weapon_type`
  (pistol, laser pistol, bat or minigun) and fight unarmed if no category is available.
- **Creature attacks** use the original articulated SVG in `VaultRoach.vue` for insects
  and assembled images for other species. Each slot limits the artwork width.
  On the shared strike clock, `roomEffects.ts` uses the mouth or claw position relative
  to the feet to aim at the defender on either side. Radroaches skitter, mole rats leap,
  and ghouls and deathclaws leave claw marks. Check both Medbay and Living Quarters
  in the lab after changing image padding or proportions.
- **Weapon effects** use the projected barrel position on the animated rig. The room clock
  fires a tracer, laser, shotgun spread or minigun burst 160 ms before contact. The same
  attacker and target drive the impact spark and hit pose. Melee hits skip the projectile.
- **Fire**: original SVG flames and heat whose height follows containment (`fireIntensity`); rooms the fire
  has spread next to only warm up.
- **Residents** (`RoomDwellers.vue`): while the incident in their own room is active or spreading, they
  stop work, face the threat and brace. After it ends, the store's aftermath record drives a short cheer
  or slump, and a glint marks loot until it is collected.
- **Lab**: `/dev/living-vault` starts any incident type in any room, then steps it (defeat one / contain
  fire), resolves or fails it, and collects the loot.

## Tests and checks (run in `frontend/`)

- Unit tests:
  - `travelRoute` covers same floor, cross floor (left to right and right to left), the shaft room
    itself, and the time cap;
  - extend `tests/unit/modules/dwellers/composables/useDwellerTravel.test.ts` for the routed path and for
    cleanup when the destination unmounts mid-walk;
  - a smoke test that the lab view mounts.
- `pnpm run lint`, `pnpm run typecheck`, `pnpm run test:run --changed master`,
  `node scripts/check-raw-controls.mjs`, then the full `pnpm run test:run` once at the end.
- Production behavior with the switch **off** must be byte-for-byte unchanged: no new listeners, no
  timers, no DOM nodes.

## Handoff

- **Branch:** work on `feat/living-vault-lab` (based on `feat/living-vault-prototype`, PR 1917). Commit per
  step with `feat(dwellers): …` messages.
- **Don't:** push, open PRs or merge. Claude reviews the branch, runs the checks above and the
  acceptance list below, and hands it to the maintainer.

### Acceptance list (final check)

- [ ] `/dev/living-vault` is listed on `/dev` and absent from a production build (`pnpm run build`,
  then grep the dist output for `living-vault`).
- [ ] No asset added outside original SVG/CSS; `git diff --stat` shows no new raster files except
  ones the maintainer approved.
- [ ] Production with the switch off: no visual or behavioral change on the room grid.
- [ ] Reduced motion (real or simulated): no motion at all, and moves still update instantly.
- [ ] Twelve dwellers, a room-seeking burst at 2×: no stuck ghosts, no hidden avatars left behind, and
  no console errors.
- [ ] Drag-and-drop, tap-to-move and keyboard selection still work while avatars animate.
- [ ] Full test suite, lint, typecheck and raw-control check are green.
