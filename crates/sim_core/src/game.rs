//! `Game`: a ruleset plus a state plus the events produced since they were last drained.

use crate::bits::Bits;
use crate::hex::TileId;
use crate::modifiers::{Ctx, Flag, Modifier, Stat, Total};
use crate::rng::Rng;
use crate::ruleset::*;
use crate::state::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// A resolved fact. `(turn, seq)` is the storage key; `seen_by` is the audience bitmask,
/// decided at the moment it happened so later redaction never has to guess.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Event {
    pub turn: u32,
    pub seq: u32,
    pub kind: String,
    pub seen_by: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actor: Option<PlayerId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<PlayerId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tile: Option<TileId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<TileId>,
    pub text: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub data: BTreeMap<String, Value>,
    /// Who may know each location in the event: masks for `tile`, `to`, then every `path` node.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub places: Vec<u32>,
}

impl Event {
    /// The event as `p` may see it (`None` = omniscient), or nothing if they missed it.
    /// Locations they could not see are cut out; the masks themselves never leave the server.
    pub fn redacted(&self, p: Option<PlayerId>) -> Option<Value> {
        let mut e = self.clone();
        if let Some(p) = p {
            if e.seen_by >> p & 1 == 0 {
                return None;
            }
            let ok = |i: usize| self.places.get(i).is_none_or(|m| m >> p & 1 == 1);
            if let Some(Value::Array(path)) = e.data.get_mut("path") {
                let mut i = 1;
                path.retain(|_| {
                    i += 1;
                    ok(i)
                });
                let end = |v: Option<&Value>| v.and_then(|v| v.as_u64()).map(|v| v as TileId);
                (e.tile, e.to) = (end(path.first()), end(path.last()));
            } else {
                e.tile = e.tile.filter(|_| ok(0));
                e.to = e.to.filter(|_| ok(1));
            }
        }
        let mut v = serde_json::to_value(&e).unwrap();
        let o = v.as_object_mut().unwrap();
        o.remove("seen_by");
        o.remove("places");
        Some(v)
    }
}

enum Audience {
    /// Actor, target, and anyone who can currently see the tiles involved.
    Sight,
    /// Actor and target only.
    Private,
    /// Everyone who has met the actor.
    Known,
    Everyone,
}

/// Event builder.
pub struct Ev {
    e: Event,
    aud: Audience,
}
impl Ev {
    pub fn new(kind: &str, text: impl Into<String>) -> Self {
        Ev {
            e: Event {
                turn: 0,
                seq: 0,
                kind: kind.into(),
                seen_by: 0,
                actor: None,
                target: None,
                tile: None,
                to: None,
                text: text.into(),
                data: BTreeMap::new(),
                places: vec![],
            },
            aud: Audience::Sight,
        }
    }
    pub fn by(mut self, p: PlayerId) -> Self {
        self.e.actor = Some(p);
        self
    }
    pub fn vs(mut self, p: PlayerId) -> Self {
        self.e.target = Some(p);
        self
    }
    pub fn at(mut self, t: TileId) -> Self {
        self.e.tile = Some(t);
        self
    }
    pub fn to(mut self, t: TileId) -> Self {
        self.e.to = Some(t);
        self
    }
    pub fn with(mut self, k: &str, v: impl Into<Value>) -> Self {
        self.e.data.insert(k.into(), v.into());
        self
    }
    pub fn private(mut self) -> Self {
        self.aud = Audience::Private;
        self
    }
    pub fn known(mut self) -> Self {
        self.aud = Audience::Known;
        self
    }
    pub fn everyone(mut self) -> Self {
        self.aud = Audience::Everyone;
        self
    }
}

pub type Res<T = ()> = Result<T, String>;
pub fn fail<T>(msg: impl Into<String>) -> Res<T> {
    Err(msg.into())
}
/// `ensure!(cond, "message {}", x)` -> early `Err`.
#[macro_export]
macro_rules! ensure {
    ($c:expr, $($m:tt)*) => { if !$c { return Err(format!($($m)*)); } };
}

#[derive(Clone)]
pub struct Game {
    pub rs: Arc<Ruleset>,
    pub s: GameState,
    pub events: Vec<Event>,
    /// Sums already worked out; never part of the match.
    pub memo: crate::memo::Memo,
}

