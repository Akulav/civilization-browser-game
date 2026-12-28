//! Cities: yields, happiness, growth, borders, loyalty, production and ownership changes.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::modifiers::{Ctx, Flag, Modifier, Stat, Total};
use crate::ruleset::*;
use crate::state::*;
use std::collections::BTreeMap;

impl Game {
    // ---------- items ----------

    pub fn item_name(&self, i: &Item) -> String {
        match i {
            Item::Unit(u) => self.rs.units.get(u).map_or(u.clone(), |u| u.name.clone()),
            Item::Building(b) => self.rs.buildings.get(b).map_or(b.clone(), |b| b.name.clone()),
        }
    }

    /// Whole production points to finish an item in this city.
    pub fn item_cost(&self, c: &City, i: &Item) -> i64 {
        let ctx = self.city_ctx(c);
        let total = |stat, ctx: &Ctx| self.city_total(c, stat, ctx).pct as i64;
        let (base, pct) = match i {
            Item::Unit(u) => {
                let (d, cl) = (self.rs.unit(u), self.rs.class_of(u));
                let ctx = Ctx { class: &d.class, domain: cl.domain.as_str(), ..ctx };
                let mut pct = if cl.layer == Layer::Civilian { 0 } else { total(Stat::UnitCost, &ctx) };
                if d.class == "settler" {
                    pct += total(Stat::SettlerCost, &ctx);
                    let n = self.s.player(c.owner).settlers_built as i64;
                    pct += n * self.rs.rules().economy.settler_cost_step_pct;
                }
                (d.cost, pct)
            }
            Item::Building(b) => {
                let d = self.rs.building(b);
                let stat = if d.kind == BuildingKind::Wonder { Stat::WonderCost } else { Stat::BuildingCost };
                (d.cost, total(stat, &ctx))
            }
        };
        (base * self.speed().cost_pct / 100 * (100 + pct).max(20) / 100).max(1)
    }

    /// `(sources owned plus imports, units using it plus exports)`
    pub fn resource_ledger(&self, p: PlayerId, id: &str) -> (i64, i64) {
        self.rs.resource_index(id).map_or((0, 0), |i| self.resource_ledgers(p)[i as usize])
    }
    /// The ledger of every resource at once, in the order of the ruleset.
    pub fn resource_ledgers(&self, p: PlayerId) -> Vec<(i64, i64)> {
        let defs = &self.rs.src.terrain.resource;
        let mut out = vec![(0, 0); defs.len()];
        for c in self.s.cities_of(p) {
            for &t in &c.tiles {
                let ti = self.s.tile(t);
                let Some(ri) = ti.resource.filter(|_| !ti.pillaged) else { continue };
                let def = self.rs.resource(ri);
                if (t == c.tile || ti.improvement.is_some_and(|i| self.rs.improvement(i).id == def.improvement)) && def.reveal.as_ref().is_none_or(|c| self.has_cap(p, c)) {
                    out[ri as usize].0 += if def.kind == ResourceKind::Strategic { self.rs.rules().economy.resource_per_source } else { 1 };
                }
            }
        }
        let at = |id: &str| self.rs.resource_index(id).map(|i| i as usize);
        let eats = self.s.units_of(p).filter_map(|u| self.udef(u).resource.as_deref());
        for i in eats.chain(self.s.cities_of(p).flat_map(|c| &c.buildings).filter_map(|b| self.rs.building(b).resource.as_deref())).filter_map(at) {
            out[i].1 += 1;
        }
        for o in &self.s.obligations {
            if let DealItem::Resource { id, amount } = &o.item {
                let Some(i) = at(id) else { continue };
                out[i].0 += if o.to == p { *amount } else { 0 };
                out[i].1 += if o.from == p { *amount } else { 0 };
            }
        }
        // Accepted deals that settle next phase are already spoken for.
        for d in self.s.deals.values().filter(|d| d.accepted) {
            let gone = if d.from == p { &d.give } else if d.to == p { &d.take } else { continue };
            for item in gone {
                if let DealItem::Resource { id, amount } = item {
                    if let Some(i) = at(id) {
                        out[i].1 += amount;
                    }
                }
            }
        }
        out
    }

    pub fn trade_capacity(&self, p: PlayerId) -> i32 {
        if !self.has_cap(p, &self.rs.rules().trade.cap) {
            return 0;
        }
        (1 + self.player_total(p, Stat::TradeCapacity, &Ctx::default()).add).max(0)
    }
    pub fn trade_used(&self, p: PlayerId) -> i32 {
        (self.s.routes.values().filter(|r| r.owner == p).count() + self.s.units_of(p).filter(|u| self.unit_has(u, "trades")).count()) as i32
    }
    pub fn spy_capacity(&self, p: PlayerId) -> i32 {
        if !self.has_cap(p, &self.rs.rules().espionage.cap) {
            return 0;
        }
        (1 + self.player_total(p, Stat::SpyCapacity, &Ctx::default()).add).max(0)
    }
    fn count_queued(&self, p: PlayerId, class: &str) -> i32 {
        self.s
            .cities_of(p)
            .filter_map(|c| c.queue.first())
            .filter(|i| matches!(i, Item::Unit(u) if self.rs.unit(u).class == class))
            .count() as i32
    }

    pub fn can_build(&self, c: &City, i: &Item) -> Res {
        let p = c.owner;
        let civ = self.s.player(p).civ.as_str();
        match i {
            Item::Unit(id) => {
                let d = self.rs.units.get(id).ok_or("unknown unit")?;
                let cl = self.rs.class_of(id);
                ensure!(!d.special, "{} cannot be trained", d.name);
                ensure!(d.civ.is_none() || d.civ.as_deref() == Some(civ), "{} is unique to another civilisation", d.name);
                ensure!(self.rs.unit_for(civ, id) == id, "replaced by your unique unit");
                ensure!(self.has_caps(p, &d.requires), "{} is not unlocked yet", d.name);
                ensure!(!d.obsolete.as_ref().is_some_and(|o| self.has_cap(p, o)), "{} is obsolete", d.name);
                ensure!(cl.domain != Domain::Sea || self.is_coastal(c.tile), "ships need a coastal city");
                if let Some(r) = &d.resource {
                    let (have, used) = self.resource_ledger(p, r);
                    ensure!(have > used, "not enough {r}");
                }
                if d.class == "settler" {
                    ensure!(c.pop >= 2, "the city needs 2 citizens to send settlers");
                }
                let queued = i32::from(c.queue.first() != Some(i));
                if cl.tags.iter().any(|t| t == "trades") {
                    ensure!(self.trade_used(p) + self.count_queued(p, &d.class) + queued <= self.trade_capacity(p), "no free trade route capacity");
                }
                if cl.tags.iter().any(|t| t == "spy") {
                    let have = self.s.spies.values().filter(|s| s.owner == p).count() as i32;
                    ensure!(have + self.count_queued(p, &d.class) + queued <= self.spy_capacity(p), "no free spy capacity");
                }
            }
            Item::Building(id) => {
                let d = self.rs.buildings.get(id).ok_or("unknown building")?;
                ensure!(d.civ.is_none() || d.civ.as_deref() == Some(civ), "{} is unique to another civilisation", d.name);
                ensure!(self.rs.building_for(civ, id) == id, "replaced by your unique building");
                ensure!(self.has_caps(p, &d.requires), "{} is not unlocked yet", d.name);
                ensure!(!d.special, "nobody knows how to build this");
                ensure!(!c.buildings.contains(id), "already built here");
                ensure!(!self.crowded(c, id), "no room: {} has {} building lots and they are taken. It needs more citizens, or something has to go", c.name, self.city_room(c));
                if let Some(r) = &d.resource {
                    let (have, used) = self.resource_ledger(p, r);
                    ensure!(have > used, "not enough {r}");
                }
                if let Some(r) = &d.requires_building {
                    let need = self.rs.building_for(civ, r);
                    ensure!(c.buildings.contains(need) || c.buildings.contains(r), "requires {}", self.rs.building(need).name);
                }
                if d.kind == BuildingKind::Wonder {
                    ensure!(!self.s.wonders.contains_key(id), "{} already stands elsewhere", d.name);
                    let other = self.s.cities_of(p).any(|o| o.id != c.id && o.queue.contains(i));
                    ensure!(!other, "already under construction in another city");
                }
                if d.kind == BuildingKind::Project && !d.tags.iter().any(|t| t == "repeatable") {
                    ensure!(!self.s.cities_of(p).any(|o| o.buildings.contains(id)), "already completed");
                }
                for n in &d.needs {
                    let ok = match n {
                        Need::Coast => self.is_coastal(c.tile),
                        Need::River => self.s.tile(c.tile).rivers != 0,
                        Need::Hill => self.s.tile(c.tile).elev == Elevation::Hill,
                        Need::FreshWater => self.has_fresh_water(c.tile),
                        Need::Capital => self.s.player(p).capital == Some(c.id),
                    };
                    ensure!(ok, "{} needs {}", d.name, serde_json::to_string(n).unwrap().trim_matches('"').replace('_', " "));
                }
            }
        }
        Ok(())
    }

