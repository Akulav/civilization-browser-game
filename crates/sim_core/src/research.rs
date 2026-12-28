//! Tech and civic progress, cost scaling and catch-up discounts.

use crate::ensure;
use crate::game::*;
use crate::modifiers::{Ctx, Stat};
use crate::ruleset::*;
use crate::state::*;
use std::collections::{BTreeMap, BTreeSet};

impl Game {
    /// Known nodes expressed as base ids, so replaced techs compare equal across civs.
    pub fn known_bases(&self, p: PlayerId, k: TreeKind) -> BTreeSet<Id> {
        self.known_nodes(p, k).filter_map(|n| n.base.clone()).collect()
    }

    pub fn can_research(&self, p: PlayerId, k: TreeKind, id: &str) -> bool {
        let pl = self.s.player(p);
        let known = &pl.research[k as usize].known;
        self.rs.tree(&pl.civ, k).nodes.get(id).is_some_and(|n| !known.contains(id) && n.prereqs.iter().all(|r| known.contains(r)))
    }

    /// Per cent that the size of the realm adds to every research and civic cost.
    pub fn sprawl(&self, p: PlayerId) -> i64 {
        let r = &self.rs.rules().pacing;
        (self.s.cities_of(p).count() as i64 - r.city_cost_free).max(0) * r.city_cost_pct
    }

    /// Whole points needed, after speed, era scaling, modifiers and the "known by others" discount.
    pub fn research_cost(&self, p: PlayerId, k: TreeKind, id: &str) -> i64 {
        let pl = self.s.player(p);
        let Some(n) = self.rs.tree(&pl.civ, k).nodes.get(id) else { return i64::MAX / 1000 };
        let r = &self.rs.rules().pacing;
        let base = n.cost * self.speed().cost_pct / 100 * r.era_cost_pct[n.era as usize] / 100;
        let sharers = match &n.base {
            Some(b) => self
                .s
                .majors()
                .filter(|o| o.id != p && pl.met.contains(&o.id))
                .filter(|o| {
                    let t = self.rs.tree(&o.civ, k);
                    t.by_base(b).is_some_and(|m| o.research[k as usize].known.contains(&m.id))
                })
                .count() as i64,
            None => 0,
        };
        let discount = (sharers * r.known_by_others_pct).min(r.known_by_others_max_pct);
        let stat = if k == TreeKind::Tech { Stat::TechCost } else { Stat::CivicCost };
        let pct = self.player_total(p, stat, &Ctx::default()).pct as i64;
        let raw = if self.practice_of(p, k, n).is_some() { r.unpractised_pct } else { 0 };
        (base * (100 + raw) / 100 * (100 - discount) / 100 * (100 + pct) / 100 * (100 + self.sprawl(p)) / 100).max(1)
    }

    /// The groundwork `p` has still to lay for a technology, if any.
    pub fn practice_of(&self, p: PlayerId, k: TreeKind, n: &NodeDef) -> Option<&PracticeDef> {
        if k != TreeKind::Tech || self.rs.rules().pacing.unpractised_pct == 0 {
            return None;
        }
        let base = n.base.as_ref()?;
        self.rs.src.techs.practice.iter().find(|x| x.node == *base).filter(|_| !self.s.player(p).practised.contains(base))
    }

    /// Everything a people has to show for itself, counted once: `imp:farm`, `bld:library`, `cls:cavalry`,
    /// `res:iron`, `pop`, `cities`, `kills` and so on. Groundwork is measured against these.
    pub fn tally(&self, p: PlayerId) -> BTreeMap<String, i64> {
        let mut out: BTreeMap<String, i64> = BTreeMap::new();
        let mut add = |k: String, n: i64| *out.entry(k).or_default() += n;
        let pl = self.s.player(p);
        for c in self.s.cities_of(p) {
            add("cities".into(), 1);
            add("pop".into(), c.pop as i64);
            if self.is_coastal(c.tile) {
                add("coastal".into(), 1);
            }
            for b in &c.buildings {
                let d = self.rs.building(b);
                add(format!("bld:{}", d.replaces.as_ref().unwrap_or(&d.id)), 1);
                if d.kind == BuildingKind::Wonder {
                    add("wonders".into(), 1);
                } else {
                    add("buildings".into(), 1);
                }
            }
            for &t in &c.tiles {
                let ti = self.s.tile(t);
                let Some(i) = ti.improvement.filter(|_| !ti.pillaged) else { continue };
                add(format!("imp:{}", self.rs.improvement(i).id), 1);
                if let Some(r) = self.seen_resource(p, t).filter(|r| r.improvement == self.rs.improvement(i).id) {
                    add(format!("res:{}", r.id), 1);
                }
                if ti.elev == Elevation::Hill {
                    add("hill_works".into(), 1);
                }
                if ti.rivers != 0 {
                    add("river_works".into(), 1);
                }
            }
            for &t in &c.tiles {
                if self.s.tile(t).road > 0 {
                    add("roads".into(), 1);
                }
            }
        }
        for u in self.s.units_of(p) {
            add(format!("cls:{}", self.udef(u).class), 1);
            if self.is_military(u) {
                add("army".into(), 1);
                if u.level >= 2 {
                    add("veterans".into(), 1);
                }
            }
        }
        add("spies".into(), self.s.spies.values().filter(|s| s.owner == p).count() as i64);
        add("routes".into(), self.s.routes.values().filter(|r| r.owner == p).count() as i64);
        add("routes_done".into(), pl.stats.routes_done);
        add("kills".into(), pl.stats.kills);
        add("losses".into(), pl.stats.losses);
        add("met".into(), pl.met.iter().filter(|&&o| self.s.player(o).kind != PlayerKind::Free && o != p).count() as i64);
        add("laws".into(), pl.laws.len() as i64);
        add("works".into(), self.s.works.values().filter(|w| w.owner == p && w.done.is_some()).count() as i64);
        add("explored".into(), pl.explored.count() as i64 * 100 / self.s.grid.len().max(1) as i64);
        add("great".into(), pl.great_count as i64);
        out
    }

