//! Mega projects: bridges over straits, tunnels, canals, rings of bastions. The game looks for places
//! where one makes sense (`openings`) using only what the player has seen, and the ruler decides how
//! much of the whole empire's production each one takes.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::ruleset::*;
use crate::state::*;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

/// What a finished work makes of a tile. The top bit marks one that has been wrecked.
pub const BRIDGE: u8 = 1;
pub const TUNNEL: u8 = 2;
pub const CANAL: u8 = 3;
pub const BULWARK: u8 = 4;
const WRECKED: u8 = 0x80;

/// How many places of each kind are offered at once.
const CHOICES: usize = 2;

fn span_of(site: WorkSite) -> u8 {
    match site {
        WorkSite::Strait => BRIDGE,
        WorkSite::Range => TUNNEL,
        WorkSite::Isthmus => CANAL,
        WorkSite::Ring => BULWARK,
        _ => 0,
    }
}

impl Game {
    pub fn work_def(&self, id: &str) -> Option<&WorkDef> {
        self.rs.src.projects.work.iter().find(|w| w.id == id)
    }
    /// Works that stand whole and serve `p`.
    pub fn standing_works(&self, p: PlayerId) -> impl Iterator<Item = (&Work, &WorkDef)> {
        self.s.works.values().filter(move |w| w.owner == p && w.done.is_some()).filter_map(|w| Some((w, self.work_def(&w.kind)?)))
    }
    pub fn active_works(&self, p: PlayerId) -> impl Iterator<Item = &Work> {
        self.s.works.values().filter(move |w| w.owner == p && w.done.is_none())
    }
    /// Per cent of all production given to mega projects.
    pub fn work_share(&self, p: PlayerId) -> i64 {
        self.active_works(p).map(|w| w.effort as i64).sum::<i64>().min(100)
    }
    pub fn night_shifts(&self, p: PlayerId) -> bool {
        self.active_works(p).any(|w| w.driven && w.effort > 0)
    }

    // ---------- what the ground has become ----------

    /// The working span on a tile, as `p` knows it (`None`: as it really is).
    pub fn span(&self, p: Option<PlayerId>, t: TileId) -> u8 {
        let real = self.s.tile(t).span;
        if real == 0 {
            return 0;
        }
        let s = match p {
            Some(p) if !self.s.player(p).visible.get(t) => self.s.player(p).memory.get(&t).map_or(0, |m| m.span),
            _ => real,
        };
        if s & WRECKED != 0 { 0 } else { s }
    }
    /// Land units have to take to boats here.
    pub fn wades(&self, t: TileId) -> bool {
        self.is_water(t) && self.span(None, t) != BRIDGE
    }
    /// Ships can be here.
    pub fn sails(&self, t: TileId) -> bool {
        self.is_water(t) || self.span(None, t) == CANAL
    }

    // ---------- finding places ----------

    fn work_reach(&self, p: PlayerId, d: &WorkDef) -> usize {
        d.size[1] + d.longer.iter().filter(|l| self.has_cap(p, &l.cap)).map(|l| l.by).sum::<usize>()
    }
    /// How many of a kind a player holds, finished or not.
    fn begun(&self, p: PlayerId, d: &WorkDef) -> usize {
        self.s.works.values().filter(|w| w.owner == p && w.kind == d.id).count()
    }
    fn free_for(&self, p: PlayerId, t: TileId) -> bool {
        self.tile_known(p, t).owner.is_none_or(|o| o == p)
    }
    fn untouched(&self, t: TileId) -> bool {
        self.natural_wonder(t).is_none() && self.s.city_at(t).is_none() && !self.s.works.values().any(|w| w.tiles.contains(&t))
    }
    pub fn work_cost(&self, d: &WorkDef, tiles: usize) -> i64 {
        (d.cost + d.per_tile * tiles as i64) * self.speed().cost_pct / 100
    }

