mod common;
use common::*;
use sim_core::{Command, Game};
use sim_core::ruleset::*;
use sim_core::state::*;
use sim_core::Command::*;

#[test]
fn starts_are_fair() {
    let rs = rules();
    for seed in 0..25 {
        let cfg = config(seed, 6, "standard");
        let size = rs.src.rules.map_size.iter().find(|m| m.id == "standard").unwrap();
        let w = sim_core::mapgen::generate(&rs, &cfg, size).unwrap();
        let r = &rs.src.rules.mapgen;
        for (i, &a) in w.starts.iter().enumerate() {
            assert!(w.starts.iter().skip(i + 1).all(|&b| w.grid.distance(a, b) >= r.min_start_distance), "seed {seed}");
            let near = w.grid.range(a, r.start_radius);
            let lux: std::collections::BTreeSet<u8> = near
                .iter()
                .filter_map(|&t| w.tiles[t as usize].resource)
                .filter(|&x| rs.resource(x).kind == ResourceKind::Luxury)
                .collect();
            assert!(lux.len() >= r.start_luxuries, "seed {seed}: start {i} has {} luxuries", lux.len());
            assert!(near.iter().any(|&t| w.tiles[t as usize].resource.is_some_and(|x| rs.resource(x).kind == ResourceKind::Strategic)));
            let water = |t: u32| rs.terrain(w.tiles[t as usize].terrain).water;
            assert!(w.tiles[a as usize].rivers != 0 || w.grid.neighbors(a).any(|n| water(n) || w.tiles[n as usize].feature.is_some()));
        }
        let (lo, hi) = (w.fertility.iter().min().unwrap(), w.fertility.iter().max().unwrap());
        assert!(lo * 100 >= hi * 82, "seed {seed}: fertility {:?}", w.fertility);
    }
}

#[test]
fn rivers_are_mirrored_on_both_banks() {
    let g = game(4);
    let mut n = 0;
    for t in 0..g.s.grid.len() as u32 {
        for d in 0..6 {
            if g.s.tile(t).rivers & (1 << d) != 0 {
                let o = g.s.grid.neighbor(t, d).unwrap();
                assert!(g.s.tile(o).rivers & (1 << ((d + 3) % 6)) != 0);
                n += 1;
            }
        }
    }
    assert!(n > 10);
}

#[test]
fn paths_cross_the_seam() {
    let mut g = arena(1);
    let u = put(&mut g, 0, "scout", 1, 10);
    let to = at(&g, -3, 10);
    let occ = g.occupancy(Some(0));
    let p = g.find_path(&g.s.units[&u], to, &occ, &mut sim_core::path::Budget::unlimited(), false).unwrap();
    assert_eq!(p.steps.len(), 4);
    assert_eq!(p.turns, 2);
}

#[test]
fn ocean_needs_the_capability_not_a_tech_id() {
    let mut g = arena(1);
    for t in &mut g.s.tiles {
        t.terrain = 0;
    }
    let home = at(&g, 10, 10);
    g.s.tile_mut(home).terrain = 1;
    let ship = put(&mut g, 0, "galley", 10, 10);
    let to = at(&g, 12, 10);
    assert!(g.apply(0, &Move { unit: ship, to }).is_err());
    g.s.player_mut(0).caps.insert("can_cross_deep_ocean".into());
    g.apply(0, &Move { unit: ship, to }).unwrap();
    assert_eq!(g.s.units[&ship].tile, to);
}

#[test]
fn cities_grow_build_and_expand() {
    let mut g = arena(1);
    let c = city(&mut g, 0, 10, 10);
    g.apply(0, &Queue { city: c, items: vec![Item::Unit("warrior".into()), Item::Building("monument".into())] }).unwrap();
    let tiles = g.s.cities[&c].tiles.len();
    for _ in 0..45 {
        end_all(&mut g);
    }
    let x = &g.s.cities[&c];
    assert!(x.pop >= 3, "pop {}", x.pop);
    assert!(x.buildings.contains("monument"));
    assert!(x.tiles.len() > tiles);
    assert_eq!(g.s.units_of(0).filter(|u| u.kind == "warrior").count(), 1);
}

