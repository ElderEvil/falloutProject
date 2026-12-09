# Linux desktop

The Tauri v2 shell shares the Vue frontend and supports Linux x86_64 `.deb` and
AppImage packages. Track remaining release work in [issue #1392](https://github.com/ElderEvil/falloutProject/issues/1392)
and the [implementation plan](../plans/2026-11-11-tauri-desktop.md).

## Development and packaging

On Bazzite, use the Ubuntu 24.04 Distrobox `fallout-tauri-nvidia`, created with
NVIDIA integration, and a separate build worktree. Its isolated home is
`~/.local/share/fallout-tauri/home`; host installations have separate login/config
state. The original `fallout-tauri` box is retained as a stopped fallback.

```bash
distrobox enter fallout-tauri-nvidia
cd /var/home/elder/Projects/falloutProject-tauri/frontend
pnpm install --frozen-lockfile
pnpm run desktop:dev
# Native debug binary, without installers:
pnpm run desktop:build --debug --no-bundle
# Release packages; explicitly override any ignored local API setting:
VITE_API_BASE_URL=https://fallout-api.evillab.tech pnpm run desktop:build --ci --bundles deb,appimage -- --locked
```

Use the [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/).
The tested native toolchain is Rust 1.99.1 and pnpm 11.9.0; local Node is 22.22.3,
while CI uses Node 26. Packages appear under `frontend/src-tauri/target/release/bundle/`.
Semantic Release owns the version in `frontend/package.json`; the Cargo crate's
`0.0.0` is internal metadata. Keep both dependency lockfiles committed.

Desktop development uses strict port 5173, ignores native build files, and skips
automatic OpenAPI generation. Run `pnpm run types:generate` after API schema changes.
The `desktop-dev` mode defaults to the local API at `http://localhost:8000` and
serves the webview at `http://127.0.0.1:5173` on both sides. Use an ignored
`.env.desktop-dev.local` or an explicit `VITE_API_BASE_URL` to override development.
Packaged `desktop` mode uses `.env.desktop` and the production API.
Production CSP permits the production API; development CSP also permits local API
and HMR connections. Custom API/media hosts require corresponding CSP changes.

Runtime warning fixes installed in the NVIDIA box: `kde-config-gtk-style`,
`appmenu-gtk3-module`, `gstreamer1.0-plugins-bad`, and `gstreamer1.0-tools`.
Both `fakevideosink` and `webvttenc` resolve. NVIDIA EGL replaced llvmpipe in the
app and WebKit renderer; live CPU/memory samples were not a controlled benchmark.

## Native behavior

Closing the window hides it after successful tray creation. **Show Fallout
Shelter** restores/focuses it; **Quit** exits. Linux checks the registered tray host
on each close; without a host, or if tray creation/hiding fails, closing quits
normally. Size, position where supported, and maximized state are
saved; hidden/minimized state is excluded so the next launch opens visibly.

The bell owns notification deduplication and native delivery. Only its SSE stream
stays active while the desktop is hidden; other subscriptions/gameplay polling
retain visibility-based pausing. Native alerts recheck session, token, selected
vault (including its saved selection before hydration), and visibility after
asynchronous permission/resource lookup. Denied permission preserves in-app alerts.
Alerts require the app process to remain running, including hidden to the tray.

The API starts the existing Redis broadcast listener even without a WebSocket.
Workers use per-call publisher clients to avoid sharing pools between event loops.
Sender-instance filtering prevents echoes. Failed Redis retries leave SSE open
and back off from 1 to 30 seconds; resubscription closes notification streams once
so clients reload the persisted recent inbox. Pub/Sub is
best-effort, not durable. Commit/deferred-delivery ownership is unchanged; see
[SERVICE_LAYER.md](../backend/SERVICE_LAYER.md).
Remote notifications reach SSE before WebSocket fan-out. Socket sends run
concurrently with a five-second per-peer deadline; failed peers are removed.

HTTP(S) anchors and the changelog link use the system browser. Provider sign-in on
login/registration and provider linking in settings are hidden on desktop until
an OAuth return flow exists. Browser OAuth and existing connection management
remain available. Capabilities permit only the main window's notification and
scoped HTTP(S) opener operations, with no filesystem opener permission.

The window sets `dragDropEnabled: false`, which keeps Tauri from replacing
WebView2's drop target — with its own handler installed, every in-page HTML5 drag
(`dragstart` → `dragover` → `drop`) is swallowed on Windows, so vault drag and drop
(dweller assignment, unassign, send to wasteland) silently stops working there.
Nothing consumes Tauri `DragDropEvent`s, so the shell loses nothing; the desktop
bootstrap instead refuses OS file/URL drops at the document level, which a disabled
native handler would otherwise hand to the webview as a navigation.

The supplied 1024px vault/lightning source is `frontend/src-tauri/app-icon.png`.
Tauri's icon CLI generates platform sizes. The source and embedded PNGs in
`icons/icon.icns` were palette-compressed with pngquant to fit the 500 KB guard;
regeneration may require recompression. Notification delivery resolves a bundled
128px PNG explicitly rather than relying on KDE's executable-name icon lookup.

## CI and installation

[Desktop CI](../../.github/workflows/desktop-ci.yml) builds the Tauri app on Ubuntu
24.04 (Linux AppImage + `.deb`) and `windows-latest`. It is **opt-in**, because
packaging is slow and proves nothing that frontend CI does not already prove
about correctness:

- every published release, via `workflow_call` from `release.yml`;
- a manual `workflow_dispatch` run;
- a frontend PR **labelled `desktop`** — add the label to trigger the build, remove
  it to skip. Plain frontend PRs and merges to `master` do not build desktop packages.

It pins Rust/pnpm, uses frozen/locked dependencies, and checks Rust formatting and Clippy.
The build jobs validate Debian metadata/desktop entries and upload packages plus
`SHA256SUMS` for 14 days. Rust caches are saved on every non-PR run.
Existing frontend CI owns lint, typechecking, and unit tests. Desktop CI never
changes versions (semantic-release owns them). Pull-request runs build no
installers and use no signing secrets; a release run signs the bundles with the
updater key from GitHub secrets, attaches them to the semantic-release tag and
publishes `latest.json` (see [Signed updates](#signed-updates)).
Native Rust tests exercise the tray-host protocol on a private D-Bus daemon,
including missing/unregistered hosts. Actual GUI/tray behavior remains a manual check.

Download `fallout-desktop-linux-x86_64-<commit SHA>` from the run's **Artifacts**
section, extract it, then:

```bash
sha256sum -c SHA256SUMS
chmod +x appimage/*.AppImage
./appimage/*.AppImage
# Alternatively, on compatible Debian/Ubuntu:
sudo apt install ./deb/*.deb
```

The Bazzite test installation uses these per-user paths:

- AppImage: `~/.local/share/fallout-desktop/Fallout-Shelter.AppImage`
- Launcher: `~/.local/share/applications/tech.evillab.fallout.desktop`
- Icon: `~/.local/share/icons/hicolor/256x256/apps/fallout-desktop.png`

Start with `gtk-launch tech.evillab.fallout` or run the installed AppImage directly.
Remove those three paths to uninstall this test installation.

## Signed updates

Packaged Linux and Windows builds update themselves from GitHub releases.
**Android is not on this path**: it ships as an APK through GitHub releases and
is consumed by Obtainium.

### Update flow end-to-end

1. `App.vue` arms `useDesktopUpdate`, which only acts inside Tauri, only after the
   player is authenticated, never on a login/register screen, and waits five
   seconds so the check cannot compete with the boot splash or the first tick.
2. The updater plugin requests
   `https://github.com/ElderEvil/falloutProject/releases/latest/download/latest.json`.
   Up to date, offline, rate-limited or malformed: the check stays silent. It
   never blocks gameplay and a failure only logs.
3. If `latest.json` advertises a newer SemVer, the CRT
   `DesktopUpdateModal.vue` shows current → new version, the release notes as
   formatted text (never HTML), **Download**, and **Later**. `Later` is the
   default action and is remembered per version, so the same update does not nag
   on the next launch.
4. **Download** fetches the package and stops at "ready"; installing is a second,
   explicit click. The install verifies the minisign signature whose public key is
   compiled into the app. A failed download, a dropped connection or a rejected
   signature leaves the installed build untouched and offers a retry.
5. On Windows, **Install and restart** closes the game and runs the NSIS
   installer, which reopens the app on the new version. Linux and macOS stay alive
   and offer **Restart now**; nothing relaunches on its own.

### Run the Windows app as the normal user

Do not start the packaged Windows build as Administrator. The updater replaces the
app by running the NSIS installer; an elevated instance fails at that step and the
modal only shows the generic "could not be installed" message. Run it with the
normal user token, as a player does.

`latest.json` is assembled by the `publish-manifest` job in
[desktop-ci.yml](../../.github/workflows/desktop-ci.yml) after both platform
builds, using the `.sig` of the exact asset that was uploaded. A missing
signature fails the job instead of publishing a manifest the app would reject.

### Key custody

- The **public** key in `tauri.conf.json` (`plugins.updater.pubkey`) is compiled
  into every build. It is safe to commit and is the entire trust anchor.
- The **private** key and its password live ONLY in the GitHub secrets
  `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` plus an
  offline backup. Never in this repository, in CI artifacts, or in a shell profile.
- **Losing them permanently locks installed apps out of updates**: a new keypair
  signs nothing that shipped builds accept.
- **Rotating the key requires a reinstall** on every machine, because existing
  builds only trust the embedded public key. Treat it as a breaking release.
- Local packaging needs the key as well: `bundle.createUpdaterArtifacts: true`
  makes `tauri build` fail without `TAURI_SIGNING_PRIVATE_KEY`. For an unsigned
  local check use `pnpm run desktop:build --debug --no-bundle`, or pass
  `--config '{"bundle":{"createUpdaterArtifacts":false}}'`.

### Endpoint and release-flow trap

The endpoint is `releases/latest`, which GitHub defines as the newest
**published, non-prerelease** release. Drafts and prereleases are invisible to
it, and a published release without a `latest.json` asset answers 404 (the check
just stays silent). Every update therefore needs a published release — publishing
from a draft works only once the draft is published, and a prerelease will never
be offered.

### Rollback

The updater only moves forward: it installs a version only when it is **greater**
than the running one. To roll back, publish a release whose version is higher
than the bad one (e.g. `3.84.1` that reverts the change); deleting or re-tagging
a release does not downgrade anyone. Downgrading one machine is a manual
reinstall of an older package.

### Verified end to end

Verified on 2026-12-09 with the released 3.84.0 → 3.84.1 pair:

- **Linux AppImage:** the update replaced the AppImage in place; its SHA-256 matched
  the published 3.84.1 asset, and the relaunched app reported 3.84.1.
- **Windows NSIS:** Download → Install and restart → the installer reopened the app,
  and the installed exe reported `ProductVersion 3.84.1`.
- The manifest signature matched the published `.sig`, its key id matched the
  embedded public key, and the Ed25519 signature over the artifact verified.

The elevated-Windows failure above is the one known exception.

### Manual test matrix

| Case | Expected |
| --- | --- |
| Install the previous release, publish the next one, relaunch | Prompt shows old → new version and notes; download → install → "Restart now"; the new version reports after restart |
| App already current | No prompt, no visible activity (silent check only) |
| Offline / GitHub unreachable | No prompt, no dialog; the game plays normally |
| Download interrupted or asset 404 | "Update failed" in the modal with retry; running build untouched |
| `Later` | Modal closes; that version stays quiet next launch; the next version prompts again |
| Invalid signature (hand-edited asset or another key) | Install refused, "Update failed", running build untouched |
| Draft or prerelease | Not offered (`releases/latest` excludes both) |
| Linux `.deb` install | In-app install fails cleanly; the updater targets the AppImage, so download the new `.deb` manually |

The Linux in-app path replaces the **AppImage**. A `.deb` install cannot be
replaced in place by the updater; the failure is non-fatal and surfaced in the
modal.

## Validation and rollout gates

Local validation passed frontend lint/typechecking/build, Rust formatting/checks,
locked release packaging, desktop-entry validation, and package checksums. Focused
suites passed: 78 notification/SSE/desktop frontend tests, 64 auth/profile/desktop
tests, 78 backend bridge/notification/lifecycle/architecture tests, and 25 CORS/
deployment tests. Counts overlap between suites. Packaging produced a 37 MiB Debian
package and 112 MiB AppImage. The AppImage launched directly on Bazzite with NVIDIA
EGL; window/icon, tray actions, saved state, and launcher startup were checked.
A real worker notification reached authenticated API SSE, and a hidden-window OS
alert was visually confirmed against the local backend.

Production preflights rejected desktop origins on 2026-11-12. Both backend defaults
and the k3s manifest now preserve the website origin and allow `tauri://localhost`,
`http://tauri.localhost`, and `https://tauri.localhost`; that manifest still needs
rollout. Explicit environment overrides replace defaults. HTTP CORS covers SSE,
not WebSocket handshakes.
These origins are not an application identity: other local Tauri apps can claim
them. Preserve Bearer authentication and cookie restrictions when adding OAuth.

Before release, verify packaged production password login/refresh/sign-out/expiry,
vault/media/chat/SSE/reconnect, the updated notification icon, external links,
and Debian installation. Confirm actual media hosts against CSP. Production has
not been changed as part of this PR. OAuth return handling and other platforms
remain follow-up work.
Desktop CSP permits the Iconify API for named icons. A no-tray-host regression was
reproduced and verified after the fix using Xvfb/Openbox and an isolated D-Bus session.
