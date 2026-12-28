//! What makes choices hurt: guards and agents, building lots, purposes, groundwork, hard winters, dilemmas the world calls up.
mod common;
use common::*;
use sim_core::ruleset::TreeKind;
use sim_core::state::*;
use sim_core::*;
use Command::*;

/// A spy of `p` at work in `c`.
fn agent(g: &mut Game, p: u8, c: u32, mission: &str) -> u32 {
    let home = g.city_ids(p)[0];
    let before: Vec<u32> = g.s.spies.keys().copied().collect();
    g.recruit_spy(p, home);
    let id = *g.s.spies.keys().find(|k| !before.contains(k)).unwrap();
    let until = g.s.turn + 30;
    let s = g.s.spies.get_mut(&id).unwrap();
    (s.city, s.travelling, s.busy_until, s.mission) = (Some(c), false, until, Some(mission.into()));
    id
}

#[test]
fn guards_add_up_and_catch_agents_before_the_deed() {
    let mut g = arena(2);
    let (home, target) = (city(&mut g, 0, 4, 10), city(&mut g, 1, 14, 10));
    let other = city(&mut g, 1, 20, 14);
    assert!(home != target);
    assert_eq!(g.catch_chance(&g.s.cities[&target], 1), 0, "an open city catches nobody");
    agent(&mut g, 1, target, "counter_intel");
    let one = g.catch_chance(&g.s.cities[&target], 1);
    agent(&mut g, 1, target, "counter_intel");
    agent(&mut g, 1, target, "counter_intel");
    let three = g.catch_chance(&g.s.cities[&target], 1);
    assert!(one > 0 && three > one, "{one}% with one guard, {three}% with three");
    assert!(g.catch_chance(&g.s.cities[&other], 1) > 0, "word reaches the next city");
    assert!(g.catch_chance(&g.s.cities[&target], 3) < three, "a master is harder to catch");
    let mut caught = 0;
    for _ in 0..40 {
        let s = agent(&mut g, 0, target, "gather_intel");
        g.resolve_espionage();
        caught += i32::from(g.s.spies[&s].captured_by == Some(1));
        g.s.spies.remove(&s);
    }
    // Forty tries at the stated odds: well inside what chance allows.
    let hoped = 40 * three / 100;
    assert!((hoped - 11..=hoped + 11).contains(&caught), "{caught} caught, {hoped} expected");
}

#[test]
fn a_city_has_only_so_much_ground() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    let room = g.city_room(&g.s.cities[&c]) as usize;
    let civ = g.s.player(0).civ.clone();
    let lots: Vec<String> = g.rs.buildings.values().filter(|b| b.requires_building.is_none() && b.replaces.is_none() && !b.special && g.lot(&b.id).is_some()).map(|b| g.rs.building_for(&civ, &b.id).to_string()).collect();
    assert!(lots.len() > room + 1, "there is more to build than room for it");
    for b in &lots[..room] {
        g.s.cities.get_mut(&c).unwrap().buildings.insert(b.clone());
    }
    let next = &lots[room];
    assert!(g.crowded(&g.s.cities[&c], next));
    assert!(!g.crowded(&g.s.cities[&c], &lots[0]), "what stands takes no second lot");
    let done = g.s.cities[&c].buildings.iter().next().unwrap().clone();
    assert!(g.apply(1, &TearDown { city: c, building: done.clone() }).is_err(), "not their city");
    g.apply(0, &TearDown { city: c, building: done.clone() }).unwrap();
    assert!(g.apply(0, &TearDown { city: c, building: done }).is_err(), "it is gone");
    assert!(!g.crowded(&g.s.cities[&c], next));
    g.s.cities.get_mut(&c).unwrap().pop += 20;
    assert!(g.city_room(&g.s.cities[&c]) as usize > room + 3, "people make room");
}

