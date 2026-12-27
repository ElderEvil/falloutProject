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
- Check `lint.json`, `variables.json` and `tree.json` for issues and layer IDs.
  Lint errors, missing Fallout colors or mismatched saved color values fail review.
  The check compares existing variables. Inspect unbound paints manually.
- Keep `board.jsx` as the editable OpenPencil source for a chosen revision.
  It preserves the saved palette. Rebuild it with the same CLI and fonts.

```sh
node scripts/openpencil/run.mjs build local/pencil/review/board.jsx local/pencil/rebuilt.fig
```

## Hand off to Vue

Share the reviewed image and design JSX with the implementation PR. Use the
[style guide](../../docs/frontend/STYLEGUIDE.md) and the existing dialog and
button components. Verify the implemented states in Playwright, including
keyboard operation, draft preservation on retry and a signed-out mobile visit.
Design lint cannot verify these behaviors.

## Smoke test

Run `node --test scripts/openpencil/pipeline.test.mjs` with the CLI installed.
It builds the sample, checks overwrite protection and the retry region, then
rebuilds the exported JSX and compares the PNG files on the same machine.
