# Ghoul Regeneration in the Glow — Design Contract

> Status: **implemented.** Replaces the ambient-dose design reverted in #1767. Sibling to
> `DWELLER_STATE_PROGRESSION.md`, which owns radiation as risk; this owns the reward.

## Problem

Ghoul radiation immunity buys nothing. An irradiating incident does exactly one thing to a
ghoul today: nothing. `effects_for_incident_type` marks `RADSCORPION_ATTACK` as irradiating
(`app/models/incident.py:65-77`) and `apply_damage` doses every responder each round
(`app/services/combat/incident_round.py:125-128`) — but the ghoul's `radiation_immune` reduction
zeroes it, so the race defined by radiation is simply exempt from the only radiation event in the
game.

The rejected alternative (reverted, #1766) put radiation on a passive clock: every worker in a
tier-2+ power post dosed continuously. That is a tax, not gameplay — always on, invisible, and the
player's only contact with it is buying RadAway. **Radiation in this game should be an event the
player can react to.**

## The mechanic

**Radiation heals ghouls, in the same room and the same round it poisons humans.**

During an irradiating incident, for each responder the round already computes a radiation
magnitude from the hit (`min(damage - 1, damage // 2)`). That magnitude:

| Race | What it does |
|---|---|
| Human | absorbed as RAD, exactly as today — health ceiling falls |
| **Ghoul** | **heals** for `ghoul_glow_heal_fraction` of the magnitude, and is still exposed to the ladder |
| Super mutant / synth | immune, nothing — immunity is not affinity |

At the default fraction of `0.5`, a ghoul fighting radscorpions recovers **a quarter of the
physical damage they take** while the human beside them loses both health and ceiling. They are
tougher, not immortal: net damage stays at roughly 75%.

The same dose still reaches `expose_to_dose`, so the glow that heals a ghoul also advances them
toward `wild` and `feral`. The reward and the rot are the same event — which is the whole point,
and it needs no stored state, no decay clock and no new column.

Scope: anything `effects.irradiates` is true for, so a future irradiating incident inherits this
without a second rule. Exploration radiation events are **out of scope** — this is a room fight,
not a wasteland walk.

## Where it lives

One branch inside `apply_damage` in `incident_round.py`, beside the existing radiation branch. No
new module, no new tick phase, no flag: the mechanic is small enough that a configuration knob is
the only surface it needs.

Order matters and is part of the contract: the heal is applied **after** the round's damage is
written and **before** the death check, so the glow can pull a ghoul back from zero. A ghoul at 1
HP who takes a lethal radscorpion hit and heals from it survives; a human in the same seat does
not.

## Configuration

`IncidentConfig.ghoul_glow_heal_fraction` (default `0.5`, range `0..1`) — the share of the
radiation magnitude that becomes healing. `0` restores today's behaviour exactly.

## Failure modes to close in the same change

1. **The heal must not be overwritten by the round's health write.** The current loop computes
   `new_health` from pre-heal values and assigns it; a heal applied before that assignment is
   silently discarded. Heal after the write, and make the death check read the healed value.
2. **No healing from non-radiating incidents.** Gated on `effects.irradiates`, never on incident
   type, so fire and raiders stay pure damage.
3. **Healing must clamp** at `effective_max_health`, like every other heal in the game.
4. **One heal per round per dweller**, matching the one radiation dose humans take.
5. **Stats stay honest** — `damage_taken` keeps reporting what the responders took; healing is a
   separate effect and must not be netted into it.

## Playtest hypothesis

A ghoul posted in a room that keeps drawing radscorpions should read as *tough*, visibly recovering
between rounds while the humans degrade — and the player should feel the trade only once the
ladder is on: this ghoul is thriving, and this ghoul is also going wild. If nothing about the room
feels different, the fraction is too low to notice.

## Non-goals

- No glow production bonus (that was the reverted design).
- No change to radiation damage, immunity, `effective_max_health` or RadAway.
- No ghoul benefit from exploration radiation.
- No synth or super-mutant payoff.
