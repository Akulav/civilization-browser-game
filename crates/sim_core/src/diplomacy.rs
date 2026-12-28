//! War, peace, treaties, deals, grievances and the World Congress.

use crate::ensure;
use crate::game::*;
use crate::modifiers::{Ctx, Stat};
use crate::ruleset::*;
use crate::state::*;
use std::collections::BTreeSet;

impl Game {
    fn major_pair(&self, a: PlayerId, b: PlayerId) -> Res {
        ensure!(a != b && (b as usize) < self.s.players.len(), "invalid player");
        ensure!(self.s.player(b).alive, "that player is gone");
        ensure!(self.s.player(b).kind == PlayerKind::Major, "only possible with major civilisations");
        ensure!(self.s.player(a).met.contains(&b), "you have not met them");
        Ok(())
    }

    // ---------- war ----------

    pub fn casus_belli_ok(&self, p: PlayerId, t: PlayerId, cb: &CasusBelliDef) -> bool {
        if cb.requires.as_ref().is_some_and(|c| !self.has_cap(p, c)) {
            return false;
        }
        let (a, b) = (self.s.player(p), self.s.player(t));
        match cb.test {
            CbTest::Always => true,
            CbTest::Grievance => self.s.grievance(p, t) >= 20,
            CbTest::Reconquest => self.s.cities_of(t).any(|c| c.founder == p),
            CbTest::ProtectMinor => self.s.players.iter().filter_map(|m| m.minor.as_ref()).any(|m| {
                m.suzerain == Some(p) && m.attacked_by.is_some_and(|(w, turn)| w == t && self.s.turn <= turn + 10)
            }),
            CbTest::IdeologyClash => a.ideology.is_some() && b.ideology.is_some() && a.ideology != b.ideology,
            CbTest::HolyWar => a.religion.is_some() && b.religion.is_some() && a.religion != b.religion,
            CbTest::RetaliateSpy => a.spy_offences.get(&t).is_some_and(|&u| u > self.s.turn),
            CbTest::Denounced => {
                let r = &self.rs.rules().diplomacy;
                self.s.accused(p, t).is_some_and(|d| self.s.turn >= d + r.denounce_from && self.s.turn <= d + r.denounce_until)
            }
            CbTest::Liberation => self.s.cities_of(t).any(|c| c.founder != t && c.founder != p && self.knows_city(p, c) && a.met.contains(&c.founder) && self.s.player(c.founder).kind != PlayerKind::Free && !self.s.at_war(p, c.founder)),
            CbTest::Infamy => b.infamy as i64 >= cb.amount,
            CbTest::Leader => self.victory_progress(t).iter().any(|(_, v)| v.percent >= cb.amount && v.detail.contains('/')),
            CbTest::Honour => self.s.majors().any(|o| o.id != p && o.id != t && self.has_agreement_tag(p, o.id, "defensive") && self.s.relation(o.id, t).and_then(|r| r.war.as_ref()).is_some_and(|w| w.aggressor == t)),
            CbTest::Vassal => a.overlord == Some(t),
        }
    }

    pub fn can_declare_war(&self, p: PlayerId, t: PlayerId) -> Res {
        ensure!(p != t && (t as usize) < self.s.players.len(), "invalid player");
        let tp = self.s.player(t);
        ensure!(tp.alive && tp.kind != PlayerKind::Free, "invalid target");
        ensure!(self.s.player(p).met.contains(&t), "you have not met them");
        ensure!(!self.s.allied(p, t), "they are on your team");
        ensure!(!self.s.at_war(p, t), "already at war");
        let r = &self.rs.rules().diplomacy;
        ensure!(self.s.turn >= r.peace_until_turn, "no wars before turn {}", r.peace_until_turn);
        ensure!(!self.has_agreement_tag(p, t, "truce"), "a truce is in force");
        let lord = self.s.player(p).overlord;
        ensure!(lord.is_none() || lord == Some(t), "vassals cannot start their own wars");
        ensure!(tp.overlord != Some(p), "they are your vassal");
        if let Some(m) = &tp.minor {
            ensure!(m.suzerain != Some(p), "you are their suzerain");
        }
        Ok(())
    }

