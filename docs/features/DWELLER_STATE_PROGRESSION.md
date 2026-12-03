# Dweller State Progression — Design Contract

> Status: **proposed.** The ghoul exposure slices (events 1-3, 5-6) ship dark behind
> `FEATURE_STATE_PROGRESSION=false`; the other events have no implementation yet.
> Opens the ladder that `INTERNAL_UNREST.md` left frozen; this document decides the mechanic
> before any code. Numbers are a **playtest baseline, not a final specification.**

## Goal

Make `state_of_being` change during play. Today a ghoul's `sane/wild/feral`, a super mutant's
`mild/average/behemoth` and a synth's `gen_1/2/3` are rolled once at creation
(`app/utils/dwellers.py:104-121`) and never move. This contract defines **which events push a
dweller along its ladder**, so the state can, and the consequences in `INTERNAL_UNREST` can
finally happen to someone.

## Current state (verified, not assumed)

- **No column holds the state.** `state_of_being_of()` reads it from `visual_attributes` JSONB
  (`app/options/races.py:100-104`); the codebase convention is "calculation-only, no columns"
  (see `is_ageless()`).
- **Radiation is already a live channel in four places:** thirst deprivation raises
  `dweller.radiation` (`game_tick/deprivation.py:127-139`), exploration events carry
  `radiation_gain` (`exploration/event_generator.py:145`), each incident has a per-type
  radiation contract (`models/incident.py:69`), and the Radstorm world event has an explicit
  radiation channel (`docs/archive/features/WORLD_EVENTS.md:70`).
- **Despair already exists as durable state:** `dweller.despair_since`, consumed by
  `exit_request_service.sync_despair_requests` (`game_tick/dwellers_tick.py:322`).
- **Social ties exist as data:** `Relationship.affinity` is `-100..100` per pair.
- **`dweller.radiation` is a reversible stock** — RadAway lowers it. It cannot carry progress.

## What this is not

- **Not JEV-gated.** No promotion, damage, or death may depend on a remote model.
  `INTERNAL_UNREST.md:39-40` already rules this out; this document keeps the ruling.
- **Not a per-tick dice roll in the loop.** #1134 has the tick at p50 3.93 s against a 1 s
  target. Events are evaluated where they already happen (deprivation write, exploration
  resolution, incident resolution, despair sync), never inside the inner loop.
- **Not a temporary state.** There is no demotion. A ghoul who goes wild does not go back by
  drinking RadAway; that is the point of the fiction.
- **Not synth progression.** Gen 1/2/3 is a manufacture number, not a mutation. Synths are
  excluded (see below).

## Storage

Progress lives beside the state, in `visual_attributes`:

| Key | Type | Invariant |
|---|---|---|
| `state_of_being` | str | existing; one of the race's ladder values |
| `progression` | int | **monotonic**; sum of qualifying exposure since the last promotion (event 9 excepted — see below) |
| `despair_marked_at` | ISO-8601 UTC str | bookkeeping; last whole day of despair exposure already accrued |
| `isolation_marked_at` | ISO-8601 UTC str | bookkeeping; last isolation cadence step already accrued |

No migration, no backfill, and the row is already loaded wherever promotion is evaluated.
Read and write through typed accessors next to `state_of_being_of()` — never direct dict
access.

**No column, ever.** The ban is on schema, not on bookkeeping: no new column and no migration.
Bookkeeping is two named JSONB keys, `despair_marked_at` and `isolation_marked_at`, allowlisted
beside `progression` so they never trigger photo regeneration and are carried through it. They
are **two** keys, not one watermark: a shared marker would be advanced by whichever event
accrued first and would starve the other. Event 9 still needs none — its counter is cumulative
and never resets.

Three traps this storage inherits, all of which must be closed in the same change:

1. `_has_substantial_visual_attributes` (`dweller_ai_service.py:740-742`) treats every key
   outside `("race", "faction", "age", "state_of_being")` as meaningful visual content and
   feeds the photo-regeneration decision. `progression` must join that identity allowlist,
   backend and frontend.
2. `DwellerVisualAttributes` (`schemas/dweller.py:159`) is a typed schema; the key must
   round-trip through the API rather than be stripped.
