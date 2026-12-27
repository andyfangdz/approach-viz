//! Receiver geometry. Positive deviation means aircraft right of course.
//! Leg progress and sequencing always use the flight plan, even with NAV flagged.
use super::{Flight, Guidance, Position, Procedure, autopilot::Source, normalize_heading};
use crate::coords::lat_lon_to_local;

#[derive(Clone)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Station {
    pub ident: String,
    pub lat: f64,
    pub lon: f64,
    pub mag_var: f64,
    pub course: f64,
    pub width_deg: Option<f64>,
    pub field_elevation_ft: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Needle {
    pub course_deg: f64,
    pub scale: f64,
    pub phase: &'static str,
    pub deviation: Option<f64>,
    pub from: Option<bool>,
    pub range_nm: Option<f64>,
    pub flag: Option<&'static str>,
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub steering_course: f64,
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub displacement_nm: f64,
}
impl Needle {
    pub fn fraction(self) -> Option<f64> {
        self.deviation.map(|v| v / self.scale)
    }
}

pub(super) struct Receiver {
    pub source: Source,
    pub station: Option<(Station, Position)>,
    pub service: Option<&'static str>,
}

impl Source {
    pub(super) fn for_type(kind: &str) -> Self {
        match kind {
            "ILS" | "LOC" | "LDA" | "LDA/DME" => Self::LOC,
            "LOC/BC" | "LOC/DME BC" => Self::BC,
            "VOR" | "VOR/DME" => Self::VOR,
            "RNAV" | "RNAV/RNP" | "GPS" => Self::GPS,
            _ => Self::NAV,
        }
    }
}
impl Receiver {
    pub fn new(p: &Procedure) -> Result<Self, String> {
        let kind = p.approach_type.as_deref().unwrap_or("");
        let source = Source::for_type(kind);
        let station = if let Some(st) = p.station.clone() {
            if st.ident.is_empty()
                || !(-90.0..=90.).contains(&st.lat)
                || !(-180.0..=180.).contains(&st.lon)
                || !(-180.0..=180.).contains(&st.mag_var)
                || !(0.0..=360.).contains(&st.course)
                || st.width_deg.is_some_and(|w| !(0.1..=20.).contains(&w))
            {
                return Err("Invalid navigation station".into());
            }
            let (x, z) = lat_lon_to_local(st.lat, st.lon, p.ref_lat, p.ref_lon);
            Some((st, Position { x, z }))
        } else {
            None
        };
        let has = |name: &str| p.minima.iter().any(|m| m == name);
        let service = match kind {
            "ILS" => Some("GS"),
            "RNAV" | "GPS" if has("LPV") => Some("LPV"),
            "RNAV" | "GPS" if has("LNAV/VNAV") => Some("LNAV/VNAV"),
            "RNAV/RNP" if p.minima.iter().any(|m| m.starts_with("RNP ")) => Some("RNP"),
            _ => None,
        };
        Ok(Self {
            source,
            station,
            service,
        })
    }
}

impl Flight {
    pub(super) fn needle(&self, g: &Guidance<'_>) -> Needle {
        self.receiver_needle(g, false)
    }
    pub(super) fn gps_needle(&self, g: &Guidance<'_>) -> Needle {
        self.receiver_needle(g, true)
    }
    fn receiver_needle(&self, g: &Guidance<'_>, gps: bool) -> Needle {
        let panel = self.panel;
        let source = panel.map_or_else(
            || {
                if self.controls.lateral == super::Lateral::LOC {
                    self.receiver.source
                } else {
                    Source::GPS
                }
            },
            |p| p.source,
        );
        let mut needle = Needle {
            course_deg: g.course_deg,
            steering_course: g.course_deg,
            scale: 1.,
            phase: "TERM",
            deviation: Some(g.xtk_nm),
            displacement_nm: g.xtk_nm,
            range_nm: None,
            flag: None,
            from: match g.kind {
                "CA" | "VA" | "VI" | "CI" => None,
                "FA" => Some(true),
                _ => Some(false),
            },
        };
        if gps || source == Source::GPS {
            let i = self.passed.len();
            if !self.missed && !self.waiting_toga {
                if self.pos.x.hypot(self.pos.z) > 30. {
                    needle.scale = 5.;
                    needle.phase = "ENR";
                } else if let Some(at) = self.route.faf {
                    let to_faf = if i >= at {
                        0.
                    } else {
                        g.distance_nm
                            + self.route.legs[i + 1..at]
                                .iter()
                                .map(|l| l.length)
                                .sum::<f64>()
                    };
                    if to_faf < 2. && self.receiver.source == Source::GPS {
                        needle.phase = if self.route.glide_error.is_none() {
                            self.receiver.service
                        } else {
                            None
                        }
                        .unwrap_or("APR");
                        needle.scale = 0.3 + 0.35 * to_faf;
                        // LPV narrows toward the threshold. Approximate the
                        // angular final using the validated FAF and runway.
                        if i >= at
                            && needle.phase == "LPV"
                            && let Some(map) = self.route.map
                        {
                            let length = self.route.legs[at..=map]
                                .iter()
                                .map(|l| l.length)
                                .sum::<f64>();
                            let left = g.distance_nm
                                + self.route.legs[i + 1..=map]
                                    .iter()
                                    .map(|l| l.length)
                                    .sum::<f64>();
                            let threshold = 350. / 6076.12;
                            needle.scale =
                                threshold + (0.3 - threshold) * (left / length).clamp(0., 1.);
                        }
                    }
                }
            }
            return needle;
        }
        needle.phase = "";
        needle.from = None;
        needle.deviation = None;
        let Some((st, antenna)) = &self.receiver.station else {
            needle.flag = Some("Station unavailable");
            return needle;
        };
        let range = self.pos.distance(*antenna);
        needle.range_nm = Some(range);
        let vor = source == Source::VOR;
        let bc = source == Source::BC;
        let automatic = if vor && g.fix == st.ident && g.kind == "CF" {
            g.course_deg
        } else {
            st.course
        };
        let selected = panel.and_then(|p| p.course).unwrap_or(automatic);
        needle.course_deg = selected;
        let axis = if vor { selected } else { st.course };
        let course = axis + st.mag_var;
        let (s, c) = course.to_radians().sin_cos();
        let cross = (self.pos.x - antenna.x) * c + (self.pos.z - antenna.z) * s;
        let along = (antenna.x - self.pos.x) * s - (antenna.z - self.pos.z) * c;
        let angle = cross
            .atan2(if vor {
                along.abs()
            } else if bc {
                -along
            } else {
                along
            })
            .to_degrees();
        needle.steering_course =
            normalize_heading(course - self.mag_var + if bc { 180. } else { 0. });
        needle.displacement_nm = if bc { -cross } else { cross };
        if vor {
            needle.scale = 10.;
            if range < 0.05 {
                needle.flag = Some("Over station");
                return needle;
            }
            needle.from = Some(along < 0.);
        } else {
            needle.scale = st.width_deg.expect("validated localizer") / 2.;
            // AIM 1-1-9. The sector is relative to the antenna, not the
            // runway or DME. No assumption of extended service coverage.
            if range < 0.001
                || range > 18.
                || angle.abs() > 35.
                || (range > 10. && angle.abs() > 10.)
                || st
                    .field_elevation_ft
                    .is_some_and(|e| self.altitude - e > 4500.)
            {
                needle.flag = Some("Outside LOC coverage");
                return needle;
            }
        }
        needle.deviation = Some(angle);
        needle
    }
}
