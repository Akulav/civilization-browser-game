//! Trade routes: abstract caravans with a real path that can be raided or blockaded.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::modifiers::Stat;
use crate::ruleset::*;
use crate::state::*;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

impl Game {
    /// Shortest caravan path. Caravans use roads, coasts (with embarkation) and, later, oceans.
    pub fn route_path(&self, p: PlayerId, from: TileId, to: TileId) -> Option<Vec<TileId>> {
        let r = &self.rs.rules().trade;
        let g = &self.s.grid;
        let pl = self.s.player(p);
        let sea_ok = self.has_cap(p, "unlocks_coastal_embark");
        let limit = r.range_sea.max(r.range_land);
        if g.distance(from, to) > limit {
            return None;
        }
        let mut best = vec![(i32::MAX, from); g.len()];
        let mut heap = BinaryHeap::from([Reverse((0, 0, from))]);
        best[from as usize] = (0, from);
        while let Some(Reverse((_, c, t))) = heap.pop() {
            if t == to {
                break;
            }
            if c > best[t as usize].0 {
                continue;
            }
            for n in g.neighbors(t) {
                let ti = self.tile_known(p, n);
                let terr = self.rs.terrain(ti.terrain);
                let span = self.span(Some(p), n);
                let deck = matches!(span, crate::works::BRIDGE | crate::works::TUNNEL);
                if (ti.elev == Elevation::Mountain && !deck) || !pl.explored.get(n) || (terr.water && !sea_ok && !deck) {
                    continue;
                }
                if terr.requires.as_ref().is_some_and(|c| !pl.caps.contains(c)) || ti.owner.is_some_and(|o| self.s.at_war(p, o)) {
                    continue;
                }
                // Water and roads are the cheap way to move goods.
                let step = if terr.water || ti.road == 1 || span != 0 { 6 } else if self.is_rough_tile(&ti) { 14 } else { 10 };
                let nc = c + step;
                if nc < best[n as usize].0 {
                    best[n as usize] = (nc, t);
                    heap.push(Reverse((nc + g.distance(n, to) * 6, nc, n)));
                }
            }
        }
        if best[to as usize].0 == i32::MAX {
            return None;
        }
        let mut path = vec![to];
        while *path.last().unwrap() != from {
            path.push(best[*path.last().unwrap() as usize].1);
        }
        path.reverse();
        let wet = path.iter().any(|&t| self.is_water(t));
        (path.len() as i32 - 1 <= if wet { r.range_sea } else { r.range_land }).then_some(path)
    }

    /// `(origin yields, destination gold)` in hundredths, including catch-up knowledge.
    pub fn route_yields(&self, p: PlayerId, from: CityId, to: CityId, len: i64) -> (Yields, i64) {
        let r = &self.rs.rules().trade;
        let (a, b) = (&self.s.cities[&from], &self.s.cities[&to]);
        let mut y = Yields::default();
        let mut partner = 0;
        if a.owner == b.owner {
            y.food = r.domestic_food * SCALE + b.pop as i64 * 15;
            y.production = r.domestic_production * SCALE + b.pop as i64 * 15;
        } else {
            y.gold = (r.base_gold + r.foreign_gold) * SCALE + r.gold_per_10_distance * len * SCALE / 10 + b.pop as i64 * 25;
            partner = y.gold / 2;
            if self.s.player(b.owner).kind == PlayerKind::Major {
                let gap = |k| {
                    let (mine, theirs) = (self.known_bases(p, k), self.known_bases(b.owner, k));
                    theirs.difference(&mine).count() as i64
                };
                y.science = (gap(TreeKind::Tech) * r.catchup_science_per_tech).min(r.catchup_max) * SCALE;
                y.culture = (gap(TreeKind::Civic) * r.catchup_culture_per_civic).min(r.catchup_max) * SCALE;
            }
        }
        let pct = 100 + self.city_stat(a, Stat::TradeYield).pct as i64;
        (y.pct(pct.max(0)), partner)
    }

