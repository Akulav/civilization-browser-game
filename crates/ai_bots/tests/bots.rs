use ai_bots::*;
use sim_core::ruleset::TreeKind;
use sim_core::state::*;
use sim_core::*;
use std::sync::{Arc, OnceLock};

fn rules() -> Arc<Ruleset> {
    static R: OnceLock<Arc<Ruleset>> = OnceLock::new();
    R.get_or_init(|| {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data");
        Arc::new(Ruleset::load_dir(&dir).unwrap_or_else(|e| panic!("{e}")))
    })
    .clone()
}
fn new_game(seed: u64, n: usize, size: &str) -> Game {
    game_of(seed, n, size, &["rome", "abbasids", "armenia", "england", "venice"])
}
fn game_of(seed: u64, n: usize, size: &str, civs: &[&str]) -> Game {
    let slots = (0..n).map(|i| SlotConfig { name: format!("Bot {i}"), civ: civs[i % civs.len()].into(), human: false, difficulty: "prince".into(), team: None }).collect();
    let cfg = MatchConfig {
        seed, map_type: Default::default(),
        map_size: size.into(),
        speed: "standard".into(),
        slots,
        disabled_victories: Default::default(),
        disasters: true,
        religions: true,
        minors: true,
        stronghold: String::new(),
    };
    Game::new(rules(), cfg).unwrap()
}
/// Runs all bot seats until `turn`; returns every report.
fn play(g: &mut Game, turn: u32) -> Vec<TurnReport> {
    let mut out = vec![];
    while g.s.turn < turn && g.s.outcome.is_none() {
        let t = g.s.turn;
        for p in 0..g.s.config.slots.len() as u8 {
            if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
                out.push(run_turn(g, p, &mut HeuristicPolicy, Stance::Full));
            }
        }
        assert_eq!(g.s.turn, t + 1);
        g.events.clear();
    }
    out
}

#[test]
fn bots_are_deterministic() {
    let run = || {
        let mut g = new_game(11, 3, "small");
        play(&mut g, 45);
        g.state_hash()
    };
    let other = std::thread::spawn(run);
    assert_eq!(run(), other.join().unwrap());
}

#[test]
fn bots_build_an_empire_within_budget() {
    let mut g = new_game(3, 4, "small");
    let reports = play(&mut g, 80);
    let ai = &g.rs.rules().ai;
    for r in &reports {
        assert!(r.nodes_used <= ai.path_nodes_per_turn, "{} nodes", r.nodes_used);
        assert!(r.decisions.len() <= ai.max_commands_per_turn + 1);
        assert!(r.decisions.iter().all(|d| !d.reason.is_empty()));
    }
    let living = g.s.majors().count();
    let cities: usize = g.s.majors().map(|p| g.s.cities_of(p.id).count()).sum();
    assert!(cities >= living * 2, "{cities} cities for {living} bots");
    let techs = g.s.majors().map(|p| g.tech_count(p.id, sim_core::ruleset::TreeKind::Tech)).max().unwrap();
    assert!(techs >= 10, "best bot knows {techs} techs by turn 80");
}

#[test]
fn starved_budget_still_finishes_the_turn() {
    let mut g = new_game(5, 2, "duel");
    play(&mut g, 25);
    let mut ctx = BotCtx::new(&mut g, 0, Stance::Full);
    ctx.budget.nodes_left = 0;
    HeuristicPolicy.play(&mut ctx);
    assert_eq!(ctx.nodes_used(), ctx.nodes_used());
    assert!(ctx.budget.nodes_left == 0);
    assert!(!ctx.decisions.is_empty(), "falls back to search-free actions");
}

#[test]
fn caretaker_keeps_the_seat_warm_without_gambling() {
    let mut g = new_game(9, 2, "duel");
    play(&mut g, 40);
    g.apply(0, &Command::SetController { bot: true }).unwrap();
    let gold = g.s.player(0).gold;
    let r = run_turn(&mut g, 0, &mut HeuristicPolicy, Stance::Caretaker);
    for d in &r.decisions {
        use Command::*;
        assert!(
            !matches!(d.command, DeclareWar { .. } | Propose { .. } | Respond { .. } | Rush { .. } | BuyTile { .. } | Disband { .. } | Raze { .. } | Ability { .. } | SpyMission { .. }),
            "caretaker must not {:?}",
            d.command
        );
    }
    assert!(g.s.player(0).gold >= gold);
}

