//! Movement costs, A* with a node budget, and move execution.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::ruleset::*;
use crate::state::*;
use crate::works::{BRIDGE, BULWARK, CANAL, TUNNEL};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

/// Everything about a unit that affects movement, resolved once per search.
pub struct Mover {
    pub id: UnitId,
    pub owner: PlayerId,
    pub domain: Domain,
    pub layer: Layer,
    pub embarks: bool,
    pub rough_free: bool,
    pub ignores_zoc: bool,
    pub ignores_borders: bool,
    pub bridges: bool,
    pub rail: bool,
    pub max: i32,
    pub max_embarked: i32,
    pub military: bool,
    /// Judge rules by ground truth (actually walking) rather than by what the owner knows.
    pub truth: bool,
}

/// What one player believes occupies the map. Built once and shared by many searches.
#[derive(Default)]
pub struct Occupancy {
    pub units: BTreeMap<TileId, Vec<(UnitId, PlayerId, Layer, bool)>>,
}

/// What a search needs to know of one tile, looked up the first time it gets there.
#[derive(Clone, Copy)]
struct Footing {
    /// Enemies have to stop here.
    wall: bool,
    road: bool,
    rough: bool,
    rivers: u8,
    water: bool,
    city: bool,
    zoc: bool,
    weather: i32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Entry {
    No,
    /// May pass through but not stop.
    Pass,
    Stop,
}

/// Counts A* expansions so bot turns have a hard, deterministic compute ceiling.
#[derive(Clone, Debug)]
pub struct Budget {
    pub nodes_left: u32,
    pub per_search: u32,
}
impl Budget {
    pub fn unlimited() -> Self {
        Budget { nodes_left: u32::MAX, per_search: 20_000 }
    }
}

#[derive(Clone, Debug)]
pub struct Path {
    /// Tiles after the start, ending at the goal.
    pub steps: Vec<TileId>,
    /// Turns needed, counting the current one.
    pub turns: i32,
}

impl Game {
    pub fn mover(&self, u: &Unit) -> Mover {
        let c = self.uclass(u);
        let mut probe = u.clone();
        probe.embarked = false;
        let max = self.max_moves(&probe);
        probe.embarked = true;
        Mover {
            id: u.id,
            owner: u.owner,
            domain: c.domain,
            layer: c.layer,
            embarks: c.domain == Domain::Land && self.has_cap(u.owner, "unlocks_coastal_embark"),
            rough_free: self.unit_has(u, "ignores_rough"),
            ignores_zoc: self.unit_has(u, "ignores_zoc"),
            ignores_borders: self.unit_has(u, "ignores_borders"),
            bridges: self.has_cap(u.owner, "builds_bridges"),
            rail: self.has_cap(u.owner, &self.rs.rules().movement.rail_cap),
            max,
            max_embarked: self.max_moves(&probe),
            military: matches!(c.layer, Layer::Military | Layer::Air),
            truth: false,
        }
    }

    /// A tile as `p` last saw it. Planning against this keeps routes, highlights and error
    /// messages from betraying anything that changed under the fog.
    pub fn tile_known(&self, p: PlayerId, t: TileId) -> std::borrow::Cow<'_, Tile> {
        let ti = self.s.tile(t);
        let pl = self.s.player(p);
        if pl.visible.get(t) {
            return std::borrow::Cow::Borrowed(ti);
        }
        let mut k = ti.clone();
        match pl.memory.get(&t) {
            Some(m) => (k.owner, k.improvement, k.pillaged, k.road, k.site, k.feature, k.span) = (m.owner, m.improvement, m.pillaged, m.road, m.site, m.feature, m.span),
            None => (k.owner, k.improvement, k.pillaged, k.road, k.site, k.span) = (None, None, false, 0, false, 0),
        }
        std::borrow::Cow::Owned(k)
    }
    /// Owner of the city `p` believes stands here.
    pub fn city_known(&self, p: PlayerId, t: TileId) -> Option<PlayerId> {
        if self.s.player(p).visible.get(t) {
            self.s.city_at(t).map(|c| c.owner)
        } else {
            self.s.player(p).memory.get(&t).and_then(|m| m.city.as_ref()).map(|c| c.3)
        }
    }

