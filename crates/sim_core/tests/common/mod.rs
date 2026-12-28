#![allow(dead_code)]
use sim_core::ruleset::*;
use sim_core::state::*;
use sim_core::*;
use std::sync::{Arc, OnceLock};

pub fn data_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data")
}
pub fn rules() -> Arc<Ruleset> {
    static R: OnceLock<Arc<Ruleset>> = OnceLock::new();
    R.get_or_init(|| Arc::new(Ruleset::load_dir(&data_dir()).unwrap_or_else(|e| panic!("{e}")))).clone()
}
pub const CIVS: [&str; 5] = ["england", "abbasids", "armenia", "rome", "venice"];

pub fn config(seed: u64, n: usize, size: &str) -> MatchConfig {
    MatchConfig {
        seed, map_type: Default::default(),
        map_size: size.into(),
        speed: "standard".into(),
        slots: (0..n).map(|i| SlotConfig { name: format!("P{i}"), civ: CIVS[i % 5].into(), human: true, difficulty: "prince".into(), team: None }).collect(),
        disabled_victories: Default::default(),
        disasters: false,
        religions: true,
        minors: false,
        stronghold: "never".into(),
    }
}
pub fn game(n: usize) -> Game {
    Game::new(rules(), config(7, n, if n > 2 { "small" } else { "duel" })).unwrap()
}

/// A hand-made arena: all flat grassland, everything explored, no starting units.
pub fn arena(n: usize) -> Game {
    let mut g = game(n);
    for t in &mut g.s.tiles {
        *t = Tile { terrain: 2, ..Default::default() };
    }
    g.s.units.clear();
    let len = g.s.grid.len() as u32;
    for p in 0..n {
        for t in 0..len {
            g.s.players[p].explored.set(t);
        }
        for q in 0..n {
            if p != q {
                g.s.players[p].met.insert(q as u8);
            }
        }
    }
    // Spring of the second year: mild weather, no penalties to sight or movement.
    g.s.turn = 70;
    // A settler tucked away near the pole keeps cityless players in the game.
    for p in 0..n {
        put(&mut g, p as u8, "settler", 3 * p as i32, 0);
    }
    g
}
pub fn at(g: &Game, col: i32, row: i32) -> u32 {
    (row * g.s.grid.w + col.rem_euclid(g.s.grid.w)) as u32
}
pub fn put(g: &mut Game, p: PlayerId, kind: &str, col: i32, row: i32) -> UnitId {
    let t = at(g, col, row);
    let id = g.spawn_unit(p, kind, t).expect("spawn");
    assert_eq!(g.s.units[&id].tile, t, "spawned elsewhere");
    g.refresh_vision(p);
    id
}
pub fn city(g: &mut Game, p: PlayerId, col: i32, row: i32) -> CityId {
    let t = at(g, col, row);
    g.found_city_at(p, t)
}
/// War without the ceremony, for combat tests.
pub fn force_war(g: &mut Game, a: PlayerId, b: PlayerId) {
    let turn = g.s.turn;
    g.s.relation_mut(a, b).war = Some(War { since: turn, aggressor: a, casus_belli: "surprise".into() });
}
pub fn grant(g: &mut Game, p: PlayerId, k: TreeKind, base: &str) {
    let civ = g.s.player(p).civ.clone();
    let id = g.rs.tree(&civ, k).by_base(base).unwrap().id.clone();
    g.learn(p, k, &id);
}
pub fn end_all(g: &mut Game) {
    let t = g.s.turn;
    for _ in 0..50 {
        for p in 0..g.s.config.slots.len() as u8 {
            if g.s.turn == t && !g.s.player(p).ready && g.s.player(p).phase != TurnPhase::WarWaiting {
                g.apply(p, &Command::EndTurn).unwrap();
            }
        }
        if g.s.turn != t || g.s.outcome.is_some() {
            return;
        }
    }
    panic!("turn never ended");
}
