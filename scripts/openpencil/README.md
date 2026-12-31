# OpenPencil design workflow

Use this pilot to explore a UI change before editing Vue. The sample adapts
[BugReporter.vue](../../frontend/src/modules/profile/components/BugReporter.vue).
It proposes a fixed action width and room for a retry message. The running app is unchanged.

## Build a first draft

Run from the repository root with Node 22+, the OpenPencil CLI (tested with 0.19.0)
and Liberation Mono installed. The desktop editor is optional. Check the CLI with
`openpencil --version`. Only build trusted files because scene modules execute JavaScript.

```sh
node scripts/openpencil/run.mjs build scripts/openpencil/bug-report.mjs local/pencil/report.fig
```

Open the resulting file in OpenPencil. Edit a copy and save it, for example as
`local/pencil/draft.fig`. The build command refuses to overwrite an existing file.
Generated files under `local/` are ignored by Git.

For another screen, copy the sample module. Export a list of CSS color names as
`tokens` and a single OpenPencil frame as the default JSX string. Reference each
variable by its camelCase name, e.g. `color={ui.themePrimary}` for `theme-primary`.
Build reads six-digit hex colors and theme fallbacks from
[tailwind.css](../../frontend/src/assets/tailwind.css). The sample uses the default
green theme and Liberation Mono as the local Courier New substitute.

## Reuse the controls

Build and inspect the component library independently of the original pilot.

```sh
node scripts/openpencil/run.mjs build scripts/openpencil/controls.mjs local/pencil/controls.fig
node scripts/openpencil/run.mjs review local/pencil/controls.fig local/pencil/controls-review
```

Open a copy of `controls.fig` in OpenPencil. The top row contains the color swatches.
The library below it contains two component sets and the main dialog. Edit its title
once and check both instances under Screens. Duplicate an instance to try a new state.

| Layer | Vue source | Editable properties |
|---|---|---|
| Button | [Button.vue](../../frontend/src/core/components/ui/button/Button.vue) and [variants](../../frontend/src/core/components/ui/button/index.ts) | State and Caption. Default, Focus, Disabled, Error, Outline and Ghost |
| Text area | [BugReporter.vue](../../frontend/src/modules/profile/components/BugReporter.vue) native textarea | State and Value. Default, Focus, Disabled and Error |
| Report dialog | [DialogContent.vue](../../frontend/src/core/components/ui/dialog/DialogContent.vue) and BugReporter.vue | Count, Message and nested DescriptionField and Submit controls |

The master shows an empty draft. The 1280×720 example shows a focused draft.
The 390×720 example keeps the same draft on retry. Verify that the feedback fits
above the actions. The retry color, fixed button widths, reserved message space
and static focus and error indicators are design proposals. The counter is a
fixture, so update Count when changing Value. The master uses the smaller text
measure for both widths because OpenPencil 0.19 can retain master text widths
when an instance is resized.

The library binds 13 colors and 12 numeric variables from the frontend CSS.
Spacing, font sizes and radii use the 16 px root conversion for rem values.
Keep the native .fig as the editable handoff. OpenPencil 0.19 can export a dialog
instance with nested overrides as a plain frame in JSX, losing the master link.

## Compose a room

The combined library includes the controls above. It also needs ImageMagick 7
(`magick`) to convert the repo's WebP backdrop to PNG for OpenPencil 0.19.
The build embeds the backdrop and both mechanics in the .fig. Once built, the
file can be edited offline without the repo.

```sh
node scripts/openpencil/run.mjs build scripts/openpencil/rooms.mjs local/pencil/fallout-library.fig
node scripts/openpencil/run.mjs review local/pencil/fallout-library.fig local/pencil/room-review
```

In the layers panel, expand **Room controls** below **Fallout controls**.
Duplicate a Generator instance under Staffed or Empty. Use the main Room panel
to change the layout everywhere. The same master supplies the 816 px and 358 px
panels in the 1280×720 and 390×720 examples.

| Layer | Vue reference | How to edit |
|---|---|---|
| Resource bar | [ResourceBar.vue](../../frontend/src/modules/vault/components/shell/ResourceBar.vue) | Select a Level variant. The fixtures use 4%, 16%, 40% and 80% to show the four Vue bands. |
| Dweller status | [DwellerStateChip.vue](../../frontend/src/modules/dwellers/components/DwellerStateChip.vue) | Choose Working, Idle, Training or Injured. Each has an icon and label. |
| Room view | [ProductionStats.vue](../../frontend/src/modules/rooms/components/ProductionStats.vue) and [RoomCrew.vue](../../frontend/src/modules/rooms/components/RoomCrew.vue) | Set Body → View to Empty, Work or Crew. Verify the long name wraps before the status and remove control. |
| Room panel | [RoomDetailModal.vue](../../frontend/src/modules/rooms/components/RoomDetailModal.vue) | Set Occupied for the mechanic layers, update Facts and set Primary → Caption to match the selected view. |

