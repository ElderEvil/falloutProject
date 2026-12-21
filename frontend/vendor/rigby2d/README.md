# Rigby2D runtime

`src/core` and `src/webgl` from https://github.com/jaisurya-dev-art/rigby2d,
tag `v0.3.0`, commit `6778d30a5337bb35e88c658d67292fc982599b05`.
Only reachable modules are included. Unused constants and an unused parameter binding were removed. Repository lint/format and final-newline normalization have been applied to the vendored JavaScript.

MIT OR Apache-2.0; both upstream licenses are included. No upstream demo artwork is included.

Only the development motion and vault labs use this runtime. Production builds exclude it.
`index.d.ts` describes the API surface used by both views.