    /// The plot a building stands on, named after the first of its line: a university grows out of the
    /// library it needs and takes no ground of its own. Walls, wonders and projects take none either.
    pub fn lot<'a>(&'a self, id: &'a str) -> Option<&'a str> {
        let mut d = self.rs.building(id);
        let grounded = |d: &BuildingDef| matches!(d.kind, BuildingKind::Building | BuildingKind::District) && d.walls == 0;
        if !grounded(d) {
            return None;
        }
        // Lines are short; the bound only guards against a loop in the data.
        for _ in 0..8 {
            match d.requires_building.as_ref().and_then(|r| self.rs.buildings.get(r)).filter(|r| grounded(r)) {
                Some(r) => d = r,
                None => break,
            }
        }
        Some(d.replaces.as_deref().unwrap_or(&d.id))
    }
    /// Building lots of a city, zero when the rules set no limit.
    pub fn city_room(&self, c: &City) -> u32 {
        let r = &self.rs.rules().city;
        if r.room_base == 0 { 0 } else { r.room_base + c.pop / r.room_per_pop.max(1) }
    }
    pub fn lots_taken<'a>(&'a self, c: &'a City) -> std::collections::BTreeSet<&'a str> {
        c.buildings.iter().filter_map(|b| self.lot(b)).collect()
    }
    /// Whether the city has no ground left for this building.
    pub fn crowded(&self, c: &City, id: &str) -> bool {
        let room = self.city_room(c);
        room > 0 && self.lot(id).is_some_and(|l| {
            let taken = self.lots_taken(c);
            !taken.contains(l) && taken.len() as u32 >= room
        })
    }
    /// Buildings that wait for nothing but ground to stand on.
    pub fn waiting_for_room(&self, c: &City) -> Vec<Id> {
        if self.city_room(c) == 0 {
            return vec![];
        }
        let mut bare = c.clone();
        bare.pop = 10_000;
        self.rs.buildings.keys().filter(|b| self.crowded(c, b) && self.can_build(&bare, &Item::Building((*b).clone())).is_ok()).cloned().collect()
    }

    pub fn cmd_tear_down(&mut self, p: PlayerId, id: CityId, building: &str) -> Res {
        let c = self.own_city(p, id)?;
        ensure!(c.buildings.contains(building), "that does not stand here");
        let d = self.rs.building(building).clone();
        ensure!(matches!(d.kind, BuildingKind::Building | BuildingKind::District) && !d.special, "{} stays where it is", d.name);
        ensure!(c.occupied == 0, "not while the city is occupied");
        let civ = &self.s.player(p).civ;
        let needs = |b: &Id| self.rs.building(b).requires_building.as_ref().is_some_and(|r| self.rs.building_for(civ, r) == building || r == building);
        if let Some(b) = c.buildings.iter().find(|b| needs(b)) {
            return fail(format!("{} was built on top of it", self.rs.building(b).name));
        }
        let (tile, name) = (c.tile, c.name.clone());
        let c = self.s.cities.get_mut(&id).unwrap();
        c.buildings.remove(building);
        c.walls = (c.walls - d.walls).max(0);
        self.emit(Ev::new("torn_down", format!("{name} pulls down its {}. The ground is free again.", d.name)).by(p).at(tile).private().with("item", building));
        self.recompute_caps(p);
        self.recompute_player(p);
        Ok(())
    }

    pub fn purpose_def(&self, id: &str) -> Option<&PurposeDef> {
        self.rs.rules().purpose.iter().find(|x| x.id == id)
    }
    pub fn cmd_purpose(&mut self, p: PlayerId, id: CityId, purpose: Option<Id>) -> Res {
        self.own_city(p, id)?;
        if let Some(x) = &purpose {
            let d = self.purpose_def(x).ok_or("unknown purpose")?;
            ensure!(d.requires.as_ref().is_none_or(|c| self.has_cap(p, c)), "your people do not know how yet");
        }
        self.s.cities.get_mut(&id).unwrap().purpose = purpose;
        self.recompute_player(p);
        Ok(())
    }

    pub fn build_options(&self, c: &City) -> Vec<Item> {
        let units = self.rs.units.keys().map(|u| Item::Unit(u.clone()));
        let buildings = self.rs.buildings.keys().map(|b| Item::Building(b.clone()));
        units.chain(buildings).filter(|i| self.can_build(c, i).is_ok()).collect()
    }

    // ---------- yields ----------

