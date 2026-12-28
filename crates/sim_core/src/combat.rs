//! Combat: one odds model shared by the preview and the real roll.

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::modifiers::{Ctx, Flag, Stat};
use crate::ruleset::*;
use crate::state::*;
use crate::works::{BRIDGE, BULWARK, CANAL, TUNNEL};
use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq)]
pub struct Range {
    pub min: i32,
    pub avg: i32,
    pub max: i32,
}

/// Everything the UI needs before the player commits. The same numbers drive resolution.
#[derive(Clone, Debug, Serialize)]
pub struct Preview {
    pub attacker: String,
    pub defender: String,
    pub vs_city: bool,
    pub ranged: bool,
    pub attack: i32,
    pub defense: i32,
    pub attack_parts: Vec<(String, i32)>,
    pub defense_parts: Vec<(String, i32)>,
    pub attacker_hp: i32,
    pub defender_hp: i32,
    pub defender_walls: i32,
    /// Average damage to the walls while they stand.
    pub wall_damage: i32,
    /// Damage to the defender (a city's health is out of `defender_hp`).
    pub deals: Range,
    pub takes: Range,
    pub kill_chance: i32,
    pub death_chance: i32,
    pub withdraw_chance: i32,
    pub captures: bool,
}

/// 30 * e^(diff/25) in integers: 1.0408108^n by repeated fixed-point multiplication.
pub fn base_damage(base: i32, diff: i32) -> i32 {
    let mut v: i64 = base as i64 * 1_000_000;
    for _ in 0..diff.abs().min(120) {
        v = if diff > 0 { v * 1_040_811 / 1_000_000 } else { v * 1_000_000 / 1_040_811 };
    }
    ((v / 1_000_000) as i32).max(1)
}

struct Side {
    total: i32,
    parts: Vec<(String, i32)>,
}
impl Side {
    fn add(&mut self, label: &str, v: i32) {
        if v != 0 {
            self.total += v;
            match self.parts.iter_mut().find(|p| p.0 == label) {
                Some(p) => p.1 += v,
                None => self.parts.push((label.into(), v)),
            }
        }
    }
}

pub enum Target {
    Unit(UnitId),
    City(CityId),
}

impl Game {
    fn aura_bonus(&self, u: &Unit, attacking: bool) -> i32 {
        let r = self.rs.rules().combat.aura_radius;
        self.s
            .units_of(u.owner)
            .filter(|c| self.unit_has(c, "aura"))
            .filter(|c| self.s.grid.distance(c.tile, u.tile) <= r + i32::from(self.unit_has(c, "aura_wide")))
            .map(|c| 3 + if self.unit_has(c, if attacking { "aura_attack" } else { "aura_defend" }) { 2 } else { 0 })
            .max()
            .unwrap_or(0)
    }

    /// Friendly military units adjacent to `t`, other than `except`.
    fn adjacent_friends(&self, owner: PlayerId, t: TileId, except: UnitId) -> i32 {
        self.s
            .grid
            .neighbors(t)
            .filter(|&n| self.s.units_at(n).any(|u| u.owner == owner && u.id != except && !u.embarked && self.uclass(u).layer == Layer::Military))
            .count() as i32
    }

    fn unit_side(&self, u: &Unit, attacking: bool, ranged: bool, vs: Option<&Unit>, enemy_tile: TileId, vs_city: bool) -> Side {
        let r = &self.rs.rules().combat;
        let d = self.udef(u);
        let mut s = Side { total: 0, parts: vec![] };
        if u.embarked {
            s.add("Embarked", r.embarked_strength + self.era(u.owner) as i32 * 5);
            return s;
        }
        s.add(&d.name, if attacking && ranged { d.ranged } else { d.strength.max(if d.ranged > 0 { d.ranged * 6 / 10 } else { 0 }) });
        let flankers = if attacking && !ranged { self.adjacent_friends(u.owner, enemy_tile, u.id) } else { 0 };
        let mut ctx = self.unit_ctx(u);
        ctx.set(Flag::Attacking, attacking);
        ctx.set(Flag::Defending, !attacking);
        ctx.set(Flag::Ranged, ranged);
        ctx.set(Flag::Melee, !ranged);
        ctx.set(Flag::VsCity, vs_city);
        let enemies_around = vs.map_or(0, |v| self.adjacent_friends(v.owner, u.tile, v.id));
        ctx.set(Flag::Flanking, if attacking { flankers >= 2 } else { enemies_around >= 2 });
        // For the attacker, "rough/open/feature" describe the ground being fought over.
        if attacking {
            let rough = self.is_rough(enemy_tile);
            ctx.flags &= !(1 << Flag::Rough as u32 | 1 << Flag::Open as u32);
            let from_rough = self.is_rough(u.tile);
            let recon = d.class == "recon";
            ctx.set(Flag::Rough, if recon { from_rough } else { rough });
            ctx.set(Flag::Open, !rough);
            let owner = self.s.tile(enemy_tile).owner;
            ctx.set(Flag::FriendlyLand, owner == Some(u.owner));
            ctx.set(Flag::ForeignLand, owner.is_some_and(|o| o != u.owner));
        }
        if let Some(v) = vs {
            let vc = self.uclass(v);
            ctx.vs_class = &vc.id;
            ctx.vs_tags = &self.udef(v).tags;
            ctx.set(Flag::WoundedTarget, v.hp < 100);
        }
        let mods = self.unit_mods(u);
        for (src, m) in mods {
            if m.applies(Stat::Combat, &ctx) {
                s.add(src, m.add);
            }
        }
        if attacking && ranged {
            if let Some(w) = self.weather_at(u.tile) {
                s.add(&w.name, w.ranged);
            }
        }
        s.add("Formation", r.formation_bonus[u.formation as usize]);
        s.add("Commander", self.aura_bonus(u, attacking));
        s.add("Wounded", -((100 - u.hp) / 10 * r.hp_penalty_per_10));
        s.add("Fatigue", -(u.fatigue as i32 * r.fatigue_penalty));
        if attacking {
            if !ranged {
                s.add("Flanking", flankers.min(5) * r.flank_bonus);
                let land = self.uclass(u).domain == Domain::Land;
                let bridges = self.unit_has(u, "amphibious");
                if land && !bridges {
                    if let Some(dir) = self.s.grid.dir_to(u.tile, enemy_tile) {
                        let road = self.s.tile(u.tile).road == 1 && self.s.tile(enemy_tile).road == 1 && self.has_cap(u.owner, "builds_bridges");
                        if self.s.tile(u.tile).rivers & (1 << dir) != 0 && !road {
                            s.add("River crossing", -r.river_penalty);
                        }
                    }
                }
            }
        } else {
            let t = self.s.tile(u.tile);
            let mut terrain = if t.elev == Elevation::Hill { r.hill_defense } else { 0 };
            terrain += t.feature.map_or(0, |f| self.rs.feature(f).defense);
            s.add("Terrain", terrain);
            if !t.pillaged && t.owner.is_none_or(|o| !self.s.at_war(o, u.owner)) {
                s.add("Fort", t.improvement.map_or(0, |i| self.rs.improvement(i).defense));
            }
            if self.span(None, u.tile) == BULWARK && t.owner.is_none_or(|o| !self.s.at_war(o, u.owner)) {
                s.add("Bulwark", self.rs.src.projects.bulwark_defense);
            }
            s.add("Fortified", (u.fortified as i32 * r.fortify_per_turn).min(r.fortify_max));
            s.add("Support", self.adjacent_friends(u.owner, u.tile, u.id).min(4) * r.support_bonus);
        }
        s
    }

