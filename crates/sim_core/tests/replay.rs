mod common;
use common::*;
use sim_core::replay::*;
use sim_core::state::*;
use sim_core::*;

/// Drives a match with arbitrary-but-deterministic commands and records everything.
fn play(turns: u32) -> (MatchConfig, Vec<CommandEnvelope>, Vec<Frame>, Vec<String>, Game) {
    let mut cfg = config(99, 3, "small");
    cfg.disasters = true;
    cfg.minors = true;
    let mut g = Game::new(rules(), cfg.clone()).unwrap();
    let (mut rec, first) = Recorder::new(&g);
    let (mut frames, mut hashes, mut log) = (vec![first], vec![g.state_hash()], vec![]);
    let send = |g: &mut Game, log: &mut Vec<CommandEnvelope>, p: u8, c: Command| {
        let turn = g.s.turn;
        if g.apply(p, &c).is_ok() {
            log.push(CommandEnvelope {
                match_id: "m".into(),
                player_id: p,
                turn,
                seq: log.len() as u64,
                idempotency_key: format!("k{}", log.len()),
                timestamp_ms: 0,
                source: "human".into(),
                auth: String::new(),
                command: c,
            });
        }
    };
    let mut rng = rng::Rng::new(5);
    while g.s.turn <= turns {
        let t = g.s.turn;
        for p in 0..3u8 {
            for id in g.s.units_of(p).map(|u| u.id).collect::<Vec<_>>() {
                send(&mut g, &mut log, p, Command::Found { unit: id });
                send(&mut g, &mut log, p, Command::Explore { unit: id });
            }
            for c in g.city_ids(p) {
                let opts = g.build_options(&g.s.cities[&c]);
                if g.s.cities[&c].queue.is_empty() {
                    let pick = rng.pick(&opts).unwrap().clone();
                    send(&mut g, &mut log, p, Command::Queue { city: c, items: vec![pick] });
                }
            }
            if t == 25 && p == 0 {
                let foe = g.s.player(0).met.iter().copied().find(|&q| q < 3);
                if let Some(q) = foe {
                    send(&mut g, &mut log, 0, Command::DeclareWar { target: q, casus_belli: "surprise".into() });
                }
            }
        }
        for _ in 0..3 {
            for p in 0..3u8 {
                if g.s.turn == t {
                    send(&mut g, &mut log, p, Command::EndTurn);
                }
            }
        }
        assert_eq!(g.s.turn, t + 1);
        frames.push(rec.capture(&g));
        hashes.push(g.state_hash());
    }
    (cfg, log, frames, hashes, g)
}

#[test]
fn commands_alone_reproduce_the_match() {
    let (cfg, log, _, hashes, g) = play(40);
    let r = verify(rules(), cfg, &log).unwrap();
    assert_eq!(r.state_hash(), *hashes.last().unwrap());
    assert_eq!(r.state_hash(), g.state_hash());
}

#[test]
fn every_frame_scrubs_to_the_exact_state() {
    let (_, _, frames, hashes, _) = play(35);
    assert!(frames.iter().filter(|f| matches!(f, Frame::Key(_))).count() >= 3);
    for t in 0..frames.len() {
        let key = (0..=t).rev().find(|&i| matches!(frames[i], Frame::Key(_))).unwrap();
        let (s, stored) = rebuild(&frames[key..=t]).unwrap();
        assert!(genuine(&s, &stored, &hashes[t]));
        assert_eq!(game::hash_state(&s), hashes[t], "frame {t}");
    }
}

#[test]
fn state_survives_a_save_and_load() {
    let (_, _, _, _, mut g) = play(20);
    let json = serde_json::to_string(&g.s).unwrap();
    let s: GameState = serde_json::from_str(&json).unwrap();
    let mut h = Game::resume(g.rs.clone(), s);
    end_all(&mut g);
    end_all(&mut h);
    assert_eq!(g.state_hash(), h.state_hash());
}

#[test]
fn tampered_logs_are_rejected() {
    let (cfg, mut log, _, _, _) = play(6);
    log.remove(3);
    assert!(verify(rules(), cfg, &log).is_err_and(|e| e.contains("gap")));
}

/// A state written before a field existed still counts as genuine; a doctored one never does.
#[test]
fn states_from_older_builds_are_still_recognised() {
    let (_, _, _, _, g) = play(30);
    let mut old = serde_json::to_value(&g.s).unwrap();
    let mut text = serde_json::to_string(&g.s).unwrap();
    for p in 0..g.s.players.len() {
        let infamy = old["players"][p].as_object_mut().unwrap().remove("infamy").unwrap();
        let field = format!("\"infamy\":{infamy}");
        let at = text.find(&field).unwrap();
        let comma = text.as_bytes()[at + field.len()] == b',';
        text.replace_range(if comma { at..at + field.len() + 1 } else { at - 1..at + field.len() }, "");
    }
    let hash = game::hash_bytes(text.as_bytes());
    let (s, stored) = rebuild(&[Frame::Key(old.clone())]).unwrap();
    assert_ne!(game::hash_state(&s), hash);
    assert!(genuine(&s, &stored, &hash));
    // What is written after the update holds the new fields too.
    let g = Game::resume(rules(), s);
    let next = Recorder::resume(&g, stored).capture(&g);
    let (s, stored) = rebuild(&[Frame::Key(old.clone()), next]).unwrap();
    assert!(stored["players"][0].get("infamy").is_some());
    assert_eq!(game::hash_state(&s), g.state_hash());
    old["players"][0]["gold"] = 999_999.into();
    let (s, stored) = rebuild(&[Frame::Key(old)]).unwrap();
    assert!(!genuine(&s, &stored, &hash));
}
