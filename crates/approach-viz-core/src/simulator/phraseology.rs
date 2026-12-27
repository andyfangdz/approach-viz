//! FAA JO 7110.65CC 2-4-17, 4-8-1, 4-8-9 and 5-9-4.
//! Named fixes retain their published spelling in both forms.
use super::{ALTIMETER, Procedure};

const DIGITS: [&str; 10] = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "niner",
];
fn digits(n: &str) -> String {
    n.bytes()
        .map(|b| DIGITS[(b - b'0') as usize])
        .collect::<Vec<_>>()
        .join(" ")
}
fn distance(n: u32) -> String {
    match n {
        0..=9 => DIGITS[n as usize].into(),
        10..=19 => [
            "ten",
            "eleven",
            "twelve",
            "thirteen",
            "fourteen",
            "fifteen",
            "sixteen",
            "seventeen",
            "eighteen",
            "nineteen",
        ][(n - 10) as usize]
            .into(),
        _ => digits(&n.to_string()),
    }
}
fn altitude(ft: i32) -> String {
    let n = ft.unsigned_abs();
    let mut parts = Vec::new();
    if ft < 0 {
        parts.push("minus".to_string())
    }
    if n >= 1000 {
        parts.push(format!("{} thousand", digits(&(n / 1000).to_string())))
    }
    if n / 100 % 10 > 0 {
        parts.push(format!("{} hundred", DIGITS[(n / 100 % 10) as usize]))
    }
    if n % 100 > 0 || n == 0 {
        parts.push(digits(&(n % 100).to_string()))
    }
    parts.join(" ")
}
fn title(p: &Procedure, speech: bool) -> Result<String, String> {
    let id = p
        .procedure_id
        .as_deref()
        .ok_or("Missing procedure identifier")?;
    let (base, letter) = match id.split_once('-') {
        Some(parts) => parts,
        None if id.len() == 5
            && id.is_ascii()
            && matches!(id.as_bytes()[3], b'L' | b'R' | b'C') =>
        {
            id.split_at(4)
        }
        None if id == "RNVA" => ("RNV", "A"),
        None => (id, ""),
    };
    let kind = match p.approach_type.as_deref() {
        Some("ILS") => "ILS",
        Some("LOC") => "localizer",
        Some("LOC/BC") if base == "LBC" => "localizer DME back course",
        Some("LOC/BC") => "localizer back course",
        Some("LOC/DME BC") => "localizer DME back course",
        Some("VOR") if base == "VDM" => "VOR DME",
        Some("VOR") => "VOR",
        Some("VOR/DME") => "VOR DME",
        Some("LDA" | "LDA/DME") => "LDA",
        Some("RNAV" | "RNAV/RNP") => "RNAV",
        Some("GPS") => "GPS",
        _ => return Err("Missing or unsupported approach name".into()),
    };
    let mut name = kind.to_owned();
    if !letter.is_empty() {
        let alphabet = [
            "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India",
            "Juliet", "Kilo", "Lima", "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo",
            "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Yankee", "Zulu",
        ];
        if letter.len() != 1 || !letter.as_bytes()[0].is_ascii_uppercase() {
            return Err(format!("Invalid procedure suffix {id}"));
        }
        name.push(' ');
        name.push_str(if speech {
            alphabet[(letter.as_bytes()[0] - b'A') as usize]
        } else {
            letter
        });
    }
    if !matches!(base, "VOR" | "VDM" | "GPS" | "LOC" | "LDA" | "RNV" | "LBC") {
        let runway = base.get(1..).ok_or("Missing runway")?;
        let side = match runway.as_bytes().last() {
            Some(b'L') => " left",
            Some(b'R') => " right",
            Some(b'C') => " center",
            _ => "",
        };
        let n = runway
            .trim_end_matches(['L', 'R', 'C'])
            .parse::<u8>()
            .ok()
            .filter(|n| (1..=36).contains(n))
            .ok_or_else(|| format!("Invalid runway in {id}"))?;
        name.push_str(&format!(
            " runway {}{side}",
            if speech {
                digits(&n.to_string())
            } else {
                n.to_string()
            }
        ));
    }
    Ok(format!("{name} approach"))
}

#[derive(Debug, PartialEq, Clone)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct Words {
    pub text: String,
    pub spoken: String,
}

