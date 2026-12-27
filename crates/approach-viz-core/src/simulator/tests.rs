use super::*;
use crate::approach_path::{ApproachPathLeg, ApproachWaypoint};

fn leg(sequence: i32, name: &str, kind: &str) -> route::InputLeg {
    route::InputLeg {
        altitude_lower: None,
        threshold_elevation_ft: None,
        hold_time: None,
        is_map: false,
        leg: ApproachPathLeg {
            sequence,
            waypoint_name: name.into(),
            waypoint_id: format!("APT_{name}"),
            path_terminator: kind.into(),
            altitude: None,
            altitude_constraint: None,
            course: None,
            distance: None,
            hold_course: None,
            hold_distance: None,
            turn_direction: None,
            hold_turn_direction: None,
            rf_center_waypoint_id: None,
            rf_turn_direction: None,
            vertical_angle_deg: None,
            rnp_service_levels: None,
            is_final_approach_fix: false,
            is_initial_fix: false,
            is_final_fix: false,
            is_missed_approach: false,
        },
    }
}

fn procedure() -> Procedure {
    Procedure {
        lesson: false,
        missed_legs: None,
        fly_missed: false,
        tch_ft: None,
        ref_lat: 40.,
        ref_lon: -74.,
        mag_var: -12.,
        waypoints: [("A", 39.8), ("B", 39.9), ("C", 40.)]
            .into_iter()
            .map(|(id, lat)| ApproachWaypoint {
                id: id.into(),
                name: id.into(),
                lat,
                lon: -74.,
                waypoint_type: "enroute".into(),
            })
            .collect(),
        transition: None,
        final_legs: vec![leg(10, "A", "IF"), leg(20, "B", "TF"), leg(30, "C", "TF")],
    }
}

fn fly(f: &mut Flight, ticks: usize) -> usize {
    (0..ticks).filter(|_| f.step()).count()
}

#[test]
fn joins_only_a_repeated_initial_fix_and_uses_published_cf_course() {
    let mut p = procedure();
    p.transition = Some(p.final_legs[..2].to_vec());
    p.final_legs = vec![leg(10, "B", "IF"), leg(20, "C", "CF")];
    p.final_legs[1].course = Some(15.);
    p.final_legs[1].altitude = Some(2000.);
    p.final_legs[1].altitude_constraint = Some("+".into());
    let route = p.route().unwrap();
    assert_eq!(route.legs.len(), 2);
    assert_eq!(route.legs[0].course_true, 0.);
    assert_eq!(route.legs[1].course_true, 3.);
    assert_eq!(
        route.legs[1].restriction.as_ref().unwrap().label,
        "≥2000 ft"
    );
    p.final_legs[0] = leg(10, "A", "IF");
    assert!(p.route().err().unwrap().contains("Discontinuous"));
}

#[test]
fn rejects_broken_data_without_skipping_a_leg() {
    for kind in ["HM", "RF", "AF", "PI", "CA", "DF", "IF", ""] {
        let mut p = procedure();
        p.final_legs[1].path_terminator = kind.into();
        assert!(p.route().is_err(), "{kind}");
    }
    let mut p = procedure();
    p.final_legs[1].is_missed_approach = true;
    assert!(p.route().is_err());
    p.final_legs[1] = leg(20, "B", "CF");
    assert!(p.route().err().unwrap().contains("Missing CF"));
    p.final_legs[1].course = Some(360.1);
    assert!(p.route().is_err());
    p.final_legs[1] = leg(20, "B", "TF");
    p.final_legs[1].altitude = Some(3000.);
    p.final_legs[1].altitude_constraint = Some("between".into());
    assert!(p.route().is_err());
    p.final_legs[1] = leg(20, "B", "TF");
    p.mag_var = f64::NAN;
    assert!(p.route().is_err());
    p.mag_var = 0.;
    p.waypoints[1].lat = 39.801;
    assert!(p.route().is_err());
    p.waypoints[1].lat = f64::NAN;
    assert!(p.route().err().unwrap().contains("coordinates"));
    p.waypoints.remove(1);
    assert!(p.route().err().unwrap().contains("Missing waypoint"));
}

