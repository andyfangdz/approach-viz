use super::aircraft::AIRCRAFT;
use crate::approach_path::{
    ApproachPathLeg, ApproachWaypoint, Vec2, Vec3, build_hold_geometry, build_rf_arc_points,
    resolve_hold_leg_length_nm, resolve_waypoint, waypoint_map,
};
use crate::coords::{lat_lon_to_local, magnetic_to_true_heading, normalize_heading};

pub(super) const CAPTURE_NM: f64 = 0.3;

#[derive(Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct InputLeg {
    #[cfg_attr(feature = "wasm", serde(flatten))]
    pub leg: ApproachPathLeg,
    pub altitude_lower: Option<f64>,
    pub entry_minimum_ft: Option<f64>,
    pub hold_time: Option<f64>,
    pub threshold_elevation_ft: Option<f64>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub is_map: bool,
}
impl std::ops::Deref for InputLeg {
    type Target = ApproachPathLeg;
    fn deref(&self) -> &Self::Target {
        &self.leg
    }
}
#[cfg(test)]
impl std::ops::DerefMut for InputLeg {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.leg
    }
}

#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Procedure {
    pub radio_data: Option<super::radios::RadioData>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub narrow: bool,
    pub gps_installed: Option<bool>,
    pub procedure_id: Option<String>,
    pub approach_type: Option<String>,
    pub station: Option<super::navigation::Station>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub minima: Vec<String>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub lesson: bool,
    pub ref_lat: f64,
    pub ref_lon: f64,
    pub mag_var: f64,
    pub waypoints: Vec<ApproachWaypoint>,
    pub transition: Option<Vec<InputLeg>>,
    pub final_legs: Vec<InputLeg>,
    pub missed_legs: Option<Vec<InputLeg>>,
    pub tch_ft: Option<f64>,
    #[cfg_attr(feature = "wasm", serde(default))]
    pub fly_missed: bool,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Position {
    pub x: f64,
    pub z: f64,
}
impl Position {
    pub fn distance(self, p: Self) -> f64 {
        (self.x - p.x).hypot(self.z - p.z)
    }
    pub fn bearing(self, p: Self) -> f64 {
        normalize_heading((p.x - self.x).atan2(self.z - p.z).to_degrees())
    }
    pub fn offset(self, bearing: f64, distance: f64) -> Self {
        let (s, c) = bearing.to_radians().sin_cos();
        Self {
            x: self.x + s * distance,
            z: self.z - c * distance,
        }
    }
    // Calm-wind rollout after turning from a climb leg onto an intercept.
    // The chord of the turn points along its angular bisector.
    pub(super) fn rollout(
        self,
        heading: f64,
        course: f64,
        direction: Option<&str>,
        altitude: f64,
    ) -> Self {
        let mut turn = normalize_heading(course - heading + 180.) - 180.;
        match direction {
            Some("L") if turn >= 8. => turn -= 360.,
            Some("R") if turn <= -8. => turn += 360.,
            _ => {}
        }
        let tas = AIRCRAFT.tas(AIRCRAFT.climb(altitude).0, altitude);
        let radius = tas / (3600. * AIRCRAFT.standard_rate.to_radians());
        self.offset(
            heading + turn / 2.,
            2. * radius * (turn.abs() / 2.).to_radians().sin(),
        )
    }

    // Intersection of the commanded ray with the inbound half-line ending at the CF fix.
    pub(super) fn intercept(self, course: f64, fix: Self, inbound: f64) -> Result<Self, String> {
        let (s, c) = inbound.to_radians().sin_cos();
        let cross = (self.x - fix.x) * c + (self.z - fix.z) * s;
        let rate = (course - inbound).to_radians().sin();
        let distance = -cross / rate;
        let p = self.offset(course, distance);
        if rate.abs() < 1e-6
            || !distance.is_finite()
            || distance <= 0.
            || (fix.x - p.x) * s - (fix.z - p.z) * c <= CAPTURE_NM
        {
            return Err("No forward course intercept".into());
        }
        Ok(p)
    }
    fn vector(self) -> Vec3 {
        Vec3::new(self.x, 0., self.z)
    }
}

