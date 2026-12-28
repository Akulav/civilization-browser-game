//! Anti-cheat beyond "the server decides everything".
//!
//! Prevention lives in the simulation (fog redaction, knowledge-only planning, unguessable
//! ids) and in lobbies (secret seeds). This module is detection and consequence:
//!  * live signals become flags with a weight; enough recent weight makes an account suspect;
//!  * every finished match is re-simulated from its signed commands before it counts;
//! There are no ranks here, so the stake is honest wins and achievements between friends.
//! Flags never punish by themselves mid-match, and they are visible to admins only.

use crate::app::App;
use crate::auth::User;
use crate::util::*;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug)]
pub enum Signal {
    /// A command our client cannot produce (system orders, reserved keys).
    ForgedCommand,
    /// Repeatedly naming units or cities the player has no way to know.
    Probing,
    /// Sustained command rate no hand can manage.
    Automation,
    /// A deal between people that hands over a fortune for nothing.
    LopsidedDeal,
    /// Reported by another player in the match.
    Reported,
}
impl Signal {
    fn id(self) -> (&'static str, i64) {
        match self {
            Signal::ForgedCommand => ("forged_command", 60),
            Signal::Probing => ("probing", 35),
            Signal::Automation => ("automation", 40),
            Signal::LopsidedDeal => ("lopsided_deal", 20),
            Signal::Reported => ("reported", 15),
        }
    }
}
const SUSPECT: i64 = 100;
const MEMORY_MS: i64 = 30 * 24 * 3600 * 1000;

pub fn flag(app: &App, user: i64, match_id: &str, s: Signal, detail: &str) {
    let (kind, weight) = s.id();
    let r = app.db.lock().execute(
        "INSERT INTO integrity_flags VALUES (?1,?2,?3,?4,1,?5,?6,?6) ON CONFLICT DO UPDATE SET count=count+1, last_ms=?6, detail=?5",
        params![user, match_id, kind, weight, detail, now_ms()],
    );
    if let Err(e) = r {
        eprintln!("integrity: {e}");
    }
}

/// Recent weight of evidence. Repeats inside one match count at most three times.
pub fn suspicion(app: &App, user: i64) -> i64 {
    app.db
        .lock()
        .query_row("SELECT COALESCE(SUM(weight*MIN(count,3)),0) FROM integrity_flags WHERE user_id=?1 AND last_ms>?2", params![user, now_ms() - MEMORY_MS], |r| r.get(0))
        .unwrap_or(0)
}
pub fn suspect(app: &App, user: i64) -> bool {
    suspicion(app, user) >= SUSPECT
}

/// Per-seat live watcher.
#[derive(Default)]
pub struct Watch {
    pace: VecDeque<Instant>,
    beat: VecDeque<Duration>,
    last: Option<Instant>,
    probes: u32,
}
impl Watch {
    const BURST: usize = 50;
    /// Call for every command that arrives; true when the pace is not human.
    pub fn too_fast(&mut self) -> bool {
        self.pace.push_back(Instant::now());
        if self.pace.len() < Self::BURST {
            return false;
        }
        let fast = self.pace.front().unwrap().elapsed() < Duration::from_secs(5);
        if fast {
            self.pace.clear();
        } else {
            self.pace.pop_front();
        }
        fast
    }
    /// Call for every command too; true when orders tick like a clock. Hands wander by tens of
    /// milliseconds, scripts with a fixed pause between orders do not.
    pub fn metronome(&mut self) -> bool {
        let now = Instant::now();
        let gap = self.last.replace(now).map(|t| now - t);
        gap.is_some_and(|g| self.even(g))
    }
    fn even(&mut self, gap: Duration) -> bool {
        const RUN: usize = 30;
        // Orders the client sends in one go (queues, groups) say nothing, and neither does a long think.
        if gap < Duration::from_millis(40) || gap > Duration::from_secs(20) {
            return false;
        }
        self.beat.push_back(gap);
        if self.beat.len() < RUN {
            return false;
        }
        let ms: Vec<f64> = self.beat.iter().map(|g| g.as_secs_f64() * 1000.0).collect();
        let mean = ms.iter().sum::<f64>() / RUN as f64;
        let spread = (ms.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / RUN as f64).sqrt();
        self.beat.pop_front();
        let robotic = spread < 8.0 + mean * 0.01;
        if robotic {
            self.beat.clear();
        }
        robotic
    }
    /// Call for every rejection; honest clients hit these only in rare races.
    pub fn probing(&mut self, error: &str) -> bool {
        if error.contains("not your unit") || error.contains("not your city") || error.contains("do not know where") || error.contains("have not met") {
            self.probes += 1;
        }
        self.probes > 0 && self.probes % 15 == 0
    }
}

