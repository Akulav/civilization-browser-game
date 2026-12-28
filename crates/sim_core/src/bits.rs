//! Fixed-size bitset used for per-player visibility masks. Serialises to compact hex.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Bits(Vec<u8>);

impl Bits {
    pub fn new(len: usize) -> Self {
        Bits(vec![0; len.div_ceil(8)])
    }
    pub fn get(&self, i: u32) -> bool {
        self.0.get(i as usize / 8).is_some_and(|b| b & (1 << (i % 8)) != 0)
    }
    /// Sets the bit and reports whether it was previously clear.
    pub fn set(&mut self, i: u32) -> bool {
        let b = &mut self.0[i as usize / 8];
        let was = *b & (1 << (i % 8)) != 0;
        *b |= 1 << (i % 8);
        !was
    }
    pub fn clear(&mut self) {
        self.0.fill(0);
    }
    pub fn count(&self) -> u32 {
        self.0.iter().map(|b| b.count_ones()).sum()
    }
    pub fn iter(&self) -> impl Iterator<Item = u32> + '_ {
        self.0.iter().enumerate().flat_map(|(i, b)| {
            let b = *b;
            (0..8u32).filter(move |k| b & (1 << k) != 0).map(move |k| i as u32 * 8 + k)
        })
    }
    pub fn union(&mut self, o: &Bits) {
        for (a, b) in self.0.iter_mut().zip(&o.0) {
            *a |= b;
        }
    }
}

impl Serialize for Bits {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut out = String::with_capacity(self.0.len() * 2);
        for b in &self.0 {
            out.push(char::from_digit((b >> 4) as u32, 16).unwrap());
            out.push(char::from_digit((b & 15) as u32, 16).unwrap());
        }
        s.serialize_str(&out)
    }
}
impl<'de> Deserialize<'de> for Bits {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        let nib = |c: u8| (c as char).to_digit(16).ok_or_else(|| serde::de::Error::custom("bad hex"));
        s.as_bytes()
            .chunks(2)
            .map(|p| match p {
                [a, b] => Ok((nib(*a)? << 4 | nib(*b)?) as u8),
                _ => Err(serde::de::Error::custom("odd hex length")),
            })
            .collect::<Result<_, _>>()
            .map(Bits)
    }
}
