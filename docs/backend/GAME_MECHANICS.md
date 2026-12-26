# Game Mechanics - Agent Rules

Game-domain invariants for the Fallout Shelter simulation. These constrain *what the game must do*,
unlike `AGENTS.md`, which constrains *how code must be structured*. Follow both.

## Vault row continuity

Build non-elevator rooms directly beside an existing room or elevator on the same floor;
empty space between rooms is not a valid placement. Only the outermost room on either
side of a floor can be demolished: remove rooms from the outside toward the elevator.
Merged rooms follow the same rule using their entire footprint. Construction, demolition
and room merging share the vault placement lock. Elevator dependency and vault door
protections still apply.

Elevator shafts can be demolished from the bottom up. An elevator with another
segment directly below it cannot be removed; the lowest segment can be removed
when it is not the only elevator providing access to rooms on its floor.

Each new room segment costs its base price plus its incremental price per existing base segment of
that same named room in the vault, across all tiers. Quote before merging the new segment; merging
or splitting existing rooms must not change the next build price.

Room management can split a merged non-unique facility into its base segments, or
merge two adjacent facilities of the same type and tier within their size limit.
These free layout changes preserve occupied cells, total capacity/output, upgrade
tiers, and the exact demolition refund. Integer remainders are distributed across
the split segments; `room.refund_caps = NULL` retains the legacy refund formula.
Unique and fixed-width facilities cannot be remodeled. Active incidents, including
spread targets, block remodeling. Worker/apprentice assignments, training, dispatch
return postings, and historical incident references follow the resulting rooms.
Splitting does not immediately invoke automatic merging; subsequent construction
or upgrades retain their existing automatic merge behavior.

A corridor is a 3-unit room built at a room-slot anchor for 100 caps (plus 25 per existing segment);
1-unit rows from before 2026-12-24 still hold the whole slot. Rooms may be built past it, but it cannot
merge, house dwellers, rush or host an incident, and it may be demolished from anywhere in its row.
Converting it in place with `POST /rooms/{id}/convert` charges the target room's build price less the
corridor's 50% refund, expands the same row to the target's `size_min`, re-evaluates the target's
capacity/output formula and runs the usual merge and vault-attribute recalculation passes.

## Tick cadence by owner activity

A vault ticks every round (`tick_interval`, 60 s) while its owner was seen in the last `idle_after_hours` (24 h),
either by a request or by a vault-view heartbeat (`last_presence_at`). After that it ticks every `idle_tick_interval`
(15 min), and after `frozen_after_days` (7 d) it stops. The owner's return resumes it on the next round, with the
usual `max_offline_catchup` (1 h) cap. `GameLoopService._get_active_vaults` owns the selection.

Each tick covers `seconds_passed`, so anything advanced per tick must scale with it: resources, XP and happiness use
the elapsed time, and relationship affinity moves `seconds_passed // tick_interval` rounds' worth. A new per-tick
mechanic that ignores `seconds_passed` runs 15× slower in idle vaults. Conception is the deliberate exception: it is
gated by pregnancy length and cooldown hours, not by the roll.

## Progression visibility (red line)

Every player-facing progression event — level-up, loot, training completion, quest/objective completion —
must surface via modal/pop-up or toast **in addition to** the notification bell entry, never
notification-only. A new progression flow without visible surfacing is incomplete; keep existing surfacing
intact when touching these flows.

## Continuous training

The Training Queue's repeat toggle is an opt-in vault setting, disabled for existing and new vaults.
It applies to current and future training sessions. Each completed round grants one stat point and,
while the same dweller remains eligible in that room, starts the next round until the stat reaches that session’s individual goal (default 10).
Goals are editable per dweller even while repeat is off, between the current round’s next stat value
and 10, and carry into every successor round. Lowering a goal never cancels or resets the round already in progress.
The game loop performs this while the app is closed. Every round snapshots the current room tier and
equipped pet bonus; the gain, completed session and successor persist together. Completion events and
bell/toast notifications still fire for every round, distinguishing continued training from reaching the goal.
The daily radio broadcast omits them: a busy vault finishes several rounds a day and the headlines segment is
reserved for events a listener can act on.

Turning repeat off lets the current round finish normally. Canceling, reassigning or losing a dweller
stops that dweller's training. A capped trainee is released normally; the toggle does not auto-assign
idle dwellers or switch their training stat. Demolishing a training room cancels active rounds without
awarding stats and preserves completed/cancelled history with an empty room reference.

## Auto-assignment coverage

`auto_assign_all_rooms` walks the tiers in this order: production (STR/AGI/PER) -> med/science (INT) ->
radio (CHA) -> training -> response station (END) -> storage (END) -> crafting (no SPECIAL, ranked by total).
Utility rooms come after training so a pass cannot starve progression, and crafting stays last.

Radio studios ship as **PRODUCTION + CHARISMA**, so the production tier never picks them up; they are
selected by ability instead of category. Storage is **CAPACITY + ENDURANCE** and its workers feed the
vault-wide weapon-maintenance pool. **Living Quarters are CAPACITY + CHARISMA and are never staffed** by
auto-assignment: posting there means `RESTING`, not working, and family scenarios own those rooms. Response
Station placement is ordinary posting - hazard teams gate on the station existing and on active responders,
not on who stands in it.

Every vault-wide pass (all, production, training, crafting) is an Overseer decision and is gated on the
Overseer's Office: the service raises `OverseersOfficeRequiredException` (409, "Build the Overseer's Office
to auto-assign dwellers.") and the dwellers toolbar disables the buttons with `Requires Overseer's Office`.
Unassign-all is not gated - it takes work away rather than handing it out.

## Dweller XP and leveling

`experience` is cumulative lifetime XP, never progress reset on level-up. Seeding,
reward grants, work ticks and model progress bars share `app/utils/leveling.py`:
level 1 starts at 0; later thresholds are `int(base_xp_requirement * level**xp_curve_exponent)`.
With defaults, level 2 needs 282 XP and level 3 needs 519 XP. Grants may advance
multiple levels, capped at the configured maximum. Each gained level adds the
configured health increment and fully heals up to the radiation-reduced maximum.
Reward XP, levels and health persist together; deferred rewards remain rollback-safe.

## Health by body: super mutants and behemoths

Health belongs to the body, not to one flat human curve. `RACE_MODIFIERS` and
`STATE_COMBAT_MODIFIERS` in `app/options/races.py` declare **absolute** multipliers per
(race, state): a super mutant holds **1.5x** the human curve, a behemoth **2.5x**, every
other race/state 1.0x. A behemoth is 2.5x a human, never 1.5 x 2.5 = 3.75x. Generation
(`create_random_common_dweller`, `create_dweller_from_template`), leveling
(`leveling_service`), the rung change in `progression_tick` and the `max_health` backfill
all read `health_multiplier_for(entity_or_visual_attributes)`, so a big body starts big and
stays big. Two invariants keep those paths honest. First, `int(round(...))` is not used:
health rounds half-up (`round_health`), matching SQL `ROUND`. Second, leveling adds the
difference between two rounded curve points rather than a rounded per-level increment, so
a dweller that levels up ends on exactly the health generation would have given it — a
behemoth at level 3 holds 275, whether it grew there or was generated there.

**Promotion lifts the body with it.** An `average` mutant that promotes to `behemoth`
(1.5x -> 2.5x) gets both `max_health` and `health` scaled by the ratio in the same write
that changes `state_of_being`, so a level-1 behemoth holds 250, not the 150 it wore as a
mutant, and a wound keeps its proportion instead of arriving as a top-up. `mild` ->
`average` is the same 1.5x body on both rungs, so it leaves health untouched. The promotion
lives in `progression_tick._with_promoted_body_health`.

**Fists are a real weapon.** `attack_power` returns
`effective Strength x COMBAT_UNARMED_DAMAGE_PER_STRENGTH x (1 + melee %)` when no weapon
is equipped, so an unarmed dweller contributes damage to `combat_power` instead of zero.
The melee bonus combines the race/state part (`melee_damage_pct_for`: behemoth +100%,
super mutant +50%) with faction perks inside `IdentityModifiers.melee_damage_pct`. The
perk cap (`MAX_DAMAGE_PCT_BONUS`) applies to the faction-plus-pet part only: a behemoth's
fists are anatomy, so a tribe's +15% melee lands on top instead of vanishing into the cap.
The `unarmed` SPECIAL weights drop INT and CHA: a dumb mutant must not punch softer than a
clever one.

The body is not free. TRAIN, EXPLORE and SOCIAL stay closed to feral ghouls and
behemoths (`can_take_purposeful_action`), and their presence carries the room discomfort
tax. The extra health and fists pay for that shut door, not for a full worker.

## Ageing

- Elders train at `elder_duration_multiplier` (1.5x) the normal duration for the same stat and room
  tier; a session already in flight keeps the duration it was created with.
- An elder's max health **declines** by `elder_hp_per_level` (2) per level-up instead of growing with the
  body curve, floored at `elder_min_health` (25); the level-up heal tops up to the new max as usual.
- Only humans senesce into elders. Ghouls, super mutants and synths are `AGELESS_RACES`: they mature
  from youth but never pass adult, so the elder rules never apply to them.
- Rarity buys longevity, not a longer childhood: `elder_age_rarity_multipliers` scales the age at which
  an adult becomes an elder (common 70, rare 98, legendary 140 years at defaults), while child → teen →
  adult maturation stays identical for every rarity.

## Dweller rarity and templates

Rare and legendary dwellers come from curated JSON templates
(`backend/app/data/dwellers/{rare,legendary}.json`) via `app/utils/static_data.py` and
`create_dweller_from_template`; commons stay procedural. **Reward grants are the exception:** once the
legendary roster is exhausted, `rewards/items._grant_as_dweller` grants a legendary with a canonical name
from `_fallback_legendary_identity` and procedural stats, so a rare or legendary dweller does not always
imply a template payload. Templates fix identity, SPECIAL, bio, origin and
visited places. Origin always registers; visited places are rarity-gated by
`game_config.bio.visited_by_rarity` — common 0, rare 1, legendary 2. Starting levels come from the
`leveling` config: common 1, rare 6–10, legendary 19–43. A **lunchbox** common rolls its own level 1–5 and
`grant_dweller` preserves it rather than clamping to 1, so "common starts at 1" holds for vault-built and
template dwellers, not for lunchbox rolls. Build catalog-backed rows through `item_factory`.
The archived design record is `docs/archive/features/DWELLER_TEMPLATES.md`.

