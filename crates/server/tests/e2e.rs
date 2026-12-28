//! Drives the real server over HTTP and WebSocket.

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use server::{api, App, Config};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_tungstenite::{tungstenite::Message, MaybeTlsStream, WebSocketStream};

struct Server {
    base: String,
    app: Arc<App>,
    db: String,
}
fn temp_db(name: &str) -> String {
    let p = std::env::temp_dir().join(format!("civ-e2e-{}-{name}.db", std::process::id()));
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", p.display()));
    }
    p.display().to_string()
}
async fn boot(db: String) -> Server {
    let app = App::new(Config { data: "../../data".into(), web: "../../web/dist".into(), db: db.clone(), fast_clock: true, trust_proxy: false, admins: vec!["judge".into()] }).unwrap();
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = l.local_addr().unwrap().to_string();
    let r = api::router(app.clone());
    tokio::spawn(async move { axum::serve(l, r.into_make_service_with_connect_info::<std::net::SocketAddr>()).await.unwrap() });
    Server { base, app, db }
}

struct Client {
    http: reqwest::Client,
    base: String,
    token: String,
    name: String,
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    keys: u32,
    /// Local copy of the view, maintained from deltas exactly like the browser does.
    view: Value,
    stream: String,
    n: u64,
    events: Vec<Value>,
    room: Value,
}

