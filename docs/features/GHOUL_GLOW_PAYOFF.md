# Ghoul Glow Payoff — Design Contract

> Status: **phase 1 implemented behind FEATURE_STATE_PROGRESSION.** Sibling to `DWELLER_STATE_PROGRESSION.md`, which owns the *risk* half of
> radiation for ghouls. This document owns the *reward*. Numbers are a playtest baseline, not a
> final specification.

## Problem

Ghoul radiation immunity is a null. Everywhere radiation appears — tainted water, wasteland
events, incident fallout, Radstorm — a ghoul takes zero (`app/utils/damage_reductions.py:72-81`
sets `immune = modifiers.radiation_immune`, which zeroes the channel). The only thing a ghoul's
immunity buys is the ability to ignore a system.

That is the wrong shape for the race the whole setting is built around. Meanwhile
`DWELLER_STATE_PROGRESSION.md` makes radiation pure *pressure*: every qualifying dose pushes a
ghoul toward `wild` and then `feral`. So radiation currently has exactly one meaning for every
race in the game — **avoid it** — and the race that is defined by it has no reason to seek it.

The design gap is not "radiation is wrong". It is that **a resource nobody wants cannot be
played with**.

## Goal

Radiation becomes a resource that only one race can spend.

A ghoul posted in an irradiated post works better than the same ghoul anywhere else, and the
dose that makes them productive is the dose that pushes them along the ladder. Humans posted
there pay in RAD and RadAway. Super mutants and synths — immune like ghouls — get nothing:
immunity is not affinity.

One sentence of intent for the player: *the glow is why you keep a ghoul, and the glow is what
takes them.*

## Current state (verified, not assumed)

- **Dose already reaches ghouls without harming them.** `apply_radiation_gain`
  (`app/utils/radiation.py:30-62`) calls `expose_to_dose(dweller, dose)` with the **pre-immunity**
  dose, so the ladder contract already sees ambient exposure for immune ghouls. The reward half
  needs no new exposure channel — it needs a new *reason* to be exposed.
- **Immunity is a three-race property, not a ghoul property.** `radiation_immune` is set for
  ghouls, super mutants and synths alike. Any design that hands a benefit to "the immune" hands
  it to three races and flattens them; the benefit must key on race, not on immunity.
- **Production already has a personal modifier hook.** `identity_modifiers_for(dweller).production_pct`
  is applied per worker in exactly two places: `resource_manager_service.py:443` and
  `storage_maintenance_service.py:65`. A race payoff that changes output belongs there and
  nowhere else, or storage and production will disagree.
- **Rooms carry `ability` and `output`**, and production is computed per worker off
  `effective_stat(dweller, room.ability)` (`resource_manager_service.py:436-450`). There is a
  per-post identity available in the loop without a new join.
- **No column would be needed.** The state contract's rule — calculation-only, `visual_attributes`
  for anything that must persist — already covers this. Glow is derived, so it stores nothing at
  all.

## The mechanic (phase 1)

**Ambient dose per post.** Some posts irradiate the people standing in them. The dose scales with
the post's **tier**, so radiation is something a player *upgrades into* rather than something that
appears in their vault one release day:

| Post | Tier 1 | Tier 2 | Tier 3 |
|---|---|---|---|
| Power (reactor line) | 0 | 3 rads/min | 6 rads/min |
| Everything else | 0 | 0 | 0 |

Per tick, for each worker in an irradiating post:

- **Human** — accrues the ambient dose through the existing `apply_radiation_gain`, with outfits
  resisting as external radiation. Their health ceiling falls; RadAway is the cost. No new
  mechanic, no new damage channel.
- **Super mutant / synth** — immune, nothing happens. They are safe and unchanged. This is
  deliberately not a payoff.
- **Ghoul** — absorbs nothing (as today) and gains **glow**: `+3%` production per ambient
  rad/min, capped at `+30%`. At a tier-3 power post that is `+18%`. The same dose is passed to
  `expose_to_dose`, so the post that pays a ghoul also advances them toward `wild` and `feral`
  under the existing contract.

That is the whole trade, and it needs no new numbers to be legible: the reactor is the most
productive post in the vault for a ghoul and the most dangerous one for that ghoul's mind.

### Why phase 1 and not a glow stock

A stored "glow charge" on the dweller would be the obvious alternative — accumulate RAD as a
ghoul, spend it on a bonus. It is rejected for three reasons, each already decided elsewhere:

1. It needs a column or a JSONB key that is *not* the ladder's `progression`, because that value
   is monotonic by contract and a spendable stock is not.
