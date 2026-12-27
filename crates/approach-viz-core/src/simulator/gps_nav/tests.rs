use super::*;

fn gps_procedure(minima: &[&str]) -> Procedure {
    let mut p = procedure();
    p.minima = minima.iter().map(|v| v.to_string()).collect();
    let mut map = p.final_legs.pop().unwrap();
    map.is_missed_approach = true;
    map.is_map = true;
    map.altitude = Some(50.);
    map.threshold_elevation_ft = Some(0.);
    map.vertical_angle_deg = Some(3.);
    let faf = &mut p.final_legs[1];
    faf.is_final_approach_fix = true;
    faf.altitude = Some(1960.);
    faf.vertical_angle_deg = Some(3.);
    p.tch_ft = Some(50.);
    p.missed_legs = Some(vec![map]);
    p
}

#[test]
fn enroute_terminal_linear_and_angular_sensitivity() {
    let mut f = Flight::new(&gps_procedure(&["LPV", "LNAV"]), 1960., 70.).unwrap();
    for (range, phase, scale) in [(32., "ENR", 2.), (30.5, "ENR", 1.5), (30., "TERM", 1.)] {
        f.pos.z = range;
        let n = f.snapshot().needle.unwrap();
        assert_eq!((n.phase, n.scale), (phase, scale))
    }
    let faf = f.route.legs[0].end;
    let at_faf = 350. / 6076.12 + faf.distance(f.route.legs[1].end) * 2_f64.to_radians().tan();
    for (d, scale) in [(2., 1.), (1., (1. + at_faf) / 2.), (0., at_faf)] {
        f.pos = faf.offset(180., d);
        assert!((f.snapshot().needle.unwrap().scale - scale).abs() < 1e-8)
    }
    f.sequence();
    f.pos.z = 1.;
    let n = f.snapshot().needle.unwrap();
    assert_eq!(n.phase, "LPV");
    assert!((n.scale - (350. / 6076.12 + 2_f64.to_radians().tan())).abs() < 1e-8);

    let mut p = gps_procedure(&["LNAV"]);
    p.tch_ft = None;
    let mut f = Flight::new(&p, 1960., 70.).unwrap();
    for (d, scale) in [(2., 1.), (1., 0.65), (0., 0.3)] {
        f.pos = faf.offset(180., d);
        assert!((f.snapshot().needle.unwrap().scale - scale).abs() < 1e-8)
    }
}

#[test]
fn published_minima_profile_and_advisory_are_distinct() {
    for (minima, mode) in [
        (vec!["LNAV", "LNAV/VNAV", "LPV"], "LPV"),
        (vec!["LNAV", "LNAV/VNAV"], "L/VNAV"),
        (vec!["LNAV"], "LNAV+V"),
    ] {
        let mut p = gps_procedure(&minima);
        let mut f = Flight::new(&p, 1960., 70.).unwrap();
        f.install(Unit::Gfc500, "RNAV").unwrap();
        f.sequence();
        f.pos = f.route.legs[0].end;
        let state = f.snapshot();
        let gps = state.gps.unwrap();
        assert_eq!((gps.mode, gps.approach), ("APR", Some(mode)));
        assert_eq!(gps.advisory, mode == "LNAV+V");
        assert!(state.deviation_ft.unwrap().abs() < 30.);
        assert_eq!(state.guidance.unwrap().restriction.is_none(), gps.advisory);
        p.tch_ft = None;
        let mut f = Flight::new(&p, 1960., 70.).unwrap();
        f.install(Unit::Gfc500, "RNAV").unwrap();
        f.sequence();
        assert_eq!(f.snapshot().gps.unwrap().approach, Some("LNAV"));
        assert_eq!(f.snapshot().deviation_ft, None);
    }
    let mut f = Flight::new(&gps_procedure(&[]), 1960., 70.).unwrap();
    f.sequence();
    assert_eq!(f.snapshot().gps.unwrap().approach, None);
    assert_eq!(f.snapshot().service, None);
}

#[test]
fn apr_coupling_depends_on_controller_and_gps_service() {
    for (minimum, service, kap, gfc) in [
        ("LPV", "LPV", Vertical::GS, Vertical::GP),
        ("LNAV/VNAV", "L/VNAV", Vertical::GS, Vertical::GP),
        ("LNAV", "LNAV+V", Vertical::ALT, Vertical::GP),
        ("LNAV", "LNAV", Vertical::ALT, Vertical::ALT),
    ] {
        let mut p = gps_procedure(&[minimum]);
        if service == "LNAV" {
            p.final_legs[1].vertical_angle_deg = None;
        }
        for (unit, expected) in [(Unit::Kap140, kap), (Unit::Gfc500, gfc)] {
            let mut f = Flight::new(&p, 1960., 70.).unwrap();
            f.install(unit, "RNAV").unwrap();
            f.control(Action::APR).unwrap();
            assert_eq!(f.controls.vertical, Vertical::ALT);
            assert_eq!(f.snapshot().deviation_ft, None);
            fly(&mut f, 3400);
            let state = f.snapshot();
            assert_eq!(state.needle, Some(state.gps.as_ref().unwrap().needle));
            assert_eq!(state.needle.unwrap().phase, service);
            assert_eq!(state.deviation_ft.is_some(), service != "LNAV");
            assert_eq!(state.controls.lateral, Lateral::NAV);
            assert_eq!(state.controls.vertical, expected, "{unit:?} {service}");
            if expected == Vertical::ALT {
                assert_eq!(state.altitude_ft, 1960.);
            } else {
                assert!(state.deviation_ft.unwrap().abs() < 1.);
                assert!(state.vs_fpm < 0.);
                f.pos.x = 0.5;
                f.step();
                assert_eq!(f.snapshot().deviation_ft, None);
                assert_eq!(f.controls.vertical, Vertical::ALT);
            }
        }
    }
}

