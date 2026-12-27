//! Independent COM and NAV memories. Frequencies are integer kHz channel
//! designators (including the final 5 on 25 kHz channels).
use super::{Flight, Position, Procedure, navigation::Station, normalize_heading};
use crate::coords::lat_lon_to_local;

#[derive(Clone)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub struct Channel {
    #[cfg_attr(feature = "wasm", serde(rename = "use"))]
    pub role: String,
    pub name: String,
    pub khz: u32,
    pub sector: String,
}
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub struct RadioData {
    pub channels: Vec<Channel>,
    pub stations: Vec<Station>,
    pub runway: String,
}
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub enum Band {
    Com,
    Nav,
}
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Deserialize))]
pub enum Input {
    Tune(Band, u32),
    Outer(Band, i32),
    Inner(Band, i32),
    Swap(Band),
    Volume(Band, i32),
    Ident,
    Fine,
    Mic,
    Obs(i32),
}
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct Memory {
    pub active: Option<u32>,
    pub standby: Option<u32>,
    pub volume: i32,
}
impl Memory {
    fn new(active: Option<u32>, standby: Option<u32>) -> Self {
        Self {
            active,
            standby: standby.or(active),
            volume: 6,
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct Unit {
    pub com: Memory,
    pub nav: Memory,
    pub ident: bool,
    pub fine: bool,
}
#[derive(Debug, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct Stack {
    pub units: [Unit; 2],
    pub mic: usize,
    pub obs2: f64,
    pub narrow: bool,
}
pub(super) struct Radios {
    pub stack: Stack,
    pub initial_course: f64,
    pub approach: Option<Channel>,
    pub tower: Option<Channel>,
    pub stations: Vec<(Station, Position)>,
}
fn valid(band: Band, khz: u32, narrow: bool) -> bool {
    match band {
        Band::Nav => (108000..=117950).contains(&khz) && khz % 50 == 0,
        Band::Com => {
            (118000..=136990).contains(&khz)
                && (khz % 25 == 0 || narrow && matches!(khz % 25, 5 | 10 | 15))
        }
    }
}
impl Radios {
    pub fn new(p: &Procedure, course: f64) -> Result<Self, String> {
        let data = p.radio_data.as_ref();
        let runway = data.map_or("", |d| d.runway.split('-').next().unwrap_or(""));
        let pick = |role: &str| {
            data.and_then(|d| {
                d.channels
                    .iter()
                    .filter(|c| c.role == role)
                    .min_by_key(|c| {
                        if !runway.is_empty() && c.sector.contains(runway) {
                            0
                        } else if c.sector.is_empty() {
                            1
                        } else {
                            2
                        }
                    })
                    .cloned()
            })
        };
        let approach = pick("APCH/P");
        let tower = pick("LCL/P");
        let atis = pick("D-ATIS").or_else(|| pick("ATIS"));
        for c in [&approach, &tower, &atis].into_iter().flatten() {
            if !valid(Band::Com, c.khz, p.narrow) {
                return Err(format!("Invalid COM channel {}", c.khz));
            }
        }
        if tower.as_ref().is_some_and(|c| c.name.trim().is_empty()) {
            return Err("Missing NASR tower call sign".into());
        }
        let mut stations = Vec::new();
        if let Some(data) = data {
            for st in &data.stations {
                st.validate()?;
                let (x, z) = lat_lon_to_local(st.lat, st.lon, p.ref_lat, p.ref_lon);
                stations.push((st.clone(), Position { x, z }));
            }
        }
        stations.sort_by(|a, b| a.1.x.hypot(a.1.z).total_cmp(&b.1.x.hypot(b.1.z)));
        let vor = stations
            .iter()
            .find(|(s, pos)| s.width_deg.is_none() && pos.x.hypot(pos.z) <= s.vor_range())
            .map(|(s, _)| s.khz);
        let primary = p.station.as_ref().map(|s| s.khz).or(vor);
        let app = approach.as_ref().map(|c| c.khz);
        let twr = tower.as_ref().map(|c| c.khz);
        let info = atis.map(|c| c.khz);
        let unit = |com, nav| Unit {
            com,
            nav,
            ident: false,
            fine: false,
        };
        let stack = Stack {
            mic: 0,
            obs2: course,
            narrow: p.narrow,
            units: [
                unit(
                    Memory::new(app.or(twr), twr.or(info)),
                    Memory::new(primary, vor),
                ),
                unit(
                    Memory::new(info.or(twr).or(app), twr.or(app)),
                    Memory::new(vor.or(primary), primary),
                ),
            ],
        };
        Ok(Self {
            initial_course: course,
            stack,
            stations,
            approach,
            tower,
        })
    }
    pub fn hears(&self, khz: u32) -> bool {
        let com = self.stack.units[self.stack.mic].com;
        com.active == Some(khz) && com.volume > 0
    }
}

impl Flight {
    pub(super) fn radio_input(&mut self, index: usize, input: Input) -> Result<(), String> {
        use Input::*;
        let stack = &mut self.radios.stack;
        let unit = stack.units.get_mut(index).ok_or("Unknown radio")?;
        let band = match input {
            Mic => {
                stack.mic = index;
                return Ok(());
            }
            Ident => {
                unit.ident = !unit.ident;
                return Ok(());
            }
            Fine => {
                unit.fine = !unit.fine;
                return Ok(());
            }
            Obs(n) => {
                if index == 1 {
                    stack.obs2 = normalize_heading(stack.obs2 + n as f64);
                    return Ok(());
                }
                let leg = self.active().ok_or("No course")?;
                let course = self
                    .needle(&leg.guidance(self.pos, self.mag_var, self.cursor))
                    .course_deg;
                return self.control(super::Action::Course(normalize_heading(course + n as f64)));
            }
            Tune(b, _) | Outer(b, _) | Inner(b, _) | Swap(b) | Volume(b, _) => b,
        };
        let nav = band == Band::Nav;
        let memory = if nav { &mut unit.nav } else { &mut unit.com };
        let (start, span) = if nav { (108, 10) } else { (118, 19) };
        let current = memory.standby.unwrap_or(start * 1000);
        let mhz = current / 1000;
        let fraction = current % 1000;
        match input {
            Swap(_) => {
                if memory.standby.is_none() {
                    return Err("Enter a standby frequency".into());
                }
                std::mem::swap(&mut memory.active, &mut memory.standby);
                if nav && index == 0 {
                    self.retune();
                }
            }
            Volume(_, n) => memory.volume = memory.volume.saturating_add(n).clamp(0, 10),
            Tune(_, khz) => {
                if !valid(band, khz, stack.narrow) {
                    return Err(format!("Invalid {band:?} channel for this radio"));
                }
                memory.standby = Some(khz);
            }
            Outer(_, n) => {
                let m = (mhz as i64 - start as i64 + n as i64).rem_euclid(span);
                memory.standby = Some((start + m as u32) * 1000 + fraction)
            }
            Inner(_, n) => {
                let step = if nav || !stack.narrow && !unit.fine {
                    50
                } else {
                    25
                };
                let next = if !nav && stack.narrow && unit.fine {
                    // Each 25 kHz block has one wide and three narrow designators.
                    let channel = fraction / 25 * 4 + fraction % 25 / 5;
                    let v = (channel as i64 + n as i64).rem_euclid(160) as u32;
                    v / 4 * 25 + v % 4 * 5
                } else {
                    let base = if !nav && stack.narrow {
                        fraction / 25 * 25
                    } else {
                        fraction
                    };
                    (base as i64 + n as i64 * step).rem_euclid(1000) as u32
                };
                memory.standby = Some(mhz * 1000 + next);
            }
            _ => unreachable!(),
        }
        Ok(())
    }
}
pub fn morse(id: &str) -> String {
    const CODES: [&str; 36] = [
        ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--",
        "-.", "---", ".--.", "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--",
        "--..", "-----", ".----", "..---", "...--", "....-", ".....", "-....", "--...", "---..",
        "----.",
    ];
    id.bytes()
        .filter_map(|c| match c {
            b'A'..=b'Z' => Some(CODES[(c - b'A') as usize]),
            b'0'..=b'9' => Some(CODES[(c - b'0') as usize + 26]),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join(" ")
}
