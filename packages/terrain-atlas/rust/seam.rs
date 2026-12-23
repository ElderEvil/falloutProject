use pyo3::prelude::*;

use crate::noise::ValueNoise;

/// Values along the seam as (x, y, one number per channel).
type SeamPoint = (i64, i64, Vec<f64>);

/// Spread seam values over the `n` x `n` cells of the chunk that starts at (`n`, `n`).
///
/// Returns (x, y, fade, values) for every cell within reach. `origin` is the chunk's window
/// in chunks, so that noise lines up between neighbours.
#[pyfunction]
#[pyo3(signature = (points, n, origin, reach, noise))]
pub fn blend_from_seam(
    points: Vec<SeamPoint>,
    n: i64,
    origin: (i64, i64),
    reach: f64,
    noise: Option<&ValueNoise>,
) -> Vec<(i64, i64, f64, Vec<f64>)> {
    let channels = points.first().map_or(0, |(_, _, values)| values.len());
    let mut result = Vec::new();
    for y in n..2 * n {
        for x in n..2 * n {
            let squares = || {
                points
                    .iter()
                    .map(|(px, py, _)| (px - x).pow(2) + (py - y).pow(2))
            };
            let Some(nearest) = squares().min() else {
                continue;
            };
            let mut depth = (nearest as f64).sqrt();
            if let Some(noise) = noise {
                let u = (origin.0 * n + x) as f64 / n as f64;
                let v = (origin.1 * n + y) as f64 / n as f64;
                let wander = noise.fbm(u * 3.5, v * 3.5, 3, 0.5) - 0.5;
                depth = 1.0 + (depth - 1.0) * (4.0 * wander).exp();
            }
            if depth >= reach {
                continue;
            }
            let mut total = 0.0;
            let mut sums = vec![0.0; channels];
            let limit = nearest * 36; // further points weigh under half a percent each
            for (square, (_, _, values)) in squares().zip(&points) {
                if square > limit {
                    continue;
                }
                // Measured from near the shared border, so a seam cell dominates its direct neighbour.
                let weight = ((square as f64).sqrt() - 0.7).powf(-3.0);
                total += weight;
                for (sum, value) in sums.iter_mut().zip(values) {
                    *sum += value * weight;
                }
            }
            for sum in &mut sums {
                *sum /= total;
            }
            result.push((x, y, 1.0 - smoothstep(1.0, reach, depth), sums));
        }
    }
    result
}

fn smoothstep(lo: f64, hi: f64, value: f64) -> f64 {
    if hi <= lo {
        return if value >= hi { 1.0 } else { 0.0 };
    }
    let t = ((value - lo) / (hi - lo)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