    /// Has `p` ever laid eyes on this city?
    pub fn knows_city(&self, p: PlayerId, c: &City) -> bool {
        self.city_known(p, c.tile).is_some()
    }

    /// Occupancy as `p` sees it; pass `None` for ground truth.
    pub fn occupancy(&self, p: Option<PlayerId>) -> Occupancy {
        let mut o = Occupancy::default();
        for u in self.s.units.values() {
            if p.is_none_or(|p| self.unit_visible_to(p, u)) {
                let zoc = self.unit_has(u, "zoc") && !u.embarked;
                o.units.entry(u.tile).or_default().push((u.id, u.owner, self.uclass(u).layer, zoc));
            }
        }
        o
    }

    /// Border rules: closed borders, spawn protection and demilitarised zones.
    pub fn may_trespass(&self, m: &Mover, t: TileId) -> bool {
        let d = &self.rs.rules().diplomacy;
        let knows = |t: TileId| m.truth || self.s.player(m.owner).explored.get(t);
        if m.military && self.s.turn <= d.spawn_buffer_turns {
            let guarded = self.s.majors().filter(|o| o.id != m.owner).any(|o| {
                o.capital.and_then(|c| self.s.cities.get(&c)).is_some_and(|c| knows(c.tile) && self.s.grid.distance(c.tile, t) <= d.spawn_buffer_radius)
            });
            if guarded {
                return false;
            }
        }
        if m.military && self.s.player(m.owner).kind == PlayerKind::Major {
            let dmz = self.s.majors().any(|o| {
                o.id != m.owner
                    && self.has_agreement_tag(m.owner, o.id, "dmz")
                    && self.s.cities_of(o.id).any(|c| knows(c.tile) && self.s.grid.distance(c.tile, t) <= d.dmz_radius)
            });
            if dmz {
                return false;
            }
        }
        let Some(o) = self.tile_known(m.owner, t).owner else { return true };
        o == m.owner
            || m.ignores_borders
            || self.s.at_war(m.owner, o)
            || self.s.player(o).kind != PlayerKind::Major
            || self.s.player(m.owner).kind != PlayerKind::Major
            || self.has_agreement_tag(m.owner, o, "open_borders")
    }

    pub fn entry(&self, m: &Mover, t: TileId, occ: &Occupancy) -> Entry {
        let tile = self.s.tile(t);
        let terr = self.rs.terrain(tile.terrain);
        let pl = self.s.player(m.owner);
        let city = self.city_known(m.owner, t);
        let span = self.span((!m.truth).then_some(m.owner), t);
        if tile.elev == Elevation::Mountain && (span != TUNNEL || m.domain != Domain::Land) {
            return Entry::No;
        }
        if let Some(c) = city {
            let ours = c == m.owner || (self.has_agreement_tag(m.owner, c, "open_borders") && !self.s.at_war(m.owner, c));
            if !ours || (m.domain == Domain::Sea && !self.is_coastal(t)) {
                return Entry::No;
            }
        } else if terr.water && !(m.domain == Domain::Land && span == BRIDGE) {
            if m.domain == Domain::Land && !m.embarks {
                return Entry::No;
            }
            if terr.requires.as_ref().is_some_and(|c| !pl.caps.contains(c)) {
                return Entry::No;
            }
        } else if m.domain == Domain::Sea && span != CANAL {
            return Entry::No;
        }
        if !self.may_trespass(m, t) {
            return Entry::No;
        }
        let mut entry = Entry::Stop;
        for &(id, owner, layer, _) in occ.units.get(&t).into_iter().flatten() {
            if id == m.id || layer == Layer::Air {
                continue;
            }
            if owner == m.owner {
                if layer == m.layer {
                    entry = Entry::Pass;
                }
            } else if self.s.at_war(m.owner, owner) {
                // Undefended civilians and support units can be overrun.
                if layer == Layer::Military || !m.military {
                    return Entry::No;
                }
            } else {
                entry = Entry::Pass;
            }
        }
        entry
    }

