# Fix the slowest phase of your test run

- Tool: Vitest
- Effort: medium
- Impact: Shorter test runs by fixing the phase that takes the most time in your suite.

Vitest breaks down each run by phase. If setup takes longer than the tests, moving an expensive fixture out of `setupFiles` can save every unrelated file from loading it.

You're a coding agent working in the user's repository. If this upgrade doesn't apply, say why in one line and stop.
Skip commits and external actions (like pushes, deployments or secret changes) unless the user explicitly requests them.
Prefer removing work over tuning for today's workload. Verify the benefit in this project, not against a published benchmark. Report any work shifted elsewhere and when tuning would need revisiting.

Speed up this repository's test suite by fixing whichever phase dominates it (https://vitest.dev/guide/improving-performance).
Check installed versions (`vp toolchain` with Vite+). If Vitest 5+ is available, don't upgrade or migrate. Otherwise stop for separate approval of the required upgrade or migration, then verify and re-baseline.

1. Run the full suite (`vp test run` or `vitest run`). Record wall time, Duration breakdown, coverage and test counts. Try one change at a time.
2. Setup: move work out of `setupFiles` into the files that need it before changing pools. Environment: try happy-dom only where it supports the tested APIs.
3. Imports or workers: try a different pool. Test `isolate: false` only for a proven stateless project. Shuffle file order and probe cross-file module state with one worker; reject leaks or order dependence.
4. Preserve coverage and CI requirements. Test compile caching separately, not on V8 coverage jobs.

Alternate repeated full runs under matching load and cache conditions. Require matching counts, results and coverage. Report median wall time and phases before and after.
If there's no measurable benefit or behavior regresses, revert only your experimental edits and report no change.

References:
- Improving performance: https://vitest.dev/guide/improving-performance
- Profiling test performance: https://vitest.dev/guide/profiling-test-performance