impl Game {
    pub fn resume(rs: Arc<Ruleset>, s: GameState) -> Game {
        Game { rs, s, events: vec![], memo: Default::default() }
    }
    /// Generates the map, places everyone and opens turn 1.
    pub fn new(rs: Arc<Ruleset>, config: MatchConfig) -> Res<Game> {
        let size = rs.rules().map_size.iter().find(|m| m.id == config.map_size).ok_or("unknown map size")?.clone();
        ensure!(rs.rules().speed.iter().any(|s| s.id == config.speed), "unknown game speed");
        let n = config.slots.len();
        ensure!((1..=size.max_players as usize).contains(&n), "{} fits 1 to {} players", size.name, size.max_players);
        for s in &config.slots {
            ensure!(rs.src.civs.contains_key(&s.civ), "unknown civilisation `{}`", s.civ);
        }
        let world = crate::mapgen::generate(&rs, &config, &size)?;
        let bits = Bits::new(world.grid.len());
        let player = |id: usize, name: String, kind: PlayerKind, civ: Id| Player {
            id: id as PlayerId,
            name,
            kind,
            civ,
            difficulty: rs.rules().ai.difficulty.iter().find(|d| d.id == "settler").unwrap_or(&rs.rules().ai.difficulty[0]).id.clone(),
            human: false,
            bot_controlled: true,
            alive: true,
            phase: TurnPhase::PeaceSimultaneous,
            ready: false,
            military_locked: false,
            gold: 0,
            influence: 0,
            reserved_gold: 0,
            research: Default::default(),
            caps: BTreeSet::new(),
            explored: bits.clone(),
            visible: bits.clone(),
            memory: BTreeMap::new(),
            met: BTreeSet::new(),
            capital: None,
            cities_named: 0,
            settlers_built: 0,
            weariness: 0,
            lifetime: Yields::default(),
            income: Yields::default(),
            upkeep: 0,
            religion: None,
            tenets: vec![],
            ideology: None,
            great_points: 0,
            great_count: 0,
            diplo_points: 0,
            overlord: None,
            timed: vec![],
            minor: None,
            stats: Stats::default(),
            space_steps: 0,
            score: 0,
            might: 0,
            victory_hold: BTreeMap::new(),
            spy_offences: BTreeMap::new(),
            laws: BTreeMap::new(),
            law_after: 0,
            crisis: None,
            crisis_after: 0,
            faced: BTreeSet::new(),
            looming: vec![],
            vows: vec![],
            infamy: 0,
            openings: vec![],
            offered: BTreeSet::new(),
            practised: BTreeSet::new(),
            alert: BTreeMap::new(),
            faced_at: BTreeMap::new(),
            struck: None,
        };
        let eco = &rs.rules().economy;
        let mut players = vec![];
        for (i, s) in config.slots.iter().enumerate() {
            let mut p = player(i, s.name.clone(), PlayerKind::Major, s.civ.clone());
            p.human = s.human;
            p.bot_controlled = !s.human;
            if rs.rules().ai.difficulty.iter().any(|d| d.id == s.difficulty) {
                p.difficulty = s.difficulty.clone();
            } else {
                p.difficulty = "prince".into();
            }
            p.gold = eco.start_gold * SCALE;
            p.influence = eco.start_influence * SCALE;
            players.push(p);
        }
        for (city, _) in &world.minors {
            let c = &rs.src.minors.city[*city];
            let mut p = player(players.len(), c.name.clone(), PlayerKind::Minor, NO_CIV.into());
            p.minor = Some(MinorState { kind: c.kind.clone(), ..Default::default() });
            players.push(p);
        }
        players.push(player(players.len(), "Free Cities".into(), PlayerKind::Free, NO_CIV.into()));
        if world.stronghold.is_some() {
            let name = rs.rules().stronghold.as_ref().unwrap().name.clone();
            players.push(player(players.len(), name, PlayerKind::Ancient, NO_CIV.into()));
        }
        ensure!(players.len() <= 32, "too many players");

        let seed = config.seed;
        let mut g = Game {
            events: vec![], memo: Default::default(),
            s: GameState {
                schema_version: SCHEMA_VERSION,
                ruleset_hash: rs.hash.clone(),
                config,
                rng: Rng::fork(seed, "sim", 0, 0),
                turn: 1,
                next_id: 0,
                grid: world.grid,
                tiles: world.tiles,
                players,
                units: BTreeMap::new(),
                cities: BTreeMap::new(),
                relations: BTreeMap::new(),
                deals: BTreeMap::new(),
                obligations: vec![],
                routes: BTreeMap::new(),
                spies: BTreeMap::new(),
                congress: Congress { next: rs.rules().congress.first_after, ..Default::default() },
                war_order: vec![],
                war_groups: vec![],
                wonders: BTreeMap::new(),
                religions_founded: BTreeSet::new(),
                outcome: None,
                natural_found: BTreeSet::new(),
                event_seq: 0,
                fronts: vec![],
                omen: None,
                omen_last: 0,
                works: BTreeMap::new(),
            },
            rs: rs.clone(),
        };
        for i in 0..g.s.players.len() as PlayerId {
            g.recompute_caps(i);
        }
        for (i, &start) in world.starts.iter().enumerate() {
            for kind in &rs.rules().mapgen.start_units {
                let kind = rs.unit_for(&g.s.players[i].civ, kind).to_string();
                g.spawn_unit(i as PlayerId, &kind, start);
            }
        }
        for (k, &(_, tile)) in world.minors.iter().enumerate() {
            let p = (n + k) as PlayerId;
            g.found_city_at(p, tile);
            for kind in &rs.rules().mapgen.minor_start_units {
                g.spawn_unit(p, kind, tile);
            }
        }
        if let Some(t) = world.stronghold {
            g.raise_stronghold(t);
        }
        for a in 0..n as PlayerId {
            let mates: Vec<PlayerId> = g.s.side(a).into_iter().filter(|&m| m != a).collect();
            g.s.player_mut(a).met.extend(mates);
        }
        for i in 0..g.s.players.len() as PlayerId {
            g.refresh_vision(i);
        }
        g.emit(Ev::new("turn", "The first dawn.").everyone());
        Ok(g)
    }