## Objectives: guidance, earned progress and explicit claims

- Objective progress advances automatically from game events; **rewards do not**. Reaching the target creates
  a ready-to-claim outcome. `is_completed` means the reward was claimed, including historical automatically paid
  rows; `progress >= total` with `is_completed == false` means earned and unclaimed. Never repay historical rows.
- Owners claim through `POST /objectives/{vault_id}/{objective_id}/claim`. Claims require an assigned, earned
  objective and serialize reward settlement with the completion flag; incomplete, foreign and repeat claims fail.
  The administrative `/complete` operation stays separate from ordinary player claims.
- The authored `starter` category is the ordered **vault guide**, including post-Office chapters. The lowest
  unclaimed sequence is current and advances only after a claim. The guide is visible across vault screens;
  everyday objectives become visible alongside it after the Office chapter.
- Actions count toward all assigned starter steps as they happen, including later steps. Earned rewards are
  claimable in any order as soon as they are earned.
- Already-achieved state (rooms, staffing, population, levels, completed training and quests) may satisfy the
  current guided milestone. Derive this on reads without writing; validate again during the claim. Event counters
  such as resource earnings and scrapping keep their recorded progress.
- Legacy starter scrap objectives count a rare **item instance** scrapped from Storage; finding it in the
  wasteland is not a requirement. Recipe learning follows the named catalog recipe's unlock rule: rare
  recipes are known by default, while legendary recipes are learned by scrapping that exact item (or by a
  catalog `craft.unlock.scrap.count` override). A rare loot variant of a common recipe may therefore yield
  materials without unlocking a schematic.
- Earned daily/weekly rewards survive reset until claimed; resets may replace unfinished objectives and remove
  already-claimed links. Objective rewards never count toward another resource-collection objective.
- Ready rewards keep their routine bell/toast event; successful claims show a modal or toast. Notification opt-outs
  affect notification delivery, not reward settlement or the player-opened guide.
- The Objectives and Quests headers let owners collect all currently ready rewards. Claims run sequentially;
  objectives stop on the first failure and announce any rewards already collected, while quests show each
  claim's result and continue after failures. Failed claims remain available to retry.

- Wasteland junk credits a collection objective only when it enters storage: on the settlement
  transfer, or when the player later takes it from overflow. The event carries `junk_type` resolved
  from the junk catalog by name and `source: "wasteland"`. Selling or abandoning overflow earns
  nothing. Junk granted by an **objective** reward settles with events suppressed and credits
  nothing; junk granted by a **quest** reward is announced after settlement with only its item type,
  so it feeds generic junk objectives but never material-specific ones.

### Objective renewal

Daily objectives renew at 00:00 UTC; weekly objectives renew on Monday at 00:00 UTC. Each vault holds three daily and seven weekly objectives at a time.
Vault ticks credit committed production before calling the same refresh policy used
by the scheduler. Each category's successful UTC period is persisted in the same
transaction as its assignments, under a vault row lock. Repeated or concurrent calls
are no-ops; failures leave the period due for the next attempt. Missed periods yield
one current batch, without replaying historical batches. Ready unclaimed rewards survive.
The UI retains the Office unlock gate. Reset schedules are explained in optional page help.
Fresh-task notifications appear in both the bell and a toast.

Existing refresh windows are adopted for the current UTC period to avoid deployment
resets.

### Achievement tracks

Achievement templates have a stable `track_key` and stage `sequence`. Only one
unfinished stage per family is unlocked. Reaching its target freezes the reward; the
next stage unlocks only when that reward is claimed, at zero. Event counters
start at zero for each new stage: 100 Water followed by 500 Water requires 600 total
new Water, and excess from the completing event does not spill into the next stage.
Distinct-dweller counting windows also restart. Absolute **Reach** milestones continue
to test current vault state, rather than counting additional residents or levels.
When initially assigning a new **Reach** milestone, credit current living population
or highest level, capped at its target. An already-met target freezes its reward and
announces completion after commit; the next stage stays locked until the reward is
claimed. Existing links keep their recorded progress.
Achievements are permanent and never participate in daily/weekly resets.

Collection tracks for Power, Food and Water now have targets 100, 500, 1,500 and 5,000.
Other existing families are sequenced by their authored targets. The expanded
achievement caps pool totals 45,745 (previously 43,765), including 1,980 caps across
the nine new resource stages. Claiming a reward unlocks the next stage; the completion
bell/toast announces that the reward is ready to claim. Earlier earned rewards remain
separately claimable. Objective cards show the
goal, a short vault-aware description, progress, reward and claim action. Schedules,
stage mechanics and counting rules live in the existing About help, outside the cards. Do not headline the unfinished-objective total.

The migration preserves template IDs, links, reward snapshots and completed history.
Legacy vaults retain their current unfinished stage and its recorded progress; later
unfinished stages are locked with their old counters retained until they unlock, when
the new counting window starts at zero. Previously earned later stages remain claimable.
A newly added easier stage is not retroactively awarded to an established track.
Track initialization runs on first use and recurring renewals so newly added families
become available without resetting an existing stage.

### Starter teaching rewards (Continuity cohort)

- Fresh standard vaults seed **9 residents**. The versioned `#v3` track grants nine adults,
  reaching the unchanged **18-resident, 1,000-cap Office** requirement without births or an
  exploration return. Family growth remains optional. Legacy tracks retain their original
  rewards, ordering and three-hour pregnancy lesson; each mother's post-birth cooldown is six hours.
- Order: staffing → additional housing → weapon → outfit → departure → production → expansion
  → population → Office → first mission → level 2 → later development. Viewing or dismissing
  teaching never claims a reward. Earned later rewards remain claimable independently.
- Housing requires expansion beyond the seeded **nine** Living Quarters units (`baseline_size: 9`).
  The first production lessons require 50 power/food/water; Theo Mercer and Nadia Quinn are earned
  through 100 food/water produced, excluding loot and objective payouts. Additional generator
  construction requires more floor space than the seeded generator, followed by three workers.
  Resident claims still require housing capacity.
- Pre-Office rewards total **900 caps**, nine residents and Wasteland gear. Starting with 1,000,
  housing costs 175, a generator 125 and the Office 1,000, leaving **600**. An optional 400-cap
  Medbay leaves **200**. This bounded route needs no sales, random loot, daily rewards or return
  payouts; arbitrary optional spending is not covered by that budget.
- The Office grants a rare Hardened shotgun to keep and equip. The next milestone is completing
  the first mission; level 2 follows it so XP waiting cannot block the Office/mission handoff.
  Equipment reward strings may specify rarity (`weapon:rare:Hardened shotgun`); omitted rarity is common.
- Catalog startup inserts new starter rows **inactive**, then `sync_starter_templates` commits the
  activation/retirement together. Failed activation leaves the old cohort active and new rows inactive;
  retry reuses their IDs. Historical definitions and assigned links remain unchanged; only their fresh
  assignability is retired. Future semantic changes require a new template-key version.
- Real-service tests cover both cohorts, actual construction, explicit repeat-claim rejection and
  an eligible equipped three-person party starting the authored Getting Started quest. Legacy tests
  retain pregnancy timing, cooldown and rare-scrap assertions. These establish reachability and
  contract preservation, not measured player completion times or arbitrary-spending recovery.

## Timed quest capacity

The Overseer's Office sets the timed-quest slot count: no office means no quests, and office tier 1, 2 or 3
allows one, two or three timed quests in flight. Both outbound and returning parties occupy a slot until
rewards become ready to claim. Unclaimed rewards, completed quests and state-based building, population and
training quests do not occupy slots. Start requests serialize on the vault row before counting active timed
links; a start above the office's slot count is rejected with 409.

The start request carries the selected party. Its transaction locks and revalidates each member, then commits
the roster, departure (status QUESTING, room cleared), and timer together. A rejected start persists nothing
and preserves the dwellers' previous assignments. Availability is status-based: dwellers are QUESTING while
away and selectable again on return; old roster rows are history, never reservations.

The UI always sends `dweller_ids` to `POST /quests/{vault_id}/{quest_id}/start` for timed missions. The standalone
`POST /quests/{vault_id}/{quest_id}/assign-party` endpoint has been removed; external clients must send their
selection with Start instead. Bodyless starts remain for state objectives and existing roster callers.
Migration `d9e2f4a6b801` releases legacy QUESTING dwellers without a started, unreturned quest to IDLE with no
room; their pre-assignment postings cannot be recovered. Actual outbound and returning parties are preserved.

Tier 2 and tier 3 shorten missions by 10% and 20%. The four-hour cap applies to the base duration before the
office bonus, so the discount always reduces the timer. The multiplier is applied once at start and persisted
on the link, so an upgrade never retimes a quest already in flight; the return leg derives from the same
persisted duration. A vault that predates this rule may temporarily hold more active quests than its office
allows: it drains down as parties return, and only new starts are blocked.

The frontend reads the office tier from the vault's room list, shows the used/limit count and mission-speed
bonus as a header metric, disables timed start/party actions at capacity, and leaves state objectives usable.

## Quest offer budget

The quest read offers a handful of next steps instead of the whole catalog. `services/progression/quests/offers.py`
computes the desired `is_visible` for every non-scheduler, non-state quest; the read path persists only the rows
whose value changes, so a settled vault writes nothing on later reads. The rules are deterministic — no random
draw or read-order reshuffle:

