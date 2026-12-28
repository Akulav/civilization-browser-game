//! Hex grid with exact X-wrap.
//!
//! Tiles are stored in "odd-r" rows and computed on in axial space. Wrapping by one map
//! width is a pure `q += w` translation in axial space for every row, so distances,
//! neighbours and lines across the seam are exact: we simply pick the nearest of the
//! three images of the target. Nothing is stretched and no parity constraint on `w`.

use serde::{Deserialize, Serialize};

pub type TileId = u32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Axial {
    pub q: i32,
    pub r: i32,
}

/// E, NE, NW, W, SW, SE. The opposite of `d` is `(d + 3) % 6`.
pub const DIRS: [(i32, i32); 6] = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Grid {
    pub w: i32,
    pub h: i32,
}

fn cube_len(dq: i32, dr: i32) -> i32 {
    (dq.abs() + dr.abs() + (dq + dr).abs()) / 2
}

impl Grid {
    pub fn new(w: i32, h: i32) -> Self {
        assert!(w >= 3 && h >= 1);
        Grid { w, h }
    }
    pub fn len(&self) -> usize {
        (self.w * self.h) as usize
    }
    pub fn is_empty(&self) -> bool {
        false
    }
    pub fn col_row(&self, t: TileId) -> (i32, i32) {
        (t as i32 % self.w, t as i32 / self.w)
    }
    pub fn axial(&self, t: TileId) -> Axial {
        let (c, r) = self.col_row(t);
        Axial { q: c - (r - (r & 1)) / 2, r }
    }
    /// Canonical tile for any axial coordinate, wrapping X. `None` beyond the poles.
    pub fn tile(&self, a: Axial) -> Option<TileId> {
        if a.r < 0 || a.r >= self.h {
            return None;
        }
        let c = (a.q + (a.r - (a.r & 1)) / 2).rem_euclid(self.w);
        Some((a.r * self.w + c) as TileId)
    }
    pub fn neighbor(&self, t: TileId, dir: usize) -> Option<TileId> {
        let a = self.axial(t);
        let (dq, dr) = DIRS[dir];
        self.tile(Axial { q: a.q + dq, r: a.r + dr })
    }
    pub fn neighbors(&self, t: TileId) -> impl Iterator<Item = TileId> + '_ {
        (0..6).filter_map(move |d| self.neighbor(t, d))
    }
    /// Direction from `a` to an adjacent `b`.
    pub fn dir_to(&self, a: TileId, b: TileId) -> Option<usize> {
        (0..6).find(|&d| self.neighbor(a, d) == Some(b))
    }
    /// The image of `b` closest to `a` (may lie outside canonical bounds).
    pub fn nearest_image(&self, a: TileId, b: TileId) -> Axial {
        let (pa, pb) = (self.axial(a), self.axial(b));
        let mut best = pb;
        let mut bd = i32::MAX;
        for k in [0, -1, 1] {
            let q = pb.q + k * self.w;
            let d = cube_len(q - pa.q, pb.r - pa.r);
            if d < bd {
                bd = d;
                best = Axial { q, r: pb.r };
            }
        }
        best
    }
    pub fn distance(&self, a: TileId, b: TileId) -> i32 {
        let pa = self.axial(a);
        let pb = self.nearest_image(a, b);
        cube_len(pb.q - pa.q, pb.r - pa.r)
    }
    /// Every tile within `radius`, sorted by id and free of duplicates.
    pub fn range(&self, c: TileId, radius: i32) -> Vec<TileId> {
        let a = self.axial(c);
        let mut out = Vec::with_capacity((3 * radius * (radius + 1) + 1) as usize);
        for dq in -radius..=radius {
            for dr in (-radius).max(-dq - radius)..=radius.min(-dq + radius) {
                if let Some(t) = self.tile(Axial { q: a.q + dq, r: a.r + dr }) {
                    out.push(t);
                }
            }
        }
        out.sort_unstable();
        out.dedup();
        out
    }
    /// Tiles on the straight line between two tiles, inclusive. Symmetric: the line from
    /// a to b visits the same tiles as b to a.
    pub fn line(&self, a: TileId, b: TileId) -> Vec<TileId> {
        if a > b {
            let mut l = self.line(b, a);
            l.reverse();
            return l;
        }
        self.trace(a, b).collect()
    }
    /// Whether every tile strictly between two tiles passes `open`.
    pub fn clear_between(&self, a: TileId, b: TileId, open: impl Fn(TileId) -> bool) -> bool {
        let (a, b) = (a.min(b), a.max(b));
        self.trace(a, b).all(|t| t == a || t == b || open(t))
    }
    fn trace(&self, a: TileId, b: TileId) -> impl Iterator<Item = TileId> + '_ {
        let pa = self.axial(a);
        let pb = self.nearest_image(a, b);
        let n = cube_len(pb.q - pa.q, pb.r - pa.r) as i64;
        // Integer lerp in cube space scaled by n*K with a tiny nudge to break edge ties.
        const K: i64 = 1000;
        let whole = n.max(1);
        let d = whole * K;
        let round = move |x: i64| (2 * x + d).div_euclid(2 * d);
        (0..=n)
            .filter_map(move |i| {
                let f = |s: i32, e: i32, nudge: i64| (s as i64 * (whole - i) + e as i64 * i) * K + nudge;
                let q = f(pa.q, pb.q, 1);
                let r = f(pa.r, pb.r, 2);
                let s = -q - r;
                let (mut rq, mut rr, rs) = (round(q), round(r), round(s));
                let (eq, er, es) = ((rq * d - q).abs(), (rr * d - r).abs(), (rs * d - s).abs());
                if eq > er && eq > es {
                    rq = -rr - rs;
                } else if er > es {
                    rr = -rq - rs;
                }
                self.tile(Axial { q: rq as i32, r: rr as i32 })
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrap_distance_matches_bfs() {
        for (w, h) in [(12, 9), (13, 8)] {
            let g = Grid::new(w, h);
            for start in [0u32, 5, (w * 3) as u32, (w * h - 1) as u32] {
                let mut dist = vec![-1; g.len()];
                let mut queue = std::collections::VecDeque::from([start]);
                dist[start as usize] = 0;
                while let Some(t) = queue.pop_front() {
                    for n in g.neighbors(t) {
                        if dist[n as usize] < 0 {
                            dist[n as usize] = dist[t as usize] + 1;
                            queue.push_back(n);
                        }
                    }
                }
                for t in 0..g.len() as u32 {
                    assert_eq!(dist[t as usize], g.distance(start, t), "{w}x{h} {start}->{t}");
                    assert_eq!(g.distance(start, t), g.distance(t, start));
                }
            }
        }
    }

    #[test]
    fn neighbours_are_mutual_across_seam() {
        let g = Grid::new(10, 6);
        for t in 0..g.len() as u32 {
            for d in 0..6 {
                if let Some(n) = g.neighbor(t, d) {
                    assert_eq!(g.neighbor(n, (d + 3) % 6), Some(t));
                    assert_eq!(g.distance(t, n), 1);
                }
            }
        }
    }

    #[test]
    fn lines_are_contiguous_and_symmetric_across_seam() {
        let g = Grid::new(20, 12);
        for a in (0..g.len() as u32).step_by(7) {
            for b in (0..g.len() as u32).step_by(11) {
                let l = g.line(a, b);
                assert_eq!(l.len() as i32, g.distance(a, b) + 1);
                assert_eq!((l[0], *l.last().unwrap()), (a, b));
                assert!(l.windows(2).all(|p| g.distance(p[0], p[1]) == 1));
                let mut back = g.line(b, a);
                back.reverse();
                assert_eq!(l, back);
            }
        }
    }

    #[test]
    fn range_counts() {
        let g = Grid::new(20, 20);
        assert_eq!(g.range(g.tile(Axial { q: 0, r: 10 }).unwrap(), 2).len(), 19);
        assert_eq!(g.range(210, 3).len(), 37);
    }
}
