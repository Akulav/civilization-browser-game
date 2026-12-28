//! Fog-of-war redaction. The server only ever sends the output of `Game::view`; nothing a
//! player has not earned the right to know is serialised in the first place.

use crate::game::*;
use crate::hex::TileId;
use crate::ruleset::*;
use crate::state::*;
use serde_json::{json, Map, Value};

fn opt(v: Option<u8>) -> i32 {
    v.map_or(-1, |x| x as i32)
}

impl Game {
    /// `Some(p)`: exactly what `p` may know. `None`: omniscient (finished matches, exports).
    pub fn view(&self, pov: Option<PlayerId>) -> Value {
        let sees = |t: TileId| pov.is_none_or(|p| self.s.player(p).visible.get(t));
        let knows = |o: PlayerId| pov.is_none_or(|p| p == o || self.s.player(p).met.contains(&o));

        let tiles: Vec<Value> = (0..self.s.grid.len() as TileId).map(|t| self.view_tile(pov, t)).collect();

        let mut units = Map::new();
        for u in self.s.units.values() {
            if pov.is_none_or(|p| self.unit_visible_to(p, u)) {
                units.insert(u.id.to_string(), self.view_unit(u, pov.is_none_or(|p| p == u.owner)));
            }
        }
        let mut cities = Map::new();
        for c in self.s.cities.values() {
            let own = pov.is_none_or(|p| p == c.owner);
            if own || sees(c.tile) {
                cities.insert(c.id.to_string(), self.view_city(c, own));
            }
        }
        if let Some(p) = pov {
            // Cities remembered from earlier visits, clearly marked as stale.
            for (t, m) in &self.s.player(p).memory {
                if let (Some((id, name, pop, owner)), false) = (&m.city, sees(*t)) {
                    // Who built it never changes, so telling it gives nothing away; a city that is gone keeps quiet.
                    let real = self.s.cities.get(id);
                    let founder = real.map_or(*owner, |c| c.founder);
                    let seat = real.is_some_and(|c| c.original_capital_of == Some(*owner));
                    cities.entry(id.to_string()).or_insert_with(|| json!({"id": id, "name": name, "pop": pop, "owner": owner, "founder": founder, "capital": seat, "tile": t, "stale": true}));
                }
            }
        }
        let players: Vec<Value> = self
            .s
            .players
            .iter()
            .map(|p| {
                if pov.is_none_or(|v| v == p.id) {
                    self.view_self(p)
                } else if knows(p.id) {
                    self.view_other(pov.unwrap(), p)
                } else {
                    // Seat readiness is public; identity is not. The unknown fortress hides among the city-states.
                    let kind = if p.kind == PlayerKind::Ancient { PlayerKind::Minor } else { p.kind };
                    json!({"id": p.id, "met": false, "kind": kind, "ready": p.ready, "alive": p.alive})
                }
            })
            .collect();

        let mut relations = vec![];
        for (k, r) in &self.s.relations {
            let (a, b) = ((k >> 8) as PlayerId, (k & 255) as PlayerId);
            if !(knows(a) && knows(b)) || (r.war.is_none() && r.agreements.is_empty() && r.grievances == [0, 0] && r.denounced.is_none()) {
                continue;
            }
            relations.push(json!({"a": a, "b": b, "war": r.war, "agreements": r.agreements, "grievances": r.grievances, "denounced": r.denounced, "accused": r.accused}));
        }
        let mine = |a: PlayerId, b: PlayerId| pov.is_none_or(|p| p == a || p == b);
        let deals: Vec<&Deal> = self.s.deals.values().filter(|d| mine(d.from, d.to)).collect();
        let obligations: Vec<&Obligation> = self.s.obligations.iter().filter(|d| mine(d.from, d.to)).collect();
        let routes: Vec<Value> = self
            .s
            .routes
            .values()
            .filter_map(|r| {
                let own = pov.is_none_or(|p| p == r.owner);
                let to_us = pov.is_some_and(|p| self.s.cities.get(&r.to).is_some_and(|c| c.owner == p));
                if own || to_us {
                    return Some(json!(r));
                }
                // Foreign caravans: only the stretch in sight, no manifest.
                let path: Vec<TileId> = r.path.iter().copied().filter(|&t| sees(t)).collect();
                (!path.is_empty()).then(|| json!({"id": r.id, "owner": r.owner, "path": path}))
            })
            .collect();
        let spies: Vec<Value> = self
            .s
            .spies
            .values()
            .filter_map(|s| {
                if pov.is_none_or(|p| p == s.owner) {
                    Some(json!(s))
                } else if s.captured_by == pov {
                    Some(json!({"id": s.id, "owner": s.owner, "name": s.name, "level": s.level, "captured_by": s.captured_by}))
                } else {
                    None
                }
            })
            .collect();
        let congress = {
            let c = &self.s.congress;
            let session = c.session.as_ref().map(|s| {
                let voted: Vec<PlayerId> = s.votes.keys().copied().collect();
                let my = pov.and_then(|p| s.votes.get(&p));
                json!({"resolution": s.resolution, "closes": s.closes, "options": s.target_options, "voted": voted, "mine": my})
            });
            json!({"next": c.next, "session": session, "history": c.history})
        };
        let groups: Vec<&WarGroup> = self.s.war_groups.iter().filter(|g| g.members.iter().any(|&m| knows(m))).collect();
        let wonders: Map<String, Value> = self
            .s
            .wonders
            .iter()
            .map(|(w, c)| (w.clone(), json!(self.s.cities.get(c).map(|c| c.owner).filter(|&o| knows(o)))))
            .collect();
        // A foreign work shows as it looked when last seen, on ground the viewer has explored.
        let works: Vec<Value> = self.s.works.values().filter_map(|w| {
            let own = pov.is_none_or(|p| p == w.owner);
            let look = if own || w.tiles.iter().any(|&t| sees(t)) { w.look() } else { *w.seen.get(&pov?)? };
            let tiles: Vec<Option<TileId>> = w.tiles.iter().map(|&t| Some(t).filter(|&t| pov.is_none_or(|p| self.s.player(p).explored.get(t)))).collect();
            let mut v = json!({"id": w.id, "owner": w.owner, "kind": w.kind, "city": w.city, "tiles": tiles, "dir": w.dir, "look": look});
            if own {
                v.as_object_mut().unwrap().extend(json!({"cost": w.cost, "progress": w.progress, "effort": w.effort, "driven": w.driven, "halted": w.halted, "broken": w.broken, "begun": w.begun, "done": w.done}).as_object().unwrap().clone());
            }
            Some(v)
        }).collect();
        let (season, season_left, season_length) = self.season_clock();
        // Only weather over land and sea somebody has charted; the rest of the sky is unknown to them.
        let sky: Vec<&Front> = self.s.fronts.iter().filter(|f| pov.is_none_or(|p| self.s.player(p).explored.get(f.tile))).collect();
        json!({
            "turn": self.s.turn,
            "turn_limit": self.speed().turn_limit,
            "season": season.id,
            "season_left": season_left,
            "season_length": season_length,
            "pov": pov,
            "ruleset_hash": self.s.ruleset_hash,
            "w": self.s.grid.w,
            "h": self.s.grid.h,
            "tiles": tiles,
            "units": units,
            "cities": cities,
            "players": players,
            "relations": relations,
            "deals": deals,
            "obligations": obligations,
            "routes": routes,
            "spies": spies,
            "congress": congress,
            "war_groups": groups,
            "wonders": wonders,
            "sky": sky,
            "works": works,
            "omen": self.s.omen,
            "hardship": self.hardship().map(|h| &h.id),
            "forecast": self.forecast().map(|(h, n)| json!([h.id, n])),
            "religions": self.s.religions_founded,
            "religion_slots": self.religion_slots(),
            "outcome": self.s.outcome,
        })
    }

