//! Mega projects: where they are offered, how they are paid for, and what they change.
mod common;
use common::*;
use sim_core::path::Budget;
use sim_core::ruleset::*;
use sim_core::state::*;
use sim_core::Command::*;
use sim_core::*;

fn cap(g: &mut Game, p: u8, caps: &[&str]) {
    let civ = g.s.player(p).civ.clone();
    for cap in caps {
        let (k, id) = [TreeKind::Tech, TreeKind::Civic].into_iter().find_map(|k| Some((k, g.rs.tree(&civ, k).nodes.values().find(|n| n.grants.iter().any(|c| c == cap))?.id.clone()))).unwrap();
        g.learn(p, k, &id);
    }
}
fn fill(g: &mut Game, cols: std::ops::RangeInclusive<i32>, f: impl Fn(&mut Tile)) {
    for c in cols {
        for r in 0..g.s.grid.h {
            let t = at(g, c, r);
            f(g.s.tile_mut(t));
        }
    }
}
fn propose(g: &mut Game, p: u8, kind: &str) -> Opening {
    let found = g.find_openings(p);
    g.s.player_mut(p).openings = found;
    g.s.player(p).openings.iter().find(|o| o.kind == kind).unwrap_or_else(|| panic!("{kind} is not offered: {:?}", g.s.player(p).openings)).clone()
}
/// Offers, begins and completes a work through real turns.
fn build(g: &mut Game, p: u8, kind: &str) -> Work {
    let o = propose(g, p, kind);
    g.apply(p, &StartWork { kind: kind.into(), tile: o.tiles[0], effort: 40 }).unwrap();
    let id = *g.s.works.iter().find(|w| w.1.owner == p && w.1.done.is_none()).unwrap().0;
    g.s.works.get_mut(&id).unwrap().progress = o.cost * SCALE - 1;
    end_all(g);
    assert!(g.s.works[&id].done.is_some(), "{kind} should be complete");
    g.s.works[&id].clone()
}
fn route(g: &Game, u: UnitId, to: u32) -> Option<sim_core::path::Path> {
    g.find_path(&g.s.units[&u], to, &g.occupancy(Some(g.s.units[&u].owner)), &mut Budget::unlimited(), false)
}

/// Sea two tiles wide from pole to pole on both sides of an island, so no way round exists.
fn channel(water: bool) -> Game {
    let mut g = arena(2);
    let coast = 1u8;
    for cols in [12..=13, 30..=31] {
        fill(&mut g, cols, |t| if water { t.terrain = coast } else { t.elev = Elevation::Mountain });
    }
    let c = city(&mut g, 0, 10, 10);
    let shore = at(&g, 11, 10);
    if g.s.tile(shore).owner.is_none() {
        g.claim_tile(c, shore);
    }
    cap(&mut g, 0, &["builds_bridges", "builds_castles", "mine_explosives"]);
    g
}

#[test]
fn a_great_bridge_carries_armies_and_lets_ships_through() {
    let mut g = channel(true);
    // Boats are known from an early technology; take them away so that only the bridge can help.
    let u = put(&mut g, 0, "scout", 11, 10);
    let w = build(&mut g, 0, "great_bridge");
    assert_eq!(w.tiles.len(), 2);
    let far = g.s.grid.neighbor(*w.tiles.last().unwrap(), w.dir as usize).unwrap();
    let there = route(&g, u, far).expect("a way across");
    assert!(w.tiles.iter().all(|t| there.steps.contains(t)), "over the bridge: {:?}", there.steps);
    assert_eq!(there.turns, 1, "a bridge is as good as a road");
    let id = at(&g, 11, 10);
    assert_eq!(g.s.units[&u].tile, id);
    g.apply(0, &Move { unit: u, to: w.tiles[1] }).unwrap();
    assert_eq!(g.s.units[&u].tile, w.tiles[1]);
    assert!(!g.s.units[&u].embarked, "nobody takes to boats on a bridge");
    // A ship sails beneath, from one side of it to the other.
    let north = g.s.grid.neighbors(w.tiles[0]).find(|&t| g.is_water(t) && !w.tiles.contains(&t)).unwrap();
    let south = g.s.grid.neighbors(w.tiles[0]).filter(|&t| g.is_water(t) && !w.tiles.contains(&t)).last().unwrap();
    let ship = g.spawn_unit(0, "galley", north).unwrap();
    assert_eq!(route(&g, ship, south).unwrap().steps, vec![w.tiles[0], south]);
    // Wrecked, it lets nobody across on foot any more.
    force_war(&mut g, 0, 1);
    let foe = g.spawn_unit(1, "warrior", w.tiles[0]).unwrap();
    g.s.units.get_mut(&foe).unwrap().tile = w.tiles[0];
    g.refresh_vision(1);
    g.apply(1, &Pillage { unit: foe }).unwrap();
    let hurt = &g.s.works[&w.id];
    assert!(hurt.broken && hurt.done.is_none() && hurt.progress > 0);
    assert!(g.s.units[&u].embarked, "those on it are in the water now");
    assert_eq!(g.span(None, w.tiles[0]), 0);
    // And can be put right for less than it first cost.
    g.s.units.remove(&foe);
    g.s.relation_mut(0, 1).war = None;
    g.apply(0, &SetWork { work: w.id, effort: 30, driven: false }).unwrap();
    g.s.works.get_mut(&w.id).unwrap().progress = w.cost * SCALE;
    end_all(&mut g);
    assert_eq!(g.span(None, w.tiles[0]), works::BRIDGE);
}

