//! Account achievements: data-driven, judged from authoritative events and state.

use crate::app::App;
use crate::util::*;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sim_core::ruleset::{Ruleset, TreeKind};
use sim_core::state::*;
use sim_core::{Event, Game};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    #[default]
    Match,
    Career,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tier {
    Bronze,
    Silver,
    Gold,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Figure {
    Cities,
    Pop,
    Techs,
    Civics,
    Wonders,
    Gold,
    Routes,
    Kills,
    Era,
    Missions,
    BestUnitLevel,
    Pacts,
    Suzerain,
    Resources,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Test {
    Event {
        event: String,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        equals: Option<Value>,
    },
    Stat {
        stat: Figure,
    },
    Win {
        #[serde(default)]
        condition: Option<String>,
        #[serde(default)]
        civ: Option<String>,
        #[serde(default)]
        difficulty: Option<String>,
        #[serde(default)]
        min_humans: usize,
        #[serde(default)]
        before_turn: Option<u32>,
        #[serde(default)]
        max_cities: Option<usize>,
        /// `civ`: count different civilizations rather than wins.
        #[serde(default)]
        distinct: Option<String>,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Achievement {
    pub id: String,
    pub name: String,
    pub desc: String,
    pub icon: String,
    pub tier: Tier,
    #[serde(default)]
    pub secret: bool,
    #[serde(default)]
    pub scope: Scope,
    #[serde(default = "one")]
    pub goal: i64,
    pub test: Test,
}
fn one() -> i64 {
    1
}

pub fn load(dir: &std::path::Path, rs: &Ruleset) -> Result<Vec<Achievement>, String> {
    #[derive(Deserialize)]
    struct File {
        achievement: Vec<Achievement>,
    }
    let p = dir.join("achievements.toml");
    let text = std::fs::read_to_string(&p).map_err(|e| format!("{}: {e}", p.display()))?;
    let list = toml::from_str::<File>(&text).map_err(|e| format!("{}: {e}", p.display()))?.achievement;
    let mut seen = BTreeSet::new();
    for a in &list {
        let err = |m: &str| Err(format!("achievement {}: {m}", a.id));
        if !seen.insert(&a.id) {
            return err("duplicate id");
        }
        if a.goal < 1 {
            return err("goal must be positive");
        }
        if let Test::Win { condition, civ, difficulty, .. } = &a.test {
            if condition.as_ref().is_some_and(|c| !rs.src.victory.condition.iter().any(|v| v.id == *c)) {
                return err("unknown victory condition");
            }
            if civ.as_ref().is_some_and(|c| !rs.src.civs.contains_key(c)) {
                return err("unknown civ");
            }
            if difficulty.as_ref().is_some_and(|c| !rs.rules().ai.difficulty.iter().any(|d| d.id == *c)) {
                return err("unknown difficulty");
            }
        }
    }
    Ok(list)
}

fn figure(g: &Game, p: PlayerId, f: Figure) -> i64 {
    let pl = g.s.player(p);
    match f {
        Figure::Cities => g.s.cities_of(p).count() as i64,
        Figure::Pop => g.s.cities_of(p).map(|c| c.pop as i64).max().unwrap_or(0),
        Figure::Techs => g.tech_count(p, TreeKind::Tech) as i64,
        Figure::Civics => g.tech_count(p, TreeKind::Civic) as i64,
        Figure::Wonders => pl.stats.wonders,
        Figure::Gold => pl.gold / SCALE,
        Figure::Routes => g.s.routes.values().filter(|r| r.owner == p).count() as i64,
        Figure::Kills => pl.stats.kills,
        Figure::Era => g.era(p) as i64,
        Figure::Missions => pl.stats.missions_done,
        Figure::BestUnitLevel => g.s.units_of(p).map(|u| u.level as i64).max().unwrap_or(0),
        Figure::Pacts => g.s.majors().filter(|o| o.id != p && g.has_agreement_tag(p, o.id, "defensive")).count() as i64,
        Figure::Suzerain => g.s.players.iter().filter(|o| o.minor.as_ref().is_some_and(|m| m.suzerain == Some(p))).count() as i64,
        Figure::Resources => g.rs.src.terrain.resource.iter().filter(|r| g.resource_ledger(p, &r.id).0 > 0).count() as i64,
    }
}

/// What one batch of play means for one person. `turned` limits state checks to turn ends.
pub fn judge(app: &App, user: i64, match_id: &str, g: &Game, p: PlayerId, events: &[Event], turned: bool) -> rusqlite::Result<()> {
    let mut steps: Vec<(&Achievement, String, i64, bool)> = vec![];
    for a in &app.achievements {
        match &a.test {
            Test::Event { event, data, equals } => {
                let n = events
                    .iter()
                    .filter(|e| e.kind == *event && e.actor == Some(p))
                    .filter(|e| data.as_ref().is_none_or(|d| e.data.get(d) == equals.as_ref()))
                    .count() as i64;
                if n > 0 {
                    steps.push((a, match_id.to_string(), n, true));
                }
            }
            Test::Stat { stat } if turned => {
                // Progress is kept per match; a career goal sums each match's own best.
                let v = figure(g, p, *stat);
                if v > 0 {
                    steps.push((a, match_id.to_string(), v, false));
                }
            }
            _ => {}
        }
    }
    record(app, user, match_id, steps)
}

/// Wins are judged once, when the result is recorded.
pub fn judge_win(app: &App, user: i64, seat: u8, match_id: &str, g: &Game, humans: usize) -> rusqlite::Result<()> {
    let Some(o) = &g.s.outcome else { return Ok(()) };
    let me = g.s.player(seat);
    let mut steps = vec![];
    for a in &app.achievements {
        let Test::Win { condition, civ, difficulty, min_humans, before_turn, max_cities, distinct } = &a.test else { continue };
        let ok = condition.as_ref().is_none_or(|c| *c == o.condition)
            && civ.as_ref().is_none_or(|c| *c == me.civ)
            && difficulty.as_ref().is_none_or(|d| g.s.config.slots.iter().any(|s| !s.human && s.difficulty == *d))
            && humans >= *min_humans
            && before_turn.is_none_or(|t| o.turn < t)
            && max_cities.is_none_or(|n| g.s.cities_of(seat).count() <= n);
        if ok {
            // Distinct wins store one row per value; plain career wins one row per match.
            let key = if distinct.as_deref() == Some("civ") { me.civ.clone() } else { match_id.to_string() };
            steps.push((a, key, 1, false));
        }
    }
    record(app, user, match_id, steps)
}

fn record(app: &App, user: i64, match_id: &str, steps: Vec<(&Achievement, String, i64, bool)>) -> rusqlite::Result<()> {
    if steps.is_empty() {
        return Ok(());
    }
    let mut won = vec![];
    {
        let mut db = app.db.lock();
        let tx = db.transaction()?;
        for (a, key, n, add) in steps {
            let have = tx.query_row("SELECT 1 FROM achievements WHERE user_id=?1 AND id=?2", params![user, a.id], |_| Ok(())).is_ok();
            if have {
                continue;
            }
            tx.execute(
                "INSERT INTO achievement_progress VALUES (?1,?2,?3,?4) ON CONFLICT DO UPDATE SET value = CASE WHEN ?5 THEN value+?4 ELSE MAX(value,?4) END",
                params![user, a.id, key, n, add],
            )?;
            if progress(&tx, user, a)? >= a.goal {
                tx.execute("INSERT OR IGNORE INTO achievements VALUES (?1,?2,?3,?4)", params![user, a.id, match_id, now_ms()])?;
                won.push(a);
            }
        }
        tx.commit()?;
    }
    for a in won {
        app.push(user, &json!({"t": "achievement", "achievement": a}));
    }
    Ok(())
}

fn progress(db: &rusqlite::Connection, user: i64, a: &Achievement) -> rusqlite::Result<i64> {
    let f = if a.scope == Scope::Career { "SUM" } else { "MAX" };
    db.query_row(&format!("SELECT COALESCE({f}(value),0) FROM achievement_progress WHERE user_id=?1 AND id=?2"), params![user, a.id], |r| r.get(0))
}

/// Undo everything a match granted, when its audit fails.
pub fn revoke(app: &App, match_id: &str) -> rusqlite::Result<()> {
    let db = app.db.lock();
    db.execute("DELETE FROM achievements WHERE match_id=?1", [match_id])?;
    db.execute("DELETE FROM achievement_progress WHERE scope_key=?1", [match_id])?;
    Ok(())
}

/// The trophy cabinet of `user`, as seen by themself (`own`) or by a visitor.
pub fn cabinet(app: &App, user: i64, own: bool) -> ApiResult<Value> {
    let db = app.db.lock();
    let players: i64 = db.query_row("SELECT COUNT(DISTINCT user_id) FROM match_players WHERE user_id IS NOT NULL", [], |r| r.get(0))?;
    let mut out = vec![];
    for a in &app.achievements {
        let earned: Option<i64> = db.query_row("SELECT earned_ms FROM achievements WHERE user_id=?1 AND id=?2", params![user, a.id], |r| r.get(0)).ok();
        let holders: i64 = db.query_row("SELECT COUNT(*) FROM achievements WHERE id=?1", [&a.id], |r| r.get(0))?;
        let hidden = a.secret && earned.is_none();
        let have = if own { progress(&db, user, a)?.min(a.goal) } else { 0 };
        out.push(json!({
            "id": a.id, "tier": a.tier, "secret": a.secret, "goal": a.goal, "earned": earned, "progress": if hidden { 0 } else { have },
            "name": if hidden { "Secret" } else { a.name.as_str() }, "desc": if hidden { "Keep playing." } else { a.desc.as_str() },
            "icon": if hidden { "question" } else { a.icon.as_str() }, "share": holders * 100 / players.max(1),
        }));
    }
    Ok(json!(out))
}
