//! The loaded procedure is the flight plan. Keep the geometric along-leg
//! distance (crossings/profile) distinct from direct range on the navigator.
mod sequencing;
use super::{
    AIRCRAFT, Flight, Guidance, Leg, Needle, Position, Procedure, Route, autopilot::Source,
    normalize_heading,
};

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Readout<'a> {
    pub from_fix: &'a str,
    pub fix: &'a str,
    pub bearing_deg: Option<f64>,
    pub distance_nm: Option<f64>,
    pub ete_s: Option<f64>,
    pub needle: Needle,
    pub gp_deviation_ft: Option<f64>,
    pub mode: &'static str,
    pub approach: Option<&'static str>,
    pub suspended: bool,
    pub obs: bool,
    pub can_obs: bool,
    pub advisory: bool,
}

pub(super) struct Navigator {
    pub installed: bool,
    pub obs: Option<f64>,
    pub vectors: bool,
    entry: String,
    approach: Option<&'static str>,
    angular_faf: f64,
    fallback: Option<&'static str>,
}

const THRESHOLD: f64 = 350. / 6076.12;

fn angular(distance_nm: f64) -> f64 {
    THRESHOLD + distance_nm * 2_f64.to_radians().tan()
}

pub(super) fn difference(a: f64, b: f64) -> f64 {
    normalize_heading(a - b + 180.) - 180.
}

impl Navigator {
    pub fn new(p: &Procedure, route: &Route) -> Result<Self, String> {
        let installed = p.gps_installed.unwrap_or(true);
        let kind = p.approach_type.as_deref().unwrap_or("");
        if !installed && Source::for_type(kind) == Source::GPS {
            return Err("GPS NAV is required for RNAV and GPS approaches".into());
        }
        if !installed && p.fly_missed {
            return Err("GPS NAV is required for automatic missed approach practice".into());
        }
        let has = |name: &str| p.minima.iter().any(|m| m == name);
        // No proprietary +V flag in CIFP. Require an explicit FAF descent
        // angle as well as a validated, threshold-anchored profile.
        let advisory = route.glide_error.is_none()
            && p.final_legs.iter().any(|l| {
                l.is_final_approach_fix && l.vertical_angle_deg.is_some_and(|a| a > 0. && a <= 9.)
            });
        let approach = match kind {
            "RNAV" | "GPS" if has("LPV") => Some("LPV"),
            "RNAV" | "GPS" if has("LNAV/VNAV") => Some("L/VNAV"),
            "RNAV" | "GPS" if has("LNAV") && advisory => Some("LNAV+V"),
            "RNAV" | "GPS" if has("LNAV") => Some("LNAV"),
            "RNAV/RNP" if p.minima.iter().any(|m| m.starts_with("RNP ")) => Some("RNP"),
            _ => None,
        };
        let angular_faf = match (route.faf, route.map) {
            (Some(at), Some(map)) if at <= map => {
                angular(route.legs[at..=map].iter().map(|l| l.length).sum()).min(0.3)
            }
            _ => 0.3,
        };
        Ok(Self {
            installed,
            obs: None,
            vectors: false,
            fallback: has("LNAV").then_some("LNAV"),
            approach,
            angular_faf,
            entry: p.transition.as_ref().unwrap_or(&p.final_legs)[0]
                .waypoint_name
                .clone(),
        })
    }

    pub fn service(&self) -> Option<&'static str> {
        self.approach.filter(|&a| a != "LNAV")
    }
}

impl Flight {
    fn direct_entry(&self) -> bool {
        self.lesson.approach.is_some()
            && !self.lesson.started
            && !self.gps.vectors
            && self.passed.is_empty()
    }

    fn obs_available(&self) -> bool {
        let i = self.nav_index();
        !self.waiting_toga
            && !self.missed
            && !self.gps.vectors
            && self.route.faf.is_none_or(|at| i < at)
            && self.route.map != Some(i)
            && self
                .route
                .legs
                .get(i)
                .is_some_and(|l| matches!(l.kind.as_str(), "TF" | "CF"))
    }

