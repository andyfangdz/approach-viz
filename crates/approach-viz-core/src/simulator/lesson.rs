use super::*;

#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Transmission {
    time_s: f64,
    pub text: String,
    pub spoken: String,
    pub khz: u32,
    pub readback: phraseology::Words,
    pub check_in: Option<phraseology::Words>,
    pub heard: bool,
    pub hint: String,
    acknowledged_s: Option<f64>,
    late: bool,
    violation: bool,
    complied: bool,
}

#[derive(Default)]
pub(super) struct Lesson {
    pub log: Vec<Transmission>,
    pub approach: Option<phraseology::Words>,
    pub briefing: Option<String>,
    pub transferred: bool,
    pub checked_in: bool,
    penalties: u32,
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
        let channel = if self.lesson.transferred {
            &self.radios.tower
        } else {
            &self.radios.approach
        };
        let Some(channel) = channel else {
            self.lesson.briefing = Some(format!(
                "No NASR approach COM. Instructor exercise · {} {hint}",
                call.message.text
            ));
            return;
        };
        let khz = channel.khz;
        self.lesson.log.push(Transmission {
            khz,
            heard: self.radios.hears(khz),
            check_in: None,
            time_s: self.ticks as f64 * DT,
            text: call.message.text,
            spoken: call.message.spoken,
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
        self.lesson.approach = Some(phraseology::approach(p)?);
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
            if self.receiver.service == Some("RNP") {
                "Arm APR. Fly step-downs, then use VS on KAP 140 or GP on GFC 500."
            } else if self.receiver.source == autopilot::Source::GPS {
                "Arm APR. Fly step-downs and check for GS on KAP 140 or GP on GFC 500."
            } else {
                "Arm APR. Fly published crossings until vertical capture."
            }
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

    pub(super) fn received(&self) -> Option<&Transmission> {
        // Keep the received hand-off on the kneeboard during the frequency
        // change. A missed transmission requires an explicit repeat.
        self.lesson
            .log
            .last()
            .filter(|tx| tx.heard && (self.radios.hears(tx.khz) || tx.check_in.is_some()))
    }
    fn radio_miss(&mut self, reason: &str) {
        self.lesson.penalties += 1;
        self.record(reason.into());
    }
    pub fn acknowledge(&mut self, index: usize) {
        if self.active().is_none() || Some(index) != self.lesson.log.len().checked_sub(1) {
            return;
        }
        let Some(tx) = self.lesson.log.get_mut(index) else {
            return;
        };
        if tx.acknowledged_s.is_some() {
            return;
        }
        if !tx.heard || !self.radios.hears(tx.khz) {
            self.radio_miss("Readback on wrong frequency or muted COM");
            return;
        }
        tx.acknowledged_s = Some(self.ticks as f64 * DT);
    }
    pub(super) fn repeat(&mut self) -> Result<(), String> {
        let Some(tx) = self.lesson.log.last_mut() else {
            return Err("No ATC service".into());
        };
        if !self.radios.hears(tx.khz) {
            self.radio_miss("Say again on wrong frequency or muted COM");
            return Err("No reply on selected COM".into());
        }
        tx.heard = true;
        Ok(())
    }
    pub(super) fn check_in(&mut self) -> Result<(), String> {
        if !self.lesson.transferred
            || self.lesson.checked_in
            || self.waiting_toga
            || self.missed
            || self.active().is_none()
        {
            return Err("No pending hand-off".into());
        }
        let tower = self.radios.tower.as_ref().unwrap();
        if !self.radios.hears(tower.khz) {
            self.radio_miss("Tower check-in on wrong frequency or muted COM");
            return Err("No tower reply on selected COM".into());
        }
        let name = phraseology::tower_name(&tower.name);
        self.lesson.checked_in = true;
        self.lesson.log.last_mut().unwrap().complied = true;
        if let Some(call) = phraseology::landing(&name, self.lesson.approach.as_ref().unwrap()) {
            self.transmit(
                call,
                "Continue the approach. Monitor tower to the MAP.".into(),
            );
        } else {
            let tx = self.lesson.log.last_mut().unwrap();
            tx.check_in = None;
            tx.hint = "No landing runway specified. Monitor tower to the MAP.".into();
        }
        Ok(())
    }
    // Exercise transfer on final, one mile before the FAF. When no FAF is
    // coded, use the last five miles to the MAP.
    fn handoff(&mut self) {
        if self.lesson.transferred || self.missed || self.waiting_toga || self.ticks < 200 {
            return;
        }
        let Some(tower) = self.radios.tower.as_ref() else {
            return;
        };
        let i = self.passed.len();
        if i < self.route.final_start {
            return;
        }
        let leg = &self.route.legs[i];
        let distance = leg
            .guidance(self.pos, self.mag_var, self.cursor)
            .distance_nm;
        let near = if let Some(faf) = self.route.faf {
            i >= faf || i + 1 == faf && distance <= 1.
        } else {
            Some(i) == self.route.map && distance <= 5.
        };
        if !near {
            return;
        }
        let name = phraseology::tower_name(&tower.name);
        let call = phraseology::transfer(&name, tower.khz);
        let check = phraseology::check_in(&name, self.lesson.approach.as_ref().unwrap());
        self.transmit(call, "Read back, select tower on COM and check in.".into());
        self.lesson.log.last_mut().unwrap().check_in = Some(check);
        self.lesson.transferred = true;
    }
    pub(super) fn finish_handoff(&mut self) {
        if self.lesson.transferred && !self.lesson.checked_in {
            self.radio_miss("Missed tower hand-off before MAP");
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
        if self.radios.approach.is_some() {
            self.handoff();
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
                self.panel.is_none_or(|p| p.ap)
                    && ((c.lateral == Lateral::HDG && heading(h))
                        || (normalize_heading(self.heading - h + 180.) - 180.).abs() <= 1.)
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
            tx.complied |= tx.check_in.is_none() && age >= 100 && correct;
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
        let readback = readback.saturating_sub(l.penalties * 3);
        let complete = self.active().is_none();
        let score =
            lateral + vertical + altitude + readback + compliance + if complete { 20 } else { 0 };
        // Without a published approach frequency there is no ATC assessment.
        let score = if l.log.is_empty() {
            score * 100 / 70
        } else {
            score
        };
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
