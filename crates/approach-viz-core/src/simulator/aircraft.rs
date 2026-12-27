//! Shared with the instrument scales. See docs/procedure-simulator-aircraft.md
//! for the POH figures, units, interpolation and limits of this point mass.
use std::sync::LazyLock;

pub(super) static AIRCRAFT: LazyLock<Aircraft> = LazyLock::new(|| {
    serde_json::from_str(include_str!("aircraft.json")).expect("Invalid simulator aircraft profile")
});

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Aircraft {
    pub min_kias: f64,
    pub standard_rate: f64,
    pub descent_fpm: f64,
    pub max_descent_fpm: f64,
    clean_kcas: Vec<f64>,       // 50 KIAS onward, every 10 kt
    climb: Vec<[f64; 2]>,       // Vy KIAS, ft/min every 1,000 ft from SL
    cruise: Vec<Vec<[f64; 3]>>, // KTAS, RPM, % BHP every 2,000 ft from 2,000
}

fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

fn sample<T>(rows: &[T], index: f64) -> (&T, &T, f64) {
    let x = index.clamp(0., (rows.len() - 1) as f64);
    let i = (x as usize).min(rows.len() - 2);
    (&rows[i], &rows[i + 1], x - i as f64)
}

// Low Mach approximation: EAS ≈ CAS. ISA tropospheric density ratio.
fn tas_factor(alt: f64) -> f64 {
    (1. - alt * 0.00000687559).powf(-2.12794)
}

impl Aircraft {
    pub fn ceiling(&self) -> f64 {
        (self.climb.len() - 1) as f64 * 1000.
    }

    pub fn check_altitude(&self, alt: f64) -> Result<(), String> {
        if alt > self.ceiling() {
            return Err(format!("Above aircraft performance table at {alt} ft"));
        }
        Ok(())
    }

    pub fn tas(&self, kias: f64, alt: f64) -> f64 {
        let (a, b, t) = sample(&self.clean_kcas, (kias - 50.) / 10.);
        lerp(*a, *b, t) * tas_factor(alt)
    }

    pub fn climb(&self, alt: f64) -> (f64, f64) {
        let (a, b, t) = sample(&self.climb, alt / 1000.);
        (lerp(a[0], b[0], t).round(), lerp(a[1], b[1], t))
    }

    // Fastest tabulated level cruise, converted back through the clean calibration.
    pub fn max_kias(&self, alt: f64) -> f64 {
        let (a, b, t) = sample(&self.cruise, alt / 2000. - 1.);
        let kcas = lerp(a.last().unwrap()[0], b.last().unwrap()[0], t) / tas_factor(alt);
        let i = self.clean_kcas.partition_point(|v| *v < kcas) - 1;
        let lo = self.clean_kcas[i];
        50. + 10. * (i as f64 + (kcas - lo) / (self.clean_kcas[i + 1] - lo))
    }

    // Off-Vy interpolation is a trainer assumption, not another POH curve.
    pub fn available_fpm(&self, alt: f64, kias: f64) -> f64 {
        let (vy, rate) = self.climb(alt);
        if kias == vy {
            return rate;
        }
        let fraction = (kias - vy) / (self.max_kias(alt) - vy);
        rate * (1. - fraction * fraction).max(0.)
    }

    pub fn limit_rate(&self, alt: f64, kias: f64, requested: f64) -> f64 {
        let rate = if requested > 0. {
            requested.min(self.available_fpm(alt, kias))
        } else {
            requested.max(-self.max_descent_fpm)
        };
        rate.clamp(
            (-1000. - alt) * 60. / super::DT,
            (self.ceiling() - alt) * 60. / super::DT,
        )
    }

    pub fn cruise_power(&self, alt: f64, tas: f64) -> Option<[f64; 2]> {
        if alt < 2000. {
            return None;
        }
        let power = |rows: &[[f64; 3]]| {
            let pair = rows
                .windows(2)
                .find(|p| (p[0][0]..=p[1][0]).contains(&tas))?;
            let [lo, hi] = [pair[0], pair[1]];
            let t = (tas - lo[0]) / (hi[0] - lo[0]);
            Some([lerp(lo[1], hi[1], t), lerp(lo[2], hi[2], t)])
        };
        let (a, b, t) = sample(&self.cruise, alt / 2000. - 1.);
        if t == 0. {
            return power(a);
        }
        if t == 1. {
            return power(b);
        }
        let (x, y) = (power(a)?, power(b)?);
        Some([lerp(x[0], y[0], t), lerp(x[1], y[1], t)])
    }

    pub fn climb_nm(&self, mut alt: f64, target: f64) -> f64 {
        // Integrate distance at Vy in short altitude slices for the nominal path.
        let mut distance = 0.;
        while alt < target {
            let dh = (target - alt).min(50.);
            let mid = alt + dh / 2.;
            let (vy, rate) = self.climb(mid);
            distance += self.tas(vy, mid) * dh / (60. * rate);
            alt += dh;
        }
        distance
    }
}
