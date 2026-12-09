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
orientation attribute and the immersive-mode code if the project is reinitialized.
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

## Known gaps

- **Dev loop**: `tauri.conf.json` uses `devUrl: http://127.0.0.1:5173` and
  `desktop:serve` binds 127.0.0.1. A phone needs a LAN-reachable dev server and a
  mobile `beforeDevCommand`/`devUrl` override.
- **Notifications**: Tauri's notification plugin delivers locally and only while the
  process lives. The bell's SSE stream will not survive Android backgrounding; real
  push needs FCM plus a backend sender.
- **Voice chat**: `getUserMedia`/`MediaRecorder` need `RECORD_AUDIO` and a native
  permission handler in `WryActivity`; not wired yet.
- **UI**: portrait is still locked out, and depth screens (quests, objectives) leave
  large empty columns at this width. Touch-sized targets are already in place.
- **OAuth**: still hidden on desktop and would need an App Links/deep-link return flow.
- **Release**: no signing keystore, AAB, or Android CI job yet.