    /// `null` when unexplored, else
    /// `[terrain, elevation, feature, resource, improvement, flags, road, rivers, owner, city, span]`
    /// with flags: 1 visible, 2 pillaged, 4 site, 8 silt.
    fn view_tile(&self, pov: Option<PlayerId>, t: TileId) -> Value {
        let ti = self.s.tile(t);
        let (visible, mem) = match pov {
            None => (true, None),
            Some(p) => {
                let pl = self.s.player(p);
                if !pl.explored.get(t) {
                    return Value::Null;
                }
                (pl.visible.get(t), pl.memory.get(&t))
            }
        };
        let resource = match pov {
            None => ti.resource,
            Some(p) => self.seen_resource(p, t).and(ti.resource),
        };
        let blank = TileMemory { feature: ti.feature, ..Default::default() };
        let (feature, improvement, pillaged, site, road, owner, city, span) = if visible {
            (ti.feature, ti.improvement, ti.pillaged, ti.site, ti.road, ti.owner, ti.city, ti.span)
        } else {
            let m = mem.unwrap_or(&blank);
            (m.feature, m.improvement, m.pillaged, m.site, m.road, m.owner, None, m.span)
        };
        let flags = i32::from(visible) | i32::from(pillaged) << 1 | i32::from(site) << 2 | i32::from(visible && ti.silt > 0) << 3;
        json!([
            ti.terrain,
            ti.elev as u8,
            opt(feature),
            opt(resource),
            opt(improvement),
            flags,
            road,
            ti.rivers,
            opt(owner),
            city.map_or(-1, |c| c as i64),
            span
        ])
    }

