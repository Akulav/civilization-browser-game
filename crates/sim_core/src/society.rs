//! Religions, ideologies, great people, city-states, seasons and disasters.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::modifiers::Stat;
use crate::ruleset::*;
use crate::state::*;
use std::collections::{BTreeMap, BTreeSet};

impl Game {
    // ---------- doctrines ----------

    pub fn religion_slots(&self) -> usize {
        let majors = self.s.config.slots.len();
        (majors.div_ceil(self.rs.rules().doctrine.max_religions_divisor)).max(self.rs.rules().doctrine.min_religions).max(1)
    }

    pub fn cmd_found_religion(&mut self, p: PlayerId, id: &str, tenets: Vec<Id>) -> Res {
        ensure!(self.s.config.religions, "religions are disabled in this match");
        let d = self.rs.doctrine(id).filter(|d| d.kind == DoctrineKind::Religion).ok_or("unknown religion")?.clone();
        let pl = self.s.player(p);
        ensure!(pl.religion.is_none(), "you already founded a religion");
        ensure!(self.has_cap(p, &d.requires), "religion is not unlocked yet");
        ensure!(!self.s.religions_founded.contains(id), "already founded by someone else");
        ensure!(self.s.religions_founded.len() < self.religion_slots(), "no more religions can be founded");
        let n = self.rs.src.doctrines.tenets_per_religion;
        ensure!(tenets.len() == n && tenets.iter().collect::<BTreeSet<_>>().len() == n, "choose {n} different tenets");
        ensure!(tenets.iter().all(|t| self.rs.tenet(t).is_some()), "unknown tenet");
        let taken = self.s.players.iter().any(|o| o.tenets.iter().any(|t| tenets.contains(t)));
        ensure!(!taken, "a tenet is already taken by another religion");
        let cost = self.rs.rules().doctrine.found_cost * SCALE;
        ensure!(pl.influence >= cost, "costs {} Influence", cost / SCALE);
        let cap = pl.capital.ok_or("you need a capital")?;
        let pl = self.s.player_mut(p);
        pl.influence -= cost;
        pl.religion = Some(d.id.clone());
        pl.tenets = tenets;
        self.s.religions_founded.insert(d.id.clone());
        let need = self.rs.rules().doctrine.convert_threshold;
        let c = self.s.cities.get_mut(&cap).unwrap();
        c.holy = Some(d.id.clone());
        c.doctrine = Some(d.id.clone());
        c.pressure.insert(d.id.clone(), need * 3);
        let (tile, name) = (c.tile, c.name.clone());
        self.emit(Ev::new("religion", format!("{} founds the {} in {name}.", self.pname(p), d.name)).by(p).at(tile).everyone());
        self.recompute_player(p);
        Ok(())
    }

    pub fn cmd_adopt_ideology(&mut self, p: PlayerId, id: &str) -> Res {
        let d = self.rs.doctrine(id).filter(|d| d.kind == DoctrineKind::Ideology).ok_or("unknown ideology")?.clone();
        let pl = self.s.player(p);
        ensure!(self.has_cap(p, &d.requires), "ideologies are not unlocked yet");
        ensure!(pl.ideology.as_deref() != Some(id), "already adopted");
        // Changing course is possible, at double the price.
        let cost = d.cost * SCALE * if pl.ideology.is_some() { 2 } else { 1 };
        ensure!(pl.influence >= cost, "costs {} Influence", cost / SCALE);
        let pl = self.s.player_mut(p);
        pl.influence -= cost;
        pl.ideology = Some(d.id.clone());
        self.emit(Ev::new("ideology", format!("{} embraces {}.", self.pname(p), d.name)).by(p).known());
        self.recompute_player(p);
        Ok(())
    }