pub(super) struct Call {
    pub message: Words,
    pub readback: Words,
}
fn voice(line: &str) -> String {
    line.replace("N172SP", "November one seven two Sierra Papa")
}
fn pair((text, read): (String, String), (spoken, reply): (String, String)) -> Call {
    Call {
        message: Words {
            text,
            spoken: voice(&spoken),
        },
        readback: Words {
            text: read,
            spoken: voice(&reply),
        },
    }
}
fn written_altitude(ft: i32) -> String {
    if ft.abs() < 1000 {
        return ft.to_string();
    }
    format!("{},{:03}", ft / 1000, ft.unsigned_abs() % 1000)
}

pub(super) fn clearance(
    p: &Procedure,
    fix: &str,
    ft: f64,
    minimum: bool,
    vector: Option<(f64, f64)>,
) -> Result<Call, String> {
    let render = |speech: bool| -> Result<_, String> {
        let name = title(p, speech)?;
        let ft = ft.round() as i32;
        let alt = if speech {
            altitude(ft)
        } else {
            written_altitude(ft)
        };
        let (position, command, reply) = if let Some((distance_nm, heading)) = vector {
            let miles = distance_nm.round() as u32;
            let position = format!(
                "{} {} from {fix}, ",
                if speech {
                    distance(miles)
                } else {
                    miles.to_string()
                },
                if miles == 1 { "mile" } else { "miles" }
            );
            let heading = format!("{:03}", if heading == 0. { 360 } else { heading as i32 });
            let heading = if speech { digits(&heading) } else { heading };
            let course = match p.approach_type.as_deref() {
                Some("LOC" | "ILS" | "LDA" | "LDA/DME") => "the localizer",
                _ => "the final approach course",
            };
            (
                position,
                format!(
                    "turn right heading {heading}, maintain {alt} until established on {course}"
                ),
                format!("right heading {heading}, {alt} until established"),
            )
        } else {
            let relation = if minimum { "at or above" } else { "at" };
            let instruction = format!("cross {fix} {relation} {alt}");
            (String::new(), instruction.clone(), instruction)
        };
        let setting = if speech {
            digits(&format!("{:.0}", ALTIMETER * 100.))
        } else {
            format!("{ALTIMETER:.2}")
        };
        Ok((
            format!("N172SP, altimeter {setting}, {position}{command}, cleared {name}."),
            format!("N172SP, {reply}, cleared {name}."),
        ))
    };
    Ok(pair(render(false)?, render(true)?))
}
pub(super) fn missed() -> Call {
    let words = (
        "N172SP, go around, fly the published missed approach.".into(),
        "N172SP, going around, flying the published missed approach.".into(),
    );
    pair(words.clone(), words)
}

pub(super) fn tower_name(name: &str) -> String {
    let words = name
        .split_whitespace()
        .map(|s| {
            let mut chars = s.chars();
            format!(
                "{}{}",
                chars.next().unwrap(),
                chars.as_str().to_ascii_lowercase()
            )
        })
        .collect::<Vec<_>>();
    format!("{} Tower", words.join(" "))
}
pub(super) fn transfer(tower: &str, khz: u32) -> Call {
    let mut fraction = format!("{:03}", khz % 1000);
    while fraction.len() > 1 && fraction.ends_with('0') {
        fraction.pop();
    }
    let mhz = (khz / 1000).to_string();
    let render = |freq: String| {
        (
            format!("N172SP, contact {tower} {freq}."),
            format!("{tower} {freq}, N172SP."),
        )
    };
    pair(
        render(format!("{mhz}.{fraction}")),
        render(format!("{} point {}", digits(&mhz), digits(&fraction))),
    )
}
pub(super) fn check_in(tower: &str, approach: &Words) -> Words {
    let say = |name: &str| format!("{tower}, N172SP, {name}, final.");
    Words {
        text: say(&approach.text),
        spoken: voice(&say(&approach.spoken)),
    }
}
pub(super) fn approach(p: &Procedure) -> Result<Words, String> {
    Ok(Words {
        text: title(p, false)?,
        spoken: title(p, true)?,
    })
}
pub(super) fn landing(tower: &str, approach: &Words) -> Option<Call> {
    let render = |name: &str| {
        let (_, end) = name.split_once(" runway ")?;
        let runway = end.strip_suffix(" approach")?;
        Some((
            format!("N172SP, {tower}, runway {runway}, cleared to land."),
            format!("Runway {runway}, cleared to land, N172SP."),
        ))
    };
    Some(pair(render(&approach.text)?, render(&approach.spoken)?))
}
