# Frontend performance agent prompts

Four prompts from VoidZero's [perf.voidzero.dev](https://perf.voidzero.dev), copied verbatim on
2026-12-23. Each one measures before and after on this repo and reverts any change that does not
pay off. Paste a file into a coding agent as-is, one prompt per branch.

| File | Tool | What it targets |
|---|---|---|
| [`vitest-doctor.md`](vitest-doctor.md) | Vitest | Re-run the suite under alternative worker/pool/isolation configs and keep a winner |
| [`vitest-phases.md`](vitest-phases.md) | Vitest | Fix whichever phase (setup, environment, transform, workers) dominates the run |
| [`vitest-sharding.md`](vitest-sharding.md) | Vitest | Split test files across parallel shards and merge reports in CI |
| [`bundle-analyzer.md`](bundle-analyzer.md) | Rolldown | One local production build with the bundle analyzer to find oversized first-load imports |

## State this repo is already in (checked 2026-12-23)

- Frontend toolchain is Vite+ `vp v1.10.0`, Vite 8 / Rolldown, Vitest `5.1.2` — the version
  preconditions in the prompts are satisfied, no upgrade needed.
- `frontend/vitest.config.ts` already has two projects: `unit` on `vmForks` and `auth` on `forks`;
  `isolate: true`, `vmMemoryLimit: '768MB'`, `maxWorkers: 2` locally. That makes `vitest-doctor`
  and `vitest-phases` the most likely to find something.
- CI (`Frontend CI`) runs `pnpm run test:run --coverage` inside one job, with lint, typecheck,
  boundary checks, build and bundle-budget checks already serialized before/after it. Sharding
  only pays off if the suite time dominates that job — measure first.
- `vite.config.ts` already ships a `vp build --mode analyze` path using
  `rollup-plugin-visualizer`; `bundle-analyzer.md` uses Rolldown's built-in analyzer instead, so
  compare against the existing `dist/stats.html` numbers before adopting anything.
- Baseline expectations from the prompts: record wall time, phase breakdown, test counts and
  coverage per run; keep matching counts/results/coverage; do not weaken coverage thresholds.

## Ground rules for these runs

- Run the frontend suite alone; never concurrently with the backend suite.
- One prompt, one branch, one PR. Revert experimental edits that show no measurable benefit.
- Bundle-analyzer edits are temporary instrumentation: remove the plugin before committing, and
  never commit the generated `analyze-data.md`.
