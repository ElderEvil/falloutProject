//! Native twins of the hot loops in `backend/app/services/map/blueprint_terrain.py`.
//!
//! Every function reproduces the Python arithmetic exactly, operation order included, so a seed
//! yields the same world. Each one copies its inputs and then releases the GIL.

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

/// CPython's `random.Random` (MT19937), resumed from `getstate()`.
struct Mt {
    state: Vec<u32>,
    pos: usize,
}

impl Mt {
    fn next_u32(&mut self) -> u32 {
        let s = &mut self.state;
        if self.pos >= 624 {
            for i in 0..624 {
                let y = (s[i] & 0x8000_0000) | (s[(i + 1) % 624] & 0x7fff_ffff);
                let mag = if y & 1 == 1 { 0x9908_b0df } else { 0 };
                s[i] = s[(i + 397) % 624] ^ (y >> 1) ^ mag;
            }
            self.pos = 0;
        }
        let mut y = s[self.pos];
        self.pos += 1;
        y ^= y >> 11;
        y ^= (y << 7) & 0x9d2c_5680;
        y ^= (y << 15) & 0xefc6_0000;
        y ^ (y >> 18)
    }

    fn random(&mut self) -> f64 {
        let a = f64::from(self.next_u32() >> 5);
        let b = f64::from(self.next_u32() >> 6);
        (a * 67_108_864.0 + b) * (1.0 / 9_007_199_254_740_992.0)
    }
}

/// CPython's two-argument `math.hypot`, which differs from libm in the last bit. Inputs below
/// 1e-290 give 0; no caller can tell them apart.
fn py_hypot(x: f64, y: f64) -> f64 {
    let (ax, ay) = (x.abs(), y.abs());
    let top = if ax > ay { ax } else { ay };
    if top < 1e-290 {
        return 0.0;
    }
    let scale = f64::from_bits((2045 - ((top.to_bits() >> 52) & 2047)) << 52);
    let (sx, sy) = (ax * scale, ay * scale);
    let p1 = sx * sx;
    let s1 = 1.0 + p1;
    let p2 = sy * sy;
    let s2 = s1 + p2;
    let mut frac1 = sx.mul_add(sx, -p1) + sy.mul_add(sy, -p2);
    let mut frac2 = ((1.0 - s1) + p1) + ((s1 - s2) + p2);
    let h = (s2 - 1.0 + (frac1 + frac2)).sqrt();
    let p3 = -h * h;
    let s3 = s2 + p3;
    frac1 += (-h).mul_add(h, -p3);
    frac2 += (s2 - s3) + p3;
    (h + (s3 - 1.0 + (frac1 + frac2)) / (2.0 * h)) / scale
}

struct Noise {
    perm: Vec<u8>,
    values: Vec<f64>,
}

impl Noise {
    fn sample(&self, x: f64, y: f64) -> f64 {
        let (x0, y0) = (x.floor(), y.floor());
        let (tx, ty) = (x - x0, y - y0);
        let xi = (x0 as i64 & 255) as usize;
        let yi = (y0 as i64 & 255) as usize;
        let perm = |i: usize| self.perm[i & 255] as usize;
        let (p00, p10) = (perm(xi), perm(xi + 1));
        let a = self.values[perm(p00 + yi)];
        let b = self.values[perm(p10 + yi)];
        let c = self.values[perm(p00 + yi + 1)];
        let d = self.values[perm(p10 + yi + 1)];
        let ux = tx * tx * (3.0 - 2.0 * tx);
        let uy = ty * ty * (3.0 - 2.0 * ty);
        let top = a + (b - a) * ux;
        let bottom = c + (d - c) * ux;
        top + (bottom - top) * uy
    }

    fn fbm(&self, x: f64, y: f64, octaves: u32, gain: f64) -> f64 {
        let (mut total, mut amplitude, mut frequency, mut norm) = (0.0, 1.0, 1.0, 0.0);
        for octave in 0..octaves {
            let o = f64::from(octave);
            total += amplitude * self.sample(x * frequency + o * 17.3, y * frequency - o * 9.1);
            norm += amplitude;
            amplitude *= gain;
            frequency *= 2.0;
        }
        total / norm
    }

    fn ridged(&self, x: f64, y: f64, octaves: u32, gain: f64) -> f64 {
        let (mut total, mut amplitude, mut frequency, mut norm, mut weight) = (0.0, 1.0, 1.0, 0.0, 1.0);
        for octave in 0..octaves {
            let o = f64::from(octave);
            let raw = self.sample(x * frequency + o * 23.7, y * frequency - o * 13.3);
            let mut signal = 1.0 - (2.0 * raw - 1.0).abs();
            signal = signal * signal * weight;
            weight = (signal * 2.2_f64).clamp(0.0, 1.0);
            total += signal * amplitude;
            norm += amplitude;
            amplitude *= gain;
            frequency *= 2.0;
        }
        total / norm
    }
}