#[test]
fn deterministic_wind_corrected_nav_and_single_completion() {
    let run = || {
        let mut f = Flight::new(&procedure(), 3000., 110.).unwrap();
        assert_eq!(f.heading, 12.);
        f.apply(Controls {
            lateral: Lateral::NAV,
            wind_from_deg: 102.,
            wind_kt: 20.,
            ..f.controls
        })
        .unwrap();
        assert_eq!(fly(&mut f, 5000), 1);
        assert_eq!(f.passed, ["B", "C"]);
        assert!(f.findings.is_empty());
        assert!(f.snapshot().guidance.is_none());
        assert!(f.pos.x.abs() < 0.01);
        f
    };
    let mut f = run();
    assert!(!f.step());
    assert_eq!(f.snapshot(), run().snapshot());
}

#[test]
fn altitude_capture_and_five_second_latches_retain_recovered_busts() {
    let mut f = Flight::new(&procedure(), 3000., 110.).unwrap();
    f.apply(Controls {
        vertical: Vertical::VS,
        vs_fpm: -600.,
        altitude_ft: 2700.,
        speed_kt: 100.,
        ..f.controls
    })
    .unwrap();
    fly(&mut f, 49);
    assert!(f.findings.is_empty());
    f.step();
    assert_eq!(f.findings[0].time_s, 5.);
    assert_eq!(f.speed, 100.);
    fly(&mut f, 300);
    assert_eq!(f.altitude, 2700.);
    assert_eq!(f.vs, 0.);
    assert_eq!(f.controls.vertical, Vertical::ALT);
    assert_eq!(f.findings.len(), 2);
    f.apply(Controls {
        altitude_ft: 3000.,
        ..f.controls
    })
    .unwrap();
    fly(&mut f, 1400);
    assert_eq!(f.altitude, 3000.);
    assert_eq!(f.findings.len(), 2);
}

#[test]
fn turns_short_way_and_recovers_positive_xtk_without_false_sequencing() {
    let mut f = Flight::new(&procedure(), 3000., 110.).unwrap();
    f.apply(Controls {
        heading_deg: 355.,
        ..f.controls
    })
    .unwrap();
    f.step();
    assert!(f.heading < 12.);
    f.apply(Controls {
        heading_deg: 42.,
        ..f.controls
    })
    .unwrap();
    fly(&mut f, 600);
    assert!(f.snapshot().guidance.unwrap().xtk_nm > 0.7);
    assert_eq!(f.findings.len(), 1);
    f.apply(Controls {
        lateral: Lateral::NAV,
        ..f.controls
    })
    .unwrap();
    fly(&mut f, 1000);
    assert!(f.snapshot().guidance.unwrap().xtk_nm.abs() < 0.1);
    assert_eq!(f.findings.len(), 1);
    f.pos.x = 1.;
    f.pos.z = 0.;
    f.step();
    assert!(f.passed.is_empty());
}

#[test]
fn invalid_controls_leave_the_session_untouched() {
    assert!(Flight::new(&procedure(), f64::NAN, 110.).is_err());
    let mut f = Flight::new(&procedure(), 3000., 110.).unwrap();
    let old = f.controls;
    for invalid in [
        Controls {
            wind_kt: f64::NAN,
            ..old
        },
        Controls {
            speed_kt: 0.,
            ..old
        },
        Controls {
            vertical: Vertical::VS,
            vs_fpm: -500.,
            altitude_ft: 3500.,
            ..old
        },
    ] {
        assert!(f.apply(invalid).is_err());
        assert_eq!(f.controls, old);
    }
}

