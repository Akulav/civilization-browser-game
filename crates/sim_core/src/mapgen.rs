//! World generation and start balancing. Integer noise only, tileable in X.

use crate::ensure;
use crate::game::Res;
use crate::hex::{Grid, TileId};
use crate::rng::Rng;
use crate::ruleset::*;
use crate::state::*;
use std::collections::{BTreeSet, VecDeque};

pub struct World {
    pub grid: Grid,
    pub tiles: Vec<Tile>,
    /// Start tile per slot, in slot order.
    pub starts: Vec<TileId>,
    /// `(index into minors.city, tile)`
    pub minors: Vec<(usize, TileId)>,
    /// Centre of the unknown fortress, when this world has one.
    pub stronghold: Option<TileId>,
    /// Fertility per start after balancing, for tests and diagnostics.
    pub fertility: Vec<i64>,
}

/// Smooth value noise in 0..=65535, periodic in x with the map width.
struct Noise {
    seed: u64,
}
impl Noise {
    fn lattice(&self, x: i64, y: i64, oct: u64) -> i64 {
        (Rng::fork(self.seed, "noise", oct << 32 | x as u64, y as u64).next_u64() >> 48) as i64
    }
    fn octave(&self, g: &Grid, t: TileId, cell: i64, oct: u64) -> i64 {
        let (c, r) = g.col_row(t);
        let nx = ((g.w as i64 + cell / 2) / cell).max(1);
        // Fixed-point position; odd rows sit half a hex to the right.
        let fx = (c as i64 * 2 + (r & 1) as i64) * 512 * nx / g.w as i64;
        let fy = r as i64 * 1024 / cell;
        let (x0, y0) = (fx >> 10, fy >> 10);
        let smooth = |f: i64| f * f * (3 * 1024 - 2 * f) / (1024 * 1024);
        let (sx, sy) = (smooth(fx & 1023), smooth(fy & 1023));
        let v = |x: i64, y: i64| self.lattice(x.rem_euclid(nx), y, oct);
        let top = v(x0, y0) * (1024 - sx) + v(x0 + 1, y0) * sx;
        let bot = v(x0, y0 + 1) * (1024 - sx) + v(x0 + 1, y0 + 1) * sx;
        (top / 1024 * (1024 - sy) + bot / 1024 * sy) / 1024
    }
    fn fractal(&self, g: &Grid, t: TileId, base: i64) -> i64 {
        let mut sum = 0;
        let mut weight = 0;
        for (k, w) in [(0u64, 8), (1, 4), (2, 2), (3, 1)] {
            sum += self.octave(g, t, (base >> k).max(1), k) * w;
            weight += w;
        }
        sum / weight
    }
}

/// Replaces values by their percentile (0..=99) so thresholds in TOML mean exact shares.
fn percentiles(v: &[i64]) -> Vec<i32> {
    let mut idx: Vec<usize> = (0..v.len()).collect();
    idx.sort_by_key(|&i| (v[i], i));
    let mut out = vec![0; v.len()];
    for (rank, i) in idx.into_iter().enumerate() {
        out[i] = (rank * 100 / v.len()) as i32;
    }
    out
}

struct Gen<'a> {
    rs: &'a Ruleset,
    g: Grid,
    tiles: Vec<Tile>,
    rng: Rng,
    shape: Shape,
}

/// `[mapgen]` numbers after the chosen map type has had its say.
#[derive(Clone, Copy)]
struct Shape {
    land: i32,
    hill: i32,
    mountain: i32,
    cell: i64,
    pull: i64,
    split: i64,
    temp: i32,
    moist: i32,
    min_landmass: usize,
}
impl Shape {
    fn new(r: &MapGenRules, m: Option<&MapTypeDef>) -> Self {
        Shape {
            land: m.and_then(|m| m.land_pct).unwrap_or(r.land_pct),
            hill: m.and_then(|m| m.hill_pct).unwrap_or(r.hill_pct),
            mountain: m.and_then(|m| m.mountain_pct).unwrap_or(r.mountain_pct),
            cell: m.map_or(14, |m| m.cell),
            pull: m.map_or(0, |m| m.pull),
            split: m.map_or(0, |m| m.split),
            temp: m.map_or(0, |m| m.temp),
            moist: m.map_or(0, |m| m.moist),
            min_landmass: m.map_or(30, |m| m.min_landmass),
        }
    }
}

