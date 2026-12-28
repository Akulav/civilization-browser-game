//! Victory conditions as a registry of trait objects. `victory.toml` picks a `kind` and its
//! parameters; adding a new kind is one impl plus one line in `registry()`.

use crate::game::*;
use crate::ruleset::*;
use crate::state::*;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::OnceLock;

#[derive(Clone, Debug, Serialize)]
pub struct Progress {
    /// 0..=100, for the UI.
    pub percent: i64,
    pub detail: String,
    pub met: bool,
}
impl Progress {
    fn ratio(have: i64, need: i64, detail: String) -> Self {
        Progress { percent: (have.max(0) * 100 / need.max(1)).min(100), detail, met: have >= need }
    }
}

pub trait VictoryCondition: Send + Sync {
    fn params(&self) -> &'static [&'static str] {
        &[]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress;
    /// Conditions decided only when the final turn ends.
    fn at_end_only(&self) -> bool {
        false
    }
}

struct ProjectSteps;
impl VictoryCondition for ProjectSteps {
    fn params(&self) -> &'static [&'static str] {
        &["steps"]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress {
        let (n, need) = (g.s.player(p).space_steps as i64, d.params["steps"]);
        Progress::ratio(n, need, format!("{n}/{need} stages complete"))
    }
}

struct CultureDominance;
impl VictoryCondition for CultureDominance {
    fn params(&self) -> &'static [&'static str] {
        &["minimum", "lead_pct"]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress {
        let mine = g.s.player(p).lifetime.culture / SCALE;
        let min = d.params["minimum"] * g.speed().cost_pct / 100;
        let rival = g.s.majors().filter(|o| o.id != p && !g.s.allied(o.id, p)).map(|o| o.lifetime.culture / SCALE).max().unwrap_or(0);
        let need = min.max(rival * d.params["lead_pct"] / 100);
        Progress::ratio(mine, need, format!("{mine}/{need} lifetime Culture"))
    }
}

struct Capitals;
impl VictoryCondition for Capitals {
    fn params(&self) -> &'static [&'static str] {
        &["pct"]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress {
        // A team conquers together.
        let ours = |o: PlayerId| o == p || g.s.allied(o, p);
        let all: Vec<&City> = g.s.cities.values().filter(|c| c.original_capital_of.is_some()).collect();
        let mine = all.iter().filter(|c| ours(c.owner)).count() as i64;
        let total = all.len() as i64;
        // `least`: a share alone would make a table of three a matter of one siege. Older rulesets have none.
        let need = ((total * d.params["pct"] + 99) / 100).max(d.params.get("least").copied().unwrap_or(0).min(total));
        // Needs at least one conquest, so a lone starting capital never counts.
        let conquered = all.iter().any(|c| ours(c.owner) && !c.original_capital_of.is_some_and(ours));
        let mut r = Progress::ratio(mine, need, format!("{mine}/{need} original capitals, {total} in the world"));
        r.met &= conquered && g.s.config.slots.len() > 1;
        r
    }
}

struct Economy;
impl VictoryCondition for Economy {
    fn params(&self) -> &'static [&'static str] {
        &["lifetime_gold", "treasury", "routes"]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress {
        let k = g.speed().cost_pct;
        let pl = g.s.player(p);
        let (life, tre) = (pl.lifetime.gold / SCALE, pl.gold / SCALE);
        let routes = g.s.routes.values().filter(|r| r.owner == p).count() as i64;
        let (nl, nt, nr) = (d.params["lifetime_gold"] * k / 100, d.params["treasury"] * k / 100, d.params["routes"]);
        let pct = [(life, nl), (tre, nt), (routes, nr)].map(|(h, n)| (h.max(0) * 100 / n.max(1)).min(100));
        Progress {
            percent: pct.iter().sum::<i64>() / 3,
            detail: format!("{life}/{nl} earned, {tre}/{nt} in treasury, {routes}/{nr} routes"),
            met: pct.iter().all(|p| *p >= 100),
        }
    }
}