    pub fn cmd_declare_war(&mut self, p: PlayerId, t: PlayerId, cb: &str) -> Res {
        self.can_declare_war(p, t)?;
        let cb = self.rs.src.diplomacy.casus_belli.iter().find(|c| c.id == cb).ok_or("unknown casus belli")?.clone();
        ensure!(self.casus_belli_ok(p, t, &cb), "you do not have that casus belli");
        let r = self.rs.rules().diplomacy.clone();
        if self.s.player(p).overlord == Some(t) {
            self.s.player_mut(p).overlord = None;
        }
        // Tearing up a pact to attack a friend is worse than plain war.
        if self.has_agreement_tag(p, t, "defensive") {
            self.s.add_grievance(t, p, r.grievance_break_treaty);
        }
        let grievance = self.player_total(p, Stat::Grievance, &Ctx::default()).pct;
        let silent = self.s.player(t).kind == PlayerKind::Ancient;
        let hit = if silent { 0 } else { r.grievance_war } * cb.grievance_pct / 100 * (100 + grievance) / 100;
        self.s.add_grievance(t, p, hit);
        let watchers: Vec<_> = self.s.majors().filter(|o| ![p, t].contains(&o.id) && o.met.contains(&p) && o.met.contains(&t)).map(|o| o.id).collect();
        for w in watchers {
            self.s.add_grievance(w, p, hit / 3);
        }
        self.add_weariness(p, r.weariness_per_loss * cb.weariness_pct / 25);
        if !silent {
            // Attacking a city-state is noticed less than attacking an empire, but it is noticed.
            let minor = self.s.player(t).kind == PlayerKind::Minor;
            self.add_infamy(p, if minor { cb.infamy / 2 } else { cb.infamy });
        }

        if silent {
            let tile = self.s.cities_of(t).next().map_or(0, |c| c.tile);
            let text = format!("{} raises arms against the unknown fortress. Lights come on behind its walls.", self.pname(p));
            self.emit(Ev::new("stronghold_wakes", text).by(p).vs(t).at(tile).known());
        } else {
            let text = format!("{} declares war on {} ({}).", self.pname(p), self.pname(t), cb.name);
            self.emit(Ev::new("war", text).by(p).vs(t).known().with("cb", cb.id.as_str()));
        }
        self.start_war(p, t, &cb.id);

        // Pacts, vassals and client city-states are drawn in.
        let side = |g: &Game, x: PlayerId, foe: PlayerId| -> Vec<PlayerId> {
            g.s.players
                .iter()
                .filter(|o| o.alive && o.id != x && o.id != foe && !g.s.at_war(o.id, foe))
                .filter(|o| o.overlord == Some(x) || g.s.player(x).overlord == Some(o.id) || o.minor.as_ref().is_some_and(|m| m.suzerain == Some(x)))
                .map(|o| o.id)
                .collect()
        };
        let mut defenders: BTreeSet<PlayerId> = side(self, t, p).into_iter().collect();
        defenders.extend(self.s.majors().filter(|o| o.id != p && self.has_agreement_tag(o.id, t, "defensive")).map(|o| o.id));
        for d in defenders {
            if d != p && !self.s.at_war(d, p) {
                let text = format!("{} honours its bond and joins the war against {}.", self.pname(d), self.pname(p));
                self.emit(Ev::new("war", text).by(d).vs(p).known());
                self.start_war(p, d, "surprise");
            }
        }
        for a in side(self, p, t) {
            if !self.s.at_war(a, t) {
                self.start_war(a, t, "surprise");
            }
        }
        // A team goes to war as one: everyone on this side against everyone on that side.
        for a in self.s.side(p) {
            for b in self.s.side(t) {
                if !self.s.at_war(a, b) {
                    let text = format!("{} stands with {} against {}.", self.pname(a), self.pname(p), self.pname(b));
                    self.emit(Ev::new("war", text).by(a).vs(b).known().with("joined", true));
                    self.start_war(a, b, "surprise");
                }
            }
        }
        Ok(())
    }

