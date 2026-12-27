use super::{Action, Controls, L, Panel, Signals, V};

impl Panel {
    pub(super) fn pit(&mut self, c: &mut Controls, s: Signals) {
        c.vertical = V::PIT;
        self.pitch = (s.vs * 60. / (s.tas * 6076.12)).atan().to_degrees();
        self.alt_armed = true;
    }

    fn director(&mut self, c: &mut Controls, s: Signals) {
        self.clear_course(c);
        self.fd = true;
        self.bank = if s.bank.abs() < 6. {
            0.
        } else {
            s.bank.clamp(-20., 20.)
        };
        c.lateral = L::ROL;
        self.pit(c, s);
    }

    pub(super) fn gfc(&mut self, key: Action, c: &mut Controls, s: Signals) -> Result<(), String> {
        use Action::*;
        match key {
            AP => {
                self.ap = !self.ap;
                self.disconnect_ticks = if self.ap { 0 } else { 50 };
                if !self.fd {
                    self.director(c, s);
                }
            }
            FD if !self.ap => {
                if self.fd {
                    self.clear_course(c);
                    self.vnav_armed = false;
                    self.alt_armed = false;
                    self.fd = false;
                    c.lateral = L::ROL;
                    c.vertical = V::PIT;
                } else {
                    self.director(c, s);
                }
            }
            FD => {}
            YD => self.yd = !self.yd,
            LVL => {
                self.director(c, s);
                self.ap = true;
                self.disconnect_ticks = 0;
                self.bank = 0.;
                self.alt_armed = false;
                self.vnav_armed = false;
                c.lateral = L::LVL;
                c.vertical = V::LVL;
            }
            Up | Down => {
                if !self.fd {
                    return Ok(());
                }
                let sign = if key == Up { 1. } else { -1. };
                match c.vertical {
                    V::PIT => self.pitch = (self.pitch + sign * 0.5).clamp(-15., 15.),
                    V::ALT => self.trim_ft = (self.trim_ft + sign * 10.).clamp(-200., 200.),
                    V::IAS => self.ias -= sign,
                    V::VS => c.vs_fpm += sign * 100.,
                    _ => {}
                }
            }
            _ => {
                if !self.fd {
                    self.director(c, s);
                }
                if c.lateral == L::LVL {
                    self.director(c, s);
                }
                match key {
                    HDG | TRK | NAV | APR => {
                        if matches!(c.vertical, V::GS | V::GP) {
                            self.pit(c, s);
                        }
                        self.lateral(key, c, s)?;
                    }
                    VNAV => {
                        if s.missed || s.slope.is_none() {
                            return Err("VNAV requires a validated descent profile".into());
                        }
                        self.vnav_inhibit = None;
                        if c.vertical == V::VNAV {
                            self.pit(c, s);
                        } else {
                            self.vnav_armed = !self.vnav_armed;
                        }
                    }
                    IAS | VS | ALT => {
                        if c.vertical == V::VNAV {
                            self.vnav_armed = true;
                            self.vnav_inhibit = Some(s.leg);
                        }
                        let previous = c.vertical;
                        self.pit(c, s);
                        match key {
                            IAS if previous != V::IAS => {
                                c.vertical = V::IAS;
                                self.ias = s.speed.round();
                            }
                            VS if previous != V::VS => {
                                c.vertical = V::VS;
                                c.vs_fpm = (s.vs / 100.).round() * 100.;
                            }
                            ALT if previous != V::ALT => {
                                self.hold(c, (s.altitude / 10.).round() * 10.)
                            }
                            _ => {}
                        }
                    }
                    _ => return Err("Unsupported GFC 500 key".into()),
                }
            }
        }
        Ok(())
    }

    pub(super) fn gfc_capture(&mut self, c: &mut Controls, s: Signals, delta: f64) {
        if c.vertical == V::VNAV && s.descent.is_none() {
            let target = if (-60.0..=0.).contains(&delta) {
                c.altitude_ft
            } else {
                s.altitude
            };
            self.hold(c, target);
            self.vnav_armed = !s.at_faf;
        }
        if self.vnav_armed
            && self.vnav_inhibit != Some(s.leg)
            && s.on_segment
            && delta <= -75.
            && s.descent
                .is_some_and(|path| (path - s.altitude).abs() <= 50.)
        {
            c.vertical = V::VNAV;
            self.vnav_armed = false;
            self.alt_armed = true;
            self.capture_ticks = 100;
        }
        if self.alt_armed
            && (if c.vertical == V::VNAV {
                delta < 0.
            } else {
                self.rate(c, s) * delta > 0.
            })
            && delta.abs() <= (s.vs.abs() / 10.).max(60.)
        {
            if s.missed && c.vertical == V::IAS {
                // Reduce climb power to the held speed at altitude capture.
                c.speed_kt = self.ias;
            }
            c.vertical = V::ALTS;
            self.hold_ft = c.altitude_ft;
            self.trim_ft = 0.;
            self.alt_armed = false;
            self.capture_ticks = 100;
        }
        if c.vertical == V::ALTS && delta.abs() <= 50. {
            self.hold(c, self.hold_ft);
            self.capture_ticks = 100;
        }
    }
}