    /// Once a turn: what has been done often enough counts as learned for good.
    pub(crate) fn practice_step(&mut self, p: PlayerId) {
        if self.rs.rules().pacing.unpractised_pct == 0 {
            return;
        }
        let have = self.tally(p);
        let tree = self.rs.tree(&self.s.player(p).civ, TreeKind::Tech);
        let known = &self.s.player(p).research[0].known;
        let done: Vec<(Id, String, String, bool)> = self
            .rs
            .src
            .techs
            .practice
            .iter()
            .filter(|x| !self.s.player(p).practised.contains(&x.node) && x.count.iter().filter_map(|k| have.get(k)).sum::<i64>() >= x.amount)
            .filter_map(|x| tree.by_base(&x.node).map(|n| (x.node.clone(), n.id.clone(), n.name.clone(), !known.contains(&n.id) && n.prereqs.iter().all(|r| known.contains(r)))))
            .collect();
        for (base, id, name, near) in done {
            self.s.player_mut(p).practised.insert(base);
            // Only what can be studied now is news; the rest shows in the tree.
            if near {
                self.emit(Ev::new("insight", format!("The groundwork for {name} is laid. It will come far easier now.")).by(p).private().with("node", id));
            }
        }
    }

    pub fn cmd_research(&mut self, p: PlayerId, k: TreeKind, id: &str) -> Res {
        let pl = self.s.player(p);
        let tree = self.rs.tree(&pl.civ, k);
        ensure!(tree.nodes.contains_key(id), "unknown technology");
        let known = &pl.research[k as usize].known;
        ensure!(!known.contains(id), "already known");
        // Queue every missing prerequisite in topological order, ending with the goal.
        let mut need = BTreeSet::from([id.to_string()]);
        let mut stack = vec![id.to_string()];
        while let Some(x) = stack.pop() {
            for r in &tree.nodes[&x].prereqs {
                if !known.contains(r) && need.insert(r.clone()) {
                    stack.push(r.clone());
                }
            }
        }
        let mut queue: Vec<Id> = tree.order.iter().filter(|x| need.contains(*x)).cloned().collect();
        let first = queue.remove(0);
        let r = &mut self.s.player_mut(p).research[k as usize];
        r.current = Some(first);
        r.queue = queue;
        self.flush_research(p, k);
        Ok(())
    }

    /// Adds points (hundredths) and completes whatever they pay for.
    pub fn add_research(&mut self, p: PlayerId, k: TreeKind, amount: i64) {
        self.s.player_mut(p).research[k as usize].pool += amount.max(0);
        self.flush_research(p, k);
    }

    fn flush_research(&mut self, p: PlayerId, k: TreeKind) {
        // Bounded by the tree size; each pass completes one node.
        for _ in 0..200 {
            let r = &self.s.player(p).research[k as usize];
            let Some(cur) = r.current.clone() else { return };
            let cost = self.research_cost(p, k, &cur) * SCALE;
            let keep = self.rs.rules().pacing.overflow_pct;
            let r = &mut self.s.player_mut(p).research[k as usize];
            let prog = r.progress.entry(cur.clone()).or_default();
            *prog += std::mem::take(&mut r.pool);
            if *prog < cost {
                return;
            }
            r.pool = (*prog - cost) * keep / 100;
            r.progress.remove(&cur);
            r.current = if r.queue.is_empty() { None } else { Some(r.queue.remove(0)) };
            self.learn(p, k, &cur);
        }
    }

    pub fn learn(&mut self, p: PlayerId, k: TreeKind, id: &str) {
        if !self.s.player_mut(p).research[k as usize].known.insert(id.to_string()) {
            return;
        }
        let before = self.s.player(p).caps.clone();
        let era_before = self.known_nodes(p, TreeKind::Tech).filter(|n| n.id != id).map(|n| n.era).max().unwrap_or(0);
        self.recompute_caps(p);
        let node = self.rs.tree(&self.s.player(p).civ, k).nodes[id].clone();
        let kind = if k == TreeKind::Tech { "tech" } else { "civic" };
        let new: Vec<_> = self.s.player(p).caps.difference(&before).cloned().collect();
        let ev = Ev::new(kind, format!("{} complete.", node.name)).by(p).private().with("node", id).with("caps", new);
        self.emit(ev);
        let era = self.era(p);
        if k == TreeKind::Tech && era > era_before {
            let name = self.rs.src.techs.era[era as usize].name.clone();
            self.emit(Ev::new("era", format!("{} enters the {name}.", self.pname(p))).by(p).known().with("era", era));
        }
        self.recompute_player(p);
        self.refresh_vision(p);
    }
}