    fn start_war(&mut self, p: PlayerId, t: PlayerId, cb: &str) {
        let turn = self.s.turn;
        let rel = self.s.relation_mut(p, t);
        rel.war = Some(War { since: turn, aggressor: p, casus_belli: cb.into() });
        rel.agreements.clear();
        self.s.player_mut(p).met.insert(t);
        self.s.player_mut(t).met.insert(p);
        let pair = |a: PlayerId, b: PlayerId| (a == p && b == t) || (a == t && b == p);
        self.s.obligations.retain(|o| !pair(o.from, o.to));
        let gone: Vec<u32> = self.s.deals.values().filter(|d| pair(d.from, d.to)).map(|d| d.id).collect();
        for d in gone {
            self.drop_deal(d);
        }
        let owner_of = |s: &GameState, c: CityId| s.cities.get(&c).map(|c| c.owner);
        let cut: Vec<u32> = self.s.routes.values().filter(|r| owner_of(&self.s, r.to).is_some_and(|o| pair(r.owner, o))).map(|r| r.id).collect();
        for id in cut {
            self.end_route(id, true);
        }
        // Strict anti-double-move: no military order may be given by either side for the rest
        // of this turn, and the side that was attacked opens the sequential turn that follows.
        if self.rs.rules().turns.war_lock_on_declare {
            for x in [p, t] {
                if self.s.player(x).kind == PlayerKind::Major {
                    self.s.player_mut(x).military_locked = true;
                }
            }
        }
        let first = self.rs.rules().turns.war_first_mover.clone();
        let (early, late) = if first == "defender" { (t, p) } else { (p, t) };
        let order = &mut self.s.war_order;
        if !order.contains(&early) {
            order.insert(0, early);
        }
        order.retain(|&x| x != late);
        order.push(late);
        for x in [p, t] {
            self.refresh_vision(x);
        }
    }

    /// Peace binds whole teams, exactly as war does.
    pub fn make_peace(&mut self, a: PlayerId, b: PlayerId) {
        for x in self.s.side(a) {
            for y in self.s.side(b) {
                if (x, y) != (a, b) {
                    self.end_war(x, y);
                }
            }
        }
        self.end_war(a, b);
    }
    fn end_war(&mut self, a: PlayerId, b: PlayerId) {
        let until = self.s.turn + self.rs.rules().diplomacy.truce_turns;
        let rel = self.s.relation_mut(a, b);
        if rel.war.take().is_none() {
            return;
        }
        rel.agreements.insert("truce".into(), until);
        let text = format!("{} and {} make peace.", self.pname(a), self.pname(b));
        self.emit(Ev::new("peace", text).by(a).vs(b).known());
        // Client city-states stand down with their patron.
        let clients: Vec<(PlayerId, PlayerId)> = self
            .s
            .players
            .iter()
            .filter_map(|m| Some((m.id, m.minor.as_ref()?.suzerain?)))
            .filter_map(|(m, s)| if s == a { Some((m, b)) } else if s == b { Some((m, a)) } else { None })
            .collect();
        for (m, foe) in clients {
            if self.s.at_war(m, foe) {
                self.s.relation_mut(m, foe).war = None;
            }
        }
        self.expel_trespassers();
    }

    /// Relocates units standing where they are no longer allowed (peace, closed borders,
    /// borders that grew around them).
    pub fn expel_trespassers(&mut self) {
        let ids: Vec<UnitId> = self.s.units.keys().copied().collect();
        for id in ids {
            let u = &self.s.units[&id];
            let m = self.mover(u);
            if m.domain == Domain::Air || self.may_trespass(&m, u.tile) {
                continue;
            }
            let (from, owner) = (u.tile, u.owner);
            let occ = self.occupancy(None);
            let water = self.is_water(from);
            let spot = (1..=9).find_map(|r| {
                self.s.grid.range(from, r).into_iter().filter(|&t| self.s.grid.distance(from, t) == r && self.is_water(t) == water).find(|&t| {
                    self.entry(&m, t, &occ) == crate::path::Entry::Stop && !occ.units.contains_key(&t)
                })
            });
            if let Some(t) = spot {
                let u = self.s.units.get_mut(&id).unwrap();
                u.tile = t;
                u.order = None;
                u.fortified = 0;
                self.emit(Ev::new("move", "Escorted out of closed territory.").by(owner).at(from).to(t).with("unit", id).private());
                self.refresh_vision(owner);
            }
        }
    }

    pub fn cmd_denounce(&mut self, p: PlayerId, t: PlayerId) -> Res {
        self.major_pair(p, t)?;
        let turn = self.s.turn;
        let rel = self.s.relation_mut(p, t);
        ensure!(rel.accused[usize::from(p > t)] == 0 || rel.accused[usize::from(p > t)] + 20 < turn, "already denounced recently");
        rel.denounced = Some(turn);
        rel.accused[usize::from(p > t)] = turn;
        self.s.add_grievance(p, t, 10);
        self.s.add_grievance(t, p, 10);
        self.emit(Ev::new("denounce", format!("{} denounces {}.", self.pname(p), self.pname(t))).by(p).vs(t).known());
        Ok(())
    }

