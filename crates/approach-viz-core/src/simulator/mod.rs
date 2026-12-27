//! Fixed-step, point-mass procedure trainer in the scene's east/south NM frame.
mod lesson;
mod route;
use lesson::{Lesson, Transmission};
#[cfg(test)]
mod tests;

use crate::coords::{alt_to_y, earth_curvature_drop_nm, normalize_heading};
pub use route::Procedure;
use route::{CAPTURE_NM, Leg, Position, Route};

const DT: f64 = 0.1;
const TURN_DEG_PER_SEC: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
pub enum Lateral {
    HDG,
    NAV,
    LOC,
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
pub enum Vertical {
    ALT,
    VS,
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Controls {
    pub lateral: Lateral,
    pub vertical: Vertical,
    pub heading_deg: f64,
    pub altitude_ft: f64,
    pub vs_fpm: f64,
    pub speed_kt: f64,
    pub wind_from_deg: f64,
    pub wind_kt: f64,
    pub assigned_ft: f64,
}

impl Controls {
    fn validate(&self) -> Result<(), String> {
        for (label, value, min, max) in [
            ("Heading", self.heading_deg, 0., 360.),
            ("Altitude", self.altitude_ft, -1000., 40000.),
            ("Vertical speed", self.vs_fpm, -3000., 3000.),
            ("Airspeed", self.speed_kt, 60., 300.),
            ("Wind direction", self.wind_from_deg, 0., 360.),
            ("Wind speed", self.wind_kt, 0., 50.),
            ("Assigned altitude", self.assigned_ft, -1000., 40000.),
        ] {
            if !(min..=max).contains(&value) {
                return Err(format!("{label} must be between {min} and {max}"));
            }
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Finding {
    pub time_s: f64,
    pub fix: String,
    pub message: String,
}

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Guidance<'a> {
    pub fix: &'a str,
    pub restriction: Option<&'a str>,
    pub course_deg: f64,
    pub distance_nm: f64,
    pub xtk_nm: f64,
}

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Snapshot<'a> {
    pub transmission: Option<&'a Transmission>,
    pub message_id: usize,
    pub bank_deg: f64,
    pub track_deg: f64,
    pub time_s: f64,
    pub heading_deg: f64,
    pub altitude_ft: f64,
    pub vs_fpm: f64,
    pub speed_kt: f64,
    pub controls: Controls,
    pub guidance: Option<Guidance<'a>>,
    pub passed: &'a [String],
    pub findings: &'a [Finding],
    // x, y (1x MSL), z, curvature drop (NM), Three.js yaw (radians).
    pub pose: [f64; 5],
}

#[derive(Default)]
struct Debounce(u8);

impl Debounce {
    // One finding per uninterrupted five-second excursion.
    fn triggered(&mut self, outside: bool) -> bool {
        self.0 = if outside { self.0.saturating_add(1) } else { 0 };
        self.0 == 50
    }
}

pub struct Flight {
    lesson: Lesson,
    bank: f64,
    track: f64,
    route: Route,
    ref_lat: f64,
    mag_var: f64,
    pos: Position,
    heading: f64,
    altitude: f64,
    vs: f64,
    speed: f64,
    controls: Controls,
    ticks: u64,
    passed: Vec<String>,
    findings: Vec<Finding>,
    wrong_bug: Debounce,
    off_altitude: Debounce,
    off_course: Debounce,
}

impl Leg {
    fn guidance(&self, pos: Position, variation: f64) -> Guidance<'_> {
        let dx = pos.x - self.end.x;
        let dz = pos.z - self.end.z;
        let (sin, cos) = self.course_true.to_radians().sin_cos();
        Guidance {
            fix: &self.fix,
            restriction: self.restriction.as_deref(),
            course_deg: normalize_heading(self.course_true - variation),
            distance_nm: dx.hypot(dz),
            xtk_nm: dx * cos + dz * sin,
        }
    }
}

impl Flight {
    pub fn new(procedure: &Procedure, altitude: f64, speed: f64) -> Result<Self, String> {
        let route = procedure.route()?;
        let heading = normalize_heading(route.legs[0].course_true - procedure.mag_var);
        let controls = Controls {
            lateral: Lateral::HDG,
            vertical: Vertical::ALT,
            heading_deg: normalize_heading(heading.round()),
            altitude_ft: altitude,
            vs_fpm: 0.,
            speed_kt: speed,
            wind_from_deg: 0.,
            wind_kt: 0.,
            assigned_ft: altitude,
        };
        controls.validate()?;
        let mut flight = Self {
            lesson: Lesson::default(),
            bank: 0.,
            track: heading + procedure.mag_var,
            pos: route.start,
            route,
            ref_lat: procedure.ref_lat,
            mag_var: procedure.mag_var,
            heading,
            altitude,
            speed,
            vs: 0.,
            controls,
            ticks: 0,
            passed: Vec::new(),
            findings: Vec::new(),
            wrong_bug: Debounce::default(),
            off_altitude: Debounce::default(),
            off_course: Debounce::default(),
        };
        if procedure.lesson {
            flight.begin_lesson();
        }
        Ok(flight)
    }

    pub fn apply(&mut self, controls: Controls) -> Result<(), String> {
        controls.validate()?;
        if controls.vertical == Vertical::VS
            && (controls.altitude_ft - self.altitude) * controls.vs_fpm <= 0.
        {
            return Err("Select a vertical speed toward a different altitude".into());
        }
        if !self.lesson.log.is_empty() && controls.assigned_ft != self.controls.assigned_ft {
            return Err("ATC owns the assigned altitude".into());
        }
        if controls.assigned_ft != self.controls.assigned_ft {
            self.wrong_bug = Debounce::default();
            self.off_altitude = Debounce::default();
        }
        self.controls = controls;
        Ok(())
    }