    pub fn spread_doctrines(&mut self) {
        if self.s.religions_founded.is_empty() {
            return;
        }
        let r = self.rs.rules().doctrine.clone();
        let mut gain: BTreeMap<CityId, BTreeMap<Id, i64>> = BTreeMap::new();
        for src in self.s.cities.values() {
            let Some(d) = &src.doctrine else { continue };
            let pct = self.city_stat(src, Stat::DoctrinePressure).pct as i64;
            let power = r.pressure_per_turn * if src.holy.as_ref() == Some(d) { r.holy_city_mult } else { 1 } * (100 + pct) / 100;
            for dst in self.s.cities.values().filter(|c| c.id != src.id) {
                let dist = self.s.grid.distance(src.tile, dst.tile);
                if dist <= r.pressure_radius {
                    *gain.entry(dst.id).or_default().entry(d.clone()).or_default() += power * (r.pressure_radius + 1 - dist) as i64 / (r.pressure_radius + 1) as i64;
                }
            }
        }
        for rt in self.s.routes.values() {
            if let Some(d) = self.s.cities[&rt.from].doctrine.clone() {
                *gain.entry(rt.to).or_default().entry(d).or_default() += r.trade_pressure;
            }
        }
        for (id, g) in gain {
            let c = self.s.cities.get_mut(&id).unwrap();
            for (d, v) in g {
                *c.pressure.entry(d).or_default() += v;
            }
            // Older devotion fades slowly so late faiths can still compete.
            c.pressure.values_mut().for_each(|v| *v = *v * 97 / 100);
            let Some((top, &v)) = c.pressure.iter().max_by_key(|(k, v)| (**v, std::cmp::Reverse((*k).clone()))) else { continue };
            let top = top.clone();
            let need = r.convert_threshold * (1 + c.pop as i64 / 4);
            let current = c.doctrine.as_ref().map_or(0, |d| c.pressure.get(d).copied().unwrap_or(0));
            if c.doctrine.as_ref() != Some(&top) && v >= need && v > current * 5 / 4 && c.holy.is_none() {
                c.doctrine = Some(top.clone());
                let (owner, tile, name) = (c.owner, c.tile, c.name.clone());
                let dn = self.rs.doctrine(&top).map_or(top.clone(), |d| d.name.clone());
                self.emit(Ev::new("convert", format!("{name} now follows the {dn}.")).by(owner).at(tile));
            }
        }
    }

    // ---------- great people ----------

    pub fn great_cost(&self, p: PlayerId) -> i64 {
        let r = &self.rs.rules().great_people;
        (r.base_cost + r.step * self.s.player(p).great_count as i64) * self.speed().cost_pct / 100
    }
    pub fn advance_great_people(&mut self, p: PlayerId) {
        let gain: i64 = self
            .s
            .cities_of(p)
            .map(|c| {
                let t = self.city_stat(c, Stat::GreatPoints);
                t.add as i64 * SCALE * (100 + t.pct as i64) / 100
            })
            .sum();
        self.s.player_mut(p).great_points += gain;
        let cost = self.great_cost(p) * SCALE;
        if self.s.player(p).great_points < cost {
            return;
        }
        let Some(tile) = self.s.player(p).capital.map(|c| self.s.cities[&c].tile) else { return };
        let pool = self.rs.rules().great_people.unit_pool.clone();
        let Some(kind) = self.s.rng.pick(&pool).cloned() else { return };
        if self.spawn_unit(p, &kind, tile).is_some() {
            let pl = self.s.player_mut(p);
            pl.great_points -= cost;
            pl.great_count += 1;
            let name = self.rs.unit(&kind).name.clone();
            self.emit(Ev::new("great_person", format!("A {name} has appeared!")).by(p).at(tile).private());
        }
    }

    // ---------- city-states ----------

    fn quest_metric(&self, p: PlayerId, minor: PlayerId, q: &QuestDef) -> i64 {
        match q.test {
            QuestTest::TradeRoute => {
                i64::from(self.s.routes.values().any(|r| r.owner == p && self.s.cities.get(&r.to).is_some_and(|c| c.owner == minor)))
            }
            QuestTest::TechCount => self.tech_count(p, TreeKind::Tech) as i64,
            QuestTest::CivicCount => self.tech_count(p, TreeKind::Civic) as i64,
            QuestTest::KillCount => self.s.player(p).stats.kills,
            QuestTest::SameDoctrine => {
                let r = &self.s.player(p).religion;
                i64::from(r.is_some() && self.s.cities_of(minor).any(|c| c.doctrine == *r))
            }
            QuestTest::CityCount => self.s.cities_of(p).count() as i64,
        }
    }