    pub fn cmd_cancel_agreement(&mut self, p: PlayerId, t: PlayerId, id: &str) -> Res {
        self.major_pair(p, t)?;
        let def = self.rs.agreement(id).ok_or("unknown agreement")?;
        ensure!(!def.tags.iter().any(|x| x == "truce" || x == "dmz" || x == "vassal"), "this cannot be cancelled");
        let harsh = def.tags.iter().any(|x| x == "defensive");
        let name = def.name.clone();
        ensure!(self.s.relation_mut(p, t).agreements.remove(id).is_some(), "no such agreement");
        if harsh {
            let g = self.rs.rules().diplomacy.grievance_break_treaty / 2;
            self.s.add_grievance(t, p, g);
        }
        self.emit(Ev::new("treaty_end", format!("{} ends the {name}.", self.pname(p))).by(p).vs(t).private());
        self.expel_trespassers();
        self.refresh_vision(p);
        self.refresh_vision(t);
        Ok(())
    }

    // ---------- deals ----------

    /// Gold a side must have on hand: explicit gold plus shared agreement costs.
    fn deal_gold(&self, d: &Deal, p: PlayerId) -> i64 {
        let mine = if d.from == p { &d.give } else { &d.take };
        let gold: i64 = mine.iter().map(|i| if let DealItem::Gold { amount } = i { *amount } else { 0 }).sum();
        let fees: i64 = d
            .give
            .iter()
            .chain(&d.take)
            .filter_map(|i| if let DealItem::Agreement { id } = i { self.rs.agreement(id) } else { None })
            .map(|a| a.gold_cost)
            .sum();
        gold + fees
    }

    fn check_side(&self, items: &[DealItem], giver: PlayerId, taker: PlayerId, peace: bool) -> Res {
        let r = &self.rs.rules().diplomacy;
        let mut seen = BTreeSet::new();
        for i in items {
            ensure!(seen.insert(serde_json::to_string(i).unwrap()), "the same item appears twice");
            match i {
                DealItem::Gold { amount } => ensure!((1..=1_000_000).contains(amount), "invalid amount"),
                DealItem::GoldPerTurn { amount } => {
                    ensure!((1..=100_000).contains(amount), "invalid amount");
                    let inc = self.s.player(giver).income.gold / SCALE;
                    ensure!(*amount <= inc.max(0), "{} cannot sustain {amount} Gold per turn", self.pname(giver));
                }
                DealItem::Resource { id, amount } => {
                    ensure!((1..=100).contains(amount), "invalid amount");
                    let (have, used) = self.resource_ledger(giver, id);
                    ensure!(have - used >= *amount, "{} has no spare {id}", self.pname(giver));
                }
                DealItem::City { id } => {
                    let c = self.s.cities.get(id).filter(|c| c.owner == giver).ok_or("that city is not theirs to give")?;
                    ensure!(self.s.player(giver).capital != Some(c.id), "capitals cannot be traded");
                }
                DealItem::Peace => {
                    let rel = self.s.relation(giver, taker).and_then(|r| r.war.as_ref()).ok_or("you are not at war")?;
                    ensure!(self.s.turn >= rel.since + r.min_war_turns, "wars last at least {} turns", r.min_war_turns);
                }
                DealItem::Agreement { id } => {
                    let a = self.rs.agreement(id).ok_or("unknown agreement")?;
                    ensure!(id != "truce", "truces come with peace");
                    if let Some(c) = &a.requires {
                        ensure!(self.has_cap(giver, c) && self.has_cap(taker, c), "both sides need to unlock {}", a.name);
                    }
                    ensure!(!self.s.relation(giver, taker).is_some_and(|r| r.agreements.contains_key(id)), "{} is already in force", a.name);
                    ensure!(!a.peace_only || peace || !self.s.at_war(giver, taker), "not while at war");
                    if let Some(max) = a.max_grievance {
                        let g = self.s.grievance(giver, taker).max(self.s.grievance(taker, giver));
                        ensure!(g <= max, "too many grievances for {}", a.name);
                    }
                    if a.tags.iter().any(|t| t == "vassal") {
                        ensure!(self.s.player(giver).overlord.is_none() && self.s.player(taker).overlord.is_none(), "vassals cannot do that");
                    }
                }
            }
        }
        Ok(())
    }

