# Expedition Map — Decisions and Visibility Contract

> **Status:** proposal / contract draft. No production code, schema, or API changes are
> authorized by this document. It supersedes the cross-cutting statements in
> [`MAP.md`](MAP.md) (§Fog-of-war contract) and [`TILE_MAP_INTEGRATION.md`](TILE_MAP_INTEGRATION.md)
> (§D4, §D5) where they disagree; those documents now point here.
>
> One document by request: it merges the `isVisible()` predicate specification with the
> road/ETA decision record and the delivery plan, so the contract is written before any
> implementation.

## Why this exists

The map makes two incompatible promises today:

- **Production terrain is decorative.** Nothing the player sees is derived from it.
- **Prototype terrain is simulated.** It determines travel cost, routing, and ETAs.

Two surfaces, two promises. The resolution is not "pick one" — it is to make the map an
**expedition-planning surface** in which geography becomes authoritative *gradually*, and
to hold a single rule while it does:

> **Terrain is decorative until the first player-facing number is derived from it.**
> The moment an ETA is shown, geography is a simulation claim and must be truthful.

Everything below follows from that rule. The target questions the map must eventually
answer are: *where should I send someone, why there, and what makes this journey
different?* That needs travel time, location purpose, discovery, and a few meaningful
route tradeoffs — not tactical movement or a game engine.

## Direction decisions

### DD1 — Expedition-planning surface, gradually authoritative geography

Adopt the planning surface as the product direction. Introduce authoritative geography in
increments, gated by the terrain rule above and by the integration boundary in `MAP.md`
Phase 5. No silent substitution of the tile world for the registry.

### DD2 — One player-facing ETA

The planning UI shows **exactly one** travel estimate. Showing both "prototype ETA" and
"production ETA" is a **developer-diagnostics-only** affordance and must be labelled as
such. This reverses `TILE_MAP_INTEGRATION.md` D4's "display both labeled" as a player
behavior.

- Production dispatch (`dispatch_travel_hours`) is authoritative once integration lands.
- The prototype ETA is illustrative until parity is proven.
- A **scout** ETA is a separate, explicitly approximate estimate (see DD4); it is not a
  second number for a known destination.

### DD3 — Roads must mean something, but not only speed

A prominent road network that confers no benefit is a **lying affordance** — worse than no
roads. Current prototype `findPath()` uses terrain costs only (`astar(..., TRAVEL_COST)`,
`worldgen.ts`), so roads are visually load-bearing but mechanically inert.

- **v1 experiment:** a road travel discount (~0.7× on road tiles), matching the proposal
  parked in `DECISIONS.md`.
- **Acceptance:** the discount must change the *chosen destination or route* in a
  meaningful fraction of representative cases. If it only changes the number slightly,
  roads are decoration: restyle them as background texture and stop calling them a network.
- **Exposure (decided 2026-12-18, maintainer): raider tollbooths.** Roads stay faster, but
  gangs hold some of them. Behind `features.road_tollbooths` (dark until play-tested).
  - *Placement:* derived from the roads payload alone (`road_routes.booths`): road vertices shared
    by two or more roads, at least `BOOTH_GAP` (12) apart and `BOOTH_CLEARANCE` (5) from every vault
    slot, taken or free. Tier 1 on country roads, 2 on a highway, 3 where highways meet; the toll is
    `exploration.road_tolls` by tier (5 / 10 / 20 caps). The id is the vertex, so no list order or
    occupancy can move a booth. The default world has 21.
  - *Visibility:* a booth shows on the atlas and in route previews only once its tile is explored,
    even when the found road it sits on runs on into fog. The preview lists the booths the route
    passes and their total toll.
  - *The stop:* a leg notes the booths on its route when it is planned (`exploration.tolls`), and
    movement halts on the first one it reaches, paused from the moment it arrived
    (`app/services/exploration/tollbooths.py` owns the rest). The tick reports the stop once
    (an `EXPLORATION_UPDATE` notification, `meta_data.event = "tollbooth"`); the player answers with
    `POST /explorations/{id}/tollbooth`, naming the booth so a replayed answer cannot settle a later one: **pay** (caps, then on), **fight** (one auto-resolved fight
    against a tier-scaled gang, wounds but never kills; a loss detours), or **detour** (a new leg from
    the booth; the gang holds the road within `LINK` of it, so the leg walks off-road to rejoin
    farther on, and a detour always costs time. The dispatch deadline stretches to cover it; with no
    way around, or none that fits the 24-hour trip, the run turns home). Unanswered `exploration.toll_answer_minutes` (30) after the report, the tick picks
    detour, so an absent owner is never charged; it always reports before it detours, and an answer that
    beats the tick still counts. A stopped run neither arrives nor runs out of time. A booth dealt with is not asked again on that run; return legs and
    straight walks never stop. While stopped, the run cannot be steered or enter a site; a recall
    drops the stop. Turning the flag off waves a stopped run through, free, and stops no run already
    out. On screen: found booths are atlas markers with their toll, the dispatch preview warns of the
    booths on the way, the report is a warning toast whose "Answer" opens the explorer, where a panel
    offers the three answers, and the explorer card carries a TOLLBOOTH chip. *Shipped dark.*
