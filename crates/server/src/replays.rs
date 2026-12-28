//! Match history, saves, exports, replay scrubbing and audits.

use crate::app::App;
use crate::auth::User;
use crate::matches::{self, Msg};
use crate::util::*;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sim_core::state::{GameState, PlayerId};
use sim_core::Game;
use std::sync::Arc;
use tokio::sync::oneshot;

pub struct Access {
    pub seat: PlayerId,
    pub host: bool,
    pub finished: bool,
    /// Only one person ever sat at this table, so there is nobody to spy on but bots.
    pub solo: bool,
    pub ruleset: String,
}

pub fn access(app: &App, me: i64, id: &str) -> ApiResult<Access> {
    let db = app.db.lock();
    db.query_row(
        "SELECT p.seat, m.host_id=?2, m.status='finished', (SELECT COUNT(*) FROM match_players x WHERE x.match_id=m.id AND x.user_id IS NOT NULL)=1, m.ruleset_hash
         FROM matches m JOIN match_players p ON p.match_id=m.id AND p.user_id=?2 WHERE m.id=?1",
        params![id, me],
        |r| Ok(Access { seat: r.get(0)?, host: r.get(1)?, finished: r.get(2)?, solo: r.get(3)?, ruleset: r.get(4)? }),
    )
    .optional()?
    .ok_or(not_found("No such match."))
}

pub fn my_matches(app: &App, me: i64) -> ApiResult<Value> {
    let db = app.db.lock();
    let mut q = db.prepare_cached(
        "SELECT m.id,m.name,m.status,m.turn,m.updated_ms,m.victory,m.winner_seat,p.seat,m.origin FROM matches m JOIN match_players p ON p.match_id=m.id AND p.user_id=?1
         ORDER BY m.status='finished', m.updated_ms DESC LIMIT 60",
    )?;
    let mut list: Vec<Value> = q
        .query_map([me], |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "status": r.get::<_, String>(2)?, "turn": r.get::<_, i64>(3)?, "updated": r.get::<_, i64>(4)?,
                "victory": r.get::<_, Option<String>>(5)?, "winner": r.get::<_, Option<i64>>(6)?, "seat": r.get::<_, i64>(7)?, "origin": r.get::<_, Option<String>>(8)?}))
        })?
        .collect::<Result<_, _>>()?;
    let mut q = db.prepare_cached("SELECT name,civ,user_id IS NOT NULL FROM match_players WHERE match_id=?1 ORDER BY seat")?;
    for m in &mut list {
        let players: Vec<Value> = q
            .query_map([m["id"].as_str().unwrap()], |r| Ok(json!({"name": r.get::<_, String>(0)?, "civ": r.get::<_, String>(1)?, "human": r.get::<_, bool>(2)?})))?
            .collect::<Result<_, _>>()?;
        m["players"] = json!(players);
    }
    Ok(json!(list))
}

fn pov_allowed(a: &Access, pov: Option<PlayerId>) -> ApiResult<()> {
    if a.finished || pov == Some(a.seat) {
        Ok(())
    } else {
        Err(forbidden("Other viewpoints open once the match is over."))
    }
}

