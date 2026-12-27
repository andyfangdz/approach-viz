use super::*;
use Action::*;

fn flight(unit: Unit, kind: &str) -> Flight {
    let mut p = procedure();
    p.approach_type = Some(kind.into());
    if kind == "ILS" {
        p.station = Some(navigation::Station {
            ident: "ITST".into(),
            lat: 40.02,
            lon: -74.,
            mag_var: -12.,
            course: Some(12.),
            khz: 111750,
            vor_class: None,
            gs_lat: None,
            gs_lon: None,
            gs_elevation_ft: None,
            gs_angle: Some(3.),
            width_deg: Some(5.),
            field_elevation_ft: Some(0.),
        });
    }
    let mut map = p.final_legs.pop().unwrap();
    map.is_missed_approach = true;
    map.is_map = true;
    map.altitude = Some(50.);
    map.vertical_angle_deg = Some(3.);
    map.threshold_elevation_ft = Some(0.);
    p.tch_ft = Some(50.);
    p.missed_legs = Some(vec![map]);
    p.final_legs[0].altitude = Some(2600.);
    p.final_legs[1].altitude = Some(1960.);
    p.final_legs[1].is_final_approach_fix = true;
    let mut f = Flight::new(&p, 2600., 70.).unwrap();
    f.install(unit, kind).unwrap();
    f
}

#[test]
fn kap_apr_holds_heading_then_captures_localizer_then_glideslope() {
    let mut f = flight(Unit::Kap140, "ILS");
    f.pos.x = 0.45;
    f.control(Heading(342.)).unwrap();
    f.control(APR).unwrap();
    assert_eq!(f.controls.lateral, Lateral::HDG);
    fly(&mut f, 300);
    assert_eq!(f.controls.lateral, Lateral::LOC);
    assert_eq!(f.controls.vertical, Vertical::ALT);
    assert!(f.panel.unwrap().compliant(f.controls));
    fly(&mut f, 2200);
    assert_eq!(f.controls.vertical, Vertical::GS);
    assert_eq!(fly(&mut f, 4000), 1);
    assert!((f.altitude - 50.).abs() < 1.);
}

#[test]
fn kap_trim_preselect_arm_and_recall_are_independent() {
    let mut f = flight(Unit::Kap140, "ILS");
    assert!(f.control(IAS).is_err());
    f.control(TurnAltitude(4)).unwrap();
    f.control(Up).unwrap();
    fly(&mut f, 300);
    assert_eq!(f.altitude, 2620.);
    f.control(ARM).unwrap();
    f.control(ALT).unwrap();
    fly(&mut f, 31);
    f.control(Up).unwrap();
    assert_eq!(f.controls.vs_fpm, 0.);
    for _ in 0..6 {
        f.control(Up).unwrap();
    }
    fly(&mut f, 450);
    assert!(f.altitude > 3000.);
    f.control(Altitude(3200.)).unwrap();
    fly(&mut f, 500);
    assert_eq!(f.controls.vertical, Vertical::ALT);
    assert_eq!(f.altitude, 3200.);
    f.control(BARO).unwrap();
    f.control(TurnAltitude(1)).unwrap();
    assert_eq!(f.controls.altitude_ft, 3200.);
    f.control(REV).unwrap();
    fly(&mut f, 500);
    assert_ne!(f.controls.vertical, Vertical::GS);
}

#[test]
fn gfc_ias_uses_excess_power_and_captures_alts_then_alt() {
    let mut f = flight(Unit::Gfc500, "ILS");
    f.control(Altitude(3200.)).unwrap();
    f.control(IAS).unwrap();
    fly(&mut f, 100);
    assert_eq!(f.altitude, 2600.);
    f.control(Power(85.)).unwrap();
    for _ in 0..600 {
        f.step();
        if f.controls.vertical != Vertical::IAS {
            break;
        }
        assert!(f.vs <= AIRCRAFT.available_fpm(f.altitude - f.vs * DT / 60., f.speed) + 1e-6);
    }
    assert_eq!(f.controls.vertical, Vertical::ALTS);
    assert!((f.speed - 70.).abs() < 1.);
    fly(&mut f, 400);
    assert_eq!(f.controls.vertical, Vertical::ALT);
    assert_eq!(f.altitude, 3200.);
}

