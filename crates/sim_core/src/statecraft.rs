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

    fn crisis_ready(&self, p: PlayerId, c: &CrisisDef) -> bool {
        let pl = self.s.player(p);
        if self.s.turn < c.from_turn || self.era(p) < c.era[0] || self.era(p) > c.era[1] || (c.once && pl.faced.contains(&c.id)) {
            return false;
        }
        if c.after_law.as_ref().is_some_and(|l| !pl.laws.values().any(|x| x == l)) {
            return false;
        }
        let n = c.amount as i64;
        let cities = || self.s.cities_of(p);
        match c.test {
            CrisisTest::Any => true,
            CrisisTest::Unhappy => cities().any(|x| x.happiness <= -(c.amount)),
            CrisisTest::Starving => cities().any(|x| x.pop >= 3 && self.food_surplus(x) < 0),
            CrisisTest::Weary => pl.weariness as i64 >= n,
            CrisisTest::AtWar => self.s.majors().any(|o| self.s.relation(p, o.id).and_then(|r| r.war.as_ref()).is_some_and(|w| self.s.turn >= w.since + c.amount as u32)),
            CrisisTest::Poor => pl.gold < n * SCALE,
            CrisisTest::Rich => pl.gold >= n * SCALE,
            CrisisTest::Winter => self.season().id == "winter",
            CrisisTest::LostCity => cities().count() > 0 && self.s.cities.values().any(|x| x.founder == p && x.owner != p),
            CrisisTest::Occupier => cities().any(|x| x.founder != p),
            CrisisTest::Cities => cities().count() as i64 >= n,
            CrisisTest::Infamous => pl.infamy as i64 >= n,
            CrisisTest::Faithful => pl.religion.is_some(),
        }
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
            None if turn >= self.s.player(p).crisis_after.max(d.crisis_from) => {
                // Something new as long as there is anything new. An old trouble returns only after that.
                let faced = &self.s.player(p).faced;
                let ready: Vec<&CrisisDef> = d.crisis.iter().filter(|c| c.weight > 0 && self.crisis_ready(p, c)).collect();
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
        let pl = self.s.player_mut(p);
        pl.crisis = Some(Crisis { id: c.id.clone(), until: turn + 1 + d.crisis_turns });
        pl.faced.insert(c.id.clone());
        self.emit(Ev::new("crisis", format!("{}: {}", c.name, c.desc)).by(p).private().with("crisis", c.id.as_str()));
    }

    /// Why a choice cannot be made right now, if it cannot.
    pub fn choice_blocked(&self, p: PlayerId, c: &ChoiceDef) -> Option<String> {
        let pl = self.s.player(p);
        if c.gold > 0 && self.spendable(p) < c.gold {
            return Some(format!("costs {} Gold", c.gold));
        }
        if c.influence > 0 && pl.influence < c.influence * SCALE {
            return Some(format!("costs {} Influence", c.influence));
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
        let pl = self.s.player_mut(p);
        pl.crisis = None;
        pl.crisis_after = turn + gap;
        // Silence cannot be used to dodge a bill, but it never puts anyone into debt either.
        pl.gold -= (ch.gold * SCALE).min((pl.gold - pl.reserved_gold).max(0));
        pl.influence -= (ch.influence * SCALE).min(pl.influence.max(0));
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
        self.emit(Ev::new("decided", format!("{said}: {}. {}", ch.name, ch.result)).by(p).private().with("crisis", c.id.as_str()).with("choice", choice as u64));
        self.run_effects(&ch.effects, p, None, None);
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