#[test]
fn a_tunnel_opens_the_mountains_but_not_to_ships() {
    let mut g = channel(false);
    let u = put(&mut g, 0, "scout", 11, 10);
    let far = at(&g, 14, 10);
    assert!(route(&g, u, far).is_none(), "walled in");
    let w = build(&mut g, 0, "mountain_tunnel");
    let far = g.s.grid.neighbor(*w.tiles.last().unwrap(), w.dir as usize).unwrap();
    assert_eq!(route(&g, u, far).unwrap().steps.len(), 3);
    assert!(!g.find_openings(0).iter().any(|o| o.kind == "mountain_tunnel" && o.tiles.contains(&w.tiles[0])), "not offered twice");
}

#[test]
fn a_canal_joins_two_seas() {
    let mut g = arena(1);
    // Two seas with a neck of land between them.
    fill(&mut g, 0..=8, |t| t.terrain = 1);
    fill(&mut g, 10..=40, |t| t.terrain = 1);
    let c = city(&mut g, 0, 9, 10);
    cap(&mut g, 0, &["builds_star_forts", "can_cross_deep_ocean"]);
    let neck: Vec<u32> = g.s.cities[&c].tiles.iter().copied().filter(|&t| !g.is_water(t)).collect();
    assert!(neck.len() >= 3);
    // The world is round, so close the way around the back.
    fill(&mut g, 24..=26, |t| t.terrain = 2);
    let w = build(&mut g, 0, "ship_canal");
    let a = g.s.grid.neighbor(w.tiles[0], (w.dir as usize + 3) % 6).unwrap();
    let b = g.s.grid.neighbor(*w.tiles.last().unwrap(), w.dir as usize).unwrap();
    let ship = g.spawn_unit(0, "galley", a).unwrap();
    assert_eq!(g.s.units[&ship].tile, a);
    let p = route(&g, ship, b).expect("through the canal");
    assert_eq!(p.steps.len(), w.tiles.len() + 1);
    g.apply(0, &Move { unit: ship, to: w.tiles[0] }).unwrap();
    assert_eq!(g.s.units[&ship].tile, w.tiles[0]);
}

#[test]
fn bastions_stop_enemies_and_shelter_defenders() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    g.s.cities.get_mut(&c).unwrap().pop = 6;
    cap(&mut g, 0, &["builds_castles"]);
    let before = g.city_strength(&g.s.cities[&c]);
    let w = build(&mut g, 0, "bulwark");
    assert_eq!(w.tiles.len(), 6);
    assert!(g.city_strength(&g.s.cities[&c]) >= before + 12);
    assert!(g.s.cities[&c].walls >= 150);
    force_war(&mut g, 0, 1);
    let ring = at(&g, 9, 10);
    let outside = at(&g, 8, 10);
    let foe = put(&mut g, 1, "horseman", 7, 10);
    let left = g.reachable(&g.s.units[&foe], &g.occupancy(Some(1)));
    assert!(left.get(&outside).copied().unwrap_or(0) > 0);
    assert!(left.get(&ring).is_none_or(|&l| l == 0), "an enemy has to stop at the wall");
    let mine = put(&mut g, 0, "warrior", 9, 10);
    g.s.units.get_mut(&foe).unwrap().tile = outside;
    let pv = g.preview_attack(1, foe, ring).unwrap();
    assert!(pv.defense_parts.iter().any(|x| x.0 == "Bulwark"), "{mine}: {:?}", pv.defense_parts);
}