/// Drop-in for the generator's `ValueNoise`, built from the tables Python seeded.
#[pyclass(frozen)]
struct ValueNoise(Noise);

#[pymethods]
impl ValueNoise {
    #[new]
    fn new(perm: Vec<u8>, values: Vec<f64>) -> PyResult<Self> {
        Ok(Self(noise(perm, values)?))
    }

    fn sample(&self, x: f64, y: f64) -> f64 {
        self.0.sample(x, y)
    }

    #[pyo3(signature = (x, y, octaves, gain = 0.5))]
    fn fbm(&self, x: f64, y: f64, octaves: u32, gain: f64) -> f64 {
        self.0.fbm(x, y, octaves, gain)
    }
}

fn noise(perm: Vec<u8>, values: Vec<f64>) -> PyResult<Noise> {
    if perm.len() != 256 || values.len() != 256 {
        return Err(PyValueError::new_err("noise tables need 256 entries"));
    }
    Ok(Noise { perm, values })
}

fn check_grid(len: usize, width: usize, height: usize) -> PyResult<()> {
    if width < 4 || height < 4 || len != width * height {
        return Err(PyValueError::new_err(format!("grid of {len} cells is not {width}x{height}")));
    }
    Ok(())
}

fn blur(grid: &mut [f64], width: usize, height: usize, radius: usize, passes: usize) {
    let mut temp = vec![0.0; grid.len()];
    let mut prefix = vec![0.0; width.max(height) + 1];
    let mut line = |src: &[f64], dst: &mut [f64], start: usize, stride: usize, n: usize| {
        let mut acc = 0.0;
        for k in 0..n {
            acc += src[start + k * stride];
            prefix[k + 1] = acc;
        }
        for k in 0..n {
            let lo = k.saturating_sub(radius);
            let hi = n.min(k + radius + 1);
            dst[start + k * stride] = (prefix[hi] - prefix[lo]) / (hi - lo) as f64;
        }
    };
    for _ in 0..passes {
        for y in 0..height {
            line(grid, &mut temp, y * width, 1, width);
        }
        for x in 0..width {
            line(&temp, grid, x, width, height);
        }
    }
}

#[pyfunction]
fn box_blur(
    py: Python<'_>,
    mut grid: Vec<f64>,
    width: usize,
    height: usize,
    radius: usize,
    passes: usize,
) -> PyResult<Vec<f64>> {
    check_grid(grid.len(), width, height)?;
    Ok(py.detach(move || {
        blur(&mut grid, width, height, radius, passes);
        grid
    }))
}

type Polygon = Vec<(f64, f64)>;

