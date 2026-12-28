//! Command envelopes, timeline storage units and verification.
//!
//! Two independent records exist for every match:
//!  * envelopes - what was asked, by whom, signed. Re-running them is the audit path.
//!  * events + state deltas + keyframes - what actually happened. Scrubbing uses only these
//!    and never executes rules code, so it cannot drift when code or data change.

use crate::command::Command;
use crate::delta;
use crate::game::*;
use crate::ruleset::Ruleset;
use crate::state::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CommandEnvelope {
    pub match_id: String,
    pub player_id: PlayerId,
    pub turn: u32,
    /// Match-wide, gap-free.
    pub seq: u64,
    pub idempotency_key: String,
    pub timestamp_ms: i64,
    /// `human`, `bot`, `timer` or `system`.
    pub source: String,
    /// `<session id>:<hmac-sha256>` over `signing_bytes`, written by the server.
    pub auth: String,
    pub command: Command,
}

impl CommandEnvelope {
    /// Everything except the signature, in a fixed layout.
    pub fn signing_bytes(&self) -> Vec<u8> {
        let cmd = serde_json::to_string(&self.command).unwrap();
        let parts = [
            self.match_id.clone(),
            self.player_id.to_string(),
            self.turn.to_string(),
            self.seq.to_string(),
            self.idempotency_key.clone(),
            self.timestamp_ms.to_string(),
            self.source.clone(),
            cmd,
        ];
        parts.join("\n")
            .into_bytes()
    }
}

/// One stored step of the timeline: state after `turn` began.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Frame {
    Key(Value),
    Delta(Value),
}

/// Produces frames as a match advances.
pub struct Recorder {
    last: Value,
    since_key: u32,
    interval: u32,
}
impl Recorder {
    pub fn new(g: &Game) -> (Self, Frame) {
        let v = serde_json::to_value(&g.s).unwrap();
        (Recorder { last: v.clone(), since_key: 0, interval: g.rs.rules().turns.snapshot_interval.max(1) }, Frame::Key(v))
    }
    /// Carries on from a stored state. Deltas must start from what is really in storage: a
    /// state written by an older build lacks fields that this one fills in.
    pub fn resume(g: &Game, stored: Value) -> Self {
        Recorder { last: stored, since_key: 0, interval: g.rs.rules().turns.snapshot_interval.max(1) }
    }
    pub fn capture(&mut self, g: &Game) -> Frame {
        let v = serde_json::to_value(&g.s).unwrap();
        self.since_key += 1;
        let f = if self.since_key >= self.interval {
            self.since_key = 0;
            Frame::Key(v.clone())
        } else {
            Frame::Delta(delta::diff(&self.last, &v).unwrap_or_else(|| serde_json::json!([1, {}, []])))
        };
        self.last = v;
        f
    }
}

/// Rebuilds a state from a keyframe followed by consecutive deltas. Also returns it as it was stored.
pub fn rebuild(frames: &[Frame]) -> Res<(GameState, Value)> {
    let mut cur: Option<Value> = None;
    for f in frames {
        match f {
            Frame::Key(v) => cur = Some(v.clone()),
            Frame::Delta(d) => delta::patch(cur.as_mut().ok_or("timeline does not start with a keyframe")?, d)?,
        }
    }
    let raw = cur.ok_or("empty timeline")?;
    Ok((GameState::deserialize(&raw).map_err(|e| e.to_string())?, raw))
}

/// Whether a stored state is the one that `hash` was made from. Builds add fields over time, so
/// if the plain hash differs, those that were not stored are left out and it is taken again.
pub fn genuine(s: &GameState, stored: &Value, hash: &str) -> bool {
    let now = serde_json::to_vec(s).expect("state serialises");
    hash_bytes(&now) == hash || {
        let mut out = Vec::with_capacity(now.len());
        as_stored(&now, &mut 0, Some(stored), &mut out);
        hash_bytes(&out) == hash
    }
}
/// Copies one compact JSON value, dropping object fields that `stored` does not have.
fn as_stored(src: &[u8], at: &mut usize, stored: Option<&Value>, out: &mut Vec<u8>) {
    let text = |at: &mut usize| {
        let from = *at;
        *at += 1;
        while src[*at] != b'"' {
            *at += 1 + (src[*at] == b'\\') as usize;
        }
        *at += 1;
        from..*at
    };
    match src[*at] {
        b'{' => {
            out.push(b'{');
            *at += 1;
            let mut first = true;
            while src[*at] != b'}' {
                *at += (src[*at] == b',') as usize;
                let key = &src[text(at)];
                *at += 1; // the colon
                let name: String = serde_json::from_slice(key).unwrap_or_default();
                match stored.map(|v| v.get(&name)) {
                    Some(None) => as_stored(src, at, None, &mut vec![]),
                    known => {
                        if !std::mem::take(&mut first) {
                            out.push(b',');
                        }
                        out.extend_from_slice(key);
                        out.push(b':');
                        as_stored(src, at, known.flatten(), out);
                    }
                }
            }
            *at += 1;
            out.push(b'}');
        }
        b'[' => {
            out.push(b'[');
            *at += 1;
            let mut i = 0;
            while src[*at] != b']' {
                if src[*at] == b',' {
                    *at += 1;
                    out.push(b',');
                }
                as_stored(src, at, stored.and_then(|v| v.get(i)), out);
                i += 1;
            }
            *at += 1;
            out.push(b']');
        }
        b'"' => out.extend_from_slice(&src[text(at)]),
        _ => {
            let from = *at;
            while !matches!(src[*at], b',' | b'}' | b']') {
                *at += 1;
            }
            out.extend_from_slice(&src[from..*at]);
        }
    }
}

/// Audit path: replays every accepted command from the match config.
pub fn verify(rs: Arc<Ruleset>, config: MatchConfig, log: &[CommandEnvelope]) -> Res<Game> {
    let mut g = Game::new(rs, config)?;
    for (i, e) in log.iter().enumerate() {
        g.events.clear();
        if e.seq != i as u64 {
            return fail(format!("gap in the command log at {i}"));
        }
        if e.turn != g.s.turn {
            return fail(format!("command {i} was logged for turn {} but the replay is on {}", e.turn, g.s.turn));
        }
        g.apply(e.player_id, &e.command).map_err(|m| format!("command {i} rejected on replay: {m}"))?;
    }
    Ok(g)
}