    pub fn check_deal(&self, d: &Deal) -> Res {
        self.major_pair(d.from, d.to)?;
        ensure!(!d.give.is_empty() || !d.take.is_empty(), "the deal is empty");
        ensure!(d.give.len() + d.take.len() <= 16, "the deal is too complicated");
        let peace = d.give.iter().chain(&d.take).any(|i| *i == DealItem::Peace);
        ensure!(peace || !self.s.at_war(d.from, d.to), "you are at war: offer peace first");
        self.check_side(&d.give, d.from, d.to, peace)?;
        self.check_side(&d.take, d.to, d.from, peace)?;
        for p in [d.from, d.to] {
            let need = self.deal_gold(d, p);
            ensure!(need <= self.spendable(p), "{} cannot afford this", self.pname(p));
        }
        Ok(())
    }

    pub fn cmd_propose(&mut self, p: PlayerId, to: PlayerId, give: Vec<DealItem>, take: Vec<DealItem>) -> Res {
        let d = Deal { id: 0, from: p, to, give, take, accepted: false, created: self.s.turn };
        self.check_deal(&d)?;
        // One open offer per direction keeps the inbox sane.
        self.s.deals.retain(|_, x| x.accepted || !(x.from == p && x.to == to));
        let id = self.s.new_id();
        self.s.deals.insert(id, Deal { id, ..d });
        self.emit(Ev::new("deal_offer", format!("{} proposes a deal.", self.pname(p))).by(p).vs(to).private().with("deal", id));
        Ok(())
    }

    pub fn cmd_respond(&mut self, p: PlayerId, id: u32, accept: bool) -> Res {
        let d = self.s.deals.get(&id).filter(|d| !d.accepted && (d.to == p || (d.from == p && !accept))).ok_or("no such offer")?.clone();
        if !accept {
            self.s.deals.remove(&id);
            self.emit(Ev::new("deal_declined", format!("{} declines the deal.", self.pname(p))).by(p).vs(if d.from == p { d.to } else { d.from }).private());
            return Ok(());
        }
        self.check_deal(&d)?;
        // Reserve now; Phase 1 settles. Nothing promised here can be spent twice.
        for x in [d.from, d.to] {
            let g = self.deal_gold(&d, x) * SCALE;
            self.s.player_mut(x).reserved_gold += g;
        }
        self.s.deals.get_mut(&id).unwrap().accepted = true;
        self.emit(Ev::new("deal_accepted", format!("{} accepts. The deal settles at the end of the turn.", self.pname(p))).by(p).vs(d.from).private());
        Ok(())
    }

    fn drop_deal(&mut self, id: u32) {
        if let Some(d) = self.s.deals.remove(&id) {
            if d.accepted {
                for x in [d.from, d.to] {
                    let g = self.deal_gold(&d, x) * SCALE;
                    self.s.player_mut(x).reserved_gold -= g;
                }
            }
        }
    }