- **Story chains** — exactly one chapter per chain: the chapter a party is running, returning from, or waiting to
  claim, otherwise the lowest `chain_order` not completed. A tier-1, tier-2 or tier-3 office offers 2, 3 or 4
  chains respectively (none without an office). Chains already in flight or progressed keep a slot first; the rest
  are ordered by the mandatory level requirement of the chapter they would offer. Two chains never hold a slot: a
  finished chain has no chapter to offer, and a chain whose current chapter sits outside the vault's level reveal
  window is not offered at all — a later chapter never stands in for a hidden one.
- **Single-stage quests** — a one-card queue (`SINGLE_OFFER_SLOTS = 1`), ordered by level requirement then title.
  An in-flight single holds the slot, so a second one does not appear while the party is away; a single outside
  the reveal window is never offered.
- **Exempt** — dailies, weeklies/events and state objectives (building, population, training) keep the visibility
  their rotation and backfill owners set. In-flight, returning, reward-ready and completed links also never lose
  their card: a prerequisite lost after dispatch must not hide an active quest.

The pacing copies the original game: blue single-stage quests are a queue with one shown at a time, story chains
reveal a chapter at a time, and concurrency grows with the Overseer's Office rather than with the list size.

Measured from `app/data/quests`: 196 quests (67 single-stage, 21 chains holding 129 chapters); 24 chapters in six
chains carry no level requirement. Before the budget, a vault whose highest dweller is level 1 saw 43 cards, of
which only 6 were startable (one per no-level-bar chain) and 37 were locked rows. Under the budget the same vault
sees about 7 cards: 2 chain chapters, 1 single-stage quest, 3 dailies and 1 weekly.

This is read-path only: no migration, schema or frontend change. `/available` and the start gate consume the same
`is_visible` value, so they cannot disagree with the screen.

## Quest gates: one scope per requirement type

Quest requirements gate on exactly one scope, on both the read path (`quest_availability`) and the start
path (`start_quest`) — the two must never disagree:

- **Vault-scoped** — ITEM, ROOM, DWELLER_COUNT, QUEST_COMPLETED. ITEM counts an item in storage *or*
  equipped by any living vault dweller; the dispatched party is irrelevant. A quest that reads as
  available must start.
- **Party-scoped** — LEVEL, ATTACK, STAT. Checked against the dwellers actually dispatched; the
  eligible-dwellers endpoint mediates candidate selection on the read.

The vault quest read stamps each `QuestRequirementRead.is_met` from the same fail-closed dispatch the
availability gate uses, so the UI shows per-row gate verdicts instead of inferring them from `is_locked`.

## Daily and weekly quest rotation

Each vault is offered up to 3 daily quests and 1 weekly quest from the global catalog, sampled from quests
inside the vault's level reveal window, and the offer rotates on
the objectives UTC clock: dailies at UTC midnight, weeklies at Monday UTC midnight. The tick
(`quest_rotation` phase) and the `refresh_quest_rotation` scheduler actor both call
`ensure_current_quest_rotation`, which records `daily_quests_period` / `weekly_quests_period` on
`GameState` so either path rolls a vault exactly once per period. A NULL period means the vault has not
adopted rotation yet, so the first call rolls immediately.

Rotation resets links in place (never deletes them: the read-path backfill would recreate hidden rows).
Sampled quests become visible; the rest become invisible and lose completion state, so a sampled quest
can be started again. Completing a daily does not remove it — it stays available until the next rollover.
A quest whose party is away (started, travelling home, or sitting on unclaimed rewards) is skipped entirely
and forced visible, so rotation never strands a questing dweller or destroys a claimable prize. Side and
main quests keep their link state. Daily, weekly and event questlines are scheduler-owned: the assign
endpoint rejects visibility changes for them, and event questlines stay hidden until the seasonal scheduler
ships. Rotation is silent: it dispatches no notification or event.

The read path creates links for daily and repeatable quests invisible, and only visible links are offered:
`available_only` reads exclude rotated-out quests and starting a hidden quest is rejected. Event questlines
are not rotated; seasonal scheduling is future work.

## Incident preparation and reports

- Profile preference `pause_on_incident` is an optional boolean, off by default. When enabled,
  spawning an incident commits the vault pause with the incident before combat advances. The spawn
  event refreshes the vault controls; players assign responders and resume explicitly.
- Pause stops incident ticks and preserves the remaining response/spread time on resume. Crafting
  deadlines, training rounds and weapon trial clocks defer by the same paused span; repeated
  pause/resume requests do not reset or double-count the stopped time, including incidents spawned
  while a vault was already paused.
- An undefended incident spreads at most once per `spread_duration`: each spread (`last_spread_time`)
  restarts the escalation window, and it fails one full window after its last spread (or immediately when
  the cap is reached or no adjacent room is left). The first window starts when the grace period expires,
  so the total is `response_grace_seconds + spread_duration * max_spread_count` — 300s at shipped
  defaults, the same contract `incident_sim.effective_duration` uses.
- **Vault door upgrades resist attacks** (raiders, synths, feral ghouls, deathclaws; nothing else uses the door).
  Each tier above 1 takes `door_difficulty_per_tier` (1) off the rolled difficulty, never below 1 — loot follows
  difficulty — and keeps the attackers outside for `door_hold_seconds_per_tier` (15) seconds. The incident is
  announced at once with its `start_time` in the future: no round runs and no grace elapses before then, but
  responders can already be sent. Pausing defers the hold like every other incident clock.
- Raiders, synths and feral ghouls enter at the vault door and push deeper as **one group**: the same
  incident changes rooms, so its losses, difficulty and reports carry over and nothing new spawns.
  Defenders get `door_push_seconds` (20) per room, then the survivors break through into the next room
  with at least `door_push_min_defenders` (2) healthy adults; with no such room the fight ends where it
  is. Unopposed, the group moves when the response window closes and gets one `spread_duration` per room.
  It takes at most `door_push_count` (2) rooms past the door. Helpers sent to the fight follow it and
  still return to their original room. Deathclaws stay at the door. `max_spread_count` only governs the
  other threats, and the balance simulators do not model pushes.
- Completed incident reports remain reachable from the vault overview until dismissed in the room
  aftermath. Room splitting remains a separate feature; these fixes do not alter automatic merging.

## Incident responder returns

- Healthy adult room residents defend automatically and remain visible alongside up to six arriving
  helpers. Residents do not consume helper slots or enter the return ledger. Dwellers defending another
  active incident or fighting in the Arena cannot be recruited. Nearby support is sent manually.

- Manual and automatic dispatch record the responder's original room once, before moving them.
  Re-selecting someone already on the incident roster must not overwrite that posting.
- After victory or defeat, restore surviving available responders to their original room through
  normal room-assignment capacity checks. Residents originally posted in the incident room stay there.
- If that posting is full or busy, clear the temporary incident assignment and retry on subsequent
  online, unpaused incident ticks. An originally unassigned responder returns to idle and unassigned.
  If the original room was demolished, leave the responder unassigned rather than choosing a new job.
- Mark settled roster entries completed. A newer player room assignment or another active incident
  takes precedence over an older return. A new incident in the temporary room defers the old return
  without forgetting its destination. Returns do not heal dwellers or restart cancelled training.

## Radio broadcasts: recruitment vs happiness

A Radio Studio does one job at a time, chosen by `vault.radio_mode`. In recruitment mode the room works
even unstaffed, at its base rate; in happiness mode it is silent without someone working the booth.

- **Recruitment** — one roll per minute: `base_rate (1/360) × tier_multiplier + base_rate ×
  (charisma × 0.05)` per assigned dweller, then `× (1 + happiness × 0.01)`. A full vault is switched to
  happiness mode automatically and its overseer is notified.
- **Happiness** — a staffed studio (at least one **working** dweller) raises the contentment target of
  every dweller inside the vault by `happiness.target_radio_broadcast` (+7), once per vault however many
  studios are on air. On top of that it broadcasts a per-dweller saturating recovery top-up toward
  `radio.happiness_floor` (70). Each staffed studio's per-minute rate at zero happiness is
  `happiness_base (1.2) × tier_multiplier × crew_ratio × quality`, with `crew_ratio = min(1, working crew /
  capacity)` and `quality = clamp(1 + 0.04 × (avg_charisma − 5), 1.0, 2.0)`. The strongest studio counts fully,
  each additional staffed studio adds `happiness_room_stack_factor` (50%) of the previous studio's contribution,
  and the vault rate is capped at `happiness_cap` (1.5/min). A dweller's top-up is
  `rate × clamp((floor − happiness) / floor, 0, 1)`, applied after drift and capped so the radio alone never
  lifts them past the floor; at or above the floor the top-up stops and only the +7 lift remains. Explorers and quest parties get nothing.
  An empty studio is silent, and a dweller training or idling there does not staff it.
- **Working the booth** — a dweller **working** in a radio room also gets the personal
  `target_radio_room` (+10) target part.
- Capacity is `(size // 3) * 2`, so a size-3 studio seats two.
- **Who answers** — a fresh recruit's rarity comes from the best **staffed** studio, the same tier the
  beacon's risk uses, so stacking studios raises throughput but never odds:

  | Staffed tier | RARE | LEGENDARY |
  |---|---|---|
  | 1 | 4% | — |
  | 2 | 8% | 0.5% |
  | 3 | 12% | 1.5% |

  Both draws are independent and a legendary wins ties, so raising the tier raises both. A RARE or
  LEGENDARY recruit is a curated template dweller, unique per vault (`data/dwellers/`), and an exhausted
  legendary pool degrades to a generic RARE rather than a COMMON. A caller-supplied name cannot claim a
  pool slot — the name is what reserves a template — so a named recruit arrives COMMON regardless of the
  roll; curated rarity comes only from the pool. Recycled dwellers keep their original
  rarity but LEGENDARY is never offered to the recycler: a collected name must not be laundered back at a
  tier that could not have attracted it. `get_recruitment_stats` reports both odds so the upgrade is legible.

The radio no longer pays a flat per-tick bonus: happiness is a contentment target (see below), so a studio
raises where dwellers settle rather than offsetting decay.

## Happiness: contentment targets

