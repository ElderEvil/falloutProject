# Creature artwork

Original Fallout Shelter sprite sheets were downloaded manually from The Spriters Resource:

- Deathclaw, Feral Ghoul, Mole Rat, Radscorpion and Radroach: [Fallout Shelter creature sheets](https://www.spriters-resource.com/mobile/falloutshelter/)
- [Eyebot](https://www.spriters-resource.com/mobile/falloutshelter/asset/218201/)
- [Protectron](https://www.spriters-resource.com/mobile/falloutshelter/asset/218200/)
- [Mr. Handy](https://www.spriters-resource.com/mobile/falloutshelter/asset/208044/)

The original sheets are retained as PNGs in this directory. The assembled previews in
`assembled/` are AI-assisted reconstructions produced with OpenAI's built-in imagegen
tool and encoded as WebP at quality 90 with alpha preserved. Exact generation and
correction prompts are recorded in `assembled/generation-prompts.json`.

`originals/mr-handy.webp` is the original Fallout Shelter Mr. Handy full-body sprite
(transparent), trimmed, padded and encoded as WebP at quality 90. The arena uses it
directly instead of the AI reconstruction.

Fallout Shelter artwork belongs to its original rights holders; reconstruction does
not turn these assets into original game artwork or grant an independent license.

The current arena roster uses Training Eyebot and Training Mr. Handy. Protectron remains
an experimental gallery preview; its head/neck assembly still needs visual approval.
`parts/protectron-head-clockwise90.webp` is the isolated head-rotation preview for that work.

The Protectron head reference was taken from [Bethesda's October 2022 update screenshot](https://fallout.bethesda.net/en-EU/news/all-new-content-arrives-in-fallout-shelter-today).

## Creature concepts

The assembled Yao Guai, Brahmin, Mirelurk, Bloatfly, Radstag and Night Stalker are
generated artwork, using the assembled Deathclaw and Mole Rat as style references.
They are not extracted game sprites. `assembled/yao-guai.webp` is the selected second,
less furry version. Generation used the built-in imagegen tool, which does not
expose a model selector, followed by WebP encoding at quality 90 with alpha preserved.
Prompts for the four additional creatures and the Yao Guai revision are recorded in
`assembled/concept-prompts.json`.

## Glowing variants

`assembled/glowing-ghoul.webp` and `assembled/glowing-radroach.webp` are not separate
generations: each is the assembled base sprite with an emission pass applied, so the
enemy keeps its original silhouette and reads as the same monster after a bad decade in
the Glow. The pass mirrors the in-game Glowing One, which is luminous all over rather
than merely tinted: luminance is remapped to a green ramp (deep shadow green through
vivid emission green to a pale hot core) with the original black outlines preserved, a
tight rim glow and a wide soft bloom are composited behind the sprite from blurred
alpha, and glowing points are painted into the eyes. Alpha preserved, WebP quality 90.

The pass is `backend/scripts/make_glowing_creature_art.py` (Pillow only). Run it after a
base sprite changes rather than hand-painting the glow; eye positions live in the
`EYES` table and need re-measuring if a sprite is replaced. Note `glowing-ghoul` does
not prefix its source name: the derived file for the feral ghoul is named for the enemy
key, which `OUTPUT_STEMS` records.

The feral ghoul sprite already carries its own shading, so it needs none. The radroach
art is almost flat, so it gets the `SHADING` blend: a bottom-heavy blend toward the
shadow green plus a dark band just inside the silhouette, which is how the in-game
glowing radroach separates its plates from the glow. It approximates that sprite rather
than matching it — the reference is a hand-painted render with shadow shapes this pass
cannot invent from flat line art.

## Raider

Raider artwork has its own directory: see [`../raider_images/SOURCES.md`](../raider_images/SOURCES.md).
The six persona variants, their default and action poses, prompts and reference are recorded there.
