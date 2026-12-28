//! SQLite access. One connection behind a mutex: writes are short transactions and the
//! heavy lifting (views, replays) happens outside the lock.

use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use sim_core::replay::Frame;
use sim_core::state::GameState;
use sim_core::{CommandEnvelope, Event};
use std::sync::{Mutex, MutexGuard};

pub const SCHEMA_VERSION: i64 = 2;
/// `MIGRATIONS[n]` lifts a version `n + 1` database to `n + 2`. Fresh databases start from schema.sql.
const MIGRATIONS: [&str; SCHEMA_VERSION as usize - 1] = ["ALTER TABLE matches ADD COLUMN engine TEXT NOT NULL DEFAULT 'unknown'"];

pub struct Db(Mutex<Connection>);

/// Everything one flush of a match writes, committed atomically before anyone is told.
#[derive(Default)]
pub struct Batch {
    pub commands: Vec<CommandEnvelope>,
    pub events: Vec<Event>,
    pub reasons: Vec<(u64, u8, u32, &'static str, String)>,
    /// index, turn, commands so far, hash, frame
    pub frames: Vec<(u32, u32, u64, String, Frame)>,
}
impl Batch {
    pub fn is_empty(&self) -> bool {
        self.commands.is_empty() && self.events.is_empty() && self.frames.is_empty()
    }
}

pub struct FrameInfo {
    pub idx: u32,
    pub turn: u32,
    pub cmd_seq: u64,
    pub hash: String,
}

/// Where the database lives: `CIV_DB` if it is set, else `civ.db` in the host's `DATA_DIR`, else beside the program.
/// The first time a host gives us a data folder, a database that was started in `here` is copied into it; the old one stays.
pub fn place(civ_db: Option<String>, data_dir: Option<String>, here: &std::path::Path) -> Result<String, String> {
    let set = |v: Option<String>| v.filter(|v| !v.trim().is_empty());
    if let Some(p) = set(civ_db) {
        return Ok(p);
    }
    let old = here.join("civ.db");
    let Some(dir) = set(data_dir) else { return Ok(old.to_string_lossy().into_owned()) };
    let dir = std::path::PathBuf::from(dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("DATA_DIR {}: {e}", dir.display()))?;
    let new = dir.join("civ.db");
    if !new.exists() && old.exists() {
        // Copied by SQLite itself, so that what still sits in the write-ahead log comes along; renamed only once it is whole.
        let part = dir.join("civ.db.part");
        let fail = |e: String| format!("could not bring {} over to {}: {e}", old.display(), new.display());
        let _ = std::fs::remove_file(&part);
        Connection::open(&old).and_then(|c| c.execute("VACUUM INTO ?1", [part.to_string_lossy()])).map_err(|e| fail(e.to_string()))?;
        std::fs::rename(&part, &new).map_err(|e| fail(e.to_string()))?;
        println!("brought {} over to {}", old.display(), new.display());
    }
    Ok(new.to_string_lossy().into_owned())
}

impl Db {
    pub fn open(path: &str) -> Result<Self, String> {
        let c = Connection::open(path).map_err(|e| format!("{path}: {e}"))?;
        c.execute_batch(include_str!("../schema.sql")).map_err(|e| e.to_string())?;
        let have: Option<i64> = c.query_row("SELECT value FROM meta WHERE key='schema'", [], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
        match have {
            None => {
                c.execute("INSERT INTO meta VALUES ('schema', ?1)", [SCHEMA_VERSION]).map_err(|e| e.to_string())?;
            }
            Some(v) if (1..SCHEMA_VERSION).contains(&v) => {
                let steps = MIGRATIONS[v as usize - 1..].join(";");
                c.execute_batch(&format!("BEGIN; {steps}; UPDATE meta SET value={SCHEMA_VERSION} WHERE key='schema'; COMMIT;")).map_err(|e| e.to_string())?;
            }
            Some(v) if v != SCHEMA_VERSION => return Err(format!("{path} has schema {v}, this server needs {SCHEMA_VERSION}")),
            _ => {}
        }
        Ok(Db(Mutex::new(c)))
    }
    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The HMAC key for command envelopes, created on first run.
    pub fn secret(&self) -> Vec<u8> {
        let c = self.lock();
        if let Ok(v) = c.query_row("SELECT value FROM meta WHERE key='hmac'", [], |r| r.get::<_, Vec<u8>>(0)) {
            return v;
        }
        let k = random_bytes::<32>().to_vec();
        c.execute("INSERT INTO meta VALUES ('hmac', ?1)", [&k]).expect("cannot store signing key");
        k
    }

    pub fn write_batch(&self, m: &str, b: &Batch, turn: u32) -> rusqlite::Result<()> {
        let mut c = self.lock();
        let tx = c.transaction()?;
        {
            let mut q = tx.prepare_cached("INSERT INTO command_envelopes VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)")?;
            for e in &b.commands {
                q.execute(params![m, e.seq as i64, e.player_id, e.turn, e.idempotency_key, e.timestamp_ms, e.source, e.auth, serde_json::to_string(&e.command).unwrap()])?;
            }
            let mut q = tx.prepare_cached("INSERT INTO turn_events VALUES (?1,?2,?3,?4,?5,?6)")?;
            for e in &b.events {
                q.execute(params![m, e.turn, e.seq, e.kind, e.seen_by, serde_json::to_string(e).unwrap()])?;
            }
            let mut q = tx.prepare_cached("INSERT INTO bot_actions VALUES (?1,?2,?3,?4,?5,?6)")?;
            for (seq, p, turn, stance, why) in &b.reasons {
                q.execute(params![m, *seq as i64, p, turn, stance, why])?;
            }
            let mut q = tx.prepare_cached("INSERT INTO snapshots VALUES (?1,?2,?3,?4,?5,?6,?7)")?;
            for (idx, turn, seq, hash, f) in &b.frames {
                let (kind, v) = match f {
                    Frame::Key(v) => ("key", v),
                    Frame::Delta(v) => ("delta", v),
                };
                q.execute(params![m, idx, turn, kind, *seq as i64, hash, gzip(&serde_json::to_vec(v).unwrap())])?;
            }
            tx.execute("UPDATE matches SET turn=?2, updated_ms=?3 WHERE id=?1", params![m, turn, now_ms()])?;
        }
        tx.commit()
    }

    pub fn has_command(&self, m: &str, seat: u8, key: &str) -> bool {
        self.lock()
            .query_row("SELECT 1 FROM command_envelopes WHERE match_id=?1 AND player_id=?2 AND idempotency_key=?3", params![m, seat, key], |_| Ok(()))
            .is_ok()
    }

    pub fn commands(&self, m: &str, from: u64) -> rusqlite::Result<Vec<CommandEnvelope>> {
        let c = self.lock();
        let mut q = c.prepare_cached(
            "SELECT seq,player_id,turn,idempotency_key,timestamp_ms,source,auth,command FROM command_envelopes WHERE match_id=?1 AND seq>=?2 ORDER BY seq",
        )?;
        let rows = q.query_map(params![m, from as i64], |r| {
            let cmd: String = r.get(7)?;
            Ok(CommandEnvelope {
                match_id: m.into(),
                seq: r.get::<_, i64>(0)? as u64,
                player_id: r.get(1)?,
                turn: r.get(2)?,
                idempotency_key: r.get(3)?,
                timestamp_ms: r.get(4)?,
                source: r.get(5)?,
                auth: r.get(6)?,
                command: serde_json::from_str(&cmd).map_err(|e| rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e)))?,
            })
        })?;
        rows.collect()
    }