    /// Steps from `a` to `b` over ground that passes, or `limit` if it takes at least that many.
    fn way_round(&self, p: PlayerId, a: TileId, b: TileId, limit: i32, open: &dyn Fn(TileId) -> bool) -> i32 {
        let mut seen = BTreeSet::from([a]);
        let mut queue = VecDeque::from([(a, 0)]);
        while let Some((t, n)) = queue.pop_front() {
            if t == b {
                return n;
            }
            if n + 1 >= limit {
                break;
            }
            for x in self.s.grid.neighbors(t) {
                if self.s.player(p).explored.get(x) && open(x) && seen.insert(x) {
                    queue.push_back((x, n + 1));
                }
            }
        }
        limit
    }

    /// Straight cuts through something that is in the way: water, mountains or land.
    fn cuts(&self, p: PlayerId, d: &WorkDef) -> Vec<(i32, Opening)> {
        let far = self.work_reach(p, d);
        let known = |t: TileId| self.s.player(p).explored.get(t);
        let dry = |t: TileId| !self.wades(t) && (self.s.tile(t).elev != Elevation::Mountain || self.span(Some(p), t) == TUNNEL);
        let wet = |t: TileId| self.span(Some(p), t) == CANAL || (self.is_water(t) && self.rs.terrain(self.s.tile(t).terrain).requires.as_ref().is_none_or(|c| self.has_cap(p, c)));
        let sea = d.site == WorkSite::Isthmus;
        let between = |t: TileId| match d.site {
            WorkSite::Strait => self.is_water(t),
            WorkSite::Range => self.s.tile(t).elev == Elevation::Mountain,
            // The cut itself runs through your own land, and spares what is already worth having.
            _ => !self.is_water(t) && self.s.tile(t).elev != Elevation::Mountain && self.s.tile(t).owner == Some(p) && self.s.tile(t).resource.is_none(),
        };
        let end = |t: TileId| if sea { wet(t) } else { dry(t) && self.natural_wonder(t).is_none() };
        let mut out = vec![];
        let mut tried = BTreeSet::new();
        for c in self.s.cities_of(p) {
            for &own in &c.tiles {
                // From a shore of ours for a bridge or a tunnel; for a canal, from the water beside our land.
                let starts: Vec<TileId> = if sea { self.s.grid.neighbors(own).collect() } else { vec![own] };
                for a in starts.into_iter().filter(|&a| known(a) && end(a)) {
                    for dir in 0..6 {
                        let mut tiles = vec![];
                        let mut at = a;
                        let b = loop {
                            let Some(n) = self.s.grid.neighbor(at, dir) else { break None };
                            if !known(n) {
                                break None;
                            }
                            if !between(n) {
                                break Some(n).filter(|_| !tiles.is_empty());
                            }
                            tiles.push(n);
                            at = n;
                            if tiles.len() > far {
                                break None;
                            }
                        };
                        let Some(b) = b.filter(|&b| end(b) && self.free_for(p, b)) else { continue };
                        if tiles.len() < d.size[0] || !tiles.iter().all(|&t| self.untouched(t) && self.free_for(p, t)) || !tried.insert((tiles[0].min(at), tiles[0].max(at), dir % 3)) {
                            continue;
                        }
                        // Worth it only where the way round is long, or where there is none.
                        let len = tiles.len() as i32 + 1;
                        let limit = len * 4 + 8;
                        let round = if sea { self.way_round(p, a, b, limit, &wet) } else { self.way_round(p, a, b, limit, &dry) };
                        if round < len * 2 + 3 {
                            continue;
                        }
                        // Somewhere to go on the far side: cities and land of our own weigh most.
                        let there = if sea { 6 } else { self.s.grid.range(b, 2).into_iter().filter(|&t| known(t) && dry(t)).map(|t| if self.s.tile(t).owner == Some(p) { 2 } else { 1 }).sum::<i32>() };
                        if there < 4 {
                            continue;
                        }
                        let near = self.s.grid.distance(c.tile, tiles[0]);
                        out.push((round * 3 / len * 4 + there * 2 - near * 3, Opening { kind: d.id.clone(), city: c.id, tiles, dir: dir as u8, cost: 0 }));
                    }
                }
            }
        }
        out
    }