    pub fn city_mods<'a>(&'a self, c: &'a City) -> Vec<(&'a str, &'a Modifier)> {
        let mut out = self.player_mods(c.owner);
        out.extend(self.local_mods(c));
        out
    }
    /// The same sum as `city_mods`, without listing who gives what.
    pub fn city_total(&self, c: &City, stat: Stat, ctx: &Ctx) -> Total {
        self.summed(c.owner).total(stat, ctx) + Total::of(self.local_mods(c).into_iter().map(|m| m.1), stat, ctx)
    }
    /// What this one city adds for itself.
    fn local_mods<'a>(&'a self, c: &'a City) -> Vec<(&'a str, &'a Modifier)> {
        let mut out = vec![];
        for b in &c.buildings {
            let b = self.rs.building(b);
            out.extend(b.modifiers.iter().map(|m| (b.name.as_str(), m)));
        }
        if let Some(d) = c.purpose.as_ref().filter(|_| c.queue.is_empty()).and_then(|x| self.purpose_def(x)) {
            out.extend(d.modifiers.iter().map(|m| (d.name.as_str(), m)));
        }
        for (_, d) in self.standing_works(c.owner).filter(|w| w.0.city == c.id) {
            out.extend(d.city.iter().map(|m| (d.name.as_str(), m)));
        }
        if let Some(d) = c.doctrine.as_ref().and_then(|d| self.rs.doctrine(d)) {
            out.extend(d.follower.iter().map(|m| (d.name.as_str(), m)));
            if let Some(f) = self.s.players.iter().find(|p| p.religion.as_ref() == Some(&d.id)) {
                for t in f.tenets.iter().filter_map(|t| self.rs.tenet(t)) {
                    out.extend(t.follower.iter().map(|m| (t.name.as_str(), m)));
                }
            }
        }
        out
    }

    pub fn city_ctx<'a>(&'a self, c: &'a City) -> Ctx<'a> {
        let pl = self.s.player(c.owner);
        let t = self.s.tile(c.tile);
        let mut ctx = Ctx {
            terrain: &self.rs.terrain(t.terrain).id,
            season: &self.season().id,
            era: self.era(c.owner),
            buildings: Some(&c.buildings),
            ..Default::default()
        };
        let war = self.s.enemies_of(c.owner).next().is_some();
        ctx.set(Flag::Capital, pl.capital == Some(c.id));
        ctx.set(Flag::Coastal, self.is_coastal(c.tile));
        ctx.set(Flag::CityRiver, t.rivers != 0);
        ctx.set(Flag::Happy, c.happiness >= 1);
        ctx.set(Flag::AtWar, war);
        ctx.set(Flag::AtPeace, !war);
        ctx.set(Flag::Settled, c.occupied == 0);
        ctx.set(Flag::Garrisoned, self.garrison(c).is_some());
        ctx.set(Flag::TradeHub, self.s.routes.values().any(|r| r.from == c.id || r.to == c.id));
        ctx.set(Flag::FollowsDoctrine, c.doctrine.is_some() && c.doctrine == pl.religion);
        ctx
    }

    pub fn city_stat(&self, c: &City, stat: Stat) -> Total {
        let ctx = self.city_ctx(c);
        self.city_total(c, stat, &ctx)
    }

    pub fn garrison(&self, c: &City) -> Option<&Unit> {
        self.s.units_at(c.tile).find(|u| u.owner == c.owner && self.uclass(u).layer == Layer::Military)
    }

    /// Whole-point yields of one tile for `p`.
    pub fn tile_yields(&self, p: PlayerId, t: TileId) -> Yields {
        self.yields_of(p, t, self.s.tile(t))
    }
    /// Yields of `tile` standing at `t`; pass a remembered tile to plan without peeking.
    pub fn yields_of(&self, p: PlayerId, t: TileId, tile: &Tile) -> Yields {
        if tile.elev == Elevation::Mountain {
            return Yields::default();
        }
        let mut y = self.rs.terrain(tile.terrain).yields;
        if tile.elev == Elevation::Hill {
            y.production += 1;
        }
        if let Some(f) = tile.feature {
            y += self.rs.feature(f).yields;
        }
        if let Some(r) = self.seen_resource(p, t) {
            y += r.yields;
        }
        if let (Some(i), false) = (tile.improvement, tile.pillaged) {
            let d = self.rs.improvement(i);
            y += d.yields;
            for b in d.bonus.iter().filter(|b| self.has_cap(p, &b.cap)) {
                y += b.yields;
            }
        }
        for n in self.s.grid.neighbors(t) {
            if let Some(w) = self.natural_wonder(n) {
                y += w.aura;
            }
        }
        y.food += tile.silt as i64;
        y
    }

    fn focus_score(y: &Yields, f: Focus, hungry: bool) -> i64 {
        let mut w = [if hungry { 22 } else { 10 }, 11, 5, 8, 7, 8];
        let k = match f {
            Focus::Balanced => 6,
            Focus::Food => 0,
            Focus::Production => 1,
            Focus::Gold => 2,
            Focus::Science => 3,
            Focus::Culture => 4,
        };
        if k < 6 {
            w[k] += 14;
        }
        y.array().iter().zip(w).map(|(a, b)| a * b).sum()
    }

    fn assign_workers(&self, c: &City) -> Vec<TileId> {
        let radius = self.rs.rules().city.work_radius;
        let mut taken = crate::bits::Bits::new(self.s.grid.len());
        self.s.cities_of(c.owner).filter(|o| o.id != c.id).flat_map(|o| &o.worked).for_each(|&t| {
            taken.set(t);
        });
        // Nobody farms under the eyes of an enemy.
        for u in self.s.units.values().filter(|u| self.s.at_war(c.owner, u.owner) && self.is_military(u)) {
            taken.set(u.tile);
        }
        let mut pool: Vec<(TileId, Yields)> = c
            .tiles
            .iter()
            .copied()
            .filter(|&t| t != c.tile && self.s.grid.distance(t, c.tile) <= radius && !taken.get(t))
            .map(|t| (t, self.tile_yields(c.owner, t)))
            .filter(|(_, y)| y.array().iter().sum::<i64>() > 0)
            .collect();
        let need = c.pop as i64 * self.rs.rules().city.food_per_pop + 1;
        let mut food = self.tile_yields(c.owner, c.tile).food.max(self.rs.rules().city.center_minimum.food);
        let mut out = vec![];
        for _ in 0..c.pop {
            let hungry = food < need;
            let Some(best) = (0..pool.len()).max_by_key(|&i| (Self::focus_score(&pool[i].1, c.focus, hungry), std::cmp::Reverse(pool[i].0))) else {
                break;
            };
            let (t, y) = pool.swap_remove(best);
            food += y.food;
            out.push(t);
        }
        out.sort_unstable();
        out
    }

    fn compute_happiness(&self, c: &City) -> i32 {
        let h = &self.rs.rules().happiness;
        let p = c.owner;
        if self.s.player(p).kind != PlayerKind::Major {
            return 2;
        }
        let luxuries = (self.rs.src.terrain.resource.iter().zip(self.resource_ledgers(p)))
            .filter(|(r, (have, used))| r.kind == ResourceKind::Luxury && have > used)
            .count() as i32;
        let cities = self.s.cities_of(p).count() as i32;
        let pl = self.s.player(p);
        h.base + luxuries * h.per_luxury + self.city_stat(c, Stat::Happiness).add
            - c.pop as i32 / h.pop_per_unhappy
            - (cities - h.free_cities).max(0) * h.per_extra_city
            - pl.weariness / h.weariness_per_unhappy
            - if self.night_shifts(p) { self.rs.src.projects.shift_unhappy } else { 0 }
            - if pl.gold < 0 { h.deficit_penalty } else { 0 }
            - self.hardship().map_or(0, |x| (-x.happiness - self.tagged(c, &x.warm_tag)).max(0))
    }
    fn tagged(&self, c: &City, tag: &str) -> i32 {
        if tag.is_empty() { 0 } else { c.buildings.iter().filter(|b| self.rs.building(b).tags.iter().any(|t| t == tag)).count() as i32 }
    }
    /// What the season leaves of a harvest, in per cent, after what the city has put by.
    pub fn harvest_pct(&self, c: &City) -> i64 {
        match self.hardship() {
            Some(h) => 100 - (100 - h.food_pct) * (100 - (self.tagged(c, &h.spared_tag) as i64 * h.spared_pct).min(75)) / 100,
            None => self.season().food_pct,
        }
    }
    pub fn happy_band(&self, happiness: i32) -> &HappyBand {
        let b = &self.rs.rules().happiness.bands;
        b.iter().find(|b| happiness >= b.at_least).unwrap_or(&b[b.len() - 1])
    }

    fn compute_yields(&self, c: &City) -> Yields {
        let r = &self.rs.rules().city;
        let p = c.owner;
        let mut raw = [0i64; 6];
        let mut add = |y: Yields, scale: i64| raw.iter_mut().zip(y.array()).for_each(|(a, b)| *a += b * scale);
        let season = self.harvest_pct(c) * self.weather_at(c.tile).map_or(100, |w| w.food_pct) / 100;
        let centre = self.tile_yields(p, c.tile).array();
        let min = r.center_minimum.array();
        add(Yields::from_array(std::array::from_fn(|i| centre[i].max(min[i]))), SCALE);
        for &t in &c.worked {
            let mut y = self.tile_yields(p, t).scaled(SCALE);
            y.food = y.food * season / 100;
            add(y, 1);
        }
        add(r.base_yields, SCALE);
        if self.s.player(p).capital == Some(c.id) {
            add(r.capital_yields, SCALE);
        }
        for b in &c.buildings {
            add(self.rs.building(b).yields, SCALE);
        }
        for (w, d) in self.standing_works(p).filter(|w| w.0.city == c.id) {
            add(d.city_yields, SCALE);
            add(d.tile_yields, SCALE * w.tiles.len() as i64);
        }
        let pop = c.pop as i64;
        add(Yields { science: r.per_pop.science, culture: r.per_pop.culture, gold: r.per_pop.gold, ..Default::default() }, pop);
        for rt in self.s.routes.values().filter(|r| !r.blocked) {
            if rt.from == c.id {
                add(rt.yields, 1);
            }
            if rt.to == c.id {
                add(Yields { gold: rt.partner_gold, ..Default::default() }, 1);
            }
        }
        let ctx = self.city_ctx(c);
        let (of, local) = (self.summed(p), self.local_mods(c));
        let stats = [Stat::Food, Stat::Production, Stat::Gold, Stat::Science, Stat::Culture, Stat::Influence];
        let mut pct_all = [self.happy_band(c.happiness).yield_pct; 6];
        pct_all[0] = 100;
        for i in 0..6 {
            let mut t = of.total(stats[i], &ctx) + Total::of(local.iter().map(|m| m.1), stats[i], &ctx);
            // Bonuses pile up over the ages; past a point each one adds less than the last.
            let eco = &self.rs.rules().economy;
            if eco.pct_soft_cap > 0 && t.pct > eco.pct_soft_cap {
                t.pct = eco.pct_soft_cap + (t.pct - eco.pct_soft_cap) * eco.pct_over / 100;
            }
            raw[i] = t.apply(raw[i], SCALE) * pct_all[i] / 100;
            if i != 0 && c.occupied > 0 {
                raw[i] = raw[i] * r.occupied_yield_pct / 100;
            }
        }
        if let Some(h) = self.hardship().filter(|h| h.production_pct > 0) {
            raw[1] = raw[1] * h.production_pct / 100;
        }
        if c.blockaded {
            raw[2] /= 2;
            raw[0] = raw[0] * 80 / 100;
        }
        Yields::from_array(raw)
    }

    /// What the city would earn if its people looked after `f` first.
    pub fn try_focus(&self, id: CityId, f: Focus) -> Option<Yields> {
        let mut c = self.s.cities.get(&id)?.clone();
        c.focus = f;
        c.worked = self.assign_workers(&c);
        Some(self.compute_yields(&c))
    }

    pub fn recompute_city(&mut self, id: CityId) {
        let Some(c) = self.s.cities.get(&id) else { return };
        let happiness = self.compute_happiness(c);
        let worked = self.assign_workers(c);
        let c = self.s.cities.get_mut(&id).unwrap();
        c.happiness = happiness;
        c.worked = worked;
        let y = self.compute_yields(&self.s.cities[&id]);
        self.s.cities.get_mut(&id).unwrap().yields = y;
    }
    pub fn recompute_player(&mut self, p: PlayerId) {
        for id in self.city_ids(p) {
            self.recompute_city(id);
        }
        let upkeep = self.compute_upkeep(p);
        let mut income = Yields::default();
        for c in self.s.cities_of(p) {
            income += c.yields;
        }
        income.gold -= upkeep;
        for o in &self.s.obligations {
            if let DealItem::GoldPerTurn { amount } = o.item {
                income.gold += if o.to == p { amount * SCALE } else if o.from == p { -amount * SCALE } else { 0 };
            }
        }
        let pl = self.s.player_mut(p);
        pl.upkeep = upkeep;
        pl.income = income;
    }
    pub fn city_ids(&self, p: PlayerId) -> Vec<CityId> {
        self.s.cities_of(p).map(|c| c.id).collect()
    }

    fn compute_upkeep(&self, p: PlayerId) -> i64 {
        if self.s.player(p).kind != PlayerKind::Major {
            return 0;
        }
        let e = &self.rs.rules().economy;
        let units: i64 = self.s.units_of(p).map(|u| self.udef(u).upkeep * SCALE * (1 + u.formation as i64)).sum();
        let pct = self.player_total(p, Stat::UnitUpkeep, &Ctx::default()).pct as i64;
        let units = (units - e.free_unit_upkeep * SCALE).max(0) * (100 + pct + self.era(p) as i64 * e.era_upkeep_pct).max(0) / 100;
        let buildings: i64 = self.s.cities_of(p).flat_map(|c| &c.buildings).map(|b| self.rs.building(b).upkeep * SCALE).sum();
        units + buildings * e.building_upkeep_pct / 100
    }

    // ---------- growth, borders, loyalty ----------

    pub fn growth_needed(&self, pop: u32) -> i64 {
        let r = &self.rs.rules().city;
        let n = pop.saturating_sub(1) as i64;
        (r.growth_base + r.growth_linear * n + r.growth_quadratic * n * n) * self.speed().cost_pct / 100
    }
    /// Net food per turn in hundredths, after growth modifiers.
    pub fn food_surplus(&self, c: &City) -> i64 {
        let net = c.yields.food - c.pop as i64 * self.rs.rules().city.food_per_pop * SCALE;
        if net <= 0 {
            return net;
        }
        net * (100 + self.city_stat(c, Stat::Growth).pct as i64).max(0) / 100 * self.happy_band(c.happiness).growth_pct / 100
    }

    pub fn grow_city(&mut self, id: CityId) {
        let c = &self.s.cities[&id];
        let surplus = self.food_surplus(c);
        let need = self.growth_needed(c.pop) * SCALE;
        let hunger = self.rs.rules().city.hunger_turns;
        let (owner, tile, name) = (c.owner, c.tile, c.name.clone());
        let c = self.s.cities.get_mut(&id).unwrap();
        c.food += surplus;
        if c.food >= need {
            c.food -= need;
            c.pop += 1;
            let pop = c.pop;
            self.emit(Ev::new("growth", format!("{name} grows to {pop}.")).by(owner).at(tile).private());
        } else if c.food < 0 {
            c.food = if c.pop > 1 { (-surplus * hunger).min(need / 2) } else { 0 };
            if c.pop > 1 {
                c.pop -= 1;
                self.emit(Ev::new("starve", format!("{name} is starving.")).by(owner).at(tile).private());
            }
        }
    }

    pub fn border_cost(&self, c: &City) -> i64 {
        let r = &self.rs.rules().city;
        (r.border_base + r.border_linear * c.borders_grown as i64) * self.speed().cost_pct / 100
    }

    /// Best unowned tile this city could claim next.
    pub fn next_border_tile(&self, c: &City) -> Option<TileId> {
        let radius = self.rs.rules().city.border_radius;
        let g = &self.s.grid;
        g.range(c.tile, radius)
            .into_iter()
            .filter(|&t| self.s.tile(t).owner.is_none() && g.neighbors(t).any(|n| self.s.tile(n).city == Some(c.id)))
            .min_by_key(|&t| {
                let d = g.distance(c.tile, t) as i64;
                let y: i64 = self.tile_yields(c.owner, t).array().iter().sum();
                let res = if self.seen_resource(c.owner, t).is_some() { 6 } else { 0 };
                (d * d * 4 - y * 2 - res * 3, t)
            })
    }

    pub fn claim_tile(&mut self, id: CityId, t: TileId) {
        let owner = self.s.cities[&id].owner;
        let ti = self.s.tile_mut(t);
        ti.owner = Some(owner);
        ti.city = Some(id);
        let c = self.s.cities.get_mut(&id).unwrap();
        c.tiles.push(t);
        c.tiles.sort_unstable();
        // Border friction: pressing against a rival breeds resentment.
        let rivals: Vec<PlayerId> = self
            .s
            .grid
            .neighbors(t)
            .filter_map(|n| self.s.tile(n).owner)
            .filter(|&o| o != owner && self.s.player(o).kind == PlayerKind::Major)
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect();
        for r in rivals {
            self.s.add_grievance(r, owner, 1);
        }
    }

    pub fn grow_borders(&mut self, id: CityId) {
        let c = &self.s.cities[&id];
        let gain = c.yields.culture * (100 + self.city_stat(c, Stat::BorderGrowth).pct as i64).max(0) / 100;
        let cost = self.border_cost(c) * SCALE;
        let next = self.next_border_tile(c);
        let c = self.s.cities.get_mut(&id).unwrap();
        c.border += gain;
        if c.border >= cost {
            if let Some(t) = next {
                c.border -= cost;
                c.borders_grown += 1;
                self.claim_tile(id, t);
            } else {
                c.border = cost;
            }
        }
    }

    pub fn tile_price(&self, c: &City, t: TileId) -> i64 {
        let e = &self.rs.rules().economy;
        let d = self.s.grid.distance(c.tile, t) as i64;
        let pct = self.player_total(c.owner, Stat::TileCost, &Ctx::default()).pct as i64;
        (e.tile_base_cost + (d - 1).max(0) * e.tile_distance_cost + c.tiles.len() as i64 * e.tile_owned_cost) * (100 + pct).max(10) / 100
    }

    /// Loyalty pressure on a tile from every player's cities.
    pub fn pressure_at(&self, t: TileId) -> BTreeMap<PlayerId, i64> {
        let radius = self.rs.rules().loyalty.radius;
        let mut out: BTreeMap<PlayerId, i64> = BTreeMap::new();
        for o in &self.s.players {
            let mut sum = 0;
            for c in self.s.cities_of(o.id) {
                let d = self.s.grid.distance(c.tile, t);
                if d <= radius {
                    sum += c.pop as i64 * (radius + 1 - d) as i64;
                }
            }
            if sum > 0 {
                let pct = self.player_total(o.id, Stat::Pressure, &Ctx { era: self.era(o.id), ..Default::default() }).pct as i64;
                out.insert(o.id, sum * (100 + pct) / 100);
            }
        }
        out
    }

    pub fn loyalty_delta(&self, c: &City) -> i32 {
        let r = &self.rs.rules().loyalty;
        let pl = self.s.player(c.owner);
        if matches!(pl.kind, PlayerKind::Minor | PlayerKind::Ancient) || (c.original_capital_of == Some(c.owner) && pl.capital == Some(c.id)) {
            return r.capital_bonus;
        }
        let pr = self.pressure_at(c.tile);
        let own = pr.get(&c.owner).copied().unwrap_or(0);
        let foreign: i64 = pr.iter().filter(|(p, _)| **p != c.owner && !self.s.allied(**p, c.owner) && self.s.player(**p).kind == PlayerKind::Major).map(|x| *x.1).sum();
        let mut d = (r.max_pressure as i64 * (own - foreign) / (own + foreign).max(1)) as i32;
        d += self.happy_band(c.happiness).loyalty + self.city_stat(c, Stat::Loyalty).add;
        if pl.kind == PlayerKind::Major {
            d += r.own_bonus;
        }
        if pl.capital == Some(c.id) {
            d += r.capital_bonus;
        }
        if self.garrison(c).is_some() {
            d += r.garrison_bonus;
        }
        if let (Some(a), Some(b)) = (&c.doctrine, &pl.religion) {
            d += if a == b { r.same_doctrine } else { r.foreign_doctrine };
        }
        if c.occupied > 0 {
            d += r.occupation_penalty;
        }
        // Ideological dominance: a much stronger rival creed next door unsettles citizens.
        if let Some(mine) = &pl.ideology {
            let rival = pr.iter().any(|(p, v)| *v > own && self.s.player(*p).ideology.as_ref().is_some_and(|i| i != mine));
            if rival {
                d += r.foreign_doctrine;
            }
        }
        d
    }

    pub fn update_loyalty(&mut self, id: CityId) {
        let c = &self.s.cities[&id];
        let r = self.rs.rules().loyalty.clone();
        let d = self.loyalty_delta(c);
        let (owner, tile, name) = (c.owner, c.tile, c.name.clone());
        let free_grace = self.s.player(owner).kind == PlayerKind::Free && self.s.turn < c.founded + r.free_city_grace_turns;
        let c = self.s.cities.get_mut(&id).unwrap();
        c.loyalty_delta = d;
        c.loyalty = (c.loyalty + d).clamp(0, r.max);
        if c.loyalty > 0 || free_grace {
            return;
        }
        if self.s.player(owner).kind == PlayerKind::Major {
            // Majors lose the city to independence first; neighbours then compete for it.
            let free = self.s.players.iter().find(|p| p.kind == PlayerKind::Free).unwrap().id;
            self.emit(Ev::new("revolt", format!("{name} declares independence!")).by(owner).at(tile).known());
            self.transfer_city(id, free);
            let c = self.s.cities.get_mut(&id).unwrap();
            c.loyalty = 40;
            c.founded = self.s.turn;
            c.occupied = 0;
        } else {
            let pr = self.pressure_at(tile);
            let best = pr
                .into_iter()
                .filter(|(p, _)| self.s.player(*p).kind == PlayerKind::Major && self.s.player(*p).alive)
                .max_by_key(|&(p, v)| (v, std::cmp::Reverse(p)));
            if let Some((p, _)) = best {
                self.transfer_city(id, p);
                self.s.cities.get_mut(&id).unwrap().occupied = 0;
                self.emit(Ev::new("flip", format!("{name} joins {}.", self.pname(p))).by(p).at(tile).known());
            }
        }
    }

    // ---------- production ----------

    pub fn work_production(&mut self, id: CityId) {
        let c = &self.s.cities[&id];
        // Drop queue entries that became impossible (wonder lost, resource gone...).
        let ok: Vec<Item> = c.queue.iter().filter(|i| self.can_build(c, i).is_ok()).cloned().collect();
        let dropped: Vec<Item> = c.queue.iter().filter(|i| !ok.contains(i)).cloned().collect();
        let (owner, tile, name) = (c.owner, c.tile, c.name.clone());
        for d in &dropped {
            let text = format!("{name} can no longer build {}.", self.item_name(d));
            self.emit(Ev::new("queue", text).by(owner).at(tile).private());
        }
        let c = self.s.cities.get_mut(&id).unwrap();
        // Refund half of what was sunk into a lost project.
        for d in dropped {
            if let Some(p) = c.progress.remove(d.id()) {
                c.overflow += p / 2;
            }
        }
        c.queue = ok;
        let given = self.tithe(id);
        let c = self.s.cities.get_mut(&id).unwrap();
        let avail = given + std::mem::take(&mut c.overflow);
        let Some(item) = c.queue.first().cloned() else {
            let purpose = c.purpose.clone().and_then(|x| self.purpose_def(&x).cloned());
            if let Some(d) = purpose {
                return self.live_for(id, &d, avail);
            }
            let c = self.s.cities.get_mut(&id).unwrap();
            // Idle cities bank a little so a forgotten queue is not a total loss.
            let banked = avail - given;
            c.overflow = avail.min(given * 2).max(banked);
            return;
        };
        let cost = self.item_cost(&self.s.cities[&id], &item) * SCALE;
        let c = self.s.cities.get_mut(&id).unwrap();
        let prog = c.progress.entry(item.id().to_string()).or_default();
        *prog += avail;
        if *prog >= cost {
            c.overflow = *prog - cost;
            self.complete_item(id, item);
        }
    }

    /// A city with nothing to build turns its production into what it lives for.
    fn live_for(&mut self, id: CityId, d: &PurposeDef, avail: i64) {
        let p = self.s.cities[&id].owner;
        if d.works {
            let work = self.active_works(p).filter(|w| !w.halted).max_by_key(|w| (w.progress * 100 / (w.cost * SCALE).max(1), std::cmp::Reverse(w.id))).map(|w| w.id);
            if let Some(w) = work.and_then(|w| self.s.works.get_mut(&w)) {
                w.progress += avail;
                return;
            }
        }
        let y = Yields::from_array(d.give.array().map(|x| avail * x / 100));
        self.s.cities.get_mut(&id).unwrap().food += y.food;
        let pl = self.s.player_mut(p);
        pl.gold += y.gold;
        pl.influence += y.influence;
        pl.lifetime += Yields { food: 0, ..y };
        self.add_research(p, TreeKind::Tech, y.science);
        self.add_research(p, TreeKind::Civic, y.culture);
    }

    pub fn complete_item(&mut self, id: CityId, item: Item) {
        let c = self.s.cities.get_mut(&id).unwrap();
        c.progress.remove(item.id());
        if let Some(i) = c.queue.iter().position(|q| *q == item) {
            c.queue.remove(i);
        }
        let (owner, tile, name) = (c.owner, c.tile, c.name.clone());
        let what = self.item_name(&item);
        match &item {
            Item::Unit(u) => {
                let class = self.rs.unit(u).class.clone();
                if self.rs.classes[&class].tags.iter().any(|t| t == "spy") {
                    self.recruit_spy(owner, id);
                } else {
                    if class == "settler" {
                        self.s.cities.get_mut(&id).unwrap().pop -= 1;
                        self.s.player_mut(owner).settlers_built += 1;
                    }
                    self.spawn_unit(owner, u, tile);
                }
                self.emit(Ev::new("trained", format!("{name}: {what} ready.")).by(owner).at(tile).private().with("item", u.as_str()));
            }
            Item::Building(b) => {
                let d = self.rs.building(b).clone();
                let repeatable = d.tags.iter().any(|t| t == "repeatable");
                let c = self.s.cities.get_mut(&id).unwrap();
                if !repeatable {
                    c.buildings.insert(b.clone());
                    c.walls += d.walls;
                }
                let ev = Ev::new("built", format!("{name}: {what} complete.")).by(owner).at(tile).with("item", b.as_str());
                if d.kind == BuildingKind::Wonder {
                    self.s.wonders.insert(b.clone(), id);
                    self.s.player_mut(owner).stats.wonders += 1;
                    let text = format!("{} completes {what} in {name}!", self.pname(owner));
                    self.emit(Ev::new("wonder", text).by(owner).at(tile).everyone().with("item", b.as_str()));
                } else {
                    self.emit(ev.private());
                }
                self.recompute_caps(owner);
                self.run_effects(&d.on_complete, owner, Some(id), Some(tile));
            }
        }
        self.refresh_vision(owner);
    }

    // ---------- commands ----------

    pub fn cmd_queue(&mut self, p: PlayerId, id: CityId, queue: Vec<Item>) -> Res {
        let c = self.own_city(p, id)?;
        ensure!(queue.len() <= 12, "queue is full");
        // Later entries may depend on earlier ones (library -> university).
        let mut probe = c.clone();
        probe.queue.clear();
        for i in &queue {
            self.can_build(&probe, i)?;
            if let Item::Building(b) = i {
                if !self.rs.building(b).tags.iter().any(|t| t == "repeatable") {
                    ensure!(!probe.buildings.contains(b), "queued twice");
                    probe.buildings.insert(b.clone());
                }
            }
        }
        self.s.cities.get_mut(&id).unwrap().queue = queue;
        Ok(())
    }

    pub fn rush_price(&self, c: &City, i: &Item) -> i64 {
        let e = &self.rs.rules().economy;
        let left = self.item_cost(c, i) - c.progress.get(i.id()).copied().unwrap_or(0) / SCALE;
        (left * e.rush_gold_per_production).max(e.rush_minimum)
    }
    pub fn spendable(&self, p: PlayerId) -> i64 {
        (self.s.player(p).gold - self.s.player(p).reserved_gold) / SCALE
    }

    pub fn cmd_rush(&mut self, p: PlayerId, id: CityId, item: Item) -> Res {
        let c = self.own_city(p, id)?;
        self.can_build(c, &item)?;
        ensure!(!c.rushed, "this city already rushed something this turn");
        ensure!(c.occupied == 0, "an occupied city cannot be rushed");
        if let Item::Building(b) = &item {
            let k = self.rs.building(b).kind;
            ensure!(!matches!(k, BuildingKind::Wonder | BuildingKind::Project), "wonders and projects cannot be bought");
        }
        let price = self.rush_price(c, &item);
        ensure!(self.spendable(p) >= price, "costs {price} Gold");
        self.s.player_mut(p).gold -= price * SCALE;
        self.s.cities.get_mut(&id).unwrap().rushed = true;
        let before: std::collections::BTreeSet<UnitId> = self.s.units.keys().copied().collect();
        self.complete_item(id, item);
        // Bought units act next turn.
        for u in self.s.units.values_mut().filter(|u| !before.contains(&u.id)) {
            u.moves = 0;
        }
        self.recompute_player(p);
        Ok(())
    }

    pub fn cmd_buy_tile(&mut self, p: PlayerId, id: CityId, t: TileId) -> Res {
        ensure!((t as usize) < self.s.grid.len(), "off the map");
        let c = self.own_city(p, id)?;
        ensure!(self.s.tile(t).owner.is_none(), "already owned");
        ensure!(self.s.grid.distance(c.tile, t) <= self.rs.rules().city.border_radius, "too far from the city");
        ensure!(self.s.grid.neighbors(t).any(|n| self.s.tile(n).city == Some(id)), "must touch this city's borders");
        let price = self.tile_price(c, t);
        ensure!(self.spendable(p) >= price, "costs {price} Gold");
        self.s.player_mut(p).gold -= price * SCALE;
        self.claim_tile(id, t);
        self.recompute_player(p);
        self.refresh_vision(p);
        Ok(())
    }

    pub fn cmd_focus(&mut self, p: PlayerId, id: CityId, f: Focus) -> Res {
        self.own_city(p, id)?;
        self.s.cities.get_mut(&id).unwrap().focus = f;
        self.recompute_player(p);
        Ok(())
    }

    /// Can a city stand here at all? (Checked for settlers and the bot's site search.)
    pub fn can_settle(&self, p: PlayerId, t: TileId) -> Res {
        let ti = self.s.tile(t);
        ensure!(!self.is_water(t) && ti.elev != Elevation::Mountain, "cities need open land");
        ensure!(self.natural_wonder(t).is_none(), "nobody may build on a natural wonder");
        ensure!(ti.owner.is_none_or(|o| o == p), "that land belongs to someone else");
        let min = self.rs.rules().city.min_distance;
        ensure!(!self.s.cities.values().any(|c| self.s.grid.distance(c.tile, t) < min), "too close to another city (minimum {min} tiles)");
        Ok(())
    }

    pub fn cmd_found(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.unit_has(u, "founds_city"), "only settlers can found cities");
        ensure!(u.moves > 0, "no movement left this turn");
        let t = u.tile;
        self.can_settle(p, t)?;
        self.remove_unit(id);
        self.found_city_at(p, t);
        Ok(())
    }

    pub fn found_city_at(&mut self, p: PlayerId, t: TileId) -> CityId {
        let id = self.s.new_id();
        let r = self.rs.rules().clone();
        let pl = self.s.player(p);
        let n = pl.cities_named as usize;
        let name = match self.civ(p) {
            Some(c) => c.cities.get(n).cloned().unwrap_or_else(|| format!("New {}", c.cities[n % c.cities.len()])),
            None => pl.name.clone(),
        };
        let first = pl.capital.is_none() && pl.stats.cities_founded == 0;
        let major = pl.kind == PlayerKind::Major;
        let ti = self.s.tile_mut(t);
        ti.improvement = None;
        ti.site = false;
        if ti.feature.is_some_and(|f| self.rs.src.terrain.feature[f as usize].rough) {
            ti.feature = None;
        }
        let ti = self.s.tile_mut(t);
        ti.road = 1;
        let city = City {
            id,
            name: name.clone(),
            owner: p,
            founder: p,
            original_capital_of: (first && major).then_some(p),
            tile: t,
            founded: self.s.turn,
            pop: 1,
            food: 0,
            queue: vec![],
            progress: BTreeMap::new(),
            overflow: 0,
            buildings: Default::default(),
            tiles: vec![],
            worked: vec![],
            focus: Focus::Balanced,
            hp: r.city.hp,
            walls: 0,
            loyalty: r.loyalty.max,
            loyalty_delta: 0,
            happiness: 0,
            border: 0,
            borders_grown: 0,
            doctrine: None,
            pressure: BTreeMap::new(),
            holy: None,
            occupied: 0,
            struck: false,
            rushed: false,
            blockaded: false,
            purpose: None,
            yields: Yields::default(),
        };
        self.s.cities.insert(id, city);
        let claim: Vec<TileId> =
            self.s.grid.range(t, 1).into_iter().filter(|&x| self.s.tile(x).owner.is_none() || self.s.tile(x).owner == Some(p)).collect();
        for x in claim {
            let prev = self.s.tile(x).city;
            if let Some(pc) = prev.and_then(|c| self.s.cities.get_mut(&c)) {
                if pc.tile == x {
                    continue;
                }
                pc.tiles.retain(|&y| y != x);
            }
            self.claim_tile(id, x);
        }
        let pl = self.s.player_mut(p);
        pl.cities_named += 1;
        pl.stats.cities_founded += 1;
        if pl.capital.is_none() {
            pl.capital = Some(id);
        }
        // Settling on a rival's doorstep is noticed.
        if major {
            let gr = &r.diplomacy;
            let near: Vec<PlayerId> = self
                .s
                .majors()
                .filter(|o| o.id != p && self.s.cities_of(o.id).any(|c| self.s.grid.distance(c.tile, t) <= gr.grievance_border_radius + 2))
                .map(|o| o.id)
                .collect();
            for o in near {
                self.s.add_grievance(o, p, gr.grievance_border);
            }
        }
        self.recompute_player(p);
        self.refresh_vision(p);
        self.emit(Ev::new("founded", format!("{} founds {name}.", self.pname(p))).by(p).at(t));
        id
    }

    /// Moves a city and its land to a new owner and cleans up everything tied to the old one.
    pub fn transfer_city(&mut self, id: CityId, to: PlayerId) {
        let c = &self.s.cities[&id];
        let (from, tile, tiles) = (c.owner, c.tile, c.tiles.clone());
        let r = self.rs.rules().clone();
        for t in tiles {
            self.s.tile_mut(t).owner = Some(to);
        }
        self.hand_over_works(id, to);
        let c = self.s.cities.get_mut(&id).unwrap();
        c.owner = to;
        c.queue.clear();
        c.progress.clear();
        c.overflow = 0;
        c.walls = 0;
        c.hp = c.hp.max(r.city.hp / 4);
        c.loyalty = r.loyalty.after_capture;
        c.occupied = r.city.occupied_turns;
        c.rushed = true;
        c.struck = true;
        self.s.routes.retain(|_, x| x.from != id && x.to != id);
        for sp in self.s.spies.values_mut().filter(|x| x.city == Some(id)) {
            sp.city = None;
            sp.mission = None;
        }
        // Units left inside are expelled or lost.
        let inside: Vec<UnitId> = self.s.units_at(tile).filter(|u| u.owner != to).map(|u| u.id).collect();
        for u in inside {
            self.remove_unit(u);
        }
        if self.s.player(from).capital == Some(id) {
            let next = self.s.cities_of(from).max_by_key(|c| (c.pop, std::cmp::Reverse(c.id))).map(|c| c.id);
            self.s.player_mut(from).capital = next;
        }
        if self.s.player(to).capital.is_none() && self.s.player(to).kind == PlayerKind::Major {
            self.s.player_mut(to).capital = Some(id);
        }
        // Coming home restores the old capital.
        if self.s.cities[&id].original_capital_of == Some(to) {
            self.s.player_mut(to).capital = Some(id);
        }
        for p in [from, to] {
            self.recompute_caps(p);
            self.recompute_player(p);
            self.refresh_vision(p);
        }
    }

    pub fn cmd_raze(&mut self, p: PlayerId, id: CityId) -> Res {
        let c = self.own_city(p, id)?;
        ensure!(c.occupied > 0, "only a freshly captured city can be razed");
        ensure!(c.original_capital_of.is_none() && c.holy.is_none(), "capitals and holy cities cannot be razed");
        let (name, tile, founder) = (c.name.clone(), c.tile, c.founder);
        let tiles = c.tiles.clone();
        self.transfer_city(id, p);
        for t in tiles {
            let ti = self.s.tile_mut(t);
            ti.owner = None;
            ti.city = None;
        }
        self.abandon_works(id);
        self.s.cities.remove(&id);
        self.s.wonders.retain(|_, c| *c != id);
        if self.s.player(p).capital == Some(id) {
            self.s.player_mut(p).capital = None;
        }
        let g = self.rs.rules().diplomacy.grievance_city_taken;
        self.s.add_grievance(founder, p, g);
        self.add_infamy(p, self.rs.rules().diplomacy.infamy_raze);
        self.emit(Ev::new("razed", format!("{} razes {name}.", self.pname(p))).by(p).vs(founder).at(tile).known());
        self.recompute_player(p);
        self.refresh_vision(p);
        Ok(())
    }

    // ---------- land improvements ----------

    pub fn can_improve(&self, p: PlayerId, t: TileId, i: u8, engineer: bool) -> Res {
        let d = self.rs.improvement(i);
        let ti = self.s.tile(t);
        ensure!(ti.elev != Elevation::Mountain && self.s.city_at(t).is_none(), "nothing can be built here");
        ensure!(self.natural_wonder(t).is_none(), "nobody may build on a natural wonder");
        let tag = |x: &str| d.tags.iter().any(|t| t == x);
        ensure!(ti.owner == Some(p) || (tag("fort") && ti.owner.is_none()), "outside your borders");
        ensure!(!tag("engineer_only") || engineer, "only engineers can build a {}", d.name);
        ensure!(d.requires.as_ref().is_none_or(|c| self.has_cap(p, c)), "{} is not unlocked yet", d.name);
        ensure!(ti.improvement != Some(i) || ti.pillaged, "already built");
        let res = self.seen_resource(p, t);
        if res.is_some_and(|r| r.improvement == d.id) {
            return Ok(());
        }
        ensure!(!d.resource_only, "needs a matching resource");
        let terr = &self.rs.terrain(ti.terrain).id;
        let feat = ti.feature.map(|f| self.rs.feature(f).id.as_str());
        let feature_ok = match feat {
            Some(f) => d.features.iter().any(|x| x == f),
            None => d.features.is_empty() || !d.terrains.is_empty(),
        };
        ensure!(d.hills_only || tag("fort") || feature_ok, "clear the land first");
        ensure!(!d.hills_only || (ti.elev == Elevation::Hill && feat.is_none()), "needs bare hills");
        ensure!(d.terrains.is_empty() || d.terrains.contains(terr), "wrong terrain");
        ensure!(!self.is_water(t), "wrong terrain");
        Ok(())
    }

    fn spend_charge(&mut self, id: UnitId) {
        let u = self.s.units.get_mut(&id).unwrap();
        u.moves = 0;
        u.acted = true;
        if u.charges > 0 {
            u.charges -= 1;
            if u.charges == 0 {
                self.remove_unit(id);
            }
        }
    }

    fn worker(&self, p: PlayerId, id: UnitId) -> Res<(TileId, bool)> {
        let u = self.own_unit(p, id)?;
        ensure!(self.unit_has(u, "builds_improvements"), "this unit cannot build");
        ensure!(u.moves > 0, "no movement left this turn");
        Ok((u.tile, self.unit_has(u, "engineer")))
    }

    pub fn cmd_improve(&mut self, p: PlayerId, id: UnitId, improvement: &str) -> Res {
        let (t, eng) = self.worker(p, id)?;
        let i = self.rs.improvement_index(improvement).ok_or("unknown improvement")?;
        self.can_improve(p, t, i, eng)?;
        let ti = self.s.tile_mut(t);
        ti.improvement = Some(i);
        ti.pillaged = false;
        let name = self.rs.improvement(i).name.clone();
        self.spend_charge(id);
        self.emit(Ev::new("improved", format!("{name} built.")).by(p).at(t).private());
        self.recompute_player(p);
        self.refresh_vision(p);
        Ok(())
    }

    pub fn cmd_repair(&mut self, p: PlayerId, id: UnitId) -> Res {
        let (t, _) = self.worker(p, id)?;
        let ti = self.s.tile_mut(t);
        ensure!(ti.pillaged || ti.road == 2, "nothing to repair");
        ti.pillaged = false;
        if ti.road == 2 {
            ti.road = 1;
        }
        let u = self.s.units.get_mut(&id).unwrap();
        u.moves = 0;
        u.acted = true;
        self.recompute_player(p);
        Ok(())
    }

    pub fn cmd_road(&mut self, p: PlayerId, id: UnitId) -> Res {
        let (t, eng) = self.worker(p, id)?;
        ensure!(self.has_cap(p, "unlocks_roads"), "roads are not unlocked yet");
        ensure!(self.s.tile(t).road != 1 && !self.is_water(t), "there is already a road here");
        let permanent = self.tireless(&self.s.units[&id]);
        self.s.tile_mut(t).road = 1;
        if eng {
            // Engineers lay road as they march; it costs time, not materials.
            let u = self.s.units.get_mut(&id).unwrap();
            u.moves = 0;
            u.acted = true;
        } else {
            self.spend_charge(id);
        }
        if permanent {
            let ti = self.s.tile(t);
            let bridge = (0..6).any(|d| ti.rivers & (1 << d) != 0 && self.s.grid.neighbor(t, d).is_some_and(|n| self.s.tile(n).road == 1));
            self.emit(Ev::new("road", if bridge { "Road and bridge built." } else { "Road built." }).by(p).at(t).with("bridge", bridge).private());
        }
        Ok(())
    }

    pub fn cmd_clear(&mut self, p: PlayerId, id: UnitId) -> Res {
        let (t, _) = self.worker(p, id)?;
        let ti = self.s.tile(t);
        ensure!(ti.owner == Some(p), "outside your borders");
        let f = self.rs.feature(ti.feature.ok_or("nothing to clear")?).clone();
        let cap = f.clear_requires.ok_or("this cannot be cleared")?;
        ensure!(self.has_cap(p, &cap), "clearing {} is not unlocked yet", f.name);
        let city = ti.city;
        let res_needs = ti.resource.map(|r| self.rs.resource(r)).is_some_and(|r| !r.features.is_empty() && r.features.contains(&f.id));
        ensure!(!res_needs, "the resource here depends on it");
        let gain = f.clear_production * self.speed().cost_pct / 100;
        let ti = self.s.tile_mut(t);
        ti.feature = None;
        ti.improvement = None;
        if let Some(c) = city.and_then(|c| self.s.cities.get_mut(&c)) {
            c.overflow += gain * SCALE;
        }
        self.spend_charge(id);
        self.recompute_player(p);
        self.refresh_vision(p);
        Ok(())
    }
}