Happiness is modelled as a per-dweller **contentment target**: the sum of the parts below, clamped to
10–100. Each dweller closes `happiness.target_drift` (5%) of the gap to its target per 60-second tick,
compounded — so a long offline window converges on the target instead of overshooting it, and a dweller
settles within roughly ninety minutes. The equilibrium is readable from the modifiers panel (`target`,
`drift_per_tick`, and the signed parts). The old per-tick gain/decay model and its config fields are gone.
Happiness is persisted as an int, and the tick keeps the sub-point part of each step in
`dweller.happiness_remainder`, adding it back next tick; without the carry a 5% step toward a nearby target
truncates to zero every tick and the dweller never arrives.

| Part | Target |
|---|---|
| Base | 40 |
| Working | +15 |
| Training | +5 |
| Healthy, while working | +5 |
| In living quarters | +10 |
| Working the radio booth | +10 |
| Radio broadcast (studio staffed in happiness mode) | +7 |
| Partner in the same room | +10 |
| Resources high | +5 · shortage −25 · critical −45 |
| Each active incident | −15 |
| Idle | −15 |
| Floor (clamp, named in the parts) | to 10 |
| Irradiated | −10 |
| In combat | −15 |
| Happiness pet equipped | +10 |
| Coworker discomfort, by severity | mild −5 · moderate −10 · strong −15 |
| Each rival in the room (max 2) | −10 |

Settled values for common situations: idle adult in a corridor 30, idle in living quarters 40, basic
healthy worker 65, developed dweller (quarters, partner, job, healthy) 85, the same vault with the studio
on air 92, mid-incident 70, during a shortage 55, DJ working the booth 82. A dweller with a shortage, an
incident and no job settles at the floor of 10, so the despair threshold still bites in a crisis.

Rules worth knowing:

- **Idle adults drift too.** Skipping them would freeze a forgotten dweller at whatever it last held, so
  they settle at 30 (corridor) or 40 (living quarters). Children and teens are skipped: they cannot hold a
  job, so idling is not their fault.
- **A vault holds one studio** (capacity `(size // 3) * 2`, so a size-3 studio seats two), so the broadcast
  is a single +7 whenever the studio is staffed in happiness mode — never a stack.
- **Combat is a target term**, not a per-tick penalty: a fighting dweller settles lower while the fight
  lasts.
- **Broadcasts reach only dwellers inside the vault**: explorers and quest parties get no part of it.
- **Happiness is worth output** (see below): a contented worker produces at the calibrated rate, a miserable
one slower, a delighted one faster.

**The floor is 10**, matching the tick's persisted clamp, and the clamp appears as a signed `Floor` part
  so the breakdown still sums to the reported target.

### Happiness pays: worker output

Contentment is not cosmetic. Each production worker's contribution is multiplied by
`production_efficiency(happiness) = 1 + resource.happiness_output_per_point * (happiness - 50)`, so **50 —
the value a dweller starts at — is neutral** and the balance waves keep their calibrated output. The slope
is 0.005, giving ±0.5% output per happiness point: a neglected worker at 25 produces 12.5% less, a
developed dweller at 85 produces 17.5% more, clamped to 0.5–1.5 so grief cannot stop the vault and delight
cannot run the economy away. Setting `RESOURCE_HAPPINESS_OUTPUT_PER_POINT=0` switches the mechanic off
without a deploy.

The factor rides on the worker, not the room: a perk, a pet or a rival penalises only the dweller that has it.
It multiplies the worker's SPECIAL contribution, so it applies to every production room type (power, food,
water, stimpacks and radaway) and to nothing else — training, incidents and combat ignore it.

Sweep it with the resource simulator, which defaults workers to neutral so an unadorned run reproduces the
calibrated economy:

```bash
uv run python -m app.cli.simulate_resources --workers-per-room 3 --worker-special 5 --worker-happiness 30
```

The balance simulator calls the same `contentment_target` and `drift_share` functions as the service
(`uv run python -m app.cli.simulate_happiness`). It builds a synthetic roster from ratios and leaves pet,
discomfort and rival inputs out, so treat its absolute means as a shape check, not a prediction.


## Notification preferences

Players may explicitly opt out of routine notification categories. The preference is persisted at
`UserProfile.preferences.notifications` as `{"version": 1, "disabled_categories": [...]}` and is enforced
server-side before persistence or real-time delivery. An opt-out intentionally overrides the progression
visibility rule for that routine category: no bell entry, toast/modal, or SSE payload is created for future
events. Historical notifications and game/reward settlement are unchanged.

Deaths, injuries, critical resource/power alerts, exit requests, combat events, achievements, map failures,
and hazard-team confirmations are always enabled. Every `NotificationType` must be deliberately mapped in
`app.core.notification_preferences`; unknown future types default to enabled.

## World events (server co-op)

World events are a rotation of server-wide **weeks** ("Week of the Ghoul", "Week of the Merchant", …), defined
as data in `backend/app/data/vault/world_weeks.json` and validated by `WorldWeek` at load. A new week is a
catalog entry; only a new *kind* of effect needs code. Each week has three parts:

- **Bane:** a multiplier on the incident *mix* (`spawn_multipliers`). It never changes the overall spawn rate,
  and population gates still apply, so a Deathclaw week leaves small vaults alone.
- **Boon:** extra caps and XP for beating the week's creature (`win_caps`/`win_xp`), a recruit-race bias for
  the radio (`recruit_race`/`recruit_chance`), a pet-carrier chance on any incident win, or a caravan price
  factor frozen with the visit's shelf.
- **Bounty:** a shared server total fed by one source (`incident` wins of `win_type`, `pet_carrier` finds, or
  `caravan` items bought). It has tiers. At week end, every vault with at least one contribution is paid the
  highest tier the server reached, automatically. There is nothing to claim.

`WorldEvent` stores each week: `kind` is the week key, `target_amount` is the top tier, `reward` holds the
tiers (`{"at", "reward_type", "amount"}`), and `reward_claimed_at` on `WorldEventParticipation` marks the
payout. At most one row is `ACTIVE` (partial unique index); the next week waits as `SCHEDULED`, so the UI can
name it in advance. The rotation avoids the last `NO_REPEAT` kinds.

`world_event_service.advance` runs every five minutes and is the only transaction owner for the lifecycle:

1. Finish the week that is due: `COMPLETED` if a tier was reached, otherwise `EXPIRED`.
2. Start the scheduled week and stage a `WORLD_EVENT_STARTED` notification for every active vault.
3. Schedule the following week.
4. Pay every `COMPLETED` event that still owes qualifying vaults, staging a `WORLD_EVENT_COMPLETED`
   notification for each payout.

Notifications are delivered only after the commit. Both notification types toast as well as ring the bell
(progression red line). Contributions never raise into gameplay.

Rows that predate the weeks are handled on the next advance. An `ACTIVE` event whose kind is not in the
catalog is finished immediately. An untiered `COMPLETED` event pays its whole reward list to participants that
reached its `personal_min`, which back-pays relays that finished under the old claim flow. With the flag off,
the tick still finishes and pays the running week but starts no new one.
The as-built record of the original co-op design is `docs/archive/features/WORLD_EVENTS.md`.

## Relationship affinity

Affinity moves in both directions while a pair shares Living Quarters. Each tick computes one signed change
per pair from three inputs:

- **Charisma** — the pair's averaged *effective* Charisma (racial, outfit and pet modifiers included). A pair
  at 5 is the 1.0x baseline; each point shifts the rate by `charisma_affinity_rate` (8%), clamped to
  `[charisma_affinity_min_multiplier, charisma_affinity_max_multiplier]` (0.5x–1.6x).
- **Race** — a shared race multiplies by `same_race_affinity_multiplier` (1.25x); mixed races use
  `cross_race_affinity_multiplier` (0.75x). A dweller without a race counts as human.
- **Chemistry** — the compatibility score (SPECIAL similarity, happiness, level, proximity) plus
  `race_chemistry_bonus` (±0.05) and `charisma_chemistry_weight` (0.03/point). At or above
  `affinity_drift_threshold` (0.5) the pair gains; below it the pair drifts apart.

Affinity is a single signed scale, **−100 … +100**. Pairs that do not share a room drift apart: each breeding-phase
run — game tick or the on-demand breeding endpoint, which runs the same phase — loses
`apart_affinity_decay_per_tick` (1) per pair, matching co-located affinity which also applies on those calls.
Committed pairs still floor at zero and keep their type; non-committed pairs
descend the stage ladder exactly like co-located drift, except RIVAL and EX pairs, which do not drift while apart —
their dynamics play out through co-location. Pairs without a relationship row do not change.
A pair at negative affinity is a **rival**; it returns to acquaintance at `rival_recovery_threshold` (10), which keeps
rivals from oscillating across zero. Non-committed stages demote with hysteresis: romantic→friend below
`romantic_demotion_threshold` (60), friend→acquaintance below `friend_demotion_threshold` (45), then rival below
zero. PARTNER and MARRIED links never demote through drift and end only through `break_up`; their affinity still
decays while the pair is apart, floored at zero.

### Race discomfort

Feral ghouls, super mutants, and visible-generation synths unsettle coworkers. `social_presence()` classifies
the race/state; `discomfort_between()` returns a severity and its source:

| Pair | Severity |
| --- | --- |
| non-feral ↔ feral ghoul | strong |
| sane/wild ghoul ↔ feral ghoul | mild |
| non-super-mutant ↔ super mutant | moderate (behemoth: strong) |
| non-synth / Gen 3 ↔ Gen 1 synth | moderate |
| non-synth / Gen 3 ↔ Gen 2 synth | mild |
| Gen 3 synth ↔ non-scary dweller | none |
| same scary kind (feral↔feral, mutant/behemoth pairs, same synth generation) | none |

`DISCOMFORT_EFFECTS` (`options/races.py`) maps severity to a chemistry penalty, a happiness penalty, and a
room production multiplier. Chemistry uses the penalty directly. Happiness applies the **worst single**
discomfort among a dweller's coworkers once per tick. Room production applies the worst discomfort plus rival
pairs (below), floored at `DISCOMFORT_PRODUCTION_FLOOR` (0.75).

### Rival consequences