These are static fixtures. The count, action and scene occupancy are independent
properties. The designs move amounts beside the bars for contrast, keep the power
meter visible on mobile, abbreviate Upgrade and use a simplified crew list. The
bottom actions stay at the same height in all four examples. Verify scrolling,
animation, resource trends and action behavior in Vue.

To embed other local art, export an `images` object from a trusted scene module
mapping unique layer names to PNG or WebP file URLs. The build applies the
matching image to every layer of that name. Keep names distinct from unrelated
layers and use a separate layer for each independently editable asset.

## Compose the vault radio

`radio.mjs` covers [RadioNewsWidget.vue](../../frontend/src/modules/radio-news/components/RadioNewsWidget.vue)
and the bar in [GameControlPanel.vue](../../frontend/src/modules/vault/components/shell/GameControlPanel.vue).
Edit a **Radio card** state (New, On air, Transcript or Text only) and check the Desktop and Mobile screens.

```sh
node scripts/openpencil/run.mjs build scripts/openpencil/radio.mjs local/pencil/radio.fig
```

## Review a saved design

Choose a fresh output folder each time. Replace report.fig with the edited copy
to review manual changes. No editor connection is needed.

```sh
node scripts/openpencil/run.mjs review local/pencil/report.fig local/pencil/review \
  '01 Ready to send/Dialog' '02 Connection lost/Dialog'
```

Omit both layer paths for a review without a pixel comparison. Paths start below
the board and match one or two levels of unique names. The pilot expects one
page with one top-level board.

- Inspect `board.png` at actual size and check the narrow frame for wrapping.
- Inspect `changes.png` and `changes.json`. For this example only the feedback
  and action area should change. A size mismatch fails the comparison.
- Check `lint.json`, `variables.json`, `bindings.json` and `tree.json` for issues and layer IDs.
  Review fails on lint errors, missing instance masters, absence of Fallout colors
  or drift in saved Fallout tokens. New module builds record required token names
  on the board so review also catches deleted variables. Check older files and JSX
  imports manually for missing tokens. The binding audit lists unbound solid fills
  and strokes, including mixed text ranges.
- For the original pilot, use `board.jsx` as editable OpenPencil source.
  It preserves the saved palette. Rebuild it with the same CLI and fonts.

```sh
node scripts/openpencil/run.mjs build local/pencil/review/board.jsx local/pencil/rebuilt.fig
```

## Compare the saved report dialog with Vue

Use a reviewed copy of the controls or combined library. The original two-frame
pilot has a different layer structure. Keep the Desktop and Mobile frames under
`Fallout controls / Screens`, with a nonempty draft in each Dialog. Use fixture
text only. The screenshots and HTML include the draft.

Run from the repository root with port 5173 free so Playwright starts this
checkout's Vite server. The browser uses a mocked player session and API.
No backend, credentials or real report submission are needed.

```sh
(cd frontend && pnpm install --frozen-lockfile && pnpm exec playwright install --only-shell chromium)
node scripts/openpencil/compare.mjs local/pencil/controls.fig local/pencil/comparison
```

Open `local/pencil/comparison/index.html` offline. Drag each slider or use
the arrow keys. Home shows Vue and End shows OpenPencil. Compare the measured
dialog sizes beside the sliders. The folder also contains four full-resolution
PNGs and the Vue dialog bounds. Choose a new folder for each run.

| State | What to compare |
|---|---|
| Desktop draft, 1280 × 720 | The design keeps the narrow master text measure and reserves space for feedback. Vue wraps across the available width and adds feedback only on failure. Check focus and the action row. |
| Mobile retry, 390 × 720 | The design uses a short paste hint and a fixed red Try again button. Vue wraps the longer hint, displays the mocked server error and keeps the green Send report label. Check that the draft and both actions stay visible. |

The comparison reads each draft directly from the saved file. The report
shows the design on a plain surface and Vue over the blurred profile. Review
these differences visually. The browser tests enforce keyboard submission,
draft retention, viewport fit and Escape dismissal independently of pixel changes.

To run the full [reporter spec](../../frontend/tests/e2e/bug-reports.spec.ts)
including anonymous retry and screenshot attachments, use
`cd frontend && PW_SKIP_BACKEND=1 pnpm exec playwright test tests/e2e/bug-reports.spec.ts --project=chromium`.

## Hand off to Vue

Share the reviewed image and native design file with the implementation PR. Use the
[style guide](../../docs/frontend/STYLEGUIDE.md) and the existing dialog and
button components. Verify the implemented states in Playwright, including
keyboard operation, draft preservation on retry and a signed-out mobile visit.
Design lint cannot verify these behaviors.

## Smoke test

Run `node --test scripts/openpencil/pipeline.test.mjs` with the CLI installed.
It builds the sample, checks overwrite protection and the retry region, then
rebuilds the exported JSX and compares the PNG files on the same machine.
The combined library test saves edits to the dialog and room masters in a new
.fig. It verifies all six instances, overrides, text bounds, embedded artwork,
footer position, paint bindings and the unchanged saved file after review.