    /// Cost of stepping between adjacent tiles, in hundredths of a move.
    pub fn step_cost(&self, m: &Mover, a: TileId, b: TileId) -> i32 {
        let r = &self.rs.rules().movement;
        let (ta, tb) = (self.tile_known(m.owner, a), self.tile_known(m.owner, b));
        let deck = |t: TileId| matches!(self.span(Some(m.owner), t), BRIDGE | TUNNEL);
        let (da, db) = (deck(a), deck(b));
        let (wa, wb) = (self.is_water(a) && !da, self.is_water(b) && !db);
        if wb || m.domain == Domain::Sea {
            return MOVE;
        }
        let dir = self.s.grid.dir_to(a, b).unwrap_or(0);
        let river = ta.rivers & (1 << dir) != 0;
        if (ta.road == 1 || da) && (tb.road == 1 || db) && !wa && (!river || m.bridges) {
            return if m.rail { r.rail_cost } else { r.road_cost };
        }
        let mut c = MOVE;
        if !m.rough_free {
            if self.is_rough_tile(&tb) {
                c += r.rough_cost + self.season().rough_move_cost;
            }
            if river {
                c += r.river_cost;
            }
        }
        // Fronts are few, so asking each step is cheap.
        c + self.weather_at(b).map_or(0, |w| w.move_cost)
    }

    pub fn in_enemy_zoc(&self, m: &Mover, t: TileId, occ: &Occupancy) -> bool {
        !m.ignores_zoc
            && self.s.grid.neighbors(t).any(|n| {
                occ.units.get(&n).is_some_and(|v| v.iter().any(|&(_, o, _, zoc)| zoc && self.s.at_war(m.owner, o)))
                    || self.s.city_at(n).is_some_and(|c| self.s.at_war(m.owner, c.owner) && self.s.player(m.owner).visible.get(n))
            })
    }

    fn footing(&self, m: &Mover, t: TileId, occ: &Occupancy) -> Footing {
        let k = self.tile_known(m.owner, t);
        let span = self.span(Some(m.owner), t);
        let deck = matches!(span, BRIDGE | TUNNEL);
        Footing {
            wall: span == BULWARK && k.owner.is_some_and(|o| self.s.at_war(m.owner, o)),
            road: k.road == 1 || deck,
            rough: self.is_rough_tile(&k),
            rivers: k.rivers,
            water: self.is_water(t) && !(deck && m.domain == Domain::Land),
            city: self.s.city_at(t).is_some(),
            zoc: self.in_enemy_zoc(m, t, occ),
            weather: self.weather_at(t).map_or(0, |w| w.move_cost),
        }
    }
    /// `after_step` between two tiles already looked at.
    fn stride(&self, m: &Mover, dir: usize, a: &Footing, b: &Footing, left: i32) -> i32 {
        if (m.domain == Domain::Land && a.water != b.water && !a.city) || b.zoc || b.wall {
            return 0;
        }
        let r = &self.rs.rules().movement;
        let river = a.rivers & (1 << dir) != 0;
        let cost = if b.water || m.domain == Domain::Sea {
            MOVE
        } else if a.road && b.road && !a.water && (!river || m.bridges) {
            if m.rail { r.rail_cost } else { r.road_cost }
        } else if m.rough_free {
            MOVE + b.weather
        } else {
            MOVE + b.weather + if b.rough { r.rough_cost + self.season().rough_move_cost } else { 0 } + if river { r.river_cost } else { 0 }
        };
        (left - cost).max(0)
    }

    /// Moves left after stepping a -> b starting from `left`.
    fn after_step(&self, m: &Mover, a: TileId, b: TileId, left: i32, occ: &Occupancy) -> i32 {
        let wet = |t: TileId| self.is_water(t) && self.span(Some(m.owner), t) != BRIDGE;
        let crossing = m.domain == Domain::Land && wet(a) != wet(b) && self.s.city_at(a).is_none();
        let wall = self.span(Some(m.owner), b) == BULWARK && self.tile_known(m.owner, b).owner.is_some_and(|o| self.s.at_war(m.owner, o));
        if crossing || wall || self.in_enemy_zoc(m, b, occ) {
            return 0;
        }
        (left - self.step_cost(m, a, b)).max(0)
    }