#[derive(Clone, Copy)]
pub(super) struct Bounds(pub f64, pub f64);
impl Bounds {
    pub fn target(self, alt: f64) -> f64 {
        alt.clamp(self.0, self.1)
    }
}

pub(super) struct Restriction {
    pub label: String,
    pub bounds: Bounds,
    pub target: f64,
}

impl Restriction {
    pub fn below(&self, altitude: f64) -> bool {
        altitude < self.bounds.0 - 100.
    }

    pub fn met(&self, altitude: f64) -> bool {
        !self.below(altitude) && altitude <= self.bounds.1 + 100.
    }
}

impl InputLeg {
    pub(super) fn restriction(&self, prior: Option<f64>) -> Result<Option<Restriction>, String> {
        let name = &self.waypoint_name;
        let Some(alt) = self.altitude else {
            if self.altitude_constraint.is_some() || self.altitude_lower.is_some() {
                return Err(format!("Missing altitude at {name}"));
            }
            return Ok(None);
        };
        if !(-1500.0..=60000.0).contains(&alt) {
            return Err(format!("Invalid altitude at {name}"));
        }
        let missed = self.is_missed_approach && !self.is_map;
        if (self.altitude_lower.is_some() && self.altitude_constraint.as_deref() != Some("between"))
            || (missed && self.altitude_constraint.is_none())
        {
            return Err(format!(
                "Ambiguous altitude at {name} (sequence {})",
                self.sequence
            ));
        }
        let (label, bounds) = match self.altitude_constraint.as_deref() {
            Some("+") => (format!("≥{alt}"), Bounds(alt, f64::INFINITY)),
            Some("-") => (format!("≤{alt}"), Bounds(f64::NEG_INFINITY, alt)),
            Some("at") | None => (alt.to_string(), Bounds(alt, alt)),
            Some("between") => {
                let low = self
                    .altitude_lower
                    .filter(|v| (-1500.0..alt).contains(v))
                    .ok_or_else(|| format!("Invalid between altitudes at {name}"))?;
                (format!("{low}–{alt}"), Bounds(low, alt))
            }
            Some(other) => {
                return Err(format!("Unsupported altitude constraint {other} at {name}"));
            }
        };
        // In a climb aim for the published ceiling (including B windows), or
        // the floor for a minimum. A lower subsequent minimum never orders a descent.
        let target = if missed && bounds.1.is_infinite() {
            prior.map_or(alt, |p| p.max(alt))
        } else {
            alt
        };
        AIRCRAFT.check_altitude(target)?;
        if missed && prior.is_some_and(|p| p > target) {
            return Err(format!("Descending missed restriction at {name}"));
        }
        Ok(Some(Restriction {
            label: format!("{label} ft"),
            bounds,
            target,
        }))
    }
}

pub(super) struct Leg {
    pub fix: String,
    pub kind: String,
    pub end: Position,
    pub course_true: f64,
    pub restriction: Option<Restriction>,
    pub path: Vec<Position>,
    pub length: f64,
    pub remaining: Vec<f64>,
    pub direction: Option<String>,
    pub profile: Option<(f64, f64)>,
    pub hold: bool,
}

pub(super) struct Route {
    pub start: Position,
    pub final_start: usize,
    pub legs: Vec<Leg>,
    pub map: Option<usize>,
    pub faf: Option<usize>,
    pub glide_error: Option<String>,
}
fn valid_coordinates(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)
}
fn direction<'a>(value: Option<&'a str>, leg: &InputLeg) -> Result<&'a str, String> {
    value
        .filter(|s| matches!(*s, "R" | "L"))
        .ok_or_else(|| format!("Missing turn direction at {}", leg.waypoint_name))
}

impl Procedure {
    pub(super) fn missed_segment(&self) -> Result<&[InputLeg], String> {
        let m = self.missed_legs.as_deref().ok_or("Missing missed legs")?;
        if !m.first().is_some_and(|l| l.is_map) || m.iter().skip(1).any(|l| l.is_map) {
            return Err("Missing or ambiguous MAP".into());
        }
        if self.fly_missed && m.len() < 2 {
            return Err("Missing missed legs".into());
        }
        Ok(m)
    }

