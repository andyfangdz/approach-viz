use super::*;

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Transmission {
    time_s: f64,
    pub message: String,
    pub readback: String,
    pub hint: String,
    acknowledged_s: Option<f64>,
    late: bool,
    violation: bool,
    complied: bool,
}

#[derive(Default)]
pub(super) struct Lesson {
    pub log: Vec<Transmission>,
    vector: Option<f64>,
    pub established: bool,
    pub started: bool,
    crossing: Option<(String, route::Bounds)>,
    max_cdi: Option<f64>,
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
    pub max_cdi: Option<f64>,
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
    pub(super) fn transmit(&mut self, call: phraseology::Call, hint: String) {
        self.lesson.log.push(Transmission {
            time_s: self.ticks as f64 * DT,
            message: call.message,
            readback: call.readback,
            hint,
            acknowledged_s: None,
            late: false,
            violation: false,
            complied: false,
        });
    }

    pub(super) fn begin_lesson(&mut self, p: &Procedure) -> Result<(), String> {
        let c = self.controls;
        self.lesson.speed = c.speed_kt;
        let leg = &self.route.legs[0];
        let first = &p.transition.as_ref().unwrap_or(&p.final_legs)[0];
        let course = leg.course_true;
        let run_in = AIRCRAFT.tas(c.speed_kt, self.altitude) / 45.;
        self.pos = self.route.start.offset(course + 180., run_in);
        // Only vector onto a straight inbound segment outside the approach
        // gate. Otherwise the exercise is already inbound direct to the IF/IAF.
        let vector = p.transition.is_none()
            && self.route.faf.is_some_and(|at| {
                let legs = &self.route.legs[..at];
                legs.iter().all(|l| {
                    matches!(l.kind.as_str(), "CF" | "TF")
                        && (normalize_heading(l.course_true - course + 180.) - 180.).abs() < 3.
                }) && legs.iter().map(|l| l.length).sum::<f64>() >= 3.
            });
        self.gps.vectors = vector;
        let intercept = if vector {
            // Start left of course. A 20-degree right intercept now converges
            // outside the IF instead of turning away from a centered needle.
            self.pos = self
                .pos
                .offset(course - 90., (run_in - 0.4) * 20_f64.to_radians().tan());
            let heading = normalize_heading(c.heading_deg + 20.);
            self.lesson.vector = Some(heading);
            Some((self.pos.distance(self.route.start), heading))
        } else {
            None
        };
        let floor = first.entry_minimum_ft.unwrap_or(c.assigned_ft);
        let mut bounds = first
            .restriction(None)?
            .map_or(route::Bounds(floor, f64::INFINITY), |r| r.bounds);
        if bounds.0 > self.altitude {
            return Err(format!(
                "Start at or above {} ft for {}",
                bounds.0, first.waypoint_name
            ));
        }
        // The vector holds altitude to intercept just outside the IF.
        if vector && self.altitude > bounds.1 {
            return Err(format!(
                "Start at or below {} ft for the vector to {}",
                bounds.1, first.waypoint_name
            ));
        }
        // A ceiling or window is not a minimum. On a direct entry assign
        // a specific crossing within it, never higher than the starting altitude.
        if !vector && bounds.1.is_finite() {
            let assigned = bounds.target(self.altitude);
            bounds = route::Bounds(assigned, assigned);
        }
        self.lesson.crossing = Some((first.waypoint_name.clone(), bounds));
        let hint = if !self.gps.installed && p.transition.is_some() {
            "Fly the feeder in HDG. Select the radio for final."
        } else if self.receiver.service == Some("LNAV+V") {
            "Advisory GP only. Observe published step-downs and LNAV MDA."
        } else if p.transition.is_some() && self.receiver.source != autopilot::Source::GPS {
            "Fly the feeder with GPS NAV or HDG. Select the radio for final."
        } else if self.receiver.service.is_some() && self.route.glide_error.is_none() {
            "Arm APR. Fly published crossings until vertical capture."
        } else {
            "Use NAV or APR for lateral guidance. Manage altitude with ALT or VS."
        };
        self.transmit(
            phraseology::clearance(
                p,
                &first.waypoint_name,
                if vector { self.altitude } else { bounds.0 },
                bounds.1.is_infinite(),
                intercept,
            )?,
            hint.into(),
        );
        self.lesson.track.push(self.sample());
        Ok(())
    }