    fn view_unit(&self, u: &Unit, own: bool) -> Value {
        let mut v = json!({
            "id": u.id, "owner": u.owner, "kind": u.kind, "tile": u.tile, "hp": u.hp,
            "formation": u.formation, "embarked": u.embarked, "fortified": u.fortified > 0,
        });
        if own {
            let m = v.as_object_mut().unwrap();
            let choices: Vec<&str> = self.promotion_choices(u).iter().map(|p| p.id.as_str()).collect();
            let up = self.upgrade_target(u).map(|d| json!({"to": d.id, "cost": self.upgrade_price(u, d)}));
            let xp = &self.rs.rules().xp;
            for (k, x) in [
                ("moves", json!(u.moves)),
                ("max_moves", json!(self.max_moves(u))),
                ("range", json!(self.unit_range(u))),
                ("xp", json!(u.xp)),
                ("xp_next", json!(xp_for_level(xp, u.level + 1))),
                ("level", json!(u.level)),
                ("promotions", json!(u.promotions)),
                ("choices", json!(choices)),
                ("upgrade", json!(up)),
                ("setup", json!(u.setup)),
                ("attacks", json!(u.attacks)),
                ("charges", json!(u.charges)),
                ("fatigue", json!(u.fatigue)),
                ("supplied", json!(u.supplied)),
                ("reserve", json!(u.reserve)),
                ("order", json!(u.order)),
            ] {
                m.insert(k.into(), x);
            }
        }
        v
    }

    fn view_city(&self, c: &City, own: bool) -> Value {
        let mut v = json!({
            "id": c.id, "name": c.name, "owner": c.owner, "founder": c.founder, "tile": c.tile, "pop": c.pop,
            "hp": c.hp, "hp_max": self.city_hp_max(c), "walls": c.walls, "strength": self.city_strength(c),
            "capital": self.s.player(c.owner).capital == Some(c.id), "original_capital_of": c.original_capital_of,
            "doctrine": c.doctrine, "holy": c.holy, "loyalty": c.loyalty, "blockaded": c.blockaded, "occupied": c.occupied,
        });
        if own {
            let m = v.as_object_mut().unwrap();
            let current = c.queue.first().map(|i| {
                json!({"item": i, "cost": self.item_cost(c, i), "progress": c.progress.get(i.id()).copied().unwrap_or(0) + c.overflow, "rush": self.rush_price(c, i)})
            });
            for (k, x) in [
                ("food", json!(c.food)),
                ("surplus", json!(self.food_surplus(c))),
                ("growth_need", json!(self.growth_needed(c.pop) * SCALE)),
                ("queue", json!(c.queue)),
                ("current", json!(current)),
                ("buildings", json!(c.buildings)),
                ("tiles", json!(c.tiles)),
                ("worked", json!(c.worked)),
                ("focus", json!(c.focus)),
                ("loyalty_delta", json!(c.loyalty_delta)),
                ("happiness", json!(c.happiness)),
                ("mood", json!(self.happy_band(c.happiness).name)),
                ("border", json!(c.border)),
                ("border_need", json!(self.border_cost(c) * SCALE)),
                ("pressure", json!(c.pressure)),
                ("can_strike", json!(self.city_can_strike(c))),
                ("purpose", json!(c.purpose)),
                ("room", json!([self.lots_taken(c).len(), self.city_room(c)])),
                ("harvest", json!(self.harvest_pct(c))),
                ("guard", json!(self.catch_chance(c, 1))),
                ("rushed", json!(c.rushed)),
                ("yields", json!(c.yields.array())),
            ] {
                m.insert(k.into(), x);
            }
        }
        v
    }

