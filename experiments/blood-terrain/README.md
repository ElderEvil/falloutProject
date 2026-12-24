# Blood terrain erosion experiment

`main.blood` ports `_hydraulic_erosion` from `backend/app/services/map/blueprint_terrain.py` to
[Blood](https://github.com/anomalyco/blood) 0.0.19 (pre-alpha). `bridge.py` runs the real map
generator with that step swapped out and compares every field of the result. The backend does not use it.

```sh
blood=~/.blood/toolchains/v0.0.19/blood
$blood build -o build/erosion-blood
clang -O2 -march=x86-64-v3 -ffp-contract=off reference/erosion.c -lm -o build/erosion-c
$blood test --engine vm
python3.14 bridge.py
```

Plain `blood test` failed to link here (Homebrew Clang 23 with GNU ld 2.47), hence `--engine vm`.

## Result (2026-12-23, Ryzen 7 5800X, 384x384 map)

| Erosion step | Time | Output |
|---|---|---|
| Python 3.14 | 8.5 s (one run) | reference |
| Blood, separate process | 0.197 s (median of 20) | bit-identical |
| C, separate process | 0.195 s (median of 20) | bit-identical |
| Numba 0.68, in process | 0.160 s (median of 10), 1.2 s first call | speed only: its random stream differs |

Whole map: 16.3 s in Python, 7.8 s with Blood erosion (one run each). The erosion step also matched
on four other seeds.