3. Monotonicity has no DB constraint. One writer, integer-validated, plus a test asserting
   the value never decreases across a tick — **including after RadAway**.

## The progression rule

Two mechanisms, deliberately separate:

1. **Exposure** (deterministic): every qualifying event adds its magnitude to `progression`.
   It never promotes on its own; it exists so the player can see that something is building.
2. **Roll** (stochastic): each qualifying event rolls once against the vault's seeded RNG with
   `p = BASE + SLOPE × f(severity)`, gated to `p = 0` below the race's minimum per-event dose.
   A success promotes exactly one step; the ladder is terminal at its top.

**Ghoul exposure is dose-based (events 1-3).** A ghoul is radiation-immune, so its stored
`radiation` is always 0 and can never gate a roll. Exposure therefore counts the ambient dose
the event delivered, taken **before** immunity reductions zero the absorbed amount: immunity
means the ghoul absorbs nothing while still being exposed. The minimum per-event dose is a
dose floor, not a stock, and severity scales with the dose.

Consequences of this shape, stated so nobody rediscovers them as bugs:

- "More radiation events → more chances" is automatic: it is a hazard model, and the expected
  number of events to a promotion is `1/p`.
- **One step per event, maximum.** No event can jump two tiers. The single lore-licensed
  exception is the FEV case below, which is explicit and rare.
- Seeded RNG per vault keeps the same vault replayable and makes the tests deterministic.

### The age clock's exception (event 9)

Event 9's driver is continuous, not per-incident: there is no event boundary to reset a counter
against, and no column to record one. So the rule is restated for the super-mutant clock:

- `progression` holds **cumulative days served**, derived from the dweller's creation time. It is
  never reset, which makes the value monotonic and a replayed tick a no-op.
- The roll is a **time-scaled hazard**, not one roll per day:
  `p_day = min(BASE + SLOPE × min(days/365, 1), 1)` and
  `p_tick = 1 - (1 - p_day) ** (seconds_passed / 86400)`. Frequent ticks therefore cannot inflate
  the rate; the expected waiting time is unchanged.
- Promotion is still **one rung per tick, maximum**, and the ladder is still terminal.
- Because the counter cannot reset, FEV (event 10) promotes directly instead of resetting
  anything. That is the contract's own shortcut, expressed in the only storage available.

Ghoul events 1–8 keep the general rule exactly as written: exposure accrues per incident and a
promotion resets it.

## Event types

Each event names the surface that already exists, and the race ladders it applies to.
`GH` = ghoul (`sane→wild→feral`), `SM` = super mutant (`mild→average→behemoth`).

| # | Event | Surface | Applies | Magnitude | Lore basis |
|---|---|---|---|---|---|
| 1 | **Tainted water** — thirst deprivation irradiates | `game_tick/deprivation.py:127-139` | GH | small, scales with the ingested dose | "The radiation slowly eats away their brain, then they go zombie on you." |
| 2 | **Wasteland exposure** — an exploration event delivers rads | `exploration/event_generator.py:145` (`radiation_gain`) | GH | medium, scales with the dose | Wasteland irradiation is the documented driver of brain degeneration. |
| 3 | **Incident fallout** — radscorpion or feral-ghoul attack irradiates the room | `models/incident.py:69` radiation contract | GH | medium, scales with the dose | Feral ghouls emit lethal levels of radiation and have no body heat. |
| 4 | **Radstorm** — the weather window raises ambient rads | Radstorm world event, radiation channel | GH | elevated `p` for the window, not one roll | Radstorms are concentrated fallout weather. |
| 5 | **Despair** — the dweller has been in `despair_since` past a floor | `dwellers_tick.py:322`, `exit_request_service` | GH | medium, accrues per whole day in despair, from `despair_marked_at` | "Anti-social or isolated ghouls may be more susceptible" — psychological collapse is a documented precursor, not a certainty. |
| 6 | **Isolation** — no `Relationship` above an affinity floor for N days | `Relationship.affinity` | GH | small, one step per `isolation_cadence_days`, from `isolation_marked_at` | Same source: isolation is named as a susceptibility factor. |
| 7 | **Feral company** — the dweller shares a room with a feral ghoul | future `GHOUL_TURN` incident (`INTERNAL_UNREST`) | GH, SM | large | Feral ghouls act as an alpha for a group; proximity sustains the irradiated state. |
| 8 | **Glowing One encounter** — an exploration encounter with the irradiated variant | exploration encounter catalogue | GH | very large | Ghouls who "absorbed so much radiation that they glow"; most are feral. |
| 9 | **Age** — time served, in-game days | vault age | SM | the **only** steady driver; cumulative days served, never reset | "Some strains of FEV… result in super mutants who grow larger and stronger as they age, with the oldest becoming known as Behemoths." |
| 10 | **FEV exposure** — a flagged site or event delivers FEV | exploration site flag | SM | **rare, may promote two steps**; promotes directly and never resets the counter | Vault 87's FEV is the canonical strain; Dr. Blackburn's transition to Behemoth was instantaneous rather than gradual — the one lore-licensed shortcut. |
| 11 | **Not radiation** — no radiation event ever moves a super mutant | — | SM excluded from 1-8 | — | Radiation does not drive FEV mutation. Reusing the ghoul channel here would be lore-wrong and would make two ladders feel identical. |

