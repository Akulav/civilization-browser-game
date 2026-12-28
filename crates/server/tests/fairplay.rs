//! The crystal-ball test: change everything a player cannot see, then check that no view,
//! query, error message or event gives the difference away.

use ai_bots::{run_turn, HeuristicPolicy, Stance};
use serde_json::Value;
use server::matches::{answer, Query};
use sim_core::state::*;
use sim_core::*;
use std::sync::Arc;

fn midgame(seed: u64, turns: u32) -> Game {
    let rs = Arc::new(Ruleset::load_dir(std::path::Path::new("../../data")).unwrap());
    let civs = ["venice", "rome", "england", "armenia"];
    let slots = civs.iter().map(|c| SlotConfig { name: c.to_string(), civ: c.to_string(), human: false, difficulty: "prince".into(), team: None }).collect();
    let cfg = MatchConfig { seed, map_type: Default::default(), map_size: "small".into(), speed: "standard".into(), slots, disabled_victories: Default::default(), disasters: true, religions: true, minors: true, stronghold: String::new() };
    let mut g = Game::new(rs, cfg).unwrap();
    while g.s.turn < turns {
        let t = g.s.turn;
        for p in 0..4 {
            if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
                run_turn(&mut g, p, &mut HeuristicPolicy, Stance::Full);
            }
        }
    }
    g
}

/// The same world with everything hidden from `p` rearranged.
fn shuffle_hidden(g: &Game, p: PlayerId) -> Game {
    let mut h = Game::resume(g.rs.clone(), g.s.clone());
    let hidden: Vec<UnitId> = g.s.units.values().filter(|u| !g.unit_visible_to(p, u)).map(|u| u.id).collect();
    for (i, id) in hidden.iter().enumerate() {
        if i % 2 == 0 {
            h.s.units.remove(id);
        } else {
            h.s.units.get_mut(id).unwrap().hp = 7;
        }
    }
    let sees = |t: u32| g.s.player(p).visible.get(t);
    for c in h.s.cities.values_mut().filter(|c| c.owner != p) {
        c.queue.clear();
        c.food += 500;
        c.progress.clear();
        if !sees(c.tile) {
            c.pop += 3;
            c.hp = 50;
        }
    }
    for t in 0..h.s.tiles.len() as u32 {
        if !sees(t) && h.s.tile(t).owner != Some(p) && h.s.tile(t).city.is_none_or(|c| g.s.cities[&c].tile != t) {
            let ti = h.s.tile_mut(t);
            ti.owner = if t % 3 == 0 { Some((p + 1) % 4) } else { None };
            ti.road = (t % 2) as u8;
            ti.improvement = None;
        }
    }
    for o in h.s.players.iter_mut().filter(|o| o.id != p && o.kind == PlayerKind::Major) {
        o.explored = g.s.player(p).explored.clone();
        o.research[0].progress.clear();
        o.great_points += 900;
    }
    for s in h.s.spies.values_mut().filter(|s| s.owner != p && s.captured_by != Some(p)) {
        s.mission = None;
        s.level = 3;
    }
    h
}

fn ask(g: &Game, p: PlayerId, q: Query) -> Result<Value, String> {
    answer(g, p, q)
}