    pub(super) fn route(&self, entry_altitude: f64) -> Result<Route, String> {
        if !valid_coordinates(self.ref_lat, self.ref_lon) || self.ref_lat.abs() == 90. {
            return Err("Invalid airport coordinates".into());
        }
        if !(-180.0..=180.0).contains(&self.mag_var) {
            return Err("Invalid airport magnetic variation".into());
        }
        let points = waypoint_map(&self.waypoints);
        if points.len() != self.waypoints.len() {
            return Err("Duplicate waypoint ID".into());
        }
        let position = |id: &str| -> Result<Position, String> {
            let wp =
                resolve_waypoint(&points, id).ok_or_else(|| format!("Missing waypoint {id}"))?;
            if !valid_coordinates(wp.lat, wp.lon) {
                return Err(format!("Invalid coordinates for {id}"));
            }
            let (x, z) = lat_lon_to_local(wp.lat, wp.lon, self.ref_lat, self.ref_lon);
            Ok(Position { x, z })
        };
        let mut segments = Vec::new();
        if let Some(t) = &self.transition {
            segments.push((false, t.as_slice()));
        }
        segments.push((false, self.final_legs.as_slice()));
        if self.missed_legs.is_some() || self.fly_missed {
            let m = self.missed_segment()?;
            segments.push((true, if self.fly_missed { m } else { &m[..1] }));
        }
        let mut start = None;
        let mut previous_id = "";
        let mut legs: Vec<Leg> = Vec::new();
        let mut initial = None;
        let mut map = None;
        let mut faf = None;
        for (missed, segment) in segments {
            let mut prior_altitude = None;
            if segment.is_empty() {
                return Err("Missing procedure legs".into());
            }
            let mut last_sequence = 0;
            for (i, leg) in segment.iter().enumerate() {
                let name = &leg.waypoint_name;
                let kind = leg.path_terminator.as_str();
                let climb = matches!(kind, "CA" | "FA" | "VA");
                let intercept = matches!(kind, "VI" | "CI");
                let hold = matches!(kind, "HM" | "HF" | "HA");
                if leg.is_missed_approach != missed || (!missed && leg.is_map) {
                    return Err(format!("Invalid missed boundary at {name}"));
                }
                if !matches!(kind, "IF" | "TF" | "CF" | "AF" | "RF")
                    && !hold
                    && !(missed && i > 0 && (kind == "DF" || climb || intercept))
                {
                    return Err(format!(
                        "Unsupported {kind} leg at sequence {}",
                        leg.sequence
                    ));
                }
                if leg.sequence <= last_sequence {
                    return Err(format!("Invalid leg sequence at {name}"));
                }
                last_sequence = leg.sequence;
                if !climb
                    && !intercept
                    && (name.trim().is_empty() || leg.waypoint_id.trim().is_empty())
                {
                    return Err(format!(
                        "Missing fix identifier at sequence {}",
                        leg.sequence
                    ));
                }
                if leg.course.is_some_and(|c| !(0.0..=360.0).contains(&c))
                    || leg.distance.is_some_and(|d| !d.is_finite() || d < 0.)
                {
                    return Err(format!("Invalid course or distance at {name}"));
                }
                let restriction = leg.restriction(prior_altitude)?;
                if leg.is_final_approach_fix && !missed {
                    faf = Some((legs.len() + usize::from(kind != "IF"), leg));
                }
                if kind == "IF" {
                    if i != 0 || missed || start.is_some() && previous_id != leg.waypoint_id {
                        return Err(format!("Discontinuous IF at {name}"));
                    }
                    if start.is_none() {
                        start = Some(position(&leg.waypoint_id)?);
                        initial = leg.altitude;
                    }
                    previous_id = &leg.waypoint_id;
                    continue;
                }
                let from = legs
                    .last()
                    .map(|l| l.end)
                    .or(start)
                    .ok_or("An initial IF is required")?;
                let course = || {
                    leg.course
                        .map(|v| magnetic_to_true_heading(v, self.mag_var))
                        .ok_or_else(|| format!("Missing {kind} course at {name}"))
                };
                let mut path = vec![from];
                let end = if intercept {
                    let next = segment
                        .get(i + 1)
                        .filter(|l| l.path_terminator == "CF")
                        .ok_or_else(|| format!("Unsupported {kind} leg without following CF"))?;
                    let fix = position(&next.waypoint_id)?;
                    let inbound = next
                        .course
                        .filter(|c| (0.0..=360.).contains(c))
                        .ok_or("Missing CF course after intercept")?;
                    let inbound = magnetic_to_true_heading(inbound, self.mag_var);
                    let course = course()?;
                    let point = from.intercept(course, fix, inbound)?;
                    // An instantaneous turn can give a false forward intersection.
                    if let Some(last) = legs
                        .last()
                        .filter(|l| matches!(l.kind.as_str(), "CA" | "FA" | "VA"))
                    {
                        let alt = prior_altitude.ok_or("Missing climb altitude")?;
                        from.rollout(last.course_true, course, leg.turn_direction.as_deref(), alt)
                            .intercept(course, fix, inbound)?;
                    }
                    point
                } else if climb {
                    if kind == "FA" && previous_id != leg.waypoint_id {
                        return Err(format!("Discontinuous FA at {name}"));
                    }
                    let alt = restriction.as_ref().ok_or("Missing climb altitude")?.target;
                    let prior = prior_altitude.ok_or("Missing climb start altitude")?;
                    // A minimum already met at the MAP has zero nominal
                    // distance. Keep the leg for measured capture and grading.
                    from.offset(course()?, AIRCRAFT.climb_nm(prior, alt))
                } else {
                    position(&leg.waypoint_id)?
                };
                if hold {
                    if previous_id != leg.waypoint_id {
                        return Err(format!("Discontinuous hold at {name}"));
                    }
                    let heading = leg
                        .hold_course
                        .filter(|h| (0.0..=360.).contains(h))
                        .ok_or_else(|| format!("Missing hold course at {name}"))?;
                    let heading = magnetic_to_true_heading(heading, self.mag_var);
                    let turn = direction(leg.hold_turn_direction.as_deref(), leg)?;
                    let alt = restriction
                        .as_ref()
                        .ok_or_else(|| format!("Missing hold altitude at {name}"))?
                        .target;
                    if [leg.hold_distance, leg.hold_time]
                        .into_iter()
                        .flatten()
                        .any(|v| !v.is_finite() || v <= 0.)
                    {
                        return Err(format!("Invalid hold size at {name}"));
                    }
                    let length = resolve_hold_leg_length_nm(leg.hold_distance, leg.hold_time, alt);
                    let inbound = legs.last().map(|l| l.course_true).unwrap_or(heading);
                    // For reciprocal arrivals enter on an offset outbound, then intercept inbound.
                    if (normalize_heading(heading - inbound + 180.) - 180.).abs() > 110. {
                        path.push(
                            end.offset(heading + if turn == "R" { 150. } else { 210. }, length),
                        );
                        path.push(end.offset(heading + 180., length));
                        path.push(end);
                    }
                    for p in build_hold_geometry(end.x, end.z, heading, length, alt, turn, 1.) {
                        let next = Position { x: p.x, z: p.z };
                        if path.last().unwrap().distance(next) > 1e-6 {
                            path.push(next);
                        }
                    }
                } else {
                    if !climb && !intercept && from.distance(end) <= CAPTURE_NM {
                        return Err(format!("Fixes too close at {name}"));
                    }
                    if matches!(kind, "AF" | "RF") {
                        let center = position(
                            leg.rf_center_waypoint_id
                                .as_deref()
                                .ok_or_else(|| format!("Missing {kind} center at {name}"))?,
                        )?;
                        let turn = direction(leg.rf_turn_direction.as_deref(), leg)?;
                        if from.distance(center) < 1e-5 || end.distance(center) < 1e-5 {
                            return Err(format!("Invalid arc radius at {name}"));
                        }
                        path.extend(
                            build_rf_arc_points(
                                from.vector(),
                                end.vector(),
                                Vec2::new(center.x, center.z),
                                turn,
                            )
                            .into_iter()
                            .map(|p| Position { x: p.x, z: p.z }),
                        );
                    } else {
                        path.push(end);
                    }
                }
                let course_true = if kind == "CF" || climb || intercept {
                    course()?
                } else {
                    from.bearing(path[1])
                };
                // Remaining distance after each sampled point is invariant across ticks.
                let mut remaining = vec![0.; path.len()];
                for j in (0..path.len() - 1).rev() {
                    remaining[j] = remaining[j + 1] + path[j].distance(path[j + 1]);
                }
                let length = remaining[0];
                if leg.is_map {
                    map = Some(legs.len());
                }
                if let Some(r) = &restriction {
                    prior_altitude = Some(r.target);
                }
                legs.push(Leg {
                    kind: kind.into(),
                    fix: if intercept {
                        format!("Intercept {}", segment[i + 1].waypoint_name)
                    } else if climb {
                        "Climb".into()
                    } else {
                        name.clone()
                    },
                    end,
                    course_true,
                    restriction,
                    path,
                    length,
                    remaining,
                    direction: leg.turn_direction.clone(),
                    profile: None,
                    hold,
                });
                previous_id = &leg.waypoint_id;
            }
        }
        if legs.is_empty() {
            return Err("Missing inbound legs".into());
        }
        if self.fly_missed && !legs.last().unwrap().hold {
            return Err("Missing terminating hold".into());
        }
        let mut route = Route {
            start: start.unwrap(),
            final_start: self.transition.as_ref().map_or(0, |t| t.len() - 1),
            legs,
            map,
            faf: faf.map(|(at, _)| at),
            glide_error: None,
        };
        route.glide_error = route
            .profile(
                faf,
                self.missed_legs.as_ref().and_then(|m| m.first()),
                self.tch_ft,
                initial.unwrap_or(entry_altitude),
            )
            .err();
        Ok(route)
    }
}

