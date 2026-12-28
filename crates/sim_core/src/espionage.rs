//! Spies are off-map agents. Odds are computed once and shown to the player before they commit.

use crate::ensure;
use crate::game::*;
use crate::modifiers::{Ctx, Stat};
use crate::ruleset::*;
use crate::state::*;
use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct MissionOdds {
    pub success: i32,
    /// Chance the target learns who was behind it.
    pub detect: i32,
    /// Chance of capture if the mission fails.
    pub capture: i32,
    pub turns: u32,
}

impl Game {
    pub fn recruit_spy(&mut self, p: PlayerId, city: CityId) {
        let names = &self.rs.src.espionage.names;
        let used: Vec<String> = self.s.spies.values().map(|s| s.name.clone()).collect();
        let free: Vec<String> = names.iter().filter(|n| !used.contains(n)).cloned().collect();
        let name = self.s.rng.pick(&free).cloned().unwrap_or_else(|| "Nameless".into());
        let id = self.s.new_id();
        self.s.spies.insert(
            id,
            Spy { id, owner: p, name, level: 1, xp: 0, city: Some(city), mission: None, busy_until: 0, travelling: false, cooldown_until: 0, captured_by: None },
        );
    }

    fn own_spy(&self, p: PlayerId, id: u32) -> Res<&Spy> {
        let s = self.s.spies.get(&id).filter(|s| s.owner == p).ok_or("no such spy")?;
        ensure!(s.captured_by.is_none(), "{} is in enemy hands", s.name);
        Ok(s)
    }

    pub fn cmd_spy_move(&mut self, p: PlayerId, id: u32, city: CityId) -> Res {
        let s = self.own_spy(p, id)?;
        ensure!(!s.travelling, "already travelling");
        ensure!(s.city != Some(city), "already there");
        let c = self.s.cities.get(&city).filter(|c| c.owner == p || self.s.player(p).explored.get(c.tile)).ok_or("you do not know where that is")?;
        ensure!(self.s.player(c.owner).kind != PlayerKind::Ancient, "nobody sent there has ever reported back");
        let barred = self.s.player(c.owner).spy_offences.get(&p).copied().unwrap_or(0);
        ensure!(c.owner == p || barred <= self.s.turn, "your agents are expelled until turn {barred}");
        let until = self.s.turn + self.rs.rules().espionage.travel_turns;
        let s = self.s.spies.get_mut(&id).unwrap();
        s.city = Some(city);
        s.travelling = true;
        s.mission = None;
        s.busy_until = until;
        Ok(())
    }

    /// Agents of a city's owner who stand guard in it.
    pub fn guards<'a>(&'a self, c: &'a City) -> impl Iterator<Item = &'a Spy> {
        self.s.spies.values().filter(|x| x.owner == c.owner && x.city == Some(c.id) && !x.travelling && x.captured_by.is_none()).filter(|x| x.mission.as_ref().and_then(|m| self.rs.mission(m)).is_some_and(|m| m.defensive))
    }
    /// What the guards of a city are worth together: the best in full, each further one half of the
    /// one before. Guards elsewhere in the realm send word, for a quarter of what they are worth there.
    fn watch(&self, c: &City, worth: impl Fn(&Spy) -> i32) -> i32 {
        let sum = |c: &City| {
            let mut v: Vec<i32> = self.guards(c).map(&worth).collect();
            v.sort_unstable_by(|a, b| b.cmp(a));
            v.iter().enumerate().map(|(i, x)| x >> i.min(5)).sum::<i32>()
        };
        let away = self.s.cities_of(c.owner).filter(|o| o.id != c.id).map(sum).max().unwrap_or(0) / 4;
        sum(c).max(away)
    }
    /// Chance each turn, in per cent, that the guards of `c` lay hands on a foreign agent there.
    pub fn catch_chance(&self, c: &City, agent_level: u8) -> i32 {
        let r = &self.rs.rules().espionage;
        let hunt = self.watch(c, |x| r.guard_catch + (x.level as i32 - 1) * 6);
        if hunt == 0 {
            return 0;
        }
        (hunt + self.city_stat(c, Stat::SpyDefense).add / 3 - (agent_level as i32 - 1) * 4).clamp(2, 60)
    }

    pub fn mission_odds(&self, s: &Spy, c: &City, m: &MissionDef) -> MissionOdds {
        let r = &self.rs.rules().espionage;
        if m.defensive {
            return MissionOdds { success: 100, detect: 0, capture: 0, turns: 0 };
        }
        let skill = (s.level as i32 - 1) * r.level_bonus + self.player_total(s.owner, Stat::SpyOffense, &Ctx::default()).add;
        let mut guard = self.city_stat(c, Stat::SpyDefense).add;
        guard += self.watch(c, |x| r.guard_base + (x.level as i32 - 1) * r.defender_level_penalty);
        if self.s.player(c.owner).alert.get(&m.id).is_some_and(|&t| t > self.s.turn) {
            guard += r.guard_base * 2;
        }
        if self.s.player(c.owner).capital == Some(c.id) {
            guard += 5;
        }
        let cl = |v: i32| v.clamp(r.min_chance, r.max_chance);
        MissionOdds {
            success: cl(m.success + skill - guard),
            detect: cl(m.detect - skill / 2 + guard / 2),
            capture: cl(m.capture - skill / 2 + guard / 2),
            turns: m.turns,
        }
    }