#[test]
fn the_ruler_decides_how_much_it_costs() {
    let mut g = arena(1);
    let c = city(&mut g, 0, 10, 10);
    g.s.cities.get_mut(&c).unwrap().pop = 6;
    cap(&mut g, 0, &["builds_castles"]);
    let o = propose(&mut g, 0, "bulwark");
    assert!(g.apply(0, &StartWork { kind: "ship_canal".into(), tile: o.tiles[0], effort: 10 }).is_err(), "nobody proposed that");
    assert!(g.apply(0, &StartWork { kind: "bulwark".into(), tile: o.tiles[0], effort: 95 }).unwrap_err().contains("at most"));
    g.apply(0, &StartWork { kind: "bulwark".into(), tile: o.tiles[0], effort: 50 }).unwrap();
    let id = *g.s.works.keys().next().unwrap();
    g.apply(0, &Queue { city: c, items: vec![Item::Building("monument".into())] }).unwrap();
    end_all(&mut g);
    let (whole, sunk, town) = (g.s.cities[&c].yields.production, g.s.works[&id].progress, g.s.cities[&c].progress["monument"]);
    assert!(sunk > 0 && (sunk - town).abs() <= whole / 20, "an even split: {sunk} and {town}");
    // Night shifts get more out of the same share, and people mind.
    let mood = g.s.cities[&c].happiness;
    g.apply(0, &SetWork { work: id, effort: 50, driven: true }).unwrap();
    assert_eq!(g.s.cities[&c].happiness, mood - g.rs.src.projects.shift_unhappy);
    // Zero is a pause.
    g.apply(0, &SetWork { work: id, effort: 0, driven: false }).unwrap();
    let before = g.s.works[&id].progress;
    end_all(&mut g);
    assert_eq!(g.s.works[&id].progress, before);
    assert_eq!(g.work_share(0), 0);
    g.apply(0, &DropWork { work: id }).unwrap();
    assert!(g.s.works.is_empty());
}

#[test]
fn a_road_ties_the_empire_together_stretch_by_stretch() {
    let mut g = arena(1);
    let a = city(&mut g, 0, 10, 10);
    city(&mut g, 0, 16, 10);
    city(&mut g, 0, 10, 16);
    cap(&mut g, 0, &["unlocks_roads", "unlocks_trade_routes"]);
    let o = propose(&mut g, 0, "great_road");
    assert_eq!(o.city, a);
    g.apply(0, &StartWork { kind: "great_road".into(), tile: o.tiles[0], effort: 20 }).unwrap();
    let id = *g.s.works.keys().next().unwrap();
    g.s.works.get_mut(&id).unwrap().progress = o.cost * SCALE / 2;
    end_all(&mut g);
    let paved = |g: &Game| o.tiles.iter().filter(|&&t| g.s.tile(t).road == 1).count();
    assert!(paved(&g) >= o.tiles.len() / 2 - 1 && paved(&g) < o.tiles.len());
    g.s.works.get_mut(&id).unwrap().progress = o.cost * SCALE;
    end_all(&mut g);
    assert_eq!(paved(&g), o.tiles.len());
    assert!(g.missing_roads(0).is_empty(), "{:?} built {:?}", g.missing_roads(0), o.tiles);
}

#[test]
fn others_see_a_work_only_where_they_have_looked() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    g.s.cities.get_mut(&c).unwrap().pop = 6;
    cap(&mut g, 0, &["builds_castles"]);
    build(&mut g, 0, "bulwark");
    let list = |g: &Game, p: u8| g.view(Some(p))["works"].as_array().unwrap().clone();
    assert_eq!(list(&g, 0).len(), 1);
    assert!(list(&g, 0)[0].get("progress").is_some());
    assert!(list(&g, 1).is_empty(), "never seen");
    let scout = put(&mut g, 1, "scout", 12, 10);
    let seen = list(&g, 1);
    assert_eq!(seen.len(), 1);
    assert!(seen[0].get("progress").is_none() && seen[0].get("effort").is_none(), "no books, only the view");
    g.s.units.remove(&scout);
    g.refresh_vision(1);
    assert_eq!(list(&g, 1).len(), 1, "remembered");
    // The offers themselves are nobody else's business.
    assert!(g.view(Some(1))["players"][0].get("openings").is_none());
}