#[test]
fn acknowledgement_is_independent_of_compliance_and_pause() {
    let mut p = procedure();
    p.lesson = true;
    let mut f = Flight::new(&p, 3000., 110.).unwrap();
    fly(&mut f, 150);
    assert!(f.findings.is_empty());
    f.step();
    f.acknowledge(0);
    f.acknowledge(0);
    assert_eq!(f.findings.len(), 1);
    fly(&mut f, 99);
    f.acknowledge(1);
    fly(&mut f, 250);
    assert_eq!(f.findings.len(), 2);
    assert_eq!(f.lesson.log.len(), 3);
    assert_eq!(f.report().track.len(), 51);
    assert!(!f.report().complete);
}

#[test]
fn checks_both_bounds_at_capture() {
    for (alt, misses) in [(1000., 1), (1800., 0), (2200., 0), (3000., 1)] {
        let mut p = procedure();
        let fix = &mut p.final_legs[1];
        fix.altitude = Some(2200.);
        fix.altitude_lower = Some(1800.);
        fix.altitude_constraint = Some("between".into());
        let mut f = Flight::new(&p, alt, 110.).unwrap();
        assert_eq!(
            f.snapshot().guidance.unwrap().restriction,
            Some("1800–2200 ft")
        );
        fly(&mut f, 2200);
        assert_eq!(f.restriction_misses, misses);
    }
}

#[test]
fn rf_and_af_follow_shared_arc_instead_of_the_chord() {
    for kind in ["RF", "AF"] {
        let mut p = procedure();
        p.waypoints[0].lon -= 0.1;
        p.waypoints[2].lat = 39.8;
        p.waypoints[1].lat = 39.877;
        p.final_legs.truncate(2);
        let arc = &mut p.final_legs[1];
        arc.path_terminator = kind.into();
        arc.rf_center_waypoint_id = Some("C".into());
        arc.rf_turn_direction = Some("R".into());
        let mut f = Flight::new(&p, 2000., 110.).unwrap();
        assert!(f.route.legs[0].length > 7.);
        assert!(f.report().procedure.len() > 10);
        f.controls.lateral = Lateral::NAV;
        assert_eq!(fly(&mut f, 4000), 1);
        assert!(f.findings.is_empty());
    }
}

#[test]
fn all_hold_terminators_require_a_full_circuit() {
    for kind in ["HA", "HF", "HM"] {
        let mut p = procedure();
        let mut hold = leg(40, "C", kind);
        hold.altitude = Some(2000.);
        hold.hold_time = Some(1.);
        hold.hold_turn_direction = Some("L".into());
        hold.hold_course = Some(12.);
        p.final_legs.push(hold);
        let mut f = Flight::new(&p, 2000., 110.).unwrap();
        f.controls.lateral = Lateral::NAV;
        assert_eq!(fly(&mut f, 4100), 0);
        assert_eq!(f.passed, ["B", "C"]);
        assert_eq!(fly(&mut f, 6000), 1);
        assert_eq!(f.passed, ["B", "C", "C"]);
    }
}

#[test]
fn unsupported_missed_leg_and_ambiguous_map_fail_before_launch() {
    let mut p = procedure();
    let mut map = p.final_legs.pop().unwrap();
    map.is_missed_approach = true;
    map.is_map = true;
    let mut vector = leg(40, "", "VD");
    vector.is_missed_approach = true;
    p.missed_legs = Some(vec![map, vector]);
    p.fly_missed = true;
    assert!(p.route().err().unwrap().contains("Unsupported VD"));
    p.missed_legs.as_mut().unwrap()[1].is_map = true;
    assert!(p.route().err().unwrap().contains("ambiguous MAP"));
}