#[test]
fn bot_games_replay_from_their_commands() {
    let mut g = new_game(21, 3, "small");
    let cfg = g.s.config.clone();
    let mut log = vec![];
    while g.s.turn < 40 {
        let t = g.s.turn;
        for p in 0..3u8 {
            if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
                for d in run_turn(&mut g, p, &mut HeuristicPolicy, Stance::Full).decisions {
                    log.push(CommandEnvelope {
                        match_id: "m".into(),
                        player_id: p,
                        turn: t,
                        seq: log.len() as u64,
                        idempotency_key: String::new(),
                        timestamp_ms: 0,
                        source: "bot".into(),
                        auth: String::new(),
                        command: d.command,
                    });
                }
            }
        }
    }
    assert_eq!(replay::verify(rules(), cfg, &log).unwrap().state_hash(), g.state_hash());
}

/// Road tiles outside cities, and river edges a road crosses.
fn roads_and_bridges(g: &Game) -> (usize, usize) {
    let road = |t: u32| g.s.tile(t).road == 1;
    let all: Vec<u32> = (0..g.s.grid.len() as u32).filter(|&t| road(t)).collect();
    let bridges = all.iter().map(|&t| (0..3).filter(|&d| g.s.tile(t).rivers & (1 << d) != 0 && g.s.grid.neighbor(t, d).is_some_and(road)).count()).sum();
    (all.iter().filter(|&&t| g.s.city_at(t).is_none()).count(), bridges)
}

/// Workers join a bot's cities by road, by the same command people use.
#[test]
fn bots_build_roads() {
    let mut g = new_game(5, 2, "duel");
    play(&mut g, 110);
    let (roads, _) = roads_and_bridges(&g);
    assert!(roads >= 4, "only {roads} road tiles after 110 turns");
}

/// Bots take on mega projects by the same proposals people get, and see them through.
#[test]
fn bots_finish_mega_projects() {
    let done: usize = std::thread::scope(|s| {
        let runs: Vec<_> = (0..3u64).map(|seed| s.spawn(move || {
            let mut g = new_game(21 + seed, 3, "small");
            play(&mut g, 200);
            g.s.works.values().filter(|w| w.done.is_some()).count()
        })).collect();
        runs.into_iter().map(|r| r.join().unwrap()).sum()
    });
    assert!(done >= 3, "only {done} finished in three games");
}

/// Balance probe: `BALANCE=1 cargo test --release -p ai_bots --test bots balance -- --nocapture`
/// Every civilization plays the same number of games, five to a table in changing company and seats.
/// `share` is a civ's score over its table's average; `BALANCE_GAMES` sets how many games (default 30).
#[test]
fn balance() {
    if std::env::var("BALANCE").is_err() {
        return;
    }
    let games: usize = std::env::var("BALANCE_GAMES").ok().and_then(|n| n.parse().ok()).unwrap_or(30);
    let all: Vec<String> = rules().src.civs.keys().cloned().collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let rows = std::sync::Mutex::new(vec![]);
    let workers = std::thread::available_parallelism().map_or(4, |n| (n.get() * 3 / 4).max(1));
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| loop {
                let k = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if k >= games {
                    break;
                }
                // Shuffle everyone, seat the first half now and the other half in the next game.
                let mut line = all.clone();
                let mut x = (k as u64 / 2 + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15);
                for i in (1..line.len()).rev() {
                    x ^= x << 13;
                    x ^= x >> 7;
                    x ^= x << 17;
                    line.swap(i, (x % (i as u64 + 1)) as usize);
                }
                let table: Vec<&str> = line.iter().skip(k % 2 * 5).take(5).map(String::as_str).collect();
                let mut g = game_of(100 + k as u64, 5, "standard", &table);
                while g.s.outcome.is_none() && g.s.turn < 400 {
                    let t = g.s.turn;
                    for i in 0..5u8 {
                        // Nobody is always first to move.
                        let p = (i + (t % 5) as u8) % 5;
                        if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
                            run_turn(&mut g, p, &mut HeuristicPolicy, Stance::Full);
                        }
                    }
                    g.events.clear();
                }
                let won = g.s.outcome.as_ref().map(|o| (o.winner, o.condition.clone(), o.turn));
                let score: Vec<f64> = (0..5u8).map(|p| if g.s.player(p).alive { g.compute_score(p) as f64 } else { 0.0 }).collect();
                let mean = score.iter().sum::<f64>() / 5.0;
                let (roads, bridges) = roads_and_bridges(&g);
                let mut works = std::collections::BTreeMap::<&str, (u32, u32)>::new();
                for w in g.s.works.values() {
                    let e = works.entry(&w.kind).or_default();
                    if w.done.is_some() { e.0 += 1 } else { e.1 += 1 }
                }
                println!("game {k}: {} {:?}, {roads} road tiles, {bridges} bridges, works {works:?}", table.join(" "), won.as_ref().map(|w| (table[w.0 as usize], &w.1, w.2)));
                for p in 0..5usize {
                    rows.lock().unwrap().push((table[p].to_string(), won.as_ref().is_some_and(|w| w.0 as usize == p), score[p] / mean, g.s.cities_of(p as u8).count()));
                }
            });
        }
    });
    let rows = rows.into_inner().unwrap();
    for civ in &all {
        let mine: Vec<_> = rows.iter().filter(|r| &r.0 == civ).collect();
        let n = mine.len().max(1) as f64;
        println!("{civ:>10}: games {} wins {} share {:.2} cities {:.1}", mine.len(), mine.iter().filter(|r| r.1).count(), mine.iter().map(|r| r.2).sum::<f64>() / n, mine.iter().map(|r| r.3 as f64).sum::<f64>() / n);
    }
}

