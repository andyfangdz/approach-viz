use crate::approach_path::{ApproachPathLeg, ApproachWaypoint, resolve_waypoint, waypoint_map};
use crate::coords::{lat_lon_to_local, magnetic_to_true_heading, normalize_heading};

pub(super) const CAPTURE_NM: f64 = 0.3;

#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Procedure {
    #[cfg_attr(feature = "wasm", serde(default))]
    pub lesson: bool,
    pub ref_lat: f64,
    pub ref_lon: f64,
    pub mag_var: f64,
    pub waypoints: Vec<ApproachWaypoint>,
    pub transition: Option<Vec<ApproachPathLeg>>,
    pub final_legs: Vec<ApproachPathLeg>,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Position {
    pub x: f64,
    pub z: f64,
}

pub(super) struct Leg {
    pub fix: String,
    pub end: Position,
    pub course_true: f64,
    pub restriction: Option<String>,
}

pub(super) struct Route {
    pub start: Position,
    pub legs: Vec<Leg>,
}

fn valid_coordinates(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)
}

fn restriction(leg: &ApproachPathLeg) -> Result<Option<String>, String> {
    let name = &leg.waypoint_name;
    let Some(alt) = leg.altitude else {
        return if leg.altitude_constraint.is_some() {
            Err(format!("Missing altitude at {name}"))
        } else {
            Ok(None)
        };
    };
    if !(-1500.0..=60000.0).contains(&alt) {
        return Err(format!("Invalid altitude at {name}"));
    }
    let prefix = match leg.altitude_constraint.as_deref() {
        Some("+") => "≥",
        Some("-") => "≤",
        Some("at") | None => "",
        Some(other) => return Err(format!("Unsupported altitude constraint {other} at {name}")),
    };
    Ok(Some(format!("{prefix}{alt} ft")))
}

impl Procedure {
    pub(super) fn route(&self) -> Result<Route, String> {
        if !valid_coordinates(self.ref_lat, self.ref_lon) || self.ref_lat.abs() == 90.0 {
            return Err("Invalid airport coordinates".into());
        }
        if !(-180.0..=180.0).contains(&self.mag_var) {
            return Err("Invalid airport magnetic variation".into());
        }
        let points = waypoint_map(&self.waypoints);
        if points.len() != self.waypoints.len() {
            return Err("Duplicate waypoint ID".into());
        }
        let mut fixes = Vec::new();
        for segment in self.transition.iter().chain([&self.final_legs]) {
            if segment.is_empty() {
                return Err("Missing procedure legs".into());
            }
            let mut last_sequence = 0;
            for (index, leg) in segment.iter().enumerate() {
                let name = &leg.waypoint_name;
                let kind = leg.path_terminator.as_str();
                if leg.is_missed_approach {
                    return Err(format!("Missed approach at {name} is unsupported"));
                }
                if !matches!(kind, "IF" | "TF" | "CF") {
                    return Err(format!(
                        "Unsupported {kind} leg at sequence {}",
                        leg.sequence
                    ));
                }
                if leg.sequence <= last_sequence {
                    return Err(format!("Invalid leg sequence at {name}"));
                }
                last_sequence = leg.sequence;
                if name.trim().is_empty() || leg.waypoint_id.trim().is_empty() {
                    return Err(format!(
                        "Missing fix identifier at sequence {}",
                        leg.sequence
                    ));
                }
                if kind == "CF" && leg.course.is_none() {
                    return Err(format!("Missing CF course at {name}"));
                }
                if leg.course.is_some_and(|c| !(0.0..=360.0).contains(&c))
                    || leg.distance.is_some_and(|d| !d.is_finite() || d < 0.0)
                {
                    return Err(format!("Invalid course or distance at {name}"));
                }
                let altitude = restriction(leg)?;
                let wp = resolve_waypoint(&points, &leg.waypoint_id)
                    .ok_or_else(|| format!("Missing waypoint {}", leg.waypoint_id))?;
                if !valid_coordinates(wp.lat, wp.lon) {
                    return Err(format!("Invalid coordinates for {name}"));
                }
                let (x, z) = lat_lon_to_local(wp.lat, wp.lon, self.ref_lat, self.ref_lon);
                if kind == "IF" && !fixes.is_empty() {
                    // Only the repeated IF at the join may be elided.
                    if index != 0
                        || self
                            .transition
                            .as_ref()
                            .and_then(|t| t.last())
                            .is_none_or(|last| last.waypoint_id != leg.waypoint_id)
                    {
                        return Err(format!("Discontinuous IF at {name}"));
                    }
                    continue;
                }
                fixes.push((leg, Position { x, z }, altitude));
            }
        }
        if fixes.len() < 2 || fixes[0].0.path_terminator != "IF" {
            return Err("An initial IF and a subsequent TF or CF are required".into());
        }
        let mut legs = Vec::new();
        for pair in fixes.windows(2) {
            let (_, from, _) = pair[0];
            let (leg, end, ref restriction) = pair[1];
            let east = end.x - from.x;
            let north = from.z - end.z;
            if east.hypot(north) <= CAPTURE_NM {
                return Err(format!("Fixes too close at {}", leg.waypoint_name));
            }
            let course_true = match (leg.path_terminator.as_str(), leg.course) {
                ("CF", Some(course)) => magnetic_to_true_heading(course, self.mag_var),
                ("TF", _) => normalize_heading(east.atan2(north).to_degrees()),
                _ => return Err(format!("Invalid inbound leg at {}", leg.waypoint_name)),
            };
            legs.push(Leg {
                fix: leg.waypoint_name.clone(),
                end,
                course_true,
                restriction: restriction.clone(),
            });
        }
        Ok(Route {
            start: fixes[0].1,
            legs,
        })
    }
}
