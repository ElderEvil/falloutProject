use std::f64::consts::TAU;

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::check_size;

#[derive(FromPyObject)]
pub struct Settings {
    droplets_per_cell: f64,
    steps: u32,
    radius: i64,
    inertia: f64,
    capacity: f64,
    erode_speed: f64,
    deposit_speed: f64,
    evaporate: f64,
    gravity: f64,
}

/// Run droplets downhill, moving soil from steep ground to flat ground.
///
/// `random` is Python's seeded generator, so worlds keep the exact droplets they always had.
#[pyfunction]
pub fn erode(
    mut land: Vec<f64>,
    width: usize,
    height: usize,
    settings: Settings,
    random: &Bound<'_, PyAny>,
) -> PyResult<Vec<f64>> {
    check_size(&land, width, height)?;
    let droplets = (width * height) as f64 * settings.droplets_per_cell;
    let numbers = [
        droplets,
        settings.inertia,
        settings.capacity,
        settings.erode_speed,
        settings.deposit_speed,
        settings.evaporate,
        settings.gravity,
    ];
    if width < 4 || height < 4 || !numbers.iter().all(|number| number.is_finite()) {
        return Err(PyValueError::new_err(
            "Erosion needs finite settings and at least 4x4 cells",
        ));
    }
    let random = || random.call0()?.extract::<f64>();
    let brush = brush(settings.radius);
    let inertia = settings.inertia;
    let (right, bottom) = (width as f64 - 2.0, height as f64 - 2.0);
    for _ in 0..(droplets as usize).max(1) {
        let mut x = 1.0 + (right - 1.0) * random()?;
        let mut y = 1.0 + (bottom - 1.0) * random()?;
        let (mut dir_x, mut dir_y) = (0.0, 0.0);
        let (mut speed, mut water, mut sediment) = (1.0_f64, 1.0, 0.0);
        for _ in 0..settings.steps {
            let (ix, iy) = (x as usize, y as usize);
            let (fx, fy) = (x - ix as f64, y - iy as f64);
            let cell = iy * width + ix;
            let [h00, h10, h01, h11] = corners(&land, cell, width);
            let gx = (h10 - h00) * (1.0 - fy) + (h11 - h01) * fy;
            let gy = (h01 - h00) * (1.0 - fx) + (h11 - h10) * fx;
            dir_x = dir_x * inertia - gx * (1.0 - inertia);
            dir_y = dir_y * inertia - gy * (1.0 - inertia);
            let length = hypot(dir_x, dir_y);
            if length < 1e-12 {
                let angle = random()? * TAU;
                (dir_x, dir_y) = (angle.cos(), angle.sin());
            } else {
                dir_x /= length;
                dir_y /= length;
            }
            let (new_x, new_y) = (x + dir_x, y + dir_y);
            if new_x < 1.0 || new_x >= right || new_y < 1.0 || new_y >= bottom {
                break;
            }
            let (nix, niy) = (new_x as usize, new_y as usize);
            let next = corners(&land, niy * width + nix, width);
            let new_height = bilinear(next, new_x - nix as f64, new_y - niy as f64);
            let delta = new_height - bilinear([h00, h10, h01, h11], fx, fy);
            let capacity = (-delta * speed * water * settings.capacity).max(0.0001);
            if sediment > capacity || delta > 0.0 {
                let deposit = if delta > 0.0 {
                    delta.min(sediment)
                } else {
                    (sediment - capacity) * settings.deposit_speed
                };
                sediment -= deposit;
                land[cell] += deposit * (1.0 - fx) * (1.0 - fy);
                land[cell + 1] += deposit * fx * (1.0 - fy);
                land[cell + width] += deposit * (1.0 - fx) * fy;
                land[cell + width + 1] += deposit * fx * fy;
            } else {
                let erode = ((capacity - sediment) * settings.erode_speed).min(-delta);
                if erode > 0.0 {
                    let mut taken = 0.0;
                    for &(ox, oy, weight) in &brush {
                        let (bx, by) = (ix as i64 + ox, iy as i64 + oy);
                        if bx < 0 || bx >= width as i64 || by < 0 || by >= height as i64 {
                            continue;
                        }
                        let ground = &mut land[by as usize * width + bx as usize];
                        let take = (*ground - 0.02).min(erode * weight);
                        if take > 0.0 {
                            *ground -= take;
                            taken += take;
                        }
                    }
                    sediment += taken;
                }
            }
            speed = (speed * speed - delta * settings.gravity).max(0.0).sqrt();
            water *= 1.0 - settings.evaporate;
            (x, y) = (new_x, new_y);
        }
    }
    for level in &mut land {
        *level = level.clamp(0.02, 0.99);
    }
    Ok(land)
}

fn corners(land: &[f64], cell: usize, width: usize) -> [f64; 4] {
    [
        land[cell],
        land[cell + 1],
        land[cell + width],
        land[cell + width + 1],
    ]
}

fn bilinear([h00, h10, h01, h11]: [f64; 4], fx: f64, fy: f64) -> f64 {
    h00 * (1.0 - fx) * (1.0 - fy) + h10 * fx * (1.0 - fy) + h01 * (1.0 - fx) * fy + h11 * fx * fy
}

fn brush(radius: i64) -> Vec<(i64, i64, f64)> {
    let mut offsets = Vec::new();
    let mut total = 0.0;
    for oy in -radius..=radius {
        for ox in -radius..=radius {
            let weight = radius as f64 - hypot(ox as f64, oy as f64);
            if weight > 0.0 {
                offsets.push((ox, oy, weight));
                total += weight;
            }
        }
    }
    offsets
        .into_iter()
        .map(|(ox, oy, weight)| (ox, oy, weight / total))
        .collect()
}

/// `math.hypot` as CPython computes it. The system's own hypot can differ in the last bit,
/// both from Python and between platforms.
fn hypot(x: f64, y: f64) -> f64 {
    let largest = x.abs().max(y.abs());
    if largest == 0.0 {
        return 0.0;
    }
    let exponent = (largest.to_bits() >> 52) as i32 - 1022;
    // Below this, the scale factor itself would overflow; no slope is ever that gentle.
    if exponent <= -1022 {
        return x.hypot(y);
    }
    let scale = 2.0_f64.powi(-exponent);
    let (mut sum, mut low_products, mut low_sums) = (1.0, 0.0, 0.0);
    let mut add = |a: f64, b: f64| {
        let product = a * b;
        let next = sum + product;
        low_products += a.mul_add(b, -product);
        low_sums += (sum - next) + product;
        sum = next;
        sum - 1.0 + (low_products + low_sums)
    };
    let (x, y) = (x * scale, y * scale);
    add(x, x);
    let root = add(y, y).sqrt();
    let rest = add(-root, root);
    (root + rest / (2.0 * root)) / scale
}