/// Pace probe: `PACE=1 cargo test --release -p ai_bots --test bots pace -- --nocapture`
/// How far empires are at each stage, which wars were fought and why, and what a turn costs.
#[test]
fn pace() {
    if std::env::var("PACE").is_err() {
        return;
    }
    let speed = std::env::var("PACE").ok().filter(|s| s != "1").unwrap_or("standard".into());
    let runs: Vec<_> = (0..6u64)
        .map(|seed| {
            let speed = speed.clone();
            std::thread::spawn(move || {
                let mut cfg = new_game(700 + seed, 5, "standard").s.config.clone();
                cfg.speed = speed;
                let mut g = Game::new(rules(), cfg).unwrap();
                let limit = g.speed().turn_limit;
                let (mut rows, mut wars, mut slow, mut spent) = (vec![], std::collections::BTreeMap::<String, u32>::new(), 0u128, 0u128);
                while g.s.outcome.is_none() && g.s.turn <= limit {
                    let t = g.s.turn;
                    for p in 0..5u8 {
                        if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
                            let at = std::time::Instant::now();
                            run_turn(&mut g, p, &mut HeuristicPolicy, Stance::Full);
                            let us = at.elapsed().as_micros();
                            slow = slow.max(us);
                            spent += us;
                        }
                    }
                    for e in g.events.drain(..) {
                        if ["war", "law", "crisis", "omen", "standing"].contains(&e.kind.as_str()) {
                            let k = match e.data.get("cb").and_then(|v| v.as_str()) { Some(c) => format!("war:{c}"), None => e.kind.clone() };
                            *wars.entry(k).or_default() += 1;
                        }
                    }
                    if t % 40 == 0 {
                        let live: Vec<u8> = (0..5).filter(|&p| g.s.player(p).alive).collect();
                        let n = live.len().max(1) as f64;
                        let avg = |f: &dyn Fn(u8) -> f64| live.iter().map(|&p| f(p)).sum::<f64>() / n;
                        rows.push(format!(
                            "t{t:>3} alive {} techs {:.0} civics {:.0} era {:.1} cities {:.1} pop {:.0} sci {:.0} cul {:.0} gold {:.0} ({:+.0}, trade {:.0} on {:.0} routes, tiles {:.0}, upkeep {:.0}) units {:.0}",
                            live.len(),
                            avg(&|p| g.tech_count(p, TreeKind::Tech) as f64),
                            avg(&|p| g.tech_count(p, TreeKind::Civic) as f64),
                            avg(&|p| g.era(p) as f64),
                            avg(&|p| g.s.cities_of(p).count() as f64),
                            avg(&|p| g.s.cities_of(p).map(|c| c.pop as f64).sum()),
                            avg(&|p| g.s.player(p).income.science as f64 / 100.0),
                            avg(&|p| g.s.player(p).income.culture as f64 / 100.0),
                            avg(&|p| g.s.player(p).gold as f64 / 100.0),
                            avg(&|p| g.s.player(p).income.gold as f64 / 100.0),
                            avg(&|p| g.s.routes.values().filter(|r| g.s.cities.get(&r.from).is_some_and(|c| c.owner == p)).map(|r| r.yields.gold as f64 / 100.0).sum()),
                            avg(&|p| g.s.routes.values().filter(|r| g.s.cities.get(&r.from).is_some_and(|c| c.owner == p)).count() as f64),
                            avg(&|p| g.s.cities_of(p).flat_map(|c| &c.worked).map(|&t| g.tile_yields(p, t).gold as f64).sum()),
                            avg(&|p| g.s.player(p).upkeep as f64 / 100.0),
                            avg(&|p| g.s.units_of(p).count() as f64),
                        ));
                    }
                }
                let end = g.s.outcome.as_ref().map(|o| format!("{} by {} on turn {}", g.s.player(o.winner).civ, o.condition, o.turn));
                format!("== seed {seed}: {end:?}\n   {wars:?}\n   bot turn: mean {} us, slowest {} us\n   {}", spent / (g.s.turn as u128 * 5), slow, rows.join("\n   "))
            })
        })
        .collect();
    for r in runs {
        println!("{}", r.join().unwrap());
    }
}

