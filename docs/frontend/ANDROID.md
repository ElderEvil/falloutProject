# Android (first attempt)

The Tauri v2 shell now has a generated Android project at
`frontend/src-tauri/gen/android`. A debug APK builds and launches on a real device.
This is an exploratory branch: mobile UX, background notifications, and the dev loop
are not settled yet.

## Verified state (2026-12-04)

- Device: Nothing A065, Android 16 (SDK 36), arm64-v8a, USB debugging.
- Toolchain: Tauri CLI 2.12.6, Gradle 9.6.1, JDK 21.0.13.1 (Temurin), Android SDK 37,
  Build-Tools 37.0.0, NDK 28.2.13676358, Rust 1.99.1.
- `pnpm tauri android build --debug --apk --target aarch64` succeeds; the APK installs
  and renders the login screen against the production API (`--mode desktop`).
- The activity is locked to `sensorLandscape` and rotates between landscape and reverse
  landscape; the generated `configChanges` already covers `orientation|screenSize`, so
  rotating does not recreate the activity.

The generated project targets `compileSdk`/`targetSdk` 37 and `minSdk` 24, and keeps
the `.debug` application-id suffix from `tauri.conf.json`.

## Local toolchain (no root)

The host had no Android SDK, `adb`, or `rustup`. A user-local install is enough:

```bash
# JDK 21 (the template's Gradle 9.6.1 rejects the host's Java 27)
mkdir -p ~/.local/share/jdk-21
curl -fsSL "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse?project=jdk" \
  | tar -xz --strip-components=1 -C ~/.local/share/jdk-21
export JAVA_HOME="$HOME/.local/share/jdk-21"

# Android command-line tools + packages
mkdir -p ~/Android/Sdk/cmdline-tools
curl -fsSL -o /tmp/cmdline-tools.zip \
  https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip
unzip -q /tmp/cmdline-tools.zip -d /tmp/cmdline-tools
mv /tmp/cmdline-tools/cmdline-tools ~/Android/Sdk/cmdline-tools/latest
export ANDROID_HOME="$HOME/Android/Sdk"
yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
  "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;28.2.13676358"

# Rust Android targets
curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.99.1 --no-modify-path
~/.cargo/bin/rustup target add aarch64-linux-android armv7-linux-androideabi \
  i686-linux-android x86_64-linux-android
```

Every Android command needs:

```bash
export JAVA_HOME="$HOME/.local/share/jdk-21"
export ANDROID_HOME="$HOME/Android/Sdk"
export NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
export PATH="$HOME/.cargo/bin:$ANDROID_HOME/platform-tools:$JAVA_HOME/bin:$PATH"
```

## Build and install

```bash
cd frontend
pnpm tauri android init          # only when gen/android is missing
pnpm tauri android build --debug --apk --target aarch64 --ci
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
adb shell am start -n tech.evillab.fallout.debug/tech.evillab.fallout.MainActivity
```

`gen/android` is a generated but committed project: `gen/android/.gitignore` keeps
build output, `local.properties`, and the `src/main/**/generated` Kotlin wrappers
out of git. Other files, including `MainActivity.kt`, are tracked and can be
rewritten by `android init`, so review the diff after regenerating.
`local.properties` is not written here; the SDK comes from `ANDROID_HOME`.

Landscape is set on `MainActivity` in
`app/src/main/AndroidManifest.xml`:

```xml
android:screenOrientation="sensorLandscape"
```

`android init` regenerates that manifest and `MainActivity.kt`; re-apply the
orientation attribute, the `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` declarations and
the immersive-mode code if the project is reinitialized.
Use `userLandscape` instead if the app should honour the user's rotation lock.

## Landscape layout pass (2026-12-04)

Verified on the same device after the first playthrough:

- Compact HUD below `lg`: resource metrics render as icon+value pills without the
  progress bars, population/happiness/caps use the same pill treatment, and the
  `Vaults` label is icon-only. (`NavBar.vue`, `ResourceBar.vue`,
  `PageHeaderMetric.vue`)
- Navigation keeps a compact 64px icon rail on short viewports; its toggle opens
  the labelled drawer over the content, and a themed scrollbar marks entries below
  the fold. Android hides the keyboard-shortcut badges. (`SidePanel.vue`)
- The game-control row collapses behind a summary dock (mode, game time, pause
  state) below `max-height: 620px`; tapping it expands Pause/Radio/Build.
  (`GameControlPanel.vue`)
- Android runs immersive full-screen: system bars are hidden on start and when
  focus returns; swiping from an edge reveals them transiently. (`MainActivity.kt`)
- The vault selection cards collapse to a denser record on short viewports: the
  marketing hero is hidden, a single vault spans the row, metrics drop their
  labels, resources stay on one line, and the card actions use the small button.
  (`HomeView.vue`)
