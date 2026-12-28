//! Weather that wanders over the map, and rare signs in the sky that touch everybody.
//! Both are the same for people and bots, and both are announced: nothing here is a hidden dice roll.

use crate::game::*;
use crate::hex::TileId;
use crate::ruleset::*;
use crate::state::*;

impl Game {
    /// The heaviest weather over a tile, if any.
    pub fn weather_at(&self, t: TileId) -> Option<&WeatherDef> {
        self.s
            .fronts
            .iter()
            .filter(|f| self.s.grid.distance(f.tile, t) <= f.radius)
            .filter_map(|f| self.rs.weather(&f.kind))
            .max_by_key(|w| (w.sight.abs() + w.move_cost / 25 + w.ranged.abs(), &w.id))
    }
    pub fn omen(&self) -> Option<&OmenDef> {
        self.s.omen.as_ref().and_then(|o| self.rs.src.environment.omen.iter().find(|d| d.id == o.0))
    }

    /// Turns before a hard season on which the warning goes out.
    fn warned_at(&self) -> u32 {
        let e = &self.rs.src.environment;
        e.season.iter().map(|s| s.forecast).max().unwrap_or(0)
    }

    fn weather_fits(&self, w: &WeatherDef, t: TileId) -> bool {
        let ti = self.s.tile(t);
        w.terrains.is_empty() || w.terrains.contains(&self.rs.terrain(ti.terrain).id)
    }

    /// One turn of sky: old fronts drift and die, new ones form, omens come and go.
    pub(crate) fn climate_step(&mut self) {
        let env = self.rs.src.environment.clone();
        if let Some((h, left)) = self.forecast().filter(|f| f.1 == self.warned_at()) {
            let text = format!("{} {} turns to fill the stores.", h.desc, left);
            let (name, id) = (h.name.clone(), h.id.clone());
            self.emit(Ev::new("forecast", format!("{name} is coming. {text}")).everyone().with("hardship", id));
        }
        if env.weather.is_empty() || !self.s.config.disasters {
            return self.omen_step(&env);
        }
        let turn = self.s.turn;
        self.s.fronts.retain(|f| f.until > turn);
        let mut fronts = std::mem::take(&mut self.s.fronts);
        for f in &mut fronts {
            // Weather keeps its heading and only now and then veers to one side.
            if self.s.rng.percent(20) {
                f.heading = (f.heading + if self.s.rng.percent(50) { 1 } else { 5 }) % 6;
            }
            if let Some(t) = self.s.grid.neighbor(f.tile, f.heading as usize) {
                f.tile = t;
            }
        }
        self.s.fronts = fronts;

        let season = self.season().id.clone();
        for w in &env.weather {
            if !w.seasons.is_empty() && !w.seasons.contains(&season) {
                continue;
            }
            let chance = w.chance_per_1000 * self.s.grid.len() as i32 / 2000;
            if self.s.rng.below(1000) as i32 >= chance {
                continue;
            }
            let size = self.s.grid.len() as u32;
            let tries: Vec<u32> = (0..12).map(|_| self.s.rng.below(size)).collect();
            let Some(t) = tries.into_iter().find(|&t| self.weather_fits(w, t)) else { continue };
            let long = w.turns[0] + self.s.rng.below(w.turns[1].saturating_sub(w.turns[0]) + 1);
            let heading = self.s.rng.below(6) as u8;
            self.s.fronts.push(Front { kind: w.id.clone(), tile: t, radius: w.radius, until: turn + 1 + long, heading });
            // Whoever owns land beneath it hears of it; nobody else is told where it is.
            let mut told = std::collections::BTreeSet::new();
            for x in self.s.grid.range(t, w.radius) {
                told.extend(self.s.tile(x).owner);
            }
            for p in told {
                self.emit(Ev::new("weather", format!("{}: {}", w.name, w.desc)).by(p).private().with("weather", w.id.as_str()));
            }
        }
        // Hard weather wears down whoever is caught in the open.
        let hurt: Vec<(UnitId, i32)> = self
            .s
            .units
            .values()
            .filter(|u| self.s.city_at(u.tile).is_none())
            .map(|u| {
                // A hard season is felt by whoever sleeps outside their own borders.
                let home = self.s.tile(u.tile).owner.is_some_and(|o| self.s.allied(o, u.owner)) || self.s.player(u.owner).kind != PlayerKind::Major || self.is_water(u.tile);
                let cold = self.hardship().filter(|_| !home).map_or(0, |h| h.unit_damage);
                (u.id, self.weather_at(u.tile).map_or(0, |w| w.unit_damage) + cold)
            })
            .filter(|x| x.1 > 0)
            .collect();
        for (u, d) in hurt {
            let u = self.s.units.get_mut(&u).unwrap();
            u.hp = (u.hp - d).max(u.hp.min(20));
        }
        self.omen_step(&env);
    }

    fn omen_step(&mut self, env: &EnvironmentFile) {
        let turn = self.s.turn;
        if self.s.omen.as_ref().is_some_and(|o| o.1 <= turn) {
            self.s.omen = None;
        }
        if env.omen.is_empty() || self.s.omen.is_some() || turn < env.omen_from || turn < self.s.omen_last + env.omen_gap {
            return;
        }
        if self.s.rng.below(1000) as i32 >= env.omen_per_1000 {
            return;
        }
        let weights: Vec<i32> = env.omen.iter().map(|o| o.weight).collect();
        let mut at = self.s.rng.below(weights.iter().sum::<i32>().max(1) as u32) as i32;
        let Some(o) = env.omen.iter().find(|o| {
            at -= o.weight;
            at < 0
        }) else {
            return;
        };
        let until = turn + 1 + o.turns;
        self.s.omen = Some((o.id.clone(), until));
        self.s.omen_last = turn;
        for p in self.s.players.iter_mut().filter(|p| p.alive && p.kind == PlayerKind::Major) {
            p.timed.push(TimedMods { source: o.name.clone(), until, mods: o.modifiers.clone() });
        }
        self.emit(Ev::new("omen", format!("{}. {}", o.name, o.desc)).everyone().with("omen", o.id.as_str()).with("turns", o.turns));
    }
}
