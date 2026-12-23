use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

/// 2D lattice value noise over a seeded permutation table.
#[pyclass(subclass, frozen)]
pub struct ValueNoise {
    values: [f64; 256],
    perm: [u8; 256],
}

fn table<T>(items: Vec<T>) -> PyResult<[T; 256]> {
    items
        .try_into()
        .map_err(|_| PyValueError::new_err("Noise tables need 256 entries"))
}

#[pymethods]
impl ValueNoise {
    #[new]
    fn new(values: Vec<f64>, perm: Vec<u16>) -> PyResult<Self> {
        let perm = perm
            .into_iter()
            .map(u8::try_from)
            .collect::<Result<_, _>>()?;
        Ok(Self {
            values: table(values)?,
            perm: table(perm)?,
        })
    }

    fn sample(&self, x: f64, y: f64) -> f64 {
        let (x0, y0) = (x.floor(), y.floor());
        let (tx, ty) = (x - x0, y - y0);
        // Truncating to a byte wraps the lattice every 256 cells, below zero too.
        let (xi, yi) = (x0 as i64 as u8, y0 as i64 as u8);
        let at = |column: u8, row: u8| {
            let start = self.perm[column as usize];
            self.values[self.perm[start.wrapping_add(row) as usize] as usize]
        };
        let (a, b) = (at(xi, yi), at(xi.wrapping_add(1), yi));
        let below = yi.wrapping_add(1);
        let (c, d) = (at(xi, below), at(xi.wrapping_add(1), below));
        let ux = tx * tx * (3.0 - 2.0 * tx);
        let uy = ty * ty * (3.0 - 2.0 * ty);
        let top = a + (b - a) * ux;
        let bottom = c + (d - c) * ux;
        top + (bottom - top) * uy
    }

    #[pyo3(signature = (x, y, octaves, gain=0.5))]
    pub fn fbm(&self, x: f64, y: f64, octaves: u32, gain: f64) -> f64 {
        let (mut total, mut norm, mut amplitude, mut frequency) = (0.0, 0.0, 1.0, 1.0);
        for octave in 0..octaves {
            let shift = f64::from(octave);
            total +=
                amplitude * self.sample(x * frequency + shift * 17.3, y * frequency - shift * 9.1);
            norm += amplitude;
            amplitude *= gain;
            frequency *= 2.0;
        }
        total / norm
    }

    #[pyo3(signature = (x, y, octaves, gain=0.5))]
    fn ridged(&self, x: f64, y: f64, octaves: u32, gain: f64) -> f64 {
        let (mut total, mut norm, mut amplitude, mut frequency) = (0.0, 0.0, 1.0, 1.0);
        let mut weight = 1.0;
        for octave in 0..octaves {
            let shift = f64::from(octave);
            let sample = self.sample(x * frequency + shift * 23.7, y * frequency - shift * 13.3);
            let crest = 1.0 - (2.0 * sample - 1.0).abs();
            let signal = crest * crest * weight;
            weight = (signal * 2.2).clamp(0.0, 1.0);
            total += signal * amplitude;
            norm += amplitude;
            amplitude *= gain;
            frequency *= 2.0;
        }
        total / norm
    }

    /// Uneroded height at a point of the 192-span reference space, which continues past the atlas.
    fn raw_elevation(&self, sx: f64, sy: f64, base: f64, relief: f64, ridge: f64) -> f64 {
        let fbm = |x, y, octaves| self.fbm(x, y, octaves, 0.5);
        let wx = sx + 15.0 * (fbm(sx * 0.014 + 13.1, sy * 0.014 + 2.2, 2) - 0.5);
        let wy = sy + 15.0 * (fbm(sx * 0.014 + 7.4, sy * 0.014 + 19.8, 2) - 0.5);
        let big = fbm(wx * 0.012, wy * 0.012, 4);
        let detail = fbm(wx * 0.045, wy * 0.045, 3);
        // Bend mountain ridges with a slower warp so ranges read as folds, not noise.
        let ridge_wx = wx + 28.0 * (fbm(wx * 0.006 + 31.7, wy * 0.006 + 11.2, 2) - 0.5);
        let ridge_wy = wy + 28.0 * (fbm(wx * 0.006 + 7.3, wy * 0.006 + 23.9, 2) - 0.5);
        let ridges = self.ridged(ridge_wx * 0.021, ridge_wy * 0.021, 5, 0.5);
        // Keep plains smooth; let broken detail concentrate on the ridges.
        let detail_weight = 0.052 + ridge * 0.15;
        let height = base
            + relief * (big - 0.5) * 1.9
            + ridge * (ridges.powf(1.5) - 0.36) * 1.35
            + (detail - 0.5) * detail_weight;
        height.max(0.01)
    }
}
