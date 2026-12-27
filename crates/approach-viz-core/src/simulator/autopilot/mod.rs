//! Mode selection and annunciation. All timers run on the flight clock.
mod gfc500;
mod kap140;
use super::{AIRCRAFT, Controls, DT, Flight, Lateral as L, Vertical as V, normalize_heading};

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
pub enum Unit {
    Kap140,
    Gfc500,
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub enum Source {
    LOC,
    BC,
    GPS,
    VOR,
    NAV,
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub enum Coupling {
    NAV,
    APR,
    REV,
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub enum Action {
    Radio(usize, super::radios::Input),
    Dg(bool),
    CheckIn,
    Repeat,
    AP,
    FD,
    YD,
    LVL,
    HDG,
    TRK,
    NAV,
    APR,
    REV,
    ALT,
    VS,
    IAS,
    VNAV,
    ARM,
    BARO,
    Units,
    HoldUp,
    HoldDown,
    Release,
    Up,
    Down,
    SyncHeading,
    SyncAltitude,
    AutoCourse,
    ToggleSource,
    OBS,
    Unsuspend,
    Heading(f64),
    Course(f64),
    Altitude(f64),
    Power(f64),
    WindFrom(f64),
    Wind(f64),
    TurnHeading(i32),
    TurnAltitude(i32),
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Panel {
    unit: Unit,
    pub(super) source: Source,
    pub radio: Source,
    pub(super) ap: bool,
    fd: bool,
    yd: bool,
    bank: f64,
    pitch: f64,
    pub(super) ias: f64,
    hold_ft: f64,
    trim_ft: f64,
    trim_rate: f64,
    pub(super) course: Option<f64>,
    armed: Option<Coupling>,
    coupled: Option<Coupling>,
    glide: Option<V>,
    dg: bool,
    reset_ticks: u8,
    intercept_heading: f64,
    gps_glide: bool,
    ils: bool,
    glide_armed: bool,
    alt_armed: bool,
    vnav_armed: bool,
    vnav_inhibit: Option<usize>,
    alert_ticks: u8,
    baro: f64,
    hpa: bool,
    baro_ticks: u8,
    vs_ticks: u8,
    disconnect_ticks: u8,
    alert: bool,
    reached: bool,
    capture_ticks: u8,
}

#[derive(Clone, Copy)]
struct Signals {
    heading: f64,
    track: f64,
    bank: f64,
    speed: f64,
    tas: f64,
    altitude: f64,
    vs: f64,
    course: f64,
    cdi: Option<f64>,
    slope: Option<f64>,
    descent: Option<f64>,
    leg: usize,
    on_segment: bool,
    vertical_signal: bool,
    at_faf: bool,
    missed: bool,
}

fn diff(a: f64, b: f64) -> f64 {
    normalize_heading(a - b + 180.) - 180.
}
fn bounded(value: f64, min: f64, max: f64) -> Result<f64, String> {
    if !(min..=max).contains(&value) {
        return Err(format!("Expected {min} to {max}"));
    }
    Ok(value)
}

impl Flight {
    pub fn install(&mut self, unit: Unit, approach: &str) -> Result<(), String> {
        if self.ticks != 0 || self.panel.is_some() {
            return Err("Select a controller before starting".into());
        }
        let source = Source::for_type(approach);
        if source == Source::NAV {
            return Err(format!("Unsupported approach receiver: {approach}"));
        }
        if source != self.receiver.source {
            return Err("Controller and procedure types disagree".into());
        }
        if source != Source::GPS
            && self
                .receiver
                .station
                .as_ref()
                .is_none_or(|(st, _)| st.width_deg.is_some() != (source != Source::VOR))
        {
            return Err(format!(
                "Missing {source:?} station data. Rebuild the database."
            ));
        }
        let glide = match (
            self.receiver.service,
            unit,
            self.route.glide_error.is_none(),
        ) {
            (Some("GS"), _, true) => Some(V::GS),
            (Some(_), Unit::Gfc500, true) => Some(V::GP),
            _ => None,
        };
        self.panel = Some(Panel {
            unit,
            source,
            radio: self.radio_source(0),
            dg: false,
            reset_ticks: 0,
            intercept_heading: self.heading,
            gps_glide: glide == Some(V::GP),
            glide,
            ils: self.radio_has_gs(),
            ap: true,
            fd: unit == Unit::Gfc500,
            yd: false,
            bank: 0.,
            pitch: 0.,
            ias: self.speed,
            hold_ft: self.altitude,
            trim_ft: 0.,
            trim_rate: 0.,
            course: None,
            armed: None,
            coupled: None,
            glide_armed: false,
            alt_armed: false,
            vnav_armed: false,
            vnav_inhibit: None,
            alert_ticks: 0,
            baro: super::ALTIMETER,
            hpa: false,
            baro_ticks: 0,
            vs_ticks: 0,
            disconnect_ticks: 0,
            alert: false,
            reached: true,
            capture_ticks: 0,
        });
        Ok(())
    }

    fn signals(&self) -> Signals {
        let leg = self.active().expect("active leg");
        let g = leg.guidance(self.pos, self.mag_var, self.cursor);
        let i = self.nav_index();
        let faf = self.route.faf;
        let slope = self.final_slope(&g);
        let descent = leg
            .profile
            .filter(|(a, b)| a > b && faf.is_some_and(|at| i < at))
            .and_then(|_| leg.reference(g.distance_nm));
        let needle = self.needle(&g);
        let alternate = self.receiver.source == Source::GPS
            && self.panel.is_some_and(|p| p.source == Source::LOC);
        let slope = if alternate { self.radio_slope() } else { slope };
        Signals {
            heading: self.heading,
            track: normalize_heading(self.track - self.mag_var),
            bank: self.bank,
            speed: self.speed,
            tas: AIRCRAFT.tas(self.speed, self.altitude),
            altitude: self.altitude,
            vs: self.vs,
            course: needle.steering_course,
            cdi: needle.fraction(),
            slope,
            descent,
            leg: i,
            vertical_signal: !self.missed
                && !self.waiting_toga
                && slope.is_some()
                && if alternate {
                    needle.deviation.is_some()
                } else {
                    self.selected_source() == self.receiver.source
                        && if self.receiver.service == Some("GS") {
                            i >= self.route.final_start
                                && needle.deviation.is_some()
                                && self.route.map.is_some_and(|m| {
                                    self.pos.distance(self.route.legs[m].end) <= 10.
                                })
                        } else {
                            self.gp_available(needle)
                        }
                },
            on_segment: g.distance_nm <= leg.length,
            at_faf: faf.is_some_and(|at| i + 1 >= at),
            missed: self.missed,
        }
    }

    pub(super) fn deviation(&self, gps: Option<&super::gps_nav::Readout<'_>>) -> Option<f64> {
        let leg = self.active()?;
        if self.selected_service().is_none() || self.missed || self.waiting_toga {
            return None;
        }
        if self.selected_source() == Source::GPS && self.controls.vertical != V::VNAV {
            return gps?.gp_deviation_ft;
        }
        let profile = if self.panel.is_some() {
            let s = self.signals();
            if self.controls.vertical == V::VNAV {
                s.descent
            } else if s.cdi.is_some_and(|v| v.abs() <= 1.) && s.vertical_signal {
                s.slope
            } else {
                None
            }
        } else {
            leg.reference(
                leg.guidance(self.pos, self.mag_var, self.cursor)
                    .distance_nm,
            )
        };
        profile.map(|h| self.altitude - h)
    }
    pub(super) fn director_cue(&self) -> Option<[f64; 2]> {
        let panel = self.panel.filter(|p| p.directing())?;
        let leg = self.active()?;
        let s = self.signals();
        let rate = if self.controls.vertical == V::VNAV && s.descent.is_none() {
            0.
        } else {
            panel.rate(&self.controls, s)
        };
        Some([
            normalize_heading(self.desired_heading(leg, s.tas)),
            AIRCRAFT.limit_rate(s.altitude, s.speed, rate),
        ])
    }

    pub(super) fn retune(&mut self) {
        let radio = self.radio_source(0);
        let ils = self.radio_has_gs();
        if let Some(p) = &mut self.panel {
            p.radio = radio;
            p.ils = ils;
            if p.source != Source::GPS {
                if p.coupled.is_some() {
                    self.controls.lateral = L::ROL
                }
                p.clear_course(&mut self.controls);
                p.source = radio;
                p.glide = (radio == Source::LOC && p.ils).then_some(V::GS);
            }
        }
    }
    pub fn control(&mut self, action: Action) -> Result<(), String> {
        if let Action::Radio(index, input) = action {
            return self.radio_input(index, input);
        }
        if action == Action::Repeat {
            return self.repeat();
        }
        if action == Action::CheckIn {
            return self.check_in();
        }
        if action == Action::Unsuspend && self.panel.is_some() && self.gps.installed {
            return self.toga();
        }
        if self.active().is_none() || self.waiting_toga {
            return Err("No active flying leg".into());
        }
        let mut p = self.panel.ok_or("No controller installed")?;
        match action {
            Action::OBS => {
                self.toggle_obs()?;
                if self.gps.obs.is_some() {
                    p.vnav_armed = false;
                    if self.controls.vertical == V::VNAV {
                        p.hold(&mut self.controls, self.altitude);
                    }
                    self.panel = Some(p);
                }
                return Ok(());
            }
            Action::Course(course) if self.gps.obs.is_some() => {
                self.gps.obs = Some(normalize_heading(bounded(course, 0., 360.)?));
                return Ok(());
            }
            Action::ToggleSource | Action::VNAV if !self.gps.installed => {
                return Err("GPS NAV is not installed".into());
            }
            Action::ToggleSource | Action::VNAV if self.gps.obs.is_some() => {
                return Err("Cancel OBS first".into());
            }
            _ => {}
        }
        let mut c = self.controls;
        let s = self.signals();
        if matches!(c.vertical, V::GS | V::GP) {
            c.vs_fpm = s.vs;
        }
        let previous = c.vertical;
        p.input(action, &mut c, s)?;
        if previous != c.vertical {
            p.capture_ticks = 0;
        }
        if !matches!(
            action,
            Action::ToggleSource | Action::Course(_) | Action::AutoCourse
        ) {
            p.capture(&mut c, s);
        }
        p.limit_targets(&mut c, s.altitude);
        c.validate(s.altitude)?;
        self.panel = Some(p);
        self.controls = c;
        Ok(())
    }

    pub(super) fn panel_tick(&mut self) {
        let Some(mut p) = self.panel else { return };
        let s = self.signals();
        p.disconnect_ticks = p.disconnect_ticks.saturating_sub(1);
        p.baro_ticks = p.baro_ticks.saturating_sub(1);
        p.vs_ticks = p.vs_ticks.saturating_sub(1);
        p.reset_ticks = p.reset_ticks.saturating_sub(1);
        p.alert_ticks = p.alert_ticks.saturating_sub(1);
        p.capture_ticks = p.capture_ticks.saturating_sub(1);
        p.capture(&mut self.controls, s);
        self.panel = Some(p);
    }

    pub(super) fn panel_vertical(&mut self, p: Panel) {
        let s = self.signals();
        if p.ap {
            self.vs = p.rate(&self.controls, s);
        }
        self.vs = AIRCRAFT.limit_rate(self.altitude, self.speed, self.vs);
        self.altitude += self.vs * DT / 60.;
    }

    // The exercise sets the bug, but the installed panel flies the capture.
    pub(super) fn sync_missed(&mut self) {
        let Some(p) = &mut self.panel else { return };
        let c = &mut self.controls;
        p.clear_course(c);
        p.course = None;
        p.vnav_armed = false;
        p.capture_ticks = 0;
        p.hold(c, self.altitude);
        if !self.missed || !p.ap {
            return;
        }
        p.source = Source::GPS;
        p.glide = None;
        p.coupled = Some(Coupling::NAV);
        p.fd = p.unit == Unit::Gfc500;
        let target = c.altitude_ft - p.pressure_offset();
        let delta = target - self.altitude;
        if delta.abs() < 0.5 {
            p.hold(c, target);
        } else {
            if delta > 0. && p.unit == Unit::Gfc500 {
                c.vertical = V::IAS;
                p.ias = AIRCRAFT.climb(self.altitude).0;
                c.speed_kt = AIRCRAFT.max_kias(self.altitude).floor();
            } else {
                c.vertical = V::VS;
                c.vs_fpm = if delta > 0. {
                    AIRCRAFT.climb(self.altitude).1
                } else {
                    -AIRCRAFT.max_descent_fpm
                };
            }
            p.alt_armed = true;
            p.reached = false;
            p.alert_ticks = 0;
        }
    }
}

impl Panel {
    fn limit_targets(&mut self, c: &mut Controls, altitude: f64) {
        self.ias = self
            .ias
            .clamp(AIRCRAFT.min_kias, AIRCRAFT.max_kias(altitude).floor());
        c.vs_fpm = c.vs_fpm.clamp(
            -AIRCRAFT.max_descent_fpm,
            AIRCRAFT.available_fpm(altitude, c.speed_kt),
        );
    }

    pub(super) fn update_targets(
        &mut self,
        c: &mut Controls,
        old: f64,
        altitude: f64,
        missed: bool,
    ) {
        if missed && c.vertical == V::IAS && self.ias == AIRCRAFT.climb(old).0 {
            self.ias = AIRCRAFT.climb(altitude).0;
        }
        self.limit_targets(c, altitude);
    }

    pub(super) fn directing(self) -> bool {
        self.fd && !self.ap
    }
    pub(super) fn ias_on_target(self, speed: f64) -> bool {
        (self.ias - speed).abs() <= 1.
    }
    pub(super) fn compliant(self, c: Controls) -> bool {
        self.ap
            && (self.coupled.is_some() || self.armed.is_some())
            && (self.glide.is_none()
                || self.glide_armed
                || self.armed == Some(Coupling::APR)
                || Some(c.vertical) == self.glide)
    }
    pub(super) fn heading(self, c: Controls, heading: f64, speed: f64) -> Option<f64> {
        match c.lateral {
            L::ROL | L::LVL => Some(
                heading
                    + (self.bank.to_radians().tan() * 9.80665 / (speed * 0.514444)).to_degrees()
                        * DT,
            ),
            L::TRK => Some(
                c.heading_deg
                    + (c.wind_kt * (c.wind_from_deg - c.heading_deg).to_radians().sin() / speed)
                        .asin()
                        .to_degrees(),
            ),
            _ => None,
        }
    }
    fn dg_radio(self) -> bool {
        self.dg && self.unit == Unit::Kap140 && self.source != Source::GPS
    }
    // 172S supplement 15. The DG installation supplies course datum through
    // the heading bug. ROL retains a radar vector instead of a 45° intercept.
    pub(super) fn dg_target(self, c: Controls, needle: super::Needle) -> Option<f64> {
        if !self.dg_radio() {
            return None;
        }
        let reverse = self.armed.or(self.coupled) == Some(Coupling::REV);
        let course = c.heading_deg + if reverse { 180. } else { 0. };
        if self.coupled.is_some() {
            return Some(course);
        }
        if self.armed.is_none() || c.lateral != L::HDG {
            return None;
        }
        if self.reset_ticks > 0 || needle.flag.is_some() {
            return Some(self.intercept_heading);
        }
        let sense = if reverse { -1. } else { 1. };
        Some(course - 45. * sense * needle.deviation?.signum())
    }
    pub(super) fn reverse(self) -> bool {
        // The route already expresses BC in the inbound direction.
        self.unit == Unit::Kap140
            && (self.coupled == Some(Coupling::REV)) != (self.source == Source::BC)
    }

    fn hold(&mut self, c: &mut Controls, alt: f64) {
        self.hold_ft = alt;
        self.trim_ft = 0.;
        self.trim_rate = 0.;
        c.vertical = V::ALT;
        self.alt_armed = false;
        self.vs_ticks = 0;
    }
    fn clear_course(&mut self, c: &mut Controls) {
        self.reset_ticks = 0;
        self.armed = None;
        self.coupled = None;
        self.glide_armed = false;
        self.bank = 0.;
        if matches!(c.vertical, V::GS | V::GP) {
            c.vertical = if self.unit == Unit::Kap140 {
                V::VS
            } else {
                V::PIT
            };
            self.alt_armed = self.unit == Unit::Gfc500;
        }
    }
    fn input(&mut self, action: Action, c: &mut Controls, s: Signals) -> Result<(), String> {
        use Action::*;
        match action {
            Dg(enabled) => {
                self.dg = enabled;
                self.reset_ticks = 0;
            }
            Power(v) => c.speed_kt = v,
            Wind(v) => c.wind_kt = v,
            WindFrom(v) => c.wind_from_deg = v,
            Heading(v) => c.heading_deg = normalize_heading(bounded(v, 0., 360.)?),
            ToggleSource => {
                if s.missed {
                    return Err("No alternate source".into());
                }
                if self.coupled.is_some() {
                    c.lateral = L::ROL
                }
                self.clear_course(c);
                self.source = if self.source == Source::GPS {
                    self.radio
                } else {
                    Source::GPS
                };
                self.glide = if self.source == Source::LOC && self.ils {
                    Some(V::GS)
                } else if self.source == Source::GPS && self.gps_glide {
                    Some(V::GP)
                } else {
                    None
                };
            }
            Course(_) if self.source == Source::GPS => {
                return Err("GPS follows the flight plan".into());
            }
            Course(v) => self.course = Some(normalize_heading(bounded(v, 0., 360.)?)),
            AutoCourse => self.course = None,
            TurnHeading(n) => c.heading_deg = normalize_heading(c.heading_deg + f64::from(n)),
            SyncHeading if self.unit == Unit::Gfc500 => {
                c.heading_deg = normalize_heading(
                    if c.lateral == L::TRK {
                        s.track
                    } else {
                        s.heading
                    }
                    .round(),
                )
            }
            TurnAltitude(n) if self.baro_ticks > 0 => self.adjust_baro(n),
            Altitude(_) | TurnAltitude(_) | SyncAltitude => {
                c.altitude_ft = match action {
                    Altitude(v) => v,
                    TurnAltitude(n) => c.altitude_ft + 100. * f64::from(n),
                    SyncAltitude if self.unit == Unit::Gfc500 => s.altitude.round(),
                    _ => return Err("No altitude sync on this controller".into()),
                };
                self.baro_ticks = 0;
                self.vs_ticks = 0;
                self.reached = false;
                self.alert_ticks = 0;
                if self.unit == Unit::Kap140 {
                    self.alt_armed = self.ap;
                } else if c.vertical == V::ALTS {
                    self.pit(c, s);
                }
            }
            _ => match self.unit {
                Unit::Kap140 => self.kap(action, c, s)?,
                Unit::Gfc500 => self.gfc(action, c, s)?,
            },
        }
        Ok(())
    }

    fn lateral(&mut self, action: Action, c: &mut Controls, s: Signals) -> Result<(), String> {
        use Action::*;
        match action {
            HDG | TRK => {
                let mode = if action == HDG { L::HDG } else { L::TRK };
                self.clear_course(c);
                c.lateral = if c.lateral == mode { L::ROL } else { mode };
            }
            NAV | APR | REV => {
                if s.missed && action != NAV {
                    return Err("Approach unavailable after MAP".into());
                }
                if action == REV && !matches!(self.source, Source::LOC | Source::BC) {
                    return Err("REV requires a localizer".into());
                }
                let mode = match action {
                    NAV => Coupling::NAV,
                    APR => Coupling::APR,
                    _ => Coupling::REV,
                };
                let current = self.armed.or(self.coupled);
                if self.unit == Unit::Gfc500
                    && current == Some(Coupling::APR)
                    && mode == Coupling::NAV
                {
                    self.glide_armed = false;
                    if self.armed.is_some() {
                        self.armed = Some(mode);
                    } else {
                        self.coupled = Some(mode);
                    }
                } else if current == Some(mode) {
                    if self.coupled.is_some() {
                        c.lateral = L::ROL;
                    }
                    self.clear_course(c);
                } else {
                    let tracking = self.coupled.is_some();
                    self.clear_course(c);
                    self.armed = Some(mode);
                    if self.dg_radio() {
                        self.reset_ticks = 50;
                        self.intercept_heading = c.heading_deg;
                    }
                    if tracking {
                        c.lateral = L::ROL;
                    }
                    self.glide_armed =
                        mode == Coupling::APR && self.unit == Unit::Gfc500 && self.glide.is_some();
                }
            }
            _ => return Err("Unsupported key".into()),
        }
        Ok(())
    }

    fn capture(&mut self, c: &mut Controls, s: Signals) {
        let delta = c.altitude_ft - self.pressure_offset() - s.altitude;
        if !self.reached && delta.abs() < 1. {
            self.alert_ticks = 10;
            self.reached = true;
        }
        self.alert = self.alert_ticks > 0 || (200.0..=1000.).contains(&delta.abs());
        if !self.ap && !self.fd {
            return;
        }
        let localizer = matches!(self.source, Source::LOC | Source::BC);
        let band = if self.unit == Unit::Gfc500 && self.source == Source::GPS {
            0.25
        } else {
            0.5
        };
        if self.coupled.is_some() && s.cdi.is_none() {
            self.clear_course(c);
            c.lateral = L::ROL;
        }
        if let Some(mode) = self.armed {
            let course = s.course;
            let valid =
                self.unit == Unit::Kap140 || !localizer || diff(s.heading, course).abs() <= 105.;
            if valid && s.cdi.is_some_and(|v| v.abs() <= band) {
                self.armed = None;
                self.coupled = Some(mode);
                c.lateral = if localizer { L::LOC } else { L::NAV };
                self.glide_armed = mode == Coupling::APR && self.glide.is_some();
            }
        }
        if c.vertical == V::GS && !s.vertical_signal {
            self.hold(c, s.altitude);
        }
        if self.glide_armed
            && s.vertical_signal
            && self.coupled == Some(Coupling::APR)
            && s.cdi.is_some_and(|v| v.abs() < 1.)
            && (self.glide != Some(V::GP) || s.at_faf)
            && s.slope
                .is_some_and(|path| (-25.0..=35.).contains(&(path - s.altitude)))
        {
            c.vertical = self.glide.expect("armed vertical source");
            self.glide_armed = false;
            self.alt_armed = false;
            self.vnav_armed = false;
            self.vs_ticks = 0;
            self.capture_ticks = 100;
        }
        match self.unit {
            Unit::Kap140 => self.kap_capture(c, delta),
            Unit::Gfc500 => self.gfc_capture(c, s, delta),
        }
    }

    fn rate(self, c: &Controls, s: Signals) -> f64 {
        let follow = |target: f64| (target - s.altitude) * 60. / DT;
        match c.vertical {
            V::ALT if self.trim_rate != 0. => self.trim_rate,
            // Capture exactly so altitude-terminated turns can sequence.
            V::ALTS | V::ALT if s.missed => follow(self.hold_ft + self.trim_ft),
            V::ALT => {
                let delta = self.hold_ft + self.trim_ft - s.altitude;
                if delta.abs() < 0.5 {
                    follow(self.hold_ft + self.trim_ft)
                } else {
                    (delta * 12.).max(-AIRCRAFT.descent_fpm)
                }
            }
            V::VS => c.vs_fpm,
            V::PROFILE => unreachable!("headless route only"),
            // Moving past the GS site can remove the signal between the
            // lateral update and the next capture pass.
            V::GS if !s.vertical_signal => 0.,
            V::GS | V::GP => follow(s.slope.expect("validated approach")).min(0.),
            V::VNAV => follow(s.descent.expect("validated VNAV")).min(0.),
            V::LVL => 0.,
            V::PIT => self.pitch.to_radians().tan() * s.tas * 6076.12 / 60.,
            V::ALTS => (self.hold_ft - s.altitude) * 10.,
            V::IAS => {
                // IAS holds the speed reference with pitch. Excess level-flight
                // power requests climb, still bounded at the actual airspeed.
                let rate = (c.speed_kt - self.ias) * 60.;
                if c.altitude_ft >= s.altitude {
                    rate.max(0.)
                } else {
                    rate.min(0.)
                }
            }
        }
    }
}