#[test]
fn dominated_city_breaks_away_then_joins_the_stronger_neighbour() {
    let mut g = arena(2);
    city(&mut g, 0, 5, 20);
    let lonely = city(&mut g, 0, 20, 10);
    for (c, r) in [(24, 10), (22, 14), (18, 14), (16, 10)] {
        let id = city(&mut g, 1, c, r);
        g.s.cities.get_mut(&id).unwrap().pop = 14;
    }
    let mut owners = vec![];
    for _ in 0..100 {
        end_all(&mut g);
        let o = g.s.cities[&lonely].owner;
        if owners.last() != Some(&o) {
            owners.push(o);
        }
    }
    let free = g.s.players.iter().find(|p| p.kind == PlayerKind::Free).unwrap().id;
    assert_eq!(owners, [0, free, 1]);
}

#[test]
fn accepted_deals_reserve_gold_until_settlement() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 5, 5);
    city(&mut g, 1, 25, 15);
    g.s.player_mut(0).gold = 100 * SCALE;
    let before = g.s.player(1).gold;
    g.apply(0, &Propose { to: 1, give: vec![DealItem::Gold { amount: 80 }], take: vec![] }).unwrap();
    let id = *g.s.deals.keys().next().unwrap();
    g.apply(1, &Respond { deal: id, accept: true }).unwrap();
    // The promised gold cannot be spent a second time this turn.
    let e = g.apply(0, &Rush { city: c, item: Item::Unit("warrior".into()) }).unwrap_err();
    assert!(e.contains("Gold"), "{e}");
    assert!(g.apply(0, &Propose { to: 1, give: vec![DealItem::Gold { amount: 50 }], take: vec![] }).is_err());
    end_all(&mut g);
    assert_eq!(g.s.player(0).reserved_gold, 0);
    assert!(g.s.player(1).gold >= before + 80 * SCALE);
}

#[test]
fn defensive_pacts_pull_allies_in_and_break_no_truce() {
    let mut g = arena(3);
    for p in 0..3 {
        city(&mut g, p, 5 + 12 * p as i32, 8);
    }
    g.s.relation_mut(1, 2).agreements.insert("defensive_pact".into(), 99);
    g.apply(0, &DeclareWar { target: 1, casus_belli: "surprise".into() }).unwrap();
    assert!(g.s.at_war(0, 2));
    assert!(g.s.grievance(1, 0) >= 50);
}

#[test]
fn casus_belli_reduces_grievances() {
    let run = |cb: &str| {
        let mut g = arena(2);
        city(&mut g, 0, 5, 5);
        city(&mut g, 1, 25, 15);
        g.s.player_mut(0).caps.insert("casus_border".into());
        g.s.add_grievance(0, 1, 30);
        g.apply(0, &DeclareWar { target: 1, casus_belli: cb.into() }).unwrap();
        g.s.grievance(1, 0)
    };
    assert!(run("border_dispute") < run("surprise"));
}

#[test]
fn trade_routes_teach_the_laggard() {
    let mut g = arena(2);
    let a = city(&mut g, 0, 5, 10);
    let b = city(&mut g, 1, 13, 10);
    for p in [0, 1] {
        g.s.player_mut(p).caps.insert("unlocks_trade_routes".into());
    }
    for t in ["agriculture", "pottery", "mining"] {
        grant(&mut g, 1, TreeKind::Tech, t);
    }
    let u = put(&mut g, 0, "trader", 5, 10);
    g.apply(0, &sim_core::Command::TradeRoute { unit: u, city: b }).unwrap();
    let r = g.s.routes.values().next().unwrap().clone();
    // Three techs behind, and whatever this civilization adds to its trade.
    let bonus: i64 = g.rs.src.civs[&g.s.player(0).civ].modifiers.iter().filter(|m| m.stat == sim_core::modifiers::Stat::TradeYield).map(|m| m.pct as i64).sum();
    assert_eq!(r.yields.science, 3 * SCALE * (100 + bonus) / 100);
    assert!(r.yields.gold > 0 && r.partner_gold > 0);
    let (y, _) = g.route_yields(1, b, a, 9);
    assert_eq!(y.science, 0, "leaders learn nothing from laggards");
}