#[test]
fn an_idle_city_lives_for_something() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    let open = g.rs.rules().purpose.iter().find(|p| p.requires.is_none() && p.give.gold > 0).expect("a purpose that needs nothing").id.clone();
    assert!(g.apply(0, &Purpose { city: c, purpose: Some("nonsense".into()) }).is_err());
    if let Some(p) = g.rs.rules().purpose.iter().find(|p| p.requires.is_some()).map(|p| p.id.clone()) {
        assert!(g.apply(0, &Purpose { city: c, purpose: Some(p) }).is_err(), "not known yet");
    }
    let earn = |g: &mut Game| {
        let was = g.s.player(0).gold;
        g.s.cities.get_mut(&c).unwrap().queue.clear();
        g.work_production(c);
        g.s.player(0).gold - was
    };
    let idle = earn(&mut g);
    g.apply(0, &Purpose { city: c, purpose: Some(open) }).unwrap();
    assert!(earn(&mut g) > idle);
}

#[test]
fn groundwork_makes_a_technology_cheap_for_good() {
    let mut g = arena(2);
    city(&mut g, 0, 10, 10);
    let civ = g.s.player(0).civ.clone();
    let (node, id) = {
        let tree = g.rs.tree(&civ, TreeKind::Tech);
        let known = &g.s.player(0).research[0].known;
        g.rs.src.techs.practice.iter().filter_map(|x| Some((x.clone(), tree.by_base(&x.node)?.id.clone()))).find(|(x, i)| !known.contains(i) && x.count.iter().any(|c| c == "imp:farm")).expect("a technology that farmers lead to")
    };
    let raw = g.research_cost(0, TreeKind::Tech, &id);
    let farm = g.rs.improvement_index("farm").unwrap();
    let c = g.city_ids(0)[0];
    let tiles: Vec<u32> = g.s.cities[&c].tiles.iter().copied().filter(|&t| t != g.s.cities[&c].tile).collect();
    for t in tiles.iter().take(node.amount as usize) {
        g.s.tiles[*t as usize].improvement = Some(farm);
    }
    end_all(&mut g);
    assert!(g.s.player(0).practised.contains(&node.node), "{} farms were not enough", node.amount);
    assert!(g.research_cost(0, TreeKind::Tech, &id) < raw);
    for t in tiles {
        g.s.tiles[t as usize].improvement = None;
    }
    end_all(&mut g);
    assert!(g.s.player(0).practised.contains(&node.node), "nobody forgets it");
}

#[test]
fn winters_differ_are_announced_and_starve() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    let mut seen = std::collections::BTreeSet::new();
    let year: u32 = g.rs.src.environment.season.iter().map(|s| s.turns.unwrap_or(g.rs.src.environment.season_length)).sum();
    for y in 0..12 {
        let first = (1..=year).map(|t| y * year + t).find(|&t| { g.s.turn = t; g.season().id == "winter" }).unwrap();
        let hard = g.hardship().expect("every winter is some kind of winter").id.clone();
        g.s.turn = first - 1;
        let (told, left) = g.forecast().expect("the signs are out the turn before");
        assert_eq!((told.id.clone(), left), (hard.clone(), 1), "the forecast tells the truth");
        g.s.turn = first - 20;
        assert!(g.forecast().is_none(), "nobody knows that early");
        if y == 0 {
            assert_eq!(hard, "mild", "the first year is spared");
        }
        seen.insert(hard.clone());
        if hard == "cruel" {
            g.s.turn = first;
            assert!(g.harvest_pct(&g.s.cities[&c]) < 60);
            let stores = g.rs.buildings.values().find(|b| b.tags.iter().any(|t| t == "stores")).unwrap().id.clone();
            let before = g.harvest_pct(&g.s.cities[&c]);
            g.s.cities.get_mut(&c).unwrap().buildings.insert(stores.clone());
            assert!(g.harvest_pct(&g.s.cities[&c]) > before, "a granary saves part of it");
            g.s.cities.get_mut(&c).unwrap().buildings.remove(&stores);
        }
    }
    assert_eq!(seen.len(), 3, "{seen:?}");
}