    fn check_mission(&self, p: PlayerId, id: u32, mission: &str) -> Res<(&Spy, &City, &MissionDef)> {
        let s = self.own_spy(p, id)?;
        let m = self.rs.mission(mission).ok_or("unknown mission")?;
        ensure!(!s.travelling, "still travelling");
        let c = s.city.and_then(|c| self.s.cities.get(&c)).ok_or("the spy is not in a city")?;
        ensure!(m.defensive || !self.s.allied(c.owner, p), "not against your own team");
        ensure!(m.defensive == (c.owner == p), "{}", if m.defensive { "only in your own cities" } else { "only in foreign cities" });
        ensure!(m.requires.as_ref().is_none_or(|x| self.has_cap(p, x)), "not unlocked yet");
        ensure!(s.cooldown_until <= self.s.turn || m.defensive, "lying low until turn {}", s.cooldown_until);
        ensure!(m.defensive || self.s.player(c.owner).overlord != Some(p), "not against your own vassal");
        Ok((s, c, m))
    }

    pub fn preview_mission(&self, p: PlayerId, id: u32, mission: &str) -> Res<MissionOdds> {
        let (s, c, m) = self.check_mission(p, id, mission)?;
        Ok(self.mission_odds(s, c, m))
    }

    pub fn cmd_spy_mission(&mut self, p: PlayerId, id: u32, mission: &str) -> Res {
        let (s, _, m) = self.check_mission(p, id, mission)?;
        ensure!(s.mission.is_none() || m.defensive, "already on a mission");
        let until = self.s.turn + m.turns;
        let mid = m.id.clone();
        let s = self.s.spies.get_mut(&id).unwrap();
        s.mission = Some(mid);
        s.busy_until = until;
        Ok(())
    }

    /// Phase 2. Spies resolve in id order; every roll comes from the match stream.
    pub fn resolve_espionage(&mut self) {
        let turn = self.s.turn;
        let ids: Vec<u32> = self.s.spies.keys().copied().collect();
        for id in ids {
            let s = self.s.spies[&id].clone();
            if s.captured_by.is_some() {
                continue;
            }
            if s.city.is_none_or(|c| !self.s.cities.contains_key(&c)) {
                let home = self.s.player(s.owner).capital;
                let x = self.s.spies.get_mut(&id).unwrap();
                x.city = home;
                x.mission = None;
                x.travelling = home.is_some();
                x.busy_until = turn + 1;
                continue;
            }
            if s.travelling {
                if turn >= s.busy_until {
                    self.s.spies.get_mut(&id).unwrap().travelling = false;
                    self.refresh_vision(s.owner);
                }
                continue;
            }
            if self.hunted(&s) {
                continue;
            }
            let Some(m) = s.mission.as_ref().and_then(|m| self.rs.mission(m)).cloned() else { continue };
            if m.defensive || turn < s.busy_until {
                continue;
            }
            self.resolve_mission(s, m);
        }
    }

    /// Guards do not wait for the deed: every turn an agent spends in a guarded city is a risk.
    fn hunted(&mut self, s: &Spy) -> bool {
        let Some(c) = s.city.and_then(|c| self.s.cities.get(&c)) else { return false };
        let (holder, tile, cname) = (c.owner, c.tile, c.name.clone());
        if self.s.allied(holder, s.owner) || s.mission.is_none() {
            return false;
        }
        let chance = self.catch_chance(c, s.level);
        if chance == 0 || !self.s.rng.percent(chance) {
            return false;
        }
        let guard = self.guards(&self.s.cities[&s.city.unwrap()]).max_by_key(|g| (g.level, std::cmp::Reverse(g.id))).map(|g| (g.id, g.name.clone()));
        let what = s.mission.as_ref().and_then(|m| self.rs.mission(m)).map_or(String::new(), |m| m.name.to_lowercase());
        let x = self.s.spies.get_mut(&s.id).unwrap();
        x.captured_by = Some(holder);
        x.city = None;
        x.mission = None;
        let max = self.rs.rules().espionage.max_level;
        if let Some(g) = guard.as_ref().and_then(|g| self.s.spies.get_mut(&g.0)) {
            g.xp += 1;
            if g.xp >= g.level * 2 && g.level < max {
                g.level += 1;
                g.xp = 0;
            }
        }
        let until = self.s.turn + self.rs.rules().espionage.expelled_turns;
        self.s.player_mut(holder).spy_offences.insert(s.owner, until);
        self.s.add_grievance(holder, s.owner, self.rs.rules().diplomacy.grievance_spy / 2);
        let by = guard.map_or("Our network".to_string(), |g| g.1);
        let text = format!("{by} caught {}, an agent of {}, in {cname} before they could {what}.", s.name, self.pname(s.owner));
        self.emit(Ev::new("spy_caught", text).by(holder).vs(s.owner).at(tile).private());
        self.emit(Ev::new("spy_captured", format!("{} was captured in {cname}. They were waiting for us.", s.name)).by(s.owner).vs(holder).at(tile).private());
        true
    }