    pub fn city_strength(&self, c: &City) -> i32 {
        self.city_side(c).total
    }
    fn city_side(&self, c: &City) -> Side {
        let r = &self.rs.rules().city;
        let mut s = Side { total: 0, parts: vec![] };
        s.add(&c.name, r.base_strength);
        s.add("Era", self.city_era(c) * r.strength_per_era);
        if self.s.tile(c.tile).elev == Elevation::Hill {
            s.add("Hill", r.hill_strength);
        }
        let ctx = self.city_ctx(c);
        for (src, m) in self.city_mods(c) {
            if m.applies(Stat::CityStrength, &ctx) {
                s.add(src, m.add);
            }
        }
        if let Some(g) = self.garrison(c) {
            s.add("Garrison", self.udef(g).strength.max(self.udef(g).ranged) * r.garrison_share_pct / 100);
        }
        s
    }
    /// City-states and free cities have no techs of their own; they keep pace with the world.
    fn city_era(&self, c: &City) -> i32 {
        if self.s.player(c.owner).kind == PlayerKind::Major {
            return self.era(c.owner) as i32;
        }
        if self.s.player(c.owner).kind == PlayerKind::Ancient {
            return self.rs.src.techs.era.len() as i32 - 1;
        }
        let mut eras: Vec<_> = self.s.majors().map(|p| self.era(p.id)).collect();
        eras.sort_unstable();
        eras.get(eras.len() / 2).copied().unwrap_or(0) as i32
    }

    /// The visible thing at `t` that would answer an attack by `u`.
    pub fn target_at(&self, u: &Unit, t: TileId) -> Option<Target> {
        if let Some(c) = self.s.city_at(t).filter(|c| self.s.at_war(u.owner, c.owner)) {
            return Some(Target::City(c.id));
        }
        self.s
            .units_at(t)
            .filter(|v| self.s.at_war(u.owner, v.owner) && self.unit_visible_to(u.owner, v) && self.uclass(v).layer != Layer::Air)
            .min_by_key(|v| (self.uclass(v).layer != Layer::Military, v.id))
            .map(|v| Target::Unit(v.id))
    }

    pub fn can_attack(&self, u: &Unit, t: TileId) -> Res<Target> {
        let c = self.uclass(u);
        let d = self.udef(u);
        ensure!(matches!(c.layer, Layer::Military | Layer::Air), "this unit cannot attack");
        ensure!(!u.embarked, "embarked units cannot attack");
        ensure!(u.moves > 0, "no movement left this turn");
        let allowed = if self.unit_has(u, "double_attack") { 2 } else { 1 };
        ensure!(u.attacks < allowed, "already attacked this turn");
        let dist = self.s.grid.distance(u.tile, t);
        ensure!(dist > 0 && dist <= self.unit_range(u), "out of range");
        if d.ranged > 0 && c.layer != Layer::Air {
            ensure!(dist <= 1 || self.s.player(u.owner).visible.get(t), "target is not in sight");
            if c.tags.iter().any(|t| t == "setup") && !self.unit_has(u, "no_setup") {
                ensure!(u.setup, "set up first");
            }
        }
        let target = self.target_at(u, t).ok_or("nothing to attack there")?;
        if d.ranged == 0 {
            let to_water = self.is_water(t);
            let in_city = matches!(target, Target::City(_));
            match c.domain {
                Domain::Land => ensure!(!to_water || self.span(None, t) == BRIDGE, "land units cannot attack ships in melee"),
                Domain::Sea => ensure!(to_water || (in_city && self.is_coastal(t)), "ships cannot board a land unit"),
                Domain::Air => {}
            }
        }
        if let Target::City(_) = target {
            let m = self.mover(u);
            ensure!(self.may_trespass(&m, t), "that capital is still under settler protection");
        }
        Ok(target)
    }

    fn rolls(&self) -> std::ops::RangeInclusive<i32> {
        let r = &self.rs.rules().combat;
        r.roll_min..=r.roll_max
    }
    fn spread(&self, base: i32) -> Range {
        let r = &self.rs.rules().combat;
        Range { min: (base * r.roll_min / 100).max(1), avg: base, max: base * r.roll_max / 100 }
    }
    /// Per-cent of rolls that deal at least `hp`.
    fn lethal_pct(&self, base: i32, hp: i32) -> i32 {
        let n = self.rolls().count() as i32;
        self.rolls().filter(|r| (base * r / 100).max(1) >= hp).count() as i32 * 100 / n
    }

