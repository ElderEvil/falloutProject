<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project uses [Vite+](https://viteplus.dev/), a unified toolchain built on Vite, Rolldown, Vitest, Oxlint, Oxfmt, and Vite Task.

## Two Ways to Use Vite+

**Option 1: pnpm scripts (no global installation required)**

```bash
pnpm run dev          # Development server
pnpm run build        # Production build
pnpm run test         # Run tests
pnpm run lint         # Lint code
```

**Option 2: Global Vite+ CLI (install once)**

```bash
# Install globally
curl -fsSL https://viteplus.dev/install.sh | sh
# Restart shell, then:
vp dev                # Development server
vp build              # Production build
vp test               # Run tests
```

**Note:** Without global installation, run `pnpm exec vp <command>` for direct CLI access.

## Vite+ Commands

### Start

- create - Create a new project from a template
- migrate - Migrate an existing project to Vite+
- config - Configure hooks and agent integration
- staged - Run linters on staged files
- install (`i`) - Install dependencies
- env - Manage Node.js versions

### Develop

- dev - Run the development server
- check - Run format, lint, and TypeScript type checks
- lint - Lint code
- fmt - Format code
- test - Run tests

### Execute

- run - Run monorepo tasks
- exec - Execute a command from local `node_modules/.bin`
- dlx - Execute a package binary without installing it as a dependency
- cache - Manage the task cache

### Build

- build - Build for production
- pack - Build libraries
- preview - Preview production build

### Manage Dependencies

Vite+ automatically detects and wraps the underlying package manager such as pnpm, npm, or Yarn through the `packageManager` field in `package.json` or package manager-specific lockfiles.

- add - Add packages to dependencies
- remove (`rm`, `un`, `uninstall`) - Remove packages from dependencies
- update (`up`) - Update packages to latest versions
- dedupe - Deduplicate dependencies
- outdated - Check for outdated packages
- list (`ls`) - List installed packages
- why (`explain`) - Show why a package is installed
- info (`view`, `show`) - View package information from the registry
- link (`ln`) / unlink - Manage local package links
- pm - Forward a command to the package manager

### Maintain

- upgrade - Update `vp` itself to the latest version

These commands map to their corresponding tools. For example, `vp dev --port 3000` runs Vite's dev server and works the same as Vite. `vp test` runs JavaScript tests through the bundled Vitest. The version of all tools can be checked using `vp --version`. This is useful when researching documentation, features, and bugs.

## Common Pitfalls

- **Using Vite+ commands:** Use `pnpm run` scripts (recommended) or install Vite+ globally with `curl -fsSL https://viteplus.dev/install.sh | sh`. Running `vp` without global installation will fail - use `pnpm exec vp` instead.
- **Always use Vite commands to run tools:** Don't attempt to run `vp vitest` or `vp oxlint`. They do not exist. Use `vp test` and `vp lint` instead.
- **Running scripts:** Vite+ commands take precedence over `package.json` scripts. If there is a `test` script defined in `scripts` that conflicts with the built-in `vp test` command, run it using `vp run test`.
- **Do not install Vitest, Oxlint, Oxfmt, or tsdown directly:** Vite+ wraps these tools. They must not be installed directly. You cannot upgrade these tools by installing their latest versions. Always use Vite+ commands.
- **Use Vite+ wrappers for one-off binaries:** Use `vp dlx` instead of package-manager-specific `dlx`/`npx` commands.
- **Import JavaScript modules from `vite-plus`:** Instead of importing from `vite`, use `vite-plus`. For example, `import { defineConfig } from 'vite-plus';`. Note: `vitest` is aliased to `@voidzero-dev/vite-plus-test` in `package.json`, so test files should import from `vitest` (e.g., `import { expect, test, vi } from 'vitest';`). You must not install `vitest` separately.
- **Type-Aware Linting:** There is no need to install `oxlint-tsgolint`, `vp lint --type-aware` works out of the box.

## Review Checklist for Agents

- [ ] Run `pnpm install` after pulling remote changes and before getting started.
- [ ] Run `pnpm run lint && pnpm run test` to validate changes.

<!--VITE PLUS END-->

## Formatting

- Use Oxfmt through `pnpm run format` and `pnpm run format:check` for `src/`.
  The existing staged hook also formats other supported staged frontend files.
  Install commit-time enforcement with `cd backend && uv run prek install` after cloning.
  The `frontend-lint-format` prek hook runs `vp staged`, using the same `fmt` configuration;
  it fixes formatting on staged files before a commit can complete.
  Frontend CI runs `pnpm run format:check` over `src/`; check a partial batch with
  `pnpm exec vp fmt <path> --check`.
- Keep formatter settings in `vite.config.ts` (`fmt`): 100 columns, two spaces, single quotes,
  no semicolons, ES5 trailing commas, parentheses around arrow parameters, and LF line endings.
- Preserve whitespace-sensitive HTML/Vue layout and leave Vue script/style blocks unindented.
  Import, Tailwind class, and package.json sorting are disabled; keep this pass about formatting.
- `fmt.ignorePatterns` excludes standalone CSS and generated API types. Vue embedded styles are
  still formatted. Do not reformat generator output or add a separate Prettier configuration.

## Linting

- Lint config lives in `vite.config.ts` (`lint`) and nowhere else: `vp lint` reads that block, not a
  side file, so a standalone `oxlint.json` is silently ignored. Keep plugin lists and overrides there.
- `pnpm run lint` covers `src` and `tests`. Only the `correctness` category fails the gate; the test
  override keeps two vitest rules as warnings until the suite is migrated, so treat its warning count
  as a backlog, not a pass.
- Prefer fixing a finding to suppressing it. When an idiom genuinely is not modelable (a cast that
  types a mock, a prototype method captured for re-install), use `// oxlint-disable-next-line` with a
  reason — `--report-unused-disable-directives` fails the run once the suppression stops applying.

## Application ownership

- Routes are protected by default: `router.beforeEach(authGuard)` sends an anonymous visitor to
  `/login` unless the route opts out with `meta.public`. A new route is therefore guarded before anyone
  remembers to guard it. The public set is pinned in `tests/unit/router/defaultDeny.test.ts`; extend that
  list to open a route, and never reintroduce a per-route `requiresAuth` flag.
- Components own presentation and local interaction state. HTTP calls belong in the existing module
  service/API layer; search for that operation before adding another implementation.
- Sizing: the parent reserves frame geometry (width, height or `aspect-ratio`) and shared children fill
  it. Loading, loaded, failed-image and empty-slot states must keep the same frame. Reuse the documented
  size steps instead of adding a parallel scale; see `docs/frontend/STYLEGUIDE.md` ("Sizing & frame
  contracts").
- Give shared server state one store owner. Bell, inbox, modal and page views consume that state rather
  than keeping independent copies. Keep editable drafts local and reconcile them explicitly with server state.
- Give SSE/polling lifecycle and event deduplication one owner per subscription. Reuse `useSse` and
  `usePolling`; route toast/sound/report/store-refresh effects through one delivery path so a second
  consumer or reconnect cannot repeat them. Preserve progression toast/modal plus bell delivery.
- Reuse `components['schemas']` from `@/core/types/api.generated` for wire contracts. Keep UI-only models
  separate; convert differing wire shapes once at the module boundary rather than copying response
  interfaces into components/stores or bypassing mismatches with `as unknown as`.
- For changed shared async state, cover delayed responses after vault/account switches and, for event
  consumers, duplicate delivery/reconnect. Capture the request context and ignore results for an obsolete
  context; sharing a store alone does not prevent stale writes.

- Human-facing visual previews belong in development-only `/dev/...` routes with `devTitle` and
  `devDescription` metadata so the `/dev` menu lists them. Browser fixtures should mount the same
  preview component instead of maintaining a separate UI.
