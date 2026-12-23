//! The number-heavy parts of the terrain generator.
//!
//! A seed must always give the same world, so the order of every floating-point operation
//! matters here. Reordering a sum changes its last bit, and erosion amplifies that.

mod erosion;
mod noise;
mod seam;

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

/// Box blur by prefix sums, rows then columns.
#[pyfunction]
fn box_blur(
    mut grid: Vec<f64>,
    width: usize,
    height: usize,
    radius: usize,
    passes: usize,
) -> PyResult<Vec<f64>> {
    check_size(&grid, width, height)?;
    let mut temp = vec![0.0; grid.len()];
    for _ in 0..passes {
        for y in 0..height {
            blur_line(&grid, &mut temp, y * width, 1, width, radius);
        }
        for x in 0..width {
            blur_line(&temp, &mut grid, x, width, height, radius);
        }
    }
    Ok(grid)
}

fn check_size(grid: &[f64], width: usize, height: usize) -> PyResult<()> {
    if width.checked_mul(height) == Some(grid.len()) {
        return Ok(());
    }
    let message = format!("{} cells do not fill a {width}x{height} grid", grid.len());
    Err(PyValueError::new_err(message))
}

fn blur_line(from: &[f64], to: &mut [f64], start: usize, step: usize, count: usize, radius: usize) {
    let mut prefix = Vec::with_capacity(count + 1);
    let mut total = 0.0;
    prefix.push(total);
    for k in 0..count {
        total += from[start + k * step];
        prefix.push(total);
    }
    for k in 0..count {
        let (lo, hi) = (k.saturating_sub(radius), (k + radius + 1).min(count));
        to[start + k * step] = (prefix[hi] - prefix[lo]) / (hi - lo) as f64;
    }
}

#[pymodule]
fn _core(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_class::<noise::ValueNoise>()?;
    module.add_function(wrap_pyfunction!(box_blur, module)?)?;
    module.add_function(wrap_pyfunction!(erosion::erode, module)?)?;
    module.add_function(wrap_pyfunction!(seam::blend_from_seam, module)?)
}