2. `effective_max_health` subtracts `radiation`, so a ghoul holding radiation would lose health
   ceiling — the exact punishment the race is immune to. Changing that branch touches healing,
   RadAway, incident math and the UI in one release.
3. It makes the payoff a stock to manage rather than a post to choose. Phase 1 makes the player
   decide **where the ghoul stands**, which is the game's actual verb.

## Storage

None. Ambient rads live in `game_config` keyed by post tier; glow is computed from it at the two
production call sites. A ghoul's exposure still lands in `visual_attributes.progression` through
`expose_to_dose`, exactly as the state contract specifies — this document adds no writer.

## Failure modes to close in the same change

1. **Double exposure in one tick.** If the ambient pass and an incident both fire, a ghoul could
   take two promotion rolls in a tick. One ambient dose per dweller per tick, and the ladder
   keeps its "one step per event, maximum" rule.
2. **Tick cost.** #1134 has the tick at p50 3.93 s against a 1 s target. The ambient pass must
   iterate each room's workers once — no per-dweller query, no reload of the vault.
3. **Two call sites, one rule.** Glow applied in `resource_manager_service` but not
   `storage_maintenance_service` means a ghoul's storage contribution and production contribution
   disagree. Apply the same helper in both or neither.
4. **Flag-off parity.** With `FEATURE_STATE_PROGRESSION=false` the ladder is dark, so glow would be
   free output. **Recommendation: glow ships gated on the same flag.** The payoff must never exist
   without its cost.
5. **Existing vaults move.** A vault already running tier-3 power posts starts irradiating its
   human workers the day this lands. That is an economy change and must be measured the way
   `BALANCE_PLAYTEST.md` §10 was, not assumed safe: run a seeded vault with a tier-3 reactor for
   N in-game hours and compare RadAway consumption and health ceilings before and after.

## Player levers

| Choice | What it buys | What it costs |
|---|---|---|
| Post a ghoul in the reactor | up to +30% room output | the ghoul climbs toward `wild`/`feral` |
| Rotate the ghoul out | keeps the ladder still | loses the bonus |
| Post humans instead | no ladder risk | RadAway, Stimpaks, lower health ceilings |
| Post super mutants/synths | immune, stable | no bonus at all |
| Upgrade the post to tier 3 | more output | more rads, for everyone standing there |

RadAway cannot help an immune ghoul — same as today. The lever is dose, never cure.

## What this is not

- **Not a new damage or combat channel.** No radiation aura, no Glowing One explosion. Phase 2 at
  most, and only after phase 1 is measured.
- **Not a change to `effective_max_health`, RadAway, or immunity.** The immune stay immune.
- **Not synth progression or a synth payoff.** If synths eventually get something, it belongs in a
  different contract: *safe but capped* versus the ghoul's *higher ceiling, real risk* is a good
  asymmetry, and it should be designed on purpose, not as a side effect.
- **Not a room-content release.** No new room type, no migration, no frontend work beyond whatever
  already renders a production modifier.

## Tuning plan

`ambient_rads[ability][tier]`, the glow-per-rad rate and the cap live in one config block and are
tuned through the playtest harness:

1. **Is it worth it?** A tier-3 power post staffed by ghouls must out-produce the same post
   staffed by humans *by more than the RadAway the humans would have consumed* — otherwise the
   mechanic is decorative and the rate goes up.
2. **Time-to-feral** for a permanently glow-posted ghoul should land in the tens of in-game days —
   long enough to be a strategy, short enough to be a consequence.
3. **A careful player can hold it.** Rotating one ghoul between two posts must keep the ladder
   still across a long session. If rotation cannot beat the roll, the dose floor is wrong, not the
   reward.
4. **No power creep in the baseline.** A vault with no ghouls and no tier-3 power posts must
   produce exactly what it produces today.

## Decisions pending the maintainer

1. **Flag gating** — recommendation: glow ships behind `FEATURE_STATE_PROGRESSION`, so the payoff
   never exists without its cost. The alternatives are shipping glow ahead of the ladder (free
   output) or flipping both on in one release (a much larger playtest surface).
2. **Source and strength** — recommendation: tier-gated power posts only (0 / 3 / 6 rads per
   minute), `+3%` output per rad capped at `+30%`.

Nothing below is built until these are settled; the numbers are deliberately written so that
either answer changes config only.

## Playtest hypothesis

The player should find themselves building a second power post they do not strictly need, because
a ghoul is standing idle and the glow is free *right now*. That decision — spend the ghoul or keep
them — is the whole feature. If players instead post ghouls in the reactor reflexively and never
notice the ladder, the design has failed at the announcement, not at the numbers.
