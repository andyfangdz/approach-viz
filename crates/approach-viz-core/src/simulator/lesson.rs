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
    lateral_bad: u64,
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
    lateral: u32,
    vertical: u32,
    altitude: u32,
    readback: u32,
    compliance: u32,
    pub track: Vec<[f64; 4]>,
    procedure: Vec<[f64; 2]>,
    log: &'a [Transmission],
}

impl Flight {
    fn transmit(&mut self, message: String) {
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
        self.pos.x -= sin * c.speed_kt / 45.;
        self.pos.z += cos * c.speed_kt / 45.;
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
            self.transmit("Cleared approach. Turn left to intercept with NAV or LOC. Maintain assigned altitude.".into());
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
            c.lateral == Lateral::HDG
                && error(c.heading_deg, target) <= 1.
                && (age < 200 || error(self.heading, target) <= 10.)
        } else {
            c.lateral != Lateral::HDG
        };
        let correct = aligned
            && (c.speed_kt - self.lesson.speed).abs() <= 1.
            && (c.altitude_ft - c.assigned_ft).abs() <= 1.;
        tx.complied |= age >= 100 && correct;
        let bust = age >= 200 && !correct && !tx.violation;
        tx.violation |= bust;
        if late {
            self.record(format!("ATC {count}: no acknowledgement within 15 seconds"));
        }
        if bust {
            self.record(format!("ATC {count}: check assigned modes, speed and bugs"));
        }
        if count >= 3 {
            self.lesson.lateral_ticks += 1;
            self.lesson.lateral_bad += u64::from(xtk.abs() > 0.5);
        }
        self.lesson.vertical_bad += u64::from(vertical_error.abs() > 100.);
        self.lesson.altitude_bad += u64::from((self.altitude - c.assigned_ft).abs() > 200.);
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
        let vertical = points(self.ticks - l.vertical_bad, self.ticks, 20);
        let altitude = points(self.ticks - l.altitude_bad, self.ticks, 10);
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
            .chain(self.route.legs.iter().map(|leg| leg.end))
            .map(|p| [p.x, p.z])
            .collect();
        Report {
            score,
            complete,
            lateral,
            vertical,
            altitude,
            readback,
            compliance,
            track,
            procedure,
            log: &l.log,
        }
    }
}