    fn withdraw_chance(&self, def: &Unit, att: &Unit, ranged: bool) -> i32 {
        if ranged || def.embarked || !self.unit_has(def, "withdraws") || self.s.city_at(def.tile).is_some() || def.fortified > 0 {
            return 0;
        }
        // Boxed-in units cannot slip away.
        if self.retreat_tile(def, att.tile).is_none() {
            return 0;
        }
        let faster = self.max_moves(def) - self.max_moves(att);
        (self.unit_stat(def, Stat::WithdrawChance).add + faster / 20).clamp(0, 80)
    }
    fn retreat_tile(&self, def: &Unit, from: TileId) -> Option<TileId> {
        let g = &self.s.grid;
        let m = self.mover(def);
        let occ = self.occupancy(None);
        g.neighbors(def.tile)
            .filter(|&n| g.distance(n, from) == 2 && !occ.units.contains_key(&n) && self.wades(n) == self.wades(def.tile))
            .find(|&n| self.entry(&m, n, &occ) == crate::path::Entry::Stop)
    }

    /// Exact odds for `u` attacking tile `t`. Never touches the RNG.
    pub fn preview_attack(&self, p: PlayerId, id: UnitId, t: TileId) -> Res<Preview> {
        let u = self.own_unit(p, id)?;
        ensure!((t as usize) < self.s.grid.len(), "off the map");
        let target = self.can_attack(u, t)?;
        Ok(self.preview(u, &target, t))
    }

    fn preview(&self, u: &Unit, target: &Target, t: TileId) -> Preview {
        let r = &self.rs.rules().combat;
        let ranged = self.udef(u).ranged > 0;
        let vs_city = matches!(target, Target::City(_));
        let (att, def, name, hp, walls, back, withdraw) = match target {
            Target::Unit(v) => {
                let v = &self.s.units[v];
                let a = self.unit_side(u, true, ranged, Some(v), t, false);
                let mut d = self.unit_side(v, false, ranged, Some(u), u.tile, false);
                if self.uclass(v).layer != Layer::Military {
                    d = Side { total: 5, parts: vec![("Unarmed".into(), 5)] };
                }
                let wd = self.withdraw_chance(v, u, ranged);
                (a, d, self.udef(v).name.clone(), v.hp, 0, !ranged, wd)
            }
            Target::City(c) => {
                let c = &self.s.cities[c];
                let a = self.unit_side(u, true, ranged, None, t, true);
                (a, self.city_side(c), c.name.clone(), c.hp, c.walls, !ranged, 0)
            }
        };
        let mut deals = base_damage(r.base_damage, att.total - def.total);
        if vs_city {
            deals = deals * (100 + self.unit_stat(u, Stat::CityDamage).pct).max(10) / 100;
        }
        let takes = if back { base_damage(r.base_damage, def.total - att.total) } else { 0 };
        // Walls soak a share of every blow until they fall.
        let to_hp = if walls > 0 {
            let siege = self.uclass(u).id == "siege" || self.uclass(u).id == "bomber";
            let pct = if siege { 100 } else if ranged { r.wall_ranged_pct } else { r.wall_melee_pct };
            deals * pct / 100
        } else {
            deals
        };
        let captures = !ranged && self.unit_has(u, "captures");
        let mut kill = if vs_city {
            if walls > 0 || !captures { 0 } else { self.lethal_pct(to_hp, hp) }
        } else {
            self.lethal_pct(to_hp, hp)
        };
        let mut death = if back { self.lethal_pct(takes, u.hp) } else { 0 };
        // Both cannot die: the stronger side is left standing.
        if att.total >= def.total {
            death = death * (100 - kill) / 100;
        } else {
            kill = kill * (100 - death) / 100;
        }
        Preview {
            attacker: self.udef(u).name.clone(),
            defender: name,
            vs_city,
            ranged,
            attack: att.total,
            defense: def.total,
            attack_parts: att.parts,
            defense_parts: def.parts,
            attacker_hp: u.hp,
            defender_hp: hp,
            defender_walls: walls,
            wall_damage: if walls > 0 { deals } else { 0 },
            deals: self.spread(to_hp),
            takes: if back { self.spread(takes) } else { Range::default() },
            kill_chance: kill * (100 - withdraw) / 100,
            death_chance: death,
            withdraw_chance: withdraw,
            captures: captures && vs_city,
        }
    }

