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

## Visual references for the next study

Use the existing cast as the style guide. Compare the same character height from crown
to sole, since transparent padding varies by asset.

| Reference | What to carry forward |
| --- | --- |
| [Butch](../../../backend/app/static/legendary_dweller_images/FOS_Dw_Butch.png) and [Augustus](../../../backend/app/static/legendary_dweller_images/FOS_Dw_Augustus_Autumn.png) | The rounder end of the range. A large head rests close to the shoulders. Sleeves, trouser legs and hands have soft, continuous curves. |
| [Brick](../../../backend/app/static/raider_images/variants/brick.webp) and [Jinx](../../../backend/app/static/raider_images/variants/jinx.webp) | The more anatomical end. Elbows and knees have clearer bends. Straps, patches and plates follow the body. Small solid eyes, expressive brows and compact mouths keep the faces in the same family. |
| [Salvage crew](walk.gif) | Motion reference only. The long neck, sculpted jaw, detailed eyes and cheek shading give the mechanic a different face even at thumbnail size. |

For a first comparison, keep the mechanic's outfit, colors and pose constant. Draw two
versions of the same original worker, one with the rounded dweller silhouette and one
with the more articulated raider proportions. Keep the same simple facial features on
both. Let the collar meet the head, soften the shoulders and give the hands a relaxed
curve. Preserve the jacket seams, belt and pockets. Compare both at room size before
choosing the balance for the rig.
