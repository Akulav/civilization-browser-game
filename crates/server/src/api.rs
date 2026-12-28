//! REST surface. Anything live goes over the WebSocket instead.

use crate::app::App;
use crate::auth::{self, Credentials, User};
use crate::lobby::{self, LobbyAction, Settings};
use crate::util::*;
use crate::{achievements, integrity, replays, social, ws};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{header, HeaderValue};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sim_core::ruleset::{Ruleset, TreeKind};
use std::sync::Arc;
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

type Ax = State<Arc<App>>;
type R = ApiResult<Json<Value>>;

const CSP: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

pub fn router(app: Arc<App>) -> Router {
    let api = Router::new()
        .route("/register", post(|State(a): Ax, Json(c): Json<Credentials>| async move { session(auth::register(&a, c).await) }))
        .route("/login", post(|State(a): Ax, Json(c): Json<Credentials>| async move { session(auth::login(&a, c).await) }))
        .route("/logout", post(|State(a): Ax, u: User| async move { auth::logout(&a, &u).map(|_| Json(json!({}))) }))
        .route("/me", get(|State(a): Ax, u: User| async move { social::profile(&a, &u.name).map(Json) }))
        .route("/profile/{name}", get(|State(a): Ax, _: User, Path(n): Path<String>| async move { social::profile(&a, &n).map(Json) }))
        .route("/friends", get(|State(a): Ax, u: User| async move { social::list(&a, u.id).map(Json) }).post(friend))
        .route("/ruleset", get(|State(a): Ax| async move { ruleset(&a, &a.ruleset.hash) }))
        .route("/ruleset/{hash}", get(|State(a): Ax, Path(h): Path<String>| async move { ruleset(&a, &h) }))
        .route("/lobbies", get(|State(a): Ax, u: User| async move { Json(lobby::list(&a, u.id)) }).post(new_lobby))
        .route("/lobbies/{id}", get(get_lobby).post(|State(a): Ax, u: User, Path(id): Path<String>, Json(b): Json<LobbyAction>| async move { lobby::act(&a, &u, &id, b).await.map(Json) }))
        .route("/matches", get(|State(a): Ax, u: User| async move { replays::my_matches(&a, u.id).map(Json) }))
        .route("/matches/{id}/timeline", get(|State(a): Ax, u: User, Path(id): Path<String>| async move { replays::timeline(&a, u.id, &id).map(Json) }))
        .route("/matches/{id}/frames/{idx}", get(frame))
        .route("/matches/{id}/verify", post(|State(a): Ax, u: User, Path(id): Path<String>| async move { replays::verify(&a, u.id, &id).await.map(Json) }))
        .route("/matches/{id}/bots", get(|State(a): Ax, u: User, Path(id): Path<String>| async move { replays::bot_log(&a, u.id, &id).map(Json) }))
        .route("/matches/{id}/saves", get(|State(a): Ax, u: User, Path(id): Path<String>| async move { replays::saves(&a, u.id, &id).map(Json) }).post(save))
        .route("/matches/{id}/report", post(report))
        .route("/achievements", get(|State(a): Ax, u: User| async move { achievements::cabinet(&a, u.id, true).map(Json) }))
        .route("/integrity", get(|State(a): Ax, u: User| async move { integrity::overview(&a, &u).map(Json) }))
        .route("/saves/{id}/restore", post(|State(a): Ax, u: User, Path(id): Path<i64>| async move { replays::restore(&a, &u, id).map(Json) }))
        .route("/matches/{id}/export/{kind}", get(|State(a): Ax, u: User, Path((id, k)): Path<(String, String)>| async move { replays::export(&a, u.id, &id, &k).await.map(Json) }))
        .fallback(|| async { not_found("No such endpoint.") })
        .layer(DefaultBodyLimit::max(64 * 1024));
    let index = app.cfg.web.join("index.html");
    Router::new()
        .nest("/api", api)
        .route("/ws", get(ws::upgrade))
        // Music, textures and the like may lie beside the built client instead of being copied into it.
        .fallback_service(ServeDir::new(&app.cfg.web).fallback(ServeDir::new(app.cfg.web.join("../public")).fallback(ServeFile::new(index))))
        .layer(CompressionLayer::new())
        .layer(SetResponseHeaderLayer::if_not_present(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP)))
        .layer(SetResponseHeaderLayer::if_not_present(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")))
        .layer(SetResponseHeaderLayer::if_not_present(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer")))
        .with_state(app)
}

fn session(r: ApiResult<(User, String)>) -> R {
    r.map(|(u, token)| Json(json!({"token": token, "id": u.id, "name": u.name})))
}

#[derive(Deserialize)]
struct FriendBody {
    name: String,
    action: social::FriendAction,
}
async fn friend(State(a): Ax, u: User, Json(b): Json<FriendBody>) -> R {
    social::act(&a, &u, &b.name, b.action).map(Json)
}

#[derive(Deserialize)]
struct NewLobby {
    #[serde(default)]
    settings: Settings,
    #[serde(default)]
    bots: usize,
}
async fn new_lobby(State(a): Ax, u: User, Json(b): Json<NewLobby>) -> R {
    lobby::create(&a, &u, b.settings, b.bots).map(|l| Json(json!({"lobby": l})))
}
async fn get_lobby(State(a): Ax, u: User, Path(id): Path<String>) -> R {
    let l = a.lobbies.lock().unwrap().get(&id).filter(|l| l.seat_of(u.id).is_some()).cloned();
    l.map(|l| Json(json!({"lobby": l}))).ok_or(not_found("That lobby is gone."))
}

#[derive(Deserialize)]
struct FrameQuery {
    /// Seat number, or absent for the all-seeing view.
    pov: Option<u8>,
}
async fn frame(State(a): Ax, u: User, Path((id, idx)): Path<(String, u32)>, Query(q): Query<FrameQuery>) -> R {
    replays::frame(&a, u.id, &id, idx, q.pov).await.map(Json)
}

#[derive(Deserialize)]
struct Report {
    seat: u8,
    #[serde(default)]
    reason: String,
}
async fn report(State(a): Ax, u: User, Path(id): Path<String>, Json(b): Json<Report>) -> R {
    integrity::report(&a, &u, &id, b.seat, &b.reason).map(Json)
}

#[derive(Deserialize)]
struct SaveBody {
    name: String,
}
async fn save(State(a): Ax, u: User, Path(id): Path<String>, Json(b): Json<SaveBody>) -> R {
    replays::save(&a, u.id, &id, &b.name).await.map(Json)
}

/// Content for the client: the raw pack plus each civ's merged trees. Immutable by hash.
fn ruleset(app: &App, hash: &str) -> Result<Response, ApiError> {
    let rs = app.ruleset_by_hash(hash).map_err(not_found)?;
    let body = client_ruleset(&rs);
    let cache = if hash == app.ruleset.hash { "no-cache" } else { "public, max-age=31536000, immutable" };
    Ok(([(header::CACHE_CONTROL, cache)], Json(body)).into_response())
}

fn client_ruleset(rs: &Ruleset) -> Value {
    let mut trees = Map::new();
    for civ in rs.src.civs.keys() {
        let list = |k| {
            let t = rs.tree(civ, k);
            json!(t.order.iter().map(|n| &t.nodes[n]).collect::<Vec<_>>())
        };
        trees.insert(civ.clone(), json!({"tech": list(TreeKind::Tech), "civic": list(TreeKind::Civic)}));
    }
    json!({"hash": rs.hash, "src": rs.src, "trees": trees})
}