#[test]
fn kap_nav_and_invalid_lpv_profile_cannot_capture_gs() {
    let mut p = gps_procedure(&["LPV", "LNAV"]);
    for action in [Action::NAV, Action::APR] {
        if action == Action::APR {
            p.tch_ft = None;
        }
        let mut f = Flight::new(&p, 1960., 70.).unwrap();
        f.install(Unit::Kap140, "RNAV").unwrap();
        f.control(action).unwrap();
        fly(&mut f, 3400);
        let state = f.snapshot();
        assert_eq!(state.controls.vertical, Vertical::ALT);
        assert_eq!(state.deviation_ft.is_some(), action == Action::NAV);
        assert_eq!(state.gs_error.is_some(), action == Action::APR);
    }
}

#[test]
fn anticipates_turn_before_sequencing_at_the_bisector() {
    let mut p = procedure();
    p.waypoints[2].lat = 39.9;
    p.waypoints[2].lon += 0.1;
    let mut f = Flight::new(&p, 2000., 70.).unwrap();
    f.controls.lateral = Lateral::NAV;
    f.pos = f.route.legs[0].end.offset(180., 0.35);
    f.step();
    assert!(f.bank > 0.);
    assert!(f.passed.is_empty());
    for _ in 0..300 {
        f.step();
        if !f.passed.is_empty() {
            break;
        }
    }
    assert_eq!(f.passed, ["B"]);
    assert!((40.0..=50.).contains(&f.track));
    assert!(f.pos.distance(f.route.legs[0].end) > 0.1);
    assert_eq!(fly(&mut f, 3000), 1);
}

#[test]
fn obs_projects_a_linear_course_holds_then_resumes() {
    let mut f = Flight::new(&gps_procedure(&["LPV"]), 1960., 70.).unwrap();
    f.install(Unit::Kap140, "RNAV").unwrap();
    f.control(Action::OBS).unwrap();
    f.control(Action::Course(102.)).unwrap();
    let b = f.route.legs[0].end;
    f.pos = b.offset(270., 1.);
    f.pos.z += 0.2;
    let n = f.snapshot().needle.unwrap();
    assert_eq!(n.from, Some(false));
    assert!((n.deviation.unwrap() - 0.2).abs() < 1e-8);
    f.control(Action::Course(12.)).unwrap();
    f.pos = b.offset(0., 0.15);
    fly(&mut f, 25);
    assert!(f.passed.is_empty());
    assert_eq!(f.snapshot().needle.unwrap().from, Some(true));
    assert_eq!(f.snapshot().gps.unwrap().mode, "TERM");
    f.control(Action::OBS).unwrap();
    f.step();
    assert_eq!(f.passed, ["B"]);
    assert!(f.control(Action::OBS).is_err());
}

#[test]
fn map_freezes_final_until_release_then_tracks_missed_and_hold() {
    let mut p = gps_procedure(&["LPV"]);
    let mut climb = leg(40, "", "CA");
    climb.course = Some(12.);
    let mut direct = leg(50, "B", "DF");
    let mut hold = leg(60, "B", "HM");
    hold.hold_course = Some(192.);
    hold.hold_turn_direction = Some("R".into());
    hold.hold_distance = Some(2.);
    for l in [&mut climb, &mut direct, &mut hold] {
        l.is_missed_approach = true;
        l.altitude = Some(1000.);
        l.altitude_constraint = Some("+".into());
    }
    p.fly_missed = true;
    p.missed_legs
        .as_mut()
        .unwrap()
        .extend([climb, direct, hold]);
    let mut f = Flight::new(&p, 1960., 70.).unwrap();
    f.install(Unit::Gfc500, "RNAV").unwrap();
    f.control(Action::APR).unwrap();
    assert!(f.control(Action::Unsuspend).is_err());
    for _ in 0..8000 {
        f.step();
        if f.waiting_toga() {
            break;
        }
    }
    fly(&mut f, 50);
    let state = f.snapshot();
    let gps = state.gps.unwrap();
    assert!(gps.suspended);
    assert_eq!(gps.fix, "C");
    assert_eq!(state.guidance.unwrap().fix, "C");
    assert_eq!(gps.needle.from, Some(true));
    assert_eq!(state.deviation_ft, None);
    assert_eq!(f.passed, ["B", "C"]);
    f.control(Action::Unsuspend).unwrap();
    assert_eq!(f.snapshot().gps.unwrap().mode, "MAPR");
    assert_eq!(f.snapshot().needle.unwrap().scale, 0.3);
    assert_eq!(f.snapshot().guidance.unwrap().kind, "CA");
    // The held heading delayed the climb and its altitude termination.
    for _ in 0..2000 {
        f.step();
        if f.passed.len() == 3 {
            break;
        }
    }
    let direct = f.snapshot();
    assert_eq!(direct.guidance.unwrap().kind, "DF");
    assert!(direct.needle.unwrap().deviation.unwrap().abs() < 1e-8);
    assert_eq!(fly(&mut f, 15000), 1);
    assert_eq!(f.passed, ["B", "C", "Climb", "B", "B"]);
}

#[test]
fn missing_entry_altitude_starts_the_profile_at_the_training_altitude() {
    let p = gps_procedure(&["LPV"]);
    let f = Flight::new(&p, 3000., 70.).unwrap();
    assert_eq!(f.route.legs[0].profile, Some((3000., 1960.)));
}
