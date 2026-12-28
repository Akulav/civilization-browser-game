//! Decisions that stay made: laws nobody can repeal, crises that will not wait, and promises
//! that are remembered. Bots face every one of them exactly as people do.

use crate::ensure;
use crate::game::*;
use crate::modifiers::Stat;
use crate::ruleset::*;
use crate::state::*;

impl Game {
    // ---------- laws ----------

    /// Questions this civilisation may settle but has not.
    pub fn open_charters(&self, p: PlayerId) -> Vec<&CharterDef> {
        let laws = &self.s.player(p).laws;
        self.rs.src.decisions.charter.iter().filter(|c| self.has_cap(p, &c.requires) && !laws.contains_key(&c.id)).collect()
    }
    /// The first turn on which `p` may sign another law.
    pub fn next_law(&self, p: PlayerId) -> u32 {
        self.s.player(p).law_after
    }
    pub fn cmd_enact(&mut self, p: PlayerId, charter: &str, law: &str) -> Res {
        let c = self.rs.src.decisions.charter.iter().find(|c| c.id == charter).ok_or("unknown question")?.clone();
        ensure!(self.has_cap(p, &c.requires), "your people are not ready to ask this yet");
        ensure!(!self.s.player(p).laws.contains_key(charter), "this has been decided. It cannot be undone");
        ensure!(self.s.turn >= self.next_law(p), "the ink is still wet: the next law can be signed on turn {}", self.next_law(p));
        let l = c.law.iter().find(|l| l.id == law).ok_or("unknown law")?.clone();
        let wait = self.rs.src.decisions.law_cooldown;
        let turn = self.s.turn;
        let pl = self.s.player_mut(p);
        pl.laws.insert(c.id.clone(), l.id.clone());
        pl.law_after = turn + wait;
        let text = format!("{} signs {} into law. There is no way back.", self.pname(p), l.name);
        self.emit(Ev::new("law", text).by(p).known().with("law", l.id.as_str()).with("charter", c.id.as_str()));
        self.run_effects(&l.effects, p, None, None);
        self.recompute_player(p);
        Ok(())
    }

    // ---------- crises ----------