#[test]
fn gfc_vnav_requires_lower_preselect_then_hands_off_to_gp() {
    let mut f = flight(Unit::Gfc500, "RNAV");
    f.control(APR).unwrap();
    f.control(VNAV).unwrap();
    fly(&mut f, 30);
    assert_eq!(f.controls.vertical, Vertical::ALT);
    f.control(Altitude(1500.)).unwrap();
    fly(&mut f, 800);
    assert_eq!(f.controls.vertical, Vertical::VNAV);
    assert!(f.altitude < 2500.);
    assert_eq!(f.snapshot().deviation_ft, None);
    fly(&mut f, 2400);
    assert_eq!(f.controls.vertical, Vertical::GP);
    f.control(NAV).unwrap();
    assert_eq!(f.controls.lateral, Lateral::NAV);
    assert_eq!(f.controls.vertical, Vertical::PIT);
    f.control(NAV).unwrap();
    assert_eq!(f.controls.lateral, Lateral::ROL);
}

#[test]
fn gfc_fd_does_not_move_servos_and_lvl_cancels_both_axes() {
    let mut f = flight(Unit::Gfc500, "ILS");
    for key in [AP, FD, TRK, WindFrom(102.), Wind(20.), VS, Up] {
        f.control(key).unwrap();
    }
    fly(&mut f, 100);
    assert_eq!(f.heading, 12.);
    assert_eq!(f.altitude, 2600.);
    f.control(AP).unwrap();
    fly(&mut f, 100);
    assert!((f.track).min(360. - f.track) < 0.1);
    assert!(f.altitude > 2600.);
    f.control(LVL).unwrap();
    fly(&mut f, 5);
    assert_eq!((f.bank, f.vs), (0., 0.));
}

#[test]
fn atc_checks_pilot_power_and_disconnect_for_both_panels() {
    for unit in [Unit::Gfc500, Unit::Kap140] {
        for action in [Power(85.), AP] {
            let mut f = flight(unit, "ILS");
            f.begin_lesson(&procedure()).unwrap();
            f.acknowledge(0);
            f.control(action).unwrap();
            fly(&mut f, 205);
            assert!(
                f.findings
                    .iter()
                    .any(|e| e.message.contains("speed and bugs"))
            );
        }
    }
}

#[test]
fn kap_engagement_and_held_trim_sync_on_release() {
    let mut f = flight(Unit::Kap140, "ILS");
    f.control(AP).unwrap();
    assert!(!f.panel.unwrap().ap);
    f.control(AP).unwrap();
    assert_eq!(f.controls.lateral, Lateral::ROL);
    assert_eq!(f.controls.vertical, Vertical::VS);
    f.control(ALT).unwrap();
    f.control(HoldUp).unwrap();
    fly(&mut f, 120);
    f.control(Release).unwrap();
    fly(&mut f, 100);
    assert!((f.altitude - 2700.).abs() < 0.1);
    assert_eq!(f.controls.altitude_ft, 2600.);
}

#[test]
fn gfc_inhibits_reciprocal_loc_and_vnav_respects_altitude_floor() {
    let mut f = flight(Unit::Gfc500, "ILS");
    f.heading = 192.;
    f.control(APR).unwrap();
    assert_eq!(f.controls.lateral, Lateral::HDG);
    f.heading = 12.;
    f.step();
    assert_eq!(f.controls.lateral, Lateral::LOC);
    f.control(Altitude(2400.)).unwrap();
    f.control(VNAV).unwrap();
    fly(&mut f, 1500);
    assert_eq!(f.controls.vertical, Vertical::ALT);
    assert_eq!(f.altitude, 2400.);
}

