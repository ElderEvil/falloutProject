# Interactive Expedition Sites

Bare-bones idea + mockup for user-in-the-loop exploration dungeons in the style of the
original game (Super Duper Mart, Red Rocket gas station): a dweller discovers a
hand-authored building, the player clears it room by room through combat and
question nodes, and a finale pays a reward above the random-event budget.

Status: **backend + frontend slices experimentally implemented in PR #790** (site JSON +
`ExpeditionRun` model/migration + resolution engine + enter/resolve/retreat/current
and available-sites endpoints, all test-backed; `ExpeditionSiteModal` + expedition
site store + journal `site` icon branch). **Deferred**: automatic site-entry from
discovery events and SSE `site_prompt` (entering is explicit from the exploration
detail view for now). Raider trivia nodes and the full journey-clock pause landed
in PR #1214.
This is the original design sketch. The implemented lifecycle, cooldown, and
room-reset rules are specified in [EXPEDITION_SITES_GAPS.md](EXPEDITION_SITES_GAPS.md).
Mockup room descriptions and future integration ideas below remain proposals;
nothing here changes the random-event economy.

## 1. Why

Exploration today is fire-and-forget: send a dweller, watch the event log, collect.
The original game punctuates this with named locations where the player makes
decisions (fight, sneak, answer, loot) for outsized rewards. We have every building
block already (timed events, combat math, loot tables, discovery map links, quest
parties, reward modals) but no place where the user acts *during* an expedition.
Expedition sites fill exactly that gap.

Goals:

- Give the player 2–5 minutes of agency per site: enter rooms, resolve nodes, risk
  health/supplies for better-than-random loot.
- Reuse existing systems (combat, loot, discoveries, rewards, SSE, modals) instead of
  inventing parallel ones.
- Stay farm-proof: a site pays its big reward once per clear, then goes quiet.

Non-goals (§12 lists the rest): no real-time combat, no multiplayer, no new currency,
no changes to the random-event economy.

## 2. Concept in one paragraph

While exploring, a dweller can discover an **expedition site** (a named building with
2–4 rooms) instead of a generic discovery. Entering pauses random event
generation and freezes the journey clock for as long as the run stays open;
resolving the run restores the clock and shifts the return deadlines by the
paused duration. Each room presents one **node**: combat, choice, trap, trivia,
or finale. Choices can run stat checks and branches can award caches.
Resolving nodes advances a room cursor; the finale room pays
a **reward vault** (caps + XP + one rolled item at elevated rarity). The player can
retreat at any room boundary (keeping room loot, forfeiting the finale) or die trying
(existing dweller-death flow, no special cases).

## 3. Site anatomy

```text
Site (static definition, JSON-seeded like enemies/loot)
├── meta: id, name, flavor, min_dweller_level, biomes/tags
├── rooms: ordered list (linear for v0; branching is a later phase)
│   └── Room
│       ├── id, name, description seed
│       └── node: Combat | Choice | Trap | Trivia | Finale
└── reward_vault: budget + loot table overrides for the finale
```

### 3.1 Node types (v0 set)

- **Combat**: one enemy pack (1–3 enemies from the existing enemy table, difficulty
  pinned per room, §5). Resolved with `combat_calculator.calculate_combat_outcome`
  per enemy in sequence; defeat on any loss does not end the run — it deals damage
  and offers retreat vs. push on (see §6).
- **Choice**: 2–3 fixed options, each tagged with a SPECIAL stat and difficulty.
  Example: "Sneak past (Agility)", "Reason with them (Charisma)", "Kick the door
  (Strength)". Roll: `d20 + stat*2 >= 10 + difficulty*2`. Failure routes to a
  fallback branch (usually a combat or a trap), never a dead end.
- **Trap**: fixed
  damage range + optional radiation (reuses `apply_radiation_gain` semantics).
