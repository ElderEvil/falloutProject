# Spotlight onboarding

> [Vault 346](#standard-vault-346-2026-12-29) reached the Office and launched
> Getting Started in the [#1034](https://github.com/ElderEvil/falloutProject/issues/1034)
> playthrough. [Vault 348](#quest-return-in-vault-348) verified the return and claims.

## Choosing a new vault

Standard is the recommended first run. The review points players to their reserves
and the starter Objectives. Survival keeps the same opening and makes deaths permanent.

The creation screen offers three optional experiments. Vault 67 (Short Rations) is
an original scenario with half the usual starting food and water, and kitchens
and purifiers running at roughly a third of a standard vault's output, room
rushes included — feeding the vault stays a staffing decision instead of
resolving itself in the first ten minutes. Vaults 68 and 69
adapt the population imbalance in the [Fallout Bible](https://www.duckandcover.cx/official/bible/bible.html)
to nine residents (8:1 and 1:8 respectively). Each has a fixed nine-person starter
reward cohort with the same ratio, the same SPECIAL budgets per reward, and
scenario-specific residents shown in Objectives before claiming. Manual and
passive radio recruits use weighted odds, including recycled residents. These
starts keep the starter journey through housing, equipment, and the first mission.

Boosted Start is available in Standard mode when no scenario is selected. The
creation screen hides the switch while a scenario is selected. Vault 1’s optional
Wasteland Test uses the expanded start preset in Standard mode. Ongoing experiment
rules apply to vaults created with a recorded opt-in.

## Implemented behaviour

A first-session guide that shows one useful action at a time, then hands off to the Briefing.

- **Four opening milestones with nine authored actions** (`frontend/src/modules/progression/models/onboardingSteps.ts`):
  power bar → generator → SPECIAL staffing → housing → weapon → outfit → pick the explorer → drag them
  to The Wasteland → send. The field guide groups them as Take command → Welcome someone → Prepare
  equipment → First departure. This definition list is the only source of **teaching** order.
- **Departure is taught as the gesture it is.** The dwellers waiting at the vault entrance, and those in
  rooms, are the drag sources (`dweller-drag-source`), but only a card that `canDepartToWasteland` allows —
  mature, present, unharmed — carries the anchor, so the spotlight never lands on a child or a wounded dweller
  the step tells you to avoid. The dashed “The Wasteland” panel on the vault home page is the drop target
  (`wasteland`), and dropping opens the run panel (hours, stimpaks, radaways, heading, **Send to Wasteland**).
  Each departure lesson can also highlight **Wasteland** on the prepared adult's profile
  (`dweller-departure`). The vault home remains the fallback. The run panel is a blocking overlay,
  so its fields are described in the drop lesson instead of highlighted.
- **Chapter 3 retires with the departure objective.** Weapon, outfit and both drag lessons are skipped for a
  vault that has acknowledged or completed `orientation.departure`, so existing cohorts are not re-taught.
- **Local teaching progress is separate from server reward progress.** Teaching state is a
  per-vault ledger in `core/composables/useOnboardingState.ts`; reward order, completion
  targets and payouts stay server-side.
- **Skip step / Skip tour / Resume / Replay.** `skipLesson` bypasses one explanation and leaves
  the server objective untouched; `skipTour` suppresses the whole orientation; `resumeGuide`
  clears only that suppression; `replayOrientation` clears orientation teaching statuses and
  re-arms the tour without paying again. Preferences exposes Resume and Replay.
- **Server-authoritative claims.** A claim is offered when the lesson's assigned objective is earned and unclaimed,
  including when an earlier starter reward is still unclaimed. The backend validates each claim.
  Replay reaches claimed explanations with Continue and no reward action.
- **Eligibility checks** (`onboardingSteps.ts`). Housing prices the build as
  `base_cost + existing same-category rooms × incremental_cost` (matching backend
  `get_room_build_price`); departure uses the complete vault roster (mature, not away,
  `health > 0`). Unloaded data reads `unknown` and never dims.
- **Persistence and error recovery.** One shared state per session, created in a detached
  effect scope so it survives a consumer unmount and a storage failure after start-up; corrupt
  or unsupported persisted data degrades to an empty ledger. A failed objective read surfaces
  Retry; a claim error clears when the lesson or vault changes; hidden or off-screen anchors
  fall back to explicit navigation.
- **Yields to dialogs.** The guide reads a shared blocking-overlay signal
  (`core/composables/useBlockingOverlay.ts`) instead of sniffing the DOM for `[role="dialog"]`.
  Both the card and the cut-out suspend while a player-opened dialog, incident dialog,
  confirmation or the About help owns attention, and the same pending lesson resumes on
  dismissal without acknowledging, skipping or completing it. Nested dialogs keep it suspended
  until the whole stack closes, and an overlay torn down by navigation releases immediately.
  Tooltips and ordinary popovers deliberately do not suspend it. The shared `DialogContent`
  registers every Reka dialog; overlays built without it (`RoomMenu`, `NotificationBell`,
  `DwellerBulkActions`) register themselves.
- **Responsive placement.** The card sits on the opposite side of the highlighted control so it
  never covers what it explains. When the control is below the fold the card moves above it and
  keeps its actions expanded. Explanatory text scrolls inside a bounded card, leaving the target and action buttons accessible. Only the manual collapse/expand toggle changes
  that state until the lesson changes, so a background poll never reopens the card, moves focus or re-announces
  unchanged copy. When the control is on the current page but out of view, the guide offers an
  explicit **Show control** action that scrolls only when clicked; navigating to the route you
  are already on is not offered. Anchor selection and card placement re-resolve on scroll and
  resize — both read the same reactive element bounds — so scrolling a control into view restores
  the spotlight (`Show control` calls the refresh directly) and resizing that hides the control
  falls back to explicit navigation instead of leaving a detached highlight.

## Field guide opening (first redesign slice)

The opening uses the existing teaching ledger and claim flow. A four-milestone rail
shows the journey through first departure; the current action displays its real
server reward, progress, purpose and next action. Weapon and outfit preparation
precede departure in teaching order. Earned equipment rewards can be claimed before
the earlier departure objective, as the server already permits. The separate recruitment/Office slice below changes the new-cohort catalog order too.

Completed introductions remain completed. Legacy cohorts without equipment
objectives skip the new equipment lessons, while replay stays explanation-only.
The guide does not offer navigation back to the route already open, and a manual
collapse remains stable across background refreshes. Dialog suspension, claim
celebrations and the existing post-departure handoff remain in place.

### Opening verification, 2026-11-15

An automated Chromium walkthrough used the changed frontend against isolated local
PostgreSQL/Redis and the real API, starting from master `98c19d47`. The account was
an ordinary user, verified as a fixture prerequisite; login and creation of a fresh,
non-boosted Standard vault happened through the UI. No gameplay responses or clocks
were mocked. The worker was not running, so this is not production-rate, offline,
return-timing or economy verification.

- Started with nine residents, capacity 26 and 1,000 caps. Inspecting the existing
  staffing led to the real 50-cap claim and its celebration.
- The API already reported housing earned before new construction. Its current
  `baseline_size: 3` is below the seeded nine Living Quarters units. The guide honored
  that server state: claiming welcomed Juno Pike and opened the actual roster.
  Correcting the fresh-cohort housing baseline belongs with the next progression
  change; construction is **not** verified by this walkthrough.
- Opened Juno's Equipment tab, equipped a Hunting Rifle, claimed Wasteland gear,
  equipped it, and claimed Mara Voss. Each equipment milestone became claimable
  without a page reload. Already-earned rewards remained explicit claims.
- From Juno's detail, selected a one-hour roam, manually picked east, and explicitly
  sent her. The real API accepted dispatch and made the departure reward ready.
- At 390px with touch emulation, claimed Elias Reed, closed the newcomer celebration,
  and reached the existing “While they're away” handoff. Population reached twelve;
  caps remained 1,050. No Office or quest-path completion is claimed here.

The real layout exposed two frontend regressions covered before their fixes: the
expanded housing card covered Build near the viewport midpoint, and preparation
navigation failed to point to the Equipment tab on an already-open dweller detail.
The guide now bounds its explanation, pins actions, and uses actual equipment and
dispatch anchors before falling back to navigation.

Validation: 4,233 frontend unit cases, 12 onboarding browser cases without retries,
typecheck, lint, production build, module/color guards and bundle budget passed.
The browser fixtures separately cover desktop/phone claims, refresh/resume, dialog
suspension, keyboard access and viewport changes; their backend responses are mocked.

## Account first-run setup

A separate, account-level setup appears on `HomeView` only when the profile is loaded, the account
has no vaults, and `preferences.setup.completed` is not true. It is not part of the per-vault
spotlight ledger and does not gate or reward gameplay.

- **One skippable screen.** The player can choose a theme, enable audio, or **Skip for now**; both
  actions persist `setup: { version: 1, completed: true, skipped }` to the profile so the setup
  follows the account across devices.
- **Reused controls.** `ThemePicker` and `SoundSettingsPanel` are extracted from Preferences, so
  the setup and the full Preferences page share one implementation.
- **Audio unlock.** Sound remains off by default. Enabling it during setup provides the user gesture
  browsers require before audio playback and immediately previews the selected audio.
- **Existing accounts.** Accounts that already have a vault do not see the setup, avoiding a
  surprise first-run interruption after deploy. Theme and sound remain editable in Preferences.

## Recruitment and Office continuation (second redesign slice)

After Finish intro, the optional compact **Vault guide** shows the current starter
milestone, live progress/reward, an explicit claim and a destination using the existing
objective action resolver. Other ready rewards have a visible count and link. Hide,
reload and resume use the same per-vault teaching ledger; compact mode does not add
roster/storage/exploration fetches. Claims reuse the existing store and celebration.

The `#v3` cohort grants nine adults, with Theo earned at 50 Food produced
and Nadia at 50 Water produced, reaching population 18 without births or an exploration return. Housing
requires additional construction beyond the seeded nine units. Equipment precedes
dispatch; the Office rewards a rare shotgun to keep, then the guide points to the
first mission before level 2. The Office stays at population 18 and 1,000 caps.

Equipment pickers refresh inventory when opened, so newly claimed gear appears
without remounting the detail page. Loading and response guards prevent an old
vault/account request from opening a picker or replacing the current inventory.

### Continuation verification, 2026-11-15

A second fresh Standard vault used the same ordinary account, real PostgreSQL/Redis,
API and browser UI. Worker and scheduler ran normal production ticks. The opening
required an actual Living Quarters build, welcomed Juno, equipped weapon/outfit,
claimed Mara and dispatched Juno for one hour. The optional guide survived reload.
Production and generator milestones paid all nine recruits, reaching 18 adults.
All 20 legacy definitions/assigned links were compared across catalog activation
and retained their semantic data; the fresh vault received 22 `#v3` steps.

Actual claims paid **900 pre-Office caps**. Housing cost 175, generator 125 and Office
1,000, leaving **600** from the initial 1,000. The Office's rare Hardened shotgun was
explicitly claimed and retained. Choose mission opened the actual quest list.
The walkthrough's engineering pauses prevent an active-time or pacing claim.
Mara, Theo and Nadia each received a weapon and outfit through the UI, then the
player selected those three adults and started Getting Started. The Office showed
1/1 occupied slots. The developer environment initially supplied a 0.2 quest-duration
multiplier; it was explicitly reset to 1.0 before starting, and both the mission card
and party dialog showed the standard 15 minutes. No quest timer was accelerated.
The optional guide was hidden during party preparation. Return rewards, unattended
safety and optional-spending recovery remain unverified.

Validation: normal backend suite **4,831 passed, 107 skipped**; frontend **4,247
passed across 328 files**; 14 onboarding browser cases without retries; typecheck,
lint, build, module/color guards, bundle budget and API type generation passed.
The legacy family timing/scrap cases remain; SQLite late-activation failure/retry
and eight late equipment-response cases cover the new compatibility boundaries.

## Compatibility (starter cohort)

Objectives share template rows, so preserving a legacy vault's ordering and rewards requires
separate revised templates rather than an in-place rewrite.

- **Existing vaults keep their entire original starter track.** Each legacy row is restored to
  its released `challenge`/`reward`/`objective_type`/`target_entity`/`sequence` and marked
  `assignable = false`; its links keep evaluating and claiming.
- **New standard vaults receive the Continuity track**, with every key versioned `…#v3`.
  Startup stages new rows inactive, then activates the current cohort and retires other
  starter rows in one commit. Historical definitions and assigned links are not rewritten.
- **Fresh assignment requires both `assignable = true` and `objective_type IS NOT NULL`.**
- **Links are never touched** by the cohort migration: progress, totals, completed claims and
  reward snapshots survive. No template is retired while assigned links still depend on it.
- **Boosted-vault assignment is unchanged.**
- **Standard vaults no longer seed a Radio Studio.** The room requires 20 dwellers to build, so
  the seeded copy bypassed its own gate. The `starter:staff the radio` template stops fresh
  assignment (migration `2026_10_24_1001-d6e8f0a2b4c9`) while existing links keep their progress
  and rewards. Historical cohorts retain seven recruits and their two-birth Office chapter:
  pregnancy takes three hours, with a six-hour cooldown per mother. Fresh `#v3` cohorts
  instead earn nine adult recruits; the Office gate stays at 18.
- Implemented by the corrective migration `2026_10_14_0002-f6a1b2c3d4e5`, applied on top of the
  spine revision `2026_10_14_0001-e5c2b7f19a04`.

## State ownership

| Concern | Owner |
|---|---|
| Teaching order, anchors, presentation | Frontend definition list + ledger |
| Reward order, completion targets, payouts, claim gating | Backend catalog |
| "Is a blocking overlay open?" | `core/composables/useBlockingOverlay.ts` (dialogs register; the guide reads) |

Tap and inspection lessons advance by Continue; objective-backed lessons advance by claim or
Skip step. Selection changes, navigation and background polling never count as acknowledgement.
The overlay signal carries only that boolean — lesson selection, placement and progress stay in
the onboarding module.

## Acceptance criteria

- Spotlight an available action; show waiting, locked, unavailable or unaffordable work without
  dim.
- Preconditions cover eligibility, room space, placement, caps, supplies and prerequisites.
- One prominent guide action at a time; incidents, resource recovery and player-opened dialogs
  keep priority.
- A step normally takes under two minutes of interaction; orientation aims at 3–6 minutes.
- The player explicitly claims server rewards; a tap never pays and never marks a server
  objective claimed.
- Already-built rooms, skipped steps and migrated progress have deliberate completion rules;
  replaying and reloading never replay a reward.

## Validation record

### First expedition through the UI, 2026-12-29

Tested v3.220.0 (`202abbe9`) locally in Chromium with reduced motion, PostgreSQL and Redis.
An ordinary account created Standard Vault 345 without a boost. Account verification used
a local database update. All gameplay used the UI. No time skips, background tick workers,
injected rewards or balance changes were involved.

- At 1280 × 720, inspected the reserves and generator. The existing crew met the staffing
  goal. Claiming 50 caps raised the starting 1,000 to 1,050 with 9 residents and 26 beds.
- After choosing Living room, the guide overlapped Cancel Building on desktop. At 390 × 720
  the guide intercepted all 21 visible grid cell centers tested. With the fix it intercepted
  none. The compact phone button reads **Cancel** and retains the accessible name
  **Cancel Building**. Cancelling restored the lesson. Placing at row 2, column 11 cost
  175 caps, raised capacity to 36 and restored the claim with 875 caps left.
- Claimed Juno Pike and used **View profile**. Equipped a Laser Pistol, claimed Wasteland
  gear, equipped it and claimed Mara Voss. The guide covered Juno's Wasteland button
  during explorer selection. With the profile anchor in place, a tap opened dispatch.
- Sent Juno, an unassigned adult, for one hour with no medical supplies. Claimed Elias
  Reed at departure. The handoff showed 59 minutes remaining, 12 residents and 875 caps.
  **Finish intro** followed by reload showed **Collect 25 Power**. The run stopped there
  without waiting for the expedition to finish.
- Returning via **Manage vault** exposed another overlap. The optional guide intercepted
  Build until hidden. It now sits above the dock. Browser tests confirmed Build is
  clickable with the guide open at 390 and 1280 px wide.

The Office still listed the same 1,000 caps and 18 residents as in #1042. At this point
the vault was short 125 caps and six residents. The new named rewards and remaining
production objectives mean that this snapshot alone cannot establish a funding shortfall.

The [browser suite](../../frontend/tests/e2e/onboarding-spotlight.spec.ts) checks placement
and cancellation on both viewports. The next run continued with the tick worker enabled.

### Standard Vault 346, 2026-12-29

Repeated the opening on v3.220.0 (`c6d8e4d4`, [#2148](https://github.com/ElderEvil/falloutProject/pull/2148))
with the local fixes below applied during the run. Chromium used reduced motion at
1280 × 720 and 390 × 720. A fresh ordinary account used local email verification.
All gameplay used the UI, with PostgreSQL, Redis, the scheduler and tick worker
running at normal speed. Elapsed times include debugging and a second vault check.

| Elapsed since creation | Player action or observed progress | Residents | Caps |
| --- | --- | ---: | ---: |
| Start | Standard, no boost | 9 | 1,000 |
| Under 2 min | Claim staffing (+50), extend housing (−175), claim Juno, equip the Rusty Pistol and claimed Wasteland gear, claim Mara, send unassigned Juno for one hour and claim Elias | 12 | 875 |
| About 2 min | Claim the population-10 reward (+150), then Tessa for 25 Power | 13 | 1,025 |
| About 7 min | Extend the generator (−125) | 13 | 900 |
| About 8 min | Claim Owen and Rhea for 25 Food and Water, then Silas for expansion. Claim staffing (+150, three existing workers) and population 16 (+400) | 16 | 1,450 |
| 14 min 18 s | Tick 15 reached 50 Food and Water at 100/150 stored each. Claimed Theo, Nadia and the population reward (+150) just after the tick | 18 | 1,600 |
| About 15 min | Built the Office at row 1, column 8 (−1,000) and claimed the rare Hardened shotgun | 18 | 600 |
| About 17 min | Started Getting Started with three equipped adults while Juno was away | 18 | 600 |

The [#1042](https://github.com/ElderEvil/falloutProject/issues/1042) funding shortfall
did not recur. Explicit starter claims paid 900 caps. No radio recruits, births,
sales, daily rewards or expedition returns were needed. The last six minutes of
production after the population-16 claim were real waiting. These elapsed times
measure one run with the original workers, not a target for other vaults.

#### Guide continuity

- **Finish intro** survived reload. Hiding the guide survived reload too.
  Preferences → Gameplay → Resume restored the same objective.
- The mobile drawer toggle intercepted Back on Preferences, including the center
  of the short label when arriving from Objectives. Mobile spacing now leaves
  the arrow and label available. Verified by touch from Objectives and Overview.
- Replay followed by Skip tour stayed hidden across reload. Resume continued
  the explanations. Enter, Space and taps advanced them without paying rewards.
  Vault 347 opened with its own welcome and 9 residents. Skipping there left
  Vault 346's claims and teaching history intact.
- Completing all nine explanations left the optional guide hidden even after
  returning to Vault 346. Replay now suppresses only the introductory handoff
  once all lessons are handled. Repeating the phone flow restored Collect 25 Food
  at 23/25. Reload preserved progress and no previous claim reopened.

#### Office and party

Before construction, Quests explained that the Office was required. After claiming
the shotgun, **Choose mission** led to Available. At 390 × 720 the guide covered
the last **Start Quest** and Mara's filtered roster row. It now yields on Quests,
Dwellers and profiles while a mission objective is pending. Leaving those views
restores it. The quest tabs also pushed the page to 470 px wide. Compact labels
and a narrower grid minimum kept the page within 360, 390 and 1280 px on recheck.

Equipped three idle level-1 adults through their profiles. Mara Voss took the
Laser Pistol and Leather Armor, Theo Mercer the Hardened shotgun and Vault
Jumpsuit, Nadia Quinn the Hunting Rifle and T-51b Power Armor. Getting Started
required level 1. The party dialog showed 3/3 eligible members and 15 minutes
on phone and desktop. A tap on **Start Quest** launched the mission. After reload,
Active showed all three, a decreasing timer and 1/1 Parties. The Office showed
one quest slot. No return or payout was tested. The guide still gives generic
mission advice. Players choose Getting Started from the list themselves.

#### Comparison with earlier reports

- [#1027](https://github.com/ElderEvil/falloutProject/issues/1027) section 2 lists
  [#1026](https://github.com/ElderEvil/falloutProject/pull/1026) as open. It merged
  on October 16. The connected lessons, named newcomer, optional handoff and
  independent finish were present in these runs. The later contextual lessons
  in sections 3 and 4 still need separate checks, including quest returns.
- Production advanced faster than stored reserves. At the eighth scheduled tick
  the objectives counted 27 Food and Water each while stocks rose from 75 to 90.
  The current starter catalog retains the old 100-unit template keys at a target
  of 50. The separate Collect 100 objectives are outside this starter path.
- [Production tests](../../backend/app/tests/test_services/test_objective_balance_wave2.py)
  cover fractional output and full storage. [Refresh tests](../../backend/app/tests/test_services/test_objective_refresh.py)
  cover daily UTC and Monday boundaries and earned reward preservation. A few
  ticks within one day would not test renewal. This playthrough crossed no reset
  boundary and did not test raw response consistency or simultaneous claims.
  The concurrent refresh test passed separately on disposable PostgreSQL.

The [onboarding browser tests](../../frontend/tests/e2e/onboarding-spotlight.spec.ts)
cover the Back arrow, quest tabs and guide visibility on navigation.
The [spotlight unit tests](../../frontend/tests/unit/components/progression/OnboardingSpotlight.test.ts)
exercise all replay lessons, including equipment and departure.

### Quest return in Vault 348

A second isolated Standard run on 2026-12-29 repeated the same claims, construction
and loadouts through Chromium. To exercise settlement, the local test advanced the
production catch-up window by 16 minutes and set the development quest duration
multiplier to 0.1. These timings do not measure normal play. The game worker and
ordinary UI handled quest transitions and rewards.

- Getting Started took two minutes plus a one-minute trip home. The server recorded
  departure at 12:48:05 UTC and the start of the return at 12:50:31. At zero the
  card still said **In Progress**. The disabled action now says **Waiting for return
  trip** or **Confirming arrival** while awaiting the next server update. Neither
  local timer unlocks a claim.
- At 390 × 720, reload retained all three travellers. The balance stayed at 600
  through arrival. Parties fell from 1/1 to 0/1 and one reward was ready.
  **Review Later** and reload kept that reward available without payment.
- At 1280 × 720, **Confirm & Claim** raised the balance to 800. The stored delivery
  recorded 15 Nuka-Cola Quantum, one lunchbox, one Pool cue, 200 caps and a 150 XP
  quest experience entry. The separate starter claim paid 300 caps. Reload showed
  1,100 caps, zero ready quest rewards and Getting Started under Completed.
  The guide advanced to developing a level 2 dweller. No repeat claim was offered.

### Experimental starts and new-vault handoff

An ordinary verified account created a fresh Standard vault in Chromium against
isolated PostgreSQL and Redis. The browser walkthrough covered login, creation,
the reserves and staffing lessons, the 50-cap staffing claim, and construction
of additional Living Quarters. The authenticated API continued through equipment,
a first roam, the nine earned recruits, and the Overseer’s Office. The vault had
18 residents and 600 caps after claiming the Office reward, then dispatched
three eligible, equipped residents on Getting Started. Manual game ticks advanced
production, so this run verifies the route and budget without measuring natural
waiting times or mission completion.

At 390px with touch emulation, a second ordinary account skipped account setup and
the vault number field received focus. Browser creation confirmed nine residents
and starter objectives in all three experiments. Vault 67 began with 37 food and
37 water, compared with 75 each in Standard. Vault 68 opened at 8:1 and Vault 69
at 1:8. Automated service tests also take each experiment through the Office and
first mission dispatch.


### Real-service objective context repair — 2026-11-06

On deployed v2.287.0, an ordinary, verified test account created Vault 846 through the standard,
non-boosted creation wizard. Only account setup used administrative access; gameplay used ordinary
player permissions. The vault began with 9 dwellers, capacity 26 and 1,000 caps. No gameplay rewards,
progress or time were injected.

The objective list API returned an earned staffing step (`progress=1`, `total=1`, reward `50 caps`)
without a per-row `vault_id`. The guide filtered those rows out, hiding progress and the claim button.
The newcomer celebration also used that missing field for its **View dwellers** destination. Older
browser fixtures supplied a field that the real API never returned, masking both failures.

The bounded repair recovers the objective-list context normalization already proposed in #1060:
`objectiveService.fetchObjectives` attaches the requested vault ID once, before the existing store
and presentation consumers receive the rows. The wire type comes from generated `ObjectiveRead`;
vault context remains UI metadata. Existing stale-response guards and explicit claim authority remain.
The failing regression uses the real service/store with HTTP stubbed at the boundary, and browser
fixtures now match the generated response contract. Browser checks cover the earned claim at desktop
and phone widths, and the existing newcomer-roster handoff without a fabricated wire `vault_id`.

Verification of the patch uses the local frontend with live production services through a development
proxy. The same test vault's local teaching ledger was restarted; server progress was retained.
The explicit staffing claim showed its reward modal and raised caps from 1,000 to 1,050. Building a
Living Quarters through the phone UI cost 175 caps, leaving 875 and raising capacity from 26 to 34.
Claiming the housing reward showed Juno Pike’s celebration; **View dwellers** navigated to the correct
vault roster, where Juno was present and population was 10. This evidence covers the response/context
repair, not a completed first-session-to-quests playthrough.

In that November run, the phone guide collapsed automatically, the floating build control
covered a first-row target and placement offered **Open Vault** on the vault page. See the
December playtest above for the subsequent placement and departure findings.

### Historical validation

Run for the simplification pass:

- Backend: `ruff` clean, single Alembic head, **127 passed** (alembic, objective
  CRUD/claim/guidance/evaluators, seed integrity, `test_db`).
- Frontend: `typecheck` + `lint` clean, **114 passed** (`OnboardingSpotlight`,
  `useOnboardingState` + persistence, `onboardingSteps`, `ObjectivesView`, `dwellerFilter`).

Run for the dialog/placement pass (#1001):

- Frontend: `typecheck` + `lint` clean, full suite **3144 passed**; `OnboardingSpotlight`
  unit suite covers dialog suspension (incl. nested and unmount-during-navigation), the
  off-screen scroll action restoring the spotlight, resize re-resolution, collapse preserving
  the title, and refresh-quiet state.
- Browser: `tests/e2e/onboarding-spotlight.spec.ts` drives the real vault page at phone width
  (card does not cover the highlighted control), yields to a dialog-role overlay and resumes,
  keyboard-activates an on-screen control, falls back to navigation when the control is hidden,
  re-resolves after a resize that hides the control, and restores the spotlight after
  **Show control** scrolls an off-screen control into view.

Still owed before release sign-off:

- Full backend and frontend suite runs.
- Full-seed resource stability across a 20-minute active session and a return from inactivity.
- Keyboard, touch and small-screen walkthrough of the spotlight and the Starter surface.
- Real-service walkthrough of the cohort migration against production-like legacy rows.
- A taught-control click/keyboard check at 200% zoom for a lesson whose anchor lives inside the
  side panel: the panel collapses below the desktop breakpoint, so at that width the guide
  correctly falls back to explicit navigation (covered) rather than spotlighting a hidden
  control. Covering the zoomed highlight itself needs a lesson anchored in always-visible chrome.

## Deferred

Out of scope for this PR; tracked in [`../ROADMAP.md`](../ROADMAP.md).

- **Contextual first-time mechanic hints** (resources, SPECIAL, housing, departure, radio,
  medicine, loot, quests, training, crafting) with their dedupe and arbitration rules.
- **Timed Undo** for Skip step; Help replay is the recovery route for now.
- **Later chapters** (Medbay, Science Lab, Office quests, Workshops, Training, 50+ vault) as
  contextual lessons — the Briefing owns the next action until something is actionable.
- A dedicated `exploration_id` on the departure event.

## First-session continuity follow-up

The presentation work above is followed by three small handoffs, using existing
lessons, reward claims and game data:

1. **Connect the five explanations.** Reserves lead to the generator, then SPECIAL
   staffing, housing, the newcomer and exploration preparation. Keep stable teaching
   IDs and all server objective keys. The starting crew needs inspection rather than
   an artificial reassignment. Explain that dispatching a worker reduces production.
2. **Make the newcomer visible.** Successful guide claims use the existing
   `ObjectiveCompleteModal`, as claims from Objectives already do. Dweller rewards
   offer **View profile** when the newcomer ID is available. Otherwise **View dwellers**
   opens the vault roster without guessing an identity. Close and ordinary
   reward confirmation keep their existing behavior. Failed claims show no celebration.
3. **Hand off after the first expedition.** Once all orientation explanations are
   handled and the departure objective is claimed, a compact optional card replaces
   the guide. Later population milestones remain server objectives, not prerequisites
   for finishing the introduction. The card shows an active/returning exploration
   from this vault, or honestly says no explorers are away. It offers one suggestion:
   a resource warning, otherwise an available healthy adult, otherwise stored
   unequipped gear, otherwise the Briefing and permission to return later. Loading
   and failed reads never imply that the vault is empty or healthy.

`IntroHandoffCard.vue` uses existing exploration/roster stores and the storage
service. It refreshes on entry and through the guide's existing refresh cadence;
there is no new polling loop or gameplay timer. Time display uses the existing
exploration progress composable. Navigation is optional and never claims rewards
or changes assignments. Both the guide and handoff yield to blocking dialogs.

**Finish intro** persists only `handoffDismissed` in the existing per-vault onboarding
record. It changes no teaching acknowledgements or server objectives. Skip tour
suppresses the handoff; Replay remains explanation-only and does not reopen it.
Late results and celebrations are guarded against switching vaults. No new reward
track, catalog change, migration, forced wait, or recruitment-rate change is involved.

Validation for this follow-up: frontend lint/typecheck clean; full unit suite
**3159 passed across 263 files**; all **8 onboarding browser tests passed**. Browser
checks cover housing claim → celebration → roster, the optional handoff at phone
width, dialog suspension/resumption, and dismissal surviving reload.