    /// Whether a crisis can come now, and if so which city and which rival it is about.
    fn crisis_ready(&self, p: PlayerId, c: &CrisisDef) -> Option<(Option<CityId>, Option<PlayerId>)> {
        let pl = self.s.player(p);
        let seen = pl.faced.contains(&c.id);
        if self.s.turn < c.from_turn || self.era(p) < c.era[0] || self.era(p) > c.era[1] || (c.once && seen) {
            return None;
        }
        if seen && self.rs.src.decisions.fresh_only && (c.again == 0 || pl.faced_at.get(&c.id).is_none_or(|&t| self.s.turn < t + c.again)) {
            return None;
        }
        if c.after_law.as_ref().is_some_and(|l| !pl.laws.values().any(|x| x == l)) {
            return None;
        }
        let n = c.amount as i64;
        let cities = || self.s.cities_of(p);
        let of = |id: &Id| c.of.is_empty() || c.of.contains(id);
        let near = |x: &City, r: i32| self.s.units.values().any(|u| self.s.at_war(p, u.owner) && self.is_military(u) && self.s.grid.distance(u.tile, x.tile) <= r);
        // The worst case first, then the oldest city, so that the same state always tells the same story.
        let worst = |ok: &dyn Fn(&City) -> bool, by: &dyn Fn(&City) -> i64| cities().filter(|x| ok(x)).min_by_key(|x| (by(x), x.founded, x.id)).map(|x| x.id);
        let foe = self.s.majors().filter(|o| self.s.at_war(p, o.id)).max_by_key(|o| (o.might, std::cmp::Reverse(o.id))).map(|o| o.id);
        let mut city = None;
        let ok = match c.test {
            CrisisTest::Cold => {
                city = worst(&|_| true, &|x| x.happiness as i64);
                self.hardship().is_some_and(|h| -h.happiness >= c.amount)
            }
            CrisisTest::Besieged => {
                city = worst(&|x| near(x, 2), &|x| x.hp as i64);
                city.is_some()
            }
            CrisisTest::Invaded => {
                city = worst(&|x| x.tiles.iter().any(|&t| self.s.units_at(t).any(|u| self.s.at_war(p, u.owner) && self.is_military(u))), &|x| x.pop as i64);
                city.is_some()
            }
            CrisisTest::Losing => foe.is_some_and(|f| self.s.player(f).might * 100 >= pl.might.max(1) * n.max(100)),
            CrisisTest::Weather => {
                city = worst(&|x| self.weather_at(x.tile).is_some_and(|w| of(&w.id)), &|x| -(x.pop as i64));
                city.is_some()
            }
            CrisisTest::Struck => pl.struck.as_ref().is_some_and(|(d, town, t)| {
                city = *town;
                town.is_some() && of(d) && self.s.turn <= t + 2
            }),
            CrisisTest::Omen => self.s.omen.as_ref().is_some_and(|o| of(&o.0)),
            CrisisTest::Crowded => {
                city = worst(&|x| x.pop as i64 >= n, &|x| -(x.pop as i64));
                city.is_some()
            }
            CrisisTest::BigArmy => self.s.units_of(p).filter(|u| self.is_military(u)).count() as i64 >= n + cities().count() as i64 * 2,
            CrisisTest::Behind => {
                let mine = self.tech_count(p, TreeKind::Tech) as i64;
                self.s.majors().any(|o| pl.met.contains(&o.id) && self.tech_count(o.id, TreeKind::Tech) as i64 >= mine + n)
            }
            CrisisTest::Wounded => {
                let (mut hp, mut k) = (0, 0);
                self.s.units_of(p).filter(|u| self.is_military(u)).for_each(|u| (hp, k) = (hp + u.hp as i64, k + 1));
                k >= 3 && hp / k < n
            }
            CrisisTest::Fallen => pl.stats.losses >= n && foe.is_some(),
            CrisisTest::Works => self.active_works(p).any(|w| w.effort as i64 >= n),
            CrisisTest::Starving => {
                city = worst(&|x| x.pop >= 3 && self.food_surplus(x) < 0, &|x| self.food_surplus(x));
                city.is_some()
            }
            CrisisTest::Any => true,
            CrisisTest::Unhappy => {
                city = worst(&|x| x.happiness <= -(c.amount), &|x| x.happiness as i64);
                city.is_some()
            }
            CrisisTest::Weary => pl.weariness as i64 >= n,
            CrisisTest::AtWar => self.s.majors().any(|o| self.s.relation(p, o.id).and_then(|r| r.war.as_ref()).is_some_and(|w| self.s.turn >= w.since + c.amount as u32)),
            CrisisTest::Poor => pl.gold < n * SCALE,
            CrisisTest::Rich => pl.gold >= n * SCALE,
            CrisisTest::Winter => self.season().id == "winter",
            CrisisTest::LostCity => cities().count() > 0 && self.s.cities.values().any(|x| x.founder == p && x.owner != p),
            CrisisTest::Occupier => {
                city = worst(&|x| x.founder != p, &|x| x.loyalty as i64);
                city.is_some()
            }
            CrisisTest::Cities => cities().count() as i64 >= n,
            CrisisTest::Infamous => pl.infamy as i64 >= n,
            CrisisTest::Faithful => pl.religion.is_some(),
        };
        ok.then_some((city.or(pl.capital), foe))
    }

    /// Runs once a turn: opens a crisis when it is time, answers for whoever stayed silent,
    /// and calls in promises that have run out.
    pub(crate) fn statecraft_step(&mut self, p: PlayerId) {
        let turn = self.s.turn;
        self.judge_promises(p);
        if let Some(c) = self.s.player(p).crisis.clone() {
            if turn >= c.until {
                let silent = self.rs.crisis(&c.id).map_or(0, |d| d.silence);
                let _ = self.settle_crisis(p, silent, true);
            }
            return;
        }
        let d = self.rs.src.decisions.clone();
        if d.crisis.is_empty() || self.s.cities_of(p).next().is_none() {
            return;
        }
        // Consequences of an earlier choice come first and do not wait for the clock.
        let due = self.s.player(p).looming.iter().position(|x| x.1 <= turn);
        let next = match due {
            Some(i) => Some(self.s.player_mut(p).looming.remove(i).0),
            None if turn >= d.crisis_from.max(if d.urgent_gap > 0 { self.s.player(p).crisis_after.saturating_sub(d.crisis_gap.saturating_sub(d.urgent_gap)) } else { self.s.player(p).crisis_after }) => {
                // Something new as long as there is anything new. An old trouble returns only after that.
                let faced = &self.s.player(p).faced;
                let ready: Vec<&CrisisDef> = d.crisis.iter().filter(|c| c.weight > 0 && (c.urgent || turn >= self.s.player(p).crisis_after) && self.crisis_ready(p, c).is_some()).collect();
                // What the world has called up is heard before what could happen on any day.
                let ready: Vec<&CrisisDef> = if ready.iter().any(|c| c.urgent) { ready.into_iter().filter(|c| c.urgent).collect() } else { ready };
                let fresh = ready.iter().any(|c| !faced.contains(&c.id));
                let open: Vec<(Id, i32)> = ready.iter().filter(|c| !fresh || !faced.contains(&c.id)).map(|c| (c.id.clone(), c.weight)).collect();
                let mut at = self.s.rng.below(open.iter().map(|x| x.1).sum::<i32>().max(1) as u32) as i32;
                open.into_iter().find_map(|(id, w)| {
                    at -= w;
                    (at < 0).then_some(id)
                })
            }
            None => None,
        };
        let Some(c) = next.and_then(|id| self.rs.crisis(&id).cloned()) else { return };
        let (city, foe) = self.crisis_ready(p, &CrisisDef { again: 1, once: false, ..c.clone() }).unwrap_or((self.s.player(p).capital, None));
        let pl = self.s.player_mut(p);
        let now = Crisis { id: c.id.clone(), until: turn + 1 + d.crisis_turns, city, foe };
        pl.crisis = Some(now.clone());
        pl.faced.insert(c.id.clone());
        pl.faced_at.insert(c.id.clone(), turn);
        let text = self.crisis_text(p, &now, &format!("{}: {}", c.name, c.desc));
        self.emit(Ev::new("crisis", text).by(p).private().with("crisis", c.id.as_str()));
    }

