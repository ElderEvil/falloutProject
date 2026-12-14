# Dweller rig reference sheets

Source art for [#1857](https://github.com/ElderEvil/falloutProject/issues/1857) — a walking dweller rigged from
layered parts.

**These are build inputs, not runtime assets.** Nothing in the app loads this folder, and it is deliberately kept
out of `frontend/public/` so it never reaches the deployed bundle. Sliced layers, anchors and the rig manifest
belong in `frontend/public/assets/dweller-rig/` once they exist.

## Inventory

| File | Source name | Pixels | Size | Contents |
| --- | --- | --- | --- | --- |
| `male-outfits.webp` | `Mobile - Fallout Shelter - Items - Male Outfits.png` | 2761×4552 | 2.2 MB | every male outfit exploded into parts: torso, sleeves, legs, boots, head |
| `female-outfits.webp` | `Mobile - Fallout Shelter - Items - Female Outfits.png` | 2561×4209 | 1.7 MB | the same for female bodies |
| `outfit-accessories.webp` | `Mobile - Fallout Shelter - Items - Outfit Accessories.png` | 2164×1860 | 1.0 MB | hair styles, hats/helmets/masks, gloves and bare hands |
| `weapons-and-items.webp` | `Mobile - Fallout Shelter - Items - Weapons and Items.png` | 1776×1740 | 0.8 MB | side-view weapon art plus consumables |
| `weapon-icons.webp` | `Mobile - Fallout Shelter - Items - Weapon Icons.png` | 1898×1034 | 0.6 MB | small weapon icons |
| `junk-items.webp` | `Mobile - Fallout Shelter - Items - Junk Items.png` | 944×1024 | 0.5 MB | junk icons |

## Why they matter

Each outfit is drawn **once**, standing, and decomposed into body-part layers. The set contains no second pose, so
a walk cycle cannot be cropped out of it — the walk has to be rigged from the parts or generated. That is the
experiment described in #1857, along with the acceptance criteria and the surfaces it would plug into.

## Provenance

- Originals: `/var/home/elder/Downloads/fallout-asset-batch/Item/` (maintainer's machine, not in git).
- Conversion: Pillow → WebP **lossless**, `method=6`, alpha preserved. This matches the treatment already used for
  the official Vault Boy sheets in `frontend/public/assets/vault-boy/`, which are also lossless WebP.
- Source SHA-256, so a re-rip can be checked:

  ```
  af363a80dd9caf5704910caee7bb0a2bd46b04995dcad39774deb107113710c2  Female Outfits.png
  db2cdef0a4b9bb694072564c4b6f175651fe940efb4e0c515912ed9332e42830  Junk Items.png
  6512282686049253ee024121f0d6f8e329064a3e65cfa0c732f392f0e8b8a875  Male Outfits.png
  a21934bedb21372637a6dc049024161db2ce8dc585c2118a13900af7394c75ac  Outfit Accessories.png
  e5cdc8bde859c0b22e4b40b0862d7dcce5c0e180898cd8a826807c72c0a2133a  Weapon Icons.png
  5e1673111962eefef52f85f7941a222cf3429be5ba70afa9f712a8e75fa4cffe  Weapons and Items.png
  ```

## Licensing

Official mobile game art. The repository already ships the Vault Boy animation sheets the same way, with no
licence header. This copy stays in `docs/` as reference material; promoting any of it to shipped runtime art is a
separate, explicit decision to make in the PR that needs it — not something to do silently here.