    /// Cheapest path. Unexplored tiles are assumed passable. With `adjacent_ok`, stops next
    /// to the goal when the goal itself cannot be entered (used to approach targets).
    pub fn find_path(&self, u: &Unit, to: TileId, occ: &Occupancy, budget: &mut Budget, adjacent_ok: bool) -> Option<Path> {
        let g = &self.s.grid;
        let m = self.mover(u);
        if m.domain == Domain::Air || u.tile == to {
            return None;
        }
        let pl = self.s.player(u.owner);
        let entry = |t: TileId| if pl.explored.get(t) { self.entry(&m, t, occ) } else { Entry::Stop };
        let goal_entry = entry(to);
        if goal_entry == Entry::No && !adjacent_ok {
            return None;
        }
        let approach = adjacent_ok && goal_entry != Entry::Stop;
        let cap = m.max.max(m.max_embarked).max(MOVE);
        // cost = turns * cap + (cap - moves left)
        let mut best: Vec<(i32, TileId)> = vec![(i32::MAX, 0); g.len()];
        let mut met: Vec<Option<(Entry, Footing)>> = vec![None; g.len()];
        let mut look = |t: TileId| *met[t as usize].get_or_insert_with(|| (entry(t), self.footing(&m, t, occ)));
        let mut heap = BinaryHeap::new();
        let start = cap - u.moves.min(cap);
        let h = |t: TileId| g.distance(t, to) * if m.rail { 25 } else { 50 };
        best[u.tile as usize] = (start, u.tile);
        heap.push(Reverse((start + h(u.tile), start, u.tile)));
        let mut limit = budget.per_search.min(budget.nodes_left);
        let mut found = None;
        while let Some(Reverse((_, cost, t))) = heap.pop() {
            if best[t as usize].0 < cost {
                continue;
            }
            let here = look(t);
            if t == to || (approach && t != u.tile && g.distance(t, to) == 1 && here.0 == Entry::Stop) {
                found = Some(t);
                break;
            }
            if limit == 0 {
                break;
            }
            limit -= 1;
            budget.nodes_left -= 1;
            for (dir, n) in (0..6).filter_map(|d| Some((d, g.neighbor(t, d)?))) {
                let (e, there) = look(n);
                if e == Entry::No || (n == to && e != Entry::Stop) {
                    continue;
                }
                // An exhausted turn and a fresh next turn are the same cost, by construction.
                let turn = cost / cap;
                let allowance = if here.1.water && m.domain == Domain::Land { m.max_embarked } else { m.max };
                let left = (cap - cost % cap).min(allowance);
                let left = self.stride(&m, dir, &here.1, &there, left);
                let nc = turn * cap + (cap - left);
                if nc < best[n as usize].0 {
                    best[n as usize] = (nc, t);
                    heap.push(Reverse((nc + h(n), nc, n)));
                }
            }
        }
        let end = found?;
        let mut steps = vec![];
        let mut cur = end;
        while cur != u.tile {
            steps.push(cur);
            cur = best[cur as usize].1;
        }
        steps.reverse();
        let cost = best[end as usize].0;
        Some(Path { turns: (cost + cap - 1) / cap, steps })
    }

    /// Tiles reachable with this turn's remaining moves.
    pub fn reachable(&self, u: &Unit, occ: &Occupancy) -> BTreeMap<TileId, i32> {
        let m = self.mover(u);
        let mut out = BTreeMap::new();
        if m.domain == Domain::Air {
            return self
                .air_bases(u)
                .into_iter()
                .filter(|&t| t != u.tile && self.s.grid.distance(u.tile, t) <= self.udef(u).moves)
                .map(|t| (t, 0))
                .collect();
        }
        let mut heap = BinaryHeap::from([(u.moves, Reverse(u.tile))]);
        let mut best = BTreeMap::from([(u.tile, u.moves)]);
        while let Some((left, Reverse(t))) = heap.pop() {
            if left <= 0 || best[&t] > left {
                continue;
            }
            for n in self.s.grid.neighbors(t) {
                if !self.s.player(u.owner).explored.get(n) {
                    continue;
                }
                let e = self.entry(&m, n, occ);
                if e == Entry::No {
                    continue;
                }
                let l = self.after_step(&m, t, n, left, occ);
                if best.get(&n).is_none_or(|&b| l > b) {
                    best.insert(n, l);
                    heap.push((l, Reverse(n)));
                    if e == Entry::Stop {
                        out.insert(n, l);
                    }
                }
            }
        }
        out.remove(&u.tile);
        out
    }

