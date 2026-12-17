# Salvage crew walk study

![Mechanic walking in place](walk.gif)

This is an independent art sample for [#1857](https://github.com/ElderEvil/falloutProject/issues/1857).
The six sheets were generated from text prompts with OpenAI image generation, without using the
extracted mobile artwork in PR #1858. WebP uses lossy color and lossless alpha. These files are
development references outside the deployed app.

Serve this directory with `python3 -m http.server 8058 --bind 127.0.0.1` and open
[the walk preview](http://127.0.0.1:8058/walk.html). Choose a body and outfit, or drag the
slider to pause and step through the 24 poses. Reduced motion starts paused.

Each top-level key in `manifest.json` names a file in `sheets/` without its WebP extension.
Each region is `[x, y, width, height]` in pixels from the top left. The names are local to
this study. They have no inventory ID mapping.

The loop uses a 150 × 300 logical canvas at 2× resolution. Each outfit supplies one torso,
arm, leg and boot. The far limbs reuse shaded copies. The trousers overlap at the knee,
so a crease can still show during flexion. Each arm swings as a single piece.
The preview uses two of the four heads. Weapons, other accessories and junk are sheet
samples only. There is no equipment integration or idle animation.
