# PyO3 terrain kernels experiment

`src/lib.rs` ports the hot loops of `backend/app/services/map/blueprint_terrain.py` to Rust: the
base height field (region masks, blending, noise), blur, erosion, depression filling and A*.
`compare.py` swaps them into the real generator and compares every field of the world with the
pure-Python result. The backend does not use it.

Needs a Rust toolchain. From the repository root:

```sh
uv run --no-project --python 3.14 --with ./experiments/terrain-pyo3 \
    python experiments/terrain-pyo3/compare.py --runs 3
```

## Result (2026-12-23, Ryzen 7 5800X, 384x384 map, median of 3)

| Generator | Whole map | Output |
|---|---|---|
| Python 3.14 | 15.6 s | reference |
| PyO3 kernels | 2.1 s (7.3x) | identical |

Six other seeds also matched. The remaining 2.1 s is mostly Python: placement scoring, climate and
road planning.