- Drag-and-drop gets a touch fallback: tapping a dweller selects it, a sticky
  banner shows the move, tapping a room assigns or moves them, and the banner
  offers Unassign/Cancel. The wasteland dropzone exposes a send button while a
  dweller is selected. Desktop drag is unchanged. (`useDwellerTapMove`,
  `RoomGrid.vue`, `RoomDwellers.vue`, `UnassignedDwellers.vue`,
  `WastelandDropzone.vue`)
- Room detail keeps its scene as a compact 148px strip on short viewports and
  tightens the modal padding, so the management and stat sections stay reachable.
  (`RoomDetailModal.vue`, `RoomPreviewSection.vue`)
- The dweller bulk-action toolbar wraps instead of clipping its last buttons.
  (`DwellerBulkActions.vue`)
- The chat modal grows to `90vh`, and below `max-height: 620px` the transcript
  shrinks (`min-height: 0`) and its chrome tightens, so the composer stays on
  screen. (`DwellerChatModal.vue`, `DwellerChat.css`)
- The vault page reserves bottom space so the control dock no longer covers the
  last card or locked row. (`VaultView.vue`)
- `100dvh` replaces `100vh` in the shell and page heights, and the chat page
  subtracts `--chrome-height` so it fits under the fixed navbar.
- The collapsed dock has a unit regression guard that toggles it open and closed.

## Unassigned dwellers tray (2026-12-08)

Since 2026-12-25 the tray opens from the "waiting" badge at the vault entrance and closes when folded.

Verified on the same device after the landscape pass:

- Below `max-height: 620px` or with a coarse primary pointer the tray renders compact:
  196px cards with a 36px portrait, two rows in an 11rem scroller, and age and rarity
  badges kept while gender is dropped. (`UnassignedDwellers.vue`)
- Filters fold into the shared `DwellerFilterPanel` disclosure, so the tray ends about
  two rows down instead of a screen and a half.
- The hint reads "Tap a dweller, then a room to assign" on a coarse primary pointer; a
  short desktop window keeps the dense tray but keeps the drag copy and handle, because a
  mouse cannot tap-select. Selection shows a check instead of the drag handle on touch.
- The count badge shows the filtered count against the total (`1 / 23`) whenever a
  filter is narrowing the tray.
- Picking a dweller folds the tray to its summary and scrolls the room grid (and its
  "Moving …" banner) under the thumb, with `scroll-margin-top` clearing the navbar.
  Picks made inside a room keep their scroll position. (`RoomGrid.vue`)
- The collapsed game-control dock still floats over the bottom edge of the room grid;
  the tray no longer sits under it after a pick.

## Release builds and updates (2026-12-10)

There is no in-app updater on Android: `tauri-plugin-updater` is desktop-only (it is
registered behind `#[cfg(desktop)]`), so the phone cannot download and verify its own
build the way the desktop app does. The supported path is a signed APK published on the
GitHub release, installed and updated by [Obtainium](https://github.com/ImranR98/Obtainium),
which hands the download to Android's installer.

Android only replaces an installed app in place when the new APK has the **same
applicationId** and is signed by the **same key**. Both are therefore permanent
decisions:

- `applicationId` is `tech.evillab.fallout`; debug builds add `.debug`, so the first
  release APK installs beside the debug app rather than over it. It starts with a fresh
  login (vault data is server-side); the release install does not require removing the
  debug app first, and you can keep or remove it afterwards. That duplicate costs a
  launcher slot and is easy to confuse with the installed release, so remove the debug
  build once its branch is verified (`adb uninstall tech.evillab.fallout.debug`).
- The release key is one keystore, kept forever. Rotating it means every user must
  uninstall before updating.
- `versionCode` is derived by Tauri as `major*1_000_000 + minor*1_000 + patch` from
  `frontend/package.json`, and semantic-release bumps that on every release, so it
  increases without anyone remembering to.

### Display name

The launcher label and window title are **Fallout Project**, so the app no longer shares
a name with the Bethesda game installed beside it. Two places hold it:
`frontend/src-tauri/tauri.conf.json` (`productName`, and the window `title`) and the
Android project's `gen/android/app/src/main/res/values/strings.xml` (`app_name`,
`main_activity_title`), which is what the launcher actually renders. The name is
cosmetic; `applicationId`, the signing key and the release asset name
(`fallout-shelter-android-arm64.apk`) stay put, because Android's in-place upgrade,
Obtainium's tracked entry and every documented install command hang on them.

### App icon

`frontend/src-tauri/app-icon.png` is the 1024 source and the only file to edit; every
desktop and Android size is generated from it:

```bash
cd frontend
pnpm tauri icon src-tauri/app-icon.png -o /tmp/icons   # every size, including android/
```