fn inside(x: f64, y: f64, polygon: &Polygon) -> bool {
    let mut hit = false;
    let mut j = polygon.len().wrapping_sub(1);
    for i in 0..polygon.len() {
        let ((xi, yi), (xj, yj)) = (polygon[i], polygon[j]);
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// `_base_height_field`: returns the elevation, the blended region fields (in `regions` attribute
/// order: base height, relief, ridge, moisture, temperature) and each cell's region.
#[pyfunction]
#[allow(clippy::type_complexity)]
fn base_height_field(
    py: Python<'_>,
    width: usize,
    height: usize,
    regions: Vec<(Polygon, [f64; 5])>,
    perm: Vec<u8>,
    values: Vec<f64>,
) -> PyResult<(Vec<f64>, Vec<Vec<f64>>, Vec<usize>)> {
    check_grid(width * height, width, height)?;
    let noise = noise(perm, values)?;
    py.detach(move || {
        let count = width * height;
        let (w, h) = (width as f64, height as f64);
        let mut masks = vec![vec![0.0; count]; regions.len()];
        let mut primary = vec![0; count];
        for i in 0..count {
            let x = ((i % width) as f64 + 0.5) * 100.0 / w;
            let y = ((i / width) as f64 + 0.5) * 100.0 / h;
            let Some(found) = regions.iter().position(|(polygon, _)| inside(x, y, polygon)) else {
                return Err(PyValueError::new_err(format!(
                    "Region blueprints do not cover cell at ({x:.2}, {y:.2})"
                )));
            };
            masks[found][i] = 1.0;
            primary[i] = found;
        }
        for mask in &mut masks {
            blur(mask, width, height, (width / 40).max(2), 2);
        }
        let mut fields = vec![vec![0.0; count]; 5];
        for i in 0..count {
            let total = masks.iter().fold(0.0, |sum, mask| sum + mask[i]);
            for (region, (_, attrs)) in regions.iter().enumerate() {
                let share = if total <= 1e-9 {
                    if region == primary[i] { 1.0 } else { 0.0 }
                } else {
                    masks[region][i] / total
                };
                if share > 0.0 {
                    for (field, attr) in fields.iter_mut().zip(attrs) {
                        field[i] += attr * share;
                    }
                }
            }
        }
        let reference = 192.0;
        let elevation = (0..count)
            .map(|i| {
                let sx = (i % width) as f64 * reference / w;
                let sy = (i / width) as f64 * reference / h;
                let wx = sx + 15.0 * (noise.fbm(sx * 0.014 + 13.1, sy * 0.014 + 2.2, 2, 0.5) - 0.5);
                let wy = sy + 15.0 * (noise.fbm(sx * 0.014 + 7.4, sy * 0.014 + 19.8, 2, 0.5) - 0.5);
                let macro_ = noise.fbm(wx * 0.012, wy * 0.012, 4, 0.5);
                let detail = noise.fbm(wx * 0.045, wy * 0.045, 3, 0.5);
                let rx = wx + 28.0 * (noise.fbm(wx * 0.006 + 31.7, wy * 0.006 + 11.2, 2, 0.5) - 0.5);
                let ry = wy + 28.0 * (noise.fbm(wx * 0.006 + 7.3, wy * 0.006 + 23.9, 2, 0.5) - 0.5);
                let ridges = noise.ridged(rx * 0.021, ry * 0.021, 5, 0.5);
                let (base, relief, ridge) = (fields[0][i], fields[1][i], fields[2][i]);
                let detail_weight = 0.052 + ridge * 0.15;
                let value = base
                    + relief * (macro_ - 0.5) * 1.9
                    + ridge * (ridges.powf(1.5) - 0.36) * 1.35
                    + (detail - 0.5) * detail_weight;
                if value > 0.01 { value } else { 0.01 }
            })
            .collect();
        Ok((elevation, fields, primary))
    })
}

#[derive(FromPyObject)]
struct Erosion {
    steps: usize,
    inertia: f64,
    capacity: f64,
    erode_speed: f64,
    deposit_speed: f64,
    evaporate: f64,
    gravity: f64,
}

/// `_hydraulic_erosion`. `cfg` is the blueprint's `ErosionConfig`; `rng_state` is `getstate()[1]`.
#[pyfunction]
#[allow(clippy::too_many_arguments)]
fn hydraulic_erosion(
    py: Python<'_>,
    mut elevation: Vec<f64>,
    width: usize,
    height: usize,
    droplets: usize,
    cfg: Erosion,
    brush: Vec<(i64, i64, f64)>,
    mut rng_state: Vec<u32>,
) -> PyResult<Vec<f64>> {
    check_grid(elevation.len(), width, height)?;
    if rng_state.len() != 625 {
        return Err(PyValueError::new_err("rng_state needs 625 words"));
    }
    let pos = rng_state.pop().unwrap_or(624) as usize;
    let mut rng = Mt { state: rng_state, pos };
    Ok(py.detach(move || {
        for _ in 0..droplets {
            droplet(&mut elevation, width, height, &cfg, &brush, &mut rng);
        }
        for value in &mut elevation {
            let low = if *value > 0.02 { *value } else { 0.02 };
            *value = if low < 0.99 { low } else { 0.99 };
        }
        elevation
    }))
}

fn droplet(h: &mut [f64], w: usize, height: usize, cfg: &Erosion, brush: &[(i64, i64, f64)], rng: &mut Mt) {
    let (max_x, max_y) = (w as f64 - 2.0, height as f64 - 2.0);
    let mut px = 1.0 + (max_x - 1.0) * rng.random();
    let mut py = 1.0 + (max_y - 1.0) * rng.random();
    let (mut dir_x, mut dir_y, mut speed, mut water, mut sediment) = (0.0, 0.0, 1.0_f64, 1.0, 0.0);
    for _ in 0..cfg.steps {
        let (ix, iy) = (px as usize, py as usize);
        let (fx, fy) = (px - ix as f64, py - iy as f64);
        let idx = iy * w + ix;
        let (h00, h10, h01, h11) = (h[idx], h[idx + 1], h[idx + w], h[idx + w + 1]);
        let gx = (h10 - h00) * (1.0 - fy) + (h11 - h01) * fy;
        let gy = (h01 - h00) * (1.0 - fx) + (h11 - h10) * fx;
        dir_x = dir_x * cfg.inertia - gx * (1.0 - cfg.inertia);
        dir_y = dir_y * cfg.inertia - gy * (1.0 - cfg.inertia);
        let length = py_hypot(dir_x, dir_y);
        if length < 1e-12 {
            let angle = rng.random() * std::f64::consts::TAU;
            dir_x = angle.cos();
            dir_y = angle.sin();
        } else {
            dir_x /= length;
            dir_y /= length;
        }
        let (new_x, new_y) = (px + dir_x, py + dir_y);
        if new_x < 1.0 || new_x >= max_x || new_y < 1.0 || new_y >= max_y {
            break;
        }
        let (nix, niy) = (new_x as usize, new_y as usize);
        let (nfx, nfy) = (new_x - nix as f64, new_y - niy as f64);
        let nidx = niy * w + nix;
        let old_height =
            h00 * (1.0 - fx) * (1.0 - fy) + h10 * fx * (1.0 - fy) + h01 * (1.0 - fx) * fy + h11 * fx * fy;
        let new_height = h[nidx] * (1.0 - nfx) * (1.0 - nfy)
            + h[nidx + 1] * nfx * (1.0 - nfy)
            + h[nidx + w] * (1.0 - nfx) * nfy
            + h[nidx + w + 1] * nfx * nfy;
        let delta = new_height - old_height;
        let raw = -delta * speed * water * cfg.capacity;
        let capacity = if raw < 0.0001 { 0.0001 } else { raw };
        if sediment > capacity || delta > 0.0 {
            let deposit = if delta > 0.0 {
                if sediment < delta { sediment } else { delta }
            } else {
                (sediment - capacity) * cfg.deposit_speed
            };
            sediment -= deposit;
            h[idx] += deposit * (1.0 - fx) * (1.0 - fy);
            h[idx + 1] += deposit * fx * (1.0 - fy);
            h[idx + w] += deposit * (1.0 - fx) * fy;
            h[idx + w + 1] += deposit * fx * fy;
        } else {
            let want = (capacity - sediment) * cfg.erode_speed;
            let erode = if -delta < want { -delta } else { want };
            if erode > 0.0 {
                let mut actual = 0.0;
                for &(ox, oy, weight) in brush {
                    let (bx, by) = (ix as i64 + ox, iy as i64 + oy);
                    if bx < 0 || bx >= w as i64 || by < 0 || by >= height as i64 {
                        continue;
                    }
                    let cell = &mut h[by as usize * w + bx as usize];
                    let (room, part) = (*cell - 0.02, erode * weight);
                    let take = if part < room { part } else { room };
                    if take > 0.0 {
                        *cell -= take;
                        actual += take;
                    }
                }
                sediment += actual;
            }
        }
        let energy = speed * speed - delta * cfg.gravity;
        speed = if energy > 0.0 { energy } else { 0.0 }.sqrt();
        water *= 1.0 - cfg.evaporate;
        px = new_x;
        py = new_y;
    }
}

/// Min-heap entry ordered like the Python tuples `(priority, cost, cell)`.
#[derive(PartialEq)]
struct Entry(f64, f64, usize);

impl Eq for Entry {}

impl Ord for Entry {
    fn cmp(&self, other: &Self) -> Ordering {
        other.0.total_cmp(&self.0).then(other.1.total_cmp(&self.1)).then(other.2.cmp(&self.2))
    }
}

impl PartialOrd for Entry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

const NEIGHBORS: [(isize, isize); 8] = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)];

