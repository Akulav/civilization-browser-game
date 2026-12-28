//! Friends, blocks and profiles.

use crate::app::App;
use crate::auth::User;
use crate::util::*;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn friend_ids(app: &App, user: i64) -> Vec<i64> {
    let db = app.db.lock();
    let mut q = db
        .prepare_cached("SELECT friend_id FROM friends WHERE user_id=?1 AND accepted=1 UNION SELECT user_id FROM friends WHERE friend_id=?1 AND accepted=1")
        .unwrap();
    let r = q.query_map([user], |r| r.get(0)).unwrap().flatten().collect();
    r
}

pub fn blocked(app: &App, a: i64, b: i64) -> bool {
    app.db
        .lock()
        .query_row("SELECT 1 FROM blocks WHERE (user_id=?1 AND blocked_id=?2) OR (user_id=?2 AND blocked_id=?1)", [a, b], |_| Ok(()))
        .is_ok()
}

pub fn find(app: &App, name: &str) -> ApiResult<(i64, String)> {
    app.db
        .lock()
        .query_row("SELECT id,name FROM users WHERE name=?1", [name.trim()], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or(not_found("Nobody goes by that name."))
}

pub fn list(app: &App, me: i64) -> ApiResult<Value> {
    let rows: Vec<(i64, String, i64, bool)> = {
        let db = app.db.lock();
        let mut q = db.prepare_cached(
            "SELECT u.id,u.name,f.user_id,f.accepted FROM friends f JOIN users u ON u.id = CASE WHEN f.user_id=?1 THEN f.friend_id ELSE f.user_id END
             WHERE f.user_id=?1 OR f.friend_id=?1 ORDER BY u.name",
        )?;
        let r = q.query_map([me], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        r.collect::<Result<_, _>>()?
    };
    let blocks: Vec<String> = {
        let db = app.db.lock();
        let mut q = db.prepare_cached("SELECT u.name FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=?1 ORDER BY u.name")?;
        let r = q.query_map([me], |r| r.get(0))?;
        r.collect::<Result<_, _>>()?
    };
    let (mut friends, mut incoming, mut outgoing) = (vec![], vec![], vec![]);
    for (id, name, asked_by, accepted) in rows {
        if accepted {
            friends.push(json!({"id": id, "name": name, "status": app.status_of(id)}));
        } else if asked_by == me {
            outgoing.push(json!({"id": id, "name": name}));
        } else {
            incoming.push(json!({"id": id, "name": name}));
        }
    }
    Ok(json!({"friends": friends, "incoming": incoming, "outgoing": outgoing, "blocked": blocks}))
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum FriendAction {
    Request,
    Accept,
    Decline,
    Remove,
    Block,
    Unblock,
}

pub fn act(app: &App, me: &User, name: &str, action: FriendAction) -> ApiResult<Value> {
    use FriendAction::*;
    let (them, _) = find(app, name)?;
    if them == me.id {
        return Err(bad("That is you."));
    }
    match action {
        Request => {
            if blocked(app, me.id, them) {
                return Err(bad("You cannot befriend them."));
            }
            let db = app.db.lock();
            // If they already asked us, asking back is a yes.
            let n = db.execute("UPDATE friends SET accepted=1 WHERE user_id=?1 AND friend_id=?2", [them, me.id])?;
            if n == 0 {
                db.execute("INSERT OR IGNORE INTO friends VALUES (?1,?2,0,?3)", params![me.id, them, now_ms()])?;
            }
        }
        Accept => {
            if app.db.lock().execute("UPDATE friends SET accepted=1 WHERE user_id=?1 AND friend_id=?2", [them, me.id])? == 0 {
                return Err(not_found("There is no such request."));
            }
        }
        Decline | Remove => {
            app.db.lock().execute("DELETE FROM friends WHERE (user_id=?1 AND friend_id=?2) OR (user_id=?2 AND friend_id=?1)", [me.id, them])?;
        }
        Block => {
            let db = app.db.lock();
            db.execute("DELETE FROM friends WHERE (user_id=?1 AND friend_id=?2) OR (user_id=?2 AND friend_id=?1)", [me.id, them])?;
            db.execute("INSERT OR IGNORE INTO blocks VALUES (?1,?2)", [me.id, them])?;
        }
        Unblock => {
            app.db.lock().execute("DELETE FROM blocks WHERE user_id=?1 AND blocked_id=?2", [me.id, them])?;
        }
    }
    // A block stays invisible to the person blocked, beyond the friendship ending.
    app.push(them, &json!({"t": "friends_changed", "by": if action == Request { Some(&me.name) } else { None }}));
    list(app, me.id)
}

pub fn profile(app: &App, name: &str) -> ApiResult<Value> {
    let (id, name) = find(app, name)?;
    let trophies: Vec<Value> = crate::achievements::cabinet(app, id, false)?.as_array().unwrap().iter().filter(|a| !a["earned"].is_null()).cloned().collect();
    let db = app.db.lock();
    let (games, wins, created): (i64, i64, i64) =
        db.query_row("SELECT games,wins,created_ms FROM users WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    let mut q = db.prepare_cached(
        "SELECT m.id,m.name,m.turn,m.victory,m.updated_ms,p.civ,p.placement,p.score,(SELECT COUNT(*) FROM match_players x WHERE x.match_id=m.id)
         FROM match_players p JOIN matches m ON m.id=p.match_id WHERE p.user_id=?1 AND m.status='finished' ORDER BY m.updated_ms DESC LIMIT 30",
    )?;
    let history: Vec<Value> = q
        .query_map([id], |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "turn": r.get::<_, i64>(2)?, "victory": r.get::<_, Option<String>>(3)?,
                "when": r.get::<_, i64>(4)?, "civ": r.get::<_, String>(5)?, "placement": r.get::<_, Option<i64>>(6)?,
                "score": r.get::<_, i64>(7)?, "players": r.get::<_, i64>(8)?}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(json!({"id": id, "name": name, "games": games, "wins": wins, "since": created, "history": history, "achievements": trophies}))
}