#[test]
fn toga_waits_for_actual_map_passage_and_does_not_start_early() {
    let mut p = procedure();
    let mut map = p.final_legs.pop().unwrap();
    map.is_missed_approach = true;
    map.is_map = true;
    map.altitude = Some(50.);
    let mut hold = leg(40, "C", "HM");
    hold.is_missed_approach = true;
    hold.altitude_constraint = Some("+".into());
    hold.altitude = Some(2000.);
    hold.hold_course = Some(12.);
    hold.hold_turn_direction = Some("R".into());
    p.missed_legs = Some(vec![map, hold]);
    p.fly_missed = true;
    let mut f = Flight::new(&p, 2000., 110.).unwrap();
    f.sequence();
    f.pos = Position { x: 0., z: 0.03 };
    assert!(!f.step());
    assert!(f.toga().is_err());
    fly(&mut f, 10);
    assert!(f.pos.z < 0.);
    assert!(f.waiting_toga());
    f.toga().unwrap();
    assert!(f.missed);
    assert!(f.toga().is_err());
}

#[test]
fn course_intercept_needs_two_forward_rays() {
    let from = Position { x: 0., z: 0. };
    let fix = Position { x: 2., z: -2. };
    let p = from.intercept(90., fix, 0.).unwrap();
    assert!((p.x - 2.).abs() < 1e-6 && p.z.abs() < 1e-6);
    assert!(from.intercept(270., fix, 0.).is_err());
    assert!(from.intercept(90., fix, 180.).is_err());
    assert!(from.intercept(0., fix, 0.).is_err());
}

#[test]
fn missed_targets_preserve_both_bounds_and_do_not_descend_to_a_lower_minimum() {
    let mut l = leg(40, "FIX", "TF");
    l.is_missed_approach = true;
    l.altitude = Some(2000.);
    assert!(l.restriction(None).is_err());
    for (code, low, high) in [
        ("at", false, false),
        ("+", false, true),
        ("-", true, false),
        ("between", true, false),
    ] {
        l.altitude_constraint = Some(code.into());
        l.altitude_lower = (code == "between").then_some(1700.);
        let r = l.restriction(Some(1000.)).unwrap().unwrap();
        assert_eq!(r.target, 2000.);
        assert_eq!(r.met(1800.), low);
        assert_eq!(r.met(2200.), high);
        assert_eq!(r.met(1599.), code == "-");
        assert!(r.met(2100.));
    }
    l.altitude_constraint = Some("+".into());
    assert!(l.restriction(None).is_err());
    l.altitude_lower = None;
    assert_eq!(l.restriction(Some(2500.)).unwrap().unwrap().target, 2500.);
    l.altitude = None;
    assert!(l.restriction(None).is_err());
}

#[path = "controller_tests.rs"]
mod controllers;
#[test]
fn standard_day_climb_and_cruise_match_the_handbook() {
    assert_eq!(AIRCRAFT.climb(0.), (74., 730.));
    assert_eq!(AIRCRAFT.climb(2500.), (73., 637.5));
    assert_eq!(AIRCRAFT.climb(8000.), (72., 410.));
    assert_eq!(AIRCRAFT.climb(12000.), (72., 220.));
    assert_eq!(AIRCRAFT.cruise_power(2000., 110.), Some([2400., 64.]));
    assert_eq!(AIRCRAFT.cruise_power(8000., 124.), Some([2700., 77.]));
    assert_eq!(AIRCRAFT.cruise_power(4000., 70.), None);
    assert_eq!(AIRCRAFT.tas(110., 0.), 107.);
    assert!((AIRCRAFT.tas(70., 2000.) - 72.1).abs() < 0.1);
    assert!(AIRCRAFT.max_kias(10000.) < AIRCRAFT.max_kias(2000.));
    // Integrating the rate column at calibrated TAS gives 25.82 NM
    // (the separate whole-NM distance column gives 27).
    assert!((AIRCRAFT.climb_nm(0., 10000.) - 25.82).abs() < 0.01);
}

