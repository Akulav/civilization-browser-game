//! The hybrid turn machine and the seven-phase end-of-turn resolution.
//!
//! Players at peace act simultaneously. Human seats at war with each other form a *war
//! group* (a connected component of the war graph) that acts one member at a time while
//! everybody else carries on. The world turn advances when every living major is ready.

use crate::game::*;
use crate::ruleset::*;
use crate::state::*;
use std::collections::BTreeSet;

pub const PHASES: [&str; 7] = ["diplomacy", "espionage", "cities", "research", "production", "movement", "world"];

impl Game {
    fn sequential_seat(&self, p: &Player) -> bool {
        p.alive && p.kind == PlayerKind::Major && (p.human || self.rs.rules().turns.sequential_wars_include_bots)
    }

    /// Rebuilds war groups at a turn boundary. Order inside a group follows `war_order`,
    /// where the most recent aggressor always sits last.
    pub fn rebuild_war_groups(&mut self) {
        let seats: Vec<PlayerId> = self.s.players.iter().filter(|p| self.sequential_seat(p)).map(|p| p.id).collect();
        let hostile = |a: PlayerId, b: PlayerId| self.s.at_war(a, b);
        let mut left: BTreeSet<PlayerId> = seats.iter().copied().collect();
        let mut groups = vec![];
        while let Some(first) = left.pop_first() {
            let mut comp = vec![first];
            let mut i = 0;
            while i < comp.len() {
                let near: Vec<_> = left.iter().copied().filter(|&b| hostile(comp[i], b)).collect();
                for b in near {
                    left.remove(&b);
                    comp.push(b);
                }
                i += 1;
            }
            if comp.len() > 1 {
                comp.sort_by_key(|p| (self.s.war_order.iter().position(|x| x == p).unwrap_or(usize::MAX), *p));
                groups.push(WarGroup { members: comp, active: 0 });
            }
        }
        let fighting: BTreeSet<PlayerId> = groups.iter().flat_map(|g| g.members.iter().copied()).collect();
        self.s.war_order.retain(|p| fighting.contains(p));
        for p in &mut self.s.players {
            p.phase = TurnPhase::PeaceSimultaneous;
            p.military_locked = false;
            p.ready = !p.alive || p.kind != PlayerKind::Major;
        }
        for g in &groups {
            for (i, &m) in g.members.iter().enumerate() {
                self.s.player_mut(m).phase = if i == 0 { TurnPhase::WarActive } else { TurnPhase::WarWaiting };
            }
        }
        self.s.war_groups = groups;
    }

    /// Marks a player done. In a war group this hands the turn to the next member.
    pub fn cmd_end_turn(&mut self, p: PlayerId) -> Res {
        crate::ensure!(!self.s.player(p).ready, "you already ended your turn");
        crate::ensure!(self.s.player(p).phase != TurnPhase::WarWaiting, "wait for your turn in the war order");
        self.s.player_mut(p).ready = true;
        self.pass_war_turn();
        self.emit(Ev::new("ready", format!("{} is ready.", self.pname(p))).by(p).everyone());
        if self.all_ready() {
            self.resolve_turn();
        }
        Ok(())
    }

    pub fn cmd_unready(&mut self, p: PlayerId) -> Res {
        let pl = self.s.player(p);
        crate::ensure!(pl.ready, "you have not ended your turn");
        // In a sequential war the next player may already have acted on what they saw.
        crate::ensure!(pl.phase == TurnPhase::PeaceSimultaneous, "a war turn cannot be taken back");
        self.s.player_mut(p).ready = false;
        Ok(())
    }

    /// Skips finished or dead members and activates the next one in each war group.
    pub fn pass_war_turn(&mut self) {
        for gi in 0..self.s.war_groups.len() {
            loop {
                let g = &self.s.war_groups[gi];
                let Some(&cur) = g.members.get(g.active) else { break };
                let done = self.s.player(cur).ready || !self.s.player(cur).alive;
                if !done {
                    self.s.player_mut(cur).phase = TurnPhase::WarActive;
                    break;
                }
                self.s.player_mut(cur).phase = TurnPhase::WarWaiting;
                self.s.war_groups[gi].active += 1;
                let g = &self.s.war_groups[gi];
                if let Some(&next) = g.members.get(g.active) {
                    if self.s.player(next).alive && !self.s.player(next).ready {
                        self.s.player_mut(next).phase = TurnPhase::WarActive;
                        self.emit(Ev::new("war_turn", format!("{} to move.", self.pname(next))).by(next).private());
                    }
                }
            }
        }
    }

    pub fn all_ready(&self) -> bool {
        self.s.outcome.is_none() && self.s.majors().all(|p| p.ready)
    }

    fn phase(&mut self, i: usize) {
        self.emit(Ev::new("phase", PHASES[i]).everyone().with("n", (i + 1) as u64));
    }

