# Vault Raids — map entry and rules

> Status: **decided; the only PvP loop.** This supersedes the earlier draft of this file (which
> proposed a second raid system) and the raids slice of [issue #1577](https://github.com/ElderEvil/falloutProject/issues/1577).
>
> The exhibition-duel surface (`PvpDuel`, its board and its stake endpoint) was **retired**: it
> duplicated this engine without a world consequence, and the 2026-12-11 two-account playtest
> confirmed raids carry the loop on their own. A targeted challenge is just a raid on a chosen
> vault. Both parties are recorded at launch.

## War Room implementation plan

Extend the existing Atlas → launch → Envoy recording journey. The atlas already has eligibility
and the relay has travel times. Catalog data cannot enforce concurrent launches or draw routes.
Reuse the diplomacy flag, map index and relay. No new table or flag.

1. [x] Block overlapping incoming raids under the existing vault locks. Use the same reason on the
   atlas. Show time left on cooldowns, enforce the standard wound floor and distinguish wounds
   from permanent losses in the log.
2. [x] List discovered opponents in the atlas with search, eligibility and a shortcut to the existing
   vault panel. Keep undiscovered vaults out of counts, search results and travel routes.
3. [x] Draw travelling raids, surface incoming warnings and link to the raid log. Reuse the existing
   settlement and notification paths.
4. [x] Playtest with two live accounts. Find a target without scanning markers, launch, check both clocks,
   verify shield and results after settlement, then switch vaults and check for stale information.

The Chromium test in `frontend/tests/e2e/raid-atlas.spec.ts` exercises the launch, both travel
directions and the link to the log with simulated API responses. On 2026-12-12 two local Standard accounts
completed the same flow against PostgreSQL with a two-minute travel timer. Both clocks agreed,
the raid transferred 350 caps once, and a second vault saw the defender's shield instead of the
attacker's cooldown. Healing removed a guard from **Injured now** and preserved the wound report.

The atlas and vault overview use the existing Envoy poller. They request active raids only,
then load the result when a party leaves transit. The new views replace manual marker scanning
and share the launch, cooldown, loot and countdown logic. Defence timing stays unchanged.

## The loop

1. Atlas → another player's vault → **Raid this vault** (disabled, with the server's reason, when
   the vault has an incoming raid, is shielded, mismatched, too new or a scenario vault).
   The server also checks the guard ratio once the attacker picks a party: a guard under 40 % is
   refused, a weaker one scales the loot down.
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
   The raid log also checks current health for members of the viewer's frozen party who took
   damage. **Injured now** lists each living, still-in-vault participant below their effective
   health cap once across the log. The link refreshes their profile and leaves treatment to
   the player. Later injuries can also appear here. The casualty record stays unchanged.

6. Both sides watch the recording from the raid list. The journal plays back with step, skip and
   play controls. The fight itself is shared — every hit, both rosters — while the opponent's
   **vault interior stays closed**: the door is all either side sees of the other's layout.

## Vault modes

| | STANDARD | SURVIVAL |
|---|---|---|
| **Can raid** | STANDARD only | SURVIVAL only |
| **Wounds** | Floored at 25 % of max HP | Real; **death is permanent** |
| **Loot** | Caps only | Caps **plus** one scrap item (skipped when storage is full) |
| **Loot rule** | 10 % of the defender's caps, floor 100, cap 500 — never more than they hold, then scaled by the guard ratio (guard power ÷ party power, capped at 1) | same |

Mode is chosen at vault creation and cannot change, so this rule is stable: a survival vault never
meets a standard vault in a raid.

## Combat XP

When two different overseers fight, each surviving raider and guard still in their original
vault earns XP. A win pays twice the base rate. The default is 60 XP for a win and 30 for a
loss. An unguarded vault pays no combat XP. Caps and Survival salvage follow the loot rules above.

Launch freezes `COMBAT_XP_PER_DIFFICULTY`. Settlement applies wounds first, then XP and normal
level-up healing. The bell, toast, report and replay show the viewer's `xp_per_survivor`.
Older raids without a frozen rate award zero XP.

## Fairness rails

| Rule | Value | Why |
|---|---|---|
| **Shield** | One incoming raid at a time, then 6 h of protection from settlement | No farming a vault while it sleeps |
| **Attacker cooldown** | 1 raid per 2 h per vault | Raiding is an act, not a grind |
| **Power gap** | A guard under 40 % of the party's power (`raid_power_gap_pct` 60) is refused | No seal-clubbing — raiding up is allowed |
| **Guard scaling** | A weaker guard between 40 % and 100 % of the party's power cuts the loot by that ratio | A soft target is still worth hitting, just for less |
| **New-vault protection** | No raids on vaults younger than 24 h or under 10 dwellers | A first day is not a loot piñata |
| **Target eligibility** | Real player vaults on the atlas; scenario and incident-disabled vaults excluded | Test surfaces never become targets |
| **Abandoned vaults** | Owner last seen more than `game_loop.frozen_after_days` (7) before launch: the fight and its loot run as usual, the guards take no wounds and cannot die. Frozen into `defender_snapshot.abandoned`; the atlas labels the vault | An owner who cannot defend loses nothing they would come back to ([#1904](https://github.com/ElderEvil/falloutProject/issues/1904)) |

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
- `GET /vaults/{id}/raids` settles due raids before returning both directions. Pass `active_only=true` to omit history.
- Map markers gain `raidable: bool` and `raid_blocked_reason: str | null` from **one predicate** the
  launch path also applies.

**Rules in `raid_service`**
- mode pairing check at launch;
- a vault owned by the same account is never a target: atlas, launch and recon share the refusal;
- shield, attacker cooldown, guard ratio (refusal at 40 % or under, loot scaled by the ratio) and
  new-vault checks at launch, inside the vault lock;
- settlement sets `shielded_until` on the defender;
- standard-mode settlement floors wounds at 25 % and never calls `death_service`;
- `COMBAT_STARTED` at launch with the arrival time, so the defender's bell is honest.

No new notification enum, no new table, no second service.

## UX surfaces

- **Map vault panel**: "Raid this vault", disabled with the reason.
- **Raid sheet**: party picker (existing `RaidDialog`), guard band, loot range, 30-minute warning.
- **Raid list**: reuse the Envoy list on the vault page; both sides see it and can open the same
  recording in `RaidFightViewer` (the attacker sees a fogged door, not the defender's layout).

### Reconnaissance

Opening the raid sheet on the atlas or in the relay requests
`GET /vaults/{id}/raids/{target_vault_id}/recon` once. The server checks ownership, the
diplomacy flag and the same eligibility rules as launch. The target must have an atlas slot
and be known through a nearby visit by the overseer's dwellers or an existing war.
Superusers retain the relay's registry visibility. A tile visible through map fog alone
does not guarantee a report.

The estimate uses the current automatic guards and the existing combat power bands. Only
the bracket and its bounds leave the server. **Unguarded** means no eligible guards were
found. The launch still chooses guards and checks the actual party power gap. Scouting
does not open a war, start a cooldown or notify the target.

## Test matrix

Eligibility predicate (map and launch agree), mode mismatch rejected both ways, shield, attacker
cooldown, power gap, new-vault protection, standard wounds floored and never fatal, survival deaths
preserved, loot floor/cap, raid-is-declaration creates the relation from UNMET, double launch
blocked, non-participant list is empty, scenario vault rejection, a standard win granting no junk,
a survival win granting one, a survival raid killing a beaten defender with a `DWELLER_DIED` notice,
the survival launch unlocking only after the acknowledgement.

## Out of scope

Home Guard preset, spectating, public leaderboards, alliances, M2 presence or live combat.