When rivals share a room, room output is reduced by `rival_production_penalty` per rival pair (capped at two
pairs' worth) and each rival loses `rival_happiness_penalty` per tick (capped at two rivals' worth). The
combined production multiplier never drops below the discomfort floor.

Relationship changes stay **silent**: no bell or toast for promotions, demotions, or rivalry. A first rivalry is
written into both dwellers' bios instead. The vault relationships API returns the signed `bond_change_per_tick`,
`same_race`, `average_charisma`, `can_make_partners`, `discomfort_severity` and `discomfort_source` so the UI can
explain a bond and disable the Partner action when either dweller is already committed. It also returns
`ambient_kind` — what a co-located pair is visibly doing this tick: `feud`, `rivalry` or `friction` when the stored
band says so, else `awkward` on a loss above zero, `quiet_company` on a committed pair's stalled tick, `romance` on
a romantic gain and `bonding` on any other gain; tension outranks the delta, and committed pairs sharing a non-residential room
read `quiet_company` at zero change. Separated pairs report the same decay and exceptions as the family tick,
with no live interaction. `in_living_quarters` distinguishes a shared residential posting from other rooms.
`social_blocker` names the dweller preventing the next social action.

**Move together** posts two available adults to one Living Quarters room. A current resident keeps their
slot. Both assignments commit together, then assignment events fire for the dwellers who moved. The picker
leaves training and combat assignments alone. Moving does not directly grant affinity or trigger conception.

## Exit requests (Someone Wants Out)

A dweller in despair eventually asks to leave. The rules are deliberately slow and costly so the decision
is real, not a rerollable button:

- **Grace period** — a dweller must stay at or below `EXIT_DESPAIR_HAPPINESS` (15) for
  `EXIT_DESPAIR_GRACE_HOURS` (6) before they will ask. `dweller.despair_since` records the first tick of
  despair and is cleared on recovery, so a transient dip never raises a request.
- **One ask per day** — the vault raises at most `EXIT_MAX_EXIT_REQUESTS_PER_DAY` (1) per rolling 24h
  (`vault.last_exit_request_at`), and never while a request is pending. The chat-driven ask
  (`request_exit`) enforces the same cap, so it cannot slip a second ask in. **Answering** a request
  (grant or refuse) restarts the same window, so a dweller still in despair cannot re-ask immediately.
- **Refusal is final for that ask and costs the vault** — refusing answers the request
  (`exit_requested_at` cleared) and takes `EXIT_VAULT_REFUSAL_HAPPINESS_PENALTY` (10) from every living
  dweller (the refused dweller included). It must never leave the request standing, or the action becomes
  repeatable for free.
- **Granting** stays one-way: permanent death by `EXILE` — the entry point for the wasteland-pool idea in
  issue #831.

The UI states the cost before the click (modal copy + button label) and surfaces the outcome as a toast;
the ask keeps its always-on bell notification.

## Adoption of orphaned youth

The family tick checks adoption after aging. It is occasional, not an automatic consequence of becoming orphaned.

- **Child eligibility** — living, non-deleted children/teens with at least one recorded parent and no living,
  non-deleted parent. Missing parent rows count as absent. Youth who age into adults this tick are excluded.
- **Family eligibility** — living adults in the same vault, reciprocal PARTNER/MARRIED links, affinity at least
  the configured marriage threshold, both at or above `adoption_min_happiness` (60 by default), and fewer than
  `adoption_max_youth_per_family` (2) living children/teens between them. Adult offspring do not fill these slots.
- **Chance** — `adoption_chance_per_hour` defaults to 2%. Each eligible orphan gets one roll using elapsed tick
  time: `1 - (1 - hourly_chance) ** (seconds_passed / 3600)`. More couples do not multiply the chance. Tick time
  already follows the game's offline catch-up cap. On success, choose an eligible couple at random; each couple
  adopts at most once per pass. Manual breeding requests do not run adoption rolls.
- **Effect** — replace both parent links; mixed-gender couples put the mother first, otherwise use stable ID
  order. The child and both adopters receive structured family bio entries. The entries describe adoption,
  never a biological birth. A missed roll changes no family links or biographies.
- Commit parent changes, biographies and notifications together, then deliver after commit. Use the existing
  `RELATIONSHIP_FORMED` notification with `meta_data.event = "child_adopted"`; adoption surfaces through the bell
  and a toast, subject to social preferences, and links to the child. No new notification enum or migration.

A child already adopted by living parents is no longer eligible. A family can adopt again on a later pass while
it has room under the dependent-youth limit.

## Vault difficulty: Survival Mode

`vault.vault_mode` is `standard` (default) or `survival`. It is chosen once at vault creation and is
**immutable** thereafter — the update schema rejects any attempt to change it (`422`), and the field is a
plain `String(50)` column (mirroring `radio_mode`), not a PostgreSQL enum. Existing vaults stay `standard`
via the column's server default.

- **Standard** — a death is revivable for `permanent_death_days` (7) at the caps cost, then becomes a
  permanent memorial. This path is unchanged.
- **Survival** — every death is permanent on the spot: `DeathService.mark_as_dead` forces the permanent
  flag for survival vaults, so `revive_dweller` rejects it with "permanently dead" and no revival window
  exists. The dweller keeps the ordinary death cleanup (cleared room posting) and remains a visible
  graveyard memorial.

Survival deaths land in the canonical `DEAD_PERMANENT` lifecycle with `ARCHIVE` availability — the same
immutable memorial as a standard death past its window, reached immediately. That is deliberate: the
recycling path restores the *same* row, which the lifecycle contract forbids for permanently dead people.
Survival adds no recyclable tombstone; future reuse must copy eligible content into a new identity. The
mode also sets the Deathclaw population gate (survival 35 living dwellers, standard 60) — see Incident
threat progression below.

## Incident threat progression (population gates)

Incident type selection is no longer population-blind. `IncidentConfig.get_spawn_weights(population, mode)`
drops every threat the vault's living population has not qualified for; `roll_incident_type` uses the gated
table, and a wave already in progress keeps its type without re-rolling.

- **Deathclaw attacks** need 60 living dwellers in standard mode, 35 in survival
  (`deathclaw_min_population` / `deathclaw_min_population_survival`). Every other threat but the synth raid has a 0 gate.
- **Synth raids** need 40, or 25 in survival (`synth_raid_min_population` / `synth_raid_min_population_survival`).
  They ship with `weight_synth_raid = 0`: once no pod of an older release is left, set `INCIDENT_WEIGHT_SYNTH_RAID=3`.
  The weight only stops fresh random rolls; a raid a superuser starts behaves like any other.
- The count is the **living** population (`count_living_in_vault` — not soft-deleted, not dead). Dead and
  archived dwellers never influence incident eligibility; the living definition used everywhere else now
  also gates the pre-spawn population check.

**Standard-mode behavior change:** selection was previously population-blind, so a Deathclaw could spawn in
any vault past `min_vault_population` (5). The 60-dweller gate is an intentional standard-mode change — no
Deathclaw below 60 living dwellers (35 in survival). `/game/balance.spawn_weights` still reports the ungated
balance table for display.

## Arena morale (The Crowd Goes Wild)

Finishing any arena match (duel, brawl, bot training, or hunt) lifts the whole vault: every living dweller — fighters
included, on top of their existing ±10 participant swing — gains `COMBAT_ARENA_MORALE_BONUS` (1), clamped to
the 10..100 dweller contract. A per-vault rolling window (`vault.arena_morale_awarded_at`,
`COMBAT_ARENA_MORALE_COOLDOWN_SECONDS` (3600)) keeps multiple arenas from stacking the bonus: the arena that
finishes first sets the window and later completions inside it grant nothing (the participant swing still
applies). The grant serializes on a vault-scoped advisory lock, lands in the match's own transaction, and
surfaces as an always-on `arena_morale_boost` bell entry plus toast — the arena's first progression surface.

Assigning dwellers to the arena or selecting fighters for a new match preserves their current health and
radiation. Match resets preserve injuries; healing uses the existing medical and recovery
systems. A manual stimpack heal uses carried stock first, falling back to vault storage only while
the dweller is inside the vault. Stock deduction and healing commit together; outside dwellers
can only use their carried supplies. Catalog opponents and training bots still reset to full match HP.

Arena residents are `IDLE` until selected fighters start a match; the countdown counts as
`FIGHTING`. Completion, replacement and cancellation release surviving participants still
in that room, preserving injuries and radiation. The arena actor also reconciles stale
fighting statuses in inactive rooms. Moving a fighter cancels the match in the same
transaction as the move; their new room's status takes precedence. Arena residents never
receive production work XP. Active fighters are in the vault but busy for exit requests.

Vault ticks expose a read-only `updates.arena.rooms` snapshot. Each room reports `room_id`,
`fight_started`, `match_done` and the latest 40 journal `events` in chronological order
(`id`, `round_seq`, `kind`, `message`, `created_at`). Repeated reads retain event IDs for caller deduplication;
clearing the journal or replacing selections removes events. This is not a durable replay
feed. The arena actor alone advances combat; snapshots do not create match state or grant rewards.

Revival quotes and revival actions share canonical lifecycle eligibility, falling back to
legacy death flags only for unclassified rows. Both reject living or permanently dead dwellers
with HTTP 400. For eligible dwellers, `can_afford` describes funds only, and
`days_until_permanent: null` means the death timestamp is unknown.

Arena-only wildlife extends hunt selection without changing exploration encounters: Bloatfly uses
difficulty 1, Radstag 2, Night Stalker 3, and Mirelurk/Yao Guai 4, below Deathclaw at 5. These opponents
reuse the existing difficulty-based power/HP scaling and ordinary creature combat. Brahmin artwork is
reserved for future caravans and is not an arena opponent or training partner.