    /// Phase 1: settle accepted deals in id order, expire stale offers and agreements.
    pub fn settle_diplomacy(&mut self) {
        let turn = self.s.turn;
        let r = self.rs.rules().diplomacy.clone();
        let ids: Vec<u32> = self.s.deals.keys().copied().collect();
        for id in ids {
            let d = self.s.deals[&id].clone();
            if !d.accepted {
                if turn >= d.created + r.proposal_expires {
                    self.drop_deal(id);
                }
                continue;
            }
            self.drop_deal(id);
            // An earlier settlement this phase may have pulled the rug out (city changed hands...).
            if let Err(e) = self.check_deal(&d) {
                self.emit(Ev::new("deal_failed", format!("A deal fell through: {e}.")).by(d.from).vs(d.to).private());
                continue;
            }
            for x in [d.from, d.to] {
                let fees = self.deal_gold(&d, x) - if x == d.from { gold_in(&d.give) } else { gold_in(&d.take) };
                self.s.player_mut(x).gold -= fees * SCALE;
            }
            // Peace first so everything else transfers between parties at peace.
            if d.give.iter().chain(&d.take).any(|i| *i == DealItem::Peace) {
                self.make_peace(d.from, d.to);
            }
            for (items, a, b) in [(&d.give, d.from, d.to), (&d.take, d.to, d.from)] {
                for i in items {
                    self.transfer_item(i, a, b);
                }
            }
            self.emit(Ev::new("deal_settled", format!("The deal between {} and {} takes effect.", self.pname(d.from), self.pname(d.to))).by(d.from).vs(d.to).private());
        }
        self.s.obligations.retain(|o| o.until > turn);
        let mut ended = vec![];
        for (k, rel) in &mut self.s.relations {
            let (a, b) = ((k >> 8) as PlayerId, (k & 255) as PlayerId);
            rel.agreements.retain(|id, until| {
                let keep = *until > turn;
                if !keep {
                    ended.push((a, b, id.clone()));
                }
                keep
            });
            for g in &mut rel.grievances {
                *g = (*g - r.grievance_decay).max(0);
            }
        }
        for (a, b, id) in ended {
            let name = self.rs.agreement(&id).map_or(id, |a| a.name.clone());
            self.emit(Ev::new("treaty_end", format!("{name} with {} has expired.", self.pname(b))).by(a).vs(b).private());
        }
        self.expel_trespassers();
        self.congress_step();
        for p in 0..self.s.players.len() as PlayerId {
            self.recompute_player(p);
        }
    }

    fn transfer_item(&mut self, i: &DealItem, a: PlayerId, b: PlayerId) {
        let until = self.s.turn + self.rs.rules().diplomacy.deal_turns;
        match i {
            DealItem::Gold { amount } => {
                self.s.player_mut(a).gold -= amount * SCALE;
                self.s.player_mut(b).gold += amount * SCALE;
            }
            DealItem::GoldPerTurn { .. } | DealItem::Resource { .. } => {
                self.s.obligations.push(Obligation { from: a, to: b, item: i.clone(), until });
            }
            DealItem::City { id } => {
                self.transfer_city(*id, b);
                self.s.cities.get_mut(id).unwrap().occupied = 0;
            }
            DealItem::Peace => {}
            DealItem::Agreement { id } => {
                let def = self.rs.agreement(id).unwrap().clone();
                let end = if def.duration == 0 { u32::MAX } else { self.s.turn + def.duration };
                self.s.relation_mut(a, b).agreements.insert(id.clone(), end);
                if def.tags.iter().any(|t| t == "vassal") {
                    self.s.player_mut(a).overlord = Some(b);
                    self.emit(Ev::new("vassal", format!("{} becomes a vassal of {}.", self.pname(a), self.pname(b))).by(b).vs(a).known());
                    let wars: Vec<_> = self.s.enemies_of(a).filter(|&e| self.s.player(e).kind == PlayerKind::Major && !self.s.at_war(b, e)).collect();
                    wars.into_iter().for_each(|e| self.make_peace(a, e));
                }
                self.refresh_vision(a);
                self.refresh_vision(b);
            }
        }
    }

    // ---------- city-state influence ----------

    pub fn cmd_envoy(&mut self, p: PlayerId, minor: PlayerId) -> Res {
        ensure!((minor as usize) < self.s.players.len(), "invalid player");
        let m = self.s.player(minor);
        ensure!(m.alive && m.minor.is_some(), "not a city-state");
        ensure!(self.s.player(p).met.contains(&minor), "you have not met them");
        ensure!(!self.s.at_war(p, minor), "you are at war with them");
        let r = &self.rs.src.minors;
        let (cost, gain) = (r.envoy_cost * SCALE, r.envoy_influence);
        ensure!(self.s.player(p).influence >= cost, "costs {} Influence", r.envoy_cost);
        let gain = gain * (100 + self.player_total(p, Stat::EnvoyInfluence, &Ctx::default()).pct) / 100;
        self.s.player_mut(p).influence -= cost;
        *self.s.player_mut(minor).minor.as_mut().unwrap().influence.entry(p).or_default() += gain;
        let name = self.pname(minor);
        self.emit(Ev::new("envoy", format!("Envoys sent to {name} (+{gain}).")).by(p).private());
        self.update_suzerain(minor);
        Ok(())
    }