impl Route {
    fn profile(
        &mut self,
        faf: Option<(usize, &InputLeg)>,
        map: Option<&InputLeg>,
        tch: Option<f64>,
        mut prior: f64,
    ) -> Result<(), String> {
        let (at, faf) = faf.ok_or("GS requires a FAF")?;
        let faf_alt = faf.altitude.ok_or("GS requires FAF altitude")?;
        let map = map.ok_or("GS requires a MAP")?;
        let runway = map
            .threshold_elevation_ft
            .filter(|a| (-1500.0..=20000.).contains(a))
            .ok_or("GS requires runway threshold elevation")?;
        let height = tch
            .filter(|h| (1.0..=200.).contains(h))
            .ok_or("GS requires published TCH")?;
        let angle = map
            .vertical_angle_deg
            .or(faf.vertical_angle_deg)
            .filter(|a| *a > 0. && *a <= 9.)
            .ok_or("GS requires a descent angle")?;
        let crossing = runway + height;
        if map.altitude.is_none_or(|a| (a - crossing).abs() > 10.) || faf_alt <= crossing {
            return Err("GS inconsistent threshold crossing altitude".into());
        }
        let slope = 6076.12 * angle.to_radians().tan();
        let inbound = &mut self.legs[..=self.map.unwrap()];
        let distance: f64 = inbound[at..].iter().map(|l| l.length).sum();
        if (crossing + distance * slope - faf_alt).abs() > 150. {
            return Err("GS inconsistent FAF altitude or descent angle".into());
        }
        let mut alt = crossing;
        for leg in inbound[at..].iter_mut().rev() {
            let prior = alt + leg.length * slope;
            leg.profile = Some((prior, alt));
            alt = prior;
        }
        // Before the FAF, connect published step-down fixes. These are training targets.
        // If the IF has no altitude, start at the selected training altitude.
        for (i, leg) in inbound[..at].iter_mut().enumerate() {
            let next = if i + 1 == at {
                faf_alt
            } else {
                leg.restriction.as_ref().map_or(prior, |r| r.target)
            };
            leg.profile = Some((prior, next));
            prior = next;
        }
        Ok(())
    }
}
