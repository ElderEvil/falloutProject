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

## Paired mechanic study

![Two mechanics walking](crew.gif)

Run `pnpm exec vp dev` from `frontend/` and open [Dweller studio](http://localhost:5173/dev/dweller-studio).
The development route replaces the standalone crew page. It loads the [studio assets](../../../frontend/src/modules/dwellers/dev/assets/) without a backend or login.

- [Existing](http://localhost:5173/dev/dweller-studio?art=original) clips heads, torsos, arms and boots from the in-game Butch and Amata portraits. The rig draws the trousers. The source files stay unchanged.
- [Existing heads](http://localhost:5173/dev/dweller-studio?art=mixed) uses the same heads on the new bodies. Both uniforms work here.
- [Generated](http://localhost:5173/dev/dweller-studio?camera=face&expression=talk) enables the expression controls. The original portraits have fixed expressions.

With Existing and Walk selected, use **Compare source portrait** to pause on frame 6 and switch between the original image and its animated pose. The cut paths in [portraitRig.ts](../../../frontend/src/modules/dwellers/dev/portraitRig.ts) are fitted to this pair. The head, neck and torso stay together. A round hip joint sits behind the moving thighs, and the front and rear boots use separate cuts. Check the neck, shoulders and boots when adapting other silhouettes. The URL preserves the art, camera, outfit, expression and motion.

The preview shares one 32-frame clock across both rigs. Drag to pause and scrub.
Reduced motion starts paused. The GIF samples every other pose.

The [male](male-mechanic.png) and [female](female-mechanic.png) portraits are transparent
300 × 600 renders on the 150 × 300 logical grid. Both part sheets were generated using
the fitted mechanic study as reference. Each contains a head, torso, arm, thigh, shin
and boot. The preview clips the jacket at the belt and draws the trousers from waist to ankle
with curves that share a tangent at the knee. The thigh and shin sprites remain unused.
The arm swings as one piece and far limbs reuse shaded copies.

The studio browser test compares the existing-art silhouette at frame 6 to each source
portrait scaled from 150 × 300 to 300 × 600. It measures intersection over union of pixels with alpha above
127 for the whole body and separately around the lifted and supporting boots.
Other frames check the reach and occlusion of the far hand, knee shape, waist seam,
boot sole and upper-body tilt. Both shoulder layers rotate around the belt so the
feet keep their contact points.

### Reusing the rig

The default blue jumpsuit uses a color filter on the fabric and matching colors on
the procedural trousers. The female blue suit has a curved canvas torso and belt.
Select Mechanic to see the original teal and orange.
Both palettes use the same source sheets.

Each head supplies eye and mouth positions in sheet pixels, a skin color and an
optional fuller lip treatment. The shared face layer paints brows, eyelids and
mouth shapes in the head's local coordinates. Talking cycles the mouth opening
without audio synchronization. Idle adds a blink and breathing motion. For future
heads, leave the expression features on a separate layer to avoid painting over
baked-in details, especially on patterned skin or faces with facial hair.

Walk (960 ms), idle (2880 ms) and run (640 ms) drive the same joints. The run
shortens ground contact and adds a flight phase. A new motion can reuse the pose
renderer by changing the timing, hip motion, arm swing and ankle targets.