    /// Influence drift, quests and slow technological osmosis for every city-state.
    pub fn update_minors(&mut self) {
        let r = self.rs.src.minors.clone();
        let turn = self.s.turn;
        let minors: Vec<PlayerId> = self.s.players.iter().filter(|p| p.alive && p.minor.is_some()).map(|p| p.id).collect();
        for m in minors {
            let mut st = self.s.player(m).minor.clone().unwrap();
            st.influence.values_mut().for_each(|v| *v = (*v - r.decay_per_turn * v.signum()).max(-200));
            if let Some((a, t)) = st.attacked_by {
                if t == turn {
                    *st.influence.entry(a).or_default() -= r.attack_penalty / 4;
                }
            }
            let mut rewards = vec![];
            st.quests.retain(|q| {
                let Some(def) = r.quest.iter().find(|d| d.id == q.quest) else { return false };
                let done = self.quest_metric(q.player, m, def) >= q.baseline + def.amount.max(1) as i64;
                if done {
                    rewards.push((q.player, def.desc.clone()));
                }
                !done && q.until > turn
            });
            for (p, desc) in rewards {
                *st.influence.entry(p).or_default() += r.quest_reward;
                let name = self.pname(m);
                self.emit(Ev::new("quest_done", format!("{name} is grateful: {desc} (+{} influence).", r.quest_reward)).by(p).private());
            }
            // Offer a quest every ten turns, staggered between city-states.
            if turn % 10 == u32::from(m) % 10 {
                let met: Vec<PlayerId> =
                    self.s.majors().filter(|p| p.met.contains(&m) && !self.s.at_war(p.id, m)).map(|p| p.id).collect();
                for p in met {
                    if st.quests.iter().any(|q| q.player == p) {
                        continue;
                    }
                    let open: Vec<&QuestDef> = r
                        .quest
                        .iter()
                        .filter(|q| match q.test {
                            QuestTest::TradeRoute => self.has_cap(p, &self.rs.rules().trade.cap) && self.quest_metric(p, m, q) == 0,
                            QuestTest::SameDoctrine => self.s.player(p).religion.is_some() && self.quest_metric(p, m, q) == 0,
                            _ => true,
                        })
                        .collect();
                    if let Some(q) = self.s.rng.pick(&open) {
                        let base = if matches!(q.test, QuestTest::TradeRoute | QuestTest::SameDoctrine) { 0 } else { self.quest_metric(p, m, q) };
                        st.quests.push(Quest { player: p, quest: q.id.clone(), baseline: base, until: turn + r.quest_turns });
                        let text = format!("{} asks: {}", self.pname(m), q.desc);
                        self.emit(Ev::new("quest", text).by(p).private());
                    }
                }
            }
            self.s.player_mut(m).minor = Some(st);
            self.update_suzerain(m);
        }
        // Techs known to half the majors reach the independents.
        let majors: Vec<PlayerId> = self.s.majors().map(|p| p.id).collect();
        let mut counts: BTreeMap<Id, usize> = BTreeMap::new();
        for &p in &majors {
            for b in self.known_bases(p, TreeKind::Tech) {
                *counts.entry(b).or_default() += 1;
            }
        }
        let common: BTreeSet<Id> = counts.into_iter().filter(|(_, n)| n * 2 >= majors.len().max(1)).map(|x| x.0).collect();
        for i in 0..self.s.players.len() {
            if self.s.players[i].kind != PlayerKind::Major && self.s.players[i].research[0].known.len() < common.len() {
                self.s.players[i].research[0].known.extend(common.iter().cloned());
                self.recompute_caps(i as PlayerId);
            }
        }
    }