#[test]
fn performance_limits_apply_at_launch_and_in_flight() {
    let p = procedure();
    for (altitude, speed) in [(12001., 70.), (3000., 64.), (3000., 129.), (10000., 110.)] {
        assert!(Flight::new(&p, altitude, speed).is_err());
    }
    let mut f = Flight::new(&p, 8000., 72.).unwrap();
    let controls = Controls {
        vertical: Vertical::VS,
        altitude_ft: 9000.,
        vs_fpm: 410.,
        ..f.controls
    };
    assert!(
        f.apply(Controls {
            vs_fpm: 411.,
            ..controls
        })
        .is_err()
    );
    assert!(
        f.apply(Controls {
            speed_kt: 95.,
            ..controls
        })
        .is_err()
    );
    assert!(
        f.apply(Controls {
            altitude_ft: 7000.,
            vs_fpm: -801.,
            ..controls
        })
        .is_err()
    );
    assert!(
        f.apply(Controls {
            speed_kt: 300.,
            ..controls
        })
        .is_err()
    );
    f.apply(controls).unwrap();
    f.step();
    assert_eq!(f.vs, 410.);
    fly(&mut f, 600);
    assert!(f.vs < 410. && f.vs > 360.);
    f.apply(Controls {
        vertical: Vertical::ALT,
        altitude_ft: 7000.,
        ..f.controls
    })
    .unwrap();
    f.step();
    assert_eq!(f.vs, -500.);
}

#[test]
fn standard_rate_turn_can_consume_the_remaining_intercept() {
    let from = Position { x: 0., z: 0. };
    let fix = Position { x: 1.5, z: -1. };
    assert!(from.intercept(45., fix, 90.).is_ok());
    let rollout = from.rollout(180., 45., Some("L"), 7900.);
    assert!(rollout.intercept(45., fix, 90.).is_err());
}

#[test]
fn missed_crossing_excuses_only_an_unreachable_lower_bound() {
    // Same two-mile climb at two altitudes. At 8,000 ft even full power
    // cannot make the window. At sea level a low bug is a pilot miss.
    for (start, override_bug, limited) in
        [(8000., false, true), (0., false, false), (0., true, false)]
    {
        let mut p = procedure();
        let mut map = p.final_legs.pop().unwrap();
        map.is_missed_approach = true;
        map.is_map = true;
        map.altitude = Some(start);
        p.waypoints.push(ApproachWaypoint {
            id: "APT_D".into(),
            name: "D".into(),
            lat: 40.033,
            lon: -74.,
            waypoint_type: "enroute".into(),
        });
        let mut step = leg(40, "D", "TF");
        step.is_missed_approach = true;
        step.altitude_constraint = Some("between".into());
        step.altitude_lower = Some(start + 800.);
        step.altitude = Some(start + 900.);
        let mut hold = leg(50, "D", "HM");
        hold.is_missed_approach = true;
        hold.altitude_constraint = Some("+".into());
        hold.altitude = step.altitude;
        hold.hold_course = Some(12.);
        hold.hold_turn_direction = Some("R".into());
        p.missed_legs = Some(vec![map, step, hold]);
        p.fly_missed = true;
        let mut f = Flight::new(&p, start, 70.).unwrap();
        for _ in 0..7000 {
            f.step();
            if f.waiting_toga() {
                break;
            }
        }
        f.toga().unwrap();
        if override_bug {
            f.apply(Controls {
                altitude_ft: start + 300.,
                ..f.controls
            })
            .unwrap();
        }
        assert_eq!(fly(&mut f, 9000), 1);
        let crossings = &f.missed_crossings;
        assert_eq!(crossings.len(), 2);
        assert_eq!(crossings[0].met, !limited && !override_bug);
        assert_eq!(crossings[0].performance_limited, limited);
        assert!(crossings[1].met && !crossings[1].performance_limited);
        assert_eq!(f.restriction_misses, u32::from(override_bug));
        assert_eq!(
            f.findings
                .iter()
                .any(|e| e.message.starts_with("Crossed at ")),
            override_bug
        );
    }
}