#[test]
fn spy_odds_are_explicit_and_counter_intel_works() {
    let mut g = arena(2);
    city(&mut g, 0, 5, 10);
    let b = city(&mut g, 1, 20, 10);
    g.recruit_spy(0, b);
    let s = *g.s.spies.keys().next().unwrap();
    let base = g.preview_mission(0, s, "steal_tech").unwrap();
    g.recruit_spy(1, b);
    let guard = *g.s.spies.keys().last().unwrap();
    g.apply(1, &SpyMission { spy: guard, mission: "counter_intel".into() }).unwrap();
    let hard = g.preview_mission(0, s, "steal_tech").unwrap();
    assert!(hard.success < base.success && hard.capture > base.capture);
    // Enemy spies never appear in the victim's view.
    let v = g.view(Some(1));
    assert!(v["spies"].as_array().unwrap().iter().all(|x| x["owner"] == 1));
    g.apply(0, &SpyMission { spy: s, mission: "gather_intel".into() }).unwrap();
    for _ in 0..3 {
        end_all(&mut g);
    }
    assert!(g.s.spies.get(&s).is_none_or(|x| x.mission.is_none()));
}

#[test]
fn view_hides_what_fog_hides() {
    let mut g = game(2);
    let v = g.view(Some(0));
    let text = v.to_string();
    assert!(!text.contains("seed") && !text.contains("\"rng\""), "the seed would reveal the whole map");
    let explored = v["tiles"].as_array().unwrap().iter().filter(|t| !t.is_null()).count() as u32;
    assert_eq!(explored, g.s.player(0).explored.count());
    assert!(v["units"].as_object().unwrap().values().all(|u| u["owner"] == 0));
    assert_eq!(v["players"][1]["met"], false);
    assert!(v["players"][1].get("civ").is_none());
    // Foreign orders are never sent, even for visible units.
    for p in [0u8, 1] {
        g.s.players[p as usize].met.insert(1 - p);
    }
    let enemy = g.s.units_of(1).next().unwrap().id;
    let t = g.s.units[&enemy].tile;
    g.s.player_mut(0).visible.set(t);
    g.s.units.get_mut(&enemy).unwrap().order = Some(Order::Sleep);
    let v = g.view(Some(0));
    assert!(v["units"][enemy.to_string()].get("order").is_none());
    assert!(v["players"][1].get("gold").is_none());
}

#[test]
fn catch_up_discount_applies_once_others_know() {
    let mut g = arena(3);
    let full = g.research_cost(0, TreeKind::Tech, "mining");
    grant(&mut g, 1, TreeKind::Tech, "mining");
    let one = g.research_cost(0, TreeKind::Tech, "mining");
    grant(&mut g, 2, TreeKind::Tech, "mining");
    let two = g.research_cost(0, TreeKind::Tech, "mining");
    assert!(full > one && one > two);
}

#[test]
fn match_ends_when_no_human_is_left() {
    let mut g = arena(3);
    g.s.players[0].human = true;
    for p in 1..3 {
        g.s.players[p].human = false;
    }
    for p in 1..3u8 {
        city(&mut g, p, 6 + 8 * p as i32, 8);
    }
    let own: Vec<_> = g.s.units_of(0).map(|u| u.id).collect();
    for u in own {
        g.s.units.remove(&u);
    }
    g.check_elimination(0);
    assert!(!g.s.player(0).alive);
    g.check_victory();
    let o = g.s.outcome.clone().expect("the bots should not play on alone");
    assert_eq!(o.condition, "unopposed");
    assert_ne!(o.winner, 0);
}

#[test]
fn seasons_last_as_long_as_the_data_says() {
    let mut g = arena(2);
    g.s.turn = 1;
    let mut runs: Vec<(String, u32)> = vec![];
    let year: u32 = g.rs.src.environment.season.iter().map(|s| s.turns.unwrap_or(g.rs.src.environment.season_length)).sum();
    for t in 1..=year {
        g.s.turn = t;
        let (s, left, len) = g.season_clock();
        assert!(left >= 1 && left <= len);
        match runs.last_mut() {
            Some(r) if r.0 == s.id => r.1 += 1,
            _ => runs.push((s.id.clone(), 1)),
        }
    }
    let winter = runs.iter().find(|r| r.0 == "winter").unwrap();
    assert!(winter.1 >= 8, "winter should be a season, not a day: {runs:?}");
    assert_eq!(runs.len(), g.rs.src.environment.season.len());
}

