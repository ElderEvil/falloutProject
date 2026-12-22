# Fallout Shelter - Agent Development Guide

> **Repo:** `D:\Projects\falloutProject` | **Stack:** FastAPI + Vue 3 + PostgreSQL + Redis
>
> Agentic-coding guide. Keep every line here because removing it would cause a mistake the agent couldn't infer from code.
> Game-domain rules (progression surfacing, prompt registry, tick-session compatibility) live in
> `docs/backend/GAME_MECHANICS.md` and apply alongside this file.

## Orientation

| Topic | Source |
|---|---|
| Setup, run, env vars | `README.md` |
| Service ownership & transaction review | `docs/backend/SERVICE_LAYER.md` |
| Design tokens & UI theme | `frontend/src/assets/tailwind.css`, `docs/frontend/STYLEGUIDE.md` |
| Combat playback & game development findings | [`docs/features/WASTELAND_COMBAT_EXPANSION.md`](docs/features/WASTELAND_COMBAT_EXPANSION.md#reusable-game-development-findings) |
| Deployment | `docs/DEPLOYMENT.md` |
| Roadmap & theming | `docs/ROADMAP.md`, `CHANGELOG.md` |
| Project skills | `.agents/skills/` (load the matching one, e.g. `fastapi`, `pytest`, `vue-best-practices`, `sqlmodel`) |

Stack rules: `uv` (Python), `pnpm` (Node). Python uses double quotes; TypeScript/Vue uses single quotes, no semicolons.

Before an authorized push, inspect the current branch and destination ref, and use an explicit feature-branch
destination (`git push -u origin HEAD:refs/heads/<branch>`). Install the `scripts/pre-push` guard as described
in `README.md`; never skip or disable it without explicit user authorization. Creating a branch does not
switch the checkout to it, and `git push -u origin HEAD` does not create a safely named branch for you.

## Backend (Python/FastAPI)

### Commands (from `backend/`)

```bash
uv sync --dev
uv run ruff check .          # lint; add --fix to autofix
uv run ruff format .         # 120-col formatting
uv run pytest app/tests      # full suite (~4.5 min)
uv run pytest <file>::<Test>::<method>   # single test
uv run alembic upgrade head  # apply migrations
uv run fastapi dev main.py   # dev server :8000
```

Local gate: `uv run prek run` checks staged files. Backend CI passes `--from-ref` / `--to-ref`
to check the PR/push diff; pre-commit.ci also checks PR diffs (see `.github/workflows/backend-ci.yml`).
Repository Checks runs actionlint and Gitleaks; frontend checks remain in Frontend CI. Do NOT gate on `--all-files`:
legacy ty diagnostics outside `tests/`/`alembic/`/`crud/` keep it red, and clearing that
debt is out of scope for feature PRs.

### Prompt registry

See `docs/backend/GAME_MECHANICS.md` (append-only rule lives with the other game-domain invariants).

### Architecture (MANDATORY)

Business logic lives in **services**, never endpoints. Endpoints are thin: parse params → call a service → map exceptions to HTTP.

Rule of thumb: if an endpoint has >3 lines of non-trivial logic beyond a service call, move it into a service.

### Transaction composition (MANDATORY)

Before changing an operation that writes multiple rows or combines spending with a state change, trace commits,
rollbacks, locks and event delivery through its service/CRUD callees. Name one transaction owner; called operations
must stage writes (`commit=False` / `flush`) until that owner commits. A private `*_transaction` name or a green
architecture guard does not prove atomicity. Follow the review and failure-test requirements in
`docs/backend/SERVICE_LAYER.md`; preserve legacy standalone defaults outside the scoped operation.

### Background task session compatibility

See `docs/backend/GAME_MECHANICS.md` (tick-session rule lives with the other game-domain invariants).

Error handling:
- Prefer custom exceptions in `backend/app/utils/exceptions.py` over ad-hoc `HTTPException`.
- Endpoints map service exceptions: `ValidationException`→400, `ResourceNotFoundException`→404, `ResourceConflictException`→409, `VaultOperationException`→400.
- Log with `logging.getLogger(__name__)`; use `logger.exception(...)` for unexpected errors.
- Do **not** nest try-except; extract inner blocks into helpers.

Ownership checks: use `get_user_vault_or_403` / `verify_dweller_access` from `app.api.deps`, never inline vault-ownership checks.

### DB Enums & Alembic Migrations (MANDATORY)

When adding/removing/renaming a Python `StrEnum`/`IntEnum` mapped to a PostgreSQL enum column:

1. **Autogenerate does NOT detect enum value changes** — write the migration manually with `op.execute()` (e.g. `ALTER TYPE notificationtype ADD VALUE 'DWELLER_DIED'`).
2. PG constraints: `ADD VALUE` works in a transaction; there is **no `DROP VALUE`** (recreate the type); rename via `ALTER TYPE ... RENAME VALUE`.
3. **Regression guard:** update `PG_ENUM_LABELS_SNAPSHOT` in `backend/app/tests/test_db/test_enum_drift.py` in the SAME commit; run `uv run pytest app/tests/test_db/test_enum_drift.py`.

> **Outage trap:** a member added to the Python enum but never migrated → `InvalidTextRepresentationError` → poisoned connection pool → crash-loop. Always migrate before using a new enum member.

### Data-bearing columns & backfills (MANDATORY)

A column that carries semantic data (not just a flag) but ships with a benign DB default (`0`, `""`) leaves every existing row silently wrong: the default is also a legal real value, so nothing — type checker, test, or UI — can tell the difference. The outfit SPECIAL columns shipped defaulting to `0`, so every pre-existing outfit rendered as bonus-less until backfill migration `2026_09_19_0002`.

1. **Backfill in the SAME migration** that adds such a column, or state in the PR why the default is correct for existing rows.
2. **Prefer `NULL` for "not populated"** over a legal default when the field is derived from a source of truth (a catalog/JSON) — `0` cannot be distinguished from a real value, `NULL` can.
3. **Backfills are name-keyed and idempotent**: match on the canonical name (`LOWER(TRIM(name))`), update only rows still at the default, and make `downgrade()` a documented no-op. Copy `2026_09_19_0002`.
4. **Keep a new `NOT NULL` column's server default for one release.** Migrations run in a Job before the images roll, so the previous pods keep inserting without naming the column for the whole rollout; dropping the default in the same migration turns those inserts into `NOT NULL` violations. Remove it in a follow-up once no old pod can write — `2026_12_03_0003` shipped exactly this bug.

Catalog-backed `Weapon`/`Outfit`/`Junk` rows must be built through `backend/app/utils/item_factory.py` — a direct constructor call drops every catalog-owned column while still persisting and rendering normally. The factory normalizes `rarity` to `RarityEnum` (raw catalog strings are safe there); `backend/app/tests/test_architecture/test_item_factory_guard.py` fails the suite on any bypass, with a baseline that must shrink.

### Testing conventions

- **Markers:** default tests are unmarked — fast, SQLite/fakeredis-backed; together they are the "full" suite. Tag only exceptions: `@pytest.mark.smoke` on the curated critical-path subset (`uv run pytest -m smoke`), `slow` for >1s tests, `integration` for tests needing real PostgreSQL/Redis. No `fast`/`full` markers.
- **Structure:** bare test functions by default. `Test*` classes only to group one behavior/unit or to share class-scoped fixtures — never inheritance, `__init__`, or class-level state. Keep each file in one dominant style; don't mass-convert existing tests.
- **Mock boundaries, not our layers:** stub only true system boundaries (LLM/AI providers, storage/S3, the clock, external HTTP). Exercise our own CRUD and services through the real `async_session` (SQLite) plus the `app/tests/factory/` builders; catalog-backed `Weapon`/`Outfit`/`Junk` rows are built through `app/utils/item_factory.py`, never the model constructors. A test that stubs `session.execute`/`crud.*.get` and then asserts the value it supplied cannot catch a broken query — assert on the result (or the raised exception) instead.
- **Atomicity evidence:** changed composed writes need a late-failure regression and a relevant rejection case (e.g. insufficient caps/capacity). Roll back and reload affected rows to prove that balances, ownership and state remain consistent; a `commit()` call count alone is insufficient. Assert that rolled-back work emits no success/progression delivery. See `docs/backend/SERVICE_LAYER.md` for the test boundary.

## Frontend (Vue 3 / TypeScript)

### Commands (from `frontend/`)

```bash
pnpm install
pnpm run dev                  # :5173 (runs types:generate first)
pnpm run types:generate       # requires backend at :8000; run after backend API changes
pnpm run lint && pnpm run typecheck
pnpm run test:run             # CI-equivalent (or: pnpm run test <file>)
pnpm run test:run --changed master    # iteration: only tests affected since master
pnpm run test:run --changed           # iteration: only tests affected by uncommitted work
pnpm run test:run --sinceLastRun      # iteration: only files whose deps changed since their last run
```

**Test scope while iterating:** scope runs with `--changed [ref]` or `--sinceLastRun`; reserve the full `pnpm run test:run` for bug-repro proof and for anything presented as CI evidence. Pass these flags **without** `--` — with pnpm 11, `pnpm run test:run -- --changed master` silently drops the flag and runs all 356 files. Both flags need Vitest ≥ 5.1 (current 5.1.0 via `vite-plus`). Do not combine them: `--changed` + `--sinceLastRun` runs the union, which on a cold cache is the full suite. A scoped run exits 0 with `No affected test files found` when nothing matches — that is not a green suite.

### Conventions

- Naming: components/types `PascalCase`, composables `useXxx`, stores `useXxxStore` (Pinia composition-style).
- Architecture: Store → Service → API; prefer `@/` aliases.
- State, transport and event-delivery ownership: follow `frontend/AGENTS.md` before adding HTTP calls, shared server state or SSE/polling side effects.
- Error handling: use `frontend/src/core/utils/errorHandler.ts` (`getErrorMessage`, `handleStoreError`); log context, don't swallow errors.

## UI (Terminal CRT Theme)

- Primary: `#00ff00`; use repo components (`UButton`, `UCard`, `UInput`, `UModal`, …); Tailwind utilities only (no inline styles); CRT classes where fitting (`.flicker`, `.terminal-glow`, `.crt-screen`).
- Design tokens live in `frontend/src/assets/tailwind.css` and `docs/frontend/STYLEGUIDE.md`.

## Bug Fix Workflow (MANDATORY)

1. Write a failing test reproducing the bug first.
2. Fix, then prove it by running the test (and the relevant suite).

## Releases

- **Version authority:** Semantic Release chooses versions — never bump manually.
- **No root `package.json`:** release tooling runs from CI via a pinned `npx --package` invocation (`.github/workflows/release.yml`), so the repo root has no npm manifest or lockfile; frontend deps stay in `frontend/` (pnpm) and backend deps in `backend/` (uv). Keep it that way — do not reintroduce a root `package.json` or `npm ci` for release purposes.
- **Theming (v2.42+):** each release is named after its headline feature (e.g. "The Family Update"); theme recorded in `docs/ROADMAP.md` and as the `CHANGELOG.md` release title. A theme may span backend + frontend; it does not constrain which workstreams ship.
- ROADMAP stays **future-plans-first**; history lives in `CHANGELOG.md`.

## Guardrails

1. Never push to git without explicit approval, and never merge a pull request without explicit approval for that specific PR. Approval of the underlying work (e.g. "do it", "fix X") authorizes the change, not the merge: open the PR, get CI green, and hand it over for review — the maintainer merges.
2. After backend API changes: `cd frontend && pnpm run types:generate`.
3. Small, test-backed changes; follow existing patterns; commit messages `feat:`/`fix:`/`chore:`; branch prefixes `feat/`/`fix/`/`chore/`. When touching Python, clear that file's `ty` errors/warnings as incremental cleanup (verify: `uv run ty check --output-format concise 2>&1 | grep <path>` empty); never widen to unrelated files. The `ty` prek hook enforces this on changed `backend/**/*.py` files except `app/tests/`, `app/alembic/`, and `app/crud/` (ty cannot see SQLModel/SQLAlchemy instrumentation — untouched `crud/dweller.py` alone reports ~90 errors, so CRUD stays exempt until a dedicated descriptor-baseline batch): error-level diagnostics block the commit, warnings stay advisory. Endpoints annotate the Python type actually returned (ORM model / `Sequence`); the `response_model=` decorator owns the wire shape — never add `model_validate` conversions just to mirror it.
4. **Architecture over simplification (MANDATORY):** the layered structure always wins over the LOC/file-count rules below. Backend: `models/`, `schemas/`, `crud/`, `services/`, thin routers in `api/v1/endpoints/` — **no all-in-one routers** (no business logic or schema definitions in endpoint files; endpoints parse params → call service → map exceptions). Cross-cutting infrastructure (`event_bus`, enums) lives in `app/core/`, never in `services/`. Enums are defined once in `app/core/enums.py` and imported only from there — importing them from `app.models.*` or the retired `app.schemas.common` facade fails `test_enum_ownership.py`. Frontend: `modules/<name>/` with `components/`, `composables/`, `stores/`, `models/`, `api/`. Never merge layers into one file to save lines; never declare schemas/models inline in a router or endpoint.
5. **DRY-first, reduce-LOC discipline (v2.35+):** before writing code, search for an existing implementation of the same behaviour and reuse or extend it instead of reinventing it. Prefer reducing source LOC when it is possible without hurting readability; don't count generated files, lockfiles, or format-only changes. Prefer fewer files too: do not split into more modules/files unless readability genuinely suffers — but never below the architecture floor from rule 4.
6. **DRY / KISS / YAGNI:** one source of truth per fact; the simplest thing that works; no speculative abstractions, no "we might need this later" code. A new abstraction must pay for itself by removing more than it adds.
7. **Fail fast, minimize try-except (soft but binding):** the codebase favors fail-fast — let errors propagate to a single handler, don't wrap every call. Keep try-except blocks few and shallow: one per operation boundary at most, never nested; extract inner blocks into helpers. Prefer returning early / raising over defensive wrapping.
8. **Frontend simplification heuristic (in order):** does it need to exist? → stdlib → native platform → installed dep → one line → the minimum that works.
9. **Progression visibility (red line):** see `docs/backend/GAME_MECHANICS.md` — every player-facing progression event must surface via modal/pop-up or toast in addition to the notification bell entry, never notification-only.
10. **Test-pruning policy:** coverage-shadow analysis identifies candidates; it does not justify deletion by itself. Preserve at least one behaviorally distinct test for every public contract, regression, boundary/error path, migration, concurrency guarantee, security/auth check, and assertion-diverse or parametrized family. Tests without coverage contexts are not dead code. After any batch deletion, run collection and the full backend suite with coverage, compare the covered-line delta, and audit for orphaned fixtures/helpers. Record the deleted-test scope, test-count change, coverage delta, protected families, and validation command in the PR description.
11. **Layer dependency direction (mechanically enforced):** dependency flows endpoints → services → CRUD, never upward. CRUD modules must not import `app.services.*` except the shared policy kernel (`room_assignment_policy`); cross-cutting messaging lives in `app.core.event_bus`, outside the service layer. Services must not issue raw `select()`/`exec()` (queries live in CRUD). Both rules are AST-guarded in `backend/app/tests/test_architecture/test_service_layer_guard.py` with self-shrinking baselines — new violations fail the suite, and stale baseline entries fail until removed. Shrink the baselines with every domain batch; never extend them.
12. **Module naming (mechanically enforced):** new top-level `backend/app/services/*.py` modules are `*_service.py`; `backend/app/crud/` stays flat lowercase files with no subpackages. Same guard test, same ratchet: grandfather lists cover only pre-existing names and must shrink, never grow.

## Feature intake and size policy (advisory)

The game must stay small enough for one person to maintain. Content is data and is cheap; systems are code
and are not. A feature that cannot justify its integration tax is not built. This section is review
guidance: CI gains no size gate. Load the `fallout-feature-intake` skill for the long form and
`fallout-conventions` for what each existing gate charges.

Answer these in the feature issue before building a new system or a meaningful expansion:

1. What player action does this extend, and can existing code own it?
2. Can a catalog or configuration entry deliver it?
3. What existing behavior or maintenance work would it replace?
4. What production, test, and integration work will it require? Use a comparable change when possible.
5. What would a playtest need to show?
6. Who owns any flag, and when will they decide to enable or remove it?

Review targets and trends — the definitions below are the report's own, so the numbers cannot drift apart:

- Handwritten backend production (excluding migrations and catalog data): **~90k** advisory target,
  93.1k on 2026-12-15 (78.1k on 2026-11-21) — over target.
- Handwritten frontend production (excluding generated types and catalog data): **~90k** advisory target,
  96.7k on 2026-12-15 (81.3k on 2026-11-21) — over target.
- Test:production ratios are tracked as trends, not targets: they must not grow. On 2026-12-15, backend
  **0.98** excluding migrations (0.97 including them; the squashed baseline left only 730 migration lines)
  and frontend 0.90, down from 1.28 and 1.07 on 2026-11-21 after the #1496 test diet and a month of features.
- A material overage calls for a short explanation in the PR body; it is not a merge blocker.
- Track these as trends alongside module count and feature-doc count. Preserve the distinct coverage
  families in rule 10.
- Before adding a frontend module, explain why an existing module cannot own the behavior. Keep the layer
  boundaries in rule 4.
- At ~300 handwritten application and test lines added (tooling such as `scripts/` is outside this
  count), identify any code or docs the change replaces. "Nothing to remove" is acceptable. Generated
  files and catalog data do not count toward this prompt.
- `docs/features/` is a working set: keep a small set of active plans and contracts that still guide
  development. Superseded reference material moves to `docs/archive/`; proposals without scheduled work
  live in their issue. Repoint live links before deleting or moving a doc.

Measure any change against a base ref with one command:

```bash
python3 scripts/size-report.py <base-ref> [head-ref]   # head defaults to HEAD
```

It reports handwritten production and test lines with deltas and test:production ratios, gross handwritten
application/test additions (the ~300-line prompt; tooling excluded), changed files, module/feature-doc/
migration counts, generated and catalog lines separately, and files over 600 lines.

## Dev Environment (Agent Quick-Start)

In Zed, use the project tasks: `Fallout: Run Podman infrastructure`, then `Fallout: Run backend server (Podman)` and `Fallout: Run frontend server`. The backend task applies migrations before starting FastAPI; use `Fallout: Stop Podman infrastructure` when finished. Podman is the primary engine; on Docker-only machines use the matching `Fallout: ... (Docker)` tasks instead (the compose files are engine-neutral).

---

_Last updated: 2026-12-15_