    /// Names the city and the rival a crisis is about.
    pub fn crisis_text(&self, p: PlayerId, c: &Crisis, text: &str) -> String {
        if !text.contains('{') {
            return text.to_string();
        }
        let (city, foe) = self.crisis_names(p, c);
        text.replace("{city}", &city).replace("{foe}", &foe)
    }
    pub fn crisis_names(&self, p: PlayerId, c: &Crisis) -> (String, String) {
        let city = c.city.or(self.s.player(p).capital).and_then(|c| self.s.cities.get(&c)).map_or("the capital".to_string(), |c| c.name.clone());
        let foe = c.foe.filter(|f| self.s.player(p).met.contains(f)).map_or("the enemy".to_string(), |f| self.pname(f));
        (city, foe)
    }
    /// Prices and gains keep pace with the ages.
    pub fn crisis_scale(&self, p: PlayerId, n: i64) -> i64 {
        n * (100 + self.rs.src.decisions.era_pct * self.era(p) as i64) / 100
    }

    /// Why a choice cannot be made right now, if it cannot.
    pub fn choice_blocked(&self, p: PlayerId, c: &ChoiceDef) -> Option<String> {
        let pl = self.s.player(p);
        let (gold, influence) = (self.crisis_scale(p, c.gold), self.crisis_scale(p, c.influence));
        if gold > 0 && self.spendable(p) < gold {
            return Some(format!("costs {gold} Gold"));
        }
        if influence > 0 && pl.influence < influence * SCALE {
            return Some(format!("costs {influence} Influence"));
        }
        None
    }
    pub fn cmd_decide(&mut self, p: PlayerId, choice: usize) -> Res {
        self.settle_crisis(p, choice, false)
    }
    fn settle_crisis(&mut self, p: PlayerId, choice: usize, silent: bool) -> Res {
        let c = self.s.player(p).crisis.clone().ok_or("nothing is waiting for your word")?;
        let def = self.rs.crisis(&c.id).ok_or("unknown crisis")?.clone();
        let ch = def.choice.get(choice).ok_or("no such answer")?.clone();
        if !silent {
            if let Some(why) = self.choice_blocked(p, &ch) {
                return fail(why);
            }
        }
        let d = &self.rs.src.decisions;
        let (gap, turn) = (d.crisis_gap + self.s.rng.below(d.crisis_gap / 2 + 1), self.s.turn);
        let (gold, influence) = (self.crisis_scale(p, ch.gold), self.crisis_scale(p, ch.influence));
        let mut effects = ch.effects.clone();
        for e in effects.iter_mut().filter(|e| e.kind.starts_with("gain_")) {
            e.amount = self.crisis_scale(p, e.amount);
        }
        let pl = self.s.player_mut(p);
        pl.crisis = None;
        pl.crisis_after = turn + gap;
        // Silence cannot be used to dodge a bill, but it never puts anyone into debt either.
        pl.gold -= (gold * SCALE).min((pl.gold - pl.reserved_gold).max(0));
        pl.influence -= (influence * SCALE).min(pl.influence.max(0));
        pl.weariness = (pl.weariness + ch.weariness).max(0);
        if !ch.modifiers.is_empty() {
            let until = if ch.turns == 0 { u32::MAX } else { turn + ch.turns };
            pl.timed.push(TimedMods { source: ch.scar.clone().unwrap_or_else(|| ch.name.clone()), until, mods: ch.modifiers.clone() });
        }
        if let Some(n) = &ch.then {
            pl.looming.push((n.clone(), turn + ch.after.max(1)));
        }
        if let Some(v) = &ch.vow {
            let base = self.vow_metric(p, v.test);
            self.s.player_mut(p).vows.push(Vow { crisis: c.id.clone(), choice: choice as u8, base, until: turn + v.turns });
        }
        let said = if silent { "Nobody answered, so it was decided without you" } else { "It is decided" };
        self.emit(Ev::new("decided", self.crisis_text(p, &c, &format!("{said}: {}. {}", ch.name, ch.result))).by(p).private().with("crisis", c.id.as_str()).with("choice", choice as u64));
        // City effects fall on the city it is about, everything else on the realm.
        let place = c.city.filter(|x| self.s.cities.get(x).is_some_and(|x| x.owner == p));
        self.run_effects(&effects, p, place, None);
        self.recompute_player(p);
        Ok(())
    }