    fn active(&self) -> Option<&Leg> {
        self.route.legs.get(self.passed.len())
    }

    pub fn snapshot(&self) -> Snapshot<'_> {
        let Position { x, z } = self.pos;
        Snapshot {
            transmission: self.lesson.log.last(),
            message_id: self.lesson.log.len().saturating_sub(1),
            bank_deg: self.bank,
            track_deg: self.track,
            time_s: self.ticks as f64 * DT,
            heading_deg: self.heading,
            altitude_ft: self.altitude,
            vs_fpm: self.vs,
            speed_kt: self.speed,
            controls: self.controls,
            guidance: self
                .active()
                .map(|leg| leg.guidance(self.pos, self.mag_var)),
            findings: &self.findings,
            passed: &self.passed,
            pose: [
                x,
                alt_to_y(self.altitude, 1.),
                z,
                earth_curvature_drop_nm(x, z, self.ref_lat),
                -(self.heading + self.mag_var).to_radians(),
            ],
        }
    }

    fn desired_heading(&self, leg: &Leg) -> f64 {
        let c = self.controls;
        let lookahead = match c.lateral {
            Lateral::HDG => return c.heading_deg,
            Lateral::NAV => 0.9,
            Lateral::LOC => 0.5,
        };
        let guidance = leg.guidance(self.pos, self.mag_var);
        let (sin, cos) = leg.course_true.to_radians().sin_cos();
        let remaining = (leg.end.x - self.pos.x) * sin - (leg.end.z - self.pos.z) * cos;
        // Intercept a point on the inbound line, never beyond the fix.
        let track = if remaining > 0. {
            guidance.course_deg - guidance.xtk_nm.atan2(remaining.min(lookahead)).to_degrees()
        } else {
            (leg.end.x - self.pos.x)
                .atan2(self.pos.z - leg.end.z)
                .to_degrees()
                - self.mag_var
        };
        let crosswind = c.wind_kt * (c.wind_from_deg - track).to_radians().sin();
        track + (crosswind / self.speed).asin().to_degrees()
    }

    fn move_aircraft(&mut self, target: f64) {
        let c = self.controls;
        let turn = normalize_heading(target - self.heading + 180.) - 180.;
        let limit = TURN_DEG_PER_SEC * DT;
        let rate = turn.clamp(-limit, limit) / DT;
        self.bank = (rate.to_radians() * self.speed * 0.514444 / 9.80665)
            .atan()
            .to_degrees();
        self.heading = normalize_heading(self.heading + rate * DT);
        self.speed += (c.speed_kt - self.speed).clamp(-2. * DT, 2. * DT);
        let (east, north) = (self.heading + self.mag_var).to_radians().sin_cos();
        let (from_east, from_north) = (c.wind_from_deg + self.mag_var).to_radians().sin_cos();
        self.track = normalize_heading(
            (self.speed * east - c.wind_kt * from_east)
                .atan2(self.speed * north - c.wind_kt * from_north)
                .to_degrees(),
        );
        self.pos.x += (self.speed * east - c.wind_kt * from_east) * DT / 3600.;
        self.pos.z -= (self.speed * north - c.wind_kt * from_north) * DT / 3600.;

        let delta = c.altitude_ft - self.altitude;
        self.vs = match c.vertical {
            Vertical::ALT => (delta * 6.).clamp(-1200., 1200.),
            Vertical::VS => c.vs_fpm,
        };
        let change = self.vs * DT / 60.;
        if delta.abs() <= change.abs().max(0.5) {
            self.altitude = c.altitude_ft;
            self.vs = 0.;
            self.controls.vertical = Vertical::ALT;
        } else {
            self.altitude += change;
        }
    }

    fn record(&mut self, message: String) {
        self.findings.push(Finding {
            time_s: self.ticks as f64 * DT,
            fix: self.route.legs[self.passed.len()].fix.clone(),
            message,
        });
    }

    /// One decisecond. Returns true only on the step capturing the final fix.
    pub fn step(&mut self) -> bool {
        let Some(leg) = self.active() else {
            return false;
        };
        self.move_aircraft(self.desired_heading(leg));
        self.ticks += 1;
        let g = self.route.legs[self.passed.len()].guidance(self.pos, self.mag_var);
        let (xtk, distance) = (g.xtk_nm, g.distance_nm);
        let assigned = self.controls.assigned_ft;
        if self
            .wrong_bug
            .triggered((self.controls.altitude_ft - assigned).abs() > 1.)
        {
            self.record(format!(
                "ALT bug {:.0} ft differs from assigned {assigned:.0} ft",
                self.controls.altitude_ft
            ));
        }
        if self
            .off_altitude
            .triggered((self.altitude - assigned).abs() > 200.)
        {
            self.record(format!(
                "Off altitude at {:.0} ft, assigned {assigned:.0} ft",
                self.altitude
            ));
        }
        if !self.lesson.log.is_empty() {
            self.lesson_tick(xtk, self.altitude - assigned);
        }
        if (self.lesson.log.is_empty() || self.lesson.log.len() >= 3)
            && self.off_course.triggered(xtk.abs() > 0.5)
        {
            self.record(format!(
                "Off course by {:.2} NM {}",
                xtk.abs(),
                if xtk > 0. { "right" } else { "left" }
            ));
        }
        if distance <= CAPTURE_NM {
            self.passed
                .push(self.route.legs[self.passed.len()].fix.clone());
            return self.active().is_none();
        }
        false
    }
}
