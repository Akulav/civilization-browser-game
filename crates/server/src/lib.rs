//! Authoritative game server. See docs/ARCHITECTURE.md for the protocol.
pub mod achievements;
pub mod api;
pub mod app;
pub mod auth;
pub mod db;
pub mod integrity;
pub mod lobby;
pub mod matches;
pub mod replays;
pub mod social;
pub mod util;
pub mod ws;

pub use app::{App, Config};