struct DiplomaticPoints;
impl VictoryCondition for DiplomaticPoints {
    fn params(&self) -> &'static [&'static str] {
        &["points"]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress {
        let (n, need) = (g.s.player(p).diplo_points as i64, d.params["points"]);
        Progress::ratio(n, need, format!("{n}/{need} points"))
    }
}

struct Creed;
impl VictoryCondition for Creed {
    fn params(&self) -> &'static [&'static str] {
        &["pct", "min_turn"]
    }
    fn progress(&self, g: &Game, p: PlayerId, d: &VictoryDef) -> Progress {
        let pl = g.s.player(p);
        let total: i64 = g.s.cities.values().map(|c| c.pop as i64).sum();
        let faith: i64 = g.s.cities.values().filter(|c| pl.religion.is_some() && c.doctrine == pl.religion).map(|c| c.pop as i64).sum();
        // An ideology only counts for its strongest adherent.
        let bloc: Vec<&Player> = g.s.majors().filter(|o| pl.ideology.is_some() && o.ideology == pl.ideology).collect();
        let leads = bloc.iter().all(|o| o.id == p || (o.score, std::cmp::Reverse(o.id)) < (pl.score, std::cmp::Reverse(p)));
        let ideo: i64 = if leads && bloc.len() > 1 {
            g.s.cities.values().filter(|c| bloc.iter().any(|o| o.id == c.owner)).map(|c| c.pop as i64).sum()
        } else {
            0
        };
        let share = faith.max(ideo) * 100 / total.max(1);
        // Rulesets before these two lacked them: how far into the match it can happen, and whether a faith must win over every empire.
        let from = d.params.get("from_pct").map_or(d.params["min_turn"], |v| g.speed().turn_limit as i64 * v / 100);
        let doubters = if d.params.get("everywhere").is_some_and(|v| *v > 0) && faith >= ideo {
            g.s.majors()
                .filter(|o| o.id != p && o.alive)
                .filter(|o| {
                    let (mut all, mut ours) = (0, 0);
                    for c in g.s.cities_of(o.id) {
                        all += c.pop as i64;
                        ours += if c.doctrine == pl.religion { c.pop as i64 } else { 0 };
                    }
                    all > 0 && ours * 2 <= all
                })
                .count()
        } else {
            0
        };
        let mut r = Progress::ratio(share, d.params["pct"], match (doubters, (g.s.turn as i64) < from) {
            (_, true) => format!("{share}% of citizens (need {}%), and not before turn {from}", d.params["pct"]),
            (0, _) => format!("{share}% of citizens (need {}%)", d.params["pct"]),
            (n, _) => format!("{share}% of citizens (need {}%), {n} {} not won over", d.params["pct"], if n == 1 { "empire" } else { "empires" }),
        });
        if share >= d.params["pct"] && (doubters > 0 || (g.s.turn as i64) < from) {
            r.percent = r.percent.min(95);
        }
        r.met &= g.s.turn as i64 >= from && doubters == 0 && g.s.config.slots.len() > 1;
        r
    }
}

struct Score;
impl VictoryCondition for Score {
    fn progress(&self, g: &Game, p: PlayerId, _: &VictoryDef) -> Progress {
        let mine = g.s.player(p).score;
        let best = g.s.majors().map(|o| o.score).max().unwrap_or(0);
        Progress { percent: (mine * 100 / best.max(1)).min(100), detail: format!("{mine} points"), met: mine >= best }
    }
    fn at_end_only(&self) -> bool {
        true
    }
}

pub fn registry() -> &'static BTreeMap<&'static str, Box<dyn VictoryCondition>> {
    static R: OnceLock<BTreeMap<&'static str, Box<dyn VictoryCondition>>> = OnceLock::new();
    R.get_or_init(|| {
        let mut m: BTreeMap<&'static str, Box<dyn VictoryCondition>> = BTreeMap::new();
        m.insert("project_steps", Box::new(ProjectSteps));
        m.insert("culture_dominance", Box::new(CultureDominance));
        m.insert("capitals", Box::new(Capitals));
        m.insert("economy", Box::new(Economy));
        m.insert("diplomatic_points", Box::new(DiplomaticPoints));
        m.insert("creed", Box::new(Creed));
        m.insert("score", Box::new(Score));
        m
    })
}

