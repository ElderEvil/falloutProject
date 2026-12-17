# Service Layer Contract

The foundation contract for the P0 backend service-layer rewrite. Every domain batch (chat/AI,
vault/game-loop, incidents/combat, dweller/social, quest, infrastructure) rewrites toward these rules;
new code must follow them from the start.

## Layer responsibilities

| Layer                          | Owns                                                                        | Never does                                                                           |
| ------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Endpoint (`api/v1/endpoints/`) | Parse params, call one service, propagate domain errors to the API boundary | Business logic, session/transaction management, CRUD calls for state changes         |
| Service (`services/`)          | Domain orchestration, transaction boundaries, raising domain exceptions     | `HTTPException`, transport formatting (headers/Responses), direct transport concerns, Pydantic `BaseModel` definitions (contracts live in `schemas/`) |
| CRUD (`crud/`)                 | Persistence queries and row mutations                                       | Committing, business rules, raising transport exceptions                             |

## Catalogs and generation helpers

Dweller catalogs in `options/presets.py` and `options/bios.py` contain data only:
appearance subsets, weights, personality lines, templates and rumors. Their record
shapes live in `schemas/dweller_catalog.py` as `TypedDict` definitions, preserving
ordinary dictionaries while checking required fields and trait names statically.

Pure generation and rendering live in `utils/dweller_generation.py`, `utils/appearance_roll.py`
and `utils/bios.py`. Helpers take an RNG where selection needs seeded reproducibility.
Services retain gameplay orchestration and persistence. Canonical appearance choices
remain in `options/appearance.py`; shared enums remain in `core/enums.py`.

This boundary is enforced for the migrated dweller catalogs by the preset tests.
Other legacy option modules, including race/faction policy and equipment modifiers,
can migrate in separate domain batches.

## Transaction ownership

- A **service public entry point owns the commit** for its operation on HTTP paths. One operation, one
  transaction boundary — services may commit mid-operation only when the operation is explicitly
  multi-stage (e.g. profile after user creation).
- A public entry point may delegate its shared commit boundary to a private helper named
  `*_transaction`. Other private helpers stage writes without committing; legacy exceptions are
  recorded in the shrink-only `COMMIT_OWNERSHIP_BASELINE` architecture guard.
- **Target state: CRUD never commits** and never rolls back; it only executes queries and flushes.
  Legacy exceptions include `CRUDBase` and `CRUDWastelandLocation.get_or_create` / `link_dweller`
  (default `commit=True`). Bio map registration passes `commit=False` and isolates each attempt with a savepoint.
- **Endpoints never commit** and never touch the session lifecycle.
- Background actors (Dramatiq ticks) open their own session via `task_session()` from
  `app.db.session`; that context owns session/engine lifetime and does not automatically commit.
  The actor or service must explicitly own the transaction for each tick step.

### Reviewing a composed write

Before changing an operation that writes several rows or spends resources for a state change:

1. Identify its transaction owner and trace the called service/CRUD methods for commits, rollbacks,
   lock acquisition/release and external delivery. A caller with one explicit `commit()` can still
   commit several times through its callees. The private-helper naming guard checks structure only.
