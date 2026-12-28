//! Pure, deterministic 4X simulation. See docs/ARCHITECTURE.md.

pub mod automate;
pub mod bits;
pub mod city;
pub mod climate;
pub mod combat;
pub mod command;
pub mod delta;
pub mod diplomacy;
pub mod effects;
pub mod espionage;
pub mod game;
pub mod hex;
pub mod mapgen;
pub mod memo;
pub mod modifiers;
pub mod path;
pub mod replay;
pub mod roads;
pub mod research;
pub mod rng;
pub mod ruleset;
pub mod society;
pub mod state;
pub mod statecraft;
mod stronghold;
pub mod trade;
pub mod turns;
pub mod victory;
pub mod view;
pub mod works;

pub use command::Command;
pub use game::{Event, Game};
pub use replay::CommandEnvelope;
pub use ruleset::Ruleset;