    /// Places picked around one city.
    fn grounds(&self, p: PlayerId, d: &WorkDef, c: &City) -> Option<(i32, Opening)> {
        let g = &self.s.grid;
        let tile = |t: TileId| self.s.tile(t);
        let far = self.work_reach(p, d);
        let flat = |t: TileId| !self.is_water(t) && tile(t).elev == Elevation::Flat && tile(t).owner == Some(p) && self.untouched(t);
        let around = |r: i32| -> Vec<TileId> {
            let mut v: Vec<TileId> = g.range(c.tile, r).into_iter().filter(|&t| t != c.tile && tile(t).city == Some(c.id)).collect();
            v.sort_by_key(|&t| (g.distance(t, c.tile), t));
            v
        };
        let (mut tiles, score): (Vec<TileId>, i32) = match d.site {
            WorkSite::Ring => {
                let v: Vec<TileId> = g.neighbors(c.tile).filter(|&t| !self.is_water(t) && tile(t).elev != Elevation::Mountain && self.free_for(p, t) && self.untouched(t)).collect();
                // The closer a neighbour, the more it is worth.
                let risk = self.s.cities.values().filter(|o| o.owner != p && self.knows_city(p, o) && self.s.player(o.owner).kind == PlayerKind::Major && !self.s.allied(o.owner, p)).map(|o| g.distance(o.tile, c.tile)).min();
                (v, 20 - risk.unwrap_or(18).min(18) + c.pop as i32 / 2 + if self.s.player(p).capital == Some(c.id) { 4 } else { 0 })
            }
            WorkSite::Fields => {
                let fed = self.has_fresh_water(c.tile) || around(2).iter().any(|&t| tile(t).rivers != 0);
                let v: Vec<TileId> = if fed { around(2).into_iter().filter(|&t| flat(t) && tile(t).feature.is_none_or(|f| !self.rs.feature(f).rough)).collect() } else { vec![] };
                let n = v.len() as i32;
                (v, n + c.pop as i32)
            }
            WorkSite::Haven => {
                let best = g.neighbors(c.tile).filter(|&t| self.is_water(t) && !self.rs.terrain(tile(t).terrain).deep && self.free_for(p, t) && self.untouched(t)).max_by_key(|&t| (g.neighbors(t).filter(|&n| self.is_water(n)).count(), t));
                (best.into_iter().collect(), 8 + c.pop as i32)
            }
            WorkSite::Peak => {
                let best = around(self.rs.rules().city.border_radius).into_iter().find(|&t| tile(t).elev == Elevation::Mountain && self.untouched(t));
                (best.into_iter().collect(), 8 + c.pop as i32)
            }
            WorkSite::Sands => {
                let sand = |t: TileId| flat(t) && tile(t).feature.is_none() && tile(t).resource.is_none() && self.rs.terrain(tile(t).terrain).id == "desert";
                // One field, not scattered plots: grow from the nearest patch.
                let all: BTreeSet<TileId> = around(self.rs.rules().city.border_radius).into_iter().filter(|&t| sand(t)).collect();
                let mut best: Vec<TileId> = vec![];
                for &s in &all {
                    let mut v = vec![s];
                    let mut i = 0;
                    while i < v.len() && v.len() < far {
                        for n in g.neighbors(v[i]) {
                            if all.contains(&n) && !v.contains(&n) && v.len() < far {
                                v.push(n);
                            }
                        }
                        i += 1;
                    }
                    if v.len() > best.len() {
                        best = v;
                    }
                }
                let n = best.len() as i32;
                (best, n * 4)
            }
            _ => return None,
        };
        tiles.truncate(far);
        (tiles.len() >= d.size[0]).then(|| (score, Opening { kind: d.id.clone(), city: c.id, tiles, dir: 0, cost: 0 }))
    }