    pub fn air_bases(&self, u: &Unit) -> Vec<TileId> {
        let mut v: Vec<_> = self.s.cities_of(u.owner).map(|c| c.tile).collect();
        v.extend(self.s.units_of(u.owner).filter(|c| self.unit_has(c, "carries_air")).map(|c| c.tile));
        v
    }

    /// Player command: head for `to`, continuing on later turns if it is too far.
    pub fn cmd_move(&mut self, p: PlayerId, id: UnitId, to: TileId) -> Res {
        ensure!((to as usize) < self.s.grid.len(), "off the map");
        let u = self.own_unit(p, id)?;
        ensure!(u.tile != to, "already there");
        if self.uclass(u).layer == Layer::Air {
            ensure!(u.moves > 0, "this aircraft has already flown");
            ensure!(self.air_bases(u).contains(&to), "aircraft can only rebase to a city or carrier");
            ensure!(self.s.grid.distance(u.tile, to) <= self.udef(u).moves, "out of range");
            let from = u.tile;
            let text = format!("{} rebases.", self.udef(u).name);
            let u = self.s.units.get_mut(&id).unwrap();
            u.tile = to;
            u.moves = 0;
            self.emit(Ev::new("move", text).by(p).at(from).to(to).with("unit", id));
            return Ok(());
        }
        let occ = self.occupancy(Some(p));
        let path = self.find_path(u, to, &occ, &mut Budget::unlimited(), false).ok_or("no route to that tile")?;
        let u = self.s.units.get_mut(&id).unwrap();
        u.order = Some(Order::Goto { to });
        u.fortified = 0;
        u.setup = false;
        if u.moves > 0 {
            self.walk(id, &path.steps);
        }
        if self.s.units.contains_key(&id) {
            let near = !self.foes_near(id, 4).is_empty();
            self.s.units.get_mut(&id).unwrap().alarmed = near;
        }
        Ok(())
    }

    /// Phase 6 continuation of a queued move.
    pub fn continue_order(&mut self, id: UnitId) {
        let Some(u) = self.s.units.get(&id).cloned() else { return };
        if u.moves <= 0 {
            return;
        }
        let to = match u.order {
            Some(Order::Goto { to }) => {
                // Nobody who cannot fight walks on by itself with an enemy at hand.
                let near = !self.foes_near(id, 4).is_empty();
                let news = near && (!u.alarmed || self.uclass(&u).layer != Layer::Military);
                self.s.units.get_mut(&id).unwrap().alarmed = near;
                if news {
                    return self.halt(id);
                }
                to
            }
            Some(Order::Explore) => return self.explore_step(id),
            Some(Order::Automate { .. }) => return self.automate_step(id),
            Some(Order::Road { .. }) => return self.road_step(id),
            _ => return,
        };
        let occ = self.occupancy(Some(u.owner));
        match self.find_path(&u, to, &occ, &mut Budget::unlimited(), false) {
            Some(p) => {
                let known = self.foes_near(id, 4);
                self.march(id, &p.steps, Some(&known))
            }
            None => self.s.units.get_mut(&id).unwrap().order = None,
        }
    }

    /// Enemy fighters this unit's owner can see within a few tiles of it.
    pub(crate) fn foes_near(&self, id: UnitId, range: i32) -> std::collections::BTreeSet<UnitId> {
        let u = &self.s.units[&id];
        self.s
            .units
            .values()
            .filter(|o| self.s.at_war(u.owner, o.owner) && self.uclass(o).layer == Layer::Military)
            .filter(|o| self.s.grid.distance(o.tile, u.tile) <= range && self.unit_visible_to(u.owner, o))
            .map(|o| o.id)
            .collect()
    }

    /// Ends a standing order and says why.
    pub(crate) fn halt(&mut self, id: UnitId) {
        let u = self.s.units.get_mut(&id).unwrap();
        u.order = None;
        let (owner, tile, kind) = (u.owner, u.tile, u.kind.clone());
        let text = format!("{}: enemy in sight.", self.rs.unit(&kind).name);
        self.emit(Ev::new("halt", text).by(owner).at(tile).with("unit", id).private());
    }

