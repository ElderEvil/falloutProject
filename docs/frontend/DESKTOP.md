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
Existing frontend CI owns lint, typechecking, and unit tests. Desktop CI has
read-only permissions and does not publish releases, change versions, or use
signing/deployment secrets. Artifacts are unsigned test packages.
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
not been changed as part of this PR. OAuth return handling, signed updates,
release publishing, and other platforms remain follow-up work.
Desktop CSP permits the Iconify API for named icons. A no-tray-host regression was
reproduced and verified after the fix using Xvfb/Openbox and an isolated D-Bus session.