    pub fn update_suzerain(&mut self, minor: PlayerId) {
        let need = self.rs.src.minors.suzerain_threshold;
        let Some(m) = self.s.player(minor).minor.clone() else { return };
        let mut ranked: Vec<(i32, PlayerId)> = m.influence.iter().filter(|(p, _)| self.s.player(**p).alive).map(|(p, v)| (*v, *p)).collect();
        ranked.sort_by_key(|&(v, p)| (std::cmp::Reverse(v), p));
        let mut best = ranked.first().filter(|(v, _)| *v >= need).map(|x| x.1);
        // The incumbent stays until someone clearly passes them.
        if let (Some(old), Some(&(top, _))) = (m.suzerain, ranked.first()) {
            let theirs = ranked.iter().find(|x| x.1 == old).map_or(i32::MIN / 2, |x| x.0);
            if theirs >= need && top < theirs + self.rs.src.minors.suzerain_margin.max(1) {
                best = Some(old);
            }
        }
        if best == m.suzerain {
            return;
        }
        self.s.player_mut(minor).minor.as_mut().unwrap().suzerain = best;
        let name = self.pname(minor);
        match best {
            Some(p) => self.emit(Ev::new("suzerain", format!("{} is now suzerain of {name}.", self.pname(p))).by(p).vs(minor).known()),
            None => self.emit(Ev::new("suzerain", format!("{name} answers to no one.")).by(minor).known()),
        }
        for p in [best, m.suzerain].into_iter().flatten() {
            self.recompute_player(p);
            self.refresh_vision(p);
        }
    }

    // ---------- World Congress ----------

    pub fn vote_price(&self, votes: i64) -> i64 {
        self.rs.rules().congress.vote_cost * votes * (votes + 1) / 2
    }

    pub fn cmd_vote(&mut self, p: PlayerId, support: bool, target: Option<PlayerId>, votes: i64) -> Res {
        ensure!((0..=20).contains(&votes), "between 0 and 20 extra votes");
        let price = self.vote_price(votes) * SCALE;
        let s = self.s.congress.session.as_ref().ok_or("the Congress is not in session")?;
        ensure!(!s.votes.contains_key(&p), "you have already voted");
        let def = self.rs.src.diplomacy.resolution.iter().find(|r| r.id == s.resolution).unwrap();
        if def.targets_player && support {
            ensure!(target.is_some_and(|t| s.target_options.contains(&t)), "choose a civilisation");
        }
        ensure!(self.s.player(p).influence >= price, "costs {} Influence", price / SCALE);
        let free = 1 + self.player_total(p, Stat::CongressVotes, &Ctx::default()).add as i64;
        self.s.player_mut(p).influence -= price;
        self.s.congress.session.as_mut().unwrap().votes.insert(p, (support, target, votes + free));
        Ok(())
    }

    fn congress_step(&mut self) {
        let r = self.rs.rules().congress.clone();
        let turn = self.s.turn;
        if let Some(s) = self.s.congress.session.clone() {
            if turn < s.closes {
                return;
            }
            self.s.congress.session = None;
            self.s.congress.next = turn + r.interval;
            self.close_session(s, &r);
            return;
        }
        let majors: Vec<PlayerId> = self.s.majors().map(|p| p.id).collect();
        if turn < self.s.congress.next || majors.len() < 2 || !majors.iter().any(|&p| self.has_cap(p, &r.cap)) {
            return;
        }
        let pool = &self.rs.src.diplomacy.resolution;
        let last = self.s.congress.history.last().map(|h| h.1.clone());
        let opts: Vec<Id> = pool.iter().map(|x| x.id.clone()).filter(|i| Some(i) != last.as_ref()).collect();
        let Some(res) = self.s.rng.pick(&opts).cloned() else { return };
        let name = pool.iter().find(|x| x.id == res).unwrap().name.clone();
        self.s.congress.session = Some(Session { resolution: res, target_options: majors, closes: turn + 5, votes: Default::default() });
        self.emit(Ev::new("congress", format!("The World Congress convenes: {name}.")).everyone());
    }