    pub(super) fn toggle_obs(&mut self) -> Result<(), String> {
        if !self.gps.installed
            || self.panel.is_none_or(|p| p.source != Source::GPS)
            || !self.obs_available()
        {
            return Err("OBS requires GPS and a waypoint before final".into());
        }
        if self.gps.obs.take().is_none() {
            self.gps.obs = Some(normalize_heading(
                self.route.legs[self.nav_index()].course_true - self.mag_var,
            ));
        }
        Ok(())
    }

    pub(super) fn ground_speed(&self) -> f64 {
        let tas = AIRCRAFT.tas(self.speed, self.altitude);
        let wind = self.controls.wind_kt;
        let relative = (self.controls.wind_from_deg - self.heading).to_radians();
        (tas - wind * relative.cos()).hypot(wind * relative.sin())
    }

    // GTN 6.10 retains the intervening fixes and constraints, while the
    // navigator tracks the extended inbound course to the FAF.
    fn vector_faf(&self) -> Option<&Leg> {
        let at = self.route.faf?;
        (self.gps.vectors && self.nav_index() < at).then(|| &self.route.legs[at - 1])
    }

    fn destination(&self) -> (&str, Position) {
        if self.direct_entry() {
            return (&self.gps.entry, self.route.start);
        }
        let leg = self
            .vector_faf()
            .unwrap_or(&self.route.legs[self.nav_index()]);
        (&leg.fix, leg.end)
    }

    pub(super) fn readout(&self, g: &Guidance<'_>) -> Option<Readout<'_>> {
        if !self.gps.installed {
            return None;
        }
        let i = self.nav_index();
        let (fix, end) = self.destination();
        let from_fix = if self.direct_entry() {
            "DCT"
        } else if self.vector_faf().is_some() {
            "VTF"
        } else if i == 0 {
            &self.gps.entry
        } else {
            &self.route.legs[i - 1].fix
        };
        let waypoint = !matches!(g.kind, "CA" | "VA" | "FA" | "CI" | "VI");
        let distance_nm = waypoint.then(|| self.pos.distance(end));
        let gs = self.ground_speed();
        let needle = self.gps_needle(g);
        let approach = Self::active_approach(needle);
        Some(Readout {
            fix,
            from_fix,
            needle,
            gp_deviation_ft: self.gp_deviation(g, needle),
            approach,
            mode: if approach.is_some() {
                "APR"
            } else {
                needle.phase
            },
            distance_nm,
            bearing_deg: distance_nm
                .filter(|&d| d > 1e-6)
                .map(|_| normalize_heading(self.pos.bearing(end) - self.mag_var)),
            ete_s: distance_nm
                .filter(|_| gs > 0. && !self.waiting_toga && needle.from != Some(true))
                .map(|d| 3600. * d / gs),
            suspended: self.waiting_toga,
            obs: self.gps.obs.is_some(),
            can_obs: self.obs_available() && self.panel.is_some_and(|p| p.source == Source::GPS),
            advisory: self.gps.approach == Some("LNAV+V"),
        })
    }

    fn active_approach(n: Needle) -> Option<&'static str> {
        match n.phase {
            "ENR" | "TERM" | "MAPR" | "APR" | "" => None,
            phase => Some(phase),
        }
    }

    pub(super) fn final_slope(&self, g: &Guidance<'_>) -> Option<f64> {
        let i = self.nav_index();
        let at = self.route.faf?;
        let leg = self.route.legs.get(i.max(at))?;
        let (a, b) = leg.profile?;
        // Extend the validated final slope behind the FAF for intercept.
        // Before the FAF the step-downs are separate VNAV targets.
        let remaining = if i >= at {
            g.distance_nm
        } else {
            self.distance_to(g, at)
        };
        Some(b + (a - b) * remaining / leg.length)
    }

