//! What an empire's knowledge, buildings, laws and treaties add up to, worked out once and kept until
//! one of them changes. Only a shortcut: `Game::player_mods` is the definition, and a memo is used only
//! while a fingerprint of everything that function reads is unchanged.

use crate::game::Game;
use crate::modifiers::{Ctx, Modifier, Stat, Total};
use crate::ruleset::TreeKind;
use crate::state::*;
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex};

/// Fast and stable; nobody outside the rules can choose what goes in, so it need not resist attack.
#[derive(Default)]
struct Mix(u64);
impl Hasher for Mix {
    fn finish(&self) -> u64 {
        self.0 ^ (self.0 >> 29)
    }
    fn write(&mut self, bytes: &[u8]) {
        for part in bytes.chunks(8) {
            let mut b = [0u8; 8];
            b[..part.len()].copy_from_slice(part);
            self.write_u64(u64::from_le_bytes(b));
        }
    }
    fn write_u8(&mut self, n: u8) {
        self.write_u64(n as u64);
    }
    fn write_u32(&mut self, n: u32) {
        self.write_u64(n as u64);
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(23) ^ n).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
    fn write_usize(&mut self, n: usize) {
        self.write_u64(n as u64);
    }
}

pub struct Standing {
    key: u64,
    pub era: u8,
    /// Empire-wide modifiers, grouped by the stat they change.
    by_stat: Vec<Vec<Modifier>>,
}
impl Standing {
    pub fn touches(&self, stat: Stat) -> bool {
        self.by_stat.get(stat as usize).is_some_and(|m| !m.is_empty())
    }
    pub fn total(&self, stat: Stat, ctx: &Ctx) -> Total {
        self.by_stat.get(stat as usize).map_or(Total::default(), |m| Total::of(m, stat, ctx))
    }
}

/// One slot a player. A copied game starts with an empty one.
#[derive(Default)]
pub struct Memo(Mutex<Vec<Option<Arc<Standing>>>>);
impl Clone for Memo {
    fn clone(&self) -> Self {
        Memo::default()
    }
}

impl Game {
    /// Everything `player_mods` and `era` depend on. Knowledge only ever grows, so counting it is enough.
    fn standing_key(&self, p: PlayerId) -> u64 {
        let pl = self.s.player(p);
        let mut h = Mix::default();
        (self.s.config.seed, pl.research[0].known.len(), pl.research[1].known.len(), pl.kind as u8).hash(&mut h);
        pl.civ.hash(&mut h);
        for c in self.s.cities_of(p) {
            c.id.hash(&mut h);
            c.buildings.hash(&mut h);
        }
        for w in self.s.works.values().filter(|w| w.owner == p && w.done.is_some()) {
            w.id.hash(&mut h);
        }
        (&pl.religion, &pl.ideology, &pl.tenets, &pl.laws).hash(&mut h);
        for t in &pl.timed {
            (&t.source, t.until, t.mods.len()).hash(&mut h);
            for m in &t.mods {
                (m.stat as u8, m.add, m.pct).hash(&mut h);
            }
        }
        if pl.kind == PlayerKind::Major {
            self.standing(p).map(|s| s.at).hash(&mut h);
        }
        for o in self.s.majors().filter(|o| o.id != p) {
            if let Some(r) = self.s.relation(p, o.id).filter(|r| !r.agreements.is_empty()) {
                o.id.hash(&mut h);
                r.agreements.keys().for_each(|a| a.hash(&mut h));
            }
        }
        if pl.kind == PlayerKind::Major {
            let half = self.rs.src.minors.suzerain_threshold;
            for m in self.s.players.iter().filter(|m| m.alive) {
                let Some(ms) = &m.minor else { continue };
                (m.id, ms.suzerain == Some(p), ms.influence.get(&p).copied().unwrap_or(0) * 2 >= half).hash(&mut h);
            }
        }
        h.finish()
    }

    /// The memo of `p`, brought up to date if anything behind it moved.
    pub fn summed(&self, p: PlayerId) -> Arc<Standing> {
        let key = self.standing_key(p);
        let mut slots = self.memo.0.lock().unwrap_or_else(|e| e.into_inner());
        if slots.len() <= p as usize {
            slots.resize(self.s.players.len().max(p as usize + 1), None);
        }
        if let Some(m) = slots[p as usize].as_ref().filter(|m| m.key == key) {
            return m.clone();
        }
        let mut by_stat: Vec<Vec<Modifier>> = vec![];
        for (_, m) in self.player_mods(p) {
            let i = m.stat as usize;
            if by_stat.len() <= i {
                by_stat.resize(i + 1, vec![]);
            }
            by_stat[i].push(m.clone());
        }
        let era = self.known_nodes(p, TreeKind::Tech).map(|n| n.era).max().unwrap_or(0);
        let fresh = Arc::new(Standing { key, era, by_stat });
        slots[p as usize] = Some(fresh.clone());
        fresh
    }
}