    fn resolve_mission(&mut self, s: Spy, m: MissionDef) {
        let r = self.rs.rules().clone();
        let turn = self.s.turn;
        let cid = s.city.unwrap();
        let c = &self.s.cities[&cid];
        let odds = self.mission_odds(&s, c, &m);
        let (victim, tile, cname) = (c.owner, c.tile, c.name.clone());
        let ok = self.s.rng.percent(odds.success);
        let seen = self.s.rng.percent(odds.detect);
        let caught = !ok && self.s.rng.percent(odds.capture);
        {
            let x = self.s.spies.get_mut(&s.id).unwrap();
            x.mission = None;
            x.cooldown_until = turn + m.cooldown;
        }
        if ok {
            let mut lines = self.run_effects(&m.effects, s.owner, Some(cid), Some(tile));
            if lines.is_empty() {
                lines.push("nothing of value found".into());
            }
            let max = r.espionage.max_level;
            let x = self.s.spies.get_mut(&s.id).unwrap();
            x.xp += 1;
            if x.xp >= x.level * 2 && x.level < max {
                x.level += 1;
                x.xp = 0;
            }
            self.s.player_mut(s.owner).stats.missions_done += 1;
            let ev = Ev::new("spy_success", format!("{}: {} in {cname} succeeded. {}.", s.name, m.name, lines.join("; ")));
            self.emit(ev.by(s.owner).at(tile).private());
            if m.grievance > 0 {
                self.s.player_mut(victim).alert.insert(m.id.clone(), turn + r.espionage.alert_turns);
            }
            if m.id != "gather_intel" {
                let who = if seen { format!("{} is responsible", self.pname(s.owner)) } else { "The culprits are unknown".into() };
                self.emit(Ev::new("spy_hit", format!("{}: {} in {cname}. {who}.", self.pname(victim), m.name)).by(victim).at(tile).private());
            }
            self.recompute_player(victim);
        } else if caught {
            let x = self.s.spies.get_mut(&s.id).unwrap();
            x.captured_by = Some(victim);
            x.city = None;
            let ev = Ev::new("spy_captured", format!("{} was captured in {cname}.", s.name));
            self.emit(ev.by(s.owner).vs(victim).at(tile).private());
        } else {
            let ev = Ev::new("spy_failed", format!("{}: {} in {cname} failed; the agent escaped.", s.name, m.name));
            self.emit(ev.by(s.owner).at(tile).private());
        }
        if caught || seen {
            // Exposure: grievances, expulsion, and a casus belli for the victim.
            self.s.add_grievance(victim, s.owner, m.grievance.max(r.diplomacy.grievance_spy / 2));
            let until = turn + r.espionage.expelled_turns;
            self.s.player_mut(victim).spy_offences.insert(s.owner, until);
            let text = format!("{} caught {} spying in {cname}.", self.pname(victim), self.pname(s.owner));
            self.emit(Ev::new("spy_exposed", text).by(victim).vs(s.owner).at(tile).private());
            if !caught {
                let x = self.s.spies.get_mut(&s.id).unwrap();
                x.city = self.s.players[s.owner as usize].capital;
                x.travelling = true;
                x.busy_until = turn + r.espionage.travel_turns;
            }
        }
    }

    /// Return a captured agent for gold (and goodwill).
    pub fn cmd_ransom(&mut self, p: PlayerId, id: u32) -> Res {
        let s = self.s.spies.get(&id).filter(|s| s.owner == p).ok_or("no such spy")?;
        let holder = s.captured_by.ok_or("that spy is free")?;
        let price = 60 * s.level as i64;
        ensure!(self.spendable(p) >= price, "costs {price} Gold");
        self.s.player_mut(p).gold -= price * SCALE;
        self.s.player_mut(holder).gold += price * SCALE;
        let home = self.s.player(p).capital;
        let turn = self.s.turn;
        let s = self.s.spies.get_mut(&id).unwrap();
        s.captured_by = None;
        s.city = home;
        s.cooldown_until = turn + 3;
        let name = s.name.clone();
        self.emit(Ev::new("spy_ransom", format!("{name} is ransomed for {price} Gold.")).by(p).vs(holder).private());
        Ok(())
    }
}