The desktop set (`*.png`, `icon.icns`, `icon.ico`) goes to `src-tauri/icons/`, and
`/tmp/icons/android/mipmap-*/` mirrors
`src-tauri/gen/android/app/src/main/res/mipmap-*/`. Two rules the generator does not
enforce:

- **Keep the artwork centred in the canvas.** The Android launcher masks the foreground
  through a shape while the background stays put, so art drawn left of centre shows up as
  a gear pushed out of the circle — the source shipped 32 px off at 1024 for months.
- **`android/values/ic_launcher_background.xml` must stay `#000000`.** The CLI regenerates
  it as `#FFFFFF`; copying the whole `android/` tree over the project flips the adaptive
  background to white.

### One-time keystore setup

```bash
keytool -genkeypair -v -keystore upload-keystore.jks -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 upload-keystore.jks   # -> the ANDROID_KEY_BASE64 repository secret
```

Store `upload-keystore.jks` and the password off-repo. Add three repository secrets:
`ANDROID_KEY_BASE64`, `ANDROID_KEY_ALIAS` (`upload`), `ANDROID_KEY_PASSWORD`.

`gen/android/app/build.gradle.kts` reads `gen/android/keystore.properties` (gitignored)
and signs the `release` build when it exists. The build then stays unsigned — Android
refuses it, which is the correct failure for a keyless build. `android-ci.yml` writes
that file from the secrets, builds `arm64`, verifies the signature with `apksigner`, and
attaches `fallout-shelter-android-arm64.apk` plus `SHA256SUMS.android` to the release
that `release.yml` just published.

The APK is arm64-v8a only: every current phone is arm64, and each extra ABI is another
full Rust compile. Run the same job locally when needed (a local `keystore.properties`
in `gen/android/` signs it; without one Gradle leaves the APK unsigned):

```bash
cd frontend
pnpm tauri android build --apk --ci --target aarch64
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk
```

Verified on the Nothing A065 against this flow: the release build signs with the
configured key, reports `tech.evillab.fallout` / `versionCode 3092000` for 3.92.0,
re-installs over itself without an uninstall, and renders the login screen (release
minification included).

Release builds enable R8 (`optimization { enable = true }` in the template). If a
release APK behaves differently from a debug one — a blank webview or a dead IPC
bridge — suspect stripped classes before anything else. Because that risk only shows up
in a release build, a same-repository frontend PR labelled `android` runs the same job
and publishes nothing, the way `desktop` opts into packaging.

### Updating through Obtainium

1. Install Obtainium once, add `https://github.com/ElderEvil/falloutProject`, pick the
   architecture filter if asked, and allow "install unknown apps" for Obtainium.
2. Enable its background update check (and optionally automatic installs): it polls the
   latest release, downloads the APK asset, and installs it over the previous build.
3. The first release install sits beside the debug APK (`.debug` package) and needs a
   fresh login. Removing the debug app afterwards is optional; updates from then on are
   in place.

Verified on 2026-12-11: the tracked entry read `v3.101.0 Installed / Latest`, a
pull-to-refresh inside the app resolved `v3.101.0 → v3.102.4` within seconds, Play
Protect asked for a scan ("This app looks safe"), and the installed `base.apk` hashed to
the release's `SHA256SUMS.android` entry (`a6a93f91…684b`), signed by the certificate
Obtainium pins (`d7e233b2…022e`). The check runs on the app's own schedule or when it is
opened, so a fresh release can sit unnoticed until the list is refreshed.


- **Dev loop**: `tauri.conf.json` uses `devUrl: http://127.0.0.1:5173` and
  `desktop:serve` binds 127.0.0.1. A phone needs a LAN-reachable dev server and a
  mobile `beforeDevCommand`/`devUrl` override.
- **Notifications**: local notifications work through the Tauri notification plugin
  while the process lives. The app requests `POST_NOTIFICATIONS`, creates the
  `fallout_notifications` channel, and posts bell events when the app is hidden.
  Tapping a notification opens the app. There is still no push when the process is
  killed; that needs FCM plus a backend sender, and the bell's SSE stream does not
  survive Android backgrounding for long.
- **Voice chat**: the manifest declares both `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`;
  Chromium captures nothing unless both are granted ("Requires MODIFY_AUDIO_SETTINGS and
  RECORD_AUDIO. No audio device will be available for recording"). The generated
  `RustWebChromeClient` requests them when the webview asks for audio capture, and
  `android init` restores neither declaration — they are on the re-apply list above.
- **UI**: portrait is still locked out, and depth screens (quests, objectives) leave
  large empty columns at this width. Touch-sized targets are already in place.
- **OAuth**: still hidden on desktop and would need an App Links/deep-link return flow.
- **Release**: signed arm64 APK on each GitHub release (`android-ci.yml`), updated on
  device through Obtainium. No AAB or Play listing; nothing here is store-shaped.