    /// SHA-256 over the canonical JSON of the state.
    pub fn state_hash(&self) -> String {
        hash_state(&self.s)
    }

    pub fn emit(&mut self, ev: Ev) {
        let Ev { mut e, aud } = ev;
        let mut mask = 0u32;
        for p in [e.actor, e.target].into_iter().flatten() {
            mask |= 1 << p;
        }
        for p in &self.s.players {
            let sees = |t: Option<TileId>| t.is_some_and(|t| p.visible.get(t));
            let add = match aud {
                Audience::Everyone => true,
                Audience::Private => false,
                Audience::Known => e.actor.is_some_and(|a| p.met.contains(&a)) || e.target.is_some_and(|a| p.met.contains(&a)),
                Audience::Sight => sees(e.tile) || sees(e.to),
            };
            if add {
                mask |= 1 << p.id;
            }
        }
        // Moves and fights show only what was in sight; news of the world names places its
        // audience has at least explored; private reports are complete.
        if e.tile.is_some() && !matches!(aud, Audience::Private) {
            let spots = [e.tile, e.to].into_iter().map(|t| t.or(e.tile));
            let path: Vec<Option<TileId>> = e.data.get("path").and_then(|v| v.as_array()).into_iter().flatten().map(|v| v.as_u64().map(|x| x as TileId)).collect();
            e.places = spots
                .chain(path)
                .map(|t| {
                    let t = t.unwrap_or(0);
                    let mut m = e.actor.map_or(0, |a| 1 << a);
                    for p in &self.s.players {
                        if if matches!(aud, Audience::Sight) { p.visible.get(t) } else { p.explored.get(t) } {
                            m |= 1 << p.id;
                        }
                    }
                    m
                })
                .collect();
        }
        e.turn = self.s.turn;
        e.seq = self.s.event_seq;
        e.seen_by = mask;
        self.s.event_seq += 1;
        self.events.push(e);
    }

    // ---------- lookups ----------