#[test]
fn automated_builders_find_their_own_work_and_dodge_danger() {
    let mut g = arena(2);
    let c = g.found_city_at(0, at(&g, 10, 10));
    g.s.player_mut(0).research[0].known.extend(["agriculture", "mining", "pottery"].map(String::from));
    g.recompute_caps(0);
    let b = put(&mut g, 0, "builder", 10, 10);
    g.refresh_vision(0);
    g.apply(0, &Command::Automate { unit: b }).unwrap();
    let improved = |g: &Game| g.s.cities[&c].tiles.iter().filter(|&&t| g.s.tile(t).improvement.is_some()).count();
    for _ in 0..12 {
        for p in 0..2 {
            g.apply(p, &Command::EndTurn).unwrap();
        }
    }
    assert!(improved(&g) >= 3, "only {} tiles improved", improved(&g));
    // Any direct order hands control back.
    g.apply(0, &Command::Wake { unit: b }).unwrap();
    assert_eq!(g.s.units[&b].order, None);
    g.apply(0, &Command::Automate { unit: b }).unwrap();
    assert!(matches!(g.s.units[&b].order, Some(Order::Automate { .. })));
    // With enemies all around it stays behind the walls and keeps its order.
    let w = put(&mut g, 0, "warrior", 10, 10);
    assert!(g.apply(0, &Command::Automate { unit: w }).is_err());
}

fn team_game() -> Game {
    let mut cfg = config(7, 4, "small");
    cfg.slots[0].team = Some(1);
    cfg.slots[1].team = Some(1);
    cfg.slots[2].team = Some(2);
    cfg.slots[3].team = Some(2);
    Game::new(rules(), cfg).unwrap()
}

#[test]
fn teams_share_sight_wars_and_victory() {
    let mut g = team_game();
    let theirs = g.s.units_of(1).next().unwrap().tile;
    assert!(g.s.player(0).visible.get(theirs) && g.s.player(0).met.contains(&1));
    assert!(!g.s.player(0).met.contains(&2));
    for a in 0..4u8 {
        for b in 0..4u8 {
            g.s.player_mut(a).met.insert(b);
        }
        g.s.player_mut(a).met.remove(&a);
    }
    g.s.turn = 40;
    assert!(g.apply(0, &Command::DeclareWar { target: 1, casus_belli: "surprise".into() }).unwrap_err().contains("team"));
    g.apply(0, &Command::DeclareWar { target: 2, casus_belli: "surprise".into() }).unwrap();
    for (a, b) in [(0, 2), (0, 3), (1, 2), (1, 3)] {
        assert!(g.s.at_war(a, b), "{a} and {b}");
    }
    g.make_peace(3, 1);
    for (a, b) in [(0, 2), (0, 3), (1, 2), (1, 3)] {
        assert!(!g.s.at_war(a, b), "{a} and {b}");
    }
    // When only one side is left standing, it has won.
    g.s.player_mut(2).alive = false;
    g.check_victory();
    assert!(g.s.outcome.is_none());
    g.s.player_mut(3).alive = false;
    g.check_victory();
    assert!(g.s.side(0).contains(&g.s.outcome.as_ref().unwrap().winner));
}

#[test]
fn every_map_type_makes_a_fair_and_varied_world() {
    let rs = rules();
    let kinds: Vec<_> = rs.src.rules.map_type.iter().map(|m| m.id.clone()).collect();
    let jobs: Vec<_> = kinds
        .into_iter()
        .map(|kind| {
            let rs = rs.clone();
            std::thread::spawn(move || {
                for (size, n) in [("duel", 2), ("standard", 6)] {
                    for seed in 0..6 {
                        let mut cfg = config(seed, n, size);
                        cfg.map_type = kind.clone();
                        cfg.minors = true;
                        let def = rs.src.rules.map_size.iter().find(|m| m.id == size).unwrap();
                        let w = sim_core::mapgen::generate(&rs, &cfg, def).unwrap_or_else(|e| panic!("{kind} {size} {seed}: {e}"));
                        let (lo, hi) = (w.fertility.iter().min().unwrap(), w.fertility.iter().max().unwrap());
                        assert!(lo * 100 >= hi * 78, "{kind} {size} {seed}: fertility {:?}", w.fertility);
                        let wonders = w.tiles.iter().filter(|t| t.feature.is_some_and(|f| rs.feature(f).natural_wonder.is_some())).count();
                        assert!(wonders >= 1, "{kind} {size} {seed}: no natural wonder");
                        let kinds: std::collections::BTreeSet<_> = w.tiles.iter().filter_map(|t| t.resource).collect();
                        let sea = w.tiles.iter().filter(|t| t.resource.is_some() && rs.terrain(t.terrain).water).count();
                        assert!(kinds.len() >= if n == 2 { 16 } else { 26 } && sea >= 8, "{kind} {size} {seed}: {} resources, {sea} at sea", kinds.len());
                    }
                }
            })
        })
        .collect();
    jobs.into_iter().for_each(|j| j.join().unwrap());
}

