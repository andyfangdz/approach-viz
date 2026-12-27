use super::*;

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Transmission {
    time_s: f64,
    message: String,
    acknowledged_s: Option<f64>,
    late: bool,
    violation: bool,
    complied: bool,
}

#[derive(Default)]
pub(super) struct Lesson {
    pub log: Vec<Transmission>,
    heading: f64,
    speed: f64,
    pub track: Vec<[f64; 4]>,
    max_xtk: f64,
    max_vertical: f64,
    lateral_bad: u64,
    altitude_ticks: u64,
    vertical_bad: u64,
    lateral_ticks: u64,
    altitude_bad: u64,
}

#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Report<'a> {
    pub score: u32,
    pub complete: bool,
    pub max_xtk_nm: Option<f64>,
    pub max_vertical_ft: Option<f64>,
    pub lateral: u32,
    pub vertical: u32,
    pub altitude: u32,
    pub readback: u32,
    pub compliance: u32,
    pub track: Vec<[f64; 4]>,
    pub procedure: Vec<[f64; 2]>,
    pub log: &'a [Transmission],
    pub missed_crossings: &'a [MissedCrossing],
}

impl Flight {
    pub(super) fn transmit(&mut self, message: String) {
        self.lesson.log.push(Transmission {
            time_s: self.ticks as f64 * DT,
            message,
            acknowledged_s: None,
            late: false,
            violation: false,
            complied: false,
        });
    }

    pub(super) fn begin_lesson(&mut self) {
        let c = self.controls;
        self.lesson.heading = c.heading_deg;
        self.lesson.speed = c.speed_kt;
        self.transmit(format!(
            "Fly heading {:03.0}°, maintain {:.0} ft and {:.0} kt.",
            c.heading_deg, c.assigned_ft, c.speed_kt
        ));
        let (sin, cos) = self.route.legs[0].course_true.to_radians().sin_cos();
        // Give even short first legs room for the vectors before the initial fix.
        let tas = super::AIRCRAFT.tas(c.speed_kt, self.altitude);
        self.pos.x -= sin * tas / 45.;
        self.pos.z += cos * tas / 45.;
        self.lesson.track.push(self.sample());
    }

    pub fn acknowledge(&mut self, index: usize) {
        if let Some(tx) = self.lesson.log.get_mut(index) {
            tx.acknowledged_s.get_or_insert(self.ticks as f64 * DT);
        }
    }

