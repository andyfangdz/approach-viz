//! Fixed-step, point-mass procedure trainer in the scene's east/south NM frame.
mod aircraft;
mod autopilot;
pub use autopilot::{Action, Panel, Unit};
mod lesson;
mod navigation;
mod phraseology;
mod radios;
use navigation::{Needle, Receiver};
const ALTIMETER: f64 = 29.92;
use aircraft::AIRCRAFT;
mod route;
use lesson::{Lesson, Transmission};
#[cfg(test)]
mod tests;

use crate::coords::{alt_to_y, earth_curvature_drop_nm, normalize_heading};
pub use route::Procedure;
use route::{CAPTURE_NM, Leg, Position, Route};

const DT: f64 = 0.1;

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
pub enum Lateral {
    ROL,
    TRK,
    LVL,
    HDG,
    NAV,
    LOC,
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
pub enum Vertical {
    PIT,
    IAS,
    ALTS,
    VNAV,
    GP,
    LVL,
    ALT,
    VS,
    GS,
    // Idealized descent reference for route verification without a panel.
    PROFILE,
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
    fn validate(&self, altitude: f64) -> Result<(), String> {
        // Validate before indexing the performance tables on initial launch.
        if !(-1000.0..=AIRCRAFT.ceiling()).contains(&altitude) {
            return Err(format!(
                "Altitude must be between -1000 and {} ft",
                AIRCRAFT.ceiling()
            ));
        }
        for (label, value, min, max) in [
            ("Heading", self.heading_deg, 0., 360.),
            ("Altitude", self.altitude_ft, -1000., AIRCRAFT.ceiling()),
            (
                "Vertical speed",
                self.vs_fpm,
                -AIRCRAFT.max_descent_fpm,
                AIRCRAFT.climb(0.).1,
            ),
            (
                "Airspeed",
                self.speed_kt,
                AIRCRAFT.min_kias,
                AIRCRAFT.max_kias(altitude).floor(),
            ),
            ("Wind direction", self.wind_from_deg, 0., 360.),
            ("Wind speed", self.wind_kt, 0., 50.),
            (
                "Assigned altitude",
                self.assigned_ft,
                -1000.,
                AIRCRAFT.ceiling(),
            ),
        ] {
            if !(min..=max).contains(&value) {
                return Err(format!("{label} must be between {min} and {max}"));
            }
        }
        let available = AIRCRAFT.available_fpm(altitude, self.speed_kt);
        if self.vertical == Vertical::VS && self.vs_fpm > available {
            return Err(format!(
                "Climb limited to {:.0} ft/min at selected airspeed",
                available.floor()
            ));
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
    pub kind: &'a str,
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
    pub needle: Option<Needle>,
    pub radios: &'a radios::Stack,
    pub nav2: Option<Needle>,
    pub idents: [Option<navigation::Ident<'a>>; 2],
    pub altimeter: f64,
    pub station: Option<&'a str>,
    pub profile_valid: bool,
    pub service: Option<&'a str>,
    pub waiting_toga: bool,
    pub missed: bool,
    pub gs_error: Option<&'a str>,
    pub deviation_ft: Option<f64>,
    pub briefing: Option<&'a str>,
    pub transmission: Option<&'a Transmission>,
    pub message_id: usize,
    pub bank_deg: f64,
    pub track_deg: f64,
    pub time_s: f64,
    pub heading_deg: f64,
    pub altitude_ft: f64,
    pub vs_fpm: f64,
    pub speed_kt: f64,
    pub tas_kt: f64,
    pub max_kias: f64,
    pub cruise_power: Option<[f64; 2]>,
    pub controls: Controls,
    pub panel: Option<Panel>,
    pub director: Option<[f64; 2]>,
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

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct MissedCrossing {
    pub time_s: f64,
    pub index: usize,
    pub kind: String,
    pub restriction: String,
    pub assigned_ft: f64,
    pub selected_ft: f64,
    pub altitude_ft: f64,
    pub met: bool,
    pub performance_limited: bool,
}

// Independent full-power Vy reference, also used for vertical-only checks.
fn climb_tick(altitude: f64, target: f64) -> f64 {
    let rate = if target < altitude {
        AIRCRAFT.max_descent_fpm
    } else {
        AIRCRAFT.climb(altitude).1
    };
    let step = rate * DT / 60.;
    if (target - altitude).abs() <= step {
        target
    } else {
        altitude + (target - altitude).signum() * step
    }
}

#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct ClimbStep {
    pub sequence: i32,
    pub altitude_ft: f64,
    pub time_s: f64,
    pub met: bool,
}

impl Procedure {
    /// Time to reach each target from the sourced MAP altitude, without
    /// assuming any lateral distance, intercept, waypoint or hold.
    pub fn missed_climb(&self) -> Result<Vec<ClimbStep>, String> {
        let (map, legs) = self.missed_segment()?.split_first().unwrap();
        let mut altitude = map.restriction(None)?.ok_or("Missing MAP altitude")?.target;
        let mut ticks = 0;
        let mut steps = Vec::new();
        for leg in legs {
            let Some(r) = leg.restriction(Some(altitude))? else {
                continue;
            };
            while altitude != r.target {
                altitude = climb_tick(altitude, r.target);
                ticks += 1;
            }
            steps.push(ClimbStep {
                sequence: leg.sequence,
                altitude_ft: altitude,
                time_s: ticks as f64 * DT,
                met: r.met(altitude),
            });
        }
        Ok(steps)
    }
}

pub struct Flight {
    receiver: Receiver,
    radios: radios::Radios,
    panel: Option<Panel>,
    cursor: usize,
    waiting_toga: bool,
    missed: bool,
    turn: Option<String>,
    restriction_misses: u32,
    missed_crossings: Vec<MissedCrossing>,
    climb_reference: f64,
    lesson: Lesson,
    bank: f64,
    track: f64,
    route: Route,
    ref_lat: f64,
    ref_lon: f64,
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
    fn guidance(&self, pos: Position, variation: f64, cursor: usize) -> Guidance<'_> {
        let point = self.path[cursor];
        let course = if self.path.len() > 2 {
            self.path[cursor - 1].bearing(point)
        } else {
            self.course_true
        };
        let (sin, cos) = course.to_radians().sin_cos();
        let remaining = (point.x - pos.x) * sin - (point.z - pos.z) * cos;
        let distance_nm = remaining.max(0.) + self.remaining[cursor];
        Guidance {
            fix: &self.fix,
            kind: &self.kind,
            restriction: self.restriction.as_ref().map(|r| r.label.as_str()),
            course_deg: normalize_heading(course - variation),
            distance_nm,
            xtk_nm: (pos.x - point.x) * cos + (pos.z - point.z) * sin,
        }
    }
    fn reference(&self, distance: f64) -> Option<f64> {
        self.profile
            .map(|(a, b)| b + (a - b) * (distance / self.length).clamp(0., 1.))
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
        controls.validate(altitude)?;
        let mut flight = Self {
            receiver: Receiver::new(procedure)?,
            radios: radios::Radios::new(
                procedure,
                procedure
                    .station
                    .as_ref()
                    .and_then(|s| s.course)
                    .unwrap_or_else(|| {
                        normalize_heading(
                            route.legs[route.map.unwrap_or(route.legs.len() - 1)].course_true
                                - procedure.mag_var,
                        )
                    })
                    .round(),
            )?,
            panel: None,
            cursor: 1,
            waiting_toga: false,
            missed: false,
            turn: None,
            restriction_misses: 0,
            missed_crossings: Vec::new(),
            climb_reference: altitude,
            lesson: Lesson::default(),
            bank: 0.,
            track: heading + procedure.mag_var,
            pos: route.start,
            route,
            ref_lat: procedure.ref_lat,
            ref_lon: procedure.ref_lon,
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
            flight.begin_lesson(procedure)?;
        }
        Ok(flight)
    }

    pub fn apply(&mut self, controls: Controls) -> Result<(), String> {
        controls.validate(self.altitude)?;
        if self.panel.is_some()
            || !matches!(
                controls.vertical,
                Vertical::ALT | Vertical::VS | Vertical::GS | Vertical::GP | Vertical::PROFILE
            )
            || !matches!(controls.lateral, Lateral::NAV | Lateral::LOC | Lateral::HDG)
        {
            return Err("Use controller events for panel flights".into());
        }
        if controls.lateral == Lateral::LOC
            && (!matches!(
                self.receiver.source,
                autopilot::Source::LOC | autopilot::Source::BC
            ) || self
                .receiver
                .station
                .as_ref()
                .is_none_or(|(s, _)| s.width_deg.is_none()))
        {
            return Err("LOC requires a localizer station".into());
        }
        if matches!(
            controls.vertical,
            Vertical::GS | Vertical::GP | Vertical::PROFILE
        ) {
            if controls.vertical == Vertical::PROFILE {
                if self.lesson.approach.is_some() {
                    return Err("Profile verification requires a headless route".into());
                }
            } else if self.receiver.service.is_none()
                || (self.receiver.service == Some("GS")) != (controls.vertical == Vertical::GS)
            {
                return Err("Vertical mode unavailable on this procedure".into());
            }
            if let Some(error) = &self.route.glide_error {
                return Err(error.clone());
            }
            if self.missed || self.waiting_toga {
                return Err("GS unavailable after MAP".into());
            }
        }
        if controls.vertical == Vertical::VS
            && (controls.altitude_ft - self.altitude) * controls.vs_fpm <= 0.
        {
            return Err("Select a vertical speed toward a different altitude".into());
        }
        if (self.missed || self.lesson.approach.is_some())
            && controls.assigned_ft != self.controls.assigned_ft
        {
            return Err("ATC owns the assigned altitude".into());
        }
        if controls.assigned_ft != self.controls.assigned_ft {
            self.wrong_bug = Debounce::default();
            self.off_altitude = Debounce::default();
        }
        self.controls = controls;
        Ok(())
    }

    // A runway's VDA crossing height on a lateral-only procedure is not
    // a clearance or requirement to descend below MDA during missed practice.
    fn reference_only_map(&self) -> bool {
        self.panel.is_some()
            && self.route.map == Some(self.passed.len())
            && (self.receiver.service.is_none() || self.route.glide_error.is_some())
    }

    fn active(&self) -> Option<&Leg> {
        self.route.legs.get(self.passed.len())
    }

    pub fn snapshot(&self) -> Snapshot<'_> {
        let Position { x, z } = self.pos;
        let tas = AIRCRAFT.tas(self.speed, self.altitude);
        let guidance = self.active().map(|leg| {
            let mut g = leg.guidance(self.pos, self.mag_var, self.cursor);
            if self.reference_only_map() {
                g.restriction = None;
            }
            g
        });
        let ids = [self.ident(0), self.ident(1)];
        Snapshot {
            radios: &self.radios.stack,
            nav2: guidance.as_ref().map(|g| self.radio_needle(g, 1)),
            station: ids[0].as_ref().map(|id| id.name),
            idents: ids,
            waiting_toga: self.waiting_toga,
            missed: self.missed,
            altimeter: ALTIMETER,
            needle: guidance.as_ref().map(|g| self.needle(g)),

            profile_valid: self.route.glide_error.is_none(),
            service: self.selected_service(),
            gs_error: if self.selected_service().is_none()
                || self.missed
                || self.waiting_toga
                || self.panel.is_some_and(|p| p.source != self.receiver.source)
            {
                None
            } else {
                self.route.glide_error.as_deref()
            },
            deviation_ft: self.deviation(),
            transmission: self.received(),
            briefing: self.lesson.briefing.as_deref(),
            message_id: self.lesson.log.len().saturating_sub(1),
            bank_deg: self.bank,
            track_deg: self.track,
            time_s: self.ticks as f64 * DT,
            heading_deg: self.heading,
            altitude_ft: self.altitude,
            vs_fpm: self.vs,
            speed_kt: self.speed,
            tas_kt: tas,
            max_kias: AIRCRAFT.max_kias(self.altitude).floor(),
            cruise_power: if self.vs == 0. {
                AIRCRAFT.cruise_power(self.altitude, tas)
            } else {
                None
            },
            controls: self.controls,
            panel: self.panel,
            director: self.director_cue(),
            guidance,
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

    fn desired_heading(&self, leg: &Leg, tas: f64) -> f64 {
        let c = self.controls;
        if let Some(target) = self.panel.and_then(|p| p.heading(c, self.heading, tas)) {
            return target;
        }
        let lookahead = match c.lateral {
            Lateral::ROL | Lateral::TRK | Lateral::LVL => unreachable!(),
            Lateral::HDG => {
                return self
                    .panel
                    .and_then(|p| {
                        p.dg_target(
                            c,
                            self.needle(&leg.guidance(self.pos, self.mag_var, self.cursor)),
                        )
                    })
                    .unwrap_or(c.heading_deg);
            }
            Lateral::NAV => 0.9,
            Lateral::LOC => 0.5,
        };
        let guidance = leg.guidance(self.pos, self.mag_var, self.cursor);
        if matches!(leg.kind.as_str(), "VI" | "VA") {
            return guidance.course_deg;
        }
        let n = self.needle(&guidance);
        let track = if n.range_nm.is_some() {
            if n.flag.is_some() {
                return self.heading;
            }
            let sense = if self.panel.is_some_and(Panel::reverse) {
                -1.
            } else {
                1.
            };
            self.panel
                .and_then(|p| p.dg_target(c, n))
                .unwrap_or(n.steering_course)
                - (sense * n.displacement_nm)
                    .atan2(lookahead)
                    .to_degrees()
                    .clamp(-30., 30.)
        } else if matches!(leg.kind.as_str(), "CA" | "FA" | "CI") {
            guidance.course_deg
        } else if leg.path.len() > 2 {
            // Aim a short distance along the sampled curve, across chord boundaries.
            let mut target = leg.path[self.cursor];
            for next in &leg.path[self.cursor + 1..] {
                if self.pos.distance(target) >= 0.28 {
                    break;
                }
                target = *next;
            }
            self.pos.bearing(target) - self.mag_var
        } else if guidance.distance_nm > 0. {
            guidance.course_deg
                - guidance
                    .xtk_nm
                    .atan2(guidance.distance_nm.min(lookahead))
                    .to_degrees()
        } else {
            self.pos.bearing(leg.end) - self.mag_var
        };
        let crosswind = c.wind_kt * (c.wind_from_deg - track).to_radians().sin();
        track + (crosswind / tas).asin().to_degrees()
    }

    fn move_aircraft(&mut self, target: f64, tas: f64) {
        let c = self.controls;
        let mut turn = normalize_heading(target - self.heading + 180.) - 180.;
        if self.panel.is_some_and(|p| !p.ap)
            || !self.waiting_toga && (turn.abs() < 8. || c.lateral == Lateral::HDG)
        {
            self.turn = None;
        }
        match self.turn.as_deref().filter(|_| !self.waiting_toga) {
            Some("L") if turn > 0. => turn -= 360.,
            Some("R") if turn < 0. => turn += 360.,
            _ => {}
        }
        let limit = AIRCRAFT.standard_rate * DT;
        let rate = turn.clamp(-limit, limit) / DT;
        self.bank = (rate.to_radians() * tas * 0.514444 / 9.80665)
            .atan()
            .to_degrees();
        self.heading = normalize_heading(self.heading + rate * DT);
        let (east, north) = (self.heading + self.mag_var).to_radians().sin_cos();
        let (from_east, from_north) = (c.wind_from_deg + self.mag_var).to_radians().sin_cos();
        self.track = normalize_heading(
            (tas * east - c.wind_kt * from_east)
                .atan2(tas * north - c.wind_kt * from_north)
                .to_degrees(),
        );
        self.pos.x += (tas * east - c.wind_kt * from_east) * DT / 3600.;
        self.pos.z -= (tas * north - c.wind_kt * from_north) * DT / 3600.;

        let altitude = self.altitude;
        if let Some(p) = self.panel {
            self.panel_vertical(p);
        } else {
            self.direct_vertical();
        }
        if self.altitude != altitude {
            let max = AIRCRAFT.max_kias(self.altitude).floor();
            if self.missed && c.speed_kt == AIRCRAFT.climb(altitude).0 {
                self.controls.speed_kt = AIRCRAFT.climb(self.altitude).0;
            }
            self.controls.speed_kt = self.controls.speed_kt.min(max);
            if let Some(p) = &mut self.panel {
                p.update_targets(&mut self.controls, altitude, self.altitude, self.missed);
            }
        }
    }

    fn direct_vertical(&mut self) {
        let c = self.controls;
        let delta = c.altitude_ft - self.altitude;
        let requested = match c.vertical {
            Vertical::GS | Vertical::GP | Vertical::PROFILE => {
                let leg = self.active().expect("active GS leg");
                let distance = leg
                    .guidance(self.pos, self.mag_var, self.cursor)
                    .distance_nm;
                let target = leg.reference(distance).expect("validated GS profile");
                (target - self.altitude) * 60. / DT
            }
            Vertical::VS => c.vs_fpm,
            Vertical::ALT if self.missed => delta * 60. / DT,
            Vertical::ALT => (delta * 6.).max(-AIRCRAFT.descent_fpm),
            _ => unreachable!(),
        };
        self.vs = AIRCRAFT.limit_rate(self.altitude, self.speed, requested);
        let change = self.vs * DT / 60.;
        if !matches!(c.vertical, Vertical::GS | Vertical::GP | Vertical::PROFILE)
            && delta.abs() <= change.abs().max(0.01)
        {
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

    fn climb_target(&self) -> f64 {
        let remaining = &self.route.legs[self.passed.len()..];
        remaining
            .iter()
            .find_map(|l| l.restriction.as_ref().map(|r| r.target))
            .expect("terminating hold altitude")
    }

    fn select_climb(&mut self) {
        let target = self.climb_target();
        self.controls.altitude_ft = target;
        self.controls.assigned_ft = target;
        self.controls.speed_kt = AIRCRAFT.climb(self.altitude).0;
        self.controls.vs_fpm = 0.;
        self.controls.vertical = Vertical::ALT;
        self.controls.lateral = Lateral::NAV;
        self.sync_missed();
    }

    pub fn waiting_toga(&self) -> bool {
        self.waiting_toga
    }

    pub fn toga(&mut self) -> Result<(), String> {
        if !self.waiting_toga {
            return Err("TOGA requires MAP passage during missed practice".into());
        }
        self.waiting_toga = false;
        self.missed = true;
        self.climb_reference = self.altitude;
        self.select_climb();
        Ok(())
    }

    fn sequence(&mut self) {
        let index = self.passed.len();
        let leg = &self.route.legs[index];
        let fix = leg.fix.clone();
        if let Some(r) = &leg.restriction
            && !self.reference_only_map()
        {
            let met = r.met(self.altitude);
            // The independent reference starts at TOGA and follows each
            // assignment. Never rebase it on a pilot's low intermediate crossing.
            let performance_limited =
                self.missed && r.below(self.altitude) && r.below(self.climb_reference);
            if self.missed {
                self.missed_crossings.push(MissedCrossing {
                    time_s: self.ticks as f64 * DT,
                    index,
                    kind: leg.kind.clone(),
                    restriction: r.label.clone(),
                    assigned_ft: self.controls.assigned_ft,
                    selected_ft: self.controls.altitude_ft,
                    altitude_ft: self.altitude,
                    met,
                    performance_limited,
                });
            }
            if !met && !performance_limited {
                self.restriction_misses += 1;
                self.record(format!(
                    "Crossed at {:.0} ft, required {}",
                    self.altitude, r.label
                ));
            }
        }
        if Some(index) == self.route.map {
            self.finish_handoff();
        }
        self.passed.push(fix);
        self.cursor = 1;
        let Some(next) = self.active() else { return };
        self.turn = if matches!(next.kind.as_str(), "DF" | "CF" | "VI" | "VA" | "CI") {
            next.direction.clone()
        } else {
            None
        };
        if Some(index) == self.route.map {
            self.waiting_toga = true;
            self.controls.vertical = Vertical::ALT;
            self.controls.altitude_ft = self.altitude;
            self.controls.lateral = Lateral::HDG;
            self.controls.heading_deg = self.heading;
            self.sync_missed();
            if self.lesson.approach.is_some() {
                // One clearance and readback, even if a short leg sequences
                // before the acknowledgement deadline.
                let steps = self.route.legs[index + 1..]
                    .iter()
                    .filter_map(|leg| {
                        let r = leg.restriction.as_ref()?;
                        let action = if leg.hold { "Hold at " } else { "" };
                        Some(format!("{action}{} {}", leg.fix, r.label))
                    })
                    .collect::<Vec<_>>();
                self.transmit(
                    phraseology::missed(),
                    format!("Select TOGA. {}.", steps.join(" → ")),
                );
            }
        } else if self.missed {
            self.select_climb();
        }
    }

    /// One decisecond. Completion is a single edge at the last fix.
    pub fn step(&mut self) -> bool {
        if self.active().is_none() {
            return false;
        }
        self.panel_tick();
        let speed_target = self
            .panel
            .filter(|p| p.ap && self.controls.vertical == Vertical::IAS)
            .map_or(self.controls.speed_kt, |p| p.ias);
        self.speed += (speed_target - self.speed).clamp(-2. * DT, 2. * DT);
        let tas = AIRCRAFT.tas(self.speed, self.altitude);
        let target = if self.panel.is_some_and(|p| !p.ap) {
            self.heading
        } else {
            self.desired_heading(self.active().unwrap(), tas)
        };
        self.move_aircraft(target, tas);
        self.ticks += 1;
        let leg = &self.route.legs[self.passed.len()];
        if !self.waiting_toga {
            while self.cursor + 1 < leg.path.len() {
                let point = leg.path[self.cursor];
                let from = leg.path[self.cursor - 1];
                let abeam = (self.pos.x - point.x) * (point.x - from.x)
                    + (self.pos.z - point.z) * (point.z - from.z)
                    >= 0.;
                if self.pos.distance(point) > 0.13 && (!abeam || self.pos.distance(point) > 0.5) {
                    break;
                }
                self.cursor += 1;
            }
        }
        let g = leg.guidance(self.pos, self.mag_var, self.cursor);
        let needle = self.needle(&g);
        let lesson = self.lesson.approach.is_some();
        // A heading pilot may monitor the radio while flying a GPS feeder.
        // The clearance is for the feeder until the final course join.
        let feeder = self.passed.len() < self.route.final_start;
        let grade = if feeder && self.controls.lateral == Lateral::HDG {
            self.gps_needle(&g)
        } else {
            needle
        };
        let distance = g.distance_nm;
        let reached = distance <= leg.length;
        if lesson {
            self.update_entry(reached, needle);
        }
        let leg = &self.route.legs[self.passed.len()];
        let assigned = self.controls.assigned_ft;
        let approach = (self.lesson.started || !lesson) && !self.missed && !self.waiting_toga;
        // Grade the nominal climb, independently of the pilot's selected bug.
        // Comparing to the destination altitude would penalize every normal climb.
        let reference = if self.missed {
            self.climb_reference = climb_tick(self.climb_reference, assigned);
            Some(self.climb_reference)
        } else if approach {
            leg.reference(distance)
        } else {
            None
        };
        let vertical = self.altitude - reference.unwrap_or(assigned);
        let captured = if matches!(leg.kind.as_str(), "CI" | "VI") {
            let next = &self.route.legs[self.passed.len() + 1];
            let (s, c) = next.course_true.to_radians().sin_cos();
            let side = |p: Position| (p.x - next.end.x) * c + (p.z - next.end.z) * s;
            (side(leg.path[0]) * side(self.pos) <= 0. || side(self.pos).abs() < 0.05)
                && (next.end.x - self.pos.x) * s - (next.end.z - self.pos.z) * c > 0.
        } else if matches!(leg.kind.as_str(), "CA" | "VA" | "FA") {
            self.altitude >= leg.restriction.as_ref().unwrap().target
        } else if self.route.map == Some(self.passed.len()) {
            // Normal fix anticipation must never release TOGA before passing the MAP.
            distance == 0. && self.pos.distance(leg.end) <= 0.1
        } else {
            let radius = if leg.hold { 0.12 } else { CAPTURE_NM };
            self.cursor + 1 == leg.path.len() && self.pos.distance(leg.end) <= radius
        };
        let monitoring = !self.waiting_toga
            && !(approach
                && (self.route.glide_error.is_some()
                    || self.panel.is_some() && self.receiver.service.is_none())
                && self.route.map.is_some());
        if self.wrong_bug.triggered(
            monitoring
                && (self.missed || !lesson && reference.is_none())
                && (self.controls.altitude_ft - assigned).abs() > 1.,
        ) {
            self.record(format!(
                "ALT bug {:.0} ft differs from assigned {assigned:.0} ft",
                self.controls.altitude_ft
            ));
        }
        if self
            .off_altitude
            .triggered(monitoring && vertical.abs() > 200.)
        {
            self.record(format!("Off vertical target by {vertical:.0} ft"));
        }
        let required_source = self
            .panel
            .is_some_and(|p| !self.missed && !feeder && p.source != self.receiver.source);
        let lateral_bad = required_source || grade.fraction().is_none_or(|v| v.abs() > 0.5);
        if lesson {
            self.lesson_tick(grade, lateral_bad, vertical, monitoring);
        }
        if self.off_course.triggered(
            !self.waiting_toga
                && (!lesson || self.lesson.established || self.lesson.started)
                && lateral_bad,
        ) {
            self.record(if required_source {
                "Select the published final source".into()
            } else if let Some(v) = grade.fraction() {
                format!(
                    "Off course by {:.0}% of full scale {}",
                    100. * v.abs(),
                    if v > 0. { "right" } else { "left" }
                )
            } else {
                grade.flag.unwrap_or("Navigation signal invalid").into()
            });
        }
        if captured && !self.waiting_toga {
            if self.active().is_some_and(|leg| {
                leg.kind == "HA"
                    && leg.restriction.as_ref().is_some_and(|r| {
                        (r.bounds.target(self.altitude) - self.altitude).abs() > 1.
                    })
            }) {
                self.cursor = 1;
                return false;
            }
            self.sequence();
            return self.active().is_none();
        }
        false
    }
}
