use super::{Action, Controls, L, Panel, Signals, V};

impl Panel {
    pub(super) fn pressure_offset(self) -> f64 {
        (self.baro - 29.92) * 1000.
    }
    pub(super) fn adjust_baro(&mut self, n: i32) {
        let step = if self.hpa { 1. / 33.86389 } else { 0.01 };
        self.baro = (self.baro + f64::from(n) * step).clamp(28., 31.);
        self.baro_ticks = 30;
    }
    fn vs(&mut self, c: &mut Controls, s: Signals) {
        self.trim_rate = 0.;
        c.vertical = V::VS;
        c.vs_fpm = s.vs.clamp(-3000., 3000.).round();
        self.vs_ticks = 30;
        self.baro_ticks = 0;
    }
    pub(super) fn kap(&mut self, key: Action, c: &mut Controls, s: Signals) -> Result<(), String> {
        use Action::*;
        match key {
            BARO | Units => {
                if key == Units {
                    self.hpa = !self.hpa;
                }
                self.baro_ticks = 30;
                self.vs_ticks = 0;
            }
            AP => {
                self.ap = !self.ap;
                self.clear_course(c);
                c.lateral = L::ROL;
                self.alt_armed = false;
                self.vs(c, s);
                if self.ap {
                    self.disconnect_ticks = 0;
                } else {
                    self.disconnect_ticks = 50;
                    self.vs_ticks = 0;
                }
            }
            _ if !self.ap => return Err("Engage AP first".into()),
            HDG | NAV | APR | REV => self.lateral(key, c, s)?,
            ARM => self.alt_armed = !self.alt_armed,
            ALT => {
                if c.vertical == V::ALT {
                    self.vs(c, s);
                } else {
                    self.hold(c, s.altitude);
                }
            }
            Release => {
                if self.trim_rate != 0. {
                    self.hold(c, s.altitude);
                }
            }
            Up | Down | HoldUp | HoldDown => {
                let sign = if matches!(key, Up | HoldUp) { 1. } else { -1. };
                match c.vertical {
                    V::VS => {
                        if self.vs_ticks > 0 {
                            c.vs_fpm = (c.vs_fpm + 100. * sign).clamp(-3000., 3000.);
                        }
                        self.vs_ticks = 30;
                        self.baro_ticks = 0;
                    }
                    V::ALT if matches!(key, HoldUp | HoldDown) => self.trim_rate = sign * 500.,
                    V::ALT => self.trim_ft = (self.trim_ft + 20. * sign).clamp(-500., 500.),
                    _ => {}
                }
            }
            _ => return Err("Unsupported KAP 140 key".into()),
        }
        Ok(())
    }
    pub(super) fn kap_capture(&mut self, c: &mut Controls, delta: f64) {
        if self.alt_armed
            && c.vertical == V::VS
            && delta * c.vs_fpm > 0.
            && delta.abs() <= (c.vs_fpm.abs() / 12.).max(5.)
        {
            self.hold(c, c.altitude_ft - self.pressure_offset());
        }
    }
}
