# Vault Raids — map entry and rules

> Status: **decided; the only PvP loop.** This supersedes the earlier draft of this file (which
> proposed a second raid system) and the raids slice of [issue #1577](https://github.com/ElderEvil/falloutProject/issues/1577).
>
> The exhibition-duel surface (`PvpDuel`, its board and its stake endpoint) was **retired**: it
> duplicated this engine without a world consequence, and the 2026-12-11 two-account playtest
> confirmed raids carry the loop on their own. A targeted challenge is just a raid on a chosen
> vault; the frozen-party resolver and snapshots stay because this engine uses them.
>
> The raid **engine already exists** (`app/services/raid_service.py`, `app/models/raid.py`): frozen
> parties, 30-minute travel, one settlement, caps loot, journal, casualties, defence picked
> automatically from the vault. It is reachable only from the Envoy terminal and only at war — and
> production has **zero raids and one unmet relation**, so nobody has ever found it.
>
> This work adds the missing door, the mode split and the fairness rails. It does not build a
> second engine.

## The loop

1. Atlas → another player's vault → **Raid this vault** (disabled, with the server's reason, when
   the vault is shielded, mismatched, too weak, too new, or a scenario vault).
2. Pick 1–3 adult dwellers in the raid sheet. It says what the raid pays out — caps only, or caps
   and the survival item — and on a survival vault it makes you acknowledge that dwellers can die
   permanently before the launch button unlocks.
3. Launch. **The raid is the declaration of war** — one transaction, no separate filing.
4. 30 minutes of travel. The defender gets a `COMBAT_STARTED` notice the moment it launches and can
   track its arrival. Guard assignments and combat power are fixed at launch. Damage applies to
   each guard's current health on arrival, so healing during travel can save a guard in Survival.
5. Settlement in the game tick: loot, wounds, journal, `COMBAT_VICTORY` / `COMBAT_DEFEAT` to both.
   The scrap is salvage the party hauls home — never a transfer out of the defender's stores — so
   the surviving raider who carried it is named in the attacker's result and replay, and only there:
   the defender's copy of the fight drops the loot line. The relay also announces a settlement as a
   toast, so the result is not notification-only.
6. Both sides watch the recording from the raid list. The journal plays back with step, skip and
   play controls. The fight itself is shared — every hit, both rosters — while the opponent's
   **vault interior stays closed**: the door is all either side sees of the other's layout.

## Vault modes

| | STANDARD | SURVIVAL |
|---|---|---|
| **Can raid** | STANDARD only | SURVIVAL only |
| **Wounds** | Floored at 25 % of max HP | Real; **death is permanent** |
| **Loot** | Caps only | Caps **plus** one scrap item (skipped when storage is full) |
| **Loot rule** | 10 % of the defender's caps, floor 100, cap 500 — never more than they hold | same |

Mode is chosen at vault creation and cannot change, so this rule is stable: a survival vault never
meets a standard vault in a raid.

## Fairness rails

| Rule | Value | Why |
|---|---|---|
| **Shield** | 6 h after a vault is raided; blocks incoming raids | No farming a vault while it sleeps |
| **Attacker cooldown** | 1 raid per 2 h per vault | Raiding is an act, not a grind |
| **Power gap** | Cannot raid a party more than 25 % weaker than yours | No seal-clubbing — raiding up is allowed |
| **New-vault protection** | No raids on vaults younger than 24 h or under 10 dwellers | A first day is not a loot piñata |
| **Target eligibility** | Real player vaults on the atlas; scenario and incident-disabled vaults excluded | Test surfaces never become targets |

**Radio Relay → Raids → Vault Defence** shows who would defend against a new raid.
`GET /vaults/{id}/envoy/defence` checks vault access and uses the same selection and power
calculation as launch. Available adults at the door take priority, followed by the first room
with eligible staff. The preview refreshes when the tab opens, when the list of travelling raids
changes, or when the player chooses **Check again**. It never changes a raid in progress.

## Build shape

**Data** (one migration, one column): `vault.shielded_until` (`timestamptz`, null).

**API**
- `POST /vaults/{id}/raids` — ensures the relation (creating it if the vaults have never met),
  sets it to WAR, then launches the raid. Returns the existing `RaidRead`.
- `GET /vaults/{id}/raids` — reuse the existing list; it already settles due raids on read.
- Map markers gain `raidable: bool` and `raid_blocked_reason: str | null` from **one predicate** the
  launch path also applies.

**Rules in `raid_service`**
- mode pairing check at launch;
- shield, attacker cooldown, power gap and new-vault checks at launch, inside the vault lock;
- settlement sets `shielded_until` on the defender;
- standard-mode settlement floors wounds at 25 % and never calls `death_service`;
- `COMBAT_STARTED` at launch with the arrival time, so the defender's bell is honest.

No new notification enum, no new table, no second service.

## UX surfaces

- **Map vault panel**: "Raid this vault", disabled with the reason.
- **Raid sheet**: party picker (existing `RaidDialog`), guard band, loot range, 30-minute warning.
- **Raid list**: reuse the Envoy list on the vault page; both sides see it and can open the same
  recording in `RaidFightViewer` (the attacker sees a fogged door, not the defender's layout).

## Test matrix

Eligibility predicate (map and launch agree), mode mismatch rejected both ways, shield, attacker
cooldown, power gap, new-vault protection, standard wounds floored and never fatal, survival deaths
preserved, loot floor/cap, raid-is-declaration creates the relation from UNMET, double launch
blocked, non-participant list is empty, scenario vault rejection, a standard win granting no junk,
a survival win granting one, a survival raid killing a beaten defender with a `DWELLER_DIED` notice,
the survival launch unlocking only after the acknowledgement.

## Out of scope

Home Guard preset, spectating, public leaderboards, alliances, M2 presence or live combat.
