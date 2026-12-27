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
    pub course: Option<f64>,
    pub khz: u32,
    pub vor_class: Option<String>,
    pub gs_angle: Option<f64>,
    pub gs_lat: Option<f64>,
    pub gs_lon: Option<f64>,
    pub gs_elevation_ft: Option<f64>,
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

#[derive(Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct Ident<'a> {
    pub name: &'a str,
    pub morse: String,
    pub radial: Option<f64>,
}
impl Station {
    pub fn vor_range(&self) -> f64 {
        if self.vor_class.as_deref() == Some("T") {
            25.
        } else {
            40.
        }
    }
    pub fn validate(&self) -> Result<(), String> {
        if self.ident.is_empty()
            || !(108000..=117950).contains(&self.khz)
            || self.khz % 50 != 0
            || self.width_deg.is_some() && self.course.is_none()
            || self.gs_lat.is_some_and(|v| !(-90.0..=90.).contains(&v))
            || self.gs_lon.is_some_and(|v| !(-180.0..=180.).contains(&v))
            || self.gs_elevation_ft.is_some_and(|v| !v.is_finite())
            || self.gs_angle.is_some_and(|a| !(0.1..=9.99).contains(&a))
            || !(-90.0..=90.).contains(&self.lat)
            || !(-180.0..=180.).contains(&self.lon)
            || !(-180.0..=180.).contains(&self.mag_var)
            || self.course.is_some_and(|c| !(0.0..=360.).contains(&c))
            || self.width_deg.is_some_and(|w| !(0.1..=20.).contains(&w))
        {
            return Err("Invalid navigation station".into());
        }
        Ok(())
    }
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
            st.validate()?;
            if st.course.is_none() {
                return Err("Missing final course".into());
            }
            let (x, z) = lat_lon_to_local(st.lat, st.lon, p.ref_lat, p.ref_lon);
            Some((st, Position { x, z }))
        } else {
            None
        };
        let has = |name: &str| p.minima.iter().any(|m| m == name);
        let service = match kind {
            "ILS" if station.as_ref().is_some_and(|(s, _)| s.gs_angle.is_some()) => Some("GS"),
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
        self.radio_needle(g, 0)
    }

    pub(super) fn selected_service(&self) -> Option<&'static str> {
        match self.panel {
            Some(p) if p.source != self.receiver.source => {
                (p.source == Source::LOC && self.radio_has_gs()).then_some("GS")
            }
            _ => self.receiver.service,
        }
    }

    pub(super) fn radio_has_gs(&self) -> bool {
        if self.receiver.source == Source::GPS {
            return self.tuned(0).is_some_and(|(st, _)| {
                st.gs_angle.is_some()
                    && st.gs_lat.is_some()
                    && st.gs_lon.is_some()
                    && st.gs_elevation_ft.is_some()
            });
        }
        self.receiver.service == Some("GS")
            && self.route.glide_error.is_none()
            && self.tuned(0).is_some()
    }

    // A separately tuned ILS during a GPS lesson cannot borrow the GPS
    // vertical path. Use the PI glideslope site, elevation and angle.
    pub(super) fn radio_slope(&self) -> Option<f64> {
        let (st, _) = self.tuned(0)?;
        let (x, z) = lat_lon_to_local(st.gs_lat?, st.gs_lon?, self.ref_lat, self.ref_lon);
        let (sin, cos) = (st.course? + st.mag_var).to_radians().sin_cos();
        let along = (x - self.pos.x) * sin - (z - self.pos.z) * cos;
        if !(0.0..=10.).contains(&along) {
            return None;
        }
        Some(st.gs_elevation_ft? + along * 6076.12 * st.gs_angle?.to_radians().tan())
    }

    pub(super) fn tuned(&self, index: usize) -> Option<&(Station, Position)> {
        let khz = self.radios.stack.units[index].nav.active?;
        let primary = self
            .receiver
            .station
            .as_ref()
            .filter(|(st, _)| st.khz == khz);
        if index == 0 && self.receiver.source != Source::GPS {
            return primary;
        }
        self.radios
            .stations
            .iter()
            .chain(primary)
            .filter(|(st, _)| st.khz == khz)
            .min_by(|a, b| self.pos.distance(a.1).total_cmp(&self.pos.distance(b.1)))
    }

    pub(super) fn radio_source(&self, index: usize) -> Source {
        match self.tuned(index) {
            None => Source::NAV,
            Some((st, _)) if st.width_deg.is_none() => Source::VOR,
            Some(_)
                if self.receiver.source == Source::BC
                    && self.receiver.station.as_ref().is_some_and(|(st, _)| {
                        Some(st.khz) == self.radios.stack.units[index].nav.active
                    }) =>
            {
                Source::BC
            }
            Some(_) => Source::LOC,
        }
    }
    pub(super) fn ident(&self, index: usize) -> Option<Ident<'_>> {
        let (station, antenna) = self.tuned(index)?;
        let g = self.active()?.guidance(self.pos, self.mag_var, self.cursor);
        let needle = self.radio_needle(&g, index);
        needle.deviation?;
        Some(Ident {
            name: &station.ident,
            morse: super::radios::morse(&station.ident),
            radial: station
                .width_deg
                .is_none()
                .then(|| normalize_heading(antenna.bearing(self.pos) - station.mag_var)),
        })
    }

    pub(super) fn radio_needle(&self, g: &Guidance<'_>, index: usize) -> Needle {
        let source = self.radio_source(index);
        let panel = self.panel;
        let selected = if index == 1 {
            Some(self.radios.stack.obs2)
        } else {
            panel.and_then(|p| p.course)
        };
        let mut needle = Needle {
            course_deg: selected
                .or_else(|| self.receiver.station.as_ref()?.0.course)
                .unwrap_or(g.course_deg),
            scale: 1.,
            phase: "",
            deviation: None,
            from: None,
            range_nm: None,
            flag: None,
            steering_course: g.course_deg,
            displacement_nm: 0.,
        };
        let Some((st, antenna)) = self.tuned(index) else {
            needle.flag = Some("NAV signal unavailable");
            return needle;
        };
        let range = self.pos.distance(*antenna);
        needle.range_nm = Some(range);
        let vor = source == Source::VOR;
        let bc = source == Source::BC;
        let automatic = if vor && g.fix == st.ident && g.kind == "CF" {
            g.course_deg
        } else {
            st.course.unwrap_or(self.radios.initial_course)
        };
        let selected = selected.unwrap_or(automatic);
        needle.course_deg = selected;
        let axis = if vor {
            selected
        } else {
            st.course.expect("validated beam")
        };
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
            if range > st.vor_range() {
                needle.flag = Some("Outside VOR coverage");
                return needle;
            }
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
