mod common;
use common::*;
use sim_core::state::*;
use sim_core::Command::*;

#[test]
fn preview_matches_resolution_bounds() {
    for seed in 0..40 {
        let mut g = arena(2);
        g.s.rng = sim_core::rng::Rng::new(seed);
        let a = put(&mut g, 0, "swordsman", 10, 10);
        let d = put(&mut g, 1, "warrior", 11, 10);
        force_war(&mut g, 0, 1);
        let t = at(&g, 11, 10);
        let pv = g.preview_attack(0, a, t).unwrap();
        g.apply(0, &Attack { unit: a, target: t }).unwrap();
        let dealt = 100 - g.s.units.get(&d).map_or(0, |u| u.hp);
        assert!((pv.deals.min..=pv.deals.max).contains(&dealt), "{dealt} not in {:?}", pv.deals);
        let taken = 100 - g.s.units[&a].hp;
        assert!((pv.takes.min..=pv.takes.max).contains(&taken));
    }
}

#[test]
fn preview_leaves_state_untouched() {
    let mut g = arena(2);
    let a = put(&mut g, 0, "warrior", 10, 10);
    put(&mut g, 1, "warrior", 11, 10);
    force_war(&mut g, 0, 1);
    let h = g.state_hash();
    g.preview_attack(0, a, at(&g, 11, 10)).unwrap();
    assert_eq!(h, g.state_hash());
}

#[test]
fn counters_terrain_and_flanking_matter() {
    let mut g = arena(2);
    force_war(&mut g, 0, 1);
    let horse = put(&mut g, 0, "horseman", 10, 10);
    put(&mut g, 1, "spearman", 11, 10);
    let t = at(&g, 11, 10);
    let pv = g.preview_attack(0, horse, t).unwrap();
    assert!(pv.defense_parts.iter().any(|p| p.0.contains("Pikes") && p.1 == 10), "{:?}", pv.defense_parts);
    let plain = pv.defense;
    g.s.tile_mut(t).elev = Elevation::Hill;
    assert_eq!(g.preview_attack(0, horse, t).unwrap().defense, plain + 3);
    let before = g.preview_attack(0, horse, t).unwrap().attack;
    put(&mut g, 0, "warrior", 12, 10);
    assert!(g.preview_attack(0, horse, t).unwrap().attack > before, "flanking helps");
}

#[test]
fn river_crossing_penalises_attacker() {
    let mut g = arena(2);
    force_war(&mut g, 0, 1);
    let a = put(&mut g, 0, "warrior", 10, 10);
    put(&mut g, 1, "warrior", 11, 10);
    let (s, t) = (at(&g, 10, 10), at(&g, 11, 10));
    let dry = g.preview_attack(0, a, t).unwrap().attack;
    let d = g.s.grid.dir_to(s, t).unwrap();
    g.s.tile_mut(s).rivers |= 1 << d;
    assert_eq!(g.preview_attack(0, a, t).unwrap().attack, dry - 5);
}

#[test]
fn siege_needs_setup_and_breaks_walls() {
    let mut g = arena(2);
    force_war(&mut g, 0, 1);
    let c = city(&mut g, 1, 14, 10);
    g.s.cities.get_mut(&c).unwrap().walls = 80;
    let cat = put(&mut g, 0, "catapult", 12, 10);
    let t = at(&g, 14, 10);
    assert!(g.apply(0, &Attack { unit: cat, target: t }).unwrap_err().contains("set up"));
    g.apply(0, &Setup { unit: cat }).unwrap();
    g.apply(0, &Attack { unit: cat, target: t }).unwrap();
    assert!(g.s.cities[&c].walls < 80);
    let hp = g.s.cities[&c].hp;
    assert!(hp < 200);
}

#[test]
fn melee_captures_city_and_loots() {
    let mut g = arena(2);
    city(&mut g, 1, 25, 20);
    let c = city(&mut g, 1, 14, 10);
    city(&mut g, 0, 5, 5);
    force_war(&mut g, 0, 1);
    {
        let c = g.s.cities.get_mut(&c).unwrap();
        c.hp = 5;
        c.pop = 4;
    }
    g.s.player_mut(1).gold = 1000 * SCALE;
    let a = put(&mut g, 0, "swordsman", 13, 10);
    let t = at(&g, 14, 10);
    g.apply(0, &Attack { unit: a, target: t }).unwrap();
    let c = &g.s.cities[&c];
    assert_eq!((c.owner, c.pop), (0, 3));
    assert_eq!(g.s.units[&a].tile, t);
    assert!(g.s.grievance(1, 0) >= 30);
}