#[test]
fn gfc_vnav_override_retains_arm_without_immediate_recapture() {
    let mut f = flight(Unit::Gfc500, "RNAV");
    f.control(Altitude(1300.)).unwrap();
    f.control(VNAV).unwrap();
    fly(&mut f, 100);
    assert_eq!(f.controls.vertical, Vertical::VNAV);
    f.control(ALT).unwrap();
    fly(&mut f, 50);
    assert_eq!(f.controls.vertical, Vertical::ALT);
}

#[test]
fn panel_targets_and_director_respect_high_altitude_performance() {
    for unit in [Unit::Kap140, Unit::Gfc500] {
        let mut f = Flight::new(&procedure(), 8000., 72.).unwrap();
        f.install(unit, "RNAV").unwrap();
        let max = f.snapshot().max_kias;
        for speed in [64., max + 1., f64::NAN] {
            assert!(f.control(Power(speed)).is_err());
        }
        assert!(f.control(Altitude(12001.)).is_err());
        f.control(Altitude(9000.)).unwrap();
        if unit == Unit::Gfc500 {
            f.control(IAS).unwrap();
            for _ in 0..60 {
                f.control(Down).unwrap();
            }
            assert_eq!(f.panel.unwrap().ias, max);
            for _ in 0..60 {
                f.control(Up).unwrap();
            }
            assert_eq!(f.panel.unwrap().ias, AIRCRAFT.min_kias);
            f.control(IAS).unwrap();
            f.control(IAS).unwrap();
            f.control(Power(max)).unwrap();
            f.control(AP).unwrap();
            assert_eq!(f.director_cue().unwrap()[1], 410.);
            f.control(AP).unwrap();
        } else {
            f.control(ALT).unwrap();
            for _ in 0..8 {
                f.control(Up).unwrap();
            }
            assert_eq!(f.controls.vs_fpm, 410.);
        }
        f.step();
        assert_eq!(f.vs, 410.);
        fly(&mut f, 300);
        assert!(f.vs < 410. && f.vs > 390.);
        f.control(Heading(20.)).unwrap();
        assert_eq!(f.controls.heading_deg, 20.);
    }
}

#[test]
fn validated_profile_alone_cannot_arm_vertical_or_command_a_threshold_crossing() {
    let mut f = flight(Unit::Gfc500, "RNAV");
    assert_eq!(f.snapshot().service, Some("LPV"));
    assert_eq!(f.snapshot().deviation_ft, None);
    f.control(APR).unwrap();
    fly(&mut f, 3500);
    let n = f.snapshot().needle.unwrap();
    assert_eq!(n.phase, "LPV");
    assert!(n.scale < 0.3 && n.scale > 350. / 6076.12);

    let mut p = procedure();
    let mut map = p.final_legs.pop().unwrap();
    map.is_missed_approach = true;
    map.is_map = true;
    map.altitude = Some(50.);
    map.threshold_elevation_ft = Some(0.);
    map.vertical_angle_deg = Some(3.);
    p.tch_ft = Some(50.);
    p.missed_legs = Some(vec![map]);
    p.final_legs[1].altitude = Some(1960.);
    p.final_legs[1].is_final_approach_fix = true;
    p.minima = vec!["LNAV".into()];
    let mut f = Flight::new(&p, 1960., 70.).unwrap();
    assert!(f.snapshot().profile_valid);
    assert!(
        f.apply(Controls {
            vertical: Vertical::GP,
            ..f.controls
        })
        .is_err()
    );
    f.install(Unit::Gfc500, "RNAV").unwrap();
    f.control(APR).unwrap();
    fly(&mut f, 3400);
    let state = f.snapshot();
    assert_eq!(state.guidance.unwrap().restriction, None);
    assert_eq!(state.deviation_ft, None);
    assert_eq!(state.controls.vertical, Vertical::ALT);
    assert_eq!(state.gs_error, None);
    assert_eq!(fly(&mut f, 4000), 1);
    assert_eq!(f.restriction_misses, 0);
}
