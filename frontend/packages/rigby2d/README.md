# @fallout/rigby2d

Private pnpm workspace package for the Fallout frontend. Vite consumes the source directly.
Run `pnpm install --frozen-lockfile` from `frontend/`. No separate build or registry is required.

## Choosing an entry point

| Import                       | Use                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `@fallout/rigby2d`           | Pose, skeleton I/O, atlas parsing and WebGL. The [vendored runtime](runtime/README.md) has its own version and licenses. |
| `@fallout/rigby2d/renderer`  | `animateRig`, clip fallback, shared WebGL stage, contact timing and playback types                                       |
| `@fallout/rigby2d/dwellers`  | Assembled bodies, equipment, atlas pages and skeleton construction                                                       |
| `@fallout/rigby2d/cast`      | Legendary cast and robot tools                                                                                           |
| `@fallout/rigby2d/motion`    | Source clips, durations, controller states and attack timing                                                             |
| `@fallout/rigby2d/tools`     | Work-tool anchors, grip metadata, clip assignments and slot attachment helpers                                           |
| `@fallout/rigby2d/weapons`   | Weapon families, grip metadata and selection helpers                                                                     |
| `@fallout/rigby2d/pets`      | Pet rigs, species, coats and clips                                                                                       |
| `@fallout/rigby2d/pet-looks` | Small JSON lookup for breed and companion aliases                                                                        |

Keep the package independent of Vue, Pinia, API schemas and frontend aliases. The
[app adapter](../../src/modules/dwellers/models/vaultRenderer.ts) resolves game names and raider
loadouts. It supplies a skeleton, atlas pages, reference height, sex and a playback state callback.
Call the disposer returned by `animateRig` when the actor unmounts. The last subscriber releases
the shared GPU resources. Keep static art visible until the readiness callback reports success.

`VaultActor.vue` dynamically imports the adapter. Keep general gameplay imports lightweight by
using `/weapons`, `/pet-looks` and type-only imports. The production renderer still loads the full
motion banks together. Selecting live clips limits skeleton construction, not the download size.

## Assets and verification

The checked-in assets support both production and the motion lab. For provenance, extraction
requirements and lab controls see the [asset guide](assets/rigby/README.md). Run generators from
the repository root with the local source bundle. They are unnecessary for normal builds.

| Generator                                                                               | Default output under this package                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [build_dweller_assets.py](../../../scripts/build_dweller_assets.py)                     | `assets/rigby/characters.{json,webp}`, outfits, faces, masks, tools |
| [extract_tool_metadata.py](../../../scripts/extract_tool_metadata.py)                   | `assets/rigby/toolMetadata.json`                                    |
| [extract_fallout_dweller_motion.py](../../../scripts/extract_fallout_dweller_motion.py) | `assets/legendary/{avatarMotion,clips,controllers}.json`            |
| [extract_pet_motion.py](../../../scripts/extract_pet_motion.py)                         | `assets/pets/{pets.json,pets.webp,petLooks.json}`                   |

Run these checks from `frontend/` with Chromium installed for Playwright.

```sh
pnpm run typecheck
pnpm run lint
pnpm run test:run tests/unit/modules/dwellers/dev tests/unit/modules/combat tests/unit/modules/pets
PW_SKIP_BACKEND=1 pnpm exec playwright test --project=chromium tests/e2e/{rigby-study,living-vault,arena-ring,combat-playback}.spec.ts
pnpm run build
node scripts/check-bundle-budget.mjs
```