    fn gp_deviation(&self, g: &Guidance<'_>, needle: Needle) -> Option<f64> {
        if !self.gp_available(needle) {
            return None;
        }
        Some(self.altitude - self.final_slope(g)?)
    }

    pub(super) fn gp_available(&self, n: Needle) -> bool {
        !self.waiting_toga
            && !self.missed
            && self.nav_index() >= self.route.final_start
            && self.route.glide_error.is_none()
            && n.fraction().is_some_and(|v| v.abs() <= 1.)
            && Self::active_approach(n).is_some()
            && self.gps.service().is_some()
    }

    fn sensitivity(&self, g: &Guidance<'_>) -> (&'static str, f64) {
        let i = self.nav_index();
        if self.missed {
            // 400W p.90. Straight-out first segment, then terminal on turning.
            if let Some(map) = self.route.map
                && i == map + 1
                && matches!(g.kind, "TF" | "CF" | "CA" | "FA")
                && difference(
                    self.route.legs[map].course_true,
                    self.route.legs[i].course_true,
                )
                .abs()
                    < 3.
            {
                return ("MAPR", 0.3);
            }
            return ("TERM", 1.);
        }
        let range = self.pos.x.hypot(self.pos.z);
        if range > 30. {
            return ("ENR", 1. + (range - 30.).min(1.));
        }
        let Some(faf) = self.route.faf else {
            return ("TERM", 1.);
        };
        if self.receiver.source != Source::GPS || self.gps.obs.is_some() || self.direct_entry() {
            return ("TERM", 1.);
        }
        let phase = if self.route.glide_error.is_none() {
            self.gps.approach
        } else {
            self.gps.fallback
        }
        .unwrap_or("APR");
        let precision = matches!(phase, "LPV" | "L/VNAV");
        if i >= faf {
            let scale = if precision && let Some(map) = self.route.map {
                angular(self.distance_to(g, map)).min(0.3)
            } else {
                0.3
            };
            return (phase, scale);
        }
        if self.gps.vectors
            && precision
            && let Some(map) = self.route.map
        {
            return (phase, angular(self.distance_to(g, map)).min(1.));
        }
        if i + 1 != faf
            || g.distance_nm > 2.
            || difference(self.track, self.route.legs[i].course_true).abs() > 45.
        {
            return ("TERM", 1.);
        }
        let full = if precision { self.gps.angular_faf } else { 0.3 };
        (phase, full + (1. - full) * g.distance_nm / 2.)
    }

    fn distance_to(&self, g: &Guidance<'_>, end: usize) -> f64 {
        g.distance_nm
            + self.route.legs[self.nav_index() + 1..=end]
                .iter()
                .map(|l| l.length)
                .sum::<f64>()
    }

    pub(super) fn gps_needle(&self, g: &Guidance<'_>) -> Needle {
        let (phase, scale) = self.sensitivity(g);
        let mut course = g.course_deg;
        let mut xtk = g.xtk_nm;
        let mut from = match g.kind {
            "CA" | "VA" | "VI" | "CI" => None,
            "FA" => Some(true),
            _ => Some(self.waiting_toga),
        };
        if let Some(faf) = self.vector_faf() {
            let inbound = faf.guidance(self.pos, self.mag_var, 1);
            course = inbound.course_deg;
            xtk = inbound.xtk_nm;
        }
        if let Some(obs) = self.gps.obs {
            course = obs;
            let (_, end) = self.destination();
            let (s, c) = (course + self.mag_var).to_radians().sin_cos();
            xtk = (self.pos.x - end.x) * c + (self.pos.z - end.z) * s;
            from = Some((self.pos.x - end.x) * s - (self.pos.z - end.z) * c > 0.);
        }
        Needle {
            course_deg: course,
            steering_course: course,
            scale,
            phase,
            deviation: Some(xtk),
            displacement_nm: xtk,
            from,
            range_nm: None,
            flag: None,
        }
    }
}
