//! Laying roads: which way a road should run, which cities still need one, and the order that
//! sends a worker to build one from here to there. A road that meets a river crosses it on a
//! bridge; `builds_bridges` turns timber crossings into stone ones that no longer slow anybody.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::state::*;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap};

/// About fourteen open tiles of new road; longer than that is a job for later cities.
const REACH: i32 = 150;

impl Game {
    /// Workers whose data names no number of uses keep working forever. Matches begun under an
    /// older ruleset keep the uses they were trained with.
    pub fn tireless(&self, u: &Unit) -> bool {
        self.udef(u).charges == 0
    }

    /// A road, a great bridge or a tunnel, as `p` knows it.
    pub fn paved(&self, p: PlayerId, t: TileId) -> bool {
        self.tile_known(p, t).road == 1 || matches!(self.span(Some(p), t), crate::works::BRIDGE | crate::works::TUNNEL)
    }

    /// The cheapest line for a road, using what is already there. Only counts on what `p` knows.
    pub fn road_line(&self, p: PlayerId, from: TileId, limit: i32, goal: &dyn Fn(TileId) -> bool) -> Option<Vec<TileId>> {
        let g = &self.s.grid;
        let pl = self.s.player(p);
        let mut best: BTreeMap<TileId, (i32, TileId)> = BTreeMap::from([(from, (0, from))]);
        let mut heap = BinaryHeap::from([Reverse((0, from))]);
        while let Some(Reverse((c, t))) = heap.pop() {
            if c > best[&t].0 {
                continue;
            }
            if t != from && goal(t) {
                let mut line = vec![t];
                while *line.last().unwrap() != from {
                    line.push(best[line.last().unwrap()].1);
                }
                line.reverse();
                return Some(line);
            }
            for n in g.neighbors(t) {
                let ti = self.tile_known(p, n);
                let deck = matches!(self.span(Some(p), n), crate::works::BRIDGE | crate::works::TUNNEL);
                if !pl.explored.get(n) || (!deck && (self.is_water(n) || ti.elev == Elevation::Mountain)) || self.span(Some(p), n) == crate::works::CANAL || self.natural_wonder(n).is_some() || ti.owner.is_some_and(|o| o != p) {
                    continue;
                }
                let river = self.s.tile(t).rivers & (1 << g.dir_to(t, n).unwrap_or(0)) != 0;
                let step = if ti.road == 1 || deck { 1 } else { 10 + if self.is_rough_tile(&ti) { 3 } else { 0 } + if river { 4 } else { 0 } };
                let nc = c + step;
                if nc <= limit && best.get(&n).is_none_or(|b| nc < b.0) {
                    best.insert(n, (nc, t));
                    heap.push(Reverse((nc, n)));
                }
            }
        }
        None
    }

    /// Tiles still missing a road so that every city hangs together, one list for each city left out.
    pub fn missing_roads(&self, p: PlayerId) -> Vec<Vec<TileId>> {
        let start = self.s.player(p).capital.filter(|c| self.s.cities.get(c).is_some_and(|c| c.owner == p)).or_else(|| self.s.cities_of(p).next().map(|c| c.id));
        let Some(start) = start else { return vec![] };
        let mut net: BTreeSet<TileId> = BTreeSet::from([self.s.cities[&start].tile]);
        let grow = |net: &mut BTreeSet<TileId>, seed: TileId| {
            let mut open = vec![seed];
            net.insert(seed);
            while let Some(t) = open.pop() {
                for n in self.s.grid.neighbors(t) {
                    if self.paved(p, n) && net.insert(n) {
                        open.push(n);
                    }
                }
            }
        };
        grow(&mut net, self.s.cities[&start].tile);
        let mut rest: Vec<TileId> = self.s.cities_of(p).map(|c| c.tile).collect();
        rest.sort_by_key(|&t| (self.s.grid.distance(t, self.s.cities[&start].tile), t));
        let mut out = vec![];
        for t in rest {
            if net.contains(&t) {
                continue;
            }
            let Some(line) = self.road_line(p, t, REACH, &|n| net.contains(&n)) else { continue };
            out.push(line.iter().copied().filter(|&n| !self.paved(p, n)).collect());
            // Plan the next one as if this one were built.
            net.extend(line);
            grow(&mut net, t);
        }
        out
    }

    pub fn cmd_road_to(&mut self, p: PlayerId, id: UnitId, to: TileId) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.unit_has(u, "builds_improvements"), "this unit cannot build");
        ensure!(self.tireless(u), "this worker has too few uses left for a whole road");
        ensure!(self.has_cap(p, "unlocks_roads"), "roads are not unlocked yet");
        ensure!((to as usize) < self.s.grid.len() && to != u.tile, "choose another tile");
        ensure!(self.road_line(p, u.tile, REACH * 3, &|t| t == to).is_some(), "no road can be built to that tile");
        let u = self.s.units.get_mut(&id).unwrap();
        u.order = Some(Order::Road { to });
        u.fortified = 0;
        self.road_step(id);
        Ok(())
    }

    /// Paves the tile underfoot, then walks on toward the next gap.
    pub fn road_step(&mut self, id: UnitId) {
        for _ in 0..3 {
            let Some(u) = self.s.units.get(&id) else { return };
            let Some(Order::Road { to }) = u.order else { return };
            if u.moves <= 0 {
                return;
            }
            let (me, here) = (u.owner, u.tile);
            if !self.paved(me, here) && !self.is_water(here) {
                let _ = self.cmd_road(me, id);
                if here == to {
                    self.s.units.get_mut(&id).unwrap().order = None;
                }
                return;
            }
            let line = if here == to { None } else { self.road_line(me, here, REACH * 3, &|t| t == to) };
            let Some(line) = line else {
                self.s.units.get_mut(&id).unwrap().order = None;
                return;
            };
            let gap = line.iter().skip(1).position(|&t| !self.paved(me, t)).map_or(line.len(), |i| i + 2);
            self.walk(id, &line[1..gap]);
            if self.s.units.get(&id).is_none_or(|u| u.tile == here) {
                return;
            }
        }
    }
}