    pub fn check_route(&self, p: PlayerId, unit: UnitId, to: CityId) -> Res<(CityId, Vec<TileId>)> {
        let u = self.own_unit(p, unit)?;
        ensure!(self.unit_has(u, "trades"), "only traders can do that");
        ensure!(u.moves > 0, "no movement left this turn");
        let from = self.s.city_at(u.tile).filter(|c| c.owner == p).ok_or("the trader must be in one of your cities")?.id;
        let dest = self.s.cities.get(&to).filter(|c| self.s.player(p).explored.get(c.tile)).ok_or("you do not know where that is")?;
        ensure!(from != to, "pick another city");
        ensure!(self.s.player(dest.owner).kind != PlayerKind::Ancient, "nobody there answers the harbour bell");
        ensure!(!self.s.at_war(p, dest.owner), "you are at war with them");
        ensure!(!self.s.routes.values().any(|r| r.from == from && r.to == to), "that route is already running");
        let path = self.route_path(p, self.s.cities[&from].tile, dest.tile).ok_or("no route within range")?;
        Ok((from, path))
    }

    pub fn cmd_trade_route(&mut self, p: PlayerId, unit: UnitId, to: CityId) -> Res {
        let (from, path) = self.check_route(p, unit, to)?;
        let dest = self.s.cities[&to].owner;
        self.remove_unit(unit);
        let id = self.s.new_id();
        let (yields, partner_gold) = self.route_yields(p, from, to, path.len() as i64);
        let until = self.s.turn + self.rs.rules().trade.duration;
        let (a, b) = (self.s.cities[&from].name.clone(), self.s.cities[&to].name.clone());
        let tile = path[0];
        self.s.routes.insert(id, TradeRoute { id, owner: p, from, to, path, until, blocked: false, yields, partner_gold });
        let mut ev = Ev::new("route", format!("A trade route opens between {a} and {b}.")).by(p).at(tile).private();
        if dest != p {
            ev = ev.vs(dest);
        }
        self.emit(ev);
        self.recompute_player(p);
        if dest != p {
            self.recompute_player(dest);
        }
        Ok(())
    }

    /// Closes a route. A finished caravan comes home as a trader; a cut one is lost if `lost`.
    pub fn end_route(&mut self, id: u32, lost: bool) {
        let Some(r) = self.s.routes.remove(&id) else { return };
        if !lost {
            if let Some(c) = self.s.cities.get(&r.from) {
                let t = c.tile;
                let kind = self.rs.units.values().find(|u| self.rs.classes[&u.class].tags.iter().any(|x| x == "trades")).map(|u| u.id.clone());
                if let Some(k) = kind {
                    self.spawn_unit(r.owner, &k, t);
                }
            }
        }
        self.recompute_player(r.owner);
    }

    /// Phase 3 bookkeeping: blockades, refreshed yields, expiry and the roads caravans wear in.
    pub fn update_trade(&mut self) {
        let need = self.rs.rules().trade.blockade_ships;
        let ids: Vec<CityId> = self.s.cities.keys().copied().collect();
        for id in ids {
            let c = &self.s.cities[&id];
            let ships = self
                .s
                .units
                .values()
                .filter(|u| self.s.at_war(c.owner, u.owner) && self.uclass(u).domain == Domain::Sea && self.uclass(u).layer == Layer::Military)
                .filter(|u| self.s.grid.distance(u.tile, c.tile) <= 2)
                .count();
            let b = self.is_coastal(c.tile) && ships >= need;
            if b != c.blockaded {
                let (owner, tile, name) = (c.owner, c.tile, c.name.clone());
                self.s.cities.get_mut(&id).unwrap().blockaded = b;
                let text = if b { format!("{name} is under blockade!") } else { format!("The blockade of {name} is broken.") };
                self.emit(Ev::new("blockade", text).by(owner).at(tile));
            }
        }
        let routes: Vec<u32> = self.s.routes.keys().copied().collect();
        for id in routes {
            let r = self.s.routes[&id].clone();
            if self.s.turn >= r.until {
                for &t in &r.path {
                    let water = self.is_water(t);
                    let ti = self.s.tile_mut(t);
                    if !water && ti.road == 0 {
                        ti.road = 1;
                    }
                }
                self.s.player_mut(r.owner).stats.routes_done += 1;
                self.emit(Ev::new("route_done", "A trade route completes; the caravan is home.").by(r.owner).at(r.path[0]).private());
                self.end_route(id, false);
                continue;
            }
            let blocked = [r.from, r.to].iter().any(|c| self.s.cities[c].blockaded);
            let (y, g) = self.route_yields(r.owner, r.from, r.to, r.path.len() as i64);
            let x = self.s.routes.get_mut(&id).unwrap();
            x.blocked = blocked;
            x.yields = y;
            x.partner_gold = g;
        }
    }
}