fn neighbors(i: usize, width: usize, height: usize) -> impl Iterator<Item = (usize, bool)> {
    let (x, y) = (i % width, i / width);
    NEIGHBORS.into_iter().filter_map(move |(dx, dy)| {
        let nx = x.checked_add_signed(dx).filter(|&v| v < width)?;
        let ny = y.checked_add_signed(dy).filter(|&v| v < height)?;
        Some((ny * width + nx, dx != 0 && dy != 0))
    })
}

/// `_fill_depressions`.
#[pyfunction]
fn fill_depressions(
    py: Python<'_>,
    elevation: Vec<f64>,
    width: usize,
    height: usize,
    sea_level: f64,
) -> PyResult<(Vec<f64>, Vec<i64>)> {
    check_grid(elevation.len(), width, height)?;
    Ok(py.detach(move || {
        let mut filled = vec![f64::INFINITY; elevation.len()];
        let mut parent = vec![-1; elevation.len()];
        let mut heap = BinaryHeap::new();
        for i in 0..elevation.len() {
            let (x, y) = (i % width, i / width);
            if x == 0 || y == 0 || x == width - 1 || y == height - 1 {
                filled[i] = if sea_level > elevation[i] { sea_level } else { elevation[i] };
                heap.push(Entry(filled[i], 0.0, i));
            }
        }
        while let Some(Entry(level, _, i)) = heap.pop() {
            if level > filled[i] {
                continue;
            }
            for (j, _) in neighbors(i, width, height) {
                if filled[j].is_infinite() {
                    filled[j] = if level > elevation[j] { level } else { elevation[j] };
                    parent[j] = i as i64;
                    heap.push(Entry(filled[j], 0.0, j));
                }
            }
        }
        (filled, parent)
    }))
}

