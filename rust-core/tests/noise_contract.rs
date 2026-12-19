use qwiz_core::{calibrate, personal, phase_at, power, standings, timeline, Meter, Mode, Phase, Team};

#[test]
fn hall_schedule_matches_current_game() {
    let schedule = timeline(0.0, Mode::Hall, &["a", "b", "a"], 20.0, 2000.0).unwrap();
    assert_eq!(schedule.slots.len(), 2);
    for (at, expected) in [
        (9999.0, Phase::Rules), (10000.0, Phase::Permission),
        (17000.0, Phase::Calibration), (20000.0, Phase::Measure),
        (40000.0, Phase::Change), (42000.0, Phase::Measure),
        (62000.0, Phase::Settle), (64000.0, Phase::Results),
        (72000.0, Phase::Done),
    ] { assert_eq!(phase_at(&schedule, at).0, expected); }
    assert_eq!(phase_at(&schedule, 42000.0).2, Some(1));
    assert_eq!(schedule.slots[1].team.as_deref(), Some("b"));
}

#[test]
fn devices_and_invalid_clock() {
    let schedule = timeline(1.0, Mode::Devices, &["a", "b"], f64::INFINITY, 5000.0).unwrap();
    assert_eq!(schedule.slots.len(), 1);
    assert_eq!(schedule.slots[0].team, None);
    assert_eq!(schedule.slots[0].expected, 100);
    assert_eq!(schedule.results, 45001.0);
    assert!(timeline(f64::NAN, Mode::Hall, &[], 20.0, 2000.0).is_none());
}

#[test]
fn calibration_and_scoring_match_existing_contract() {
    assert_eq!(power(&[0.25, -0.25]), 0.0625);
    assert!(power(&[]).is_nan());
    assert!(power(&[f64::INFINITY]).is_nan());
    assert!(calibrate(&[0.00004; 15]).unwrap().1 > 0.00007);
    assert!(calibrate(&[0.0; 15]).is_none());
    assert!(calibrate(&[0.00001; 9]).is_none());
    let mut samples = vec![0.00001; 8]; samples.extend([0.0002; 7]);
    assert_eq!(calibrate(&samples).unwrap().0, 0.00001);
    assert_eq!(personal(89.0,89.0,100.0), None);
    assert_eq!(personal(90.0,90.0,100.0), Some(90.0));
    assert_eq!(personal(91.0,90.0,100.0), None);
    assert_eq!(personal(100.0,100.0,100.0), Some(100.0));
    assert_eq!(personal(2.5,9.0,10.0), None);
    assert_eq!(personal(f64::NAN,9.0,10.0), None);
}

#[test]
fn equal_team_weight_and_ties() {
    let teams = [
        Team { id:"a", members:&["a1","a2","a3","a1"] },
        Team { id:"b", members:&["b1","b2","b3","b4","b5","b6"] },
        Team { id:"c", members:&["c1","c2","c3"] },
    ];
    let scores = [("a1",90.),("a2",80.),("a3",70.),("b1",80.),("b2",80.),
        ("b3",80.),("b4",80.),("b5",80.),("b6",80.),("c1",100.),("c2",100.),("outsider",100.)];
    let rows = standings(&teams, &scores);
    assert_eq!(rows.iter().map(|r|(r.id.as_str(),r.score,r.place)).collect::<Vec<_>>(),
        vec![("a",Some(80.),Some(1)),("b",Some(80.),Some(1)),("c",None,None)]);
}

#[test]
fn audio_accumulator_is_independent_of_block_boundaries() {
    let input: Vec<f32> = (0..9600).map(|i| if i % 2 == 0 {0.25} else {-0.25}).collect();
    let mut meter = Meter::new(9600);
    let mut outputs = Vec::new();
    for block in input.chunks(128) { meter.push(block, |sample| outputs.push(sample)); }
    assert_eq!(outputs.len(), 1);
    assert_eq!(outputs[0].power, 0.0625);
    assert_eq!(outputs[0].peak, 0.25);
    assert_eq!(meter.pending(), 0);
    meter.push(&input[..100], |_| panic!("premature"));
    meter.reset();
    assert_eq!(meter.pending(), 0);
}