/// Everything the scrubber needs to draw its track.
pub fn timeline(app: &App, me: i64, id: &str) -> ApiResult<Value> {
    let a = access(app, me, id)?;
    let frames: Vec<Value> = app.db.frame_index(id)?.into_iter().map(|f| {
            // Hashes and command counts would hint at hidden activity while the match runs.
            let open = a.finished || a.solo;
            json!({"idx": f.idx, "turn": f.turn, "hash": open.then_some(f.hash), "commands": open.then_some(f.cmd_seq)})
        }).collect();
    let db = app.db.lock();
    let mut q = db.prepare_cached("SELECT name,civ,user_id IS NOT NULL,score,placement FROM match_players WHERE match_id=?1 ORDER BY seat")?;
    let players: Vec<Value> = q
        .query_map([id], |r| Ok(json!({"name": r.get::<_, String>(0)?, "civ": r.get::<_, String>(1)?, "human": r.get::<_, bool>(2)?, "score": r.get::<_, i64>(3)?, "placement": r.get::<_, Option<i64>>(4)?})))?
        .collect::<Result<_, _>>()?;
    // Milestones for the track, redacted like any other event.
    let mut q = db.prepare_cached(
        "SELECT turn,event,seen_by FROM turn_events WHERE match_id=?1 AND kind IN ('war','peace','city_captured','wonder','founded','eliminated','victory','era','religion','disaster','flip','revolt') ORDER BY turn,seq",
    )?;
    let marks: Vec<Value> = q
        .query_map([id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, u32>(2)?)))?
        .flatten()
        .filter(|(_, _, seen)| a.finished || seen >> a.seat & 1 == 1)
        .filter_map(|(turn, e, _)| {
            let v = serde_json::from_str::<sim_core::Event>(&e).ok()?.redacted((!a.finished).then_some(a.seat))?;
            Some(json!({"turn": turn, "kind": v["kind"], "text": v["text"], "actor": v["actor"], "tile": v["tile"]}))
        })
        .collect();
    let (name, status): (String, String) = db.query_row("SELECT name,status FROM matches WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(json!({"id": id, "name": name, "status": status, "seat": a.seat, "finished": a.finished, "ruleset": a.ruleset, "frames": frames, "players": players, "marks": marks}))
}

/// One frame of the replay from a chosen viewpoint, plus the events that led out of it.
pub async fn frame(app: &Arc<App>, me: i64, id: &str, idx: u32, pov: Option<PlayerId>) -> ApiResult<Value> {
    let a = access(app, me, id)?;
    pov_allowed(&a, pov)?;
    let rs = app.ruleset_by_hash(&a.ruleset).map_err(bad)?;
    let _permit = app.heavy.acquire().await.unwrap();
    let (app, id) = (app.clone(), id.to_string());
    tokio::task::spawn_blocking(move || {
        let info = app.db.frame_index(&id)?.into_iter().find(|f| f.idx == idx).ok_or(not_found("No such frame."))?;
        let (s, stored) = app.db.state_at(&id, idx).map_err(bad)?;
        if pov.is_some_and(|p| p as usize >= s.config.slots.len()) {
            return Err(bad("No such viewpoint."));
        }
        let g = Game::resume(rs, s);
        let (hash, verified) = (&info.hash, sim_core::replay::genuine(&g.s, &stored, &info.hash));
        let events = app.db.events(&id, info.turn, pov)?;
        let shown = (a.finished || a.solo).then_some(hash);
        Ok(json!({"idx": idx, "turn": info.turn, "hash": shown, "verified": verified, "view": g.view(pov), "events": events}))
    })
    .await
    .unwrap()
}

/// On-demand audit for participants.
pub async fn verify(app: &Arc<App>, me: i64, id: &str) -> ApiResult<Value> {
    let a = access(app, me, id)?;
    if !(a.finished || a.solo) {
        // Even the number of commands says how busy the others are.
        return Err(forbidden("The audit opens once the match is over."));
    }
    let _permit = app.heavy.acquire().await.unwrap();
    let (app, id) = (app.clone(), id.to_string());
    tokio::task::spawn_blocking(move || audit(&app, &id)).await.unwrap()
}

