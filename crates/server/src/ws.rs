//! One multiplexed WebSocket per client. The first message authenticates, so tokens never
//! appear in URLs or logs.

use crate::app::{App, Conn};
use crate::auth;
use crate::matches::{self, Control, Msg, Query};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::http::HeaderMap;
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use sim_core::Command;
use std::collections::BTreeSet;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
enum In {
    Auth { token: String },
    Join { r#match: String, #[serde(default)] stream: Option<String>, #[serde(default)] n: u64 },
    Leave { r#match: String },
    Cmd { r#match: String, key: String, command: Command },
    Query { r#match: String, id: Value, q: Query },
    Pause { r#match: String },
    Resume { r#match: String },
    Chat { r#match: String, text: String },
    Ping { #[serde(default)] at: Value },
}

pub async fn upgrade(State(app): State<Arc<App>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let forwarded = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).and_then(|v| v.rsplit(',').next()).map(|v| v.trim().to_string());
    let address = app.address_tag(&forwarded.filter(|_| app.cfg.trust_proxy).unwrap_or(peer.ip().to_string()));
    ws.max_message_size(64 * 1024).on_upgrade(move |s| serve(app, s, address))
}

async fn serve(app: Arc<App>, socket: WebSocket, address: String) {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let (mut out, mut input) = socket.split();
    let hello = tokio::time::timeout(Duration::from_secs(10), input.next()).await;
    let user = match hello {
        Ok(Some(Ok(Message::Text(t)))) => match serde_json::from_str::<In>(&t) {
            Ok(In::Auth { token }) => auth::by_token(&app, &token),
            _ => None,
        },
        _ => None,
    };
    let Some(user) = user else {
        let _ = out.send(Message::Text(json!({"t": "denied"}).to_string().into())).await;
        return;
    };
    let (tx, mut rx) = mpsc::channel::<Arc<str>>(256);
    let conn = Conn { id: NEXT.fetch_add(1, Ordering::Relaxed), tx };
    conn.send(&json!({"t": "hello", "user": user.id, "name": user.name}));
    app.connect(user.id, conn.clone());

    let mut joined: BTreeSet<String> = BTreeSet::new();
    let mut last_heard = Instant::now();
    let mut beat = tokio::time::interval(Duration::from_secs(20));
    // Token bucket: bursts of clicks are fine, floods are not.
    let (mut tokens, mut refilled) = (60.0f64, Instant::now());
    loop {
        tokio::select! {
            m = rx.recv() => {
                let Some(m) = m else { break };
                if out.send(Message::Text(m.to_string().into())).await.is_err() { break }
            }
            _ = beat.tick() => {
                if last_heard.elapsed() > Duration::from_secs(60) || out.send(Message::Ping(Default::default())).await.is_err() { break }
            }
            m = input.next() => {
                let text = match m {
                    Some(Ok(Message::Text(t))) => t,
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    Some(Ok(_)) => { last_heard = Instant::now(); continue }
                };
                last_heard = Instant::now();
                tokens = (tokens + refilled.elapsed().as_secs_f64() * 25.0).min(60.0) - 1.0;
                refilled = Instant::now();
                if tokens < 0.0 {
                    conn.send(&json!({"t": "error", "error": "slow down"}));
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
                match serde_json::from_str::<In>(&text) {
                    Ok(m) => receive(&app, &user, &address, &conn, &mut joined, m).await,
                    Err(e) => conn.send(&json!({"t": "error", "error": format!("bad message: {e}")})),
                }
            }
        }
        if conn.tx.capacity() == 0 {
            // Too far behind to catch up in order; a reconnect resumes or resyncs cleanly.
            break;
        }
    }
    for m in joined {
        if let Ok(h) = matches::handle(&app, &m).await {
            h.send(Msg::Leave { conn: conn.id }).await;
        }
    }
    app.disconnect(user.id, conn.id);
}

async fn receive(app: &Arc<App>, user: &auth::User, address: &str, conn: &Conn, joined: &mut BTreeSet<String>, m: In) {
    let (id, msg) = match m {
        In::Auth { .. } => return,
        In::Ping { at } => return conn.send(&json!({"t": "pong", "at": at})),
        In::Join { r#match, stream, n } => {
            let (reply, got) = oneshot::channel();
            let sent = match matches::handle(app, &r#match).await {
                Ok(h) => h.send(Msg::Join { conn: conn.clone(), user: user.id, address: address.into(), since: stream.map(|s| (s, n)), reply }).await,
                Err(e) => return conn.send(&json!({"t": "join_failed", "match": r#match, "error": e.1})),
            };
            if sent && got.await == Ok(true) {
                joined.insert(r#match);
            } else {
                conn.send(&json!({"t": "join_failed", "match": r#match, "error": "You are not in this match."}));
            }
            return;
        }
        In::Leave { r#match } => {
            joined.remove(&r#match);
            (r#match, Msg::Leave { conn: conn.id })
        }
        In::Cmd { r#match, key, command } => (r#match, Msg::Command { conn: conn.clone(), user: user.clone(), key, command }),
        In::Query { r#match, id, q } => (r#match, Msg::Query { conn: conn.clone(), user: user.id, id, q }),
        In::Pause { r#match } => (r#match, Msg::Control { user: user.id, what: Control::Pause }),
        In::Resume { r#match } => (r#match, Msg::Control { user: user.id, what: Control::Resume }),
        In::Chat { r#match, text } => (r#match, Msg::Chat { user: user.clone(), text }),
    };
    match matches::handle(app, &id).await {
        Ok(h) => {
            h.send(msg).await;
        }
        Err(e) => conn.send(&json!({"t": "error", "error": e.1})),
    }
}
