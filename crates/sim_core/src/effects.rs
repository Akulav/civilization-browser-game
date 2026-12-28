//! Registry of one-shot effects. Spy missions, unit abilities, ruins, completed projects and
//! great people all fire lists of `EffectDef`s from TOML through these handlers.
//! To add a new kind: implement `Effect`, add it to `registry()`. Nothing else changes.

use crate::game::*;
use crate::hex::TileId;
use crate::ruleset::*;
use crate::state::*;
use std::collections::BTreeMap;
use std::sync::OnceLock;

/// Who triggered the effect and what it is pointed at.
pub struct EffectCtx<'a> {
    pub def: &'a EffectDef,
    pub actor: PlayerId,
    pub city: Option<CityId>,
    pub tile: Option<TileId>,
}

pub trait Effect: Send + Sync {
    /// Checked at startup for every use in the data files.
    fn validate(&self, _def: &EffectDef, _rs: &Ruleset) -> Res {
        Ok(())
    }
    /// Applies the effect and returns a short description for the log.
    fn apply(&self, g: &mut Game, c: &EffectCtx) -> Option<String>;
}

type ApplyFn = fn(&mut Game, &EffectCtx) -> Option<String>;
struct Simple(ApplyFn);
impl Effect for Simple {
    fn validate(&self, def: &EffectDef, _: &Ruleset) -> Res {
        if def.amount == 0 {
            return Err("needs a non-zero amount".into());
        }
        Ok(())
    }
    fn apply(&self, g: &mut Game, c: &EffectCtx) -> Option<String> {
        (self.0)(g, c)
    }
}
struct VictoryStep;
impl Effect for VictoryStep {
    fn validate(&self, def: &EffectDef, _: &Ruleset) -> Res {
        if def.target != "space" {
            return Err("target must be `space`".into());
        }
        Ok(())
    }
    fn apply(&self, g: &mut Game, c: &EffectCtx) -> Option<String> {
        g.s.player_mut(c.actor).space_steps += c.def.amount as i32;
        Some("A stage of the Starward project is complete".into())
    }
}

pub type EffectRegistry = BTreeMap<String, Box<dyn Effect>>;