    fn close_session(&mut self, s: Session, r: &CongressRules) {
        let def = self.rs.src.diplomacy.resolution.iter().find(|x| x.id == s.resolution).unwrap().clone();
        let tally = |yes: bool| s.votes.values().filter(|v| v.0 == yes).map(|v| v.2).sum::<i64>();
        let passed = tally(true) > tally(false);
        let mut target = None;
        if def.targets_player && passed {
            target = s
                .target_options
                .iter()
                .copied()
                .filter(|&t| self.s.player(t).alive)
                .max_by_key(|&t| (s.votes.values().filter(|v| v.0 && v.1 == Some(t)).map(|v| v.2).sum::<i64>(), std::cmp::Reverse(t)));
        }
        // The most invested voter on the winning side earns the prestige.
        let star = s.votes.iter().filter(|(_, v)| v.0 == passed && v.2 > 1).max_by_key(|(p, v)| (v.2, std::cmp::Reverse(**p))).map(|x| *x.0);
        if let Some(p) = star {
            self.s.player_mut(p).diplo_points += r.points_for_winning;
        }
        for m in self.s.players.clone().iter().filter(|m| m.alive) {
            if let Some(sz) = m.minor.as_ref().and_then(|m| m.suzerain) {
                self.s.player_mut(sz).diplo_points += r.points_for_suzerain;
            }
        }
        if passed {
            let until = self.s.turn + r.duration;
            let majors: Vec<PlayerId> = self.s.majors().map(|p| p.id).collect();
            let total: usize = majors.iter().map(|&p| self.tech_count(p, TreeKind::Tech)).sum();
            let who: Vec<PlayerId> = match def.effect {
                ResolutionEffect::Modifiers => majors.clone(),
                ResolutionEffect::CatchUp => majors.iter().copied().filter(|&p| self.tech_count(p, TreeKind::Tech) * majors.len() < total).collect(),
                ResolutionEffect::Sanction => target.into_iter().collect(),
                ResolutionEffect::DiplomaticPoints => {
                    if let Some(t) = target {
                        self.s.player_mut(t).diplo_points += 4;
                    }
                    vec![]
                }
            };
            for p in who {
                self.s.player_mut(p).timed.push(TimedMods { source: def.name.clone(), until, mods: def.modifiers.clone() });
            }
        }
        let suffix = target.map_or(String::new(), |t| format!(" ({})", self.pname(t)));
        let text = format!("{}{suffix} {}.", def.name, if passed { "passes" } else { "is rejected" });
        self.s.congress.history.push((self.s.turn, def.id.clone(), passed, target));
        self.emit(Ev::new("congress", text).everyone().with("passed", passed));
    }

    // ---------- elimination ----------

    pub fn check_elimination(&mut self, p: PlayerId) {
        let pl = self.s.player(p);
        if !pl.alive || pl.kind == PlayerKind::Free || self.s.cities_of(p).next().is_some() {
            return;
        }
        if pl.kind == PlayerKind::Major && self.s.units_of(p).any(|u| self.unit_has(u, "founds_city")) {
            return;
        }
        if self.s.player(p).kind != PlayerKind::Ancient {
            self.emit(Ev::new("eliminated", format!("{} has fallen.", self.pname(p))).by(p).everyone());
        }
        let ids: Vec<UnitId> = self.s.units_of(p).map(|u| u.id).collect();
        for u in ids {
            self.s.units.remove(&u);
        }
        self.s.spies.retain(|_, s| s.owner != p);
        self.s.routes.retain(|_, r| r.owner != p);
        self.s.obligations.retain(|o| o.from != p && o.to != p);
        let deals: Vec<u32> = self.s.deals.values().filter(|d| d.from == p || d.to == p).map(|d| d.id).collect();
        deals.into_iter().for_each(|d| self.drop_deal(d));
        for rel in self.s.relations.iter_mut().filter(|(k, _)| (**k >> 8) as u8 == p || (**k & 255) as u8 == p) {
            rel.1.war = None;
            rel.1.agreements.clear();
        }
        for o in &mut self.s.players {
            if o.overlord == Some(p) {
                o.overlord = None;
            }
            if let Some(m) = &mut o.minor {
                m.influence.remove(&p);
                m.quests.retain(|q| q.player != p);
                if m.suzerain == Some(p) {
                    m.suzerain = None;
                }
            }
        }
        let pl = self.s.player_mut(p);
        pl.alive = false;
        pl.ready = true;
        pl.phase = TurnPhase::PeaceSimultaneous;
        pl.capital = None;
    }
}

fn gold_in(items: &[DealItem]) -> i64 {
    items.iter().map(|i| if let DealItem::Gold { amount } = i { *amount } else { 0 }).sum()
}
