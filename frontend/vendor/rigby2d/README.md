# Rigby2D runtime

`src/core` and `src/webgl` from https://github.com/jaisurya-dev-art/rigby2d,
tag `v0.3.0`, commit `6778d30a5337bb35e88c658d67292fc982599b05`.
Only reachable modules are included. Unused constants and an unused parameter binding were removed. Repository lint/format and final-newline normalization have been applied to the vendored JavaScript.

MIT OR Apache-2.0; both upstream licenses are included. No upstream demo artwork is included.

Both the development motion and vault labs and production actors (through `frontend/src/modules/dwellers/models/vaultRenderer.ts`) use this runtime; lazy loading does not exclude it from production builds.
`index.d.ts` describes the API surface used by both views.