    pub fn frame_index(&self, m: &str) -> rusqlite::Result<Vec<FrameInfo>> {
        let c = self.lock();
        let mut q = c.prepare_cached("SELECT idx,turn,cmd_seq,state_hash FROM snapshots WHERE match_id=?1 ORDER BY idx")?;
        let rows = q.query_map([m], |r| Ok(FrameInfo { idx: r.get(0)?, turn: r.get(1)?, cmd_seq: r.get::<_, i64>(2)? as u64, hash: r.get(3)? }))?;
        rows.collect()
    }

    /// Exact stored state at frame `idx`: nearest keyframe plus recorded deltas.
    pub fn state_at(&self, m: &str, idx: u32) -> Result<(GameState, serde_json::Value), String> {
        let raw: Vec<(String, Vec<u8>)> = {
            let c = self.lock();
            let mut q = c
                .prepare_cached(
                    "SELECT kind,data FROM snapshots WHERE match_id=?1 AND idx<=?2 AND idx>=(SELECT MAX(idx) FROM snapshots WHERE match_id=?1 AND idx<=?2 AND kind='key') ORDER BY idx",
                )
                .map_err(|e| e.to_string())?;
            let rows = q.query_map(params![m, idx], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| e.to_string())?;
            rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
        };
        let mut frames = vec![];
        for (kind, data) in raw {
            let v = serde_json::from_slice(&gunzip(&data)?).map_err(|e| e.to_string())?;
            frames.push(if kind == "key" { Frame::Key(v) } else { Frame::Delta(v) });
        }
        sim_core::replay::rebuild(&frames)
    }

    pub fn events(&self, m: &str, turn: u32, seat: Option<u8>) -> rusqlite::Result<Vec<serde_json::Value>> {
        let c = self.lock();
        let mut q = c.prepare_cached("SELECT event,seen_by FROM turn_events WHERE match_id=?1 AND turn=?2 ORDER BY seq")?;
        let rows = q.query_map(params![m, turn], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?)))?;
        let mut out = vec![];
        for row in rows {
            let (e, seen) = row?;
            if seat.is_none_or(|s| seen >> s & 1 == 1) {
                out.extend(serde_json::from_str::<Event>(&e).ok().and_then(|e| e.redacted(seat)));
            }
        }
        Ok(out)
    }
}