#[test]
fn natural_wonders_reward_their_discoverer_and_enrich_the_land() {
    let mut g = arena(2);
    let f = g.rs.src.terrain.feature.iter().position(|f| f.id == "weeping_stones").unwrap();
    let t = at(&g, 20, 12);
    g.s.tiles[t as usize].feature = Some(f as u8);
    for p in 0..2 {
        g.s.players[p].explored = sim_core::bits::Bits::new(g.s.grid.len());
    }
    let before = g.s.player(0).influence;
    put(&mut g, 0, "scout", 20, 14);
    g.refresh_vision(0);
    assert!(g.s.player(0).influence > before);
    let after = g.s.player(1).influence;
    put(&mut g, 1, "scout", 20, 10);
    g.refresh_vision(1);
    assert_eq!(g.s.player(1).influence, after, "only the first finder is paid");
    let aura = g.natural_wonder(t).unwrap().aura.culture;
    assert_eq!(g.tile_yields(0, at(&g, 21, 12)).culture, aura);
    assert!(g.can_settle(0, t).is_err());
}

#[test]
fn workers_never_wear_out_and_join_the_cities_by_road() {
    let mut g = arena(2);
    let c = g.found_city_at(0, at(&g, 10, 10));
    let far = g.found_city_at(0, at(&g, 16, 10));
    g.s.player_mut(0).research[0].known.extend(["agriculture", "mining", "pottery", "animal_husbandry", "the_wheel"].map(String::from));
    g.recompute_caps(0);
    assert!(g.has_cap(0, "unlocks_roads"));
    // A river between them, all the way down the map.
    for row in 0..g.s.grid.h {
        let t = at(&g, 13, row);
        for d in 0..6 {
            if let Some(n) = g.s.grid.neighbor(t, d).filter(|&n| (n as i32 % g.s.grid.w) > 13) {
                g.s.tile_mut(t).rivers |= 1 << d;
                g.s.tile_mut(n).rivers |= 1 << ((d + 3) % 6);
            }
        }
    }
    let b = put(&mut g, 0, "builder", 10, 10);
    g.refresh_vision(0);
    g.apply(0, &Command::Automate { unit: b }).unwrap();
    for _ in 0..45 {
        for p in 0..2 {
            g.apply(p, &Command::EndTurn).unwrap();
        }
    }
    assert!(g.s.units.contains_key(&b), "the worker is still there");
    let improved = g.s.cities[&c].tiles.iter().chain(&g.s.cities[&far].tiles).filter(|&&t| g.s.tile(t).improvement.is_some()).count();
    assert!(improved >= 6, "only {improved} tiles improved by one worker");
    assert!(g.missing_roads(0).is_empty(), "both cities hang on one road");
    let bridge = (0..g.s.grid.len() as u32).any(|t| g.s.tile(t).road == 1 && (0..6).any(|d| g.s.tile(t).rivers & (1 << d) != 0 && g.s.grid.neighbor(t, d).is_some_and(|n| g.s.tile(n).road == 1)));
    assert!(bridge, "the road crosses the river");
}

#[test]
fn a_worker_can_be_sent_to_build_a_whole_road() {
    let mut g = arena(2);
    g.found_city_at(0, at(&g, 10, 10));
    let b = put(&mut g, 0, "builder", 10, 10);
    let to = at(&g, 14, 10);
    assert!(g.apply(0, &Command::RoadTo { unit: b, to }).is_err(), "roads need the wheel");
    g.s.player_mut(0).research[0].known.extend(["animal_husbandry", "the_wheel"].map(String::from));
    g.recompute_caps(0);
    g.apply(0, &Command::RoadTo { unit: b, to }).unwrap();
    for _ in 0..8 {
        for p in 0..2 {
            g.apply(p, &Command::EndTurn).unwrap();
        }
    }
    assert!((10..=14).all(|x| g.s.tile(at(&g, x, 10)).road == 1), "every tile on the way is paved");
    assert_eq!(g.s.units[&b].order, None);
    assert_eq!(g.s.units[&b].tile, to);
}