#[test]
fn hidden_changes_never_show() {
    let g = midgame(17, 70);
    for p in 0..4u8 {
        if !g.s.player(p).alive {
            continue;
        }
        let h = shuffle_hidden(&g, p);
        // World-wide shares of citizens are public knowledge by design; set them aside.
        let view = |g: &Game| {
            let mut v = g.view(Some(p));
            for o in v["players"].as_array_mut().unwrap() {
                if let Some(list) = o.get_mut("victory").and_then(|v| v.as_array_mut()) {
                    list.retain(|x| x[0] != "ideological");
                }
            }
            v
        };
        let leak = delta::diff(&view(&g), &view(&h));
        assert!(leak.is_none(), "player {p} can tell: {}", leak.unwrap());
        let explored: Vec<u32> = (0..g.s.grid.len() as u32).filter(|&t| g.s.player(p).explored.get(t)).collect();
        for u in g.s.units_of(p) {
            let reach = |g: &Game| ask(g, p, Query::Reach { unit: u.id }).map(|mut v| {
                // Whether a settler may found right here is learnt by standing there.
                v.as_object_mut().unwrap().remove("settle");
                v
            });
            assert_eq!(reach(&g), reach(&h), "reach of {} for player {p}", u.kind);
            for &to in explored.iter().step_by(97) {
                assert_eq!(ask(&g, p, Query::Path { unit: u.id, to }), ask(&h, p, Query::Path { unit: u.id, to }), "path to {to} for player {p}");
            }
            assert_eq!(ask(&g, p, Query::Preview { unit: u.id, target: explored[0] }), ask(&h, p, Query::Preview { unit: u.id, target: explored[0] }));
        }
        let all: Vec<u32> = (0..g.s.grid.len() as u32).collect();
        assert_eq!(ask(&g, p, Query::Land { tiles: all.clone() }), ask(&h, p, Query::Land { tiles: all }), "land for player {p}");
        assert_eq!(ask(&g, p, Query::Advice), ask(&h, p, Query::Advice), "advice for player {p}");
        // Naming things we should not know must sound the same whether or not they exist.
        let secret_unit = g.s.units.values().find(|u| !g.unit_visible_to(p, u)).map_or(1, |u| u.id);
        let nothing = (1..).find(|i| !g.s.units.contains_key(i) && !g.s.cities.contains_key(i)).unwrap();
        let mut g2 = Game::resume(g.rs.clone(), g.s.clone());
        g2.s.players[p as usize].ready = false;
        let say = |g: &mut Game, u: u32| g.apply(p, &Command::Fortify { unit: u });
        assert_eq!(say(&mut g2, secret_unit), say(&mut g2, nothing));
        if let Some(c) = g.s.cities.values().find(|c| !g.s.player(p).explored.get(c.tile)) {
            assert_eq!(ask(&g, p, Query::City { city: c.id }), ask(&g, p, Query::City { city: nothing }));
            if let Some(s) = g.s.spies.values().find(|s| s.owner == p && !s.travelling) {
                assert_eq!(g2.apply(p, &Command::SpyMove { spy: s.id, city: c.id }), g2.apply(p, &Command::SpyMove { spy: s.id, city: nothing }));
            }
        }
    }
}

#[test]
fn events_only_name_places_the_reader_knows() {
    let mut g = midgame(23, 40);
    let mut trimmed = 0;
    while g.s.turn < 80 {
        let t = g.s.turn;
        for p in 0..4 {
            if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
                g.events.clear();
                run_turn(&mut g, p, &mut HeuristicPolicy, Stance::Full);
                for e in &g.events {
                    for q in 0..4u8 {
                        let Some(v) = e.redacted(Some(q)) else { continue };
                        assert!(v.get("places").is_none() && v.get("seen_by").is_none());
                        if e.actor == Some(q) || e.target == Some(q) {
                            continue;
                        }
                        let path = v["data"]["path"].as_array().cloned().unwrap_or_default();
                        trimmed += (path.len() < e.data.get("path").and_then(|x| x.as_array()).map_or(0, |x| x.len())) as u32;
                        for t in path.iter().chain([&v["tile"], &v["to"]]).filter_map(|t| t.as_u64()) {
                            assert!(g.s.player(q).explored.get(t as u32), "{} names an unexplored tile to {q}", e.kind);
                        }
                    }
                }
            }
        }
    }
    assert!(trimmed > 0, "expected some moves to leave the fog half-way");
}

#[test]
fn ids_do_not_count_production() {
    let g = midgame(5, 30);
    let mut ids: Vec<u32> = g.s.units_of(0).map(|u| u.id).collect();
    ids.sort_unstable();
    assert!(ids.windows(2).all(|w| w[1] - w[0] > 1000), "ids look sequential: {ids:?}");
}
