# Issue #1834 — five community suggestions, triaged

Status: **decisions settled 2026-12-13** — D1 full, D2 a converting reservation, D3 move the sting,
D4 deferred, D5 design first. Three sub-questions of D2 carry the recommended defaults and are flagged
in the issue. Nothing here is implemented yet.
Owner: maintainer. Related: issue #1834, `AGENTS.md` ("Feature intake and size policy"),
`fallout-feature-intake`, `docs/features/EXPLORATION_SYSTEM.md` (stale),
`docs/features/EXPEDITION_MAP_CONTRACT.md` (contract draft, no code authorised).

## Goal

Turn one contributor's five unrelated suggestions into decisions and, where it survives the size
policy, scheduled work with a real cost. Two of the five are cheap content, one is a real feature,
one is a defect report that conflicts with a documented intent, and one is not implementable in this
engine as stated.

| # | Suggestion | Verdict | Cost |
|---|---|---|---|
| 1 | Redirect an exploring dweller | **Build** — additive action, not a new system | ~800–1,100 lines, 16–20 files |
| 2 | Corridor / empty room | **Rejected as reported, shipped narrowed** — a 1-unit slot reservation that converts in place | ~250–400 lines, 12–16 files |
| 3 | Rush music starts before the stamp | **Fix** — sting is cut mid-phrase by design | ~4 prod lines, ~6 test lines |
| 4 | Marketplace | **Deferred** — waits on a dweller-to-dweller trade design | 0 now |
| 5 | Farm feeding the Diner | **Design first** — idea kept, no code until a full plan exists | design slice |

## 1. Redirect an exploring dweller

### What exists