/// Re-simulates the match from its signed commands and compares every stored state hash.
pub fn audit(app: &App, id: &str) -> ApiResult<Value> {
        let (hash, engine): (String, String) = app.db.lock().query_row("SELECT ruleset_hash,engine FROM matches WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let rs = app.ruleset_by_hash(&hash).map_err(bad)?;
        let frames = app.db.frame_index(id)?;
        let commands = app.db.commands(id, 0)?;
        let forged = commands.iter().filter(|e| !app.signature_ok(e)).count();
        let replayable = engine == sim_core::ruleset::ENGINE;
        if !replayable {
            // The rules of motion changed since. Orders would lead elsewhere through no fault of
            // the players, so check what does not depend on them: signatures and stored states.
            let mut mismatches: Vec<Value> = vec![];
            let last = frames.last().map_or(0, |f| f.idx);
            for f in frames.iter().filter(|f| f.idx % 8 == 0 || f.idx == last) {
                let (s, stored) = app.db.state_at(id, f.idx).map_err(bad)?;
                if !sim_core::replay::genuine(&s, &stored, &f.hash) {
                    mismatches.push(json!({"turn": f.turn, "why": "stored state"}));
                }
            }
            return Ok(json!({"ok": mismatches.is_empty() && forged == 0, "replayed": false, "commands": commands.len(), "frames": frames.len(), "bad_signatures": forged, "mismatches": mismatches}));
        }
        let (start, _) = app.db.state_at(id, 0).map_err(bad)?;
        let mut g = Game::resume(rs.clone(), start);
        let mut mismatches: Vec<Value> = vec![];
        // A fresh match must also match what its config generates.
        let origin: Option<String> = app.db.lock().query_row("SELECT origin FROM matches WHERE id=?1", [id], |r| r.get(0))?;
        if origin.is_none() && Game::new(rs, g.s.config.clone()).map(|x| x.state_hash()).ok() != Some(g.state_hash()) {
            mismatches.push(json!({"turn": 1, "why": "world generation"}));
        }
        let mut next = commands.iter().peekable();
        for f in &frames {
            while let Some(e) = next.next_if(|e| e.seq < f.cmd_seq) {
                if e.turn != g.s.turn {
                    mismatches.push(json!({"turn": e.turn, "why": format!("command {} logged out of turn", e.seq)}));
                }
                if let Err(m) = g.apply(e.player_id, &e.command) {
                    mismatches.push(json!({"turn": e.turn, "why": format!("command {}: {m}", e.seq)}));
                }
                g.events.clear();
            }
            if g.state_hash() != f.hash {
                mismatches.push(json!({"turn": f.turn, "why": "state hash"}));
            }
            if mismatches.len() > 20 {
                break;
            }
        }
        Ok(json!({"ok": mismatches.is_empty() && forged == 0, "replayed": true, "commands": commands.len(), "frames": frames.len(), "bad_signatures": forged, "mismatches": mismatches}))
}

/// The bot audit log: every automated decision, with its reason. During play you see what
/// was done in your own name; afterwards, everything.
pub fn bot_log(app: &App, me: i64, id: &str) -> ApiResult<Value> {
    let a = access(app, me, id)?;
    let db = app.db.lock();
    let mut q = db.prepare_cached(
        "SELECT b.turn,b.player_id,b.stance,b.reason,c.command FROM bot_actions b JOIN command_envelopes c ON c.match_id=b.match_id AND c.seq=b.seq
         WHERE b.match_id=?1 AND (?2 OR b.player_id=?3) ORDER BY b.seq DESC LIMIT 500",
    )?;
    let v: Vec<Value> = q
        .query_map(params![id, a.finished, a.seat], |r| {
            let c: String = r.get(4)?;
            Ok(json!({"turn": r.get::<_, i64>(0)?, "seat": r.get::<_, i64>(1)?, "stance": r.get::<_, String>(2)?, "reason": r.get::<_, String>(3)?,
                "command": serde_json::from_str::<Value>(&c).unwrap_or(Value::Null)}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(json!(v))
}

// ---------- saves and exports ----------

pub fn saves(app: &App, me: i64, id: &str) -> ApiResult<Value> {
    let a = access(app, me, id)?;
    let open = a.finished || a.solo;
    let db = app.db.lock();
    let mut q = db.prepare_cached("SELECT s.id,s.name,s.turn,s.created_ms,s.state_hash,s.user_id IS NULL,u.name FROM saves s LEFT JOIN users u ON u.id=s.user_id WHERE s.match_id=?1 ORDER BY s.id DESC")?;
    let v: Vec<Value> = q
        .query_map([id], |r| {
            Ok(json!({"id": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)?, "turn": r.get::<_, i64>(2)?, "created": r.get::<_, i64>(3)?, "hash": Some(r.get::<_, String>(4)?).filter(|_| open),
                "auto": r.get::<_, bool>(5)?, "by": r.get::<_, Option<String>>(6)?}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(json!(v))
}

pub async fn save(app: &Arc<App>, me: i64, id: &str, name: &str) -> ApiResult<Value> {
    access(app, me, id)?;
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(40).collect();
    let (reply, got) = oneshot::channel();
    matches::handle(app, id).await?.send(Msg::Save { user: me, name: if name.is_empty() { "Quick save".into() } else { name }, reply }).await;
    let sid = got.await.map_err(|_| bad("The match is restarting, try again."))??;
    Ok(json!({"id": sid}))
}

/// Host only: branches a new, unrated match off a save, with everyone in their old seats.
pub fn restore(app: &Arc<App>, me: &User, save: i64) -> ApiResult<Value> {
    let (mid, turn, hash, data): (String, u32, String, Vec<u8>) = app
        .db
        .lock()
        .query_row("SELECT match_id,turn,state_hash,data FROM saves WHERE id=?1", [save], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .optional()?
        .ok_or(not_found("No such save."))?;
    if !access(app, me.id, &mid)?.host {
        return Err(forbidden("Only the host can restore a save."));
    }
    let data = gunzip(&data).map_err(bad)?;
    let mut state: GameState = serde_json::from_slice(&data).map_err(|e| bad(e.to_string()))?;
    if sim_core::game::hash_bytes(&data) != hash {
        return Err(bad("This save failed its hash check."));
    }
    let (name, opts): (String, String) = app.db.lock().query_row("SELECT name,options FROM matches WHERE id=?1", [&mid], |r| Ok((r.get(0)?, r.get(1)?)))?;
    let users: Vec<Option<i64>> = {
        let db = app.db.lock();
        let mut q = db.prepare("SELECT user_id FROM match_players WHERE match_id=?1 ORDER BY seat")?;
        let r = q.query_map([&mid], |r| r.get(0))?.collect::<Result<_, _>>()?;
        r
    };
    // People start the branch in charge of their own seats.
    for (p, u) in state.players.iter_mut().zip(&users) {
        p.bot_controlled = u.is_none();
    }
    let new = matches::fork(app, &format!("{name} (turn {turn})"), me.id, state, users.clone(), serde_json::from_str(&opts).unwrap_or_default(), format!("{mid}:{turn}"))?;
    for u in users.into_iter().flatten() {
        app.push(u, &json!({"t": "match_started", "match": new}));
    }
    Ok(json!({"match": new}))
}

/// `player`: the caller's own redacted view. `archive`: full state, config, commands and
/// ruleset, allowed only when it cannot reveal anyone's secrets.
pub async fn export(app: &Arc<App>, me: i64, id: &str, kind: &str) -> ApiResult<Value> {
    let a = access(app, me, id)?;
    let (reply, got) = oneshot::channel();
    matches::handle(app, id).await?.send(Msg::State { reply }).await;
    let state = *got.await.map_err(|_| bad("The match is restarting, try again."))?;
    let rs = app.ruleset_by_hash(&a.ruleset).map_err(bad)?;
    match kind {
        "player" => {
            let g = Game::resume(rs, state);
            Ok(json!({"format": "civ-player-save", "match": id, "seat": a.seat, "ruleset_hash": a.ruleset, "view": g.view(Some(a.seat))}))
        }
        "archive" => {
            if !(a.finished || a.solo) {
                return Err(forbidden("The full archive opens once the match is over."));
            }
            Ok(json!({"format": "civ-archive", "match": id, "ruleset_hash": a.ruleset, "rng_seed": state.config.seed.to_string(), "state_hash": sim_core::game::hash_state(&state),
                "ruleset": serde_json::from_str::<Value>(&rs.to_json()).unwrap(), "commands": app.db.commands(id, 0)?, "state": state}))
        }
        _ => Err(bad("Unknown export kind.")),
    }
}