    pub fn cmd_setup(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.unit_has(u, "setup"), "this unit does not need to set up");
        ensure!(!u.embarked, "not while embarked");
        ensure!(u.moves >= MOVE, "needs a full movement point");
        let u = self.s.units.get_mut(&id).unwrap();
        u.setup = !u.setup;
        u.moves -= MOVE;
        u.order = None;
        // Setting up with a single point left still allows the shot this turn.
        if u.setup && u.moves == 0 {
            u.moves = 1;
        }
        Ok(())
    }

    fn intercept(&mut self, id: UnitId, t: TileId) -> bool {
        let u = self.s.units[&id].clone();
        let r = self.rs.rules().combat.intercept_range;
        let hit = self
            .s
            .units
            .values()
            .filter(|x| self.s.at_war(u.owner, x.owner) && self.unit_has(x, "intercepts") && self.s.grid.distance(x.tile, t) <= r)
            .max_by_key(|x| (self.udef(x).ranged, std::cmp::Reverse(x.id)))
            .map(|x| (x.id, x.owner, x.tile, self.udef(x).name.clone(), self.udef(x).ranged));
        let Some((xid, xo, xt, name, power)) = hit else { return true };
        let evade = self.udef(&u).strength;
        let roll = self.s.rng.range(85, 115);
        let dmg = base_damage(20, power - evade) * roll / 100;
        self.grant_xp(xid, self.rs.rules().xp.defend);
        let un = self.udef(&u).name.clone();
        self.emit(Ev::new("intercept", format!("{name} intercepts a {un} for {dmg}.")).by(xo).vs(u.owner).at(xt).to(t).with("damage", dmg));
        self.hurt_unit(id, dmg, Some(xo))
    }

    /// Applies damage; returns whether the unit survived.
    pub fn hurt_unit(&mut self, id: UnitId, dmg: i32, by: Option<PlayerId>) -> bool {
        let Some(u) = self.s.units.get_mut(&id) else { return false };
        u.hp -= dmg;
        if u.hp > 0 {
            return true;
        }
        if u.reserve > 0 && by.is_none() {
            u.reserve -= 1;
            u.hp = 10;
            return true;
        }
        let (owner, tile) = (u.owner, u.tile);
        let name = self.rs.unit(&u.kind).name.clone();
        self.remove_unit(id);
        self.s.player_mut(owner).stats.losses += 1;
        let w = self.rs.rules().diplomacy.weariness_per_loss;
        self.add_weariness(owner, w);
        let mut ev = Ev::new("unit_lost", format!("{}'s {name} is destroyed.", self.pname(owner))).at(tile);
        ev = match by {
            Some(k) => {
                self.s.player_mut(k).stats.kills += 1;
                ev.by(k).vs(owner)
            }
            None => ev.by(owner),
        };
        self.emit(ev);
        // Whatever sheltered under it scatters or is lost at sea.
        self.refresh_vision(owner);
        false
    }

    pub fn add_weariness(&mut self, p: PlayerId, n: i32) {
        if self.s.player(p).kind != PlayerKind::Major {
            return;
        }
        let pct = self.player_total(p, Stat::WarWeariness, &Ctx::default()).pct;
        let max = self.rs.rules().diplomacy.weariness_max;
        let w = &mut self.s.player_mut(p).weariness;
        *w = (*w + n * (100 + pct).max(0) / 100).clamp(0, max);
    }

    pub fn cmd_attack(&mut self, p: PlayerId, id: UnitId, t: TileId) -> Res {
        ensure!((t as usize) < self.s.grid.len(), "off the map");
        let u = self.own_unit(p, id)?.clone();
        let target = self.can_attack(&u, t)?;
        let is_air = self.uclass(&u).layer == Layer::Air;
        if is_air && !self.intercept(id, t) {
            return Ok(());
        }
        let u = self.s.units[&id].clone();
        let pv = self.preview(&u, &target, t);
        let x = self.rs.rules().xp.clone();
        let (ra, rd) = {
            let r = self.rs.rules().combat.clone();
            (self.s.rng.range(r.roll_min, r.roll_max), self.s.rng.range(r.roll_min, r.roll_max))
        };
        let deals = (pv.deals.avg * ra / 100).max(1);
        let mut takes = if pv.takes.max > 0 { (pv.takes.avg * rd / 100).max(1) } else { 0 };
        {
            let stay = self.unit_has(&u, "move_after_attack") || self.unit_has(&u, "double_attack");
            let m = self.s.units.get_mut(&id).unwrap();
            m.attacks += 1;
            m.acted = true;
            m.fortified = 0;
            m.order = None;
            m.moves = if stay { (m.moves - MOVE).max(0) } else { 0 };
        }
        let aname = pv.attacker.clone();
        match target {
            Target::Unit(vid) => {
                let v = self.s.units[&vid].clone();
                if pv.withdraw_chance > 0 && self.s.rng.percent(pv.withdraw_chance) {
                    if let Some(to) = self.retreat_tile(&v, u.tile) {
                        let w = self.s.units.get_mut(&vid).unwrap();
                        w.tile = to;
                        w.order = None;
                        let ev = Ev::new("withdraw", format!("{} slips away from {aname}.", pv.defender));
                        self.emit(ev.by(v.owner).vs(p).at(t).to(to).with("unit", vid));
                        self.refresh_vision(v.owner);
                        self.refresh_vision(p);
                        return Ok(());
                    }
                }
                let kill = deals >= v.hp;
                let die = takes >= u.hp;
                if kill && die {
                    if pv.attack >= pv.defense {
                        takes = u.hp - 1;
                    } else {
                        // Defender holds on by a thread.
                        self.finish_fight(p, id, &v, &pv, (v.hp - 1).max(0), takes, t);
                        return Ok(());
                    }
                }
                self.finish_fight(p, id, &v, &pv, deals, takes, t);
                if kill && !pv.ranged && self.s.units.contains_key(&id) && self.target_at(&self.s.units[&id], t).is_none() {
                    self.advance_into(id, t);
                }
            }
            Target::City(cid) => {
                let c = &self.s.cities[&cid];
                let (owner, cname) = (c.owner, c.name.clone());
                let falls = pv.captures && c.walls == 0 && deals >= c.hp;
                let c = self.s.cities.get_mut(&cid).unwrap();
                // While walls stand they take the full blow; the city takes the share that got through.
                c.walls = (c.walls - pv.wall_damage * ra / 100).max(0);
                c.hp = (c.hp - deals).max(1);
                let left = c.hp;
                if falls && takes >= u.hp {
                    takes = u.hp - 1;
                }
                let ev = Ev::new("combat", format!("{aname} hits {cname} for {deals}."))
                    .by(p)
                    .vs(owner)
                    .at(u.tile)
                    .to(t)
                    .with("dealt", deals)
                    .with("taken", takes)
                    .with("ranged", pv.ranged)
                    .with("city", true)
                    .with("left", left);
                self.emit(ev);
                let turn = self.s.turn;
                if let Some(m) = self.s.player_mut(owner).minor.as_mut() {
                    m.attacked_by = Some((p, turn));
                }
                if self.hurt_unit(id, takes, Some(owner)) {
                    self.grant_xp(id, if pv.ranged { x.ranged } else { x.attack });
                    if falls {
                        self.capture_city(p, cid, id);
                    }
                }
            }
        }
        self.refresh_vision(p);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn finish_fight(&mut self, p: PlayerId, id: UnitId, v: &Unit, pv: &Preview, deals: i32, takes: i32, t: TileId) {
        let x = self.rs.rules().xp.clone();
        let from = self.s.units[&id].tile;
        let ev = Ev::new("combat", format!("{} hits {} for {deals}{}.", pv.attacker, pv.defender, if takes > 0 { format!(", takes {takes}") } else { String::new() }))
            .by(p)
            .vs(v.owner)
            .at(from)
            .to(t)
            .with("dealt", deals)
            .with("taken", takes)
            .with("ranged", pv.ranged)
            .with("unit", id)
            .with("victim", v.id);
        self.emit(ev);
        let turn = self.s.turn;
        if let Some(m) = self.s.player_mut(v.owner).minor.as_mut() {
            m.attacked_by = Some((p, turn));
        }
        let v_lives = self.hurt_unit(v.id, deals, Some(p));
        let u_lives = self.hurt_unit(id, takes, Some(v.owner));
        if u_lives {
            self.grant_xp(id, if pv.ranged { x.ranged } else { x.attack } + if v_lives { 0 } else { x.kill });
        }
        if v_lives {
            let w = self.s.units.get_mut(&v.id).unwrap();
            w.order = w.order.take().filter(|o| matches!(o, Order::Fortify | Order::Heal));
            self.grant_xp(v.id, if pv.ranged { x.survive_bombard } else { x.defend } + if u_lives { 0 } else { x.kill });
        }
    }

    /// The winner of a melee takes the ground if it can legally stand there.
    fn advance_into(&mut self, id: UnitId, t: TileId) {
        let u = self.s.units[&id].clone();
        let m = self.mover(&u);
        let occ = self.occupancy(None);
        if self.entry(&m, t, &occ) == crate::path::Entry::Stop && self.wades(t) == self.wades(u.tile) {
            let left = u.moves;
            let w = self.s.units.get_mut(&id).unwrap();
            w.tile = t;
            w.moves = left;
            let civilians: Vec<UnitId> = self.s.units_at(t).filter(|o| self.s.at_war(u.owner, o.owner)).map(|o| o.id).collect();
            for c in civilians {
                self.remove_unit(c);
            }
            self.emit(Ev::new("move", "Advances.").by(u.owner).at(u.tile).to(t).with("unit", id).with("path", vec![u.tile, t]));
            self.refresh_vision(u.owner);
        }
    }

    pub fn capture_city(&mut self, p: PlayerId, cid: CityId, by: UnitId) {
        let r = self.rs.rules().clone();
        let c = &self.s.cities[&cid];
        let (from, tile, name, pop, capital) = (c.owner, c.tile, c.name.clone(), c.pop, c.original_capital_of);
        let liberate = c.founder != p && c.founder != from && self.s.player(c.founder).alive && !self.s.at_war(p, c.founder);
        // Everything inside is lost, then the victor marches in.
        let inside: Vec<UnitId> = self.s.units_at(tile).filter(|u| u.owner != p).map(|u| u.id).collect();
        inside.into_iter().for_each(|u| self.remove_unit(u));
        let ancient = self.s.player(from).kind == PlayerKind::Ancient;
        self.transfer_city(cid, p);
        let c = self.s.cities.get_mut(&cid).unwrap();
        c.pop = pop.saturating_sub(r.city.capture_pop_loss).max(1);
        c.hp = r.city.hp / 2;
        if let Some(u) = self.s.units.get_mut(&by) {
            u.tile = tile;
            u.moves = 0;
            u.embarked = false;
        }
        let gold = (pop as i64 * r.combat.capture_gold_per_pop * SCALE).min(self.s.player(from).gold.max(0));
        self.s.player_mut(from).gold -= gold;
        self.s.player_mut(p).gold += gold;
        self.s.player_mut(p).stats.cities_taken += 1;
        if ancient {
            self.claim_stronghold(p, cid);
            self.check_elimination(from);
            return;
        }
        self.s.add_grievance(from, p, r.diplomacy.grievance_city_taken);
        // Taking back your own, or fighting an outlaw, is not held against anyone.
        let own = self.s.cities[&cid].founder == p;
        let shunned = self.standing(from).is_some_and(|s| s.at >= 100);
        if !own && !shunned {
            let minor = self.s.player(from).kind != PlayerKind::Major;
            self.add_infamy(p, if minor { r.diplomacy.infamy_minor } else { r.diplomacy.infamy_city });
        }
        // Bystanders who have met the victor take note.
        let watchers: Vec<_> = self.s.majors().filter(|o| o.id != p && o.id != from && o.met.contains(&p)).map(|o| o.id).collect();
        for w in watchers {
            if !self.s.at_war(w, from) {
                self.s.add_grievance(w, p, r.diplomacy.grievance_city_taken / 3);
            }
        }
        let ev = Ev::new("city_captured", format!("{} captures {name}!", self.pname(p)));
        self.emit(ev.by(p).vs(from).at(tile).known().with("capital", capital.is_some()).with("can_liberate", liberate));
        self.recompute_player(p);
        self.refresh_vision(p);
        self.check_elimination(from);
    }

    /// Hands a captured city back to whoever founded it.
    pub fn cmd_liberate(&mut self, p: PlayerId, cid: CityId) -> Res {
        let c = self.own_city(p, cid)?;
        let founder = c.founder;
        ensure!(founder != p && self.s.player(founder).alive, "nobody to return it to");
        ensure!(!self.s.at_war(p, founder), "you are at war with its founder");
        ensure!(c.occupied > 0, "only a freshly captured city can be liberated");
        let (name, tile) = (c.name.clone(), c.tile);
        self.transfer_city(cid, founder);
        self.s.cities.get_mut(&cid).unwrap().occupied = 0;
        self.s.add_grievance(founder, p, -80);
        self.add_infamy(p, -2 * self.rs.rules().diplomacy.infamy_city);
        self.s.player_mut(p).diplo_points += 1;
        if let Some(m) = self.s.player_mut(founder).minor.as_mut() {
            *m.influence.entry(p).or_default() += 100;
        }
        self.emit(Ev::new("liberated", format!("{} liberates {name}.", self.pname(p))).by(p).vs(founder).at(tile).known());
        Ok(())
    }

    pub fn city_can_strike(&self, c: &City) -> bool {
        c.walls > 0 && !c.struck
    }
    pub fn cmd_city_strike(&mut self, p: PlayerId, cid: CityId, t: TileId) -> Res {
        ensure!((t as usize) < self.s.grid.len(), "off the map");
        let c = self.own_city(p, cid)?;
        ensure!(self.city_can_strike(c), "needs standing walls, once per turn");
        ensure!(self.s.grid.distance(c.tile, t) <= self.rs.rules().city.strike_range, "out of range");
        ensure!(self.s.player(p).visible.get(t), "target is not in sight");
        let v = self
            .s
            .units_at(t)
            .filter(|v| self.s.at_war(p, v.owner) && self.unit_visible_to(p, v) && self.uclass(v).layer != Layer::Air)
            .min_by_key(|v| (self.uclass(v).layer != Layer::Military, v.id))
            .ok_or("nothing to strike there")?
            .clone();
        let strength = self.city_side(c).total;
        let probe = Unit { owner: v.owner, ..v.clone() };
        let def = self.unit_side(&probe, false, true, None, c.tile, false).total;
        let (from, name) = (c.tile, c.name.clone());
        let r = self.rs.rules().combat.clone();
        let roll = self.s.rng.range(r.roll_min, r.roll_max);
        let dmg = (base_damage(r.base_damage, strength - def) * roll / 100).max(1);
        self.s.cities.get_mut(&cid).unwrap().struck = true;
        let ev = Ev::new("combat", format!("{name} strikes {} for {dmg}.", self.udef(&v).name));
        self.emit(ev.by(p).vs(v.owner).at(from).to(t).with("dealt", dmg).with("taken", 0).with("ranged", true).with("victim", v.id));
        if self.hurt_unit(v.id, dmg, Some(p)) {
            let xp = self.rs.rules().xp.survive_bombard;
            self.grant_xp(v.id, xp);
        }
        self.refresh_vision(p);
        Ok(())
    }

    pub fn cmd_pillage(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.unit_has(u, "pillages") || self.unit_has(u, "raids"), "this unit cannot pillage");
        ensure!(u.moves > 0, "no movement left this turn");
        let t = u.tile;
        let pct = 100 + self.unit_stat(u, Stat::PillageGold).pct as i64;
        let r = self.rs.rules().clone();
        // Trade routes first: they are the juicier target.
        let route = self.s.routes.values().find(|x| self.s.at_war(p, x.owner) && x.path.contains(&t)).map(|x| (x.id, x.owner));
        let (gold, victim, what) = if let Some((rid, owner)) = route {
            self.s.routes.remove(&rid);
            (r.trade.plunder_gold, owner, "a trade route".to_string())
        } else if let Some((owner, name)) = self.wreck_work(p, t) {
            (40 + self.era(p) as i64 * 15, owner, name)
        } else {
            let ti = self.s.tile(t);
            let owner = ti.owner.filter(|&o| self.s.at_war(p, o)).ok_or("nothing to pillage here")?;
            if let (Some(i), false) = (ti.improvement, ti.pillaged) {
                let name = self.rs.improvement(i).name.clone();
                self.s.tile_mut(t).pillaged = true;
                (15 + self.era(p) as i64 * 8, owner, format!("a {name}"))
            } else if ti.road == 1 {
                self.s.tile_mut(t).road = 2;
                (3, owner, "a road".into())
            } else {
                return fail("nothing to pillage here");
            }
        };
        let gold = gold * pct / 100;
        self.s.player_mut(p).gold += gold * SCALE;
        let u = self.s.units.get_mut(&id).unwrap();
        u.moves = (u.moves - MOVE).max(0);
        u.hp = (u.hp + r.combat.pillage_heal).min(100);
        u.acted = true;
        u.order = None;
        self.grant_xp(id, r.xp.pillage);
        self.s.add_grievance(victim, p, r.diplomacy.grievance_pillage);
        self.add_weariness(victim, 1);
        self.emit(Ev::new("pillage", format!("{} pillages {what} (+{gold} Gold).", self.pname(p))).by(p).vs(victim).at(t));
        self.recompute_player(victim);
        self.recompute_player(p);
        Ok(())
    }

    // ---------- unit management ----------

    pub fn cmd_promote(&mut self, p: PlayerId, id: UnitId, promo: &str) -> Res {
        let u = self.own_unit(p, id)?;
        ensure!(self.promotion_choices(u).iter().any(|c| c.id == promo), "that promotion is not available");
        let name = self.rs.promotions[promo].name.clone();
        let tile = u.tile;
        let u = self.s.units.get_mut(&id).unwrap();
        u.promotions.push(promo.into());
        u.hp = (u.hp + 25).min(100);
        self.emit(Ev::new("promoted", format!("Promotion earned: {name}.")).by(p).at(tile).private());
        self.refresh_vision(p);
        Ok(())
    }

    pub fn upgrade_target(&self, u: &Unit) -> Option<&UnitDef> {
        let civ = &self.s.player(u.owner).civ;
        let next = self.udef(u).upgrades_to.as_ref()?;
        let d = self.rs.unit(self.rs.unit_for(civ, next));
        self.has_caps(u.owner, &d.requires).then_some(d)
    }
    pub fn upgrade_price(&self, u: &Unit, to: &UnitDef) -> i64 {
        let e = &self.rs.rules().economy;
        let diff = (to.cost - self.udef(u).cost).max(10) * self.speed().cost_pct / 100;
        let pct = self.player_total(u.owner, Stat::UpgradeCost, &Ctx::default()).pct as i64;
        (e.upgrade_base + diff * e.upgrade_gold_per_production) * (1 + u.formation as i64) * (100 + pct) / 100
    }
    pub fn cmd_upgrade(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        let to = self.upgrade_target(u).ok_or("no upgrade available")?.clone();
        ensure!(self.s.tile(u.tile).owner == Some(p), "must be in your own territory");
        ensure!(u.moves > 0, "no movement left this turn");
        if let Some(r) = &to.resource {
            let (have, used) = self.resource_ledger(p, r);
            let frees = i64::from(self.udef(u).resource.as_ref() == Some(r));
            ensure!(have > used - frees, "not enough {r}");
        }
        let price = self.upgrade_price(u, &to);
        ensure!(self.spendable(p) >= price, "costs {price} Gold");
        let x = self.rs.rules().xp.clone();
        let (tree_old, tree_new) = (self.rs.class_of(&u.kind).tree.clone(), self.rs.class_of(&to.id).tree.clone());
        let tile = u.tile;
        self.s.player_mut(p).gold -= price * SCALE;
        let u = self.s.units.get_mut(&id).unwrap();
        u.kind = to.id.clone();
        u.moves = 0;
        // XP and promotions carry over; XP past the cap becomes emergency reserves.
        let cap = xp_for_level(&x, x.upgrade_carry_levels + 1) - 1;
        if u.xp > cap {
            u.reserve = (u.reserve + ((u.xp - cap) / x.xp_per_reserve).max(1) as u8).min(x.reserve_max);
            u.xp = cap;
            u.level = u.level.min(x.upgrade_carry_levels).max(u.promotions.len() as i32 + 1);
        }
        if tree_old != tree_new {
            // Different discipline: refund the picks rather than keep dead ones.
            u.promotions.clear();
        }
        self.emit(Ev::new("upgraded", format!("Upgraded to {}.", to.name)).by(p).at(tile).private());
        self.recompute_player(p);
        Ok(())
    }

    /// Merges an adjacent or co-located unit of the same kind into a corps or army.
    pub fn cmd_merge(&mut self, p: PlayerId, id: UnitId, other: UnitId) -> Res {
        ensure!(id != other, "pick another unit");
        let (a, b) = (self.own_unit(p, id)?, self.own_unit(p, other)?);
        ensure!(a.kind == b.kind, "both units must be the same type");
        ensure!(self.uclass(a).layer == Layer::Military, "only military units form corps");
        ensure!(self.s.grid.distance(a.tile, b.tile) <= 1, "units must be adjacent");
        ensure!(a.moves > 0 && b.moves > 0, "both units need movement left");
        ensure!(b.formation == 0 && a.formation < 2, "cannot grow any larger");
        let caps = &self.rs.rules().combat.formation_cap;
        ensure!(self.has_cap(p, &caps[a.formation as usize]), "larger formations are not unlocked yet");
        let (hp, xp, promos) = (b.hp, b.xp, b.promotions.clone());
        self.remove_unit(other);
        let a = self.s.units.get_mut(&id).unwrap();
        a.formation += 1;
        a.hp = (a.hp + hp).min(200) / 2;
        a.moves = 0;
        if xp > a.xp {
            a.xp = xp;
            a.promotions = promos;
        }
        self.grant_xp(id, 1);
        Ok(())
    }

    pub fn cmd_disband(&mut self, p: PlayerId, id: UnitId) -> Res {
        let u = self.own_unit(p, id)?;
        let refund = if self.s.tile(u.tile).owner == Some(p) { self.udef(u).cost * self.rs.rules().economy.sell_unit_pct / 100 } else { 0 };
        self.s.player_mut(p).gold += refund * SCALE;
        self.remove_unit(id);
        self.recompute_player(p);
        self.refresh_vision(p);
        Ok(())
    }

    pub fn cmd_stance(&mut self, p: PlayerId, id: UnitId, order: Option<Order>) -> Res {
        self.own_unit(p, id)?;
        ensure!(!matches!(order, Some(Order::Goto { .. })), "use the move command");
        let fortify = matches!(order, Some(Order::Fortify | Order::Heal));
        ensure!(order != Some(Order::Heal) || self.s.units[&id].hp < 100, "this unit has no wounds");
        let alarmed = !self.foes_near(id, 3).is_empty();
        let u = self.s.units.get_mut(&id).unwrap();
        if fortify && u.fortified == 0 && !u.acted {
            u.fortified = 1;
        }
        u.order = order;
        u.alarmed = alarmed;
        Ok(())
    }

    // ---------- supply & healing ----------

    /// Tiles from which `p`'s units draw supply, as a flood fill out of friendly land.
    /// Roads extend it, pillaged roads and enemy presence cut it.
    pub fn supply_map(&self, p: PlayerId) -> (crate::bits::Bits, crate::bits::Bits) {
        use std::cmp::Reverse;
        let r = &self.rs.rules().supply;
        let g = &self.s.grid;
        let extra = self.player_total(p, Stat::SupplyRange, &Ctx::default()).add;
        let friends: Vec<bool> = self.s.players.iter().map(|o| o.id == p || self.has_agreement_tag(o.id, p, "open_borders")).collect();
        let friendly = |o: PlayerId| friends[o as usize];
        let depots: Vec<bool> = self.rs.src.terrain.improvement.iter().map(|x| x.tags.iter().any(|g| g == "depot")).collect();
        let mut held = crate::bits::Bits::new(g.len());
        for u in self.s.units.values().filter(|u| self.s.at_war(p, u.owner) && self.uclass(u).layer == Layer::Military) {
            held.set(u.tile);
        }
        let mut out = [crate::bits::Bits::new(g.len()), crate::bits::Bits::new(g.len())];
        for (k, sea) in [(0, false), (1, true)] {
            let range = (if sea { r.naval_range } else { r.land_range } + extra) * MOVE;
            let mut best = vec![i32::MAX; g.len()];
            let mut heap = std::collections::BinaryHeap::new();
            let mut seed = |t: TileId, c: i32| {
                if c < best[t as usize] {
                    best[t as usize] = c;
                    heap.push(Reverse((c, t)));
                }
            };
            if sea {
                self.s.cities.values().filter(|c| friendly(c.owner) && self.is_coastal(c.tile)).for_each(|c| seed(c.tile, 0));
            } else {
                for (i, t) in self.s.tiles.iter().enumerate() {
                    if t.owner.is_some_and(friendly) {
                        seed(i as TileId, 0);
                    }
                }
            }
            for u in self.s.units_of(p).filter(|u| self.unit_has(u, "depot") || (sea && self.unit_has(u, "carries_air"))) {
                seed(u.tile, (range - r.depot_range * MOVE).max(0));
            }
            for (i, t) in self.s.tiles.iter().enumerate() {
                let depot = t.improvement.is_some_and(|x| depots[x as usize]);
                if !sea && depot && !t.pillaged && t.owner.is_none_or(friendly) {
                    seed(i as TileId, (range - r.depot_range * MOVE).max(0));
                }
            }
            while let Some(Reverse((c, t))) = heap.pop() {
                if c > best[t as usize] {
                    continue;
                }
                out[k].set(t);
                for n in g.neighbors(t) {
                    let span = self.span(None, n);
                    let blocked = if sea { !self.is_water(n) && span != CANAL } else { self.wades(n) };
                    if (blocked && self.s.city_at(n).is_none()) || (self.s.tile(n).elev == Elevation::Mountain && (sea || span != TUNNEL)) {
                        continue;
                    }
                    if held.get(n) {
                        continue;
                    }
                    let paved = |x: TileId| self.s.tile(x).road == 1 || matches!(self.span(None, x), BRIDGE | TUNNEL);
                    let step = if !sea && paved(t) && paved(n) {
                        r.road_cost
                    } else if !sea && self.is_rough(n) {
                        MOVE * 3 / 2
                    } else {
                        MOVE
                    };
                    let nc = c + step;
                    if nc <= range && nc < best[n as usize] {
                        best[n as usize] = nc;
                        heap.push(Reverse((nc, n)));
                    }
                }
            }
        }
        let [a, b] = out;
        (a, b)
    }

    /// End-of-turn upkeep for one player's units: supply, fatigue, attrition, healing, XP.
    pub fn refresh_units(&mut self, p: PlayerId) {
        let (land, sea) = self.supply_map(p);
        let r = self.rs.rules().clone();
        let ids: Vec<UnitId> = self.s.units_of(p).map(|u| u.id).collect();
        let major = self.s.player(p).kind == PlayerKind::Major;
        for id in ids {
            let u = &self.s.units[&id];
            let layer = self.uclass(u).layer;
            let naval = if self.uclass(u).domain == Domain::Sea { self.sails(u.tile) } else { self.wades(u.tile) };
            let supplied = !major || layer == Layer::Air || if naval { sea.get(u.tile) } else { land.get(u.tile) };
            let harsh = !naval && self.is_harsh(u.tile) && self.s.tile(u.tile).owner != Some(p);
            let hardy = self.unit_has(u, "no_attrition");
            let resting = !u.acted;
            let in_city = self.s.city_at(u.tile).is_some_and(|c| c.owner == p);
            let owner = self.s.tile(u.tile).owner;
            let mut heal = if in_city {
                r.combat.heal_city
            } else if owner.is_some_and(|o| o == p || self.has_agreement_tag(o, p, "open_borders")) {
                r.combat.heal_friendly
            } else if owner.is_some_and(|o| self.s.at_war(p, o)) {
                r.combat.heal_enemy
            } else {
                r.combat.heal_neutral
            };
            heal += self.unit_stat(u, Stat::Heal).add;
            let near = |tag: &str, d: i32| {
                self.s.units_of(p).any(|m| m.id != id && self.unit_has(m, tag) && self.s.grid.distance(m.tile, u.tile) <= d)
            };
            if near("heals", 1) {
                heal += 15;
            }
            if near("aura_heal", r.combat.aura_radius) {
                heal += 5;
            }
            let in_garrison = in_city && layer == Layer::Military;
            let level = u.level;
            let max_fatigue = r.combat.fatigue_max;
            let u = self.s.units.get_mut(&id).unwrap();
            u.supplied = supplied;
            if supplied || hardy {
                u.fatigue = u.fatigue.saturating_sub(r.supply.fatigue_recover);
            } else if layer != Layer::Civilian {
                u.fatigue = (u.fatigue + 1).min(max_fatigue);
            }
            let mut dmg = 0;
            if !supplied && !hardy && layer != Layer::Civilian {
                if harsh {
                    dmg += r.supply.attrition_harsh;
                }
                if u.fatigue >= max_fatigue {
                    dmg += r.supply.attrition_exhausted;
                }
            } else if resting && (supplied || hardy) && u.hp < 100 {
                u.hp = (u.hp + heal).min(100);
            }
            if resting && matches!(u.order, Some(Order::Fortify | Order::Heal)) {
                u.fortified = (u.fortified + 1).min(3);
            }
            if in_garrison && major && level <= r.xp.garrison_max_level && self.s.turn % 3 == 0 {
                self.grant_xp(id, r.xp.garrison_per_turn);
            }
            if dmg > 0 && !self.hurt_unit(id, dmg, None) {
                continue;
            }
            let u = &self.s.units[&id];
            let moves = self.max_moves(u);
            let u = self.s.units.get_mut(&id).unwrap();
            u.moves = moves;
            u.attacks = 0;
            u.acted = false;
            // Whoever rests is woken when there is something to know.
            let (fit, name) = (u.order == Some(Order::Heal) && u.hp >= 100, u.kind.clone());
            let sleeps = matches!(u.order, Some(Order::Heal | Order::Sleep));
            if fit {
                u.order = None;
                let tile = u.tile;
                let text = format!("{} is fit to fight again.", self.rs.unit(&name).name);
                self.emit(Ev::new("healed", text).by(p).at(tile).with("unit", id).private());
            } else if sleeps {
                let near = !self.foes_near(id, 3).is_empty();
                let u = self.s.units.get_mut(&id).unwrap();
                if near && !std::mem::replace(&mut u.alarmed, near) {
                    self.halt(id);
                } else {
                    u.alarmed = near;
                }
            }
        }
    }
}
