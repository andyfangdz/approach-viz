//! FAA JO 7110.65CC 2-4-17, 4-8-1, 4-8-9 and 5-9-4.
//! Printed identifiers stand for the phonetic callsign and named fixes.
use super::{ALTIMETER, Procedure};

const DIGITS: [&str; 10] = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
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
fn title(p: &Procedure) -> Result<String, String> {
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
        name.push_str(alphabet[(letter.as_bytes()[0] - b'A') as usize]);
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
        name.push_str(&format!(" runway {}{side}", digits(&n.to_string())));
    }
    Ok(format!("{name} approach"))
}

pub(super) struct Call {
    pub message: String,
    pub readback: String,
}
pub(super) fn clearance(
    p: &Procedure,
    fix: &str,
    ft: f64,
    minimum: bool,
    vector: Option<(f64, f64)>,
) -> Result<Call, String> {
    let name = title(p)?;
    let alt = altitude(ft.round() as i32);
    let (position, command, reply) = if let Some((distance_nm, heading)) = vector {
        let miles = distance_nm.round() as u32;
        let position = format!(
            "{} {} from {fix}, ",
            distance(miles),
            if miles == 1 { "mile" } else { "miles" }
        );
        let heading = digits(&format!(
            "{:03}",
            if heading == 0. { 360 } else { heading as i32 }
        ));
        let course = match p.approach_type.as_deref() {
            Some("LOC" | "ILS" | "LDA" | "LDA/DME") => "the localizer",
            _ => "the final approach course",
        };
        (
            position,
            format!("turn right heading {heading}, maintain {alt} until established on {course}"),
            format!("right heading {heading}, {alt} until established"),
        )
    } else {
        let relation = if minimum { "at or above" } else { "at" };
        let instruction = format!("cross {fix} {relation} {alt}");
        (String::new(), instruction.clone(), instruction)
    };
    let setting = digits(&format!("{:.0}", ALTIMETER * 100.));
    Ok(Call {
        message: format!("N172SP, altimeter {setting}, {position}{command}, cleared {name}."),
        readback: format!("N172SP, {reply}, cleared {name}."),
    })
}
pub(super) fn missed() -> Call {
    Call {
        message: "N172SP, go around, fly the published missed approach.".into(),
        readback: "N172SP, going around, flying the published missed approach.".into(),
    }
}