- **Trivia**: one of the shared raider personas poses a sequence of fixed
  multiple-choice lore questions with 2-4 answer options each. The answer key
  (`correct_option_id`) stays server-side; the player view exposes the prompt and
  option labels only, in a stable per-run hash order so the authored answer slot
  is not a tell. Entry pins `trivia_question_count` distinct question ids
  (weighted toward the site's `min_dweller_level`) and one random raider id per
  trivia room into `expedition_run.flags`, so reconnecting or re-entering shows
  the same prompts and cannot reroll them. Resolution reuses
  `POST /explorations/{id}/site/resolve` with the current room's
  `node.question_id` and the chosen option id as `choice_id`; there is no
  trivia-specific endpoint. A stale `question_id` is rejected with a 409 rather
  than judging the answer against the new question. Each correct answer advances
  to the next question; the last one pays the site reward vault once into the
  exploration haul and marks the run cleared. A wrong answer appends the raider's
  wrong line and starts the normal site combat against that raider, leaving the
  run in the room; winning pays the same vault, and a defeat follows the existing
  nonlethal DEFEATED behavior.
  The shipped trivia sites are `raider_tollbooth` (level 3+, scene
  `raider_tollbooth`, coords 44/72; 18 questions, asks 3), `outskirts_interchange`
  (level 3+, scene `outskirts_interchange`; 12 questions, asks 2), and
  `rusted_midway` (level 1+, scene `amusement_park`; 12 questions, asks 2). Each
  uses the same six raider personas (Sable, Rook, Jinx, Gristle, Brick, Cutter).
  Every question carries a 1-5 `difficulty` rating used to weight selection
  toward the site's level; `raider_tollbooth` pays 40-80 caps plus one junk item.
- **Cache rewards** live in choice branches; they are not standalone nodes.
- **Finale**: locked until all prior rooms resolve; pays the reward vault (§8) and
  marks the site cleared.

### 3.2 What v0 deliberately omits

Free-roam sites remain solo. Branching graphs, dialogue trees and consumable ammo
are outside v0. The [quest pilot](#quest-party-pilot-1649) reuses the room rules
for a separate journey owned by Quests.

## 4. Mockup site A — Super Duper Mart

Three rooms, recommended dweller level 5+, theme: raiders squatting a pre-war
supermarket, prize stock in the back.

### Room 1 — Parking Lot (Combat)

- Seed: "Shopping carts rust in rows. Movement between the burned-out cars."
- Pack: 2 × "Feral Ghoul" (difficulty 2, stock table) + 1 × "Raider" (difficulty 2).
- Victory: +XP each, small caps scatter (cache roll, common table).
- Defeat on any round: take rolled damage, offered **push on / retreat** prompt.

### Room 2 — Collapsed Aisles (Choice + Cache)

- Seed: "Shelves form a maze. Something glints three aisles down — and something
  nests above it."
- Options:
  - **Sneak (Agility, difficulty 2)**: success → quiet cache (uncommon+ table);
    failure → ambush combat (1 × difficulty-3 enemy).
  - **Loud sweep (Strength, difficulty 1)**: success → cache + bonus XP;
    failure → trap (falling shelves, 4–9 damage).
  - **Call out (Charisma, difficulty 3)**: success → a cornered scavenger trades
    (cache at rare table, costs 25 caps on the spot); failure → they flee, room
    downgrades to a plain cache.
- Regardless of path, one cache roll is guaranteed so the room never feels empty.

### Room 3 — Storage Room / Finale (Combat + Reward vault)

- Seed: "The shutter is chained from inside. The boss of the parking lot lives here."
- Boss: 1 × "Raider Boss" (difficulty 4, +50% HP flavor via max-damage bump).
- Reward vault: 150–250 caps, full XP share, one item roll at **rare-or-better**
  (weights shifted two tiers up from the standard table), plus a guaranteed junk
  bundle for crafting.

## 5. Mockup site B — Red Rocket Gas Station

Two rooms plus finale, recommended level 3+, theme: protect the pump, crack the
bunker. Smaller and earlier than the Mart — the tutorial site.

### Room 1 — Forecourt (Trap + Choice)

- Seed: "The pumps still tick over. The concrete is mined — someone improvised."
- Entry trap (4–7 damage) unless disarmed.
- Options:
  - **Disarm (Perception, difficulty 1)**: success → no damage + 10–20 caps in
    the till; failure → trap fires at half damage.
  - **Detour (Luck, difficulty 2)**: success → skip clean; failure → full trap.
  - **Tank it (Endurance, difficulty 1)**: walk through, damage reduced by
    endurance × 2 (same mitigation as combat), gain +XP grit bonus.

### Room 2 — Garage (Combat)

- Pack: 2 × "Mole Rat" (difficulty 1) + 1 × "Raider" (difficulty 2).
- Workbench flavor: victory also grants a junk bundle (garage scrap).

### Finale — Bunker Cache (SkillCheck + Reward vault)

- Terminal (Intelligence, difficulty 2): success → reward vault opens at full
  budget; failure → vault opens at half budget (never zero — see §7).
- Reward vault: 80–140 caps, XP share, one item roll at **uncommon-or-better**,
  one guaranteed stimpak (tutorial generosity, once per vault ever).

## 6. Interaction model (user-facing flow)

1. Discovery event fires as today (map link, journal entry), but flagged
   `site_id`. The event description ends with an **Enter / Ignore** prompt.
2. Enter pauses random event generation for that exploration and freezes the
   journey clock (`Exploration.paused_at`). While the run is open the tick
   generates no events and clock expiry cannot fire; recall still force-retreats
   the run. Resuming (clear, retreat, or death) clears the pause and shifts the
   journey deadlines by the paused duration. Ignore continues exactly as today.
3. Each room renders a modal: room art/flavor, node prompt, legal actions
   (fight is automatic on confirm; choices show stat + odds; retreat always
   visible at room boundaries, never mid-combat-roll).
4. Resolution appends to the exploration event log with a `site_room` marker so
   the journal, SSE feed, and triage labels keep working unchanged.
5. Progression red line: site entry, finale, and death-each surface a modal or
   toast **in addition to** the notification bell entry, never bell-only.
6. Retreat resumes the event stream and journey clock, keeps room loot, and
   forfeits the finale. Death follows the existing dweller-death flow (revival,
   trading post, bio).

## 7. Failure philosophy (no dead ends, no zero payouts)

- Every node has a defined failure branch that costs health, supplies, caps, or
  budget — never progress. A failed run is always resumable by retreating.
- Finale budget scales down on partial clears (Red Rocket terminal) but never to
  zero once the finale room is reached.
- Difficulty checks show odds before committing (stat + difficulty are visible),
  so losses feel earned, not random.

## 8. Reward economy (bare-bones v0 numbers)

All payouts assume one site clear ≈ 3× the loot of the same minutes on random
events, paid once:

| Site | Caps | XP | Item roll | Guaranteed extra |
|---|---|---|---|---|
| Red Rocket (lvl 3+) | 80–140 | 1.0× share | uncommon-or-better ×1 | 1 stimpak (once/vault) |
| Super Duper Mart (lvl 5+) | 150–250 | 1.2× share | rare-or-better ×1 | junk bundle |

Anti-farm rules:

- Every terminal run (clear, retreat, death, or expiry-driven retreat) makes
  that site quiet for the vault for 7 days. Afterward, rooms and finale reset.
- Site discovery weighting respects level gates; gray (trivial) sites for
  overleveled dwellers pay caps only, no item roll.
- Reward budgets live in server config (`game_config.exploration` sibling block),
  tunable without code changes.

## 9. State model (proposal)

New table `expedition_run` (one row per site attempt), because run state must
survive ticks, restarts, and SSE reconnects — the events JSON log is history, not
state:

```text
expedition_run
├── id, exploration_id (FK), vault_id, site_id
├── room_cursor: int (index into site.rooms)
├── status: IN_ROOM | RETREATED | CLEARED | DIED
├── flags: JSON (pending fight and credited rooms)
└── finished_at (anti-farm timestamp; NULL until any terminal outcome)
```

Static site definitions live beside the enemy/loot JSON consumed by
`data_loader` (same authoring ergonomics, no migration to add a site).

## 10. Integration seams (concrete files)

- `exploration/event_generator.py`: discovery draw gains a site-entry variant
  (level-gated, weighted like the discovery flat roll); generator stays random,
  sites stay authored.
- `exploration/event_service.py::process_event`: a future discovery-driven entry
  could emit the Enter/Ignore prompt instead of loot/combat
  handling. New `exploration/expedition.py` service owns room resolution; it may
  call `combat_calculator`, `loot_calculator`, `radiation` helpers, and
  `exploration.add_event` — no new persistence paths.
- Schemas: extend `exploration_event.py` with `SiteEventSchema`
  (`site_id`, `room_id`, `node_type`, `prompt`, `options[]`); event `type` gains
  `site`. Frontend `getEventIcon/getEventColor` gain one branch.
- Map: site discoveries reuse `register_discovery` + a `SITE` location marker
  variant; deep-link opens the site modal instead of the place card.
- Quests (optional link): site clear can satisfy a `site_cleared` requirement via
  the existing `individual_meets_requirement` path — no quest changes needed.
- Notifications: entry/finale/death notify via `notification_service` like quest
  completion does today.

## 11. API sketch (v0)

```text
POST /explorations/{id}/site/enter        -> SiteRoomView (room 0 + node prompt)
POST /explorations/{id}/site/resolve      {choice_id | confirm} -> SiteRoomView (next room or finale)
POST /explorations/{id}/site/retreat      -> SiteRoomView (room loot kept, finale forfeited)
GET  /explorations/{id}/site              -> current SiteRoomView (reconnect-safe)
GET  /explorations/{id}/site/available    -> [AvailableSiteView] (level + 7-day anti-farm filtered)
```

```text
SiteRoomView { site_id, room_index, room_name, flavor, node: {kind, prompt,
  options[{id, label, stat, difficulty, odds}], enemy_preview?}, can_retreat,
  finale_preview? }
```

SSE: existing exploration channel carries `site` event records; a `site_prompt`
push wakes the client modal. All endpoints thin (parse → expedition service →
map exceptions); service never issues raw `select()` (CRUD owns queries).

## 12. Frontend sketch (v0)

- `ExpeditionSiteModal.vue`: room card (flavor + node prompt), option buttons with
  stat/odds chips, retreat button at boundaries; resolution swaps to outcome pane
  (damage taken, loot gained) with Continue.
- The finale shows a site outcome immediately. The existing exploration return
  rewards modal shows what was actually delivered to the vault when the dweller
  gets home; site loot stays in the exploration haul until then.
- Store: `useExpeditionSiteStore` (enter/resolve/retreat/current). A future
  `site_prompt` SSE event can open this same modal when discovery offers land.
- Journal: site rooms render in `ExplorationEventLog` via the new `site` type +
  icon/color branch; loot lines reuse `getLootDisplay`.

### First playable UI scope

Keep the player flow in **Exploration detail → site modal → existing event log
and return rewards**. The map can link to the same flow when site discoveries
exist; this release does not need another dashboard or navigation section.
The lifecycle and cooldown rules are recorded in `EXPEDITION_SITES_GAPS.md`.
Effort below is incremental to those backend rules, including focused frontend
checks, not a full-project estimate.

| Surface | First playable behavior | Effort |
| --- | --- | --- |
| Exploration detail | One contextual **Enter site / Continue site** action and current-run status. Fetch for this explorer only; no badges across the entire exploration list. | Small, about half a day |
| Site modal header | Site name, room number/total, remaining exploration time, and current health after refreshing it on actions. Show that the journey clock is paused until the run resolves. Keep existing stat/odds chips; defer exact damage forecasts until the API can provide reliable values. | Small for progress/time; medium for refreshed health |
| Room outcome | After an action, show health/caps/loot changes before the next room's choices. Offer **Next room** on success, **Push on / Retreat** after a surviving combat defeat, and visible errors with a recovery path. A local acknowledgement step needs no extra resolve request. | Medium, about a day |
| Return rewards | Say **Added to exploration haul; collected on return** at site clear. Show the eventual payout in the existing return rewards modal, without implying the vault received it immediately. | Small, a few hours |
| Site picker | Show unavailable sites with a short reason: level, another explorer inside, or cooldown remaining. Add this when the backend exposes availability reasons; until then use a clear general empty state. Keep disabled sites in this picker only. | Medium, alongside the cooldown API change |
| Reconnect and expiry | Closing an open room means **Continue later**. Reopening fetches the server room for the current exploration; switching explorers never reuses another room. Show a forced retreat (recall, or expiry after the clock resumes) in the modal or toast and event log. | Medium, alongside lifecycle work |
| Notifications | Use the existing bell plus a modal or toast for entry, clear, and death. Show manual and forced retreats in the modal or toast and event log; avoid a bell alert for every room. | Medium, alongside backend terminal events |

This keeps major progression visible under the repo's notification rule.
Defer automatic discovery prompts, map markers, exploration-list badges, and
detailed damage previews until their underlying backend state exists.

### Quest party pilot (#1649)

**Pilot scope.** Six existing side quests keep their eligibility gates,
travel times and reward budgets. Each follows a linear
sequence with an explicit decision before the finale.

| Quest | Rooms in order |
| --- | --- |
| Can't Stop the Signal | Tune the receiver, cross the roof and silence a stuck transmitter |
| The De-Buggers | Flush a nest, clear the cooling duct and restart the game |
| Vault 789 | Unlock the tour, descend the lift shaft, fight a raider and recover the ledger |
| Wonders of Science | Answer a lab question, then find the scientist |
| Wonders of Nature | Cross a trap, fight the radscorpions, then reach the scientist |
| Wonders of Technology | Choose an approach, bypass a trap, fight the guards, then secure the prototype |

**Room art and dialogue.** `scripts/extract_quest_rooms.py` renders 89 APK quest room prefabs
(Standard, Industrial, Vault, Cave, RobCo and the themed quest families) into
`frontend/public/assets/quest-rooms/`; `models/questRooms.ts` maps each pilot dungeon room to
one scene. The waiting room and non-combat rooms show the scene (compact in short landscape,
hidden there when the room has options so they stay in view),
and combat passes it to `SiteCombatScene` as the battlefield backdrop.
`scripts/extract_quest_dialogues.py` extracts the six pilot quests' `QuestLoc_*` English
conversation beats into a small catalog, keeping NPC start lines and alternative reply pairs
separate; `models/questRooms.ts` maps each beat to its authored finale or intro room.
`QuestDungeonModal.vue` shows the mapped beat below the room options, with Enter first room in
the footer while waiting. Missing mappings leave the plain terminal backdrop.

**Dispatch and arrival.** From Quests, choose one to three eligible dwellers.
The quest service locks the vault and reserves the party through the existing
team flow. Pin the authored room sequence on dispatch. Replace the automatic
encounter snapshot only for these runs. On arrival the party waits for **Enter**.
Surface that action in a toast and the bell. A tick or rush can finish travel
but cannot play rooms or claim rewards.

**Persistence.** One `QuestDungeonRun` per attempt stores a run ID, vault ID,
quest ID, ordered party IDs, content version, room cursor, status, flags, turn
state, remaining supplies, pending loot and finish time. Allow one open attempt
per vault and quest. The quest link owns travel deadlines and claim eligibility.

| Run state | Allowed transition |
| --- | --- |
| Outbound | Arrival moves the party to waiting |
| Waiting | Enter the first room or retreat |
| Playing | Resolve one action, advance a room, clear the finale, retreat or lose the last fighter |
| Cleared, retreated or defeated | Stamp finish time once and begin the quest return leg in the same transaction |

**Combat.** Reuse site turns, choices, traps and trivia. Track HP and skill
charge per member. At lethal damage a member is knocked out for the rest of the
run and returns with 1 HP. Exclude them from targeting, checks and turns. The
last knockout ends the run. Spending a packed supply and applying its effect
must succeed together. Retreat and defeat retain damage and supply use, discard
pending rewards and release the team on arrival without quest credit.

**Difficulty.** Dispatch saves the quest's highest mandatory level requirement
on the run. Each encounter has one strength budget for that level, split across
its enemies, and enemy health also grows with party size. Authored trap damage
is a percentage of full health at that level. The target: an unprepared
minimum-level solo run can be lost, while three dwellers at the required level
survive the worst luck but come home hurt. `test_quest_dungeon_balance.py`
guards both ends. Runs without a saved level keep the old flat numbers.

**Audio.** The dungeon modal picks a per-quest location ambience bed from the APK ambience bank
(`quest_standard`, `quest_industrial`, `quest_cave` or `quest_vault`, with the elevator bed as
fallback for other quests). A room where somebody speaks plays the APK dialogue cue, entering the first
room or advancing without an option plays the room-selection cue, choosing a room option plays the
dialogue-choice cue, clearing the finale plays the objective-update cue, and claiming returned
quest rewards plays the loot cue only when the claim actually succeeds. Room cues replace each
other and stop on modal close; the dialogue cue stops when the conversation leaves the screen. After a fight the
vault music returns.

**Board.** Dungeons queue apart from ordinary side quests and offer one card at
a time, lowest level first. A locked dungeon keeps its card and lists what the
party still needs. With the flag off they return to the ordinary queue.

**Settlement.** Room outcomes are previews. Only a cleared party that has
returned can claim. The existing quest service's `claim_quest_rewards` owns
the transaction for quest rewards, pending loot and completion. Stage all
writes under that owner. Reject duplicate claims and stale actions under lock
using the attempt ID and expected room and turn. A rollback must leave the
claim retryable and emit no success event. Test a late failure and a rejected
claim by reloading all affected rows.

**Reconnect.** Reopen through the quest and run IDs and fetch the current
room before enabling actions. Reuse the room fields of `SiteRoomView` and
`SiteCombatView.fighters`. Keep the required `exploration_id` on existing
site responses. Quest responses use their own run identity with the shared
room fields. Render the saved party, supplies and turn after reload. See the
[combat layout](COMBAT_SURFACE_MATRIX.md#quest-party-layout-1649).

**Release gate.** The maintainer owns `FEATURE_QUEST_DUNGEONS`. The Hetzner
deployment enables it for new dispatches. Other environments default to off.
To pause the pilot, set the flag to `"false"` in the Hetzner workflow and
redeploy. For an immediate pause, also update the running `backend-env`
secret and restart both `backend` and `dramatiq-worker`. Existing dungeon
runs can finish. Ordinary quests and solo sites keep their current behavior.

Playtest with parties of one, two and three. Verify mixed knockouts,
a wipe, retreat, reconnect mid-turn, and exactly one payout after a repeated
claim. After the first cohort the maintainer decides whether to expand or
retire the pilot. Remove the flag after conversion or retirement.

## 13. Rollout plan

- **Phase 0 (this doc)**: agree on node set, anti-farm rules, reward budgets.
- **Phase 1**: site JSON + `data_loader` + `expedition.py` resolution engine +
  unit tests per node type (fixed RNG seeds) + `expedition_run` migration.
- **Phase 2**: endpoints + SSE + `SiteEventSchema` + journal rendering.
- **Phase 3**: modal + store + rewards reuse + tutorial copy for Red Rocket.
- **Phase 4**: balance pass (clear-rate telemetry per site/level), second site
  batch, branching rooms.

Test plan: unit per node (success/fail/edge), full Red Rocket run-through on
SQLite, anti-farm (reclear pays nothing), death mid-site follows existing flow,
retreat keeps room loot only, SSE reconnect mid-site recovers via `GET site`.

## 14. Open questions

1. Which party size most often runs short of supplies in the quest pilot?
2. Should Jev score riddle answers (free text) or stay with fixed options in v0?
   (Fixed options now; Jev-graded riddles are a natural phase-4 node type.)
3. Stimpak use mid-site: allow at room boundaries (recommended) or anytime?
4. Do cleared-site markers expire ever, or stay cleared for the vault lifetime?
5. PvP-adjacent content (raider boss names from other vaults)? Explicitly out
   until moderation story exists — note `content_moderation_service` (Jev spike)
   as the future gate.

## 15. Explicit non-goals for v0

Real-time or animated combat; consumable ammo; site editor UI (JSON + review);
trading site clears; leaderboard; changes to random-event weights, enemy table,
or loot tables (sites only shift weights within their own vault budget).

## 16. Dev scenario (QA playground)

`fo-cli` ships a one-shot scenario builder so a human can open the running app
and exercise the whole feature without hand-building state:

```bash
uv run fo-cli expedition-scenario setup
uv run fo-cli expedition-scenario status --vault-id <vault-id>
```

`setup` provisions a vault (a new boosted vault by default, or `--vault-id` to
reuse one), creates one level-5 dweller ("Scout Scenario") on an ACTIVE
wasteland exploration, and prints the populated site picker plus a frontend
deep-link (`http://localhost:5173/vault/<vault>/exploration/<exploration>`).
Options: `--vault-id`, `--user-email`, `--dweller-level` (default 5),
`--duration-hours` (default 1, clamped 1-24), `--preclear <site-id>`,
`--special <1-10>`.

The dweller's every SPECIAL is set by `--special` (default **5**). Five keeps
site checks differentiated (95/85/75 across the shipped difficulties) while
still winning most fights; `--special 1` exercises defeat → push-on/retreat and
death; `--special 7`+ pins every check at the 95% ceiling, which hides the odds
design rather than showing it.

Caveats:

- The game tick **pauses random events and freezes the journey clock** while a
  site run is open, so an open room cannot expire mid-visit. Resolving the run
  restores the clock and shifts the return deadlines by the paused duration.
  The default 1 hour keeps site, return leg, and rewards observable in one
  sitting; raise `--duration-hours` for longer play.
- Shipped sites exercise `combat`, `choice`, `trap`-with-options, `trivia`, and
  `finale` nodes. Cache rewards and stat checks are authored through choice
  branches.
- `--preclear <site>` inserts a completed run so the 7-day per-vault anti-farm
  lock hides the site from the picker — the demonstration of the lock.

For the raider trivia demo, `trivia-scenario` ships a narrower builder:

```bash
uv run fo-cli trivia-scenario setup
```

`setup` builds a ready-to-play Vault 666 Scout (default `balanced` profile, level
5, SPECIAL 4) with every level-eligible site available, including
`raider_tollbooth`, and prints the exploration id plus a frontend deep link:

```text
http://localhost:5173/vault/<vault-id>/exploration/<exploration-id>?siteId=raider_tollbooth
```

`--profile` selects `demo` (10/7), `balanced` (5/4), or `hard` (3/3);
`--dweller-level` and `--special` override the profile. `--vault-id`,
`--user-email`, `--vault-number`, and `--duration-hours` (default 8, clamped
1-24) set the surrounding state.
