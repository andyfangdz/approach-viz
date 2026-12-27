use super::{AIRCRAFT, Flight, Guidance, Leg, Needle, Position, difference, normalize_heading};
use crate::simulator::CAPTURE_NM;

impl Leg {
    pub(in crate::simulator) fn guidance(
        &self,
        pos: Position,
        variation: f64,
        cursor: usize,
    ) -> Guidance<'_> {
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
}

impl Flight {
    pub(in crate::simulator) fn nav_index(&self) -> usize {
        self.passed.len() - usize::from(self.waiting_toga)
    }

    // A missed DF starts at activation. The preceding altitude termination
    // can differ from the nominal replay path due to wind or a late release.
    pub(in crate::simulator) fn activate_missed_leg(&mut self) {
        let leg = &mut self.route.legs[self.passed.len()];
        if leg.kind == "DF" {
            leg.course_true = self.pos.bearing(leg.end);
            leg.length = self.pos.distance(leg.end);
        }
    }

    pub(in crate::simulator) fn advance_cursor(&mut self) {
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
    }

    // Fly-by turns only between compatible straight legs. Never cut across
    // a MAP, published arc, altitude termination or a directed reversal.
    fn fly_by(&self, leg: &Leg) -> Option<(f64, f64)> {
        let i = self.passed.len();
        if self.route.map == Some(i) || !matches!(leg.kind.as_str(), "TF" | "CF" | "DF") {
            return None;
        }
        let next = self.route.legs.get(i + 1)?;
        if !matches!(next.kind.as_str(), "TF" | "CF") || next.direction.is_some() {
            return None;
        }
        let angle = difference(next.course_true, leg.course_true);
        if angle.abs() > 120. {
            return None;
        }
        let half = (angle / 2.).to_radians().tan();
        Some((half, next.course_true))
    }

    pub(in crate::simulator) fn gps_track(
        &self,
        leg: &Leg,
        guidance: &Guidance<'_>,
        n: Needle,
        lookahead: f64,
    ) -> f64 {
        if self.gps.obs.is_some() || self.vector_faf().is_some() {
            return n.course_deg - n.displacement_nm.atan2(lookahead).to_degrees();
        }
        if let Some((half, course)) = self.fly_by(leg)
            && half.abs() > 0.01
        {
            let speed = self.ground_speed();
            let rate = AIRCRAFT
                .standard_rate
                .to_radians()
                .min(9.80665 * 15_f64.to_radians().tan() / (speed * 0.514444));
            let lead = (speed / 3600. / rate * half.abs())
                .min(leg.length / 2.)
                .min(self.route.legs[self.passed.len() + 1].length / 2.);
            if guidance.distance_nm <= lead && guidance.xtk_nm.abs() < lead {
                return course - self.mag_var;
            }
        }
        if matches!(leg.kind.as_str(), "CA" | "FA" | "CI") {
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
        }
    }

    pub(in crate::simulator) fn fix_passed(&self, leg: &Leg, distance: f64) -> bool {
        if self.waiting_toga || self.gps.obs.is_some() {
            return false;
        }
        if matches!(leg.kind.as_str(), "CI" | "VI") {
            let next = &self.route.legs[self.passed.len() + 1];
            let (s, c) = next.course_true.to_radians().sin_cos();
            let side = |p: Position| (p.x - next.end.x) * c + (p.z - next.end.z) * s;
            (side(leg.path[0]) * side(self.pos) <= 0. || side(self.pos).abs() < 0.05)
                && (next.end.x - self.pos.x) * s - (next.end.z - self.pos.z) * c > 0.
        } else if matches!(leg.kind.as_str(), "CA" | "VA" | "FA") {
            self.altitude >= leg.restriction.as_ref().unwrap().target
        } else if self.route.map == Some(self.passed.len()) {
            // Normal fix anticipation must never release TOGA before passing the MAP.
            self.cursor + 1 == leg.path.len() && distance == 0.
        } else if let Some((half, _)) = self.fly_by(leg) {
            let (s, c) = leg.course_true.to_radians().sin_cos();
            let dx = self.pos.x - leg.end.x;
            let dz = self.pos.z - leg.end.z;
            let along = dx * s - dz * c;
            let cross = dx * c + dz * s;
            // Passing the bisector changes the active waypoint midway
            // through the turn, independently of when steering began.
            along + cross * half >= 0. && cross.abs() <= 0.5
        } else {
            let radius = if leg.hold { 0.12 } else { CAPTURE_NM };
            self.cursor + 1 == leg.path.len() && self.pos.distance(leg.end) <= radius
        }
    }
}