    /// Resolves the world turn. The order below is part of the rules; see docs/ARCHITECTURE.md.
    pub fn resolve_turn(&mut self) {
        let all: Vec<PlayerId> = self.s.players.iter().filter(|p| p.alive).map(|p| p.id).collect();
        let majors: Vec<PlayerId> = self.s.majors().map(|p| p.id).collect();
        let r = self.rs.rules().clone();

        // 1. Diplomacy & trade settlement: reserved goods change hands, treaties tick.
        self.phase(0);
        self.settle_diplomacy();

        // 2. Espionage & counter-intelligence.
        self.phase(1);
        self.resolve_espionage();

        // 3. City yields, loyalty, growth. Yields are fixed for the turn here.
        self.phase(2);
        self.update_trade();
        self.spread_doctrines();
        for &p in &all {
            self.recompute_player(p);
        }
        let cities: Vec<CityId> = self.s.cities.keys().copied().collect();
        for &c in &cities {
            if self.s.player(self.s.cities[&c].owner).kind != PlayerKind::Ancient {
                self.grow_city(c);
            }
        }
        for &c in &cities {
            self.update_loyalty(c);
        }

        // 4. Research and civic progress.
        self.phase(3);
        for &p in &majors {
            let inc = self.s.player(p).income;
            let pl = self.s.player_mut(p);
            pl.lifetime += Yields { gold: inc.gold.max(0), ..inc };
            pl.influence += inc.influence;
            self.add_research(p, TreeKind::Tech, inc.science);
            self.add_research(p, TreeKind::Civic, inc.culture);
            self.advance_great_people(p);
        }
        for &p in &majors {
            self.practice_step(p);
            self.statecraft_step(p);
        }
        self.update_minors();

        // 5. Production and upkeep.
        self.phase(4);
        for &c in &cities {
            if self.s.cities.contains_key(&c) {
                self.work_production(c);
            }
        }
        self.works_step();
        for &p in &majors {
            let gold = self.s.player(p).income.gold;
            self.s.player_mut(p).gold += gold;
            self.enforce_solvency(p);
        }
        self.collect_tribute();

        // 6. Movement & combat. Queued moves run in initiative order: seats rotate by turn,
        //    then unit id. The first unit to arrive keeps the tile; later ones stop short.
        self.phase(5);
        let n = majors.len().max(1);
        for k in 0..n {
            let Some(&p) = majors.get((k + self.s.turn as usize) % n) else { continue };
            let ids: Vec<UnitId> = self.s.units_of(p).map(|u| u.id).collect();
            for u in ids {
                self.continue_order(u);
            }
        }
        self.run_independents();
        for &p in &all {
            self.refresh_units(p);
        }

        // 7. Borders, visibility, disasters, victory.
        self.phase(6);
        for &c in &cities {
            if !self.s.cities.contains_key(&c) {
                continue;
            }
            if self.s.player(self.s.cities[&c].owner).kind != PlayerKind::Ancient {
                self.grow_borders(c);
            }
            let city = &self.s.cities[&c];
            let sieged = self.s.grid.neighbors(city.tile).any(|t| self.s.units_at(t).any(|u| self.s.at_war(city.owner, u.owner)));
            let max_walls: i32 = city.buildings.iter().map(|b| self.rs.building(b).walls).chain(self.standing_works(city.owner).filter(|w| w.0.city == c).map(|w| w.1.walls)).sum();
            let hp_max = self.city_hp_max(city);
            let city = self.s.cities.get_mut(&c).unwrap();
            city.hp = (city.hp + if sieged { r.city.heal_per_turn / 2 } else { r.city.heal_per_turn }).min(hp_max);
            if !sieged {
                city.walls = (city.walls + r.city.wall_heal_per_turn).min(max_walls);
            }
            city.struck = false;
            city.rushed = false;
            city.occupied = city.occupied.saturating_sub(1);
        }
        self.roll_disasters();
        self.climate_step();
        self.expel_trespassers();
        for &p in &all {
            self.weariness_step(p);
            self.refresh_vision(p);
            self.check_elimination(p);
        }
        self.check_victory();

        // Turn boundary: war groups may form or dissolve only here.
        let turn = self.s.turn;
        for p in &mut self.s.players {
            p.timed.retain(|t| t.until > turn);
            p.infamy = (p.infamy - r.diplomacy.infamy_decay).max(0);
        }
        self.s.turn += 1;
        self.s.event_seq = 0;
        self.rebuild_war_groups();
        for &p in &all {
            self.recompute_player(p);
            self.refresh_vision(p);
        }
        for &p in &majors {
            self.update_openings(p);
        }
        let season = self.season().name.clone();
        self.emit(Ev::new("turn", format!("Turn {} — {season}.", self.s.turn)).everyone().with("season", season));
        // Long marches set out as the turn opens, so nobody stares at a column that stands still. At war
        // they wait for the end of the turn as before: moving first is what the war order decides.
        if self.s.outcome.is_none() {
            for k in 0..n {
                let Some(&p) = majors.get((k + self.s.turn as usize) % n) else { continue };
                // A bot plans every march afresh, so it is not walked on before it has looked.
                if self.s.player(p).phase != TurnPhase::PeaceSimultaneous || self.s.player(p).bot_controlled {
                    continue;
                }
                let ids: Vec<UnitId> = self.s.units_of(p).filter(|u| matches!(u.order, Some(Order::Goto { .. }))).map(|u| u.id).collect();
                for u in ids {
                    self.continue_order(u);
                }
            }
        }
    }

    /// Bankrupt empires lose their most expensive unit each turn.
    fn enforce_solvency(&mut self, p: PlayerId) {
        let floor = self.rs.rules().economy.bankrupt_disband_below * SCALE;
        if self.s.player(p).gold >= floor {
            return;
        }
        let worst = self.s.units_of(p).max_by_key(|u| (self.udef(u).upkeep, std::cmp::Reverse(u.id))).map(|u| (u.id, u.tile, self.udef(u).upkeep));
        if let Some((id, tile, _)) = worst.filter(|w| w.2 > 0) {
            let name = self.udef(&self.s.units[&id]).name.clone();
            self.remove_unit(id);
            
            self.emit(Ev::new("bankrupt", format!("The treasury is empty: {name} deserts.")).by(p).at(tile).private());
        }
        self.s.player_mut(p).gold = floor;
    }
}