    /// City-states and free cities defend themselves with a small fixed policy (Phase 6).
    pub fn run_independents(&mut self) {
        let ids: Vec<PlayerId> = self.s.players.iter().filter(|p| p.alive && p.kind != PlayerKind::Major).map(|p| p.id).collect();
        for p in ids {
            if self.s.player(p).kind == PlayerKind::Ancient {
                self.run_stronghold(p);
                continue;
            }
            for cid in self.city_ids(p) {
                let c = &self.s.cities[&cid];
                if self.city_can_strike(c) {
                    let near = self.s.grid.range(c.tile, self.rs.rules().city.strike_range);
                    if let Some(t) = near.into_iter().find(|&t| self.hostile_at(p, t)) {
                        let _ = self.cmd_city_strike(p, cid, t);
                    }
                }
                let c = &self.s.cities[&cid];
                if c.queue.is_empty() {
                    let army = self.s.units_of(p).count();
                    let opts = self.build_options(c);
                    let walls = opts.iter().find(|i| matches!(i, Item::Building(b) if self.rs.building(b).walls > 0 && self.rs.building(b).kind == BuildingKind::Building));
                    let best_unit = opts
                        .iter()
                        .filter(|i| matches!(i, Item::Unit(u) if self.rs.class_of(u).layer == Layer::Military && self.rs.class_of(u).domain == Domain::Land))
                        .max_by_key(|i| self.rs.unit(i.id()).strength.max(self.rs.unit(i.id()).ranged));
                    let grow = opts.iter().find(|i| matches!(i, Item::Building(b) if self.rs.building(b).kind != BuildingKind::Wonder && self.rs.building(b).kind != BuildingKind::Project));
                    let pick = walls.or(if army < 4 { best_unit } else { None }).or(grow).cloned();
                    self.s.cities.get_mut(&cid).unwrap().queue.extend(pick);
                }
            }
            let units: Vec<UnitId> = self.s.units_of(p).map(|u| u.id).collect();
            let home = self.s.cities_of(p).next().map(|c| c.tile);
            for u in units {
                let Some(unit) = self.s.units.get(&u).cloned() else { continue };
                let reach = self.unit_range(&unit);
                let target = self
                    .s
                    .grid
                    .range(unit.tile, reach)
                    .into_iter()
                    .filter_map(|t| {
                        let tg = self.can_attack(&unit, t).ok()?;
                        let _ = tg;
                        let pv = self.preview_attack(p, u, t).ok()?;
                        Some((pv.deals.avg - pv.takes.avg + pv.kill_chance / 2 - pv.death_chance, t))
                    })
                    .max();
                if let Some((v, t)) = target.filter(|x| x.0 > -5) {
                    let _ = (v, self.cmd_attack(p, u, t));
                } else if let Some(h) = home.filter(|&h| self.s.grid.distance(h, unit.tile) > 2) {
                    let _ = self.cmd_move(p, u, h);
                } else {
                    let _ = self.cmd_stance(p, u, Some(Order::Fortify));
                }
            }
        }
    }

    pub fn hostile_at(&self, p: PlayerId, t: TileId) -> bool {
        self.s.player(p).visible.get(t) && self.s.units_at(t).any(|u| self.s.at_war(p, u.owner) && self.unit_visible_to(p, u) && self.uclass(u).layer != Layer::Air)
    }

    // ---------- disasters ----------

    pub fn roll_disasters(&mut self) {
        if !self.s.config.disasters || self.s.turn < 8 {
            return;
        }
        let season = self.season().id.clone();
        for d in self.rs.src.environment.disaster.clone() {
            if !d.seasons.is_empty() && !d.seasons.contains(&season) {
                continue;
            }
            // Chance scales with map size so big worlds are not eerily calm.
            let chance = d.chance_per_1000 * self.s.grid.len() as i32 / 1500;
            if self.s.rng.below(1000) as i32 >= chance {
                continue;
            }
            let sites: Vec<TileId> = (0..self.s.grid.len() as TileId)
                .filter(|&t| {
                    let ti = self.s.tile(t);
                    let water = self.is_water(t);
                    match d.site {
                        DisasterSite::River => !water && ti.rivers != 0 && ti.elev == Elevation::Flat,
                        DisasterSite::Coast => water && !self.rs.terrain(ti.terrain).deep && self.s.grid.neighbors(t).any(|n| !self.is_water(n)),
                        DisasterSite::City => self.s.city_at(t).is_some_and(|c| c.pop >= 4),
                        DisasterSite::Hills => ti.elev != Elevation::Flat,
                        DisasterSite::Any => true,
                    }
                })
                .collect();
            if let Some(&t) = self.s.rng.pick(&sites) {
                self.strike_disaster(&d, t);
            }
        }
    }

