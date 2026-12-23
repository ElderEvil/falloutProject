# Split your test suite across runners

- Tool: Vitest
- Effort: medium
- Impact: Less time waiting for CI when parallel test runs save more time than setup and merging cost.

Vitest can split test files across CI machines. On a machine with lots of cores, separate Vitest processes also give each shard its own Vite server instead of making every worker wait on one.

You're a coding agent working in the user's repository. If this upgrade doesn't apply, say why in one line and stop.
Skip commits and external actions (like pushes, deployments or secret changes) unless the user explicitly requests them.
Prefer removing work over tuning for today's workload. Verify the benefit in this project, not against a published benchmark. Report any work shifted elsewhere and when tuning would need revisiting.

Try sharding this repository's Vitest suite (https://vitest.dev/guide/improving-performance#sharding).

1. Time the unsharded suite (`vp test run` or `vitest run`). Save the files per project, results, coverage and reports. Skip if there aren't enough files or spare resources to run shards in parallel.
2. Run `--shard=1/2` and `--shard=2/2` in parallel with `--reporter=blob` on separate CI runners or in separate processes on one high-core machine. On one host, cap `--maxWorkers` per shard to leave room for both Vite servers. Check for shared ports, databases and output paths.
3. Collect this run's `.vitest/blob/` files and any attachments, even on test failure. Run `vitest run --merge-reports` (or `vp test run --merge-reports`) with the original reporters and coverage settings. Fail CI on a failed shard or missing report, even if the merge succeeds.
4. Verify each original project/file pair ran exactly once. Match results, merged coverage, thresholds and artifacts. Check that a temporary failing test fails the job and appears in the report, then remove it.

Compare median wall time across repeated equivalent runs, including setup, the slowest shard, artifact transfer and merge. Report total runner minutes separately.
If there's no measurable benefit or behavior regresses, revert only your experimental edits and report no change.

References:
- Test sharding: https://vitest.dev/guide/improving-performance#sharding
- Merging reports: https://vitest.dev/guide/cli#merge-reports