- **Decided 2026-12-17 (maintainer):** routes may use only *found* roads. A road counts as
  found once any part of it lies in the vault's explored area; the route may then follow the
  whole road, and walking it reveals the rest. A planned route is drawn only through explored
  tiles. Redirects are unlimited.
- **Plan:** (0) *measured 2026-12-17* on the default world (8,900 slot-to-place trips, every
  road counted as found): at 0.7x road time only 7.5% of trips arrive a whole hour sooner after
  rounding; at **0.5x**, 41% do (60% take a road, 1.38 h saved on average). Roads therefore cost
  0.5x. Off-road walking keeps today's speed: terrain multipliers would make 20-46% of trips
  slower than now, so roads only ever help. (1) a backend route finder over the stored road
  graph plus short land-checked off-road links; (2) dispatch and redirect legs walk the route
  polyline (nullable per-leg route column; empty keeps today's straight line) and take their
  one ETA from it; *(1) and (2) shipped: `app/utils/road_routes.py`, `exploration.route`;* (3) *shipped:* roamers join and follow found roads that run near their heading. The
  map draws each run's route and a dispatch preview (`GET /explorations/route-preview`) beneath the fog. The
  explored area that decides "found" is derived once, on the backend (`explored_mask` in
  `app/utils/world_terrain.py`), and served with the vault map for the fog.
- **Dependency:** road semantics **gate the ETA freeze**. Changing road cost retunes every
  ETA, so decide DD3 before treating any ETA as stable.

### DD4 — Unknown territory needs an intentional action ("Scout this frontier")

Known-only routing is the right boundary, but players need a way past it. A scout
interaction selects a **revealed edge or broad unexplored sector** and returns an
**approximate duration**, never an exact hidden destination or hidden cost.

This is a **second targeting mode**, not a variant of destination routing. Define it
before the ETA contract hardens, or it will be bolted on badly.

### DD5 — Discoveries are additions to an atlas, not fog removal

On arrival: reveal a small patch of geography; introduce the location's name and
silhouette; show a discovery toast/card; add it to the location index and Journal.

**Mirror the existing production pattern** (unlock toast + Journal + notification bell per
`GAME_MECHANICS.md`, never bell-only). Do not invent a third discovery-surfacing pattern in
the prototype.

### DD6 — Visual direction: restrained CRT atlas

Quiet terrain, crisp water and roads, strong landmark silhouettes — chosen over a realistic
heightmap as the first player-facing treatment. A heightmap may improve hill readability
later; it is not the next milestone.

**Four-tier hierarchy** (three is not enough — this is where the locked-hint question
came from):

```
terrain / roads  <  unknown hint  <  known marker  <  home / selection
```

- Terrain differs by sparse textures/hatching as well as color.
- Roads, historical discovery trails, and the selected travel route use clearly different
  line styles.
- Labels appear primarily for home, selection, and hover/focus.
- Minor caches appear at closer zoom levels, not competing with major sites.
- Shape, outline, brightness, and line pattern carry information; color alone does not.

### DD7 — Prototype stays a de-risking surface

The prototype de-risks the geography and decision model; the **production map** owns the
player surface. Integrate only through the `MAP.md` Phase 5 mapping contract. Do not let
the prototype become the planning UI by default.

### DD8 — Projection is not compatibility

Projecting production coordinates onto the tile canvas is mathematically useful but does
**not** make the worlds geographically compatible. A real location can land on prototype
water or somewhere inconsistent with its category. The amber overlay is a **mapping
diagnostic**, not evidence the worlds fit. Resolving a conflict (terrain override vs
relocation) is a gameplay decision.

## Visibility contract — `isVisible()`

This is the single source of truth for "may the player see/interact with this?" It
replaces the ad-hoc visibility checks currently scattered through
`MapPrototypeView.vue` (rendering, selection, routing, ETA, hit-testing).

### Predicate

Two independent inputs, both per-vault:

- **Tile mask** — `explored[x, y]` for terrain, roads, and decorative geography.
- **Discovered marker IDs** — for landmarks, vaults, and sites (a marker is known because
  it was discovered, **not** because its icon touches a revealed cell).

```
isVisible(x, y)        → dev/showAll OR explored[x, y]
isMarkerVisible(id)    → dev/showAll OR id ∈ discoveredIds
```

There are exactly two mechanisms. Everything that needs visibility calls one of them; no
consumer re-derives it.

### Consumer obligations

| Consumer | Must do when not visible |
|---|---|
| Terrain / decor rendering | Not drawn. Clip roads/decor at the explored boundary. |
| Marker rendering | Not drawn. Icons must not overhang from a hidden cell into revealed space; clip or cull by marker visibility, not by paint order. |
| Selection / hit-testing | No-op. A hidden place must never become the selection. |
| Route origin | Origin must be a visible tile. A hidden vault cannot set the origin in player mode. |
| Route destination | Must be a discovered marker **and** a visible tile. |
| Pathfinding | Search **explored + traversable** cells, plus the full length of any *found* road (one with at least one explored cell; see DD3). No other unknown cell. If none exists: "No known route". |
| ETA | Derived from the same constrained path, found roads included. No full-world cost. No number when the route is not known. |
| Route drawing | Draw the planned route only through explored tiles, even where it follows a found road beyond them. *Shipped:* routes draw beneath `FogLayer`, so the fog hides any stretch the vault has not explored. |
| Detail panel | Discovered markers only. |
| Index / lists | Discovered markers only. |
| Keyboard / touch / focus | Focus lands only on visible entries. A known-location list is the non-mouse access path. |
| Developer mode | `showAll` bypasses for diagnostics, clearly labelled as developer-only. |

### Invariants

- **One rule.** The fog overlay is presentation; it must never be the only thing enforcing
  visibility (an overlay that only paints opaque rectangles is insufficient).
- **No leak through geometry or cost.** Hidden route geometry and exact hidden travel costs
  are never rendered, returned, or hinted at.
- **Per-vault isolation.** Switching vaults must not reuse another vault's discoveries,
  selection, or cached visibility.
- **Dev/player split is explicit.** `playerPreview` gates the strict contract; developer
  diagnostics may expose the full world but must be labelled.

### Production vs prototype: two sanctioned presentations

Both preserve the invariant "unknown *identity* is never exposed":

- **Production map (chosen):** locked places render as **anonymous hint pins** — position
  shown, name/type/actions withheld (`marker-locked` style, no Dispatch). This is the
  "explicit projection" permitted by `MAP.md` §Phase 5.
- **Prototype player preview:** unknown places are **hidden entirely** until discovered.

The difference is intentional (the prototype tests discovery feel; production motivates
chat and expedition). It must be reconciled before there is a single player surface — see
Open questions.

## Verified implementation gaps

All verified against the current prototype. These are the contract violations DD1's rule
makes load-bearing; fix the predicate once and they collapse into it.

| Ref (`MapPrototypeView.vue`) | Gap |
|---|---|
| `:1096` (root cause) | Fog is a paint operation drawn after markers, so it culls nothing structurally. No shared visibility rule feeds selection, routing, ETA, or detail. |
| `:873` | `onCanvasClick` resolves vaults/locations from `world.value.*` before any visibility check: a hidden location becomes `selectedLocation`; a hidden vault sets `routeStart`. In `playerPreview`, destination is gated (`:908`) but origin is not. |
| `:905` | Player routing checks the destination is explored, but `findPath()` searches the full terrain, so a known destination can route through unknown cells and draw them. |
| `:682` | `selectedLocationEta` independently runs full-world `findPath()` from `world.origin`, with no preview/fog guard. |
| `:1200` | Canvas binds only mouse events; there is no known-location list or keyboard/touch selection path. |

## Delivery plan

1. **Wire `isVisible()` through every consumer** (rendering, selection, origin,
   destination, pathfinding, ETA, detail, lists, focus, hit-testing). Fixes the gaps above.
2. **Decide road semantics (DD3) and ETA authority (DD2)**, then freeze the ETA.
3. **Build one complete loop:** scout → discover → inspect → dispatch → revisit.
4. **Apply the restrained CRT atlas (DD6)** — three-to-four-tier hierarchy and
   zoom-dependent detail — as part of step 3's verification, not after it.
5. **Settle production geography/identity mapping** (`MAP.md` Phase 5) last.

Do **not** broaden the generator further before step 3. Proving that one small area
produces interesting expedition decisions tells you more about the right map than another
layer of cartography.

## Open questions

- **Single player surface:** anonymous hint pins (production) vs hidden-until-discovered
  (prototype)? Pick one before the surfaces merge.
- **Scout contract:** sector vs edge targeting; how approximate may the estimate be.
- **Regional identity:** a few recognizable patterns (industrial corridor, lake basin,
  ruined-town cluster, isolated hills) — uniform opportunity, varied kind — before
  increasing density.
- **ETA parity:** when the prototype ETA and `dispatch_travel_hours` diverge, which wins
  and how is the gap closed?

## Related

- [`MAP.md`](MAP.md) — Wasteland Atlas rendering/fog plan; this doc owns the cross-cutting
  visibility contract and the road/ETA decisions.
- [`TILE_MAP_INTEGRATION.md`](TILE_MAP_INTEGRATION.md) — prototype → production integration
  contract (D1–D7) and the sign-off gate.
- [`WORLD_MAP.md`](WORLD_MAP.md), [`WASTELAND_JOURNAL.md`](WASTELAND_JOURNAL.md),
  [`../backend/GAME_MECHANICS.md`](../backend/GAME_MECHANICS.md) — world identity, Journal
  trails, progression-surfacing rules.
- Prototype notes: `frontend/src/core/views/map-prototype/DECISIONS.md`.
