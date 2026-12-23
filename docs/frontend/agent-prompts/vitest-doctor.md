# Let vitest doctor tune your test suite

- Tool: Vitest
- Effort: medium
- Impact: Find faster test settings by timing the same suite with different workers, pools and isolation.

`vitest doctor` reruns your suite with other configs and tells you which ones are faster. Vitest 5 also prints a hint when one setting could speed things up.

You're a coding agent working in the user's repository. If this upgrade doesn't apply, say why in one line and stop.
Skip commits and external actions (like pushes, deployments or secret changes) unless the user explicitly requests them.
Prefer removing work over tuning for today's workload. Verify the benefit in this project, not against a published benchmark. Report any work shifted elsewhere and when tuning would need revisiting.

Speed up this repository's test suite with `vitest doctor` (https://vitest.dev/guide/cli#vitest-doctor).
Check installed versions (`vp toolchain` with Vite+). If Vitest 5+ is available, don't upgrade or migrate. Otherwise stop for separate approval of the required upgrade or migration, then verify and re-baseline.

1. Time the full suite with the current config. Record phase times, test counts, results and coverage.
2. Run `vp test doctor` or `vitest doctor`. Read the report and reject failed candidates even if Doctor exits 0.
3. Try one recommendation at a time. Alternate repeated warm full-suite runs with the original config under comparable load. Match counts, results and coverage.
4. Check `--detectAsyncLeaks` separately. Before sharing module state, shuffle tests and probe cross-file state with one worker; reject leaks or order dependence.

Report median wall time and phase times before and after, including rejected recommendations.
If there's no measurable benefit or behavior regresses, revert only your experimental edits and report no change.

References:
- Vitest 5 performance: https://vitest.dev/blog/vitest-5#performance-improvements