    // ---------- promises ----------

    pub fn vow_metric(&self, p: PlayerId, t: VowTest) -> i64 {
        match t {
            VowTest::Peace => self.s.majors().filter(|o| self.s.at_war(p, o.id)).count() as i64,
            VowTest::Happy => self.s.cities_of(p).map(|c| c.happiness as i64).min().unwrap_or(0),
            VowTest::Buildings => self.s.cities_of(p).map(|c| c.buildings.len() as i64).sum(),
            VowTest::Fed => self.s.cities_of(p).map(|c| self.food_surplus(c)).min().unwrap_or(0),
            VowTest::Retake => self.s.cities.values().filter(|c| c.founder == p && c.owner == p).count() as i64,
            VowTest::Gold => self.s.player(p).gold / SCALE,
        }
    }
    pub fn vow_kept(&self, p: PlayerId, v: &Vow, d: &VowDef) -> bool {
        let now = self.vow_metric(p, d.test);
        match d.test {
            VowTest::Peace => now == 0,
            VowTest::Happy | VowTest::Fed | VowTest::Gold => now >= d.amount,
            VowTest::Buildings | VowTest::Retake => now >= v.base + d.amount,
        }
    }
    pub fn vow_def(&self, v: &Vow) -> Option<&VowDef> {
        self.rs.crisis(&v.crisis)?.choice.get(v.choice as usize)?.vow.as_ref()
    }
    fn judge_promises(&mut self, p: PlayerId) {
        let turn = self.s.turn;
        let vows = std::mem::take(&mut self.s.player_mut(p).vows);
        let mut left = vec![];
        for v in vows {
            let Some(d) = self.vow_def(&v).cloned() else { continue };
            let kept = self.vow_kept(p, &v, &d);
            // Building something can be done early; keeping the peace has to last.
            let early = kept && matches!(d.test, VowTest::Buildings | VowTest::Retake);
            if turn < v.until && !early {
                left.push(v);
                continue;
            }
            let (word, effects, mods) = if kept { ("kept", &d.kept, &d.kept_mods) } else { ("broken", &d.broken, &d.broken_mods) };
            if !mods.is_empty() {
                self.s.player_mut(p).timed.push(TimedMods { source: format!("Promise {word}"), until: turn + d.echo.max(1), mods: mods.clone() });
            }
            self.emit(Ev::new("vow", format!("A promise {word}: {}", d.text)).by(p).private().with("kept", kept));
            self.run_effects(effects, p, None, None);
        }
        self.s.player_mut(p).vows = left;
    }

    // ---------- infamy ----------

    /// How the world regards an aggressor, as the current rung of the ladder in diplomacy.toml.
    pub fn standing(&self, p: PlayerId) -> Option<&StandingDef> {
        let n = self.s.player(p).infamy;
        self.rs.src.diplomacy.standing.iter().filter(|s| n >= s.at).max_by_key(|s| s.at)
    }
    pub fn add_infamy(&mut self, p: PlayerId, n: i32) {
        if self.s.player(p).kind != PlayerKind::Major || self.rs.src.diplomacy.standing.is_empty() || n == 0 {
            return;
        }
        let pct = self.player_total(p, Stat::Grievance, &Default::default()).pct;
        let before = self.standing(p).map(|s| s.id.clone());
        let n = if n > 0 { n * (100 + pct).max(20) / 100 } else { n };
        let pl = self.s.player_mut(p);
        pl.infamy = (pl.infamy + n).clamp(0, 300);
        let now = self.standing(p).cloned();
        if now.as_ref().map(|s| &s.id) != before.as_ref() {
            let text = match &now {
                Some(s) => format!("{} is now {} in the eyes of the world. {}", self.pname(p), s.name.to_lowercase(), s.desc),
                None => format!("{} has made its peace with the world.", self.pname(p)),
            };
            self.emit(Ev::new("standing", text).by(p).known().with("standing", now.map_or(String::new(), |s| s.id)).with("worse", n > 0));
        }
    }
}
