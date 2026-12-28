//! One actor task per running match. It owns the `Game`; everything else talks to it by
//! message, so commands are applied in one total order and no lock guards the simulation.

use crate::app::{App, Conn};
use crate::auth::User;
use crate::achievements;
use crate::db::Batch;
use crate::integrity::{self, Signal, Watch};
use crate::util::*;
use ai_bots::{run_turn, BotPolicy, HeuristicPolicy, Stance};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sim_core::path::Budget;
use sim_core::replay::{Frame, Recorder};
use sim_core::ruleset::Ruleset;
use sim_core::state::*;
use sim_core::{delta, Command, CommandEnvelope, Game};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnDisconnect {
    /// A cautious bot covers the seat after the grace window.
    #[default]
    Steward,
    /// The match pauses until they return or the others vote to go on.
    Pause,
    /// Nothing happens; the turn timer (if any) still applies.
    Wait,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Options {
    /// 0 = no timer.
    pub turn_seconds: u32,
    pub on_disconnect: OnDisconnect,
}

pub enum Control {
    Pause,
    Resume,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Query {
    /// Where a unit can go this turn and what it can attack.
    Reach { unit: UnitId },
    Path { unit: UnitId, to: u32 },
    Preview { unit: UnitId, target: u32 },
    City { city: CityId },
    /// Yields, cost of entering and shelter of some tiles the player has seen.
    Land { tiles: Vec<u32> },
    Diplomacy { target: PlayerId },
    Missions { spy: u32 },
    Routes { unit: UnitId },
    /// What a strong player would do next with what this seat can see.
    Advice,
}

pub enum Msg {
    Join { conn: Conn, user: i64, address: String, since: Option<(String, u64)>, reply: oneshot::Sender<bool> },
    Leave { conn: u64 },
    Command { conn: Conn, user: User, key: String, command: Command },
    Query { conn: Conn, user: i64, id: Value, q: Query },
    Control { user: i64, what: Control },
    Chat { user: User, text: String },
    Save { user: i64, name: String, reply: oneshot::Sender<ApiResult<i64>> },
    /// Omniscient state for exports, already access-checked by the caller.
    State { reply: oneshot::Sender<Box<GameState>> },
}

#[derive(Clone)]
pub struct MatchHandle(mpsc::Sender<Msg>);
impl MatchHandle {
    pub async fn send(&self, m: Msg) -> bool {
        self.0.send(m).await.is_ok()
    }
}

/// Per-seat view stream: every connection of a seat sees the same numbered updates.
struct Stream {
    id: String,
    n: u64,
    last: Value,
    ring: VecDeque<(u64, Arc<str>)>,
    idle_since: Option<Instant>,
}
const RING: usize = 64;

struct Seat {
    user: Option<i64>,
    conns: Vec<Conn>,
    /// When the last connection dropped; drives steward takeover.
    away_since: Option<Instant>,
    steward_since: Option<u32>,
    watch: Watch,
}

struct Actor {
    app: Arc<App>,
    id: String,
    name: String,
    host: i64,
    /// Restored matches earn nothing: a save must not be a slot machine.
    counts: bool,
    humans: usize,
    opts: Options,
    game: Game,
    recorder: Recorder,
    frames: u32,
    next_seq: u64,
    batch: Batch,
    /// Events not yet sent to clients.
    outbox: Vec<sim_core::Event>,
    streams: BTreeMap<PlayerId, Stream>,
    seats: Vec<Seat>,
    paused: bool,
    votes: BTreeSet<PlayerId>,
    deadline: Option<Instant>,
    /// Time left on the clock while paused.
    frozen: Option<Duration>,
    /// What the clock was started for; it restarts when this changes.
    clock_key: (u32, Vec<PlayerId>),
    empty_since: Option<Instant>,
    closed: bool,
    dirty_room: bool,
    advice: BTreeMap<PlayerId, (u64, Value)>,
}

pub async fn create(app: &Arc<App>, name: &str, host: i64, cfg: MatchConfig, users: Vec<Option<i64>>, opts: Options) -> ApiResult<String> {
    let rs = app.ruleset.clone();
    let game = tokio::task::spawn_blocking(move || Game::new(rs, cfg)).await.unwrap().map_err(bad)?;
    insert(app, name, host, &game, &users, &opts, None)
}

/// Starts a new match from a saved state.
pub fn fork(app: &Arc<App>, name: &str, host: i64, state: GameState, users: Vec<Option<i64>>, opts: Options, origin: String) -> ApiResult<String> {
    let rs = app.ruleset_by_hash(&state.ruleset_hash).map_err(bad)?;
    let game = Game::resume(rs, state);
    insert(app, name, host, &game, &users, &opts, Some(origin))
}

fn insert(app: &App, name: &str, host: i64, g: &Game, users: &[Option<i64>], opts: &Options, origin: Option<String>) -> ApiResult<String> {
    let id = code(10);
    let (_, Frame::Key(state)) = Recorder::new(g) else { unreachable!() };
    let mut db = app.db.lock();
    let tx = db.transaction()?;
    let now = now_ms();
    tx.execute(
        "INSERT INTO matches VALUES (?1,?2,?3,'active',?4,?5,?6,?7,?8,?9,?10,?10,NULL,NULL,?11,NULL,NULL,?12)",
        params![
            id,
            name,
            host,
            serde_json::to_string(&g.s.config).unwrap(),
            serde_json::to_string(opts).unwrap(),
            g.s.ruleset_hash,
            g.s.schema_version,
            g.s.config.seed.to_string(),
            g.s.turn,
            now,
            origin,
            sim_core::ruleset::ENGINE
        ],
    )?;
    for (seat, u) in users.iter().enumerate() {
        let p = &g.s.players[seat];
        tx.execute("INSERT INTO match_players(match_id,seat,user_id,name,civ) VALUES (?1,?2,?3,?4,?5)", params![id, seat, u, p.name, p.civ])?;
    }
    tx.execute(
        "INSERT INTO snapshots VALUES (?1,0,?2,'key',0,?3,?4)",
        params![id, g.s.turn, g.state_hash(), gzip(&serde_json::to_vec(&state).unwrap())],
    )?;
    // Events raised while building the world (first sightings and the like).
    for e in &g.events {
        tx.execute("INSERT OR IGNORE INTO turn_events VALUES (?1,?2,?3,?4,?5,?6)", params![id, e.turn, e.seq, e.kind, e.seen_by, serde_json::to_string(e).unwrap()])?;
    }
    tx.commit()?;
    Ok(id)
}

/// The running actor for a match, started from storage if needed.
pub async fn handle(app: &Arc<App>, id: &str) -> ApiResult<MatchHandle> {
    let mut all = app.matches.lock().await;
    if let Some(h) = all.get(id).filter(|h| !h.0.is_closed()) {
        return Ok(h.clone());
    }
    let (a, mid) = (app.clone(), id.to_string());
    let actor = tokio::task::spawn_blocking(move || Actor::load(a, mid)).await.unwrap()?;
    let (tx, rx) = mpsc::channel(256);
    tokio::spawn(actor.run(rx));
    let h = MatchHandle(tx);
    all.insert(id.into(), h.clone());
    Ok(h)
}

impl Actor {
    fn load(app: Arc<App>, id: String) -> ApiResult<Actor> {
        let (name, host, status, hash, opts, origin): (String, i64, String, String, String, Option<String>) = app
            .db
            .lock()
            .query_row("SELECT name,host_id,status,ruleset_hash,options,origin FROM matches WHERE id=?1", [&id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
            })
            .map_err(|_| not_found("No such match."))?;
        let users: Vec<Option<i64>> = {
            let db = app.db.lock();
            let mut q = db.prepare("SELECT user_id FROM match_players WHERE match_id=?1 ORDER BY seat")?;
            let r = q.query_map([&id], |r| r.get(0))?.collect::<Result<_, _>>()?;
            r
        };
        // Begun, or already carried on, under another build of the rules?
        let moved_on: bool = app.db.lock().query_row("SELECT engine<>?2 FROM matches WHERE id=?1", params![id, sim_core::ruleset::ENGINE], |r| r.get(0))?;
        app.db.lock().execute("UPDATE matches SET engine='mixed' WHERE id=?1 AND engine<>?2 AND status<>'finished'", params![id, sim_core::ruleset::ENGINE])?;
        let rs: Arc<Ruleset> = app.ruleset_by_hash(&hash).map_err(bad)?;
        let index = app.db.frame_index(&id)?;
        let last = index.last().ok_or(bad("This match has no snapshots."))?;
        let (state, stored) = app.db.state_at(&id, last.idx).map_err(bad)?;
        let mut game = Game::resume(rs, state);
        if !sim_core::replay::genuine(&game.s, &stored, &last.hash) {
            return Err(bad("Stored snapshot failed its hash check."));
        }
        let recorder = Recorder::resume(&game, stored);
        // Re-apply the unfinished turn. These commands were accepted before, so a rejection
        // means the log is damaged and we refuse to guess. After an update the rules may
        // forbid what they once allowed; then only that order is lost, not the match.
        let mut next_seq = last.cmd_seq;
        for e in app.db.commands(&id, last.cmd_seq)? {
            match game.apply(e.player_id, &e.command) {
                Err(m) if !moved_on => return Err(bad(format!("Command {} no longer applies: {m}", e.seq))),
                Err(m) => eprintln!("match {id}: dropped order {} after an update: {m}", e.seq),
                Ok(_) => {}
            }
            next_seq = e.seq + 1;
        }
        game.events.clear();
        let humans = users.iter().flatten().collect::<BTreeSet<_>>().len();
        let turn = game.s.turn;
        let seats = users
            .into_iter()
            .enumerate()
            .map(|(i, user)| Seat {
                user,
                conns: vec![],
                away_since: Some(Instant::now()),
                steward_since: (user.is_some() && game.s.players[i].bot_controlled).then_some(turn),
                watch: Watch::default(),
            })
            .collect();
        Ok(Actor {
            counts: origin.is_none(),
            humans,
            opts: serde_json::from_str(&opts).unwrap_or_default(),
            paused: status == "paused",
            frames: last.idx + 1,
            app,
            id,
            name,
            host,
            game,
            recorder,
            next_seq,
            batch: Batch::default(),
            outbox: vec![],
            streams: BTreeMap::new(),
            seats,
            votes: BTreeSet::new(),
            deadline: None,
            frozen: None,
            clock_key: (0, vec![]),
            empty_since: Some(Instant::now()),
            closed: false,
            dirty_room: false,
            advice: BTreeMap::new(),
        })
    }

    async fn run(mut self, mut rx: mpsc::Receiver<Msg>) {
        let mut tick = tokio::time::interval(Duration::from_millis(if self.app.cfg.fast_clock { 50 } else { 500 }));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                m = rx.recv() => match m {
                    Some(m) => tokio::task::block_in_place(|| self.handle(m)),
                    None => return,
                },
                _ = tick.tick() => tokio::task::block_in_place(|| self.tick()),
            }
            if self.closed {
                // Refuse new mail, answer nothing further; the next join reloads from storage.
                rx.close();
                return;
            }
        }
    }

    fn seat_of(&self, user: i64) -> Option<PlayerId> {
        self.seats.iter().position(|s| s.user == Some(user)).map(|i| i as PlayerId)
    }

    // ---------- commands ----------

    fn apply(&mut self, p: PlayerId, command: Command, source: &str, session: &str, key: String) -> Result<(), String> {
        let turn = self.game.s.turn;
        self.game.apply(p, &command)?;
        self.log(p, turn, command, source, session, key);
        self.after_apply(turn);
        Ok(())
    }

    fn log(&mut self, p: PlayerId, turn: u32, command: Command, source: &str, session: &str, key: String) {
        let mut e = CommandEnvelope {
            match_id: self.id.clone(),
            player_id: p,
            turn,
            seq: self.next_seq,
            idempotency_key: key,
            timestamp_ms: now_ms(),
            source: source.into(),
            auth: String::new(),
            command,
        };
        e.auth = self.app.sign(&e, session);
        self.next_seq += 1;
        self.batch.commands.push(e);
    }

    fn after_apply(&mut self, turn_before: u32) {
        let ev = std::mem::take(&mut self.game.events);
        self.batch.events.extend(ev.iter().cloned());
        self.outbox.extend(ev);
        if self.game.s.turn != turn_before || (self.game.s.outcome.is_some() && turn_before != 0) {
            let f = self.recorder.capture(&self.game);
            let hash = self.game.state_hash();
            let key = matches!(f, Frame::Key(_));
            self.batch.frames.push((self.frames, self.game.s.turn, self.next_seq, hash, f));
            self.frames += 1;
            if key {
                self.autosave();
            }
        }
    }

    fn autosave(&self) {
        let _ = self.write_save(None, "Autosave");
        let _ = self.app.db.lock().execute(
            "DELETE FROM saves WHERE match_id=?1 AND user_id IS NULL AND id NOT IN (SELECT id FROM saves WHERE match_id=?1 AND user_id IS NULL ORDER BY id DESC LIMIT 5)",
            [&self.id],
        );
    }

    fn write_save(&self, user: Option<i64>, name: &str) -> ApiResult<i64> {
        let data = gzip(&serde_json::to_vec(&self.game.s).unwrap());
        let db = self.app.db.lock();
        db.execute(
            "INSERT INTO saves(match_id,user_id,name,turn,created_ms,state_hash,data) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![self.id, user, name, self.game.s.turn, now_ms(), self.game.state_hash(), data],
        )?;
        Ok(db.last_insert_rowid())
    }

    /// Lets every bot seat that may act play, for at most one world turn per call.
    fn run_bots(&mut self) {
        let turn = self.game.s.turn;
        for _ in 0..self.seats.len() * 2 {
            if self.paused || self.game.s.outcome.is_some() || self.game.s.turn != turn {
                return;
            }
            let next = self.game.s.players.iter().find(|p| {
                p.alive && p.kind == PlayerKind::Major && p.bot_controlled && !p.ready && p.phase != TurnPhase::WarWaiting
            });
            let Some(p) = next.map(|p| p.id) else { return };
            let stance = self.stance(p);
            let first_seq = self.next_seq;
            let report = run_turn(&mut self.game, p, &mut HeuristicPolicy, stance);
            let label = if stance == Stance::Full { "full" } else { "caretaker" };
            for (i, d) in report.decisions.into_iter().enumerate() {
                let seq = first_seq + i as u64;
                self.batch.reasons.push((seq, p, turn, label, d.reason));
                self.log(p, turn, d.command, "bot", "bot", format!("bot-{seq}"));
            }
            self.after_apply(turn);
        }
    }

    fn stance(&self, p: PlayerId) -> Stance {
        let Some(since) = self.seats[p as usize].steward_since else { return Stance::Full };
        // Covering for a person: stay cautious for a while, and for as long as they are at
        // war with another person.
        let human_war = self.game.s.majors().any(|o| o.human && o.id != p && self.game.s.at_war(p, o.id));
        if human_war || self.game.s.turn < since + self.game.rs.rules().turns.afk_defensive_turns {
            Stance::Caretaker
        } else {
            Stance::Full
        }
    }

    /// Bots answer offers from people immediately.
    fn answer_offers(&mut self) {
        let open: Vec<Deal> = self
            .game
            .s
            .deals
            .values()
            .filter(|d| !d.accepted && self.game.s.player(d.to).bot_controlled && self.seats.get(d.to as usize).is_some_and(|s| s.user.is_none()))
            .filter(|d| !self.game.s.player(d.from).bot_controlled)
            .cloned()
            .collect();
        for d in open {
            let yes = HeuristicPolicy.answer_deal(&self.game, d.to, &d);
            let key = |s: &Self| format!("bot-{}", s.next_seq);
            let k = key(self);
            if self.apply(d.to, Command::Respond { deal: d.id, accept: yes }, "bot", "bot", k).is_err() && yes {
                let k = key(self);
                let _ = self.apply(d.to, Command::Respond { deal: d.id, accept: false }, "bot", "bot", k);
            }
        }
    }

    /// Both parties and a description, when accepting `c` would hand over a fortune for nothing.
    fn lopsided(&self, p: PlayerId, c: &Command) -> Option<[(i64, String); 2]> {
        let Command::Respond { deal, accept: true } = c else { return None };
        let d = self.game.s.deals.get(deal)?;
        let users = (self.seats.get(d.from as usize)?.user?, self.seats.get(d.to as usize)?.user?);
        let (gain, cost) = ai_bots::deal_worth(&self.game, p, d);
        let (big, small) = (gain.max(cost), gain.min(cost).max(0));
        let peace = d.give.iter().chain(&d.take).any(|i| *i == DealItem::Peace);
        let what = format!("turn {}: worth {gain} against {cost}", self.game.s.turn);
        let friends = self.game.s.allied(d.from, d.to);
        (!peace && !friends && big >= 400 && small * 4 < big).then(|| [(users.0, what.clone()), (users.1, what)])
    }

    // ---------- inbox ----------

    fn handle(&mut self, m: Msg) {
        match m {
            Msg::Join { conn, user, address, since, reply } => {
                let Some(p) = self.seat_of(user) else {
                    let _ = reply.send(false);
                    return;
                };
                let _ = reply.send(true);
                let _ = self.app.db.lock().execute("UPDATE match_players SET address=?3 WHERE match_id=?1 AND seat=?2", params![self.id, p, address]);
                self.join(p, conn, since);
            }
            Msg::Leave { conn } => {
                for s in &mut self.seats {
                    let had = !s.conns.is_empty();
                    s.conns.retain(|c| c.id != conn);
                    if had && s.conns.is_empty() {
                        s.away_since = Some(Instant::now());
                        self.dirty_room = true;
                    }
                }
                for (p, st) in &mut self.streams {
                    if self.seats[*p as usize].conns.is_empty() {
                        st.idle_since.get_or_insert_with(Instant::now);
                    }
                }
            }
            Msg::Command { conn, user, key, command } => {
                let reply = |ok: bool, error: Option<&str>| conn.send(&json!({"t": "ack", "match": self.id, "key": key, "ok": ok, "error": error}));
                let Some(p) = self.seat_of(user.id) else { return reply(false, Some("you are not in this match")) };
                let duplicate = self.batch.commands.iter().any(|e| e.player_id == p && e.idempotency_key == key) || self.app.db.has_command(&self.id, p, &key);
                if duplicate {
                    // Already applied: say yes again, change nothing.
                    return reply(true, None);
                }
                let watch = &mut self.seats[p as usize].watch;
                if watch.too_fast() {
                    integrity::flag(&self.app, user.id, &self.id, Signal::Automation, "50 commands within 5 seconds");
                }
                if watch.metronome() {
                    integrity::flag(&self.app, user.id, &self.id, Signal::Automation, "30 commands at an even beat");
                }
                if command.is_system() || key.starts_with("bot-") || key.starts_with("srv-") {
                    integrity::flag(&self.app, user.id, &self.id, Signal::ForgedCommand, &serde_json::to_string(&command).unwrap());
                }
                if command.is_system() || key.is_empty() || key.len() > 64 || key.starts_with("bot-") || key.starts_with("srv-") {
                    return reply(false, Some("not allowed"));
                }
                if self.paused {
                    return reply(false, Some("the match is paused"));
                }
                let gift = self.lopsided(p, &command);
                match self.apply(p, command, "human", &user.session, key.clone()) {
                    Ok(()) => {
                        for (u, what) in gift.into_iter().flatten() {
                            integrity::flag(&self.app, u, &self.id, Signal::LopsidedDeal, &what);
                        }
                        self.answer_offers();
                        self.run_bots();
                        self.flush();
                        conn.send(&json!({"t": "ack", "match": self.id, "key": key, "ok": true}));
                    }
                    Err(e) => {
                        if self.seats[p as usize].watch.probing(&e) {
                            integrity::flag(&self.app, user.id, &self.id, Signal::Probing, &e);
                        }
                        conn.send(&json!({"t": "ack", "match": self.id, "key": key, "ok": false, "error": e}));
                    }
                }
            }
            Msg::Query { conn, user, id, q } => {
                let r = match self.seat_of(user) {
                    // Advice plays a whole turn on a copy, so it is worked out once per state of the world.
                    Some(p) if matches!(q, Query::Advice) => match self.advice.get(&p).filter(|a| a.0 == self.next_seq) {
                        Some(a) => Ok(a.1.clone()),
                        None => answer(&self.game, p, q).inspect(|v| {
                            self.advice.insert(p, (self.next_seq, v.clone()));
                        }),
                    },
                    Some(p) => answer(&self.game, p, q),
                    None => Err("you are not in this match".into()),
                };
                if let (Err(e), Some(p)) = (&r, self.seat_of(user)) {
                    if self.seats[p as usize].watch.probing(e) {
                        integrity::flag(&self.app, user, &self.id, Signal::Probing, e);
                    }
                }
                conn.send(&match r {
                    Ok(v) => json!({"t": "answer", "id": id, "ok": true, "data": v}),
                    Err(e) => json!({"t": "answer", "id": id, "ok": false, "error": e}),
                });
            }
            Msg::Control { user, what } => {
                if let Some(p) = self.seat_of(user) {
                    self.control(p, user, what);
                }
            }
            Msg::Chat { user, text } => {
                let text: String = text.trim().chars().take(300).collect();
                if self.seat_of(user.id).is_some() && !text.is_empty() {
                    let now = now_ms();
                    let _ = self.app.db.lock().execute("INSERT INTO chat(match_id,name,text,created_ms) VALUES (?1,?2,?3,?4)", params![self.id, user.name, text, now]);
                    self.tell_all(&json!({"t": "chat", "match": self.id, "from": user.name, "text": text, "at": now}));
                }
            }
            Msg::Save { user, name, reply } => {
                let n: i64 = self.app.db.lock().query_row("SELECT COUNT(*) FROM saves WHERE match_id=?1 AND user_id=?2", params![self.id, user], |r| r.get(0)).unwrap_or(0);
                let _ = reply.send(if self.seat_of(user).is_none() {
                    Err(forbidden("You are not in this match."))
                } else if n >= 20 {
                    Err(bad("Your 20 save slots are full."))
                } else {
                    self.write_save(Some(user), &name)
                });
            }
            Msg::State { reply } => {
                let _ = reply.send(Box::new(self.game.s.clone()));
            }
        }
        self.sync_room();
    }

    fn control(&mut self, p: PlayerId, user: i64, what: Control) {
        if self.game.s.outcome.is_some() {
            return;
        }
        let want = matches!(what, Control::Pause);
        if want == self.paused {
            // Voting for the state we are already in withdraws a vote.
            self.votes.remove(&p);
            self.dirty_room = true;
            return;
        }
        self.votes.insert(p);
        let present: Vec<PlayerId> = (0..self.seats.len() as PlayerId).filter(|&s| !self.seats[s as usize].conns.is_empty()).collect();
        let yes = present.iter().filter(|s| self.votes.contains(s)).count();
        if user == self.host || yes * 2 > present.len() {
            self.set_paused(want);
        }
        self.dirty_room = true;
    }

    fn set_paused(&mut self, on: bool) {
        self.paused = on;
        self.votes.clear();
        self.dirty_room = true;
        if on {
            self.frozen = self.deadline.take().map(|d| d.saturating_duration_since(Instant::now()));
        } else {
            self.deadline = self.frozen.take().map(|d| Instant::now() + d);
            for s in &mut self.seats {
                if s.conns.is_empty() {
                    s.away_since = Some(Instant::now());
                }
            }
        }
        let _ = self.app.db.lock().execute("UPDATE matches SET status=?2, updated_ms=?3 WHERE id=?1", params![self.id, if on { "paused" } else { "active" }, now_ms()]);
        if !on {
            self.run_bots();
            self.flush();
        }
    }

    fn tick(&mut self) {
        let now = Instant::now();
        self.streams.retain(|_, s| s.idle_since.is_none_or(|t| t.elapsed() < Duration::from_secs(120)));
        let present = self.seats.iter().filter(|s| !s.conns.is_empty()).count();
        if present == 0 {
            // Nobody is watching: the clock stands still, and after a while the actor retires.
            if let Some(d) = self.deadline.take() {
                self.frozen = Some(d.saturating_duration_since(now));
            }
            let since = *self.empty_since.get_or_insert(now);
            if since.elapsed() > Duration::from_secs(300) {
                self.closed = true;
            }
            return;
        }
        self.empty_since = None;
        if self.paused || self.game.s.outcome.is_some() {
            self.sync_room();
            return;
        }
        if self.deadline.is_none() {
            if let Some(left) = self.frozen.take() {
                self.deadline = Some(now + left);
            }
        }
        self.cover_absentees();
        if self.deadline.is_some_and(|d| d <= now) {
            // Time is up for everyone who may act; waiting war partners get their own clock.
            self.deadline = None;
            let late: Vec<PlayerId> =
                self.game.s.majors().filter(|p| !p.ready && p.phase != TurnPhase::WarWaiting && !p.bot_controlled).map(|p| p.id).collect();
            let turn = self.game.s.turn;
            for p in late {
                if self.game.s.turn == turn {
                    let key = format!("srv-{}", self.next_seq);
                    let _ = self.apply(p, Command::EndTurn, "timer", "timer", key);
                }
            }
        }
        self.run_bots();
        self.flush();
        self.sync_room();
    }

    fn cover_absentees(&mut self) {
        let grace = if self.app.cfg.fast_clock { Duration::from_millis(300) } else { Duration::from_secs(self.game.rs.rules().turns.afk_grace_seconds as u64) };
        for p in 0..self.seats.len() {
            let s = &self.seats[p];
            let gone = s.user.is_some() && s.conns.is_empty() && s.away_since.is_some_and(|t| t.elapsed() > grace);
            let pl = &self.game.s.players[p];
            if !gone || !pl.alive || pl.bot_controlled {
                continue;
            }
            match self.opts.on_disconnect {
                OnDisconnect::Wait => {}
                OnDisconnect::Pause => {
                    self.set_paused(true);
                    // If the others resume without them, do not pause again for the same absence.
                    self.seats[p].away_since = None;
                    return;
                }
                OnDisconnect::Steward => self.set_steward(p as PlayerId, true),
            }
        }
    }

    fn set_steward(&mut self, p: PlayerId, on: bool) {
        let key = format!("srv-{}", self.next_seq);
        if self.apply(p, Command::SetController { bot: on }, "system", "system", key).is_ok() {
            self.seats[p as usize].steward_since = on.then_some(self.game.s.turn);
            self.dirty_room = true;
        }
    }

    // ---------- outbound ----------

    fn join(&mut self, p: PlayerId, conn: Conn, since: Option<(String, u64)>) {
        let i = p as usize;
        self.seats[i].away_since = None;
        self.empty_since = None;
        if self.seats[i].user.is_some() && self.game.s.players[i].bot_controlled && self.game.s.outcome.is_none() {
            self.set_steward(p, false);
        }
        // Only now does the connection start listening: catch-up first, live updates after.
        self.flush();
        self.seats[i].conns.retain(|c| c.id != conn.id);
        self.seats[i].conns.push(conn.clone());
        if let std::collections::btree_map::Entry::Vacant(e) = self.streams.entry(p) {
            e.insert(Stream { id: code(8), n: 0, last: self.game.view(Some(p)), ring: VecDeque::new(), idle_since: None });
        }
        let st = self.streams.get_mut(&p).unwrap();
        st.idle_since = None;
        // Resume cheaply when every missed update is still in the ring.
        let missed = since.filter(|(id, n)| *id == st.id && *n <= st.n && st.ring.front().map_or(st.n, |f| f.0 - 1) <= *n);
        match missed {
            Some((_, n)) => {
                conn.send(&json!({"t": "resumed", "match": self.id, "stream": st.id, "n": n}));
                for (_, m) in st.ring.iter().filter(|(k, _)| *k > n) {
                    conn.send_raw(m.clone());
                }
            }
            None => {
                // Enough history for the chronicle, without resending the whole match.
                let turn = self.game.s.turn;
                let log: Vec<Value> = (turn.saturating_sub(30)..=turn).flat_map(|t| self.app.db.events(&self.id, t, Some(p)).unwrap_or_default()).collect();
                conn.send(&json!({"t": "state", "match": self.id, "name": self.name, "seat": p, "stream": st.id, "n": st.n, "view": st.last, "log": log}));
            }
        }
        conn.send(&self.room());
        self.dirty_room = true;
        self.sync_room();
    }

    /// Persists, then broadcasts. Nobody hears about something that is not on disk.
    fn flush(&mut self) {
        if self.batch.is_empty() {
            return;
        }
        if let Err(e) = self.app.db.write_batch(&self.id, &self.batch, self.game.s.turn) {
            // Memory is ahead of disk. Drop this actor; clients reconnect to the stored state.
            eprintln!("match {}: write failed, restarting from storage: {e}", self.id);
            self.closed = true;
            return;
        }
        let turned = !std::mem::take(&mut self.batch).frames.is_empty();
        let events = std::mem::take(&mut self.outbox);
        if self.counts {
            for (p, s) in self.seats.iter().enumerate() {
                // Only the person earns; what a steward does in their name does not count.
                let (Some(u), false) = (s.user, self.game.s.players[p].bot_controlled) else { continue };
                if let Err(e) = achievements::judge(&self.app, u, &self.id, &self.game, p as PlayerId, &events, turned) {
                    eprintln!("match {}: achievements: {e}", self.id);
                }
            }
        }
        for (p, st) in &mut self.streams {
            let view = self.game.view(Some(*p));
            let mine: Vec<Value> = events.iter().filter_map(|e| e.redacted(Some(*p))).collect();
            let d = delta::diff(&st.last, &view);
            if d.is_none() && mine.is_empty() {
                continue;
            }
            st.n += 1;
            st.last = view;
            let msg: Arc<str> = json!({"t": "update", "match": self.id, "stream": st.id, "n": st.n, "d": d, "ev": mine}).to_string().into();
            if st.ring.len() == RING {
                st.ring.pop_front();
            }
            st.ring.push_back((st.n, msg.clone()));
            for c in &self.seats[*p as usize].conns {
                c.send_raw(msg.clone());
            }
        }
        if let Some(o) = self.game.s.outcome.clone() {
            self.finish(&o);
        }
    }

    fn finish(&mut self, o: &Outcome) {
        self.deadline = None;
        self.dirty_room = true;
        let mut order: Vec<&Player> = self.game.s.players[..self.seats.len()].iter().collect();
        let won = self.game.s.side(o.winner);
        order.sort_by_key(|p| (!won.contains(&p.id), !p.alive, std::cmp::Reverse(p.score), p.id));
        let place: BTreeMap<PlayerId, i64> = order.iter().enumerate().map(|(i, p)| (p.id, if won.contains(&p.id) { 1 } else { i as i64 + 1 })).collect();
        let r = (|| -> rusqlite::Result<bool> {
            let mut db = self.app.db.lock();
            let tx = db.transaction()?;
            let n = tx.execute(
                "UPDATE matches SET status='finished', winner_seat=?2, victory=?3, updated_ms=?4 WHERE id=?1 AND status<>'finished'",
                params![self.id, o.winner, o.condition, now_ms()],
            )?;
            if n == 0 {
                return Ok(false);
            }
            for (p, pos) in &place {
                tx.execute("UPDATE match_players SET score=?3, placement=?4 WHERE match_id=?1 AND seat=?2", params![self.id, p, self.game.s.player(*p).score, pos])?;
            }
            tx.commit()?;
            Ok(true)
        })();
        match r {
            Ok(false) => {}
            Ok(true) => {
                // Everyone on the winning side has won, if they were still there to see it.
                for &w in won.iter().filter(|_| self.counts) {
                    let Some(u) = self.seats[w as usize].user.filter(|_| !self.game.s.player(w).bot_controlled) else { continue };
                    if let Err(e) = achievements::judge_win(&self.app, u, w, &self.id, &self.game, self.humans) {
                        eprintln!("match {}: achievements: {e}", self.id);
                    }
                }
                // The win counts only after the match has been re-simulated and checked.
                tokio::spawn(integrity::conclude(self.app.clone(), self.id.clone()));
            }
            Err(e) => eprintln!("match {}: could not record the result: {e}", self.id),
        }
    }

    fn room(&self) -> Value {
        let left = self.deadline.map(|d| d.saturating_duration_since(Instant::now())).or(self.frozen).map(|d| d.as_millis() as u64);
        let seats: Vec<Value> = self
            .seats
            .iter()
            .enumerate()
            .map(|(i, s)| json!({"seat": i, "human": s.user.is_some(), "connected": !s.conns.is_empty(), "steward": s.steward_since.is_some()}))
            .collect();
        json!({"t": "room", "match": self.id, "name": self.name, "host": self.seat_of(self.host), "paused": self.paused, "votes": self.votes, "left_ms": left,
            "turn_seconds": self.opts.turn_seconds, "on_disconnect": self.opts.on_disconnect, "seats": seats, "finished": self.game.s.outcome.is_some()})
    }

    fn tell_all(&self, v: &Value) {
        let s: Arc<str> = v.to_string().into();
        for c in self.seats.iter().flat_map(|s| &s.conns) {
            c.send_raw(s.clone());
        }
    }

    /// Restarts the turn clock when the set of people we wait for changes, and republishes
    /// the room when anything about it moved.
    fn sync_room(&mut self) {
        let waiting: Vec<PlayerId> = self.game.s.majors().filter(|p| p.phase == TurnPhase::WarActive).map(|p| p.id).collect();
        let key = (self.game.s.turn, waiting);
        if key != self.clock_key {
            self.clock_key = key;
            self.frozen = None;
            let full = Duration::from_millis(self.opts.turn_seconds as u64 * if self.app.cfg.fast_clock { 10 } else { 1000 });
            self.deadline = None;
            if self.opts.turn_seconds > 0 && self.game.s.outcome.is_none() {
                if self.paused {
                    self.frozen = Some(full);
                } else {
                    self.deadline = Some(Instant::now() + full);
                }
            }
            self.dirty_room = true;
        }
        if std::mem::take(&mut self.dirty_room) {
            self.tell_all(&self.room());
        }
    }
}

