# Hand your agent a bundle report

- Tool: Rolldown
- Effort: medium
- Impact: Less JavaScript on first load by tracing large modules back to imports the page doesn't need yet.

Rolldown's bundle analyzer shows which imports pull the largest modules into your app. Your agent uses the experimental plugin for one local build, then checks the savings without it.

You're a coding agent working in the user's repository. If this upgrade doesn't apply, say why in one line and stop.
Skip commits and external actions (like pushes, deployments or secret changes) unless the user explicitly requests them.
Prefer removing work over tuning for today's workload. Verify the benefit in this project, not against a published benchmark. Report any work shifted elsewhere and when tuning would need revisiting.

Audit this app's production bundle locally with Rolldown's bundle analyzer (https://rolldown.rs/builtin-plugins/bundle-analyzer).

1. Record production JS bytes (raw and gzip), chunk count and actual browser-loaded bytes on a cold entry and subsequent routes.
2. Check installed exports. Import `bundleAnalyzerPlugin` from `vite/rolldown/experimental` with Vite+ or `rolldown/experimental` with matching Rolldown. Skip if unavailable.
3. Add `bundleAnalyzerPlugin({ format: 'md' })` to `build.rolldownOptions.plugins` in the Vite config, or to `plugins` in `rolldown.config.ts`. Build and read Largest Modules and any Optimization Suggestions in `analyze-data.md`. Verify size estimates against emitted files and actual page loads.
4. Remove the temporary plugin and report even if analysis fails. Never ship or upload the report. Treat suggestions and percentages as leads, not savings. Trial one change at a time, such as lazy-loading a heavy route.
5. Rebuild without instrumentation. Replay the same navigation and cache conditions, checking behavior and loaded bytes on each route.

Compare emitted sizes and chunk counts separately from initial bytes saved and bytes deferred to later routes.
If there's no measurable benefit or behavior regresses, revert only your experimental edits and report no change.

References:
- Bundle analyzer: https://rolldown.rs/builtin-plugins/bundle-analyzer