#[test]
fn stealth_units_stay_hidden_until_detected() {
    let mut g = arena(2);
    for t in &mut g.s.tiles {
        t.terrain = 1;
    }
    let sub = put(&mut g, 1, "submarine", 10, 10);
    put(&mut g, 0, "frigate", 12, 10);
    assert!(g.s.player(0).visible.get(at(&g, 10, 10)));
    assert!(!g.unit_visible_to(0, &g.s.units[&sub]));
    assert!(g.view(Some(0))["units"].get(sub.to_string()).is_none(), "must not leak through the view");
    put(&mut g, 0, "destroyer", 13, 10);
    assert!(g.unit_visible_to(0, &g.s.units[&sub]));
}

#[test]
fn promotions_branch_and_survive_upgrades() {
    let mut g = arena(1);
    let c = city(&mut g, 0, 10, 10);
    let u = put(&mut g, 0, "warrior", 11, 10);
    let names = |g: &sim_core::Game| -> Vec<String> { g.promotion_choices(&g.s.units[&u]).iter().map(|p| p.id.clone()).collect() };
    assert!(names(&g).is_empty(), "no promotion at level 1");
    g.s.units.get_mut(&u).unwrap().xp = 0;
    g.grant_xp(u, 50);
    assert_eq!(g.s.units[&u].level, 3);
    assert_eq!(names(&g), ["shield_wall", "shock"]);
    g.apply(0, &Promote { unit: u, promotion: "shock".into() }).unwrap();
    assert!(names(&g).contains(&"breakthrough_v".to_string()) && !names(&g).contains(&"entrench".to_string()));
    assert!(g.apply(0, &Promote { unit: u, promotion: "storm".into() }).is_err(), "cannot skip tiers");
    g.apply(0, &Promote { unit: u, promotion: "breakthrough_v".into() }).unwrap();

    for t in ["mining", "bronze_working", "iron_working"] {
        grant(&mut g, 0, sim_core::ruleset::TreeKind::Tech, t);
    }
    let iron = g.rs.resource_index("iron").unwrap();
    let tile = g.s.cities[&c].tile;
    g.s.tile_mut(tile).resource = Some(iron);
    g.s.player_mut(0).gold = 5000 * SCALE;
    g.s.units.get_mut(&u).unwrap().xp = 900;
    g.apply(0, &Upgrade { unit: u }).unwrap();
    let x = &g.s.units[&u];
    assert_eq!(x.kind, "swordsman");
    assert_eq!(x.promotions, ["shock", "breakthrough_v"]);
    assert!(x.reserve > 0 && x.xp < 900, "excess XP becomes reserves");
}

#[test]
fn zone_of_control_stops_infantry_not_cavalry() {
    let mut g = arena(2);
    force_war(&mut g, 0, 1);
    put(&mut g, 1, "warrior", 12, 9);
    let foot = put(&mut g, 0, "scout", 10, 10);
    g.apply(0, &Move { unit: foot, to: at(&g, 14, 10) }).unwrap();
    assert_ne!(g.s.units[&foot].tile, at(&g, 13, 10));
    assert_eq!(g.s.units[&foot].moves, 0);
    let horse = put(&mut g, 0, "horseman", 9, 10);
    let m = g.mover(&g.s.units[&horse]);
    assert!(m.ignores_zoc);
}

#[test]
fn supply_attrition_and_roads() {
    let mut g = arena(1);
    city(&mut g, 0, 5, 12);
    let far = put(&mut g, 0, "warrior", 20, 12);
    let near = put(&mut g, 0, "warrior", 8, 12);
    let (land, _) = g.supply_map(0);
    assert!(land.get(at(&g, 8, 12)) && !land.get(at(&g, 20, 12)));
    for c in 5..=20 {
        let t = at(&g, c, 12);
        g.s.tile_mut(t).road = 1;
    }
    assert!(g.supply_map(0).0.get(at(&g, 16, 12)), "roads extend supply");
    let cut = at(&g, 10, 12);
    g.s.tile_mut(cut).road = 2;
    assert!(!g.supply_map(0).0.get(at(&g, 16, 12)), "pillaged roads cut it");
    for _ in 0..6 {
        end_all(&mut g);
    }
    assert!(g.s.units[&far].fatigue >= 4 && g.s.units[&far].hp < 100);
    assert_eq!((g.s.units[&near].fatigue, g.s.units[&near].hp), (0, 100));
}
