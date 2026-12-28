//! Deterministic RNG. One serialisable stream lives in the game state; bots and map
//! generation use streams forked from the match seed so that how much randomness a bot
//! consumes can never shift the simulation's own rolls.

use serde::{Deserialize, Serialize};

fn mix(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// A keyed bijection on u32 (four-round Feistel network).
pub fn permute(n: u32, key: u64) -> u32 {
    let (mut l, mut r) = ((n >> 16) as u16, n as u16);
    for round in 0..4u64 {
        let f = mix(key ^ (round << 48) ^ (r as u64 + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15)) as u16;
        (l, r) = (r, l ^ f);
    }
    (l as u32) << 16 | r as u32
}

/// SplitMix64. Serialised as a hex string because JSON numbers lose u64 precision in browsers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rng(u64);

impl Serialize for Rng {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&format!("{:016x}", self.0))
    }
}
impl<'de> Deserialize<'de> for Rng {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        u64::from_str_radix(&s, 16).map(Rng).map_err(serde::de::Error::custom)
    }
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(mix(seed ^ 0x5851_f42d_4c95_7f2d))
    }
    /// Independent substream identified by a domain tag and two keys (e.g. turn, player).
    pub fn fork(seed: u64, domain: &str, a: u64, b: u64) -> Self {
        let mut h = mix(seed);
        for byte in domain.bytes() {
            h = mix(h ^ byte as u64);
        }
        Rng(mix(mix(h ^ a).wrapping_add(b)))
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        mix(self.0)
    }
    /// Uniform in `0..n`.
    pub fn below(&mut self, n: u32) -> u32 {
        assert!(n > 0);
        ((self.next_u64() >> 32) * n as u64 >> 32) as u32
    }
    /// Uniform in `lo..=hi`.
    pub fn range(&mut self, lo: i32, hi: i32) -> i32 {
        lo + self.below((hi - lo + 1) as u32) as i32
    }
    pub fn percent(&mut self, chance: i32) -> bool {
        (self.below(100) as i32) < chance
    }
    pub fn pick<'a, T>(&mut self, v: &'a [T]) -> Option<&'a T> {
        if v.is_empty() {
            None
        } else {
            Some(&v[self.below(v.len() as u32) as usize])
        }
    }
    pub fn shuffle<T>(&mut self, v: &mut [T]) {
        for i in (1..v.len()).rev() {
            v.swap(i, self.below(i as u32 + 1) as usize);
        }
    }
    /// Index chosen in proportion to `weights`.
    pub fn weighted(&mut self, weights: &[i32]) -> Option<usize> {
        let total: i32 = weights.iter().map(|w| w.max(&0)).sum();
        if total <= 0 {
            return None;
        }
        let mut roll = self.below(total as u32) as i32;
        for (i, w) in weights.iter().enumerate() {
            roll -= w.max(&0);
            if roll < 0 {
                return Some(i);
            }
        }
        None
    }
}