/// `_astar`. Masks are one byte per cell.
#[pyfunction]
#[pyo3(signature = (*, cells_start, cells_end, elevation, water_mask, tunnel_mask, width, height, rail,
    road_corridor, slope_factor, water_factor, corridor_factor, avoid_mask, avoid_penalty, allow_tunnels))]
#[allow(clippy::too_many_arguments)]
fn astar(
    py: Python<'_>,
    cells_start: usize,
    cells_end: usize,
    elevation: Vec<f64>,
    water_mask: &[u8],
    tunnel_mask: &[u8],
    width: usize,
    height: usize,
    rail: bool,
    road_corridor: Option<&[u8]>,
    slope_factor: f64,
    water_factor: f64,
    corridor_factor: f64,
    avoid_mask: Option<&[u8]>,
    avoid_penalty: f64,
    allow_tunnels: bool,
) -> PyResult<Option<Vec<usize>>> {
    let n = elevation.len();
    check_grid(n, width, height)?;
    let masks = [Some(water_mask), Some(tunnel_mask), road_corridor, avoid_mask];
    if masks.into_iter().flatten().any(|mask| mask.len() != n) || cells_start >= n || cells_end >= n {
        return Err(PyValueError::new_err("mask size or cell index does not match the grid"));
    }
    let corridor = if rail { None } else { road_corridor };
    Ok(py.detach(move || {
        let (goal_x, goal_y) = ((cells_end % width) as f64, (cells_end / width) as f64);
        let scale = if corridor.is_some() && corridor_factor < 1.0 { corridor_factor } else { 1.0 };
        let heuristic = |i: usize| py_hypot((i % width) as f64 - goal_x, (i / width) as f64 - goal_y) * scale;
        let mut best = vec![f64::INFINITY; n];
        let mut came = vec![usize::MAX; n];
        let mut closed = vec![false; n];
        best[cells_start] = 0.0;
        let mut heap = BinaryHeap::from([Entry(heuristic(cells_start), 0.0, cells_start)]);
        while let Some(Entry(_, cost, i)) = heap.pop() {
            if closed[i] {
                continue;
            }
            if i == cells_end {
                let mut path = vec![i];
                let mut cursor = came[i];
                while cursor != usize::MAX {
                    path.push(cursor);
                    cursor = came[cursor];
                }
                path.reverse();
                return Some(path);
            }
            closed[i] = true;
            for (j, diagonal) in neighbors(i, width, height) {
                let tunnel = tunnel_mask[j] != 0;
                if closed[j] || (tunnel && !allow_tunnels) {
                    continue;
                }
                #[allow(clippy::approx_constant)] // the generator's own literal, not SQRT_2
                let step = if diagonal { 1.41421356237 } else { 1.0 };
                let dh = (elevation[j] - elevation[i]).abs();
                let mut move_cost = if tunnel {
                    step * if rail { 1.08 } else { 1.26 }
                } else {
                    let water_cost = if water_mask[j] != 0 { water_factor } else { 0.0 };
                    step * (1.0 + slope_factor * dh * dh + water_cost)
                };
                if corridor.is_some_and(|mask| mask[j] != 0) {
                    move_cost *= corridor_factor;
                }
                if avoid_mask.is_some_and(|mask| mask[j] != 0) {
                    move_cost *= avoid_penalty;
                }
                let new_cost = cost + move_cost;
                if new_cost < best[j] {
                    best[j] = new_cost;
                    came[j] = i;
                    heap.push(Entry(new_cost + heuristic(j), new_cost, j));
                }
            }
        }
        None
    }))
}

#[pymodule]
fn terrain_native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<ValueNoise>()?;
    m.add_function(wrap_pyfunction!(box_blur, m)?)?;
    m.add_function(wrap_pyfunction!(base_height_field, m)?)?;
    m.add_function(wrap_pyfunction!(hydraulic_erosion, m)?)?;
    m.add_function(wrap_pyfunction!(fill_depressions, m)?)?;
    m.add_function(wrap_pyfunction!(astar, m)?)
}