**Synths: excluded.** `gen_1/2/3` is a model number assigned at manufacture. There is no
in-play mechanism, and inventing one would be a different feature (self-awareness, not
mutation).

### Why the two ladders feel different in play

The ghoul ladder is a **pressure** system: many small, avoidable exposures that a careful
player can suppress with RadAway, treatment and social stability. The super-mutant ladder is a
**clock**: it advances because time passes, and the player's only lever is whether to send that
mutant to a flagged FEV site. That asymmetry is lore-faithful and gives the two races distinct
relationships with the player.

## Player levers (required by `INTERNAL_UNREST.md:36-38`)

| Ladder | Lever |
|---|---|
| Ghoul | Keep the dose down — safe water, no wasteland or irradiated posting: `p` is gated to zero below the race's per-event dose floor (RadAway cannot help an immune ghoul); resolve despair (happiness, exit-request handling); keep ties above the affinity floor; avoid Radstorm assignment; do not room them with a feral. |
| Super mutant | Time is not negotiable, so the lever is **which sites you send them to**; FEV exposure is the only accelerate-and-avoid decision. |

## Consequences (owned by `INTERNAL_UNREST`)

State changes gate nothing new by itself; the existing contract takes over:

- `wild`/`feral` ghoul or `behemoth` mutant becomes eligible as a **vault-internal aggressor**
  (`GHOUL_TURN`, `SUPER_MUTANT_RAMPAGE`), with roommates ≥ 1, no hazard team, no spread.
- `combat/weapon_skill.py:60` already reads `state_of_being_of()`, so the tier affects combat
  without a second formula.
- Portraits and dialogue follow `visual_attributes`, so the change is visible to the player.

## Jev's place (the only one)

Promotion is deterministic. Jev may select **which announcement beat** plays — among
equivalent, pre-written branches whose mechanical effect is identical and bounded — and may
answer **"is this occurrence worthy of a bio entry?"** for ambient events. Both are cached
against `(dweller, event, model)` with a per-dweller daily budget, and `JEV_ENABLED=false`
means the deterministic fallback runs: static line, fixed rule.

**Never Jev:** the promotion roll, the exposure magnitude, the consequence, the damage.

## Non-goals

- No demotion, no "cure" ladder.
- No synth progression.
- No enemy tiers or HP in this contract — those are the external half, and they are a balance
  event, not a code event.
- No new combat formula.

## Tuning plan

`BASE`, `SLOPE`, the per-race dose floor, magnitudes in the table, and the despair and
isolation floors all live in one `app/options/` table, tuned through the playtest harness:

1. Measure the **time-to-feral** for an untreated ghoul with no events (should be effectively
   never) and for one left irradiated and in despair (should be tens of in-game days).
2. Measure that a careful player can hold a ghoul at `sane` indefinitely.
3. Measure that a super mutant reaches `behemoth` only on the timescale the vault is meant to
   last, so it reads as a landmark rather than a scheduled upgrade.

## Open questions

- Does the vault simulation run long enough for event 9 to matter? If not, the super-mutant
  ladder needs a faster clock and the contract should say so explicitly.
- Whether `progression` should be shown as a number, a bar, or only as prose in the dossier.
