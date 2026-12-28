//! The unknown fortress: rare, silent and centuries ahead of whoever finds it. Everything about
//! it lives in `rules.toml` under `[stronghold]`. It never attacks a neutral; it answers those
//! who declare war on it, and forgets them once they leave.
use crate::game::*;
use crate::hex::TileId;
use crate::modifiers::Stat;
use crate::ruleset::*;
use crate::state::*;

impl Game {
    pub fn city_hp_max(&self, c: &City) -> i32 {
        self.rs.rules().city.hp + self.city_stat(c, Stat::CityHp).add
    }

    pub(crate) fn raise_stronghold(&mut self, t: TileId) {
        let Some(r) = self.rs.rules().stronghold.clone() else { return };
        let Some(p) = self.s.players.iter().find(|p| p.kind == PlayerKind::Ancient).map(|p| p.id) else { return };
        let id = self.found_city_at(p, t);
        let walls = self.rs.building(&r.building).walls;
        let c = self.s.cities.get_mut(&id).unwrap();
        c.buildings.insert(r.building.clone());
        c.walls = walls;
        let hp = self.city_hp_max(&self.s.cities[&id]);
        self.s.cities.get_mut(&id).unwrap().hp = hp;
        let shore: Vec<TileId> = self.s.grid.neighbors(t).filter(|&n| !self.is_water(n)).collect();
        for n in std::iter::once(t).chain(shore).take(r.guards) {
            self.spawn_unit(p, &r.guard, n);
        }
        self.recompute_player(p);
        self.refresh_vision(p);
    }

    /// Phase 6 for the fortress: answer enemies in range, otherwise stand still.
    pub(crate) fn run_stronghold(&mut self, p: PlayerId) {
        let Some(calm) = self.rs.rules().stronghold.as_ref().map(|r| r.calm_distance) else { return };
        for cid in self.city_ids(p) {
            let c = &self.s.cities[&cid];
            let home = c.tile;
            if self.city_can_strike(c) {
                let near = self.s.grid.range(home, self.rs.rules().city.strike_range);
                if let Some(t) = near.into_iter().find(|&t| self.hostile_at(p, t)) {
                    let _ = self.cmd_city_strike(p, cid, t);
                }
            }
            let foes: Vec<PlayerId> = self.s.enemies_of(p).collect();
            for f in foes {
                let since = self.s.relation(p, f).and_then(|r| r.war.as_ref()).map_or(0, |w| w.since);
                let close = self.s.units_of(f).any(|u| self.is_military(u) && self.s.grid.distance(u.tile, home) <= calm);
                // Fleets need time to arrive, so a fresh declaration is not forgotten at once.
                if !close && self.s.turn > since + 12 {
                    self.s.relation_mut(p, f).war = None;
                    self.emit(Ev::new("stronghold_sleeps", "The lights behind the unknown walls go out, one by one.").by(f).vs(p).at(home).private());
                }
            }
        }
        let units: Vec<UnitId> = self.s.units_of(p).map(|u| u.id).collect();
        for u in units {
            let _ = self.cmd_stance(p, u, Some(Order::Fortify));
        }
    }

    /// Whoever takes it learns its name and keeps what is inside.
    pub(crate) fn claim_stronghold(&mut self, p: PlayerId, id: CityId) {
        let Some(r) = self.rs.rules().stronghold.clone() else { return };
        let c = self.s.cities.get_mut(&id).unwrap();
        c.name = r.true_name.clone();
        c.occupied = 0;
        c.loyalty = 100;
        let tile = c.tile;
        self.s.wonders.insert(r.building.clone(), id);
        let pl = self.s.player_mut(p);
        pl.gold += r.prize.gold * SCALE;
        pl.influence += r.prize.influence * SCALE;
        for (tree, v) in [(TreeKind::Tech, r.prize.science), (TreeKind::Civic, r.prize.culture)] {
            pl.research[tree as usize].pool += v * SCALE;
        }
        let text = format!("{} takes the unknown fortress. The first chamber bears a name: {}.", self.pname(p), r.true_name);
        self.emit(Ev::new("stronghold_taken", text).by(p).at(tile).everyone().with("building", r.building));
        self.recompute_player(p);
        self.refresh_vision(p);
    }
}