/// Audits a finished match and only then lets it count.
pub async fn conclude(app: Arc<App>, id: String) {
    let _permit = app.heavy.acquire().await.unwrap();
    let (a, mid) = (app.clone(), id.clone());
    let done = tokio::task::spawn_blocking(move || -> Result<(), String> {
        let audit = crate::replays::audit(&a, &mid).map_err(|e| e.1)?;
        let ok = audit["ok"] == true;
        let db_err = |e: rusqlite::Error| e.to_string();
        if !ok {
            eprintln!("match {mid}: audit failed: {audit}");
            crate::achievements::revoke(&a, &mid).map_err(db_err)?;
        }
        for u in settle(&a, &mid, ok).map_err(db_err)? {
            a.push(u, &json!({"t": "result", "match": mid, "audited": ok}));
        }
        Ok(())
    })
    .await;
    if let Ok(Err(e)) = done {
        eprintln!("match {id}: could not conclude: {e}");
    }
}

/// Books the match into everyone's record. A win only counts once the audit has passed.
fn settle(app: &App, id: &str, ok: bool) -> rusqlite::Result<Vec<i64>> {
    let mut db = app.db.lock();
    let tx = db.transaction()?;
    if tx.execute("UPDATE matches SET audit=?2 WHERE id=?1 AND audit IS NULL", params![id, if ok { "ok" } else { "failed" }])? == 0 {
        return Ok(vec![]);
    }
    let people: Vec<i64> = {
        let mut q = tx.prepare("SELECT user_id FROM match_players WHERE match_id=?1 AND user_id IS NOT NULL")?;
        let r = q.query_map([id], |r| r.get(0))?.collect::<Result<_, _>>()?;
        r
    };
    tx.execute(
        "UPDATE users SET games=games+1, wins=wins+(SELECT ?2 AND placement=1 FROM match_players WHERE match_id=?1 AND user_id=users.id)
         WHERE id IN (SELECT user_id FROM match_players WHERE match_id=?1)",
        params![id, ok],
    )?;
    tx.commit()?;
    Ok(people)
}

/// Matches that finished but were never audited (the server stopped in between).
pub fn backlog(app: &App) -> Vec<String> {
    let db = app.db.lock();
    let mut q = db.prepare("SELECT id FROM matches WHERE status='finished' AND audit IS NULL").unwrap();
    let r = q.query_map([], |r| r.get(0)).unwrap().flatten().collect();
    r
}

pub fn report(app: &App, me: &User, id: &str, seat: u8, reason: &str) -> ApiResult<Value> {
    crate::replays::access(app, me.id, id)?;
    let them: Option<i64> = app
        .db
        .lock()
        .query_row("SELECT user_id FROM match_players WHERE match_id=?1 AND seat=?2", params![id, seat], |r| r.get(0))
        .map_err(|_| not_found("No such seat."))?;
    let them = them.filter(|&t| t != me.id).ok_or(bad("Only other people can be reported."))?;
    let reason: String = reason.trim().chars().filter(|c| !c.is_control()).take(300).collect();
    let n = app.db.lock().execute("INSERT OR IGNORE INTO reports VALUES (?1,?2,?3,?4,?5)", params![id, me.id, them, reason, now_ms()])?;
    if n > 0 {
        flag(app, them, id, Signal::Reported, &reason);
    }
    Ok(json!({}))
}

/// Admin overview: accounts by weight of evidence, with the evidence.
pub fn overview(app: &App, me: &User) -> ApiResult<Value> {
    if !app.cfg.admins.iter().any(|a| a.eq_ignore_ascii_case(&me.name)) {
        return Err(not_found("No such endpoint."));
    }
    let db = app.db.lock();
    let mut q = db.prepare(
        "SELECT u.name,f.match_id,f.kind,f.weight,f.count,f.detail,f.last_ms FROM integrity_flags f JOIN users u ON u.id=f.user_id WHERE f.last_ms>?1
         ORDER BY (SELECT SUM(weight*MIN(count,3)) FROM integrity_flags x WHERE x.user_id=f.user_id) DESC, u.name, f.last_ms DESC LIMIT 500",
    )?;
    let v: Vec<Value> = q
        .query_map([now_ms() - MEMORY_MS], |r| {
            Ok(json!({"name": r.get::<_, String>(0)?, "match": r.get::<_, String>(1)?, "kind": r.get::<_, String>(2)?, "weight": r.get::<_, i64>(3)?,
                "count": r.get::<_, i64>(4)?, "detail": r.get::<_, String>(5)?, "when": r.get::<_, i64>(6)?}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(json!(v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clockwork_is_told_from_hands() {
        let ms = Duration::from_millis;
        let mut script = Watch::default();
        assert!((0..40).any(|i| script.even(ms(500 + i % 5))));
        let mut hand = Watch::default();
        assert!(!(0..200u64).any(|i| hand.even(ms(350 + i * 7919 % 400))));
        // A burst from the client itself is not evidence.
        let mut burst = Watch::default();
        assert!(!(0..200).any(|_| burst.even(ms(3))));
    }
}