pub fn registry() -> &'static EffectRegistry {
    static R: OnceLock<EffectRegistry> = OnceLock::new();
    R.get_or_init(|| {
        let mut m: EffectRegistry = BTreeMap::new();
        let simple: [(&str, ApplyFn); 15] = [
            ("gain_gold", |g, c| {
                g.s.player_mut(c.actor).gold += c.def.amount * SCALE;
                Some(format!("+{} Gold", c.def.amount))
            }),
            ("gain_influence", |g, c| {
                g.s.player_mut(c.actor).influence += c.def.amount * SCALE;
                Some(format!("+{} Influence", c.def.amount))
            }),
            ("infamy", |g, c| {
                g.add_infamy(c.actor, c.def.amount as i32);
                Some(format!("{:+} infamy", c.def.amount))
            }),
            ("gain_science", |g, c| {
                let n = c.def.amount * g.speed().cost_pct / 100;
                g.add_research(c.actor, TreeKind::Tech, n * SCALE);
                Some(format!("+{n} Science"))
            }),
            ("gain_culture", |g, c| {
                let n = c.def.amount * g.speed().cost_pct / 100;
                g.s.player_mut(c.actor).lifetime.culture += n * SCALE;
                g.add_research(c.actor, TreeKind::Civic, n * SCALE);
                Some(format!("+{n} Culture"))
            }),
            ("gain_production", |g, c| {
                let id = city_or_capital(g, c)?;
                let n = c.def.amount * g.speed().cost_pct / 100;
                g.s.cities.get_mut(&id)?.overflow += n * SCALE;
                Some(format!("+{n} Production"))
            }),
            ("city_growth", |g, c| {
                let id = city_or_capital(g, c)?;
                let city = g.s.cities.get_mut(&id)?;
                city.pop += c.def.amount as u32;
                let name = city.name.clone();
                g.recompute_city(id);
                Some(format!("{name} grows"))
            }),
            ("reveal_map", |g, c| {
                let t = c.tile?;
                for x in g.s.grid.range(t, c.def.amount as i32) {
                    g.s.player_mut(c.actor).explored.set(x);
                }
                Some("Old maps reveal the land around".into())
            }),
            ("reveal_city", |g, c| {
                let city = g.s.cities.get(&c.city?)?;
                let owner = g.s.player(city.owner);
                let next = city.queue.first().map_or("nothing".to_string(), |i| g.item_name(i));
                let msg = format!(
                    "{}: population {}, building {next}, loyalty {}. Treasury {} Gold, income {}",
                    city.name,
                    city.pop,
                    city.loyalty,
                    owner.gold / SCALE,
                    owner.income.gold / SCALE
                );
                for x in g.s.grid.range(city.tile, 4) {
                    g.s.player_mut(c.actor).explored.set(x);
                }
                Some(msg)
            }),
            ("steal_gold", |g, c| {
                let owner = g.s.cities.get(&c.city?)?.owner;
                let v = g.s.player(owner);
                let take = ((v.gold - v.reserved_gold).max(0) * c.def.amount / 100).min(400 * SCALE);
                g.s.player_mut(owner).gold -= take;
                g.s.player_mut(c.actor).gold += take;
                Some(format!("Stole {} Gold", take / SCALE))
            }),
            ("steal_tech", |g, c| {
                let owner = g.s.cities.get(&c.city?)?.owner;
                let mine = g.known_bases(c.actor, TreeKind::Tech);
                let tree = g.rs.tree(&g.s.player(c.actor).civ, TreeKind::Tech);
                let mut opts: Vec<(i64, Id, String)> = g
                    .known_bases(owner, TreeKind::Tech)
                    .difference(&mine)
                    .filter_map(|b| tree.by_base(b))
                    .filter(|n| g.can_research(c.actor, TreeKind::Tech, &n.id))
                    .map(|n| (n.cost, n.id.clone(), n.name.clone()))
                    .collect();
                opts.sort();
                let (_, id, name) = opts.pop()?;
                let gain = g.research_cost(c.actor, TreeKind::Tech, &id) * SCALE * c.def.amount / 100;
                *g.s.player_mut(c.actor).research[0].progress.entry(id).or_default() += gain;
                Some(format!("Stole notes on {name} ({}% of its cost)", c.def.amount))
            }),
            ("sabotage_production", |g, c| {
                let city = g.s.cities.get_mut(&c.city?)?;
                let id = city.queue.first()?.id().to_string();
                let lost = city.progress.get(&id).copied().unwrap_or(0) * c.def.amount.min(100) / 100;
                *city.progress.entry(id).or_default() -= lost;
                Some(format!("Destroyed {} Production", lost / SCALE))
            }),
            ("pillage_around", |g, c| {
                let city = g.s.cities.get(&c.city?)?;
                let mut tiles: Vec<_> =
                    city.tiles.iter().copied().filter(|&t| g.s.tile(t).improvement.is_some() && !g.s.tile(t).pillaged).collect();
                g.s.rng.shuffle(&mut tiles);
                tiles.truncate(c.def.amount as usize);
                let n = tiles.len();
                tiles.into_iter().for_each(|t| g.s.tile_mut(t).pillaged = true);
                Some(format!("{n} improvements wrecked"))
            }),
            ("damage_walls", |g, c| {
                let city = g.s.cities.get_mut(&c.city?)?;
                city.walls = (city.walls - c.def.amount as i32).max(0);
                Some("Walls breached".into())
            }),
            ("loyalty", |g, c| {
                let max = g.rs.rules().loyalty.max;
                let city = g.s.cities.get_mut(&c.city?)?;
                city.loyalty = (city.loyalty + c.def.amount as i32).clamp(1, max);
                Some(format!("Loyalty in {} is now {}", city.name, city.loyalty))
            }),
        ];
        for (k, f) in simple {
            m.insert(k.into(), Box::new(Simple(f)));
        }
        m.insert("victory_step".into(), Box::new(VictoryStep));
        m
    })
}

fn city_or_capital(g: &Game, c: &EffectCtx) -> Option<CityId> {
    c.city.or(g.s.player(c.actor).capital)
}

impl Game {
    /// Runs effects in order and logs their summary to the actor.
    pub fn run_effects(&mut self, list: &[EffectDef], actor: PlayerId, city: Option<CityId>, tile: Option<TileId>) -> Vec<String> {
        let mut out = vec![];
        for def in list {
            let ctx = EffectCtx { def, actor, city, tile };
            if let Some(m) = registry()[&def.kind].apply(self, &ctx) {
                out.push(m);
            }
        }
        if !out.is_empty() {
            let mut ev = Ev::new("effect", format!("{}.", out.join("; "))).by(actor).private();
            if let Some(t) = tile.or_else(|| city.and_then(|c| Some(self.s.cities.get(&c)?.tile))) {
                ev = ev.at(t);
            }
            self.emit(ev);
        }
        out
    }

    /// Unit command: use a one-shot ability. The unit is spent.
    pub fn cmd_ability(&mut self, p: PlayerId, id: UnitId, ability: &str) -> Res {
        let u = self.own_unit(p, id)?;
        let a = self.udef(u).abilities.iter().find(|a| a.id == ability).ok_or("this unit cannot do that")?.clone();
        crate::ensure!(u.moves > 0, "no movement left this turn");
        let tile = u.tile;
        let city = self.s.city_at(tile).filter(|c| c.owner == p).map(|c| c.id);
        crate::ensure!(!a.in_own_city || city.is_some(), "must stand in one of your cities");
        let name = self.udef(u).name.clone();
        self.remove_unit(id);
        self.emit(Ev::new("ability", format!("{name}: {}.", a.name)).by(p).at(tile));
        self.run_effects(&a.effects, p, city, Some(tile));
        Ok(())
    }
}