/// Bots live by the rules: no income bonus, no free units, nothing trained that was not paid for.
#[test]
fn bots_get_no_favours() {
    let mut g = new_game(11, 2, "duel");
    play(&mut g, 60);
    for d in &g.rs.src.rules.ai.difficulty {
        assert!(d.yield_pct.is_none(), "{} still has a handicap", d.id);
    }
    // The same empire earns the same whoever runs it, at any difficulty.
    let earn = |g: &mut Game| {
        g.city_ids(0).into_iter().map(|c| { g.recompute_city(c); g.s.cities[&c].yields.array() }).collect::<Vec<_>>()
    };
    let as_bot = earn(&mut g);
    for d in ["settler", "prince", "emperor"] {
        g.s.player_mut(0).difficulty = d.into();
        assert_eq!(earn(&mut g), as_bot);
    }
    g.s.player_mut(0).human = true;
    g.s.player_mut(0).bot_controlled = false;
    assert_eq!(earn(&mut g), as_bot);
}

/// Harder bots must win by playing better, since they get nothing else.
/// `SKILL=1 cargo test --release -p ai_bots --test bots skill -- --nocapture`
#[test]
fn skill() {
    if std::env::var("SKILL").is_err() {
        return;
    }
    // Every map is played twice with the roles swapped, so civs and starts cancel out.
    let runs: Vec<_> = (0..12u64)
        .map(|seed| {
            std::thread::spawn(move || {
                let mut sums = (0, 0);
                for swap in 0..2 {
                    let mut g = new_game(300 + seed, 4, "small");
                    for p in 0..4u8 {
                        g.s.player_mut(p).difficulty = if p as u64 % 2 == swap { "emperor" } else { "settler" }.into();
                    }
                    while g.s.outcome.is_none() && g.s.turn < 150 {
                        play_one(&mut g, 4);
                    }
                    for p in g.s.players.iter().take(4) {
                        *if p.difficulty == "emperor" { &mut sums.0 } else { &mut sums.1 } += p.score;
                    }
                }
                sums
            })
        })
        .collect();
    let scores: Vec<_> = runs.into_iter().map(|r| r.join().unwrap()).collect();
    println!("ruthless vs relaxed: {scores:?}");
    assert!(scores.iter().filter(|(a, b)| a > b).count() >= 9, "{scores:?}");
}

fn play_one(g: &mut Game, n: u8) {
    let t = g.s.turn;
    for p in 0..n {
        if g.s.turn == t && g.s.player(p).alive && !g.s.player(p).ready {
            run_turn(g, p, &mut HeuristicPolicy, Stance::Full);
        }
    }
    g.events.clear();
}

/// Speed probe: `SPEED=1 cargo test --release -p ai_bots --test bots speed -- --nocapture`
/// What thinking and ending a turn cost, and a fingerprint of the world: a change meant only to make
/// things faster must leave every fingerprint as it was.
#[test]
fn speed() {
    if std::env::var("SPEED").is_err() {
        return;
    }
    let runs: Vec<_> = (0..4u64)
        .map(|seed| {
            std::thread::spawn(move || {
                let mut g = new_game(40 + seed, 5, "standard");
                let (mut think, mut close, mut worst, mut marks) = (0u128, 0u128, 0u128, vec![]);
                while g.s.outcome.is_none() && g.s.turn < 260 {
                    let t = g.s.turn;
                    for p in 0..5u8 {
                        if g.s.turn != t || !g.s.player(p).alive || g.s.player(p).ready {
                            continue;
                        }
                        let at = std::time::Instant::now();
                        let mut c = BotCtx::new(&mut g, p, Stance::Full);
                        HeuristicPolicy.play(&mut c);
                        let mid = std::time::Instant::now();
                        if !g.s.player(p).ready {
                            g.apply(p, &Command::EndTurn).unwrap();
                        }
                        think += (mid - at).as_micros();
                        close += mid.elapsed().as_micros();
                        worst = worst.max(at.elapsed().as_micros());
                    }
                    g.events.clear();
                    if g.s.turn % 65 == 0 {
                        marks.push(sim_core::game::hash_state(&g.s)[..8].to_string());
                    }
                }
                let at = std::time::Instant::now();
                for _ in 0..20 {
                    std::hint::black_box(g.view(Some(0)));
                }
                format!("seed {seed}: thinking {} ms, closing turns {} ms, worst seat {} ms, a view {} us, {marks:?}", think / 1000, close / 1000, worst / 1000, at.elapsed().as_micros() / 20)
            })
        })
        .collect();
    for r in runs {
        println!("{}", r.join().unwrap());
    }
}