2. Validate affordability, capacity, eligibility and ownership before durable mutation; perform checks
   against current state under the required locks. Stage the charge, resulting rows, reassignments
   and derived counters together. Keep lock order and scope intact through the owning commit.
   Row locks go **vault before dweller**; a Combat Zone path takes its party row first. A foreign-key
   insert or update takes a share lock on the dweller it references, so that counts as a dweller lock
   (#1932, `test_send_and_vault_99_election_do_not_deadlock`).
3. Reuse transaction-friendly operations or add a scoped `commit=False` path through all callees.
   That path flushes without committing or rolling back the caller's transaction. Recoverable nested
   attempts use a savepoint owned by their caller. Preserve existing standalone defaults and callers;
   changing a shared CRUD default globally is a separate migration, not a local composition fix.
4. Persist required notification rows with the operation; deliver success/progression events, SSE and
   other external effects after commit. Reuse existing deferred-delivery helpers and discard pending
   effects on rollback. A renamed helper or extracted module must retain the same transaction guarantees.

For a changed composed write, use real service/CRUD calls and the test database. Inject a failure at
a later database write (e.g. SQLAlchemy's `before_cursor_execute` hook), after an earlier mutation has
run. Roll back, reload affected rows, and assert the original balance, layout/ownership and related
state. Also cover a relevant ordinary rejection with no partial mutation and successful persistence.
Capture external delivery to prove failed work produces no success event; remove fault hooks in
`finally`. Commit-count assertions may supplement this evidence, but cannot replace it. Keep distinct
concurrency/lock tests; SQLite rollback tests do not prove PostgreSQL lock behavior.

PRs changing these flows record the transaction owner, affected callees and the failure/rejection
validation. Explicit multi-stage operations document which stages may remain durable after failure.

## Typed inputs and outputs

- Services accept typed parameters (`db_session: AsyncSession`, Pydantic schemas, UUIDs) and return
  domain objects: SQLModel rows or Pydantic schemas.
- No `dict` payloads as service results, no `Response`/`JSONResponse` returns, no stream/transport
  types in service signatures. Streaming services yield typed events, not HTTP primitives.

## Exceptions

- Services raise **`DomainError` subclasses** from `app/utils/exceptions.py` only. These classes
  are transport-free: they carry `status_code`/`detail`/`headers` as plain data but do not inherit
  `fastapi.HTTPException`.
- The single transport mapping point is `app.add_exception_handler(DomainError,
domain_exception_handler)` in `main.py`. Endpoints do not need per-exception try/except mapping
  anymore; existing endpoint-level mappings are removed as each domain batch touches them.
- Never catch a `DomainError` and re-raise it as `HTTPException`.
- Background code that must translate an error into an event/message (e.g. stream `error` events)
  serializes `str(e.detail)` — it does not build HTTP responses.

### Allowed `try/except` boundaries (the only ones)

1. **Streaming boundaries** — a generator that must convert one failure into an error event and
   continue the protocol (e.g. `ChatService.stream_response`).
2. **Background loop survival** — a tick/worker loop that must log and continue when one iteration
   fails.
3. **Best-effort side effects** — notifications, SSE pushes, cache writes whose failure must not fail
   the operation.

Rules for all three: log with `logger.exception(...)`, never swallow silently, at most one boundary
per operation, never nested (extract the inner block into a helper).

## Enforcement

`app/tests/test_architecture/test_service_layer_guard.py` fails the suite when any module under
`app/services/` or `app/crud/` imports or references `HTTPException`, or when
`app/utils/exceptions.py` imports fastapi. The same suite keeps contracts out of the service layer:
a module under `app/services/` may not define a Pydantic `BaseModel` subclass or be named
`models.py`/`schemas.py`. A schema defined in a service drags the schema layer into every caller
(routers, CLI, tests) and lets a contract change hide in a file whose docstring promises behaviour.
Keep it green; it is the mechanical check that batches stay compliant.

The same suite enforces role honesty for the `*_service.py` suffix: a module with that name must own
persistence, orchestration of other services, event delivery or an external integration. Pure
decisions and generators use a role name inside their domain package
(`services/combat/weapon_skill.py`, `services/map/world_generation.py`) or move to `app/utils`
(`utils/radiation.py`). `PURE_SERVICE_BASELINE` lists the remaining non-persisting boundaries
(read-model and SMTP adapters) and is shrink-only, like the other ratchets.

Cross-cutting infrastructure lives in `app/core/`, not under `services/`: the SSE and WebSocket
transport managers, the Redis tick-chain claim, AI usage constants and the startup/runtime health
probes all import downward from there. Value objects used while seeding a vault stay beside their
domain in `services/vault/seed_types.py` rather than at the service root.

Notification transport reuses the WebSocket manager's Redis broadcast channel. API
lifespan owns its listener and shutdown; remote personal notifications also fan out
to process-local SSE queues. Publishers without a listener use a client owned by
that call, so worker threads do not share an async connection across event loops.
The sender-instance marker suppresses local Redis echoes: `NotificationService`
still owns local SSE delivery after commit. Redis retry failures leave SSE open;
resubscription closes only notification streams once for persisted-inbox catch-up.
Retries back off from 1 to 30 seconds, resetting on subscription. Pub/Sub does
not replace persisted notification rows or provide durable event replay.
Remote notification SSE publication precedes local WebSocket sends. Sends are
concurrent and bounded to five seconds per peer; timeouts and ASGI disconnects
remove only failed peers, preserving later Redis delivery.

## Known deferrals

- Chat quota validation is shared by text, streaming, and audio through `QuotaCheckResult.ensure_allowed()`.
  Rejections carry remaining/warning metadata; `main.domain_exception_handler` formats quota headers.
- `dweller_ai.py` now demonstrates the target pattern: provider/storage/audio failures raise
  `AIProviderException`/`AIStorageException`/`AIAudioException` instead of `HTTPException`.

- Chat text, streaming, and voice entry points own the conversation commit. Happiness, LLM usage creation,
  message creation, and place unlocking only flush. Recoverable agent/discovery work uses savepoints; failures
  unwind their own writes without rolling back the caller's quota lock or messages.
- `QuotaService.record_usage` stages usage in its caller's transaction; its Redis invalidation remains best-effort.
  Prompt activation commits in `create_prompt_version`; failed activation rolls back its savepoint, while failed
  prompt/profile reads retain shipped fallbacks. These queries support raw SQLAlchemy async sessions.
- Non-chat dweller AI operations still have multiple stages. Bio map writes and usage commit in the service;
  failed registration rolls back only its attempt, then sends a failure notification after usage commits.
  Legacy CRUD commits elsewhere remain deferred to their domain batches.