// ---------- read-only questions ----------

pub fn answer(g: &Game, p: PlayerId, q: Query) -> Result<Value, String> {
    Ok(match q {
        Query::Reach { unit } => {
            let u = g.own_unit(p, unit)?;
            let occ = g.occupancy(Some(p));
            let tiles: Vec<u32> = g.reachable(u, &occ).into_keys().filter(|&t| t != u.tile).collect();
            let targets: Vec<u32> = g.s.grid.range(u.tile, g.unit_range(u)).into_iter().filter(|&t| g.can_attack(u, t).is_ok()).collect();
            let improve: Vec<&str> = {
                let eng = g.unit_has(u, "engineer");
                let ok = g.unit_has(u, "builds") || eng;
                let list = g.rs.src.terrain.improvement.iter().enumerate();
                list.filter(|(i, _)| ok && g.can_improve(p, u.tile, *i as u8, eng).is_ok()).map(|(_, d)| d.id.as_str()).collect()
            };
            json!({"unit": unit, "tiles": tiles, "targets": targets, "improve": improve, "settle": g.can_settle(p, u.tile).err()})
        }
        Query::Path { unit, to } => {
            let u = g.own_unit(p, unit)?;
            if to as usize >= g.s.grid.len() {
                return Err("off the map".into());
            }
            let mut b = Budget { nodes_left: 12_000, per_search: 12_000 };
            let path = g.find_path(u, to, &g.occupancy(Some(p)), &mut b, false).ok_or("no path")?;
            json!({"unit": unit, "steps": path.steps, "turns": path.turns})
        }
        Query::Preview { unit, target } => serde_json::to_value(g.preview_attack(p, unit, target)?).unwrap(),
        Query::City { city } => g.city_details(p, city)?,
        Query::Land { tiles } => json!(tiles.iter().take(1500).filter_map(|&t| g.land(p, t).map(|(y, c, d)| (t, y, c, d))).collect::<Vec<_>>()),
        Query::Advice => serde_json::to_value(ai_bots::advise(g, p)).unwrap(),
        Query::Diplomacy { target } => g.diplomacy_details(p, target)?,
        Query::Missions { spy } => {
            let list: Vec<Value> = g
                .rs
                .src
                .espionage
                .mission
                .iter()
                .map(|m| match g.preview_mission(p, spy, &m.id) {
                    Ok(o) => json!({"id": m.id, "odds": o}),
                    Err(e) => json!({"id": m.id, "blocked": e}),
                })
                .collect();
            json!({"spy": spy, "missions": list})
        }
        Query::Routes { unit } => {
            let mut out = vec![];
            for c in g.s.cities.values().filter(|c| g.s.player(p).explored.get(c.tile)) {
                if let Ok((from, path)) = g.check_route(p, unit, c.id) {
                    let (y, _) = g.route_yields(p, from, c.id, path.len() as i64);
                    out.push(json!({"city": c.id, "name": c.name, "owner": c.owner, "yields": y.array(), "length": path.len(), "path": path}));
                }
            }
            json!({"unit": unit, "routes": out})
        }
    })
}