    pub(super) fn update_entry(&mut self, reached: bool, needle: Needle) {
        if !self.lesson.started && reached {
            self.lesson.started = true;
            if let Some((fix, bounds)) = self.lesson.crossing.take()
                && (bounds.target(self.altitude) - self.altitude).abs() > 100.
            {
                self.restriction_misses += 1;
                self.findings.push(Finding {
                    fix,
                    time_s: self.ticks as f64 * DT,
                    message: if self.altitude < bounds.0 {
                        format!("Crossed below {} ft", bounds.0)
                    } else {
                        format!("Crossed above {} ft", bounds.1)
                    },
                });
            }
        }
        if self.lesson.vector.is_none() || needle.fraction().is_some_and(|v| v.abs() <= 0.5) {
            self.lesson.established = true;
        }
    }

    pub fn acknowledge(&mut self, index: usize) {
        if let Some(tx) = self.lesson.log.get_mut(index) {
            tx.acknowledged_s.get_or_insert(self.ticks as f64 * DT);
        }
    }

    pub(super) fn lesson_tick(
        &mut self,
        needle: Needle,
        lateral_bad: bool,
        vertical_error: f64,
        monitor_vertical: bool,
    ) {
        let c = self.controls;
        let count = self.lesson.log.len();
        let tx = self.lesson.log.last_mut().unwrap();
        let age = self.ticks - (tx.time_s * 10.).round() as u64;
        let late = age > 150 && tx.acknowledged_s.is_none() && !tx.late;
        tx.late |= late;
        let heading = |h: f64| (normalize_heading(c.heading_deg - h + 180.) - 180.).abs() <= 1.;
        let tracking = self
            .panel
            .map_or(c.lateral != Lateral::HDG, |p| p.compliant(c));
        let aligned = if self.missed || self.waiting_toga {
            self.missed && tracking && (c.altitude_ft - c.assigned_ft).abs() <= 1.
        } else if let Some(h) = self.lesson.vector.filter(|_| !self.lesson.established) {
            c.lateral == Lateral::HDG && heading(h) && self.panel.is_none_or(|p| p.ap)
        } else {
            !lateral_bad
        };
        let speed = if self.missed {
            AIRCRAFT.climb(self.altitude).0
        } else {
            self.lesson.speed
        };
        let correct = aligned
            && (self.speed - speed).abs() <= 5.
            && if c.vertical == Vertical::IAS {
                self.panel.is_some_and(|p| p.ias_on_target(speed))
            } else {
                (c.speed_kt - speed).abs() <= 1.
            };
        tx.complied |= age >= 100 && correct;
        let bust = age >= 200 && !correct && !tx.violation;
        tx.violation |= bust;
        if late {
            self.record(format!(
                "Call {count}: readback overdue (15 s exercise limit)"
            ))
        }
        if bust {
            self.record(format!("Exercise {count}: check course, speed and bugs"))
        }
        if (self.lesson.established || self.lesson.started) && !self.waiting_toga {
            if let Some(v) = needle.fraction() {
                self.lesson.max_cdi = Some(self.lesson.max_cdi.unwrap_or(0.).max(v.abs()));
                self.lesson.max_xtk = self.lesson.max_xtk.max(needle.displacement_nm.abs());
            }
            self.lesson.lateral_ticks += 1;
            self.lesson.lateral_bad += u64::from(lateral_bad);
        }
        if monitor_vertical {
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
        let count = l.log.len().max(1) as u64;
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
            max_cdi: l.max_cdi,
            max_xtk_nm: l.max_cdi.map(|_| l.max_xtk),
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