impl Gen<'_> {
    fn water(&self, t: TileId) -> bool {
        self.rs.terrain(self.tiles[t as usize].terrain).water
    }
    fn tid(&self, name: &str) -> u8 {
        self.rs.src.terrain.terrain.iter().position(|x| x.id == name).unwrap() as u8
    }
    fn fid(&self, t: TileId) -> &str {
        self.tiles[t as usize].feature.map_or("", |f| &self.rs.feature(f).id)
    }
    fn coastal(&self, t: TileId) -> bool {
        self.g.neighbors(t).any(|n| self.water(n))
    }
    fn fresh(&self, t: TileId) -> bool {
        self.tiles[t as usize].rivers != 0 || self.g.neighbors(t).any(|n| self.fid(n) == "oasis")
    }
    fn open_land(&self, t: TileId) -> bool {
        !self.water(t) && self.tiles[t as usize].elev != Elevation::Mountain
    }

    fn value(&self, t: TileId) -> i64 {
        let ti = &self.tiles[t as usize];
        if ti.elev == Elevation::Mountain {
            return 0;
        }
        let mut y = self.rs.terrain(ti.terrain).yields;
        if ti.elev == Elevation::Hill {
            y.production += 1;
        }
        if let Some(f) = ti.feature {
            y += self.rs.feature(f).yields;
        }
        if let Some(r) = ti.resource {
            y += self.rs.resource(r).yields;
            y.gold += 1;
        }
        let v = y.food * 3 + y.production * 3 + y.gold * 2 + (y.science + y.culture + y.influence) * 2;
        if self.water(t) { v / 2 } else { v }
    }
    fn fertility(&self, t: TileId) -> i64 {
        let r = self.rs.rules().mapgen.start_radius;
        self.g.range(t, r).into_iter().map(|x| self.value(x) * (r + 2 - self.g.distance(t, x)) as i64).sum()
    }

    fn terrain(&mut self, seed: u64) {
        let r = self.shape;
        let n = self.g.len() as TileId;
        let (w, h) = (self.g.w as i64, self.g.h as i64);
        let height = Noise { seed: seed ^ 0xA1 };
        let bend = Noise { seed: seed ^ 0xA7 };
        let spin = (seed % w as u64) as i64;
        let raw: Vec<i64> = (0..n)
            .map(|t| {
                let (col, row) = self.g.col_row(t);
                let (col, row) = ((col as i64 + spin) % w, row as i64);
                // How far from the middle meridian and the equator, 0..=100 in total.
                let off = ((col - w / 2).abs() * 200 / w * 6 + (2 * row - h).abs() * 100 / h * 4) / 10;
                let shape = r.pull * (50 - off) * 700 / 100;
                // Meandering ocean channels keep continents apart.
                let channel = (0..r.split)
                    .map(|k| {
                        let mid = k * w / r.split + bend.octave(&self.g, row as TileId * self.g.w as TileId, 8, k as u64 + 9) * 8 / 65535 - 4;
                        let d = (col - mid).rem_euclid(w);
                        d.min(w - d)
                    })
                    .min()
                    .map_or(0, |d| (4 - d).max(0) * 9000);
                // Fade land out at the poles so the wrap world stays circumnavigable.
                let edge = row.min(h - 1 - row);
                let fade = if edge < 3 { (3 - edge) * 9000 } else { 0 };
                height.fractal(&self.g, t, r.cell) + shape - channel - fade
            })
            .collect();
        let pct = percentiles(&raw);
        let ridge = percentiles(&(0..n).map(|t| Noise { seed: seed ^ 0xB2 }.fractal(&self.g, t, 6)).collect::<Vec<_>>());
        let moist = percentiles(&(0..n).map(|t| Noise { seed: seed ^ 0xC3 }.fractal(&self.g, t, 10)).collect::<Vec<_>>());
        let wobble = Noise { seed: seed ^ 0xD4 };
        let (ocean, coast) = (self.tid("ocean"), self.tid("coast"));
        let grass = self.rs.src.terrain.terrain.iter().position(|t| !t.water).unwrap() as u8;
        for t in 0..n {
            let i = t as usize;
            if pct[i] < 100 - r.land {
                self.tiles[i].terrain = ocean;
                continue;
            }
            let row = self.g.col_row(t).1 as i64;
            let lat = ((2 * row + 1 - h).abs() * 100 / h) as i32;
            let jitter = (wobble.fractal(&self.g, t, 7) * 24 / 65535) as i32 - 12;
            let temp = (108 - lat + jitter + r.temp).clamp(0, 100);
            let wet = (moist[i] + r.moist).clamp(0, 100);
            self.tiles[i].terrain = self
                .rs
                .src
                .terrain
                .terrain
                .iter()
                .position(|d| {
                    d.biome.as_ref().is_some_and(|b| (b.min_temp..=b.max_temp).contains(&temp) && (b.min_moist..=b.max_moist).contains(&wet))
                })
                .map_or(grass, |x| x as u8);
            self.tiles[i].elev = if ridge[i] >= 100 - r.mountain {
                Elevation::Mountain
            } else if ridge[i] >= 100 - r.mountain - r.hill || self.rng.percent(5) {
                Elevation::Hill
            } else {
                Elevation::Flat
            };
        }
        // Coast: every water tile within one hex of land, and most within two.
        let land: Vec<bool> = (0..n).map(|t| !self.water(t)).collect();
        for t in 0..n {
            if land[t as usize] {
                continue;
            }
            let near = |d: i32| self.g.range(t, d).into_iter().any(|x| land[x as usize]);
            if near(1) || (near(2) && self.rng.percent(65)) {
                self.tiles[t as usize].terrain = coast;
            }
        }
    }

    /// Rivers run along hex edges. A river head is a map vertex (three mutually adjacent
    /// tiles); each step crosses to a neighbouring vertex along the edge between two of them.
    fn rivers(&mut self, seed: u64) {
        let noise = Noise { seed: seed ^ 0xE5 };
        let n = self.g.len() as TileId;
        let height = |s: &Self, t: TileId| -> i64 {
            let ti = &s.tiles[t as usize];
            let base = if s.water(t) { 0 } else { 20_000 + ti.elev as i64 * 30_000 };
            base + noise.fractal(&s.g, t, 8) / 3
        };
        let land: Vec<TileId> = (0..n).filter(|&t| !self.water(t)).collect();
        // Distance to sea keeps rivers flowing outward even over noisy ground.
        let mut dist = vec![i64::MAX; n as usize];
        let mut q: VecDeque<TileId> = (0..n).filter(|&t| self.water(t)).collect();
        q.iter().for_each(|&t| dist[t as usize] = 0);
        while let Some(t) = q.pop_front() {
            for m in self.g.neighbors(t) {
                if dist[m as usize] == i64::MAX {
                    dist[m as usize] = dist[t as usize] + 1;
                    q.push_back(m);
                }
            }
        }
        let want = (land.len() as i32 * self.rs.rules().mapgen.river_per_1000_land / 1000).max(3);
        let mut sources: Vec<TileId> =
            land.iter().copied().filter(|&t| self.tiles[t as usize].elev != Elevation::Flat && dist[t as usize] >= 2).collect();
        self.rng.shuffle(&mut sources);
        let mut made = 0;
        for s in sources {
            if made >= want {
                break;
            }
            if self.g.range(s, 2).iter().any(|&t| self.tiles[t as usize].rivers != 0) {
                continue;
            }
            let d = self.rng.below(6) as usize;
            let (Some(b), Some(c)) = (self.g.neighbor(s, d), self.g.neighbor(s, (d + 1) % 6)) else { continue };
            let score = |s: &Self, v: &[TileId; 3]| v.iter().map(|&t| height(s, t) + dist[t as usize].min(50) * 25_000).sum::<i64>();
            let mut v = [s, b, c];
            let mut edges: Vec<(TileId, TileId)> = vec![];
            let mut seen = BTreeSet::new();
            for _ in 0..40 {
                if v.iter().any(|&t| self.water(t)) {
                    break;
                }
                let mut key = v;
                key.sort_unstable();
                seen.insert(key);
                let options = [(v[0], v[1], v[2]), (v[1], v[2], v[0]), (v[0], v[2], v[1])];
                let next = options
                    .into_iter()
                    .filter_map(|(x, y, other)| {
                        let far = self.g.neighbors(x).find(|&t| t != other && t != y && self.g.distance(t, y) == 1)?;
                        let nv = [x, y, far];
                        let mut k = nv;
                        k.sort_unstable();
                        (!seen.contains(&k)).then(|| (score(self, &nv), x, y, far))
                    })
                    .min();
                let Some((_, x, y, far)) = next else { break };
                edges.push((x, y));
                let joined = self.g.dir_to(x, y).is_some_and(|d| self.tiles[x as usize].rivers & (1 << d) != 0);
                v = [x, y, far];
                if joined {
                    break;
                }
            }
            if edges.len() < 3 {
                continue;
            }
            for (x, y) in edges {
                let d = self.g.dir_to(x, y).unwrap();
                self.tiles[x as usize].rivers |= 1 << d;
                self.tiles[y as usize].rivers |= 1 << ((d + 3) % 6);
            }
            made += 1;
        }
    }

    fn feature_fits(&self, t: TileId, f: &FeatureDef) -> bool {
        let ti = &self.tiles[t as usize];
        ti.elev != Elevation::Mountain
            && f.terrains.contains(&self.rs.terrain(ti.terrain).id)
            && (!f.river_only || (ti.rivers != 0 && ti.elev == Elevation::Flat))
            && f.water_only == self.water(t)
            && (f.id != "oasis" && f.id != "marsh" || ti.elev == Elevation::Flat)
    }

    fn features(&mut self, seed: u64) {
        let h = self.g.h;
        let clump = percentiles(&(0..self.g.len() as TileId).map(|t| Noise { seed: seed ^ 0xF6 }.fractal(&self.g, t, 5)).collect::<Vec<_>>());
        for t in 0..self.g.len() as TileId {
            let row = self.g.col_row(t).1;
            let lat = (2 * row + 1 - h).abs() * 100 / h;
            // River-only features get first refusal, then the rest in file order.
            let defs = &self.rs.src.terrain.feature;
            let mut order: Vec<usize> = (0..defs.len()).collect();
            order.sort_by_key(|&i| (!defs[i].river_only, i));
            for i in order {
                let f = &defs[i];
                if !self.feature_fits(t, f) || f.natural_wonder.is_some() || !(f.min_lat..=f.max_lat).contains(&lat) {
                    continue;
                }
                // Woods grow in clumps: boost the odds where the clump noise is high.
                let chance = if f.rough { f.chance * (clump[t as usize] * 2) / 100 } else { f.chance };
                if self.rng.percent(chance) {
                    self.tiles[t as usize].feature = Some(i as u8);
                    break;
                }
            }
        }
    }

    fn resource_fits(&self, t: TileId, r: &ResourceDef) -> bool {
        let ti = &self.tiles[t as usize];
        if ti.elev == Elevation::Mountain || !r.terrains.contains(&self.rs.terrain(ti.terrain).id) {
            return false;
        }
        let f = self.fid(t);
        let feature_ok = if r.features.is_empty() { f.is_empty() } else { r.features.iter().any(|x| x == f) || (r.id == "wheat" && f.is_empty()) };
        feature_ok && (!r.hills || ti.elev == Elevation::Hill)
    }

    fn resources(&mut self, seed: u64) {
        let r = &self.rs.rules().mapgen;
        let (land, sea) = (r.resource_density_pct, r.water_density_pct.unwrap_or(r.resource_density_pct));
        // Every resource has its home regions, so what your neighbours own is worth trading for.
        let home: Vec<Noise> = (0..self.rs.src.terrain.resource.len()).map(|i| Noise { seed: seed ^ 0x51 ^ (i as u64 + 1) << 20 }).collect();
        for t in 0..self.g.len() as TileId {
            let density = if self.water(t) { sea } else { land };
            if !self.rng.percent(density) || self.tiles[t as usize].resource.is_some() {
                continue;
            }
            let defs = &self.rs.src.terrain.resource;
            let w: Vec<i32> = defs
                .iter()
                .zip(&home)
                .map(|(r, n)| match (self.resource_fits(t, r), r.kind) {
                    (false, _) => 0,
                    (true, ResourceKind::Bonus) => r.weight * 3,
                    (true, _) if n.octave(&self.g, t, 11, 1) > 34_000 => r.weight * 6,
                    (true, _) => r.weight,
                })
                .collect();
            if let Some(i) = self.rng.weighted(&w) {
                self.tiles[t as usize].resource = Some(i as u8);
            }
        }
    }

    /// Connected land mass sizes, so nobody starts alone on a rock.
    fn landmass(&self) -> Vec<usize> {
        let n = self.g.len();
        let mut size = vec![0; n];
        let mut seen = vec![false; n];
        for s in 0..n as TileId {
            if seen[s as usize] || !self.open_land(s) {
                continue;
            }
            let mut comp = vec![s];
            seen[s as usize] = true;
            let mut i = 0;
            while i < comp.len() {
                for m in self.g.neighbors(comp[i]) {
                    if !seen[m as usize] && self.open_land(m) {
                        seen[m as usize] = true;
                        comp.push(m);
                    }
                }
                i += 1;
            }
            comp.iter().for_each(|&t| size[t as usize] = comp.len());
        }
        size
    }

    fn pick_starts(&mut self, n: usize) -> Res<Vec<TileId>> {
        let r = self.rs.rules().mapgen.clone();
        let mass = self.landmass();
        let mut cands: Vec<(i64, TileId)> = (0..self.g.len() as TileId)
            .filter(|&t| self.open_land(t) && !self.rs.terrain(self.tiles[t as usize].terrain).harsh && self.tiles[t as usize].resource.is_none())
            .filter(|&t| (self.fresh(t) || self.coastal(t)) && mass[t as usize] >= self.shape.min_landmass)
            .filter(|&t| self.g.range(t, 2).iter().filter(|&&x| self.open_land(x)).count() >= if self.shape.min_landmass < 30 { 8 } else { 10 })
            .map(|t| (self.fertility(t), t))
            .collect();
        cands.sort_by_key(|&(f, t)| (std::cmp::Reverse(f), t));
        // Drop the poorest third, then take the widest spacing that still fits everyone.
        cands.truncate((cands.len() * 2 / 3).max(n * 6));
        let widest = (self.g.w / 2).min(self.g.h);
        for gap in (r.min_start_distance..=widest).rev() {
            let mut picked: Vec<TileId> = vec![];
            for &(_, t) in &cands {
                if picked.iter().all(|&p| self.g.distance(p, t) >= gap) {
                    picked.push(t);
                    if picked.len() == n {
                        return Ok(picked);
                    }
                }
            }
        }
        Err("no fair start layout for this seed".into())
    }

    fn bias_score(&self, c: &CivDef, t: TileId) -> i64 {
        let b = &c.bias;
        let mut s = 0i64;
        if self.coastal(t) {
            s += b.coast as i64 * 3;
        }
        if self.tiles[t as usize].rivers != 0 {
            s += b.river as i64 * 3;
        }
        for x in self.g.range(t, 3) {
            let ti = &self.tiles[x as usize];
            s += b.terrains.get(&self.rs.terrain(ti.terrain).id).copied().unwrap_or(0) as i64;
            s += b.features.get(self.fid(x)).copied().unwrap_or(0) as i64;
            if ti.elev == Elevation::Hill {
                s += b.hills as i64;
            }
        }
        s
    }

    /// Everybody gets fresh water, two luxuries, a strategic and near-equal fertility.
    fn balance(&mut self, starts: &[TileId]) -> Vec<i64> {
        let r = self.rs.rules().mapgen.clone();
        let defs = self.rs.src.terrain.resource.clone();
        for &s in starts {
            self.tiles[s as usize].elev = self.tiles[s as usize].elev.min(Elevation::Hill);
            if !self.fresh(s) {
                // A short spring-fed stream along one land edge.
                if let Some(d) = (0..6).find(|&d| self.g.neighbor(s, d).is_some_and(|x| self.open_land(x))) {
                    let x = self.g.neighbor(s, d).unwrap();
                    self.tiles[s as usize].rivers |= 1 << d;
                    self.tiles[x as usize].rivers |= 1 << ((d + 3) % 6);
                }
            }
            let near = self.g.range(s, r.start_radius);
            for (kind, want) in [(ResourceKind::Luxury, r.start_luxuries), (ResourceKind::Strategic, r.start_strategics)] {
                loop {
                    let have: BTreeSet<u8> =
                        near.iter().filter_map(|&t| self.tiles[t as usize].resource).filter(|&x| defs[x as usize].kind == kind).collect();
                    if have.len() >= want {
                        break;
                    }
                    let mut opts: Vec<(TileId, u8)> = vec![];
                    for &t in &near {
                        if t == s || self.tiles[t as usize].resource.is_some() || self.tiles[t as usize].elev == Elevation::Mountain {
                            continue;
                        }
                        for (i, d) in defs.iter().enumerate() {
                            // Late-game strategics do not count towards an early-game guarantee.
                            let early = d.kind != ResourceKind::Strategic || d.early;
                            if d.kind == kind && early && !have.contains(&(i as u8)) && self.resource_fits(t, d) {
                                opts.push((t, i as u8));
                            }
                        }
                    }
                    if opts.is_empty() {
                        // Nothing fits naturally: flatten a plain spot and plant one anyway.
                        let spot = near.iter().copied().find(|&t| t != s && self.open_land(t) && self.tiles[t as usize].resource.is_none());
                        let pick = defs.iter().enumerate().find(|(i, d)| {
                            d.kind == kind && !have.contains(&(*i as u8)) && !d.hills && d.features.is_empty() && !d.terrains.contains(&"coast".to_string())
                        });
                        let (Some(t), Some((i, d))) = (spot, pick) else { break };
                        let terr = self.tid(&d.terrains[0]);
                        let ti = &mut self.tiles[t as usize];
                        ti.terrain = terr;
                        ti.feature = None;
                        ti.resource = Some(i as u8);
                        continue;
                    }
                    let (t, i) = *self.rng.pick(&opts).unwrap();
                    self.tiles[t as usize].resource = Some(i);
                }
            }
        }
        // Meet in the middle: trim lucky starts, lift poor ones, both towards the mean.
        let mean = starts.iter().map(|&s| self.fertility(s)).sum::<i64>() / starts.len().max(1) as i64;
        let tol = r.start_fertility_tolerance_pct;
        let (floor, ceiling) = (mean * (100 - tol / 2) / 100, mean * (100 + tol / 2) / 100);
        for &s in starts {
            let mut rich: Vec<TileId> = self.g.range(s, r.start_radius).into_iter().filter(|&t| t != s).collect();
            rich.sort_by_key(|&t| (std::cmp::Reverse((self.g.distance(s, t), self.value(t))), t));
            for t in rich {
                if self.fertility(s) <= ceiling {
                    break;
                }
                let ti = &mut self.tiles[t as usize];
                if ti.resource.is_some_and(|x| defs[x as usize].kind == ResourceKind::Bonus) {
                    ti.resource = None;
                } else if ti.resource.is_none() && ti.elev != Elevation::Mountain {
                    ti.feature = None;
                }
            }
        }
        // Whatever could not be trimmed sets the bar for everyone else.
        let best = starts.iter().map(|&s| self.fertility(s)).max().unwrap_or(0);
        let floor = floor.max(best * (100 - tol) / 100);
        let good = self.tid("grassland");
        for &s in starts {
            for ring in 1..=r.start_radius {
                let mut tiles: Vec<TileId> = self.g.range(s, ring).into_iter().filter(|&t| self.g.distance(s, t) == ring).collect();
                tiles.retain(|&t| self.tiles[t as usize].elev != Elevation::Mountain);
                tiles.sort_by_key(|&t| (self.value(t), t));
                for t in tiles {
                    if self.fertility(s) >= floor {
                        break;
                    }
                    // Other players' land is left alone.
                    if starts.iter().any(|&o| o != s && self.g.distance(o, t) <= r.start_radius) {
                        continue;
                    }
                    if self.value(t) < 6 && !self.water(t) {
                        let ti = &mut self.tiles[t as usize];
                        ti.terrain = good;
                        ti.feature = None;
                        if ti.resource.is_some_and(|x| !defs[x as usize].terrains.contains(&"grassland".to_string()) || !defs[x as usize].features.is_empty()) {
                            continue;
                        }
                    }
                    if self.tiles[t as usize].resource.is_none() {
                        let fit: Vec<u8> = defs
                            .iter()
                            .enumerate()
                            .filter(|(_, d)| d.kind == ResourceKind::Bonus && self.resource_fits(t, d))
                            .map(|(i, _)| i as u8)
                            .collect();
                        if let Some(&x) = self.rng.pick(&fit) {
                            self.tiles[t as usize].resource = Some(x);
                        }
                    }
                }
            }
        }
        // Last resort for hopeless coasts: bless the city tile's neighbours with silt.
        for &s in starts {
            let mut guard = 0;
            while self.fertility(s) < floor && guard < 12 {
                let ring: Vec<TileId> = self.g.neighbors(s).filter(|&t| self.open_land(t)).collect();
                if let Some(&t) = self.rng.pick(&ring) {
                    if let Some(f) = self.rs.src.terrain.feature.iter().position(|f| f.id == "floodplain") {
                        let ti = &mut self.tiles[t as usize];
                        ti.elev = Elevation::Flat;
                        if ti.resource.is_none() {
                            ti.feature = Some(f as u8);
                        }
                    }
                }
                guard += 1;
            }
        }
        starts.iter().map(|&s| self.fertility(s)).collect()
    }

    fn minors(&mut self, starts: &[TileId], n: usize) -> Vec<(usize, TileId)> {
        let r = self.rs.rules().mapgen.clone();
        let mut order: Vec<usize> = (0..self.rs.src.minors.city.len()).collect();
        self.rng.shuffle(&mut order);
        let mut cands: Vec<TileId> = (0..self.g.len() as TileId)
            .filter(|&t| self.open_land(t) && (self.fresh(t) || self.coastal(t)))
            .filter(|&t| starts.iter().all(|&s| self.g.distance(s, t) >= r.min_minor_distance + 1))
            .collect();
        self.rng.shuffle(&mut cands);
        let mut out: Vec<(usize, TileId)> = vec![];
        for t in cands {
            if out.len() >= n.min(order.len()) {
                break;
            }
            if out.iter().all(|&(_, o)| self.g.distance(o, t) >= r.min_minor_distance) {
                self.tiles[t as usize].resource = None;
                out.push((order[out.len()], t));
            }
        }
        out
    }

    /// Scatters one-of-a-kind sights, away from capitals and from each other.
    fn wonders(&mut self, taken: &[TileId], want: usize) {
        let mut pool: Vec<usize> = (0..self.rs.src.terrain.feature.len()).filter(|&i| self.rs.src.terrain.feature[i].natural_wonder.is_some()).collect();
        self.rng.shuffle(&mut pool);
        let mut placed: Vec<TileId> = vec![];
        for i in pool {
            if placed.len() >= want {
                break;
            }
            let f = &self.rs.src.terrain.feature[i];
            let spots: Vec<TileId> = (0..self.g.len() as TileId)
                .filter(|&t| {
                    let ti = &self.tiles[t as usize];
                    let row = self.g.col_row(t).1;
                    let lat = (2 * row + 1 - self.g.h).abs() * 100 / self.g.h;
                    f.terrains.contains(&self.rs.terrain(ti.terrain).id) && (f.min_lat..=f.max_lat).contains(&lat) && ti.elev != Elevation::Mountain && ti.rivers == 0
                })
                .filter(|&t| taken.iter().all(|&s| self.g.distance(s, t) >= 4) && placed.iter().all(|&s| self.g.distance(s, t) >= 8))
                // Someone must be able to live next to it.
                .filter(|&t| self.g.range(t, 2).iter().filter(|&&n| self.open_land(n)).count() >= 4)
                .collect();
            let Some(&t) = self.rng.pick(&spots) else { continue };
            let ti = &mut self.tiles[t as usize];
            ti.elev = f.natural_wonder.as_ref().unwrap().elevation;
            ti.feature = Some(i as u8);
            ti.resource = None;
            placed.push(t);
        }
    }

    /// Raises a lone island far from everyone, if chance and the sea allow it.
    fn stronghold(&mut self, taken: &[TileId], wish: &str) -> Option<TileId> {
        let r = self.rs.rules().stronghold.clone()?;
        // Rolled first, so the rest of the map is the same with or without it.
        let lucky = self.rng.percent(r.chance_pct);
        if wish == "never" || (wish != "always" && !lucky) {
            return None;
        }
        let wet = |s: &Self, t: TileId| s.rs.terrain(s.tiles[t as usize].terrain).water && s.tiles[t as usize].feature.is_none_or(|f| s.rs.feature(f).natural_wonder.is_none());
        let mut spots = vec![];
        for moat in (2..=r.moat).rev() {
            spots = (0..self.g.len() as TileId)
                .filter(|&t| (moat + 1..self.g.h - moat - 1).contains(&self.g.col_row(t).1))
                .filter(|&t| taken.iter().all(|&s| self.g.distance(s, t) >= r.min_start_distance))
                .filter(|&t| self.g.range(t, moat + 1).into_iter().all(|n| wet(self, n)))
                .collect();
            if !spots.is_empty() {
                break;
            }
        }
        let &t = self.rng.pick(&spots)?;
        let (land, coast) = (self.tid(&r.terrain), self.tid("coast"));
        for n in self.g.range(t, 2) {
            self.tiles[n as usize] = Tile { terrain: coast, ..Default::default() };
        }
        let ring: Vec<TileId> = self.g.neighbors(t).collect();
        for (i, n) in ring.into_iter().enumerate() {
            if i % 2 == 0 {
                self.tiles[n as usize].terrain = land;
            }
        }
        self.tiles[t as usize] = Tile { terrain: land, elev: Elevation::Hill, ..Default::default() };
        Some(t)
    }

    fn sites(&mut self, taken: &[TileId]) {
        let land: Vec<TileId> = (0..self.g.len() as TileId).filter(|&t| self.open_land(t)).collect();
        let want = land.len() as i32 * self.rs.rules().mapgen.sites_per_1000_land / 1000;
        for _ in 0..want {
            let t = *self.rng.pick(&land).unwrap();
            let sight = self.tiles[t as usize].feature.is_some_and(|f| self.rs.feature(f).natural_wonder.is_some());
            if !sight && taken.iter().all(|&s| self.g.distance(s, t) >= 4) {
                self.tiles[t as usize].site = true;
            }
        }
    }
}