A Hunt victory awards a shared XP pool of `floor(combined opponent power /
COMBAT_BASE_RAIDER_POWER * COMBAT_XP_PER_DIFFICULTY)`. At the default 10 power per
difficulty and 30 XP per difficulty, Pest Control yields 60 XP, Wasteland Pack 150,
and Heavyweights 240. Split the pool equally among real participating dwellers,
including teammates knocked out during the win; allocate any leftover XP in team
slot order so the pool is conserved. Support bots neither earn XP nor take a share.
Defeated hunters earn none. Duel/brawl retain their existing per-winner award of
`2 * COMBAT_XP_PER_DIFFICULTY`. The persisted reward event lists each dweller's XP
and happiness change and appears in both the match-result banner and battle log.

## Race and faction switches

Race mechanics are **on** (`FEATURE_RACE_MECHANICS`) and faction mechanics are **off**
(`FEATURE_FACTION_MECHANICS`) until the world is deep enough for factions to mean something. Race stays on and
evolves gradually.

"Off" means faction is unavailable, not hidden from the data model: stored factions are preserved untouched, so
flipping the switch back on restores them. While it is off the roster filter rejects `faction` with 422,
`identity-options` returns no factions (races still offered), and `GET /system/features` tells clients the state
so nothing rejected is ever offered. Non-human radiation immunity survives both switches. Ghouls,
super mutants, Gen-1 synths and Gen-2 synths cannot accumulate radiation or use RadAway; Gen-3
synths are organic and pass as human, so they accumulate radiation and can use RadAway. This is
lore-accurate: Gen-3 synths are biological, while Gen-1 and Gen-2 synths are mechanical. Synths with
no recorded generation keep the synthetic immunity. All races can use Stimpaks (including Gen 1/2
synths until a repair system exists).

**State-of-being action policy.** Age and reasoning state share one gate in
`app/utils/dweller_availability.py`. Feral ghouls and behemoths may fight and defend only; they
cannot work, train, explore, join quests, initiate romance, marry, or gain social affinity. The
Barbershop is separate: it admits humans and human-presenting synths (`passes_as_human`), so every
ghoul and super mutant is rejected there. All synth generations remain explicitly non-breeding,
including Gen-3: passing as human is a social/visual rule, not a reproduction rule.

**The Barbershop has no worker.** A built Barbershop is always open. Nobody can be posted there
(`validate_room_assignment` and auto-assignment both refuse it); a client only visits and keeps
their room and status, but must be inside the vault.

**Barbershop pricing.** A haircut or color change costs 250 caps by default. Violet and Aurora
add 150 caps when applied. A skin change costs 200 caps independently, even when a gradient
is already worn. The studio reads all three prices from room status. Raider cuts have fixed
colors, so choosing a swatch restores the original hairstyle. Standard adult portraits and
supported legendary portraits have cuts. Elders keep silver hair.

**A bed is not a job.** A room asks for the action it models rather than a blanket WORK:
`room_assignment_action` in `app/services/room_assignment_policy.py` maps Arena to FIGHT and
Living Quarters (CAPACITY) to RESIDE, and every other category to WORK. So a feral ghoul or
behemoth can be housed and can be posted to the Arena — the two things the policy above grants
them — while work, training, exploration and socialising stay closed. Without this a behemoth
cannot enter any room at all, since assignment was the only door and it asked for WORK; Living
Quarters occupancy is also where the idle-happiness penalty is avoided.

**Seeding obeys the same slot count.** `calculate_room_capacity` (two workers per three size
units) is the one formula, and `app/services/vault/seeding.py` must agree with it: a boosted
vault's crew formula counts a segment as three workers, so seeding used to place one worker past
the cap of every multi-segment production room — five in a size-6 generator that holds four.
No move path can undo that, because every move path refuses to overfill. `seed_working_dweller`
now checks the room's slots first and creates the surplus dweller **unassigned** instead: the
population target is preserved, the room is legal, and the assignment pass posts the newcomer
once a slot opens.

The same arithmetic governs graduation. A production room keeps its apprentice outside the
worker cap, so a teen who grows up starts counting against it; in a room already at capacity
that would leave an overfilled room no move path can repair. `release_graduated_apprentice`
(`app/services/room_assignment_policy.py`) therefore leaves the new adult unassigned in that
case — and only that case: a free slot keeps them, and rooms outside production count their
apprentices from the start, so maturing changes nothing there.

**Do not gate faction on the shared identity schema.** `DwellerVisualAttributes` validates curated
`DwellerTemplate` seeds, AI generation and partial updates, which legitimately carry a faction; a schema-level
gate rejects system content and breaks vault initiation, boosted seeding and rewards. Rejection belongs on the
user-edit path.

## AI prompt registry

AI instructions are append-only registry entries. Never edit `Prompt` rows directly:
create and activate a replacement with `uv run fo-cli version-prompt <name> --template-file <path>`.
The command retires the active row, clears the process cache, and rejects format placeholders.

## Background task session compatibility

Dramatiq game-tick actors create raw SQLAlchemy `AsyncSession` instances via
`sqlalchemy.ext.asyncio.async_sessionmaker`. These sessions do not provide
SQLModel's `.exec()` method. CRUD/services used by `game_tick`,
`process_vault_tick`, or other `task_session()` actors must `await
session.execute(...)` (never `.exec()`) unless the session factory explicitly
sets `class_=sqlmodel.ext.asyncio.session.AsyncSession`, and pick the result
accessor by statement shape: `.all()` for multi-column queries,
`scalar_one_or_none()` for aggregates, `.scalars()` only for single-column
entity results. Any session-factory or CRUD refactor in this path requires a
regression test using the raw SQLAlchemy session type.

### Worker event loop and task engine lifetime

Dramatiq actor functions are synchronous, but the tick services are async. Use
`app.core.async_runtime.run_async`, which keeps one persistent event loop per
worker thread; do not replace it with `asyncio.run`, which would create a new
loop per message.

Each loop owns one task engine. Never share an `AsyncEngine` between loops: the
default pool holds asyncpg connections bound to the loop that opened them.
The task engine defaults to `TASK_DB_POOL_SIZE=3` and
`TASK_DB_MAX_OVERFLOW=0` because a combat tick holds its lock connection and its
session while a nested objective handler opens a third. With three worker processes
and eight threads each, this caps the task side at 72 connections instead of the default 5+10
pool multiplied across 24 loops. `Settings` validates the combined API/task
budget against `POSTGRES_MAX_CONNECTIONS`; see `docs/DEPLOYMENT.md`.

Engines currently live until the worker process exits. If short-lived loops or
worker-restart tests are introduced, dispose each engine on its loop before
closing the loop; SQLAlchemy cannot dispose async connections from `__del__`.