    pub(super) fn lesson_tick(&mut self, xtk: f64, vertical_error: f64) {
        let base = self.lesson.heading;
        let turn = normalize_heading(base + 20.);
        if self.ticks == 250 {
            self.transmit(format!(
                "Turn right heading {turn:03.0}° for intercept. Maintain altitude and speed."
            ));
        } else if self.ticks == 500 {
            if self.panel.is_some_and(Panel::vertical_available) {
                self.transmit(
                    "Cleared approach. Select APR. Fly published crossings until vertical capture."
                        .into(),
                );
            } else if self.panel.is_none() && self.route.glide_error.is_none() {
                self.transmit("Cleared approach. Intercept with NAV or LOC and select GS for vertical guidance.".into());
            } else if self.route.map.is_some() {
                self.transmit("Cleared approach. Intercept with NAV or LOC. Use ALT or VS for published crossings.".into());
            } else {
                self.transmit("Cleared approach. Turn left to intercept with NAV or LOC. Maintain assigned altitude.".into());
            }
        }
        let c = self.controls;
        let count = self.lesson.log.len();
        let Some(tx) = self.lesson.log.last_mut() else {
            return;
        };
        let age = self.ticks - (tx.time_s * 10.).round() as u64;
        let late = age > 150 && tx.acknowledged_s.is_none() && !tx.late;
        tx.late |= late;
        let error = |h: f64, target: f64| (normalize_heading(h - target + 180.) - 180.).abs();
        let target = if count == 1 { base } else { turn };
        let aligned = if count <= 2 {
            self.panel.is_none_or(|p| p.ap)
                && c.lateral == Lateral::HDG
                && error(c.heading_deg, target) <= 1.
                && (age < 200 || error(self.heading, target) <= 10.)
        } else if let Some(panel) = self.panel {
            panel.compliant(c) && (count != 4 || self.missed)
        } else {
            c.lateral != Lateral::HDG
                && (if count == 4 {
                    self.missed
                } else {
                    self.route.glide_error.is_some() || c.vertical == Vertical::GS
                })
        };
        let speed = if self.missed {
            super::AIRCRAFT.climb(self.altitude).0
        } else {
            self.lesson.speed
        };
        let correct = aligned
            && (self.speed - speed).abs() <= 5.
            && (if c.vertical == Vertical::IAS {
                self.panel.is_some_and(|p| p.ias_on_target(speed))
            } else {
                (c.speed_kt - speed).abs() <= 1.
            })
            && ((count == 3 && self.route.map.is_some())
                || (c.altitude_ft - c.assigned_ft).abs() <= 1.);
        tx.complied |= age >= 100 && correct;
        let bust = age >= 200 && !correct && !tx.violation;
        tx.violation |= bust;
        if late {
            self.record(format!("ATC {count}: no acknowledgement within 15 seconds"));
        }
        if bust {
            self.record(format!("ATC {count}: check assigned modes, speed and bugs"));
        }
        if count >= 3 && !self.waiting_toga {
            self.lesson.max_xtk = self.lesson.max_xtk.max(xtk.abs());
            self.lesson.lateral_ticks += 1;
            self.lesson.lateral_bad += u64::from(xtk.abs() > 0.5);
        }
        if self.missed
            || count < 3
            || (count == 3 && (self.route.map.is_none() || self.route.glide_error.is_none()))
        {
            self.lesson.max_vertical = self.lesson.max_vertical.max(vertical_error.abs());
            self.lesson.altitude_ticks += 1;
            self.lesson.vertical_bad += u64::from(vertical_error.abs() > 100.);
            self.lesson.altitude_bad += u64::from(vertical_error.abs() > 200.);
        }
        if self.ticks.is_multiple_of(10) {
            self.lesson.track.push(self.sample());
        }
    }

    fn sample(&self) -> [f64; 4] {
        [
            self.pos.x,
            alt_to_y(self.altitude, 1.),
            self.pos.z,
            self.ticks as f64 * DT,
        ]
    }

    pub fn report(&self) -> Report<'_> {
        let l = &self.lesson;
        let points = |good: u64, total: u64, max: u64| (good * max / total.max(1)) as u32;
        let lateral = points(l.lateral_ticks - l.lateral_bad, l.lateral_ticks, 20);
        let vertical = points(l.altitude_ticks - l.vertical_bad, l.altitude_ticks, 20);
        let altitude = points(l.altitude_ticks - l.altitude_bad, l.altitude_ticks, 10)
            .saturating_sub(self.restriction_misses * 2);
        let count = l.log.len().max(3) as u64;
        let readback = points(
            l.log
                .iter()
                .filter(|t| !t.late && t.acknowledged_s.is_some())
                .count() as u64,
            count,
            15,
        );
        let compliance = points(
            l.log.iter().filter(|t| t.complied && !t.violation).count() as u64,
            count,
            15,
        );
        let complete = self.active().is_none();
        let score =
            lateral + vertical + altitude + readback + compliance + if complete { 20 } else { 0 };
        let mut track = l.track.clone();
        if track.last() != Some(&self.sample()) {
            track.push(self.sample());
        }
        let procedure = std::iter::once(self.route.start)
            .chain(
                self.route
                    .legs
                    .iter()
                    .flat_map(|leg| leg.path.iter().skip(1).copied()),
            )
            .map(|p| [p.x, p.z])
            .collect();
        Report {
            score,
            max_xtk_nm: (l.lateral_ticks > 0).then_some(l.max_xtk),
            max_vertical_ft: (l.altitude_ticks > 0).then_some(l.max_vertical),
            complete,
            lateral,
            vertical,
            altitude,
            readback,
            compliance,
            track,
            procedure,
            log: &l.log,
            missed_crossings: &self.missed_crossings,
        }
    }
}