#[test]
fn the_world_asks_about_what_is_happening() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 10, 10);
    city(&mut g, 1, 20, 10);
    g.s.turn = 150;
    force_war(&mut g, 1, 0);
    for i in 0..4 {
        put(&mut g, 1, "warrior", 11 + i % 2, 9 + i);
    }
    let mut asked = None;
    for _ in 0..12 {
        end_all(&mut g);
        if let Some(x) = g.s.player(0).crisis.clone() {
            asked = Some(x);
            break;
        }
        g.s.cities.get_mut(&c).unwrap().hp = 60;
    }
    let x = asked.expect("a besieged people is asked something");
    let d = g.rs.src.decisions.crisis.iter().find(|d| d.id == x.id).unwrap();
    assert!(d.urgent, "{} is not about the war", d.id);
    assert_eq!(x.city, Some(c));
    let text = g.crisis_text(0, &x, "{city} against {foe}");
    assert!(!text.contains('{') && text.contains(&g.s.cities[&c].name), "{text}");
}

#[test]
fn no_choice_of_any_crisis_breaks_the_game() {
    let list: Vec<(String, usize)> = rules().src.decisions.crisis.iter().map(|c| (c.id.clone(), c.choice.len())).collect();
    assert!(list.len() >= 50);
    for (id, n) in list {
        assert!(n >= 2, "{id} is no choice");
        for choice in 0..n {
            let mut g = arena(2);
            let c = city(&mut g, 0, 10, 10);
            city(&mut g, 1, 20, 10);
            g.s.cities.get_mut(&c).unwrap().pop = 6;
            g.s.turn = 90;
            put(&mut g, 0, "warrior", 10, 10);
            let p = g.s.player_mut(0);
            (p.gold, p.influence) = (9_000 * SCALE, 9_000 * SCALE);
            p.crisis = Some(Crisis { id: id.clone(), until: 95, city: Some(c), foe: Some(1) });
            g.apply(0, &Decide { choice: choice as _ }).unwrap_or_else(|e| panic!("{id}, choice {choice}: {e}"));
            end_all(&mut g);
            assert!(g.s.cities[&c].pop >= 1);
        }
    }
}

#[test]
fn conquest_takes_most_capitals_and_never_fewer_than_three() {
    for (seats, need) in [(2u8, 2), (3, 3), (4, 3)] {
        let mut g = arena(seats as usize);
        let homes: Vec<u32> = (0..seats).map(|p| city(&mut g, p, 3 + 4 * p as i32, if p % 2 == 0 { 6 } else { 14 })).collect();
        let part = |g: &Game| g.victory_percent(0, "domination").unwrap();
        for held in 2..=need {
            assert!(part(&g) < 100, "{seats} players, {} capitals", held - 1);
            g.transfer_city(homes[held as usize - 1], 0);
        }
        assert_eq!(part(&g), 100, "{seats} players, {need} capitals");
    }
}

#[test]
fn a_faith_wins_late_and_only_when_every_rival_believes() {
    let mut g = arena(3);
    let homes: Vec<u32> = (0..3).map(|p| city(&mut g, p, 3 + 5 * p as i32, 10)).collect();
    let faith = Some("sun".to_string());
    g.s.player_mut(0).religion = faith.clone();
    for (id, pop) in homes.iter().zip([20, 20, 2]) {
        g.s.cities.get_mut(id).unwrap().pop = pop;
    }
    for id in &homes[..2] {
        g.s.cities.get_mut(id).unwrap().doctrine = faith.clone();
    }
    let part = |g: &Game| g.victory_percent(0, "ideological").unwrap();
    g.s.turn = 300;
    assert!(part(&g) < 100, "one small people still doubts");
    g.s.cities.get_mut(&homes[2]).unwrap().doctrine = faith;
    assert_eq!(part(&g), 100);
    g.s.turn = 150;
    assert!(part(&g) < 100, "far too early");
    assert!(g.religion_slots() >= 2, "a faith without a rival would win by itself");
}