impl Client {
    async fn new(s: &Server, name: &str) -> Client {
        let http = reqwest::Client::new();
        let body = json!({"name": name, "password": format!("test-only-{name}")});
        let mut r: Value = http.post(format!("http://{}/api/register", s.base)).json(&body).send().await.unwrap().json().await.unwrap();
        if r["token"].is_null() {
            r = http.post(format!("http://{}/api/login", s.base)).json(&body).send().await.unwrap().json().await.unwrap();
        }
        let token = r["token"].as_str().expect("signed in").to_string();
        let ws = Self::socket(&s.base, &token).await;
        Client { http, base: s.base.clone(), token, name: name.into(), ws, keys: 0, view: Value::Null, stream: String::new(), n: 0, events: vec![], room: Value::Null }
    }
    async fn socket(base: &str, token: &str) -> WebSocketStream<MaybeTlsStream<TcpStream>> {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{base}/ws")).await.unwrap();
        ws.send(Message::Text(json!({"t": "auth", "token": token}).to_string().into())).await.unwrap();
        ws
    }
    async fn reconnect(&mut self) {
        self.ws = Self::socket(&self.base, &self.token).await;
    }
    async fn call(&self, method: &str, path: &str, body: Value) -> (u16, Value) {
        let url = format!("http://{}/api{path}", self.base);
        let r = if method == "GET" { self.http.get(url) } else { self.http.post(url).json(&body) };
        let r = r.bearer_auth(&self.token).send().await.unwrap();
        (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
    }
    async fn get(&self, p: &str) -> Value {
        let (s, v) = self.call("GET", p, Value::Null).await;
        assert_eq!(s, 200, "GET {p}: {v}");
        v
    }
    async fn post(&self, p: &str, b: Value) -> Value {
        let (s, v) = self.call("POST", p, b).await;
        assert_eq!(s, 200, "POST {p}: {v}");
        v
    }
    async fn say(&mut self, v: Value) {
        self.ws.send(Message::Text(v.to_string().into())).await.unwrap();
    }
    async fn recv(&mut self) -> Value {
        loop {
            let m = tokio::time::timeout(Duration::from_secs(20), self.ws.next()).await.unwrap_or_else(|_| panic!("{}: timed out", self.name)).unwrap().unwrap();
            if let Message::Text(t) = m {
                let v: Value = serde_json::from_str(&t).unwrap();
                match v["t"].as_str().unwrap() {
                    "state" => {
                        self.view = v["view"].clone();
                        self.stream = v["stream"].as_str().unwrap().into();
                        self.n = v["n"].as_u64().unwrap();
                    }
                    "update" => {
                        assert_eq!(v["stream"], json!(self.stream));
                        assert_eq!(v["n"].as_u64().unwrap(), self.n + 1, "gap in the stream");
                        self.n += 1;
                        if !v["d"].is_null() {
                            sim_core::delta::patch(&mut self.view, &v["d"]).unwrap();
                        }
                        self.events.extend(v["ev"].as_array().unwrap().iter().cloned());
                    }
                    "room" => self.room = v.clone(),
                    _ => {}
                }
                return v;
            }
        }
    }
    async fn until(&mut self, what: &str, f: impl Fn(&Client, &Value) -> bool) -> Value {
        for _ in 0..4000 {
            let v = self.recv().await;
            if f(self, &v) {
                return v;
            }
        }
        panic!("{}: never saw {what}", self.name)
    }
    async fn join(&mut self, m: &str) {
        self.say(json!({"t": "join", "match": m})).await;
        self.until("state", |_, v| v["t"] == "state").await;
    }
    async fn cmd(&mut self, m: &str, command: Value) -> Value {
        self.keys += 1;
        let key = format!("{}-{}", self.name, self.keys);
        self.say(json!({"t": "cmd", "match": m, "key": key, "command": command})).await;
        self.until("ack", |_, v| v["t"] == "ack" && v["key"] == json!(key)).await
    }
    async fn ask(&mut self, m: &str, q: Value) -> Value {
        self.say(json!({"t": "query", "match": m, "id": 1, "q": q})).await;
        self.until("answer", |_, v| v["t"] == "answer").await
    }
    fn turn(&self) -> u64 {
        self.view["turn"].as_u64().unwrap()
    }
    fn my_unit(&self, kind: &str) -> Option<Value> {
        let me = &self.view["pov"];
        self.view["units"].as_object().unwrap().values().find(|u| &u["owner"] == me && u["kind"].as_str().unwrap().contains(kind)).cloned()
    }
}

async fn start(host: &mut Client, others: &mut [&mut Client], settings: Value, bots: usize) -> String {
    let l = host.post("/lobbies", json!({"settings": settings, "bots": bots})).await;
    let id = l["lobby"]["id"].as_str().unwrap().to_string();
    for o in others.iter_mut() {
        o.post(&format!("/lobbies/{id}"), json!({"type": "join"})).await;
        o.post(&format!("/lobbies/{id}"), json!({"type": "ready", "ready": true})).await;
    }
    host.post(&format!("/lobbies/{id}"), json!({"type": "start"})).await["match"].as_str().unwrap().to_string()
}

#[tokio::test(flavor = "multi_thread")]
async fn accounts_and_friends() {
    let s = boot(temp_db("social")).await;
    let mut a = Client::new(&s, "alice").await;
    let b = Client::new(&s, "bob").await;
    let c = Client::new(&s, "carol").await;

    let bad = a.http.post(format!("http://{}/api/login", s.base)).json(&json!({"name": "alice", "password": "wrong-password"})).send().await.unwrap();
    assert_eq!(bad.status(), 401);
    assert_eq!(a.http.get(format!("http://{}/api/me", s.base)).send().await.unwrap().status(), 401);
    assert_eq!(a.http.post(format!("http://{}/api/register", s.base)).json(&json!({"name": "ALICE", "password": "long-enough"})).send().await.unwrap().status(), 409);

    a.post("/friends", json!({"name": "bob", "action": "request"})).await;
    assert_eq!(b.get("/friends").await["incoming"][0]["name"], "alice");
    b.post("/friends", json!({"name": "alice", "action": "accept"})).await;
    let f = a.get("/friends").await;
    assert_eq!(f["friends"][0]["name"], "bob");
    assert_eq!(f["friends"][0]["status"], "online");
    // Declined requests vanish; blocks stop new ones.
    c.post("/friends", json!({"name": "alice", "action": "request"})).await;
    a.post("/friends", json!({"name": "carol", "action": "decline"})).await;
    a.post("/friends", json!({"name": "carol", "action": "block"})).await;
    assert_eq!(c.call("POST", "/friends", json!({"name": "alice", "action": "request"})).await.0, 400);

    // Invites reach friends live, and only friends.
    let l = b.post("/lobbies", json!({})).await;
    let id = l["lobby"]["id"].as_str().unwrap().to_string();
    b.post(&format!("/lobbies/{id}"), json!({"type": "invite", "name": "alice"})).await;
    let inv = a.until("invite", |_, v| v["t"] == "invite").await;
    assert_eq!(inv["from"], "bob");
    assert_eq!(b.call("POST", &format!("/lobbies/{id}"), json!({"type": "invite", "name": "carol"})).await.0, 400);
    assert!(a.get("/lobbies").await.as_array().unwrap().iter().any(|l| l["invited"] == true));
    assert_eq!(c.call("GET", &format!("/lobbies/{id}"), Value::Null).await.0, 404, "lobby details are for members");

    drop(b);
    a.until("offline presence", |_, v| v["t"] == "presence" && v["status"] == "offline").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn solo_match_save_replay_verify() {
    let s = boot(temp_db("solo")).await;
    let mut a = Client::new(&s, "solo").await;
    let m = start(&mut a, &mut [], json!({"map_size": "duel", "speed": "quick", "seed": 7}), 1).await;
    a.join(&m).await;

    let settler = a.my_unit("settler").unwrap();
    // Same key twice: applied once, acknowledged twice.
    for _ in 0..2 {
        a.say(json!({"t": "cmd", "match": m, "key": "found-1", "command": {"type": "found", "unit": settler["id"]}})).await;
        let r = a.until("ack", |_, v| v["t"] == "ack").await;
        assert_eq!(r["ok"], true, "{r}");
    }
    assert_eq!(a.view["cities"].as_object().unwrap().len(), 1);
    let city: u64 = a.view["cities"].as_object().unwrap().keys().next().unwrap().parse().unwrap();
    // Illegal and forged commands are refused with a reason.
    let r = a.cmd(&m, json!({"type": "set_controller", "bot": true})).await;
    assert_eq!(r["ok"], false);
    // ...and forging one leaves a mark that only an admin can read.
    let judge = Client::new(&s, "judge").await;
    assert_eq!(judge.get("/integrity").await[0]["kind"], "forged_command");
    assert_eq!(a.call("GET", "/integrity", Value::Null).await.0, 404);
    // Founding that city earned something, with progress kept for the rest.
    let cabinet = a.get("/achievements").await;
    let find = |id: &str| cabinet.as_array().unwrap().iter().find(|x| x["id"] == id).unwrap().clone();
    assert!(find("first_city")["earned"].is_i64() && find("win_any")["earned"].is_null());
    assert_eq!(find("win_small")["name"], "Secret");
    let r = a.cmd(&m, json!({"type": "move", "unit": 999999, "to": 1})).await;
    assert!(!r["error"].as_str().unwrap().is_empty());

    let opts = a.ask(&m, json!({"type": "city", "city": city})).await;
    let item = opts["data"]["options"][0]["item"].clone();
    assert_eq!(a.cmd(&m, json!({"type": "queue", "city": city, "items": [item]})).await["ok"], true);
    let w = a.my_unit("").unwrap();
    assert_eq!(a.ask(&m, json!({"type": "reach", "unit": w["id"]})).await["ok"], true);

    let save = a.post(&format!("/matches/{m}/saves"), json!({"name": "early days"})).await;
    while a.turn() < 14 {
        let t = a.turn();
        assert_eq!(a.cmd(&m, json!({"type": "end_turn"})).await["ok"], true);
        assert!(a.turn() > t, "bots should finish at once in solo play");
    }
    // The patched local view equals a fresh one from the server.
    let local = a.view.clone();
    a.say(json!({"t": "join", "match": m})).await;
    a.until("state", |_, v| v["t"] == "state").await;
    assert_eq!(local, a.view);

    // Redaction: nothing on the wire about people we have not met.
    let text = a.view.to_string();
    assert!(!text.contains("seen_by"));
    for p in a.view["players"].as_array().unwrap() {
        if p["met"] == false {
            assert!(p.get("name").is_none() && p.get("civ").is_none() && p.get("gold").is_none());
        }
    }

    let v = a.post(&format!("/matches/{m}/verify"), json!({})).await;
    assert_eq!(v["ok"], true, "{v}");
    let tl = a.get(&format!("/matches/{m}/timeline")).await;
    assert_eq!(tl["frames"].as_array().unwrap().len(), 14);
    let f = a.get(&format!("/matches/{m}/frames/5?pov=0")).await;
    assert_eq!((f["verified"].clone(), f["view"]["turn"].clone()), (json!(true), json!(6)));
    assert_eq!(a.call("GET", &format!("/matches/{m}/frames/5?pov=1"), Value::Null).await.0, 403);
    assert_eq!(a.call("GET", &format!("/matches/{m}/frames/5"), Value::Null).await.0, 403);
    assert_eq!(a.call("GET", &format!("/matches/{m}/frames/99?pov=0"), Value::Null).await.0, 404);

    // Autosave exists, and the manual save branches into a working new match.
    let saves = a.get(&format!("/matches/{m}/saves")).await;
    assert!(saves.as_array().unwrap().iter().any(|x| x["auto"] == true));
    let r = a.post(&format!("/saves/{}/restore", save["id"].as_i64().unwrap()), json!({})).await;
    let m2 = r["match"].as_str().unwrap().to_string();
    a.join(&m2).await;
    assert_eq!(a.turn(), 1);
    a.cmd(&m2, json!({"type": "end_turn"})).await;
    let v = a.post(&format!("/matches/{m2}/verify"), json!({})).await;
    assert_eq!((v["ok"].clone(), v["replayed"].clone()), (json!(true), json!(true)));
    // A server update must not turn honest matches into failed audits.
    s.app.db.lock().execute("UPDATE matches SET engine='mixed' WHERE id=?1", [&m2]).unwrap();
    let v = a.post(&format!("/matches/{m2}/verify"), json!({})).await;
    assert_eq!((v["ok"].clone(), v["replayed"].clone()), (json!(true), json!(false)));
    s.app.db.lock().execute("UPDATE matches SET engine=?2 WHERE id=?1", [m2.as_str(), sim_core::ruleset::ENGINE]).unwrap();
    assert_eq!(a.get(&format!("/matches/{m}/export/archive")).await["format"], "civ-archive");

    // Tampering with a stored command is caught.
    s.app.db.lock().execute("UPDATE command_envelopes SET timestamp_ms=timestamp_ms+1 WHERE match_id=?1 AND seq=3", [&m]).unwrap();
    let v = a.post(&format!("/matches/{m}/verify"), json!({})).await;
    assert_eq!((v["ok"].clone(), v["bad_signatures"].clone()), (json!(false), json!(1)));
}

#[tokio::test(flavor = "multi_thread")]
async fn server_restart_keeps_the_match() {
    let s = boot(temp_db("restart")).await;
    let mut a = Client::new(&s, "phoenix").await;
    let m = start(&mut a, &mut [], json!({"map_size": "duel", "seed": 3}), 1).await;
    a.join(&m).await;
    for _ in 0..3 {
        a.cmd(&m, json!({"type": "end_turn"})).await;
    }
    let u = a.my_unit("settler").unwrap();
    // Mid-turn progress must survive too.
    assert_eq!(a.cmd(&m, json!({"type": "found", "unit": u["id"]})).await["ok"], true);
    let before = a.view.clone();
    let s2 = boot(s.db.clone()).await;
    let mut b = Client::new(&s2, "phoenix").await;
    b.join(&m).await;
    assert_eq!(before, b.view);
}

#[tokio::test(flavor = "multi_thread")]
async fn humans_pause_drop_and_resume() {
    let s = boot(temp_db("humans")).await;
    let mut a = Client::new(&s, "anna").await;
    let mut b = Client::new(&s, "bert").await;
    let m = start(&mut a, &mut [&mut b], json!({"map_size": "duel", "public": true, "seed": 5}), 0).await;
    a.join(&m).await;
    b.join(&m).await;

    // Simultaneous turns: the world waits for both.
    a.cmd(&m, json!({"type": "end_turn"})).await;
    assert_eq!(a.turn(), 1);
    b.cmd(&m, json!({"type": "end_turn"})).await;
    a.until("turn 2", |c, _| c.view["turn"] == 2).await;

    // The guest's lone vote is not a majority; the host's word is enough.
    b.say(json!({"t": "pause", "match": m})).await;
    b.until("vote", |_, v| v["t"] == "room" && v["votes"].as_array().unwrap().len() == 1 && v["paused"] == false).await;
    a.say(json!({"t": "pause", "match": m})).await;
    b.until("pause", |_, v| v["t"] == "room" && v["paused"] == true).await;
    assert!(b.cmd(&m, json!({"type": "end_turn"})).await["error"].as_str().unwrap().contains("paused"));
    a.say(json!({"t": "resume", "match": m})).await;
    b.until("resume", |_, v| v["t"] == "room" && v["paused"] == false).await;

    // Bert drops. A steward takes over after the grace window and keeps the game moving.
    let (stream, n) = (b.stream.clone(), b.n);
    b.ws.close(None).await.unwrap();
    a.until("steward", |c, _| c.view["players"][1]["bot"] == true || c.events.iter().any(|e| e["kind"] == "controller")).await;
    a.cmd(&m, json!({"type": "end_turn"})).await;
    a.until("turn 3", |c, _| c.view["turn"] == 3).await;

    // Bert returns with the last number they saw and gets just the missing updates.
    b.reconnect().await;
    b.say(json!({"t": "join", "match": m, "stream": stream, "n": n})).await;
    b.until("resumed", |_, v| v["t"] == "resumed").await;
    b.until("control back", |c, _| c.view["turn"] == 3 && c.view["players"][1]["bot"] == false).await;
    let log = b.get(&format!("/matches/{m}/bots")).await;
    assert!(log.as_array().unwrap().iter().any(|d| d["stance"] == "caretaker" && !d["reason"].as_str().unwrap().is_empty()));
    let patched = b.view.clone();
    b.join(&m).await;
    assert_eq!(patched, b.view);

    // Outsiders get nothing.
    let mut c = Client::new(&s, "carl").await;
    c.say(json!({"t": "join", "match": m})).await;
    c.until("refusal", |_, v| v["t"] == "join_failed").await;
    assert_eq!(c.call("GET", &format!("/matches/{m}/timeline"), Value::Null).await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn finished_match_opens_every_viewpoint_and_counts_the_win() {
    let s = boot(temp_db("finish")).await;
    let mut a = Client::new(&s, "winner").await;
    let mut b = Client::new(&s, "loser").await;
    let m = start(&mut a, &mut [&mut b], json!({"map_size": "duel", "speed": "quick", "seed": 9}), 0).await;
    a.join(&m).await;
    b.join(&m).await;
    // Abandon the loser's only units: a player with nothing left is eliminated.
    let ids: Vec<Value> = b.view["units"].as_object().unwrap().values().filter(|u| u["owner"] == 1).map(|u| u["id"].clone()).collect();
    for id in ids {
        assert_eq!(b.cmd(&m, json!({"type": "disband", "unit": id})).await["ok"], true);
    }
    let u = a.my_unit("settler").unwrap();
    a.cmd(&m, json!({"type": "found", "unit": u["id"]})).await;
    a.cmd(&m, json!({"type": "end_turn"})).await;
    b.cmd(&m, json!({"type": "end_turn"})).await;
    a.until("outcome", |c, _| !c.view["outcome"].is_null()).await;
    a.until("closing room", |_, v| v["t"] == "room" && v["finished"] == true).await;

    let tl = a.get(&format!("/matches/{m}/timeline")).await;
    assert_eq!(tl["finished"], true);
    let last = tl["frames"].as_array().unwrap().len() - 1;
    for pov in ["", "?pov=0", "?pov=1"] {
        assert_eq!(a.get(&format!("/matches/{m}/frames/{last}{pov}")).await["verified"], true);
    }
    // Results count once the audit has passed.
    let r = a.until("audited result", |_, v| v["t"] == "result").await;
    assert_eq!(r["audited"], true, "{r}");
    let (w, l) = (a.get("/me").await, a.get("/profile/loser").await);
    assert_eq!((l["wins"].clone(), l["games"].clone()), (json!(0), json!(1)));
    assert_eq!(w["wins"], 1);
    assert_eq!(w["history"][0]["placement"], 1);
    assert_eq!(a.post(&format!("/matches/{m}/verify"), json!({})).await["ok"], true);
}

#[tokio::test(flavor = "multi_thread")]
async fn turn_timer_ends_the_turn() {
    let s = boot(temp_db("timer")).await;
    let mut a = Client::new(&s, "slow").await;
    let m = start(&mut a, &mut [], json!({"map_size": "duel", "seed": 2, "turn_seconds": 60}), 1).await;
    a.join(&m).await;
    a.until("clock", |_, v| v["t"] == "room" && v["left_ms"].as_u64().is_some_and(|x| x > 100)).await;
    a.until("timer", |c, _| c.view["turn"] == 2).await;
    let source: String = s.app.db.lock().query_row("SELECT source FROM command_envelopes WHERE match_id=?1 AND player_id=0", [&m], |r| r.get(0)).unwrap();
    assert_eq!(source, "timer");
}
