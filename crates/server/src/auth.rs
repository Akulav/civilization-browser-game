//! Accounts and sessions. Passwords are argon2id; session tokens are stored only as hashes.

use crate::app::App;
use crate::util::*;
use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::FromRequestParts;
use axum::http::{request::Parts, StatusCode};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use std::sync::Arc;

const SESSION_MS: i64 = 30 * 24 * 3600 * 1000;

#[derive(Clone, Debug)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub session: String,
}

#[derive(Deserialize)]
pub struct Credentials {
    pub name: String,
    pub password: String,
}

pub async fn register(app: &Arc<App>, c: Credentials) -> ApiResult<(User, String)> {
    let name = c.name.trim().to_string();
    if !(3..=20).contains(&name.len()) || !name.chars().all(|x| x.is_ascii_alphanumeric() || x == '_' || x == '-') {
        return Err(bad("Names are 3 to 20 letters, digits, - or _."));
    }
    if !(8..=200).contains(&c.password.len()) {
        return Err(bad("Passwords need at least 8 characters."));
    }
    let hash = tokio::task::spawn_blocking(move || Argon2::default().hash_password(c.password.as_bytes(), &SaltString::generate(&mut OsRng)).map(|h| h.to_string()))
        .await
        .unwrap()
        .map_err(|_| bad("That password cannot be used."))?;
    let id = {
        let db = app.db.lock();
        let n = db.execute("INSERT OR IGNORE INTO users(name,password_hash,created_ms) VALUES (?1,?2,?3)", params![name, hash, now_ms()])?;
        if n == 0 {
            return Err(ApiError(StatusCode::CONFLICT, "That name is taken.".into()));
        }
        db.last_insert_rowid()
    };
    open_session(app, id, name)
}

pub async fn login(app: &Arc<App>, c: Credentials) -> ApiResult<(User, String)> {
    let key = c.name.trim().to_lowercase();
    if !app.login_allowed(&key) {
        return Err(ApiError(StatusCode::TOO_MANY_REQUESTS, "Too many attempts. Wait a minute.".into()));
    }
    let row: Option<(i64, String, String)> = app
        .db
        .lock()
        .query_row("SELECT id,name,password_hash FROM users WHERE name=?1", [&key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    // Hash something even for unknown names, so timing does not reveal who exists.
    let stored = row.as_ref().map_or(app.dummy_hash.clone(), |r| r.2.clone());
    let ok = tokio::task::spawn_blocking(move || PasswordHash::new(&stored).is_ok_and(|h| Argon2::default().verify_password(c.password.as_bytes(), &h).is_ok()))
        .await
        .unwrap();
    match row {
        Some((id, name, _)) if ok => {
            app.login_succeeded(&key);
            open_session(app, id, name)
        }
        _ => Err(ApiError(StatusCode::UNAUTHORIZED, "Wrong name or password.".into())),
    }
}

pub fn dummy_hash() -> String {
    Argon2::default().hash_password(b"nobody", &SaltString::generate(&mut OsRng)).unwrap().to_string()
}

fn open_session(app: &App, id: i64, name: String) -> ApiResult<(User, String)> {
    let token = hex(&random_bytes::<32>());
    let session = hex(&random_bytes::<8>());
    let db = app.db.lock();
    db.execute("DELETE FROM sessions WHERE expires_ms < ?1", [now_ms()])?;
    db.execute("INSERT INTO sessions VALUES (?1,?2,?3,?4,?5)", params![session, id, sha256(token.as_bytes()), now_ms(), now_ms() + SESSION_MS])?;
    Ok((User { id, name, session }, token))
}

pub fn by_token(app: &App, token: &str) -> Option<User> {
    app.db
        .lock()
        .query_row(
            "SELECT u.id,u.name,s.id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?1 AND s.expires_ms>?2",
            params![sha256(token.as_bytes()), now_ms()],
            |r| Ok(User { id: r.get(0)?, name: r.get(1)?, session: r.get(2)? }),
        )
        .ok()
}

pub fn logout(app: &App, u: &User) -> ApiResult<()> {
    app.db.lock().execute("DELETE FROM sessions WHERE id=?1", [&u.session])?;
    Ok(())
}

impl FromRequestParts<Arc<App>> for User {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, ApiError> {
        parts
            .headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .and_then(|t| by_token(app, t))
            .ok_or(ApiError(StatusCode::UNAUTHORIZED, "Please sign in.".into()))
    }
}