    /// Everything worth building now, best places first within each kind. Reads only what `p` knows.
    pub fn find_openings(&self, p: PlayerId) -> Vec<Opening> {
        let mut out = vec![];
        for d in self.rs.src.projects.work.iter().filter(|d| self.has_caps(p, &d.requires) && self.begun(p, d) < d.limit) {
            let mut found: Vec<(i32, Opening)> = match d.site {
                WorkSite::Strait | WorkSite::Range | WorkSite::Isthmus => self.cuts(p, d),
                WorkSite::Network => {
                    let tiles: Vec<TileId> = self.missing_roads(p).into_iter().flatten().collect::<BTreeSet<_>>().into_iter().filter(|&t| self.s.city_at(t).is_none()).collect();
                    let city = self.s.player(p).capital.filter(|c| self.s.cities.contains_key(c));
                    city.filter(|_| (d.size[0]..=d.size[1]).contains(&tiles.len())).map(|city| (0, Opening { kind: d.id.clone(), city, tiles, dir: 0, cost: 0 })).into_iter().collect()
                }
                _ => {
                    let taken: BTreeSet<CityId> = self.s.works.values().filter(|w| w.kind == d.id).map(|w| w.city).collect();
                    self.s.cities_of(p).filter(|c| c.occupied == 0 && c.pop >= 3 && !taken.contains(&c.id)).filter_map(|c| self.grounds(p, d, c)).collect()
                }
            };
            found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.tiles.cmp(&b.1.tiles)));
            let mut kept: Vec<Opening> = vec![];
            for (_, mut o) in found {
                // Two bridges side by side are one choice.
                if kept.len() < CHOICES && kept.iter().all(|k| self.s.grid.distance(k.tiles[0], o.tiles[0]) > 4 || (k.city != o.city && span_of(d.site) == BULWARK)) {
                    o.cost = self.work_cost(d, o.tiles.len());
                    kept.push(o);
                }
            }
            out.extend(kept);
        }
        out
    }

    /// Whether an offer made earlier still holds.
    fn still_open(&self, p: PlayerId, o: &Opening) -> Res {
        let d = self.work_def(&o.kind).ok_or("unknown project")?;
        ensure!(self.has_caps(p, &d.requires), "{} is not unlocked yet", d.name);
        ensure!(self.s.cities.get(&o.city).is_some_and(|c| c.owner == p), "the city that would lead this work is gone");
        ensure!(self.begun(p, d) < d.limit, "your people have raised as many of these as they ever will");
        let ok = |&t: &TileId| self.free_for(p, t) && self.s.city_at(t).is_none() && (d.site == WorkSite::Network || self.untouched(t));
        ensure!(o.tiles.iter().all(ok), "that ground is no longer free");
        Ok(())
    }

    // ---------- each turn ----------

    /// Looks for new places and tells the player about kinds of work they have not been offered before.
    pub(crate) fn update_openings(&mut self, p: PlayerId) {
        if self.rs.src.projects.work.is_empty() || self.s.cities_of(p).next().is_none() {
            return;
        }
        // Searching costs something and the land changes slowly, so seats take turns; old offers are checked every time.
        if (self.s.turn + p as u32) % 3 == 0 {
            let found = self.find_openings(p);
            let fresh: Vec<&Opening> = found.iter().filter(|o| !self.s.player(p).offered.contains(&o.kind)).collect();
            let news: Vec<(Id, TileId)> = fresh.iter().map(|o| (o.kind.clone(), o.tiles[0])).collect();
            self.s.player_mut(p).openings = found;
            for (kind, at) in news {
                if self.s.player_mut(p).offered.insert(kind.clone()) {
                    let d = self.work_def(&kind).unwrap();
                    let text = format!("Your engineers propose {}. {}", d.name, d.desc);
                    self.emit(Ev::new("mega_offer", text).by(p).at(at).private().with("work", kind));
                }
            }
        } else {
            let mut open = std::mem::take(&mut self.s.player_mut(p).openings);
            open.retain(|o| self.still_open(p, o).is_ok());
            self.s.player_mut(p).openings = open;
        }
    }

    /// Production a city keeps for itself once the great works have had their share.
    pub(crate) fn tithe(&mut self, id: CityId) -> i64 {
        let c = &self.s.cities[&id];
        let (p, own) = (c.owner, c.yields.production);
        if c.occupied > 0 || self.s.works.is_empty() {
            return own;
        }
        let list: Vec<(u32, i64)> = self.active_works(p).filter(|w| w.effort > 0 && !w.halted).map(|w| (w.id, own * w.effort as i64 / 100 * if w.driven { 100 + self.rs.src.projects.shift_work_pct } else { 100 })).collect();
        let mut left = own;
        for (w, worth) in list {
            let w = self.s.works.get_mut(&w).unwrap();
            w.progress += worth / 100;
            left -= own * w.effort as i64 / 100;
        }
        left.max(0)
    }

    /// After every city has given its share: stages, accidents, completion.
    pub(crate) fn works_step(&mut self) {
        let ids: Vec<u32> = self.s.works.keys().copied().collect();
        let r = self.rs.src.projects.clone();
        for id in ids {
            let w = self.s.works[&id].clone();
            if w.done.is_some() {
                continue;
            }
            let Some(d) = self.work_def(&w.kind).cloned() else { continue };
            let (p, at) = (w.owner, w.tiles[w.tiles.len() / 2]);
            // Nobody works in front of an enemy army.
            let foe = w.tiles.iter().any(|&t| self.s.units_at(t).any(|u| self.s.at_war(u.owner, p) && self.is_military(u)));
            if foe && !w.halted {
                self.emit(Ev::new("mega_halt", format!("Enemies stand on the works of {}. The crews have fled.", d.name)).by(p).at(at).private().with("work", w.kind.as_str()));
            }
            let mut progress = w.progress;
            if !foe && w.driven && w.effort > 0 && self.s.rng.percent(r.shift_accident_pct) {
                progress = (progress - w.cost * SCALE * r.accident_loss_pct / 100).max(0);
                self.add_weariness(p, 2);
                self.emit(Ev::new("mega_accident", format!("An accident in the night at {}. The crews ask how much further.", d.name)).by(p).at(at).private().with("work", w.kind.as_str()));
            }
            let stage = (progress * 3 / (w.cost * SCALE).max(1)).clamp(0, 3) as u8;
            let x = self.s.works.get_mut(&id).unwrap();
            x.progress = progress;
            x.halted = foe;
            x.stage = stage;
            // The great road opens as it goes.
            if d.site == WorkSite::Network {
                let n = (w.tiles.len() as i64 * progress / (w.cost * SCALE).max(1)).clamp(0, w.tiles.len() as i64) as usize;
                for &t in &w.tiles[..n] {
                    if self.s.tile(t).road == 0 {
                        self.s.tile_mut(t).road = 1;
                    }
                }
            }
            if stage >= 3 {
                self.finish_work(id);
            } else if stage > w.stage {
                let text = if stage == 1 { format!("{}: the foundations are laid.", d.name) } else { format!("{}: the greater part now stands.", d.name) };
                self.emit(Ev::new("mega_stage", text).by(p).at(at).private().with("work", w.kind.as_str()).with("stage", stage as u64));
            }
        }
    }

    fn finish_work(&mut self, id: u32) {
        let turn = self.s.turn;
        let w = self.s.works.get_mut(&id).unwrap();
        let again = w.broken;
        w.done = Some(turn);
        w.broken = false;
        w.effort = 0;
        w.driven = false;
        w.halted = false;
        w.stage = 3;
        w.progress = w.cost * SCALE;
        let w = w.clone();
        let Some(d) = self.work_def(&w.kind).cloned() else { return };
        let mark = span_of(d.site);
        for &t in &w.tiles {
            let ti = self.s.tile_mut(t);
            if mark != 0 {
                ti.span = mark;
            }
            if mark == CANAL {
                (ti.improvement, ti.feature, ti.pillaged) = (None, None, false);
            }
            if d.site == WorkSite::Network {
                ti.road = 1;
            }
        }
        // A bridge or a tunnel is met by a road at both ends.
        if matches!(mark, BRIDGE | TUNNEL) {
            let back = (w.dir as usize + 3) % 6;
            for t in [self.s.grid.neighbor(w.tiles[0], back), self.s.grid.neighbor(*w.tiles.last().unwrap(), w.dir as usize)].into_iter().flatten() {
                if !self.is_water(t) && self.s.tile(t).elev != Elevation::Mountain {
                    self.s.tile_mut(t).road = 1;
                }
            }
        }
        if let Some(c) = self.s.cities.get_mut(&w.city) {
            c.walls += d.walls;
        }
        let (p, at) = (w.owner, w.tiles[w.tiles.len() / 2]);
        let city = self.s.cities.get(&w.city).map_or(String::new(), |c| format!(" at {}", c.name));
        if again {
            self.emit(Ev::new("mega_stage", format!("{} stands again.", d.name)).by(p).at(at).private().with("work", w.kind.as_str()).with("stage", 3));
        } else {
            self.emit(Ev::new("mega_done", format!("{} completes {}{city}!", self.pname(p), d.name)).by(p).at(at).known().with("work", w.kind.as_str()));
        }
        self.recompute_player(p);
    }

    /// An enemy tears at a work: a building site loses progress, a finished one breaks. Returns its name.
    pub(crate) fn wreck_work(&mut self, p: PlayerId, t: TileId) -> Option<(PlayerId, String)> {
        let w = self.s.works.values().find(|w| w.tiles.contains(&t) && self.s.at_war(p, w.owner) && (w.done.is_some() || w.progress > 0))?;
        let (id, owner, whole) = (w.id, w.owner, w.done.is_some());
        let d = self.work_def(&w.kind)?.clone();
        // A road is torn up tile by tile, like any other.
        if d.site == WorkSite::Network {
            return None;
        }
        let r = &self.rs.src.projects;
        let (repair, raid) = (r.repair_pct, r.raid_loss_pct);
        let w = self.s.works.get_mut(&id).unwrap();
        if whole {
            w.done = None;
            w.broken = true;
            w.effort = 0;
            w.driven = false;
            w.progress = w.cost * SCALE * (100 - repair) / 100;
            w.stage = (w.progress * 3 / (w.cost * SCALE).max(1)) as u8;
            let tiles = w.tiles.clone();
            for x in tiles {
                let s = &mut self.s.tile_mut(x).span;
                if *s != 0 {
                    *s |= WRECKED;
                }
                // Whoever stood on the bridge takes to the boats.
                let soaked: Vec<UnitId> = self.s.units_at(x).filter(|u| self.is_water(x) && self.uclass(u).domain == Domain::Land).map(|u| u.id).collect();
                for u in soaked {
                    self.s.units.get_mut(&u).unwrap().embarked = true;
                }
            }
        } else {
            w.progress = (w.progress - w.cost * SCALE * raid / 100).max(0);
        }
        Some((owner, d.name))
    }

    /// Keeps works with the city that led them when it changes hands.
    pub(crate) fn hand_over_works(&mut self, city: CityId, to: PlayerId) {
        for w in self.s.works.values_mut().filter(|w| w.city == city) {
            w.owner = to;
            w.effort = 0;
            w.driven = false;
        }
    }
    pub(crate) fn abandon_works(&mut self, city: CityId) {
        let gone: Vec<Work> = self.s.works.values().filter(|w| w.city == city).cloned().collect();
        for w in gone {
            w.tiles.iter().for_each(|&t| self.s.tile_mut(t).span = 0);
            self.s.works.remove(&w.id);
        }
    }
    /// What each player last saw of every work. Whoever sees one end of a tunnel knows it comes out at the other.
    pub(crate) fn note_works(&mut self, p: PlayerId) {
        let pl = &self.s.players[p as usize];
        let seen: Vec<(u32, u8, bool)> = self.s.works.values().filter(|w| w.tiles.iter().any(|&t| pl.visible.get(t))).map(|w| (w.id, w.look(), w.owner == p)).collect();
        for (id, look, own) in seen {
            if !own && self.s.works[&id].seen.get(&p) != Some(&look) {
                self.s.works.get_mut(&id).unwrap().seen.insert(p, look);
            }
            for t in self.s.works[&id].tiles.clone() {
                let span = self.s.tile(t).span;
                let pl = self.s.player_mut(p);
                if span != 0 && !pl.visible.get(t) && pl.explored.get(t) {
                    pl.memory.entry(t).or_default().span = span;
                }
            }
        }
    }

    // ---------- orders ----------

    pub fn cmd_start_work(&mut self, p: PlayerId, kind: &str, tile: TileId, effort: u8) -> Res {
        let o = self.s.player(p).openings.iter().find(|o| o.kind == kind && o.tiles.first() == Some(&tile)).cloned().ok_or("nobody has proposed this")?;
        self.still_open(p, &o)?;
        let r = &self.rs.src.projects;
        ensure!(self.active_works(p).filter(|w| !w.broken).count() < r.max_active, "{} mega projects are already under way", r.max_active);
        ensure!(self.work_share(p) + effort as i64 <= r.share_max, "mega projects may take at most {}% of all production", r.share_max);
        let id = self.s.new_id();
        let name = self.work_def(kind).unwrap().name.clone();
        let at = o.tiles[o.tiles.len() / 2];
        let w = Work { id, owner: p, kind: o.kind.clone(), city: o.city, tiles: o.tiles.clone(), dir: o.dir, cost: o.cost, progress: 0, effort, driven: false, stage: 0, halted: false, broken: false, begun: self.s.turn, done: None, seen: BTreeMap::new() };
        self.s.works.insert(id, w);
        let spent: BTreeSet<TileId> = o.tiles.into_iter().collect();
        self.s.player_mut(p).openings.retain(|x| !(x.kind == kind && x.tiles.first() == Some(&tile)) && !x.tiles.iter().any(|t| spent.contains(t)));
        self.emit(Ev::new("mega_start", format!("{} breaks ground for {name}.", self.pname(p))).by(p).at(at).with("work", kind));
        self.recompute_player(p);
        Ok(())
    }
    pub fn cmd_set_work(&mut self, p: PlayerId, id: u32, effort: u8, driven: bool) -> Res {
        let w = self.s.works.get(&id).filter(|w| w.owner == p && w.done.is_none()).ok_or("no such project under way")?;
        let max = self.rs.src.projects.share_max;
        ensure!(self.work_share(p) - w.effort as i64 + effort as i64 <= max, "mega projects may take at most {max}% of all production");
        let w = self.s.works.get_mut(&id).unwrap();
        w.effort = effort;
        w.driven = driven;
        self.recompute_player(p);
        Ok(())
    }
    pub fn cmd_drop_work(&mut self, p: PlayerId, id: u32) -> Res {
        let w = self.s.works.get(&id).filter(|w| w.owner == p && w.done.is_none()).ok_or("no such project under way")?;
        ensure!(!w.broken, "it has served your people. Repair it or let it stand as it is");
        let (kind, at) = (w.kind.clone(), w.tiles[0]);
        self.s.works.remove(&id);
        let name = self.work_def(&kind).map_or(kind, |d| d.name.clone());
        self.emit(Ev::new("mega_drop", format!("{name} is given up. What was built falls to ruin.")).by(p).at(at).private());
        self.recompute_player(p);
        Ok(())
    }
}