    fn strike_disaster(&mut self, d: &DisasterDef, centre: TileId) {
        let area = self.s.grid.range(centre, d.radius);
        let owner = self.s.tile(centre).owner;
        let mut ev = Ev::new("disaster", format!("{}! {}", d.name, d.desc)).at(centre).with("disaster", d.id.as_str()).with("radius", d.radius);
        if let Some(o) = owner {
            ev = ev.by(o);
        }
        self.emit(ev);
        let mut touched = BTreeSet::new();
        for t in area {
            // Mitigation buildings shield every tile their city owns.
            let shielded = self.s.tile(t).city.and_then(|c| self.s.cities.get(&c)).is_some_and(|c| {
                c.buildings.iter().any(|b| self.rs.building(b).tags.contains(&d.mitigation_tag))
            });
            let keep = if shielded { 100 - d.mitigation_pct } else { 100 };
            if d.site == DisasterSite::River && self.s.tile(t).rivers == 0 {
                continue;
            }
            let units: Vec<UnitId> = self.s.units_at(t).map(|u| u.id).collect();
            for u in units {
                let dmg = d.unit_damage * keep / 100;
                if dmg > 0 {
                    // Disasters maim but never quite kill.
                    let u = self.s.units.get_mut(&u).unwrap();
                    u.hp = (u.hp - dmg).max(5);
                }
            }
            if self.s.tile(t).improvement.is_some() && self.s.rng.percent(d.pillage_pct * keep / 100) {
                self.s.tile_mut(t).pillaged = true;
            }
            if d.fertility && self.s.tile(t).silt < 2 {
                self.s.tile_mut(t).silt += 1;
            }
            if let Some(c) = self.s.city_at(t).map(|c| c.id) {
                let c = self.s.cities.get_mut(&c).unwrap();
                c.hp = (c.hp - d.city_damage * keep / 100).max(1);
                let loss = (d.pop_loss as i32 * keep / 100) as u32;
                c.pop = c.pop.saturating_sub(loss).max(1);
            }
            touched.extend(self.s.tile(t).owner);
        }
        let turn = self.s.turn;
        let town = self.s.tile(centre).city;
        for p in touched {
            self.s.player_mut(p).struck = Some((d.id.clone(), town.filter(|c| self.s.cities.get(c).is_some_and(|c| c.owner == p)), turn));
            self.recompute_player(p);
        }
    }

    /// Vassals pay their overlord a share of positive income.
    pub fn collect_tribute(&mut self) {
        let pct = self.rs.rules().diplomacy.vassal_tribute_pct;
        for i in 0..self.s.players.len() {
            let p = &self.s.players[i];
            if let (Some(lord), true) = (p.overlord, p.alive && p.income.gold > 0) {
                let due = (p.income.gold * pct / 100).min(p.gold.max(0));
                self.s.players[i].gold -= due;
                self.s.player_mut(lord).gold += due;
            }
        }
    }

    pub fn weariness_step(&mut self, p: PlayerId) {
        let r = self.rs.rules().diplomacy.clone();
        let wars = self.s.majors().filter(|o| self.s.at_war(p, o.id)).count() as i32;
        if wars > 0 {
            self.add_weariness(p, r.weariness_per_war_turn * wars);
        } else {
            let w = &mut self.s.player_mut(p).weariness;
            *w = (*w - r.weariness_peace_decay).max(0);
        }
    }
}