impl Game {
    pub fn active_victories(&self) -> impl Iterator<Item = &VictoryDef> {
        self.rs.src.victory.condition.iter().filter(|v| v.enabled && !self.s.config.disabled_victories.contains(&v.id))
    }

    pub fn victory_progress(&self, p: PlayerId) -> Vec<(Id, Progress)> {
        self.active_victories().map(|v| (v.id.clone(), registry()[v.kind.as_str()].progress(self, p, v))).collect()
    }

    /// How near `p` is to one kind of victory, if it can be won in this match.
    pub fn victory_percent(&self, p: PlayerId, id: &str) -> Option<i64> {
        self.active_victories().find(|v| v.id == id).map(|v| registry()[v.kind.as_str()].progress(self, p, v).percent)
    }

    pub fn check_victory(&mut self) {
        let ids: Vec<PlayerId> = self.s.majors().map(|p| p.id).collect();
        for &p in &ids {
            let score = self.compute_score(p);
            let might = self.reckon_might(p);
            let pl = self.s.player_mut(p);
            (pl.score, pl.might) = (score, might);
        }
        if self.s.outcome.is_some() {
            return;
        }
        // Last one standing always wins, whatever is enabled.
        let rivals = |a: PlayerId| (0..self.s.config.slots.len() as PlayerId).any(|b| b != a && !self.s.allied(a, b));
        if ids.first().is_some_and(|&a| rivals(a) && ids.iter().all(|&b| a == b || self.s.allied(a, b))) {
            return self.finish(self.leader(&ids).unwrap(), "domination");
        }
        // Once every human civilization has fallen, the bots have nothing left to prove.
        let mut humans = self.s.players.iter().filter(|p| p.human && p.kind == PlayerKind::Major).peekable();
        if humans.peek().is_some() && humans.all(|p| !p.alive) {
            if let Some(p) = self.leader(&ids) {
                return self.finish(p, "unopposed");
            }
        }
        let last_turn = self.s.turn >= self.speed().turn_limit;
        let defs: Vec<VictoryDef> = self.active_victories().cloned().collect();
        for d in &defs {
            let h = &registry()[d.kind.as_str()];
            if h.at_end_only() {
                continue;
            }
            // Ties resolve by score, then seat order.
            let mut winners = vec![];
            for &p in &ids {
                let met = h.progress(self, p, d).met;
                let hold = self.s.player_mut(p).victory_hold.entry(d.id.clone()).or_default();
                *hold = if met { *hold + 1 } else { 0 };
                let held = *hold;
                if met && held == 1 && d.hold_turns > 1 {
                    let text = format!("{} is {} turns from a {} victory!", self.pname(p), d.hold_turns, d.name);
                    self.emit(Ev::new("victory_soon", text).by(p).everyone());
                }
                if met && held >= d.hold_turns.max(1) {
                    winners.push((self.s.player(p).score, std::cmp::Reverse(p)));
                }
            }
            if let Some((_, std::cmp::Reverse(p))) = winners.into_iter().max() {
                return self.finish(p, &d.id);
            }
        }
        if last_turn {
            if let Some(p) = self.leader(&ids) {
                let id = defs.iter().find(|d| registry()[d.kind.as_str()].at_end_only()).map_or("score".to_string(), |d| d.id.clone());
                self.finish(p, &id);
            }
        }
    }

    fn leader(&self, ids: &[PlayerId]) -> Option<PlayerId> {
        ids.iter().copied().max_by_key(|&p| (self.s.player(p).score, std::cmp::Reverse(p)))
    }

    fn finish(&mut self, p: PlayerId, condition: &str) {
        self.s.outcome = Some(Outcome { winner: p, condition: condition.into(), turn: self.s.turn });
        let name = self.rs.src.victory.condition.iter().find(|v| v.id == condition).map_or("Unopposed".to_string(), |v| v.name.clone());
        self.emit(Ev::new("victory", format!("{} achieves victory: {name}!", self.pname(p))).by(p).everyone().with("condition", condition));
    }
}