    fn view_other(&self, me: PlayerId, p: &Player) -> Value {
        // How close a rival is, to the nearest 5%: enough to react to, without printing
        // their treasury or city sizes.
        let rivals: Vec<(Id, Value)> = if p.kind == PlayerKind::Major {
            self.victory_progress(p.id).into_iter().map(|(id, v)| (id, json!({"percent": v.percent / 5 * 5, "detail": "", "met": v.met}))).collect()
        } else {
            vec![]
        };
        let sessions = json!({
            "id": p.id, "met": true, "name": p.name, "kind": p.kind, "civ": p.civ, "alive": p.alive, "human": p.human,
            "bot": p.bot_controlled, "phase": p.phase, "ready": p.ready, "score": p.score, "era": self.era(p.id),
            "religion": p.religion, "ideology": p.ideology, "overlord": p.overlord, "diplo_points": p.diplo_points,
            "cities": self.s.cities_of(p.id).count(), "victory": rivals, "might": p.might, "techs": self.tech_count(p.id, TreeKind::Tech), "team": self.s.team(p.id), "infamy": p.infamy, "laws": p.laws,
        });
        let mut v = sessions;
        if let Some(m) = &p.minor {
            let quests: Vec<&Quest> = m.quests.iter().filter(|q| q.player == me).collect();
            v["minor"] = json!({"kind": m.kind, "suzerain": m.suzerain, "influence": m.influence.get(&me).copied().unwrap_or(0), "quests": quests,
                "top": m.influence.values().max().copied().unwrap_or(0)});
        }
        v
    }

