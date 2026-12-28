//! Shared server state: storage, live connections, lobbies and running matches.

use crate::db::Db;
use crate::lobby::Lobby;
use crate::matches::MatchHandle;
use crate::util::*;
use hmac::{Hmac, Mac};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sha2::Sha256;
use sim_core::{CommandEnvelope, Ruleset};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;

pub struct Config {
    pub data: PathBuf,
    pub web: PathBuf,
    pub db: String,
    /// Tests: shrink the AFK grace window to a fraction of a second.
    pub fast_clock: bool,
    /// Take the client address from `X-Forwarded-For` (only behind your own proxy).
    pub trust_proxy: bool,
    pub admins: Vec<String>,
}

/// Outbound side of one WebSocket. A full queue means a stuck client: it is dropped and
/// resumes from its last sequence number when it reconnects.
#[derive(Clone)]
pub struct Conn {
    pub id: u64,
    pub tx: mpsc::Sender<Arc<str>>,
}
impl Conn {
    pub fn send(&self, v: &Value) {
        self.send_raw(v.to_string().into());
    }
    pub fn send_raw(&self, s: Arc<str>) {
        let _ = self.tx.try_send(s);
    }
}

pub struct App {
    pub cfg: Config,
    pub db: Db,
    pub ruleset: Arc<Ruleset>,
    pub achievements: Vec<crate::achievements::Achievement>,
    rulesets: Mutex<HashMap<String, Arc<Ruleset>>>,
    secret: Vec<u8>,
    pub dummy_hash: String,
    logins: Mutex<HashMap<String, (u32, Instant)>>,
    online: Mutex<HashMap<i64, Vec<Conn>>>,
    pub lobbies: Mutex<BTreeMap<String, Lobby>>,
    pub matches: tokio::sync::Mutex<HashMap<String, MatchHandle>>,
    /// Audits and replays are CPU-heavy: a few at a time.
    pub heavy: tokio::sync::Semaphore,
}

impl App {
    pub fn new(cfg: Config) -> Result<Arc<Self>, String> {
        let rs = Arc::new(Ruleset::load_dir(&cfg.data).map_err(|e| e.to_string())?);
        let achievements = crate::achievements::load(&cfg.data, &rs)?;
        let db = Db::open(&cfg.db)?;
        db.lock()
            .execute(
                "INSERT OR IGNORE INTO rulesets VALUES (?1,?2,?3,?4)",
                params![rs.hash, rs.rules().schema_version, rs.rules().version, gzip(rs.to_json().as_bytes())],
            )
            .map_err(|e| e.to_string())?;
        let secret = db.secret();
        Ok(Arc::new(App {
            cfg,
            db,
            rulesets: Mutex::new(HashMap::from([(rs.hash.clone(), rs.clone())])),
            ruleset: rs,
            achievements,
            secret,
            dummy_hash: crate::auth::dummy_hash(),
            logins: Default::default(),
            online: Default::default(),
            lobbies: Default::default(),
            matches: Default::default(),
            heavy: tokio::sync::Semaphore::new(2),
        }))
    }

    /// The exact ruleset a match was started with, from memory or the archive.
    pub fn ruleset_by_hash(&self, hash: &str) -> Result<Arc<Ruleset>, String> {
        if let Some(r) = self.rulesets.lock().unwrap().get(hash) {
            return Ok(r.clone());
        }
        let gz: Option<Vec<u8>> =
            self.db.lock().query_row("SELECT data FROM rulesets WHERE hash=?1", [hash], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
        let json = String::from_utf8(gunzip(&gz.ok_or("unknown ruleset")?)?).map_err(|e| e.to_string())?;
        let rs = Arc::new(Ruleset::from_json(&json).map_err(|e| e.to_string())?);
        if rs.hash != hash {
            return Err(format!("archived ruleset {hash} no longer hashes to itself"));
        }
        self.rulesets.lock().unwrap().insert(hash.into(), rs.clone());
        Ok(rs)
    }

    pub fn sign(&self, e: &CommandEnvelope, session: &str) -> String {
        let mut m = Hmac::<Sha256>::new_from_slice(&self.secret).unwrap();
        m.update(session.as_bytes());
        m.update(b"\n");
        m.update(&e.signing_bytes());
        format!("{session}:{}", hex(&m.finalize().into_bytes()))
    }
    /// Lets us compare addresses without keeping any.
    pub fn address_tag(&self, addr: &str) -> String {
        let mut m = Hmac::<Sha256>::new_from_slice(&self.secret).unwrap();
        m.update(b"address\n");
        m.update(addr.as_bytes());
        hex(&m.finalize().into_bytes()[..8])
    }
    pub fn signature_ok(&self, e: &CommandEnvelope) -> bool {
        e.auth.split_once(':').is_some_and(|(s, _)| self.sign(e, s) == e.auth)
    }

    // ---------- login throttle ----------

    pub fn login_allowed(&self, key: &str) -> bool {
        let mut l = self.logins.lock().unwrap();
        l.retain(|_, v| v.1.elapsed() < Duration::from_secs(60));
        let e = l.entry(key.into()).or_insert((0, Instant::now()));
        e.0 += 1;
        e.0 <= 8
    }
    pub fn login_succeeded(&self, key: &str) {
        self.logins.lock().unwrap().remove(key);
    }

    // ---------- presence and pushes ----------

    pub fn connect(&self, user: i64, c: Conn) {
        let first = {
            let mut o = self.online.lock().unwrap();
            let v = o.entry(user).or_default();
            v.push(c);
            v.len() == 1
        };
        if first {
            self.presence_changed(user);
        }
    }
    pub fn disconnect(&self, user: i64, conn: u64) {
        let gone = {
            let mut o = self.online.lock().unwrap();
            let v = o.entry(user).or_default();
            v.retain(|c| c.id != conn);
            let gone = v.is_empty();
            if gone {
                o.remove(&user);
            }
            gone
        };
        if gone {
            self.presence_changed(user);
        }
    }
    pub fn is_online(&self, user: i64) -> bool {
        self.online.lock().unwrap().contains_key(&user)
    }
    pub fn push(&self, user: i64, v: &Value) {
        let text: Arc<str> = v.to_string().into();
        if let Some(cs) = self.online.lock().unwrap().get(&user) {
            for c in cs {
                c.send_raw(text.clone());
            }
        }
    }
    pub fn status_of(&self, user: i64) -> &'static str {
        if !self.is_online(user) {
            "offline"
        } else if self.lobbies.lock().unwrap().values().any(|l| l.seat_of(user).is_some()) {
            "in lobby"
        } else {
            "online"
        }
    }
    pub fn presence_changed(&self, user: i64) {
        let status = self.status_of(user);
        for f in crate::social::friend_ids(self, user) {
            self.push(f, &json!({"t": "presence", "user": user, "status": status}));
        }
    }
}