pub fn generate(rs: &Ruleset, cfg: &MatchConfig, size: &MapSizeDef) -> Res<World> {
    ensure!(size.width >= 16 && size.height >= 12, "map too small");
    // Some seeds drown a continent; walk deterministic sub-seeds until one is fair.
    let types = &rs.rules().map_type;
    let kind = match cfg.map_type.as_str() {
        "random" => Rng::fork(cfg.seed, "map_type", 0, 0).pick(&types.iter().collect::<Vec<_>>()).copied(),
        id => types.iter().find(|t| t.id == id),
    };
    ensure!(kind.is_some() || cfg.map_type.is_empty() || cfg.map_type == "random", "unknown map type");
    let shape = Shape::new(&rs.rules().mapgen, kind);
    for attempt in 0..40u64 {
        let seed = cfg.seed.wrapping_add(attempt.wrapping_mul(0x9e37_79b9));
        let g = Grid::new(size.width, size.height);
        let mut w = Gen { rs, g, tiles: vec![Tile::default(); g.len()], rng: Rng::fork(seed, "map", 0, 0), shape };
        w.terrain(seed);
        w.rivers(seed);
        w.features(seed);
        w.resources(seed);
        let n = cfg.slots.len();
        let Ok(mut spots) = w.pick_starts(n) else { continue };
        // Match civs to land they like: best remaining (slot, spot) pair first.
        let mut starts = vec![0; n];
        let mut open: Vec<usize> = (0..n).collect();
        while !open.is_empty() {
            let mut best = (i64::MIN, 0, 0);
            for (oi, &slot) in open.iter().enumerate() {
                for (si, &t) in spots.iter().enumerate() {
                    let s = w.bias_score(&rs.src.civs[&cfg.slots[slot].civ], t);
                    if s > best.0 {
                        best = (s, oi, si);
                    }
                }
            }
            starts[open.remove(best.1)] = spots.remove(best.2);
        }
        let fertility = w.balance(&starts);
        let minors = if cfg.minors { w.minors(&starts, size.minors as usize) } else { vec![] };
        let taken: Vec<TileId> = starts.iter().copied().chain(minors.iter().map(|m| m.1)).collect();
        w.wonders(&taken, size.natural_wonders as usize);
        w.sites(&taken);
        for &t in &taken {
            w.tiles[t as usize].resource = None;
        }
        let stronghold = w.stronghold(&taken, &cfg.stronghold);
        // A table that asked for it gets a world with room for it, if any sub-seed has one.
        if cfg.stronghold == "always" && stronghold.is_none() && attempt < 30 {
            continue;
        }
        return Ok(World { grid: g, tiles: w.tiles, starts, minors, stronghold, fertility });
    }
    Err("could not generate a fair map for this seed".into())
}