    fn view_self(&self, p: &Player) -> Value {
        let costs = |k: TreeKind| -> Map<String, Value> {
            let known = &p.research[k as usize].known;
            self.rs.tree(&p.civ, k).order.iter().filter(|n| !known.contains(*n)).map(|n| (n.clone(), json!(self.research_cost(p.id, k, n)))).collect()
        };
        let mut v = json!({
            "id": p.id, "met": true, "name": p.name, "kind": p.kind, "civ": p.civ, "alive": p.alive, "human": p.human,
            "bot": p.bot_controlled, "phase": p.phase, "ready": p.ready, "score": p.score, "era": self.era(p.id),
            "religion": p.religion, "tenets": p.tenets, "ideology": p.ideology, "overlord": p.overlord, "diplo_points": p.diplo_points,
            "cities": self.s.cities_of(p.id).count(), "might": p.might, "techs": self.tech_count(p.id, TreeKind::Tech), "team": self.s.team(p.id),
            "sprawl": self.sprawl(p.id),
        });
        if p.kind == PlayerKind::Major {
            let luxuries: Vec<(&str, i64, i64)> = self
                .rs
                .src
                .terrain
                .resource
                .iter()
                .zip(self.resource_ledgers(p.id))
                .filter(|(r, _)| r.kind != ResourceKind::Bonus)
                .map(|(r, (h, u))| (r.id.as_str(), h, u))
                .filter(|x| x.1 > 0 || x.2 > 0)
                .collect();
            let charters: Vec<&str> = self.open_charters(p.id).into_iter().map(|c| c.id.as_str()).collect();
            let crisis = p.crisis.as_ref().and_then(|c| {
                let d = self.rs.crisis(&c.id)?;
                let blocked: Vec<Option<String>> = d.choice.iter().map(|h| self.choice_blocked(p.id, h)).collect();
                let (city, foe) = self.crisis_names(p.id, c);
                let price: Vec<[i64; 2]> = d.choice.iter().map(|h| [self.crisis_scale(p.id, h.gold), self.crisis_scale(p.id, h.influence)]).collect();
                Some(json!({"id": c.id, "until": c.until, "blocked": blocked, "city": city, "at": c.city.and_then(|x| self.s.cities.get(&x)).map(|x| x.tile), "foe": foe, "price": price, "scale": self.crisis_scale(p.id, 100)}))
            });
            // Groundwork still missing: how much of it there is, by technology.
            let practice: Map<String, Value> = if self.rs.rules().pacing.unpractised_pct == 0 {
                Map::new()
            } else {
                let (have, tree) = (self.tally(p.id), self.rs.tree(&p.civ, TreeKind::Tech));
                self.rs.src.techs.practice.iter().filter(|x| !p.practised.contains(&x.node)).filter_map(|x| {
                    let n = tree.by_base(&x.node).filter(|n| !p.research[0].known.contains(&n.id))?;
                    Some((n.id.clone(), json!([x.count.iter().filter_map(|k| have.get(k)).sum::<i64>().min(x.amount), x.amount, x.text])))
                }).collect()
            };
            let vows: Vec<Value> = p
                .vows
                .iter()
                .filter_map(|v| {
                    let d = self.vow_def(v)?;
                    Some(json!({"text": d.text, "until": v.until, "now": self.vow_metric(p.id, d.test) - if d.test == VowTest::Buildings || d.test == VowTest::Retake { v.base } else { 0 }, "need": d.amount, "kept": self.vow_kept(p.id, v, d)}))
                })
                .collect();
            let extra = json!({
                "gold": p.gold, "reserved_gold": p.reserved_gold, "influence": p.influence, "income": p.income.array(), "upkeep": p.upkeep,
                "locked": p.military_locked, "weariness": p.weariness, "lifetime": p.lifetime.array(), "capital": p.capital,
                "caps": p.caps, "tech": p.research[0], "civic": p.research[1],
                "tech_costs": costs(TreeKind::Tech), "civic_costs": costs(TreeKind::Civic),
                "resources": luxuries, "great_points": p.great_points, "great_cost": self.great_cost(p.id) * SCALE,
                "trade_capacity": self.trade_capacity(p.id), "trade_used": self.trade_used(p.id), "spy_capacity": self.spy_capacity(p.id),
                "infamy": p.infamy, "laws": p.laws, "law_after": p.law_after, "charters": charters, "crisis": crisis, "vows": vows,
                "practice": practice, "alert": p.alert,
                "openings": p.openings, "work_share": self.work_share(p.id), "work_power": self.s.cities_of(p.id).filter(|c| c.occupied == 0).map(|c| c.yields.production).sum::<i64>(),
                "timed": p.timed, "stats": p.stats, "space_steps": p.space_steps, "victory": self.victory_progress(p.id), "spy_offences": p.spy_offences,
            });
            v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        }
        if let Some(m) = &p.minor {
            v["minor"] = json!({"kind": m.kind, "suzerain": m.suzerain, "influence": 0, "quests": [], "top": 0});
        }
        v
    }

    /// Everything the city screen needs: buildable items with prices and purchasable tiles.
    pub fn city_details(&self, p: PlayerId, id: CityId) -> Res<Value> {
        let c = self.own_city(p, id)?;
        let per = (c.yields.production * (100 - if c.occupied > 0 { 0 } else { self.work_share(p) }) / 100).max(1);
        let options: Vec<Value> = self
            .build_options(c)
            .into_iter()
            .map(|i| {
                let cost = self.item_cost(c, &i);
                let left = (cost * SCALE - c.progress.get(i.id()).copied().unwrap_or(0)).max(0);
                json!({"item": i, "cost": cost, "turns": (left + per - 1) / per, "rush": self.rush_price(c, &i)})
            })
            .collect();
        let radius = self.rs.rules().city.border_radius;
        let tiles: Vec<(TileId, i64)> = self
            .s
            .grid
            .range(c.tile, radius)
            .into_iter()
            .filter(|&t| self.s.tile(t).owner.is_none() && self.s.grid.neighbors(t).any(|n| self.s.tile(n).city == Some(id)))
            .map(|t| (t, self.tile_price(c, t)))
            .collect();
        let work: Vec<(TileId, [i64; 6])> = c.tiles.iter().map(|&t| (t, self.tile_yields(p, t).array())).collect();
        let pressure: Vec<(PlayerId, i64)> = self.pressure_at(c.tile).into_iter().filter(|(o, _)| *o == p || self.s.player(p).met.contains(o)).collect();
        Ok(json!({"city": id, "options": options, "tiles": tiles, "yields": work, "pressure": pressure, "next_tile": self.next_border_tile(c), "no_room": self.waiting_for_room(c)}))
    }