    /// Closest tile worth scouting: a visible ruin, else the edge of the known world.
    pub fn explore_target(&self, u: &Unit, occ: &Occupancy) -> Option<TileId> {
        let m = self.mover(u);
        let pl = self.s.player(u.owner);
        let mut seen = std::collections::BTreeSet::from([u.tile]);
        let mut queue = std::collections::VecDeque::from([u.tile]);
        let mut frontier = None;
        let mut budget = 900;
        while let Some(t) = queue.pop_front() {
            budget -= 1;
            if budget == 0 {
                break;
            }
            if t != u.tile && self.entry(&m, t, occ) == Entry::Stop {
                if pl.memory.get(&t).is_some_and(|x| x.site) {
                    return Some(t);
                }
                let edge = self.s.grid.neighbors(t).filter(|&n| !pl.explored.get(n)).count();
                if frontier.is_none() && edge > 0 {
                    // Keep looking a little further in case a ruin is close by.
                    frontier = Some(t);
                    budget = budget.min(60);
                }
            }
            for n in self.s.grid.neighbors(t) {
                if pl.explored.get(n) && self.entry(&m, n, occ) != Entry::No && seen.insert(n) {
                    queue.push_back(n);
                }
            }
        }
        frontier
    }

    pub fn cmd_explore(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.uclass(u).layer != Layer::Air, "aircraft cannot explore on their own");
        self.cmd_stance(p, id, Some(Order::Explore))?;
        self.explore_step(id);
        Ok(())
    }

    fn explore_step(&mut self, id: UnitId) {
        // A few hops per turn: each arrival can reveal a better destination.
        for _ in 0..4 {
            let Some(u) = self.s.units.get(&id) else { return };
            if u.moves <= 0 {
                break;
            }
            let from = u.tile;
            let occ = self.occupancy(Some(u.owner));
            let path = self.explore_target(u, &occ).and_then(|t| self.find_path(u, t, &occ, &mut Budget::unlimited(), false));
            let Some(path) = path else {
                self.s.units.get_mut(&id).unwrap().order = None;
                return;
            };
            self.walk(id, &path.steps);
            match self.s.units.get_mut(&id) {
                Some(u) if u.tile != from => u.order = Some(Order::Explore),
                Some(u) => {
                    u.order = Some(Order::Explore);
                    return;
                }
                None => return,
            }
        }
    }

    /// Executes as many steps as this turn's moves allow. Stops early on surprises.
    pub(crate) fn walk(&mut self, id: UnitId, steps: &[TileId]) {
        self.march(id, steps, None)
    }

    /// With `known`, the walk also ends when an enemy comes into view who is not among them:
    /// nobody is watching a march that goes on between turns.
    fn march(&mut self, id: UnitId, steps: &[TileId], known: Option<&std::collections::BTreeSet<UnitId>>) {
        let u = self.s.units[&id].clone();
        let m = Mover { truth: true, ..self.mover(&u) };
        // Plan against ground truth: ambushers we could not see still block the way.
        let truth = self.occupancy(None);
        let mut plan = vec![];
        let (mut at, mut left) = (u.tile, u.moves);
        let mut stop_at = 0;
        let mut blocked = false;
        for &n in steps {
            if left <= 0 {
                break;
            }
            let e = self.entry(&m, n, &truth);
            if e == Entry::No {
                blocked = true;
                break;
            }
            left = self.after_step(&m, at, n, left, &truth);
            plan.push((n, left));
            at = n;
            if e == Entry::Stop {
                stop_at = plan.len();
            }
        }
        plan.truncate(stop_at);
        let mut walked = vec![u.tile];
        let mut sighted = false;
        for (t, left) in plan {
            if !self.step_unit(id, t, left) {
                break;
            }
            walked.push(t);
            if known.is_some_and(|k| !self.foes_near(id, 4).is_subset(k)) {
                sighted = true;
                break;
            }
        }
        let Some(u) = self.s.units.get_mut(&id) else { return };
        let done = matches!(u.order, Some(Order::Goto { to }) if to == u.tile);
        if done || blocked {
            u.order = None;
        }
        if walked.len() > 1 {
            u.acted = true;
            let (owner, tile) = (u.owner, u.tile);
            let name = self.rs.unit(&self.s.units[&id].kind).name.clone();
            let stealthy = self.unit_has(&self.s.units[&id], "stealth");
            let ev = Ev::new("move", format!("{name} moves.")).by(owner).at(walked[0]).to(tile).with("unit", id).with("path", walked);
            self.emit(if stealthy { ev.private() } else { ev });
        }
        if sighted && !done {
            self.halt(id);
        }
    }

    /// Moves one hex and applies arrival effects. Returns false when the walk must stop.
    fn step_unit(&mut self, id: UnitId, t: TileId, left: i32) -> bool {
        let water = self.wades(t);
        let in_city = self.s.city_at(t).is_some();
        // Air wings travel with their carrier.
        let from = self.s.units[&id].tile;
        if self.unit_has(&self.s.units[&id], "carries_air") && self.s.city_at(from).is_none() {
            let owner = self.s.units[&id].owner;
            let wing: Vec<_> = self.s.units_at(from).filter(|a| a.owner == owner && self.uclass(a).layer == Layer::Air).map(|a| a.id).collect();
            wing.into_iter().for_each(|a| self.s.units.get_mut(&a).unwrap().tile = t);
        }
        let (owner, land) = {
            let u = self.s.units.get_mut(&id).unwrap();
            u.tile = t;
            u.moves = left;
            (u.owner, self.rs.class_of(&u.kind).domain == Domain::Land)
        };
        self.s.units.get_mut(&id).unwrap().embarked = land && water && !in_city;
        let mut go_on = self.overrun(id, t);
        let met_before = self.s.player(owner).met.len();
        let gained = self.refresh_vision(owner) as i32;
        let per = self.rs.rules().xp.explore_tiles_per_xp;
        if self.unit_has(&self.s.units[&id], "scouts") {
            let u = self.s.units.get_mut(&id).unwrap();
            u.explored += gained;
            let xp = u.explored / per;
            u.explored %= per;
            if xp > 0 {
                self.grant_xp(id, xp);
            }
        }
        if self.s.tile(t).site && self.s.player(owner).kind == PlayerKind::Major {
            self.claim_site(id, t);
        }
        if self.s.player(owner).met.len() > met_before {
            go_on = false;
        }
        go_on
    }

    /// Captures or destroys undefended enemy units on the tile just entered.
    fn overrun(&mut self, id: UnitId, t: TileId) -> bool {
        let owner = self.s.units[&id].owner;
        let victims: Vec<(UnitId, PlayerId, String, bool)> = self
            .s
            .units_at(t)
            .filter(|o| o.owner != owner && self.s.at_war(owner, o.owner))
            .map(|o| {
                let cls = &self.udef(o).class;
                (o.id, o.owner, self.udef(o).name.clone(), ["settler", "builder"].contains(&cls.as_str()))
            })
            .collect();
        let any = !victims.is_empty();
        for (v, vo, name, capturable) in victims {
            if capturable && self.s.player(owner).kind == PlayerKind::Major {
                let u = self.s.units.get_mut(&v).unwrap();
                u.owner = owner;
                u.moves = 0;
                u.order = None;
                self.emit(Ev::new("capture", format!("{} captures a {name}.", self.pname(owner))).by(owner).vs(vo).at(t));
            } else {
                self.remove_unit(v);
                self.emit(Ev::new("unit_lost", format!("{}'s {name} is overrun.", self.pname(vo))).by(owner).vs(vo).at(t));
            }
            self.s.player_mut(vo).stats.losses += 1;
            self.refresh_vision(vo);
        }
        !any
    }

    fn claim_site(&mut self, id: UnitId, t: TileId) {
        self.s.tile_mut(t).site = false;
        let sites = self.rs.src.environment.site.clone();
        let weights: Vec<i32> = sites.iter().map(|s| s.weight).collect();
        let Some(i) = self.s.rng.weighted(&weights) else { return };
        let owner = self.s.units[&id].owner;
        self.emit(Ev::new("site", format!("Discovered: {}.", sites[i].name)).by(owner).at(t).private());
        self.run_effects(&sites[i].effects, owner, None, Some(t));
        let xp = self.rs.rules().xp.site;
        self.grant_xp(id, xp);
    }
}
