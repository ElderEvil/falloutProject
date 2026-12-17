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

## Proposed direction for the next study

Keep the salvage crew as a motion reference. For visual comparison, use the project's
[default human portraits](../../../backend/app/static/dweller_images/base/) at 150 × 300.
Aim for the cheerful simplicity of a 1950s civil defense cartoon. The joke is that the
worker looks delighted to be repairing a failing underground generator.

- **Silhouette** — About four heads tall, including hair. Round cheeks, a narrow neck,
  soft shoulders, tapered limbs, small hands and rounded boots. Keep the torso readable
  when the near arm crosses it.
- **Face** — Two oval eyes, short curved brows, a tiny nose and one clear smile. Draw
  hair as a single shape with one or two interior lines. Vary faces and hair across the crew.
- **Ink and color** — At 150 × 300, aim for a 2 px near-black outer line and finer interior
  marks. Use flat fills and at most one hard-edged shadow per material. Skip gradients,
  grain, scratches, individual laces and metallic reflections.
- **Equipment** — Start with workwear blue, warm yellow trim and brown boots. Give each
  job one oversized visual cue, such as an electrician's insulated gloves. Use rounded
  enamel housings, analog dials and simple switches for tools. Keep designs original.
- **Rig** — Draw upper and lower limbs separately with rounded overlap at the joints.
  Hide internal outlines at the pivot. Separate the hand from the sleeve for equipment swaps.

### First visual test

Draw one original electrician in a relaxed right-facing three-quarter stance with dark
cropped curls, a blue coverall, a yellow shoulder panel and ochre gloves. Compare the
still at 150 × 300 and 75 × 150 beside the default portraits on a room background.
Check whether the smile, job and direction read at both sizes. If the boots or gloves
draw attention before the face, simplify them. Settle the still before drawing more sheets.