Sources: [SQLAlchemy asyncio pools](https://docs.sqlalchemy.org/en/20/orm/extensions/asyncio.html),
[Python asyncio threading](https://docs.python.org/3/library/asyncio-threading.html).

## Radiation sources and outfit resistance

Radiation is either **ingested** or **external**, and outfits only resist the external kind.

- **Ingested** — irradiated water drunk while the vault has no water. It bypasses outfit
  resistance (`apply_radiation_gain(..., resisted_by_outfit=False)`): a hazmat suit or power
armor does not help, because the radiation enters through drinking. Non-humans stay immune and
RadAway is the only cure for humans.
- **External** — radscorpion incidents and wasteland danger events. Outfit resistance applies
  (see `OUTFIT_RADIATION_RESIST_BY_TYPE` / `OUTFIT_RADIATION_RESIST_BY_NAME` in
  `utils/hazard_resist.py`): hazmat suits block it fully, power armor blocks most.

Drought and famine are graded and non-lethal. Each tick accumulates active time at zero food and at zero
water into `GameState.food_deprived_ms` / `water_deprived_ms` (paused and offline time excluded). Past a
60-minute food grace or a 30-minute water grace, crews work at `hungry_output_multiplier` (0.7); food then
erodes health at 0.10% of max health per minute and water adds 0.15% of max health per minute as radiation,
both stopping at `deprivation_hp_floor_fraction` (25% of max health), so deprivation alone never kills.
Increments are computed from the persisted counters before the refill reset, so retries and catch-up windows
cannot heal a dweller. See `docs/backend/BALANCE_WAVE_3.md`.

Recovery is the one-shot **Treat Irradiated Dwellers** action: RadAway first (raises the ceiling), then a
Stimpack heals into it. Wasteland auto-use mirrors that order: RadAway fires
first once radiation has cut the ceiling by 25% of max health, then a Stimpak heals into it (gate:
health below 50% of full max health, so radiation never hides a wound); expedition-site damage is
recorded in the journey log.

## Damage and radiation reductions

Every reduction a dweller applies to incoming damage or radiation is resolved by one pure resolver
(`app/utils/damage_reductions.py`) and applied at one point per effect. The sources per channel:

| Channel | Identity (`identity_modifiers_for`) | Outfit | Team |
|---|---|---|---|
| PHYSICAL | `incident_response_pct` (faction perk) | — | `TEAM_HAZARD_RESIST` when active |
| FIRE | `incident_response_pct` (faction perk) | `outfit_fire_resist` | `TEAM_HAZARD_RESIST` when active |
| RADIATION | `radiation_resist_pct` (+ `radiation_immune` → immune) | `outfit_radiation_resist` (external only) | `TEAM_HAZARD_RESIST` when active |

**Stacking rule:** shares combine multiplicatively as complements — `combined = 1 - product(1 - r)` —
so the result is order-independent, and the amount is truncated exactly once, at the end
(`int(amount * (1 - combined))`). Immunity (ghoul, super mutant, Gen-1/2 synth) short-circuits to zero. This replaces the old
per-source sequential truncation, so small hits can shift by 1 (e.g. 3 damage with 0.15 + 0.20:
`int(int(3*0.85)*0.8) = 1` before, `int(3*0.85*0.8) = 2` now). The team share is owned by
`contamination_team_service` (`TEAM_HAZARD_RESIST`) and passed into the resolver by the service
callers; `app/utils/` never imports `app.services.*`.

Incident types map to channels via `effects_for_incident_type` in `app/models/incident.py`:
FIRE deals fire damage, RADSCORPION_ATTACK deals physical damage and also irradiates, everything
else deals physical damage without radiation.

**Ghoul regeneration in the glow.** In an irradiating incident each responder's radiation
magnitude (`min(damage - 1, damage // 2)`) heals a ghoul for
`IncidentConfig.ghoul_glow_heal_fraction` of that magnitude (default `0.5`, always at least 1 HP)
instead of dosing them; every other race takes RAD exactly as before. Super mutants and Gen-1/2
synths are radiation-immune and gain nothing — immunity is not affinity. The same magnitude still
reaches `expose_to_dose`, so a heal that rewards the ghoul also advances its state ladder. The
heal rides the round's single health write, applied before the death check, so it clamps at
`effective_max_health` and can pull a ghoul back from zero; `ghoul_glow_heal_fraction = 0`
restores the pre-ghoul behaviour.

### Wave 2 resource reserves

Primary production remains 0.0012 per SPECIAL point per output unit per second.
Power draw is 0.40 per weighted room size/tier per minute; food and water draw
are 0.30 per adult in the vault per minute. Dead/deleted dwellers and dwellers
on exploration or quests do not draw vault food/water; children and teens use
the existing 70% youth multiplier.

Catch-up uses steps of at most 60 seconds so restored power enables other
production on the following step. Fractional stock persists on GameState;
capacity and reserve clamps discard unusable excess/debt. After the existing
10-minute activity timeout, net-negative changes stop at 25% capacity, or at
the current amount if already below that floor. This never grants resources.
Active vaults retain full drain; returning resumes it. There is no Survival
mode selector yet. Production and medical storage limits remain in force.

### Wave 2 objective economy

Primary-resource objectives say **Collect** and count gross production, including
output at full storage. Fractional output persists until it produces a whole
objective unit; resource gifts and refunds do not advance these tasks. Medical
objectives count supplies actually retained in storage. Weapon/outfit/junk
objectives accept item events only. **Build** requires a new room, and quest
completion objectives say **Quests** rather than Expeditions. Training to a
stat threshold requires the resulting stat value, not merely a training event.

Non-starter assignment, correct-assignment, training and level-up templates
count distinct dwellers. Previously recorded progress remains intact; identities
are recorded for future events. A refreshed task starts a new counting window.
Templates have stable category-qualified keys, so labels may change without
duplicating templates or colliding with another category. Catalog migrations
preserve objective IDs, custom templates, historical links and ready claims.

Rewards freeze when earned. Pending earned rewards retain their previous payout
after the balance migration, and the UI displays that saved payout. Objective
rewards continue to suppress collection events to avoid reward feedback loops.
Starter grants remain unchanged. The uniform-selection caps-only expectation
for a fully completed batch is now 216.14 daily and 589.62 weekly (previously
1,034.09 and 2,959.62). The achievement caps pool before staged extensions was 43,765 (previously 95,250).
These are catalog expectations, not measured income: item/lunchbox value and
actual completion rates are excluded. Prices are unchanged pending income data.

## Arena active skills (prototype)

Real dweller fighters gain 20 charge per second of resolved combat while standing, capped at 100.
Countdowns and idle rooms do not charge. Each standing fighter attacks individually and pairs with a
separate standing enemy in team-slot order while numbers allow. Survivors may share the last enemy;
ordinary damage never spills into another target. Normal damage is 10% of that fighter's power per second,
capped at 5% of the target's maximum HP per second. Skills add an extra attack before the normal hit: single-target skills
use 1.5–2× its damage and cap, and area skills use 0.9–1× per standing enemy. Single-target skills follow the
fighter's chosen target. The full meter is reserved when queued and resolves on the fighter's next team turn.
Teams alternate one attack turn per Arena tick, starting with A. The next team persists across worker
reloads. Defenders do not retaliate during the attacking team's turn, and keep queued skills for their
own turn. Creatures and support bots have no manual skill. Journal timestamps represent persisted UTC
instants; the UI displays local 24-hour time and distinguishes skill use by icon and color.
Charge and pending attacks are persisted under the Arena room lock, cleared on match reset/interruption/finish,
and must never be trusted from a client. See `docs/features/WASTELAND_COMBAT_EXPANSION.md` for the prototype
balance table. The same attack and skill engine also powers single-scene expedition sites; incidents and quests retain their existing rules.

## Arena training bot partners

Team A fields dwellers only. Hunt allows one or two dwellers against catalog opponents. Brawl requires
two dwellers on Team A and a lead dweller plus a dweller or training bot on Team B. Duel stays dweller-only.
Each team has at most two participants. Bots never replace Team B's required lead dweller and do not occupy
vault population or room worker slots. Retired Team A bot selections are ignored; an incomplete legacy Brawl
stops until a real dweller fills Team A's partner slot.

The opponent/support catalog includes Training Eyebot 30 power/20 HP, Training Mr. Handy 20/30,
and Training Protectron 10/60. These are free arena opponents/partners, not owned dwellers. Their HP
persists across combat ticks and resets on a new match selection. Destroyed bots stay at 0 HP and deal
no damage. Only real dwellers get participant XP/happiness rewards; bot support adds no reward multiplier.
Existing match-completion morale rules, when enabled, remain vault-scoped.

Enemy-side bots face left, including picker previews. Creature artwork retains its native enemy-facing
direction. Incomplete partner edits stay local and disable Start until selection is complete; polling must
not overwrite an open bot selection. Dweller and creature cards share the same portrait, title, stats and HP
layout, with opposing slots aligned in common grid rows.

## Storage equipment access

- Dwellers exploring or on quests cannot equip weapons, outfits or pets from vault storage;
  the API rejects these requests with 409 until they return. The equipment panel explains the restriction.
- Equipping loot found during an expedition uses its separate exploration flow and remains available.

## Storage space: nuka-cola is free

Nuka-cola bottles do not consume vault storage. `StorageRepository.count_items` counts every
weapon, outfit, junk, pet and generic item **except** `Item` rows that are `consumable` *and*
named like `%nuka%` (case-insensitive) — so `used_space`, `available_space` and every downstream
consumer (grants, exploration rewards, incidents, loot overflow) agree. This is a deliberate
mutation over Fallout Shelter's storage design; all other consumables still count.

The same rule applies on admission: `rewards.items.grant_item` resolves nuka-cola candidates with
a zero-space requirement, so a full vault still accepts bottle rewards. Counting and admission
both import the predicate from `app/utils/storage_policy.py`; change it there only.

## Narration audio: cache-first provider chain

Voice lines are generated through a cache-first pipeline:

1. **Cache lookup** — a deterministic filename is computed from
   `sha256(text:voice_type:resolved_elevenlabs_voice_id)`,
   stored under `pa/<16-hex>.mp3` in the `dweller-audio` bucket. If the object already
   exists in RustFS, the URL is reused and no TTS API is called. Runtime synthesis
   and pack generation share the voice mapping in `app.utils.narration_keys`;
   changing a provider voice invalidates its cached recordings. Unmapped runtime
   voice types retain the default echo voice. Packs reject unknown voice types
   and local voice overrides. The new keys leave earlier alias-only recordings
   unused; no storage deletion or data migration is needed.
2. **ElevenLabs (quota-exempt)** — when `ELEVENLABS_API_KEY` is set, the ElevenLabs
   `eleven_multilingual_v2` model is used with `stability: 0.5` and
   `similarity_boost: 0.75`. The free tier has no token quota, so no
   `quota_service` check is performed. The `LLMInteraction` log records
   `provider='elevenlabs'` and `model='eleven_multilingual_v2'`.
3. **OpenAI fallback (quota-checked)** — if ElevenLabs is not configured or fails
   (logged as a warning on failure), the pipeline falls through to OpenAI TTS.
   The standard per-user token quota **is** checked here and enforced. The log
   records `provider='openai'`, `model='tts-1'`.

All paths write the audio under the cache key (`pa/<hash>.mp3`) so subsequent
calls hit the cache even when the provider chain differs. The existing
"already has an audio line" guard (`voice_line_url` present) fires before
cache lookup and raises `ContentNoChangeException` unchanged.

## Crafting orders

Each workshop (weapon, outfit, theme) has **one bench**, so a vault's orders run in sequence
instead of in parallel: a new order starts when the last order on the same workshop ends, and its
`estimated_completion_at` is that start plus its own duration. Different workshops work at the same
time. Materials and caps are taken when the order is queued, so a queue cannot hold orders the vault
never paid for. Cancelling an order refunds its junk and caps and pulls the rest of that workshop's
queue forward — the order already on the bench keeps its clock, and waiting orders keep their
durations. A paused vault shifts every order's window by the paused span, preserving the sequence.

## Room themes (Diner and Living Quarters)

- Only Diner and Living Quarters accept non-default themes; `apply_room_style` rejects any other room.
- Applying a non-default theme requires **tier 3** and a theme the vault has **crafted**. The standard
  style is always available, including below tier 3.
- Themes are crafted **once per vault** at the Theme workshop through the normal order queue
  (`junk + caps + time`). Each recipe tier accepts junk of that rarity or better, spent
  cheapest-rarity first, so late-game stock is never stranded by tier.
  Collecting the order writes the permanent `vault_theme` row; there is no
  per-room application item and no second craft. A theme with an active or uncollected order cannot
  be queued again.
- Boosted vaults are seeded with every catalog theme already crafted, so the selector is usable
  immediately. Standard vaults unlock themes only by crafting them.
- The room selector lists standard plus crafted themes. Below tier 3 it is disabled with a tier hint;
  at tier 3 with no crafted themes it points the player at the Theme workshop.

## Storage weapon maintenance

Storage rooms (CAPACITY + ENDURANCE) share a vault-wide protection pool. Only living
adult workers posted there contribute effective END, including outfit/pet and identity
production modifiers. Living Quarters are CAPACITY + CHARISMA; storage workers are
never included in conception or family-scenario living-quarter selection.

When `STORAGE_MAINTENANCE_ENABLED=true`, each eligible stored weapon gets at most one
trial per configured hour. Below 20 effective END the trial can downgrade one catalog
rung; above 20 it can upgrade one. At zero or at least 40 END the chance caps at 2%.
Catalog ladders sort by average damage, not rarity. Swaps preserve item identity and
rewrite catalog-owned fields through the item factory; there is no condition meter.
Single-rung and unknown items are excluded. Upgrades and rarity crossings have separate
configuration switches; blocked and unsuccessful attempts still consume the hour.

New legacy clocks initialize without rolling. Missed hours never accumulate; offline
passes advance clocks without rolling by default. Pause/resume shifts stored-item
clocks, and every return to storage resets the clock. ORM returns share a Weapon mapper
hook, while bulk unequip updates explicitly set the timestamp. Trial processing locks
storage and due weapons, persists aggregated notifications in the same transaction,
and delivers the bell/toast event only after commit. Notifications are limited to one
per direction per vault per 24 hours. Both storage notification types are intentionally always
delivered: upgrades are progression and degradation needs player attention, so routine category
preferences do not mute them. Maintenance is enabled by default; set
`STORAGE_MAINTENANCE_ENABLED=false` to disable it.

## Single-scene expedition encounters

New spatial site visits stay in one authored scene from entry through combat and outcome.
Discovery creates a bell notification and visible toast; entry remains available during the outward
and return journey until arrival home. Entering pauses travel, and closing the modal pauses player-driven
combat without losing HP, turn, skill charge or fractional damage. Retreat resumes travel and preserves
the encounter for re-entry. Cleared and defeated encounters are consumed for that journey. A site is
offered when the traveled trail passes within the reveal radius; its content may raise `offer_weight`
to widen that radius (`raider_tollbooth` uses 2.0 so it surfaces more often).

Combat reuses Arena attacks, alternating team turns, weapon skills and playback. Site turns cap each
hit at 25% of the target's max HP per two-second turn (Arena keeps 5% per second), so scaled
enemies still lose meaningful HP per hit; higher-level scenes may field two enemies at once. Encounter
enemy power/HP scales live in site content and never change the Arena catalog. The first pass is
forgiving: a modest unarmed dweller at the entry level should win with at least 60% health. Enemy pools
are explicit per scene: desert wildlife never appears inside an arctic research station. Each encounter
has a reason to enter and a short lore detail. The pre-entry threat estimate uses current health and
equipment, not level alone. New humanoids share the fighter presentation vocabulary with Arena.

Trivia nodes pin one or more distinct questions at entry, weighted toward the site's level band; each
correct answer advances to the next and only the last pays the reward vault. A wrong answer starts the
fight as before. Served option order is a stable per-run hash, so the authored answer slot is never a
tell. Reconnects resume the same questions, order and progress.

Defeat ends the encounter without site rewards, leaves the dweller alive at at least 1 HP, and resumes
travel. It does not protect against later travel hazards. Successful completion stages the haul, consumed
run, journey clock, event log and bell notification together, delivering notifications after commit.
The result modal surfaces rewards. A stale combat round is rejected, and reconnect never resets a fight.

Stat checks, choice/trap definitions and the old room engine remain available for later design and
saved legacy runs; new scene encounters do not expose those mechanics.

## Shopping trips (settlements and cities)

A shopping trip is a dispatch like any other — travel out, trade on arrival, travel home — but it never
fights and never pays XP. A trip is a trip, so the trip uses shopping vocabulary throughout: `purpose`
stays `trade`, the clock is `vaultlocationstate.shopping_available_at`, and the map card reads
"SHOPPING TRIP". The traders themselves are still caravans: `caravan_merchants.py` owns who visits, and
the card names the merchant, what they haul and where they trade in.

The fee is flat per tier — 150 caps at a settlement, 300 at a city (`EXPLORATION_SHOPPING_CAPS_COST_*`)
— charged at departure and forfeited if the run is recalled. The cooldown is per place, 24 h settlement
and 12 h city (`EXPLORATION_SHOPPING_REVISIT_HOURS_*`), stamped when the trade settles; a blocked or
recalled trip stamps nothing. One cart per trip, not per dweller, holds the shipment to roughly half of
a comparable clear. The merchant and the cart both derive from `(place, shopping_available_at)` and
`CARAVAN_ROTATION_HOURS`, so the map's offer is exactly the delivery and a retried settlement cannot
reroll the shelf.

### Chems the vault cannot store

Stimpaks and radaways are not crafting material: a dweller carries up to 15 of each, so a vault under
population 14 — no Medbay yet — is Doc Hoff's customer rather than a refusal. A returning party settles
its chems in one ladder: the Medbay/Science Lab cap takes what it can into vault stock, the returning
dwellers carry the rest home (15 of each per head), and only what no dweller can hold is sold at
`EXPLORATION_SHOPPING_CHEM_BUYBACK_VALUE` (25 caps, half the 50-cap shelf price). One journey-log line
records the split, so a cart bought with caps never silently disappears.

The same 15-unit ceiling is the one the counter respects: buying more than the vault can still carry is
refused before the caps leave, and a reward that finds no room waits in vault stock rather than pushing a
dweller over the ceiling.

Chems are consumed rather than built with, so a chems cart rides its own band (`chem_band`, 3-6, beside
the merchant roster in `settlement_trade.json`) instead of the per-place shipment band: 3-6 stimpaks is
150-300 caps of shelf value against a 150-cap settlement fee, where a material-sized 1-2 was worth less
than the trip it paid for.

### The visiting caravan

The same traders also come to the vault, as a page under `/vault/:id/caravan`. The schedule is
derived, never stored: a period index (`CARAVAN_ARRIVAL_PERIOD_HOURS`, default 8 h) with a per-vault
crc32 offset inside the period's slack places the arrival, the trader is
`CARAVAN_ORDER[(period_index + crc32(vault_id) % 4) % 4]`, and the stay lasts `CARAVAN_STAY_HOURS`
(4 h). There is no cron and no arrival column, so "away — next caravan in 2 h 14 m" is always
answerable and the circuit advances on its own.

The shelf cannot be derived, because a retried request must see what it saw and sales must be
remembered. The first read inside a window freezes a `caravanvisit` row — unique on
`(vault_id, window_start)`, `stock` and `sold` as JSON — and later reads use it. Stock is up to
`CARAVAN_STOCK_SIZE` (4) distinct SKUs from the merchant's catalog under `CARAVAN_STOCK_MAX_RARITY`,
picked and quantitied by a SHA-256 of `(vault_id, window_start, merchant_id)`, never `random`. Buying
charges catalog `value` × `CARAVAN_PRICE_MULTIPLIER` (1.25) through `withdraw_caps`, grants through
`grant_item`, and records the sale in `sold`; the whole purchase is one transaction. The grant is
deferred so no collection event fires while the caps debit is uncommitted; the event is delivered
once the purchase commits.

## Overseer orders

The Overseer gives one standing order a day from the Office (`overseer_order_service`, catalog in
`app/options/overseer_orders.py`). Every order has a benefit and a price, and who holds the chair decides which are on
offer: anyone can give Double shifts or Rest day, Family hours needs a living partner, child or parent in the vault,
and ghouls, super mutants and synths each have one of their own. Eligibility is checked when the order is given.

`vault.overseer_order` (`key`, `dweller_id`, `issued_at`) is both the running order and the daily lockout
(`ORDER_TERM_HOURS`). Effects are derived on read: a dead issuer or a missing Office suspends them, and `ended_at`,
set when the chair changes hands, stops them for good. The wait for the next order runs on either way, so reseating
someone never buys a second order. The clock stands still while the vault is paused, and no order can be given then.

Catch-up counts only time in force. Demolition records `missing_at`. The issuer’s death timestamp supplies
`dead_at`, which a seat change or clock shift preserves. Rebuilding or reviving closes the corresponding gap
in the same transaction. Overlapping gaps count once. Resume shifts these boundaries along with the order.

- **Production** scales the tick and rushes at the same place as the collectible set bonus.
- **Food and water use** scales consumption, not output.
- **Contentment** is a named part of the happiness target for dwellers inside the vault.

`GET /overseer/vault/{id}/candidates` lists every adult with the orders only they add and how many complaints they can
hear, so the player compares people before appointing one. An order's words come from its numbers (`OverseerOrder.effects`).

In the client the Office opens on two desks, Daily order and Complaints, before the tabs every room has. `officeHint`
picks the one decision the map marks with "!": a worsening complaint, an empty job, a free order, then any complaint.
Every choice is reviewed before it is saved.

A long catch-up counts an order only for the part of the window it covered, in stocks and in happiness. Vault 99's player gives orders in the elected
Overseer's name, and a new winner ends the old one. Vault 66 has no Overseer and no orders.

## Self-governed vaults (Vaults 66 and 99)

Two opt-in scenarios take the Overseer's seat from the player (#1928): `appoint` and `recall` refuse with a 400
and the board always opens `CASE_CAPACITY_WITH_OVERSEER` cases. `election_service.hold_due_vote` runs in the
tick's `election` phase at most every `ELECTION_TERM_HOURS` once the Office stands. It locks the vault row and
re-checks that the vote is due, so a retried tick never votes twice. Pausing shifts the clock forward on resume.
The last vote is stored on `vault.overseer_ballot` and served on the petition board.

**Electorate:** living adults at home. Dwellers exploring, questing, raiding or with an off-vault Combat Zone
party neither vote nor stand; an in-vault arena fighter does.

**Vault 99 — Elected Overseer.** Each voter backs the other adult with the highest
`charisma × ELECTION_CHARISMA_WEIGHT + affinity (+ ELECTION_INCUMBENT_BONUS for the incumbent)`. The most votes win;
ties go to the incumbent, then the higher charisma, then the lower id. A lone adult wins unopposed; with nobody
home, a living incumbent keeps the chair. Each result sends `OVERSEER_ELECTED` from the winner.

**Vault 66 — Governed Collectively.** No Overseer. While a petition is open, the assembly votes on the worst case:
a voter whose affinity with both parties sums above zero votes to reconcile, anyone else to separate (the parties
themselves always separate). Reconcile needs a majority and `RECONCILE_CAPS`; otherwise the pair is separated.
The ruling goes through `petition_service.rule(commit=False)`, so ruling, caps, session and the `ASSEMBLY_RULED`
notification commit together. The player still rules the second case.
