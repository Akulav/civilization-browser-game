//! The unknown fortress: rare, remote, silent, and very hard to take.
mod common;
use common::*;
use sim_core::state::*;
use sim_core::{Command, Game};

fn world(seed: u64, wish: &str) -> Game {
    let mut c = config(seed, 2, "small");
    c.stronghold = wish.into();
    Game::new(rules(), c).unwrap()
}
fn keep(g: &Game) -> Option<(PlayerId, City)> {
    let p = g.s.players.iter().find(|p| p.kind == PlayerKind::Ancient)?.id;
    let c = g.s.cities_of(p).next()?.clone();
    Some((p, c))
}
fn seeded() -> (Game, PlayerId, City) {
    (1..60).find_map(|s| { let g = world(s, "always"); let (p, c) = keep(&g)?; Some((g, p, c)) }).expect("some map has room for it")
}
/// Puts a soldier of player 0 ashore beside the walls, in full view.
fn ashore(g: &mut Game, c: &City, kind: &str) -> u32 {
    let t = g.s.grid.neighbors(c.tile).find(|&t| !g.is_water(t)).unwrap();
    let there: Vec<u32> = g.s.units_at(t).map(|u| u.id).collect();
    for u in there { g.s.units.remove(&u); }
    let id = g.spawn_unit(0, kind, t).unwrap();
    g.refresh_vision(0);
    id
}

#[test]
fn it_is_rare_remote_and_optional() {
    let count = (1..=40).filter(|&s| keep(&world(s, "")).is_some()).count();
    assert!((4..=28).contains(&count), "appeared in {count} of 40 worlds");
    assert!((1..=10).all(|s| keep(&world(s, "never")).is_none()));
    let (g, _, c) = seeded();
    let r = g.rs.rules().stronghold.clone().unwrap();
    for s in g.s.units.values().filter(|u| u.owner < 2) {
        assert!(g.s.grid.distance(s.tile, c.tile) >= r.min_start_distance - 1);
    }
    // Nothing but sea between it and the rest of the world.
    assert!(g.s.grid.range(c.tile, 3).into_iter().filter(|&t| g.s.grid.distance(t, c.tile) > 1).all(|t| g.is_water(t)));
    assert!(g.city_strength(&c) >= 90, "strength {}", g.city_strength(&c));
}

#[test]
fn a_table_that_asks_for_it_gets_it() {
    let missing: Vec<u64> = (1..=40).filter(|&s| keep(&world(s, "always")).is_none()).collect();
    assert!(missing.is_empty(), "no fortress in worlds {missing:?}");
}

#[test]
fn sailing_past_its_waters_is_not_finding_it() {
    let (mut g, k, c) = seeded();
    let border = c.tiles.iter().copied().max_by_key(|&t| g.s.grid.distance(t, c.tile)).unwrap();
    // A lookout who can see the edge of its waters, but not the walls.
    let sees = |g: &Game| (g.s.player(0).visible.get(border), g.s.player(0).visible.get(c.tile));
    // Farthest first, so the walls are never seen while looking for the spot.
    let grid = g.s.grid;
    let mut spots = grid.range(c.tile, 7);
    spots.sort_by_key(|&t| std::cmp::Reverse(grid.distance(t, c.tile)));
    let far = g.s.units.values().find(|u| u.owner == 0).unwrap().id;
    let spot = spots.into_iter().find(|&t| {
        g.s.units.get_mut(&far).unwrap().tile = t;
        g.refresh_vision(0);
        sees(&g) == (true, false)
    });
    assert!(spot.is_some(), "nowhere to look from");
    g.refresh_vision(k);
    assert!(!g.s.player(0).met.contains(&k), "met without seeing the walls");
    assert!(g.events.iter().all(|e| e.kind != "stronghold_found"));
    ashore(&mut g, &c, "scout");
    assert!(g.s.player(0).met.contains(&k));
}

#[test]
fn hidden_until_seen_and_silent_until_provoked() {
    let (mut g, k, c) = seeded();
    assert!(!g.s.player(0).met.contains(&k));
    let view = g.view(Some(0)).to_string();
    assert!(!view.contains("sleeping_engine") && !view.contains("???") && !view.contains("ancient\""), "the fortress leaked");
    let u = ashore(&mut g, &c, "warrior");
    assert!(g.s.player(0).met.contains(&k));
    assert!(g.events.iter().any(|e| e.kind == "stronghold_found" && e.actor == Some(0)));
    // A stranded soldier starves without supply, so look for blows rather than wounds.
    for _ in 0..4 {
        g.events.clear();
        g.resolve_turn();
        let blow = g.events.iter().find(|e| e.kind == "combat" && (e.actor == Some(k) || e.target == Some(k)));
        assert!(blow.is_none(), "it attacked a neutral: {blow:?}");
        assert!(g.s.units.contains_key(&u));
    }
    assert!(!g.s.at_war(0, k));
    let now = keep(&g).unwrap().1;
    assert_eq!((now.pop, now.tiles.len(), now.owner), (c.pop, c.tiles.len(), k));
}

#[test]
fn it_answers_attackers_then_forgets_them() {
    let (mut g, k, c) = seeded();
    let u = ashore(&mut g, &c, "warrior");
    while g.s.turn < g.rs.rules().diplomacy.peace_until_turn { g.resolve_turn(); }
    g.apply(0, &Command::DeclareWar { target: k, casus_belli: "surprise".into() }).unwrap();
    assert!(g.events.iter().any(|e| e.kind == "stronghold_wakes"));
    assert_eq!(g.s.grievance(k, 0), 0);
    g.resolve_turn();
    assert!(g.s.units.get(&u).is_none_or(|u| u.hp < 60), "a warrior should not survive this");
    g.s.units.remove(&u);
    for _ in 0..14 { g.resolve_turn(); }
    assert!(!g.s.at_war(0, k), "it should fall silent again");
}

#[test]
fn taking_it_pays() {
    let (mut g, k, c) = seeded();
    let u = ashore(&mut g, &c, "infantry");
    let gold = g.s.player(0).gold;
    g.capture_city(0, c.id, u);
    let now = &g.s.cities[&c.id];
    assert_eq!((now.owner, now.name.as_str()), (0, "Unmoored"));
    assert!(now.buildings.contains("sleeping_engine"));
    assert!(g.s.player(0).gold > gold);
    assert!(!g.s.player(k).alive);
    assert!(g.events.iter().any(|e| e.kind == "stronghold_taken"));
    assert!(g.s.units_of(k).next().is_none());
    for _ in 0..3 { g.resolve_turn(); }
    assert_eq!(g.s.cities[&c.id].owner, 0);
}

#[test]
fn a_city_out_of_sight_keeps_its_builders() {
    let (mut g, k, c) = seeded();
    let u = ashore(&mut g, &c, "warrior");
    g.s.units.remove(&u);
    g.refresh_vision(0);
    let v = g.view(Some(0));
    let seen = &v["cities"][c.id.to_string()];
    assert_eq!(seen["stale"], true);
    assert_eq!(seen["founder"], k);
    assert!(seen.get("walls").is_none() && seen.get("hp").is_none(), "a memory says nothing of its state");
}
