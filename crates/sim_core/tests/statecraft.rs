//! Laws, crises, promises, infamy, weather and omens.
mod common;
use common::*;
use sim_core::ruleset::TreeKind;
use sim_core::state::*;
use sim_core::*;
use Command::*;

fn grant_cap(g: &mut Game, p: u8, cap: &str) {
    let civ = g.s.player(p).civ.clone();
    for k in [TreeKind::Tech, TreeKind::Civic] {
        if let Some(n) = g.rs.tree(&civ, k).nodes.values().find(|n| n.grants.iter().any(|c| c == cap)) {
            let id = n.id.clone();
            g.learn(p, k, &id);
            return;
        }
    }
    panic!("nothing grants {cap}");
}
fn law(charter: &str, law: &str) -> Command {
    Enact { charter: charter.into(), law: law.into() }
}

#[test]
fn laws_are_signed_once_and_for_good() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    assert!(g.apply(0, &law("justice", "blood_price")).is_err(), "asked before the civic is known");
    grant_cap(&mut g, 0, "asks_justice");
    grant_cap(&mut g, 0, "asks_strangers");
    g.recompute_city(c);
    let before = g.s.cities[&c].yields.gold;
    g.apply(0, &law("justice", "blood_price")).unwrap();
    assert!(g.s.cities[&c].yields.gold > before);
    assert!(g.apply(0, &law("justice", "elders")).unwrap_err().contains("cannot be undone"));
    assert!(g.apply(0, &law("strangers", "open_gate")).unwrap_err().contains("ink is still wet"));
    g.s.turn += g.rs.src.decisions.law_cooldown;
    g.apply(0, &law("strangers", "open_gate")).unwrap();
    assert_eq!(g.s.player(0).laws.len(), 2);
}

fn face(g: &mut Game, p: u8, id: &str) {
    let until = g.s.turn + 4;
    g.s.player_mut(p).crisis = Some(Crisis { id: id.into(), until, city: None, foe: None });
}

#[test]
fn a_crisis_leaves_scars_and_consequences() {
    let mut g = arena(2);
    city(&mut g, 0, 10, 10);
    face(&mut g, 0, "refugees");
    assert!(g.apply(0, &Decide { choice: 9 }).is_err());
    g.apply(0, &Decide { choice: 2 }).unwrap();
    assert!(g.s.player(0).crisis.is_none());
    assert_eq!(g.s.player(0).looming.len(), 1, "working for shelter comes back later");
    assert!(g.apply(0, &Decide { choice: 0 }).is_err(), "it is over");
    // A permanent scar outlives any number of turns.
    face(&mut g, 0, "road_builders");
    g.apply(0, &Decide { choice: 1 }).unwrap();
    for _ in 0..12 {
        end_all(&mut g);
    }
    assert!(g.s.player(0).timed.iter().any(|t| t.source == "The Unfree Roads"));
}

#[test]
fn silence_is_an_answer() {
    let mut g = arena(2);
    city(&mut g, 0, 10, 10);
    face(&mut g, 0, "deep_frost");
    for _ in 0..6 {
        end_all(&mut g);
    }
    assert!(g.s.player(0).crisis.as_ref().is_none_or(|c| c.id != "deep_frost"));
    assert!(g.s.player(0).timed.iter().any(|t| t.source == "Everyone in the great hall"));
}

#[test]
fn promises_are_remembered() {
    for keep in [true, false] {
        let mut g = arena(2);
        city(&mut g, 0, 10, 10);
        city(&mut g, 1, 24, 10);
        if !keep {
            force_war(&mut g, 0, 1);
        }
        face(&mut g, 0, "war_weary");
        g.apply(0, &Decide { choice: 0 }).unwrap();
        assert_eq!(g.s.player(0).vows.len(), 1);
        for _ in 0..17 {
            end_all(&mut g);
        }
        let word = if keep { "Promise kept" } else { "Promise broken" };
        assert!(g.s.player(0).timed.iter().any(|t| t.source == word), "expected: {word}");
    }
}

#[test]
fn surprise_wars_make_an_outcast() {
    let mut g = arena(3);
    for (p, col) in [(0, 6), (1, 16), (2, 26)] {
        city(&mut g, p, col, 10);
    }
    let cb = |id: &str| DeclareWar { target: 1, casus_belli: id.into() };
    assert!(g.apply(0, &cb("formal")).is_err(), "nobody was denounced");
    g.apply(0, &cb("surprise")).unwrap();
    assert!(g.s.player(0).infamy >= 60);
    assert_eq!(g.standing(0).unwrap().id, "warmonger");
    // The third party may now fight a war nobody blames them for.
    g.apply(2, &DeclareWar { target: 0, casus_belli: "punitive".into() }).unwrap();
    assert_eq!(g.s.player(2).infamy, 0);
}

#[test]
fn denouncing_makes_a_lawful_war() {
    let mut g = arena(2);
    for (p, col) in [(0, 6), (1, 16)] {
        city(&mut g, p, col, 10);
    }
    g.apply(0, &Denounce { target: 1 }).unwrap();
    let formal = DeclareWar { target: 1, casus_belli: "formal".into() };
    assert!(g.apply(0, &formal).is_err(), "too soon");
    assert!(g.apply(1, &DeclareWar { target: 0, casus_belli: "formal".into() }).is_err(), "they did not denounce anyone");
    g.s.turn += g.rs.rules().diplomacy.denounce_from;
    g.apply(0, &formal).unwrap();
    assert!(g.s.player(0).infamy < 60);
}

#[test]
fn weather_drifts_and_binds_everyone() {
    let mut g = arena(2);
    let t = at(&g, 10, 10);
    let u = put(&mut g, 0, "archer", 10, 10);
    put(&mut g, 0, "archer", 11, 10);
    let foe = put(&mut g, 1, "warrior", 12, 10);
    force_war(&mut g, 0, 1);
    let there = g.s.units[&foe].tile;
    let clear = g.preview_attack(0, u, there).unwrap().attack;
    g.s.fronts.push(Front { kind: "thunderstorm".into(), tile: t, radius: 3, until: 99, heading: 0 });
    assert_eq!(g.weather_at(t).unwrap().id, "thunderstorm");
    assert!(g.preview_attack(0, u, there).unwrap().attack < clear);
    assert!(g.weather_at(at(&g, 20, 20)).is_none());
}

#[test]
fn an_eclipse_touches_all_and_passes() {
    let mut g = arena(2);
    city(&mut g, 0, 10, 10);
    let turn = g.s.turn;
    g.s.omen = Some(("eclipse".into(), turn + 2));
    assert_eq!(g.omen().unwrap().id, "eclipse");
    for _ in 0..3 {
        end_all(&mut g);
    }
    assert!(g.s.omen.is_none());
}

/// Nothing about somebody else's crisis or promises reaches another player.
#[test]
fn crises_stay_private() {
    let mut g = arena(2);
    city(&mut g, 0, 10, 10);
    face(&mut g, 0, "refugees");
    let mine = g.view(Some(0)).to_string();
    let theirs = g.view(Some(1)).to_string();
    assert!(mine.contains("refugees") && !theirs.contains("refugees"));
}
