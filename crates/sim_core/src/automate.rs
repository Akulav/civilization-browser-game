//! Builders that look after themselves. Bots use the same judgement, so an automated builder
//! is exactly as clever as a bot's.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::path::{Budget, Occupancy};
use crate::ruleset::*;
use crate::state::*;
use std::collections::BTreeSet;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Job {
    Improve(Id),
    Repair,
    Road,
}

impl Game {
    /// The job that pays back soonest for this worker: what the land gains, divided by the
    /// turns until it is done. `avoid` marks tiles that are taken or unsafe.
    pub fn best_job(&self, id: UnitId, occ: &Occupancy, budget: &mut Budget, avoid: &dyn Fn(TileId) -> bool) -> Option<(TileId, Job)> {
        let u = self.s.units.get(&id)?;
        let (me, layer, eng) = (u.owner, self.uclass(u).layer, self.unit_has(u, "engineer"));
        let boats = self.has_cap(me, "unlocks_coastal_embark");
        let mut jobs: Vec<(i64, TileId, Job)> = vec![];
        for city in self.s.cities_of(me) {
            let hungry = city.pop < 6;
            for &t in &city.tiles {
                if self.s.grid.distance(u.tile, t) > 12 || (self.is_water(t) && !boats) || avoid(t) || (t != u.tile && !self.layer_free(t, layer, id)) {
                    continue;
                }
                let ti = self.s.tile(t);
                let worked = city.worked.contains(&t);
                // Land nobody works yet still matters, only later.
                let near = if worked { 100 } else if self.s.grid.distance(city.tile, t) <= 2 { 62 } else { 40 };
                if ti.pillaged {
                    jobs.push((if worked { 95 } else { 60 }, t, Job::Repair));
                    continue;
                }
                if ti.improvement.is_some() {
                    continue;
                }
                for (i, imp) in self.rs.src.terrain.improvement.iter().enumerate() {
                    if imp.tags.iter().any(|x| x == "fort") || self.can_improve(me, t, i as u8, eng).is_err() {
                        continue;
                    }
                    let mut y = imp.yields;
                    for b in imp.bonus.iter().filter(|b| self.has_cap(me, &b.cap)) {
                        y += b.yields;
                    }
                    let base = y.food * if hungry { 26 } else { 18 } + y.production * 24 + y.gold * 12 + y.science * 20 + y.culture * 18;
                    let special = self.seen_resource(me, t).filter(|r| r.improvement == imp.id).map_or(0, |r| match r.kind {
                        // The first copy of a luxury calms every city; strategic goods arm them.
                        ResourceKind::Luxury if self.resource_ledger(me, &r.id).0 == 0 => 110,
                        ResourceKind::Strategic if self.resource_ledger(me, &r.id).0 == 0 => 80,
                        ResourceKind::Luxury | ResourceKind::Strategic => 40,
                        ResourceKind::Bonus => 22,
                    });
                    let v = base * near / 100 + special;
                    if v > 0 {
                        jobs.push((v, t, Job::Improve(imp.id.clone())));
                    }
                }
            }
        }
        // Roads tie the realm together: from every city left out, toward the ones already joined.
        if self.tireless(u) && self.has_cap(me, "unlocks_roads") {
            for gaps in self.missing_roads(me) {
                let next = gaps.into_iter().filter(|&t| (t == u.tile || self.layer_free(t, layer, id)) && !avoid(t)).min_by_key(|&t| (self.s.grid.distance(u.tile, t), t));
                if let Some(t) = next.filter(|&t| self.s.grid.distance(u.tile, t) <= 12) {
                    jobs.push((66, t, Job::Road));
                }
            }
        }
        let pace = (self.max_moves(u) / SCALE as i32).max(1) as i64;
        let rate = |v: i64, turns: i64| v * 100 / (turns + 3);
        jobs.sort_by_key(|(v, t, _)| (std::cmp::Reverse(rate(*v, self.s.grid.distance(u.tile, *t) as i64 / pace)), *t));
        // Straight lines lie; ask the pathfinder about the few that look best.
        let mut best: Option<(i64, TileId, Job)> = None;
        for (v, t, job) in jobs.into_iter().take(6) {
            let turns = if t == u.tile {
                0
            } else if budget.nodes_left < budget.per_search / 4 {
                self.s.grid.distance(u.tile, t) as i64 / pace
            } else {
                match self.find_path(u, t, occ, budget, false) {
                    Some(p) => p.turns as i64,
                    None => continue,
                }
            };
            let r = rate(v, turns);
            if best.as_ref().is_none_or(|b| r > b.0) {
                best = Some((r, t, job));
            }
        }
        best.map(|(_, t, j)| (t, j))
    }

    pub fn cmd_automate(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.unit_has(u, "builds_improvements"), "only builders and engineers can work on their own");
        self.s.units.get_mut(&id).unwrap().order = Some(Order::Automate { to: None });
        self.automate_step(id);
        Ok(())
    }

    /// Walks to the best job and does it, or waits in the nearest city when there is none.
    pub fn automate_step(&mut self, id: UnitId) {
        for _ in 0..3 {
            let Some(u) = self.s.units.get(&id) else { return };
            if u.moves <= 0 {
                return;
            }
            let (me, here) = (u.owner, u.tile);
            let mut danger: BTreeSet<TileId> = BTreeSet::new();
            for e in self.s.units.values() {
                if self.s.at_war(me, e.owner) && self.is_military(e) && self.unit_visible_to(me, e) {
                    danger.extend(self.s.grid.range(e.tile, 3));
                }
            }
            let taken: BTreeSet<TileId> =
                self.s.units_of(me).filter(|o| o.id != id).filter_map(|o| if let Some(Order::Automate { to }) = o.order { to } else { None }).collect();
            let occ = self.occupancy(Some(me));
            let job = if danger.contains(&here) { None } else { self.best_job(id, &occ, &mut Budget::unlimited(), &|t| danger.contains(&t) || taken.contains(&t)) };
            let goal = match &job {
                Some((t, _)) => Some(*t),
                None => self.s.cities_of(me).min_by_key(|c| (self.s.grid.distance(c.tile, here), c.id)).map(|c| c.tile),
            };
            let keep = Some(Order::Automate { to: job.as_ref().map(|j| j.0) });
            self.s.units.get_mut(&id).unwrap().order = keep.clone();
            match (goal, job) {
                (Some(t), Some((_, job))) if t == here => {
                    let done = match job {
                        Job::Improve(i) => self.cmd_improve(me, id, &i),
                        Job::Repair => self.cmd_repair(me, id),
                        Job::Road => self.cmd_road(me, id),
                    };
                    if let Some(u) = self.s.units.get_mut(&id) {
                        u.order = Some(Order::Automate { to: None });
                    }
                    debug_assert!(done.is_ok(), "{done:?}");
                    return;
                }
                (Some(t), _) if t != here => {
                    let path = self.find_path(&self.s.units[&id], t, &occ, &mut Budget::unlimited(), false);
                    let Some(path) = path else { return };
                    self.walk(id, &path.steps);
                    match self.s.units.get_mut(&id) {
                        Some(u) => u.order = keep,
                        None => return,
                    }
                    if self.s.units[&id].tile == here {
                        return;
                    }
                }
                _ => return,
            }
        }
    }
}