    pub fn civ(&self, p: PlayerId) -> Option<&CivDef> {
        self.rs.src.civs.get(&self.s.player(p).civ)
    }
    pub fn pname(&self, p: PlayerId) -> String {
        match self.civ(p) {
            Some(c) => c.name.clone(),
            None => self.s.player(p).name.clone(),
        }
    }
    pub fn has_cap(&self, p: PlayerId, cap: &str) -> bool {
        self.s.player(p).caps.contains(cap)
    }
    pub fn has_caps(&self, p: PlayerId, caps: &[String]) -> bool {
        caps.iter().all(|c| self.has_cap(p, c))
    }
    pub fn speed(&self) -> &SpeedDef {
        self.rs.rules().speed.iter().find(|s| s.id == self.s.config.speed).unwrap()
    }
    pub fn season(&self) -> &SeasonDef {
        self.season_clock().0
    }
    /// The season, how many turns of it are left (this one included), and its full length.
    pub fn season_clock(&self) -> (&SeasonDef, u32, u32) {
        let e = &self.rs.src.environment;
        let len = |s: &SeasonDef| s.turns.unwrap_or(e.season_length).max(1);
        let mut at = (self.s.turn - 1) % e.season.iter().map(len).sum::<u32>();
        for s in &e.season {
            if at < len(s) {
                return (s, len(s) - at, len(s));
            }
            at -= len(s);
        }
        unreachable!("the remainder is smaller than the year")
    }
    /// How hard this season turned out. The same for everyone, drawn from the seed, one a year.
    pub fn hardship(&self) -> Option<&HardshipDef> {
        self.hardship_of(self.season(), self.year())
    }
    /// Whole years gone by.
    pub fn year(&self) -> u32 {
        let e = &self.rs.src.environment;
        (self.s.turn - 1) / e.season.iter().map(|s| s.turns.unwrap_or(e.season_length).max(1)).sum::<u32>().max(1)
    }
    fn hardship_of<'a>(&self, s: &'a SeasonDef, year: u32) -> Option<&'a HardshipDef> {
        let open: Vec<&HardshipDef> = s.hardship.iter().filter(|h| year >= h.from_year && h.weight > 0).collect();
        let all = open.iter().map(|h| h.weight).sum::<i32>();
        if all == 0 {
            return None;
        }
        let mut at = crate::rng::Rng::fork(self.s.config.seed, "hardship", year as u64, 0).below(all as u32) as i32;
        open.into_iter().find(|h| {
            at -= h.weight;
            at < 0
        })
    }
    /// The hard season on its way and the turns left until it starts, once the signs can be read.
    pub fn forecast(&self) -> Option<(&HardshipDef, u32)> {
        let (now, left, _) = self.season_clock();
        let e = &self.rs.src.environment;
        let i = e.season.iter().position(|s| s.id == now.id)?;
        let last = i + 1 == e.season.len();
        let next = &e.season[(i + 1) % e.season.len()];
        (left <= next.forecast).then_some(())?;
        Some((self.hardship_of(next, self.year() + u32::from(last))?, left))
    }
    pub fn difficulty(&self, p: PlayerId) -> &DifficultyDef {
        let d = &self.rs.rules().ai.difficulty;
        d.iter().find(|x| x.id == self.s.player(p).difficulty).unwrap_or(&d[0])
    }
    pub fn known_nodes(&self, p: PlayerId, k: TreeKind) -> impl Iterator<Item = &NodeDef> {
        let pl = self.s.player(p);
        let tree = self.rs.tree(&pl.civ, k);
        pl.research[k as usize].known.iter().filter_map(move |id| tree.nodes.get(id))
    }
    pub fn era(&self, p: PlayerId) -> u8 {
        self.summed(p).era
    }
    pub fn unit(&self, u: UnitId) -> Res<&Unit> {
        self.s.units.get(&u).ok_or_else(|| "no such unit".into())
    }
    pub fn own_unit(&self, p: PlayerId, u: UnitId) -> Res<&Unit> {
        self.unit(u).ok().filter(|x| x.owner == p).ok_or_else(|| "that is not your unit".into())
    }
    pub fn own_city(&self, p: PlayerId, c: CityId) -> Res<&City> {
        self.s.cities.get(&c).filter(|x| x.owner == p).ok_or_else(|| "that is not your city".into())
    }
    pub fn udef(&self, u: &Unit) -> &UnitDef {
        self.rs.unit(&u.kind)
    }
    pub fn uclass(&self, u: &Unit) -> &ClassDef {
        self.rs.class_of(&u.kind)
    }
    pub fn is_military(&self, u: &Unit) -> bool {
        matches!(self.uclass(u).layer, Layer::Military | Layer::Air)
    }
    pub fn unit_has(&self, u: &Unit, tag: &str) -> bool {
        self.uclass(u).tags.iter().chain(&self.udef(u).tags).any(|t| t == tag)
            || u.promotions.iter().any(|p| self.rs.promotions[p].tags.iter().any(|t| t == tag))
    }
    pub fn has_agreement_tag(&self, a: PlayerId, b: PlayerId, tag: &str) -> bool {
        // Teammates enjoy the friendly half of every treaty without signing anything.
        if self.s.allied(a, b) && ["open_borders", "shares_vision", "embassy", "defensive"].contains(&tag) {
            return true;
        }
        self.s.relation(a, b).is_some_and(|r| {
            r.agreements.keys().any(|id| self.rs.agreement(id).is_some_and(|d| d.tags.iter().any(|t| t == tag)))
        })
    }

    // ---------- capabilities & modifiers ----------

    pub fn recompute_caps(&mut self, p: PlayerId) {
        let mut caps: BTreeSet<String> = BTreeSet::new();
        for k in [TreeKind::Tech, TreeKind::Civic] {
            caps.extend(self.known_nodes(p, k).flat_map(|n| n.grants.iter().cloned()));
        }
        if let Some(c) = self.civ(p) {
            caps.extend(c.grants.iter().cloned());
        }
        for c in self.s.cities_of(p) {
            caps.extend(c.buildings.iter().flat_map(|b| self.rs.building(b).grants.iter().cloned()));
        }
        self.s.player_mut(p).caps = caps;
    }

    /// Every empire-wide modifier with a human-readable source.
    pub fn player_mods(&self, p: PlayerId) -> Vec<(&str, &Modifier)> {
        fn push<'a>(out: &mut Vec<(&'a str, &'a Modifier)>, src: &'a str, mods: &'a [Modifier]) {
            out.extend(mods.iter().map(|m| (src, m)));
        }
        let mut out = vec![];
        let pl = self.s.player(p);
        if let Some(c) = self.civ(p) {
            push(&mut out, &c.trait_name, &c.modifiers);
        }
        for k in [TreeKind::Tech, TreeKind::Civic] {
            for n in self.known_nodes(p, k) {
                push(&mut out, &n.name, &n.modifiers);
            }
        }
        for c in self.s.cities_of(p) {
            for b in &c.buildings {
                let b = self.rs.building(b);
                push(&mut out, &b.name, &b.empire);
            }
        }
        for (_, d) in self.standing_works(p) {
            push(&mut out, &d.name, &d.empire);
        }
        for d in [&pl.religion, &pl.ideology].into_iter().flatten().filter_map(|d| self.rs.doctrine(d)) {
            push(&mut out, &d.name, &d.empire);
        }
        for t in pl.tenets.iter().filter_map(|t| self.rs.tenet(t)) {
            push(&mut out, &t.name, &t.empire);
        }
        for t in &pl.timed {
            push(&mut out, &t.source, &t.mods);
        }
        for l in pl.laws.iter().filter_map(|(c, l)| self.rs.law(c, l)) {
            push(&mut out, &l.name, &l.modifiers);
        }
        if let Some(s) = self.standing(p).filter(|_| pl.kind == PlayerKind::Major) {
            push(&mut out, &s.name, &s.modifiers);
        }
        for o in self.s.majors().filter(|o| o.id != p) {
            if let Some(r) = self.s.relation(p, o.id) {
                for a in r.agreements.keys().filter_map(|a| self.rs.agreement(a)) {
                    push(&mut out, &a.name, &a.modifiers);
                }
            }
        }
        if pl.kind == PlayerKind::Major {
            let mf = &self.rs.src.minors;
            for m in self.s.players.iter().filter(|m| m.alive) {
                let Some(ms) = &m.minor else { continue };
                let Some(kind) = mf.kind.iter().find(|k| k.id == ms.kind) else { continue };
                if ms.suzerain == Some(p) {
                    push(&mut out, &m.name, &kind.suzerain);
                }
                if ms.influence.get(&p).copied().unwrap_or(0) * 2 >= mf.suzerain_threshold {
                    push(&mut out, &m.name, &kind.friend);
                }
            }
        }
        out
    }

    pub fn player_total(&self, p: PlayerId, stat: Stat, ctx: &Ctx) -> Total {
        self.summed(p).total(stat, ctx)
    }

    pub fn unit_mods(&self, u: &Unit) -> Vec<(&str, &Modifier)> {
        let mut out = self.player_mods(u.owner);
        let (d, c) = (self.udef(u), self.uclass(u));
        out.extend(c.modifiers.iter().map(|m| (c.name.as_str(), m)));
        out.extend(d.modifiers.iter().map(|m| (d.name.as_str(), m)));
        for p in &u.promotions {
            let p = &self.rs.promotions[p];
            out.extend(p.modifiers.iter().map(|m| (p.name.as_str(), m)));
        }
        out
    }

    /// Baseline context for a unit where it stands.
    pub fn unit_ctx(&self, u: &Unit) -> Ctx<'_> {
        self.unit_ctx_in(u, self.era(u.owner))
    }
    fn unit_ctx_in(&self, u: &Unit, era: u8) -> Ctx<'_> {
        let t = self.s.tile(u.tile);
        let mut ctx = Ctx {
            class: &self.udef_static(&u.kind).class,
            domain: self.rs.class_of(&u.kind).domain.as_str(),
            feature: t.feature.map_or("", |f| &self.rs.feature(f).id),
            terrain: &self.rs.terrain(t.terrain).id,
            season: &self.season().id,
            era,
            ..Default::default()
        };
        let rough = self.is_rough(u.tile);
        ctx.set(Flag::Rough, rough);
        ctx.set(Flag::Open, !rough);
        ctx.set(Flag::Fortified, u.fortified > 0);
        ctx.set(Flag::WoundedSelf, u.hp < 100);
        let friendly = t.owner.is_some_and(|o| o == u.owner || self.has_agreement_tag(o, u.owner, "open_borders"));
        ctx.set(Flag::FriendlyLand, friendly);
        ctx.set(Flag::ForeignLand, t.owner.is_some() && !friendly);
        ctx
    }
    fn udef_static(&self, id: &str) -> &UnitDef {
        self.rs.unit(id)
    }
    pub fn unit_stat(&self, u: &Unit, stat: Stat) -> Total {
        self.unit_stat_under(&self.summed(u.owner), u, stat)
    }
    /// For whole armies: `of` is the memo of the unit's owner, looked up once.
    fn unit_stat_under(&self, of: &crate::memo::Standing, u: &Unit, stat: Stat) -> Total {
        let (d, c) = (self.udef(u), self.uclass(u));
        let own = || d.modifiers.iter().chain(&c.modifiers).chain(u.promotions.iter().flat_map(|p| &self.rs.promotions[p].modifiers));
        if !of.touches(stat) && !own().any(|m| m.stat == stat) {
            return Total::default();
        }
        let ctx = self.unit_ctx_in(u, of.era);
        of.total(stat, &ctx) + Total::of(own(), stat, &ctx)
    }
    pub fn max_moves(&self, u: &Unit) -> i32 {
        let base = if u.embarked {
            self.rs.rules().movement.embarked_moves + self.unit_stat(u, Stat::EmbarkedMoves).add
        } else {
            self.udef(u).moves + self.unit_stat(u, Stat::Moves).add
        };
        base.max(1) * MOVE
    }
    pub fn unit_range(&self, u: &Unit) -> i32 {
        let d = self.udef(u);
        if d.ranged == 0 {
            1
        } else {
            d.range + self.unit_stat(u, Stat::Range).add
        }
    }

    // ---------- terrain ----------

    pub fn is_water(&self, t: TileId) -> bool {
        self.rs.terrain(self.s.tile(t).terrain).water
    }
    pub fn is_rough(&self, t: TileId) -> bool {
        self.is_rough_tile(self.s.tile(t))
    }
    pub fn is_rough_tile(&self, t: &Tile) -> bool {
        t.elev == Elevation::Hill || t.feature.is_some_and(|f| self.rs.feature(f).rough)
    }
    pub fn is_harsh(&self, t: TileId) -> bool {
        let tile = self.s.tile(t);
        let terr = self.rs.terrain(tile.terrain);
        (terr.harsh && tile.feature.is_none())
            || tile.feature.is_some_and(|f| self.rs.feature(f).harsh)
            || self.season().harsh_terrains.contains(&terr.id)
    }
    pub fn is_coastal(&self, t: TileId) -> bool {
        self.s.grid.neighbors(t).any(|n| self.is_water(n))
    }
    pub fn has_fresh_water(&self, t: TileId) -> bool {
        self.s.tile(t).rivers != 0
            || self.s.grid.neighbors(t).any(|n| self.s.tile(n).feature.is_some_and(|f| self.rs.feature(f).id == "oasis"))
    }
    /// Resource as known to `p` (hidden until its capability is held).
    /// Military strength as the world reckons it. Published once a turn to civilisations that
    /// have met, and rounded, so it hints at an army's size without counting its soldiers or
    /// giving away what just happened in the fog. Bots judge rivals by this same number.
    pub fn reckon_might(&self, p: PlayerId) -> i64 {
        let raw: i64 =
            self.s.units_of(p).filter(|u| self.is_military(u)).map(|u| (self.udef(u).strength.max(self.udef(u).ranged) as i64).pow(2) * u.hp as i64 / 1000).sum();
        let step = [5, 20, 50, 200, 500].into_iter().rfind(|s| raw >= s * 10).unwrap_or(5);
        (raw + step / 2) / step * step
    }
    pub fn natural_wonder(&self, t: TileId) -> Option<&NaturalWonderDef> {
        self.rs.feature(self.s.tile(t).feature?).natural_wonder.as_ref()
    }
    pub fn seen_resource(&self, p: PlayerId, t: TileId) -> Option<&ResourceDef> {
        let r = self.rs.resource(self.s.tile(t).resource?);
        r.reveal.as_ref().is_none_or(|c| self.has_cap(p, c)).then_some(r)
    }

    // ---------- units ----------

    pub fn layer_free(&self, t: TileId, layer: Layer, except: UnitId) -> bool {
        layer == Layer::Air || !self.s.units_at(t).any(|o| o.id != except && self.uclass(o).layer == layer)
    }

    /// Places a new unit at `at` or the closest legal tile.
    pub fn spawn_unit(&mut self, p: PlayerId, kind: &str, at: TileId) -> Option<UnitId> {
        let class = self.rs.class_of(kind).clone();
        let spot = (0..=4).flat_map(|r| {
            let mut v = self.s.grid.range(at, r);
            v.retain(|&t| self.s.grid.distance(at, t) == r);
            v
        });
        let tile = spot.into_iter().find(|&t| {
            let ti = self.s.tile(t);
            let own_city = self.s.city_at(t).is_some_and(|c| c.owner == p);
            let terrain_ok = match class.domain {
                Domain::Air => own_city,
                Domain::Land => !self.is_water(t) && ti.elev != Elevation::Mountain,
                Domain::Sea => (self.is_water(t) && !self.rs.terrain(ti.terrain).deep) || (own_city && self.is_coastal(t)),
            };
            let foreign = self.s.units_at(t).any(|u| u.owner != p) || self.s.city_at(t).is_some_and(|c| c.owner != p);
            terrain_ok && !foreign && self.layer_free(t, class.layer, 0)
        })?;
        let id = self.s.new_id();
        let charges = self.rs.unit(kind).charges;
        let mut u = Unit {
            id,
            owner: p,
            kind: kind.into(),
            tile,
            hp: 100,
            moves: 0,
            xp: 0,
            explored: 0,
            level: 1,
            promotions: vec![],
            fortified: 0,
            setup: false,
            attacks: 0,
            formation: 0,
            charges,
            fatigue: 0,
            supplied: true,
            embarked: false,
            reserve: 0,
            order: None,
            acted: false,
            alarmed: false,
        };
        u.moves = self.max_moves(&u);
        self.s.units.insert(id, u);
        Some(id)
    }

    pub fn remove_unit(&mut self, id: UnitId) {
        if let Some(u) = self.s.units.remove(&id) {
            // A sunk carrier takes its wing with it.
            if self.rs.class_of(&u.kind).tags.iter().any(|t| t == "carries_air") {
                let lost: Vec<_> =
                    self.s.units_at(u.tile).filter(|a| a.owner == u.owner && self.uclass(a).layer == Layer::Air).map(|a| a.id).collect();
                if self.s.city_at(u.tile).is_none() {
                    lost.into_iter().for_each(|a| {
                        self.s.units.remove(&a);
                    });
                }
            }
        }
    }

    pub fn grant_xp(&mut self, id: UnitId, base: i32) {
        let Some(u) = self.s.units.get(&id) else { return };
        if self.rs.class_of(&u.kind).tree.is_none() {
            return;
        }
        let mut pct = self.unit_stat(u, Stat::Xp).pct;
        if let Some(c) = self.s.city_at(u.tile) {
            pct += Total::of(c.buildings.iter().flat_map(|b| &self.rs.building(b).modifiers), Stat::Xp, &Ctx::default()).pct;
        }
        let x = self.rs.rules().xp.clone();
        let u = self.s.units.get_mut(&id).unwrap();
        u.xp += (base * (100 + pct) / 100).max(1);
        while u.level < x.max_level && u.xp >= xp_for_level(&x, u.level + 1) {
            u.level += 1;
        }
    }

    /// Promotions the unit may pick right now.
    pub fn promotion_choices(&self, u: &Unit) -> Vec<&PromotionDef> {
        if u.promotions.len() as i32 >= u.level - 1 {
            return vec![];
        }
        let Some(tree) = &self.uclass(u).tree else { return vec![] };
        self.rs
            .promotions
            .values()
            .filter(|p| {
                p.tree == *tree
                    && !u.promotions.contains(&p.id)
                    && (p.requires.is_empty() || p.requires.iter().any(|r| u.promotions.contains(r)))
                    && (!p.elite || u.level >= self.rs.rules().xp.elite_level)
            })
            .collect()
    }

    // ---------- vision ----------

    fn blocks_sight(&self, t: TileId, from_high: bool) -> bool {
        let tile = self.s.tile(t);
        match tile.elev {
            Elevation::Mountain => true,
            e => !from_high && (e == Elevation::Hill || tile.feature.is_some_and(|f| self.rs.feature(f).blocks_sight)),
        }
    }

    pub fn has_line_of_sight(&self, from: TileId, to: TileId) -> bool {
        let high = self.s.tile(from).elev != Elevation::Flat;
        self.s.grid.clear_between(from, to, |m| !self.blocks_sight(m, high))
    }

    /// What weather and omens do to eyes on this tile.
    fn sky_sight(&self, t: TileId) -> i32 {
        self.weather_at(t).map_or(0, |w| w.sight) + self.omen().map_or(0, |o| o.sight)
    }

    pub fn unit_sight(&self, u: &Unit) -> i32 {
        self.unit_sight_under(&self.summed(u.owner), u)
    }
    fn unit_sight_under(&self, of: &crate::memo::Standing, u: &Unit) -> i32 {
        let hill = i32::from(self.s.tile(u.tile).elev == Elevation::Hill);
        (self.udef(u).sight + self.unit_stat_under(of, u, Stat::Sight).add + hill + self.season().sight + self.sky_sight(u.tile)).max(1)
    }

    /// Recomputes what `p` sees; updates exploration, tile memory and first contact.
    /// Returns how many tiles were newly explored.
    pub fn refresh_vision(&mut self, p: PlayerId) -> u32 {
        let mut vis = Bits::new(self.s.grid.len());
        let mut viewers = vec![p];
        viewers.extend(self.s.players.iter().map(|o| o.id).filter(|&o| {
            o != p && (self.has_agreement_tag(p, o, "shares_vision") || self.s.player(o).minor.as_ref().is_some_and(|m| m.suzerain == Some(p)))
        }));
        for v in viewers {
            for c in self.s.cities_of(v) {
                for &t in &c.tiles {
                    vis.set(t);
                }
                for t in self.s.grid.range(c.tile, 2) {
                    vis.set(t);
                }
            }
            let of = self.summed(v);
            for u in self.s.units_of(v) {
                let r = self.unit_sight_under(&of, u);
                for t in self.s.grid.range(u.tile, r) {
                    if !vis.get(t) && self.has_line_of_sight(u.tile, t) {
                        vis.set(t);
                    }
                }
            }
        }
        // Crews report from their own building sites.
        for w in self.s.works.values().filter(|w| w.owner == p) {
            w.tiles.iter().for_each(|&t| {
                vis.set(t);
            });
        }
        for sp in self.s.spies.values().filter(|x| x.owner == p && !x.travelling && x.captured_by.is_none()) {
            if let Some(c) = sp.city.and_then(|c| self.s.cities.get(&c)) {
                self.s.grid.range(c.tile, 1).into_iter().for_each(|t| {
                    vis.set(t);
                });
            }
        }
        // Embassies keep each other's capital in view.
        for o in self.s.majors().filter(|o| o.id != p && self.has_agreement_tag(p, o.id, "embassy")) {
            if let Some(c) = o.capital.and_then(|c| self.s.cities.get(&c)) {
                vis.set(c.tile);
            }
        }

        let mut met = BTreeSet::new();
        let mut memory = std::mem::take(&mut self.s.player_mut(p).memory);
        let major = self.s.player(p).kind == PlayerKind::Major;
        let found: Vec<TileId> = vis.iter().filter(|&t| major && !self.s.player(p).explored.get(t) && self.natural_wonder(t).is_some()).collect();
        for t in vis.iter() {
            let tile = self.s.tile(t);
            let city = self.s.city_at(t).map(|c| (c.id, c.name.clone(), c.pop, c.owner));
            if let Some(o) = tile.owner {
                met.insert(o);
            }
            let m = TileMemory {
                owner: tile.owner,
                improvement: tile.improvement,
                pillaged: tile.pillaged,
                road: tile.road,
                site: tile.site,
                feature: tile.feature,
                span: tile.span,
                city,
            };
            if m == TileMemory::default() {
                memory.remove(&t);
            } else {
                memory.insert(t, m);
            }
        }
        met.extend(self.s.units.values().filter(|u| vis.get(u.tile)).map(|u| u.owner));
        let pl = self.s.player_mut(p);
        pl.memory = memory;
        let before = pl.explored.count();
        pl.explored.union(&vis);
        let gained = pl.explored.count() - before;
        pl.visible = vis;
        if !self.s.works.is_empty() {
            self.note_works(p);
        }
        met.remove(&p);
        // The unknown fortress is met by seeing its walls, not its waters, and never introduces itself.
        let keep = self.s.players.iter().find(|o| o.kind == PlayerKind::Ancient).map(|o| o.id);
        if let Some(k) = keep {
            if k == p {
                met.clear();
            } else if !self.s.cities_of(k).any(|c| self.s.player(p).visible.get(c.tile)) {
                met.remove(&k);
            }
        }
        let pl = self.s.player(p);
        let fresh: Vec<_> = met.difference(&pl.met).copied().collect();
        for t in found {
            self.discover(p, t);
        }
        for o in fresh {
            self.meet(p, o);
        }
        gained
    }

    /// First sight of a natural wonder. Whoever sees it before anyone else is rewarded.
    fn discover(&mut self, p: PlayerId, t: TileId) {
        let f = self.rs.feature(self.s.tile(t).feature.unwrap());
        let (id, name, w) = (f.id.clone(), f.name.clone(), f.natural_wonder.clone().unwrap());
        let first = self.s.natural_found.insert(t);
        let mut text = format!("{} discovers {name}.", self.pname(p));
        if first {
            let r = w.first;
            let pl = self.s.player_mut(p);
            pl.gold += r.gold * SCALE;
            pl.influence += r.influence * SCALE;
            for (tree, v) in [(TreeKind::Tech, r.science), (TreeKind::Civic, r.culture)] {
                pl.research[tree as usize].pool += v * SCALE;
            }
            text.push_str(" No one has seen it before.");
        }
        self.emit(Ev::new("natural_wonder", text).by(p).at(t).private().with("feature", id).with("first", first));
    }

    pub fn meet(&mut self, a: PlayerId, b: PlayerId) {
        let new = self.s.player_mut(a).met.insert(b);
        self.s.player_mut(b).met.insert(a);
        let kinds = [self.s.player(a).kind, self.s.player(b).kind];
        if kinds.contains(&PlayerKind::Ancient) {
            let (p, keep) = if kinds[0] == PlayerKind::Ancient { (b, a) } else { (a, b) };
            let tile = self.s.cities_of(keep).next().map(|c| c.tile);
            if let (true, PlayerKind::Major, Some(t)) = (new, self.s.player(p).kind, tile) {
                let text = "A fortress stands on an island no chart has ever shown. No banner flies over it.";
                self.emit(Ev::new("stronghold_found", text).by(p).vs(keep).at(t).private());
            }
            return;
        }
        if new && !kinds.contains(&PlayerKind::Free) && kinds.contains(&PlayerKind::Major) {
            let text = format!("{} and {} make first contact.", self.pname(a), self.pname(b));
            self.emit(Ev::new("contact", text).by(a).vs(b).private());
        }
    }

    /// Can `p` see this unit right now, accounting for stealth and detectors?
    pub fn unit_visible_to(&self, p: PlayerId, u: &Unit) -> bool {
        if u.owner == p {
            return true;
        }
        if !self.s.player(p).visible.get(u.tile) {
            return false;
        }
        !self.unit_has(u, "stealth")
            || self.s.units_of(p).any(|o| {
                let d = self.s.grid.distance(o.tile, u.tile);
                d <= 1 || (d <= self.unit_sight(o) && self.unit_has(o, "detects"))
            })
            || self.s.cities_of(p).any(|c| self.s.grid.distance(c.tile, u.tile) <= 1)
    }

    // ---------- scoring helpers ----------

    pub fn tech_count(&self, p: PlayerId, k: TreeKind) -> usize {
        self.s.player(p).research[k as usize].known.len()
    }

    pub fn compute_score(&self, p: PlayerId) -> i64 {
        let r = &self.rs.src.victory.score;
        let pl = self.s.player(p);
        let (mut cities, mut pop) = (0, 0);
        for c in self.s.cities_of(p) {
            cities += 1;
            pop += c.pop as i64;
        }
        let wonders = self.s.wonders.values().filter(|c| self.s.cities.get(c).is_some_and(|c| c.owner == p)).count() as i64;
        cities * r.per_city
            + pop * r.per_pop
            + self.tech_count(p, TreeKind::Tech) as i64 * r.per_tech
            + self.tech_count(p, TreeKind::Civic) as i64 * r.per_civic
            + (wonders + self.standing_works(p).count() as i64) * r.per_wonder
            + pl.lifetime.culture / SCALE * r.per_100_culture / 100
            + pl.stats.kills * r.per_kill
    }
}

pub fn hash_state(s: &GameState) -> String {
    hash_bytes(&serde_json::to_vec(s).expect("state serialises"))
}
pub fn hash_bytes(b: &[u8]) -> String {
    Sha256::digest(b).iter().map(|b| format!("{b:02x}")).collect()
}

/// Total XP needed to reach `level` (level 1 is free).
pub fn xp_for_level(x: &XpRules, level: i32) -> i32 {
    x.level_step * (level - 1) * level / 2
}