    /// What a tile is worth to `p`, going by what they have seen of it: yields, the cost of entering
    /// in hundredths of a move, and how much it helps a defender. Nothing for land they never saw.
    pub fn land(&self, p: PlayerId, t: TileId) -> Option<([i64; 6], i32, i32)> {
        let pl = self.s.player(p);
        if t as usize >= self.s.grid.len() || !pl.explored.get(t) {
            return None;
        }
        let mut k = self.tile_known(p, t).into_owned();
        if !pl.visible.get(t) {
            k.silt = 0;
        }
        let mut y = self.yields_of(p, t, &k).array();
        // A wonder of nature nobody has told them about must not show in the numbers beside it.
        if k.elev != Elevation::Mountain {
            for w in self.s.grid.neighbors(t).filter(|&n| !pl.explored.get(n)).filter_map(|n| self.natural_wonder(n)) {
                y.iter_mut().zip(w.aura.array()).for_each(|(a, b)| *a -= b);
            }
        }
        let r = self.rs.rules();
        let (m, c) = (&r.movement, &r.combat);
        let cost = if self.is_rough_tile(&k) { m.rough_cost + self.season().rough_move_cost } else { 0 } + MOVE;
        let mut defense = if k.elev == Elevation::Hill { c.hill_defense } else { 0 } + k.feature.map_or(0, |f| self.rs.feature(f).defense);
        if !k.pillaged && k.owner.is_none_or(|o| !self.s.at_war(o, p)) {
            defense += k.improvement.map_or(0, |i| self.rs.improvement(i).defense);
            if self.span(Some(p), t) == crate::works::BULWARK {
                defense += self.rs.src.projects.bulwark_defense;
            }
        }
        Some((y, cost, defense))
    }

    /// Diplomacy screen: treaties on offer, casus belli available, spare resources.
    pub fn diplomacy_details(&self, p: PlayerId, t: PlayerId) -> Res<Value> {
        crate::ensure!((t as usize) < self.s.players.len() && self.s.player(p).met.contains(&t), "you have not met them");
        let cbs: Vec<&str> =
            self.rs.src.diplomacy.casus_belli.iter().filter(|c| self.casus_belli_ok(p, t, c)).map(|c| c.id.as_str()).collect();
        let offers: Vec<Value> = self
            .rs
            .src
            .diplomacy
            .agreement
            .iter()
            .filter(|a| a.id != "truce")
            .map(|a| {
                let d = Deal { id: 0, from: p, to: t, give: vec![DealItem::Agreement { id: a.id.clone() }], take: vec![], accepted: false, created: 0 };
                json!({"id": a.id, "blocked": self.check_deal(&d).err()})
            })
            .collect();
        let war = self.can_declare_war(p, t).err();
        let spare = |x: PlayerId| -> Vec<(String, i64)> {
            self.rs
                .src
                .terrain
                .resource
                .iter()
                .zip(self.resource_ledgers(x))
                .filter(|(r, _)| r.kind != ResourceKind::Bonus)
                .map(|(r, (h, u))| (r.id.clone(), h - u))
                .filter(|x| x.1 > 0)
                .collect()
        };
        let theirs = if self.s.player(t).kind == PlayerKind::Major { spare(t) } else { vec![] };
        Ok(json!({"target": t, "casus_belli": cbs, "war_blocked": war, "agreements": offers, "mine": spare(p), "theirs": theirs}))
    }
}
