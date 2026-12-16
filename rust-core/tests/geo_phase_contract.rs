use qwiz_core::geo_phase::{next, Activity, Card, Phase};
use serde_json::json;

fn card(kind: &str, settings: serde_json::Value) -> Card {
    serde_json::from_value(json!({"type":kind,"title":kind,"settings":settings})).unwrap()
}

#[test]
fn geography_statistics_then_secret_code_intro() {
    let map = json!({"arcade_mode":"russia_map","stats_seconds":"11","geo_count":4});
    let symbols = json!({"arcade_mode":"sequence_memory","arcade_seconds":25});
    let timeline = [card("round", map.clone()), card("bonus", symbols.clone())];
    let play = Activity {
        card: 0,
        title: "Карта".into(),
        kind: "round".into(),
        settings: map,
    };
    let stats = next(&play, &timeline, 5).unwrap().unwrap();
    assert_eq!(stats.seconds, Some(10));
    let Phase::Intermission(stats) = stats.phase else {
        panic!()
    };
    assert_eq!(stats.title, "Итоги раунда");
    assert_eq!(stats.settings, json!({"stats_seconds":10,"round_card":0}));
    let intro = next(&stats, &timeline, 5).unwrap().unwrap();
    assert_eq!(intro.seconds, Some(10));
    let Phase::Intermission(intro) = intro.phase else {
        panic!()
    };
    assert_eq!(intro.card, 1);
    assert_eq!(intro.kind, "card_intro");
    assert_eq!(
        intro.settings,
        json!({"queued_kind":"bonus","queued_settings":symbols,"queued_icon":null,"lead_seconds":10})
    );
    let start = next(&intro, &timeline, 5).unwrap().unwrap();
    assert_eq!(start.seconds, None); // Sequence Memory owns its own timer.
    let Phase::Intermission(start) = start.phase else {
        panic!()
    };
    assert_eq!(start.kind, "bonus");
    assert_eq!(start.settings, symbols);
    assert!(next(&start, &timeline, 5).unwrap().is_none());
}

#[test]
fn geography_intro_preserves_deployed_timing_defaults_caps_and_override() {
    for (arcade_settings, duration) in [
        (json!({"arcade_mode":"russia_map"}), 570),
        (
            json!({"arcade_mode":"russia_map","arcade_seconds":"","geo_count":"2","seconds":1,"answer_seconds":99}),
            62,
        ),
        (
            json!({"arcade_mode":"russia_map","arcade_seconds":"2","geo_count":"ignored"}),
            5,
        ),
    ] {
        let template = card("round", arcade_settings.clone());
        let intro = Activity {
            card: 0,
            title: "Map".into(),
            kind: "card_intro".into(),
            settings: json!({"queued_kind":"round","queued_settings":arcade_settings,"lead_seconds":10}),
        };
        let got = next(&intro, &[template], 0).unwrap().unwrap();
        assert_eq!(got.seconds, Some(duration));
        assert!(matches!(got.phase, Phase::Intermission(a) if a.settings==arcade_settings));
    }
}

#[test]
fn stats_can_finish_jump_to_question_or_hand_off_directly() {
    let stats = Activity {
        card: 0,
        title: "Итоги раунда".into(),
        kind: "round_stats".into(),
        settings: json!({"stats_seconds":7}),
    };
    let map = card("round", json!({"arcade_mode":"russia_map"}));
    for tail in [vec![], vec![card("finale", json!({}))]] {
        let timeline = [vec![map.clone()], tail].concat();
        assert_eq!(
            next(&stats, &timeline, 7).unwrap().unwrap().phase,
            Phase::Finished
        );
    }
    let countdown = next(
        &stats,
        &[map.clone(), card("round", json!({"lead_seconds":-10}))],
        7,
    )
    .unwrap()
    .unwrap();
    assert_eq!(countdown.phase, Phase::Countdown { question: 8 });
    assert_eq!(countdown.seconds, Some(1));
    let direct = next(
        &stats,
        &[map, card("bonus", json!({"arcade_mode":"blitz"}))],
        7,
    )
    .unwrap()
    .unwrap();
    assert!(matches!(direct.phase, Phase::Intermission(a) if a.kind=="bonus" && a.card==1));
    assert!(direct.seconds.is_none());
}

#[test]
fn invalid_integer_or_missing_timeline_fails_closed() {
    let map = json!({"arcade_mode":"russia_map","stats_seconds":"garbage"});
    let play = Activity {
        card: 0,
        title: "Map".into(),
        kind: "round".into(),
        settings: map.clone(),
    };
    assert!(next(&play, &[], 0).is_err());
    assert!(next(&play, &[card("round", map)], 0).is_err());
}

#[test]
fn deployed_geo_host_skip_block_is_pinned() {
    // The catalog body includes later ordinary-question changes, but the
    // entire geography skip block still matches this migration byte for byte
    // after newline normalization. Captured offline fingerprint.
    let src = include_str!("../../next/migrations/20261207_uniform_minigame_rules.sql")
        .replace("\r\n", "\n");
    let (_, host) = src
        .split_once("CREATE OR REPLACE FUNCTION public.qwiz_party_control(")
        .unwrap();
    let start = host
        .find("      if exists(select 1 from public.qwiz_geo_runs")
        .unwrap();
    let end = start
        + host[start..]
            .find("    if found and a.settings->>'arcade_mode' in")
            .unwrap();
    assert_eq!(
        format!("{:x}", md5::compute(&host[start..end])),
        "eb8cef6a6a4ee7b695aa7b18c7c0036e"
    );
}