Movement is a pure function of `(origin, heading, start_time)`, not a steered path —
`exploration_service._forward_position` (`backend/app/services/exploration_service.py:768-775`).
A destination is already a field: `Exploration.target_location_id` (`models/exploration.py:109`,
issue #772) with `uq_exploration_active_target` (one party en route per point, `:94-104`). It is
written only at departure (`exploration_service.py:516-527`), together with everything the arrival
depends on: `duration`, `clear_tier`, `purpose`, and a frozen `encounter_snapshot`
(`models/exploration.py:122`). `ExplorationUpdate` cannot mutate any of it
(`schemas/exploration.py:29`).

Three different "discovered" concepts exist: per-vault fog `VaultLocationState`
(`models/world_location.py:78`) gated by `DwellerLocation.is_unlocked`
(`crud/world_location.py:263`), expedition sites found per-journey into `Exploration.events`
(`expedition.py:352-410`), and no per-player discovered-sites table.

The map surface already renders and click-targets explorers (`WorldMap.vue:875-920`,
`MapView.vue:164,358`) but the only affordance is "View details"
(`DwellerMarkerPopover.vue:155`), and the dispatch picker explicitly filters explorers out
(`MapView.vue:530`). No endpoint mutates a live run.

`docs/features/EXPLORATION_SYSTEM.md` is stale (pre-spatial: no position, heading, target or
dispatch). `EXPEDITION_MAP_CONTRACT.md` constrains any route feature — *must be a discovered marker
and a visible tile*, *one player-facing ETA* — and says nothing about mid-flight redirection.
So: a genuinely new capability, but on existing vocabulary.

### Gate

- **Player action:** sending a party somewhere becomes a decision made twice instead of once —
  at departure and at the moment a marker looks worth it. Existing code owns the target, the
  snapshot and the map; nothing new is invented.
- **Data or system:** neither — it is a new verb on existing state. No new table if `trail` and
  `position_as_of` carry the dogleg.
- **Replacement:** replaces the recall-and-resend dance (two actions, a lost run, a wasted seed).
- **Cost:** ~330–450 backend prod lines across 8–10 files, ~120–200 frontend prod across 4–6,
  ~350–500 test lines, 0–1 migration. Comparable: #1493 trade caravans (1,099 lines, 28 files);
  #794 targeted dispatch alone was +289 backend.
- **Playtest:** does a player who can retarget actually retarget, or does the map stay a read-only
  trophy wall? Watch redirect frequency per session and whether redirected runs convert to clears.
- **Flag:** none proposed; the action is additive and reversible (remove the endpoint and button).

### Risks

- **Snapshot drift** is the whole cost: redirecting to a *different* site invalidates
  `encounter_snapshot`, `clear_tier`, `purpose`, `duration`. Reuse requires extracting the ~90-line
  snapshot block out of `dispatch()` (`:449-505`) rather than duplicating it.
- **Return leg is a single ray** (`_advance_return`, `:866`) — a dogleg makes the explorer cut home
  across terrain and misreport `journey_distance()`.
- **Occupied target** raises `IntegrityError` unless pre-checked (`crud.exploration`, pattern at
  `:533-543`).
- **Timer semantics**: duration is computed from the *original* distance; a longer leg hits the
  `time_remaining_seconds() <= 0` branch and resolves the fight with `arrived=False`
  (`game_tick/dwellers_tick.py:196`).
- **Doc debt**: shipping without amending `EXPLORATION_SYSTEM.md` leaves a contradictory spec.

### Decision D1 — scope of "redirect"

- **A. Roam → targeted dispatch (the issue as written).** The explorer becomes a dispatched party
  aimed at a discovered marker: new `purpose`, `clear_tier`, `encounter_snapshot`, `duration`.
  Flips the run from "random events, no fixed end" to "one fight on arrival" — a real economy change
  (roam loot vs site haul). ~800–1,100 lines.
- **B. Retarget a dispatched party only.** Roughly half the size, touches no balance, but does not
  answer the report: the reporter is describing an explorer who walks one direction forever.
- **C. Defer.**

Recommendation: **A**, in two slices — backend retarget (settle → rebase origin → re-snapshot →
recompute duration) behind tests, then the map affordance. Accept "straight home from the new point"
as the return-leg rule for slice 1 and record it in the doc.

## 2. Corridor / empty room — rejected as reported, shipped as a converting reservation

**Decision (D2):** a 1-unit corridor that reserves a build slot and converts in place into the room the
player actually wanted. The facts below kill the report *as written* — a cheap filler placed **between**
two rooms — and each one is a thing the conversion design has to answer:

1. **The price premise is impossible.** `RoomBase.base_cost` is `Field(ge=100)`
   (`models/room.py:22`). The elevator already sits at the floor: 100 caps. A corridor "priced
   like an elevator" costs exactly the same as the cheapest thing that can exist — and nothing can be
   cheaper.
2. **"Between two rooms" is permanent dead space.** Destruction is row-end only
   (`room_rules.validate_row_end_destroy`, `:156`), and remodel splits/merges within a type — it
   never converts a room into another room (`room_remodel_service._validate_remodelable`, `:18-25`).
   A corridor wedged between two rooms can never be demolished or converted.
3. **There is no 1-unit cell to place it in.** Geometry is slot-addressed at 3 units plus the 1-unit
   shaft: `room_slot_starts()` → `[0,3]` and `[7,10,13,…]` (`core/grid_config.py:25-29`). A size-1
   room at x=7 spans 7..7 while the next buildable cell is 10, so `_validate_footprint`'s touch test
   (`right + 1 == start`, `room_rules.py:144-153`) fails forever after it.

A 3-unit version is merely a do-nothing room that still draws power
(`power_consumption_rate * size * tier`), can be staffed without limit through the API
(`room_assignment_policy.py:108-111` returns on `capacity <= 0`), inherits incidents
(`crud/room.py:257-273` excludes only Elevator/Arena/Response) and renders the elevator glyph
(`RoomGridCell.vue:96`). Every one of those needs a carve-out; the result is worse than the
cheapest real room.

### The shape that ships

The corridor is a **reservation**, not a filler: build it for 100 caps at any build slot anchor, and it
holds that slot until it is converted into a real room or demolished.

- **Record:** one entry in `data/vault/rooms.json` — `Corridor`, `Misc.`, no ability, no formulas,
  `size_min = size_max = 1`, `base_cost = 100`, `incremental_cost = 25`. That makes it non-unique (a
  second corridor is legal) while `size_max = 1` refuses every merge (`room_service.py:221-222`).
- **Convert in place:** the missing verb. `POST /rooms/{id}/convert` takes a room name, validates it
  as buildable at the same anchor, charges the target's full price and credits the corridor's 50%
  refund (`room_rules.room_refund`, `:223`), then mutates the row: same `coordinate_x/y`, new
  name/category/ability/cost/tier 1, `size` 1 → the target's `size_min`. Re-runs the vault attribute
  recalculation and the merge pass.
- **Demolish anywhere in its row:** corridor is exempt from `validate_row_end_destroy`. A reservation
  that could only be cancelled at a row end would be the same trap it exists to prevent.
- **No dwellers, enforced server-side:** corridor reports `capacity = 0` and
  `room_assignment_policy` returns a refusal instead of an early return — closing the hole that lets a
  size-1 room take unlimited dwellers today.
- **No rush, no incidents, no power draw:** `room_rush_service._blocked_reason` already refuses
  non-production rooms (`:99-102`); add corridor to the incident-target exclusion list next to
  Elevator (`crud/room.py:257-273`); power draw is `power_consumption_rate * size * tier`, so a
  size-1 room already draws a third.
- **Its own glyph:** `RoomGridCell.vue:96` keys the 1-unit rendering on `size <= 1` and hardcodes
  `mdi:elevator`. Key it on name/category instead.

Registration cost: `rooms.json` (1 record), `room_assets.ROOM_NAME_TO_ASSET_KEY` (icon fallback until
art exists), the grid glyph, `roomParts.getRoomDetailParts` (no `dwellerList`, no upgrade, one action),
`room_rules` (adjacency exemption + demolish rule), the conversion transaction in `room_service`, a
schema and an endpoint, the frontend action, tests (conversion price/refund, merge refusal, capacity
refusal, mid-row demolish, incident exclusion, buildable-menu appearance), and a
`docs/backend/GAME_MECHANICS.md` paragraph. ~250–400 lines, 12–16 files, no migration.

Defaults taken when these three questions went unanswered (veto is cheap, they are one line each):
conversion is **full price with the corridor's 50% refund credited**; demolition is allowed **anywhere
in its row**; the corridor ships with an **icon fallback** and art is a follow-up.

**Revisit conditions** if this is ever reopened past the narrow version: a second addressing scheme for
1-unit room cells, or remodel learning room-type conversion in general.

## 3. Rush music — a sting cut mid-phrase

`useRoomRush.requestRush` plays `rushMode` when the **odds dialog opens** (`:88`), and
`confirmRush` **stops** it at the moment the rush runs (`:113`), replaced by a `rushGo` sfx (`:114`).
`rush-mode.mp3` is 11.15 s. So the player hears the theme start one screen early and get cut by their
own click.

This is not an accident: commit `b2777e50e` (#1168) says "play the Rush Mode theme while the
confirmation is open", and `tests/unit/.../useRoomRush.test.ts:109` locks it. The audio manager has no
preload path that could fake it (`audioManager.play`, `:248-266`); if sound appears with zero Rush
clicks, that is a different, unreported bug — ask for a build hash.

### Decision D3 — where the sting belongs

- **Move it to activation** (~4 prod lines + ~6 test lines, invert `useRoomRush.test.ts:109`):
  the theme plays while the rush resolves and stops when the outcome cue fires.
- **Keep it on the dialog** and accept the truncation: mark #1834's item closed as intended
  behaviour.

Recommendation: **move it**. A sting that is always cut by the click that matters is inelegant
regardless of which commit wrote it; the doc line in #1168 changes with it.

## 4. Marketplace — data plus one happiness part

Rooms declare production through `category` + `ability` + `output`, never a `produces` field
(`models/room.py:20-27`), and per-worker output already folds in SPECIAL, outfit, pet, collectible,
magazine and faction bonuses via `effective_stat` (`resource_manager_service.py:441-450`) — so
"SPECIAL and outfits affect it" is free for any production room.

Precedent: the **Radio studio** is `Production` + `Charisma` with no `output_formula` and produces
nothing; `test_crud/test_room.py:386-396` whitelists exactly that shape. Happiness is a drift toward
a target (`happiness_service.py:337-372`) built from named parts (`game_config.py:419-437`), and two
rooms already shift it — Living Quarters as a target part, Radio studio as room and broadcast parts
(`radio_service.py:139-164`).

Nothing supports dweller↔dweller trade: inventory is vault-level equipment, `Dweller.is_traded` is a
dead marker (`models/dweller.py:66-68`), and the external trade that exists is party-level
(exploration TRADE trips, caravan visits, envoy `trade_gate`).

### Decision D4 — deferred (decided 2026-12-13)

- **Data + happiness part (recommended):** one `rooms.json` record (Charisma, no output) plus a
  staffed-room happiness part modelled on the radio broadcast — ~20–30 prod lines in 4 files, ~30
  test lines, **no migration, no new state**.
- **Caps per tick:** adds a `caps` branch to production, payout plumbing and remainder handling,
  and rebalances the resource suite (~100 prod lines, needs balance sign-off).
- **Real trade ledger:** 1–2 new tables, a new tick phase, new events and a ledger panel — a
  subsystem, not a room. North of the size policy for one contributor suggestion.
- **Data only:** the room exists and does nothing.

**Not now.** The suggestion's own premise — dwellers interacting with each other through trade — is
precisely the part that is a subsystem: per-dweller holdings or a vault-level exchange, an offer
ledger, a tick phase with idempotent settlement, new event kinds and a panel to inspect it. Shipping
the room without that would be a do-nothing room with a lie in its copy, which is the one thing the
intake policy exists to prevent.

**Revisit when** a dweller-to-dweller interaction design exists. The narrow variant stays recorded so
that design starts from a measured cost rather than a wish.

## 5. Farm — content yes, dependency no

Food is one vault scalar with **two** producers already (Diner and Garden, both Agility, plus
Nuka-Cola's Endurance third; `resource_manager_service.py:496-520`). `ability` is simultaneously the
required SPECIAL and the output selector, mirrored in `services/vault/economy.py:37-43` and the
frontend (`roomParts.ts:70-74`).

- **Second Agility food room:** one `rooms.json` record, zero code — subject only to
  `test_crud/test_room.py:395-396` demanding a positive `output_formula`. A Garden clone with a
  different name and art.
- **New SPECIAL for the Farm:** three maps to edit, and builds fail *after* price quoting (this is
  what #1713 exists to prevent).
- **"Farm feeds the Diner":** no room-to-room input exists anywhere. A multiplier would have to be
  applied per room in `calculate_room_production` (`:296-319`), inherited by the offline window
  (`:198-208`) and by rush (`room_rush_service.py:368-380`), mirrored in the frontend quote, and it
  would move a documented balance baseline (`game_config.py:488-507`) that the seeded-rate and
  deprivation tests assert against.

### Decision D5 — design first (decided 2026-12-13)

The idea is kept, the code is not written yet. "The Diner receives its food supply from the Farm" needs
a full plan before a line of it: the multiplier's shape and where it is read once per window, its
inheritance by the offline slice loop and by rush, the UI surface that explains a reduced diner, and the
balance baseline it moves (`game_config.py:488-507`, asserted by `test_seeded_resource_rates.py` and
`test_deprivation_ladder.py:310`).

Still on the table once that plan exists:

- **Content:** Farm as a second Agility food room; "feeds the Diner" stays narrative — 1 JSON record.
- **Dependency:** a real input→output system, its own slice and balance pass — ~180 prod lines plus
two suites to re-baseline.
- **Skip.**

## Sequencing

1. **Rush sting** — bug-shaped, ships alone first (issue filed from this document).
2. **Corridor** — reservation + convert-in-place; the one gameplay change that is bounded, has no
   migration and no balance surface.
3. **Explorer redirect** — the headline feature, and the largest: slice 1 is the backend retarget
   (settle → rebase origin → re-snapshot → recompute duration), slice 2 the map affordance.
4. **Farm** — after a design document, not before.
5. **Marketplace** — parked behind dweller-to-dweller trade; recorded with its revisit condition, not
   as silent backlog.

## Out of scope

- Per-dweller inventory, trade ledger, auction or anything that makes dweller↔dweller exchange
  stateful.
- Room-type conversion in remodel.
- Any change to the expedition-site discovery model.
- Reworking the 3-unit slot grid.
