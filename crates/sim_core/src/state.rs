//! The complete serialisable game state. Ordered containers only: iteration order is part
//! of determinism. Accumulated quantities (gold, science, production...) are hundredths.

use crate::bits::Bits;
use crate::hex::{Grid, TileId};
use crate::modifiers::Modifier;
use crate::rng::Rng;
use crate::ruleset::{Id, Yields};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub type PlayerId = u8;
pub type UnitId = u32;
pub type CityId = u32;

pub const SCALE: i64 = 100;
pub const MOVE: i32 = 100;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SlotConfig {
    pub name: String,
    pub civ: Id,
    pub human: bool,
    #[serde(default)]
    pub difficulty: Id,
    /// Seats with the same number share sight, wars and victory.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<u8>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MatchConfig {
    pub seed: u64,
    pub map_size: Id,
    /// A `map_type` id, `random`, or empty for the plain generator.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub map_type: Id,
    pub speed: Id,
    pub slots: Vec<SlotConfig>,
    /// Victory condition ids that are switched off for this match.
    #[serde(default)]
    pub disabled_victories: BTreeSet<Id>,
    #[serde(default = "yes")]
    pub disasters: bool,
    #[serde(default = "yes")]
    pub religions: bool,
    #[serde(default = "yes")]
    pub minors: bool,
    /// The unknown fortress: `always`, `never`, or empty to leave it to chance.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub stronghold: String,
}
fn nought(v: &i64) -> bool {
    *v == 0
}
fn yes() -> bool {
    true
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Elevation {
    #[default]
    Flat,
    Hill,
    Mountain,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tile {
    pub terrain: u8,
    pub elev: Elevation,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feature: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resource: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub improvement: Option<u8>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub pillaged: bool,
    /// 0 none, 1 road, 2 pillaged road.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub road: u8,
    /// Bitmask of edges (hex direction index) carrying a river.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rivers: u8,
    /// Unexplored ruin or relic.
    #[serde(default, skip_serializing_if = "is_false")]
    pub site: bool,
    /// What a mega project made of this tile, see `works.rs`.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub span: u8,
    /// Extra food left behind by floods.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub silt: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<PlayerId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub city: Option<CityId>,
}
fn is_false(b: &bool) -> bool {
    !*b
}
fn is_zero(b: &u8) -> bool {
    *b == 0
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "t")]
pub enum Order {
    Goto { to: TileId },
    Sleep,
    Fortify,
    Explore,
    /// A builder choosing its own work; `to` is where it is headed.
    Automate { to: Option<TileId> },
    /// A worker laying road all the way to a tile.
    Road { to: TileId },
    /// Dug in like `Fortify`, but only until the wounds have closed.
    Heal,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Unit {
    pub id: UnitId,
    pub owner: PlayerId,
    pub kind: Id,
    pub tile: TileId,
    pub hp: i32,
    /// Hundredths of a movement point.
    pub moves: i32,
    pub xp: i32,
    /// Fractional XP from exploration.
    pub explored: i32,
    pub level: i32,
    pub promotions: Vec<Id>,
    pub fortified: u8,
    /// Siege units must be set up (costs the turn's remaining move) before firing.
    pub setup: bool,
    pub attacks: u8,
    /// 0 single, 1 corps, 2 army.
    pub formation: u8,
    pub charges: u8,
    pub fatigue: u8,
    pub supplied: bool,
    pub embarked: bool,
    /// Emergency self-heals converted from excess XP on upgrade.
    pub reserve: u8,
    pub order: Option<Order>,
    pub acted: bool,
    /// An enemy was already close when this unit was last looked at: a sleeper wakes only for news.
    #[serde(default, skip_serializing_if = "is_false")]
    pub alarmed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "t", content = "id")]
pub enum Item {
    Unit(Id),
    Building(Id),
}
impl Item {
    pub fn id(&self) -> &str {
        match self {
            Item::Unit(i) | Item::Building(i) => i,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Focus {
    #[default]
    Balanced,
    Food,
    Production,
    Gold,
    Science,
    Culture,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct City {
    pub id: CityId,
    pub name: String,
    pub owner: PlayerId,
    pub founder: PlayerId,
    /// Set on every major's first city; domination counts these.
    pub original_capital_of: Option<PlayerId>,
    pub tile: TileId,
    pub founded: u32,
    pub pop: u32,
    pub food: i64,
    pub queue: Vec<Item>,
    /// Production sunk into items, by item id.
    pub progress: BTreeMap<Id, i64>,
    pub overflow: i64,
    pub buildings: BTreeSet<Id>,
    pub tiles: Vec<TileId>,
    pub worked: Vec<TileId>,
    pub focus: Focus,
    pub hp: i32,
    pub walls: i32,
    pub loyalty: i32,
    pub loyalty_delta: i32,
    pub happiness: i32,
    pub border: i64,
    pub borders_grown: u32,
    pub doctrine: Option<Id>,
    pub pressure: BTreeMap<Id, i64>,
    pub holy: Option<Id>,
    pub occupied: u32,
    pub struck: bool,
    pub rushed: bool,
    pub blockaded: bool,
    /// What the city does by itself when it has nothing to build.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purpose: Option<Id>,
    /// Cached yields (hundredths) from the last recomputation.
    pub yields: Yields,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayerKind {
    Major,
    Minor,
    /// Owner of cities that broke away.
    Free,
    /// Keeper of the unknown fortress. Neutral until somebody declares war on it.
    Ancient,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TurnPhase {
    PeaceSimultaneous,
    WarActive,
    WarWaiting,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Research {
    pub known: BTreeSet<Id>,
    pub current: Option<Id>,
    pub queue: Vec<Id>,
    pub progress: BTreeMap<Id, i64>,
    pub pool: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimedMods {
    pub source: String,
    pub until: u32,
    pub mods: Vec<Modifier>,
}

#[derive(Clone, Debug, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct TileMemory {
    pub owner: Option<PlayerId>,
    pub improvement: Option<u8>,
    pub pillaged: bool,
    pub road: u8,
    pub site: bool,
    pub feature: Option<u8>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub span: u8,
    /// Name, population and owner of a city last seen here.
    pub city: Option<(CityId, String, u32, PlayerId)>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Quest {
    pub player: PlayerId,
    pub quest: Id,
    pub baseline: i64,
    pub until: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct MinorState {
    pub kind: Id,
    pub influence: BTreeMap<PlayerId, i32>,
    pub suzerain: Option<PlayerId>,
    pub quests: Vec<Quest>,
    /// Last player to attack this city-state, and when.
    pub attacked_by: Option<(PlayerId, u32)>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Stats {
    pub kills: i64,
    pub losses: i64,
    pub cities_taken: i64,
    pub cities_founded: i64,
    pub wonders: i64,
    pub routes_done: i64,
    pub missions_done: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Player {
    pub id: PlayerId,
    pub name: String,
    pub kind: PlayerKind,
    pub civ: Id,
    pub difficulty: Id,
    /// The seat belongs to a human account (even while a bot covers for them).
    pub human: bool,
    /// Who currently issues commands.
    pub bot_controlled: bool,
    pub alive: bool,
    pub phase: TurnPhase,
    pub ready: bool,
    /// Military orders are locked until the turn ends (set when war is declared).
    pub military_locked: bool,
    pub gold: i64,
    pub influence: i64,
    /// Gold promised in accepted deals, not yet settled.
    pub reserved_gold: i64,
    pub research: [Research; 2],
    pub caps: BTreeSet<String>,
    pub explored: Bits,
    pub visible: Bits,
    pub memory: BTreeMap<TileId, TileMemory>,
    pub met: BTreeSet<PlayerId>,
    pub capital: Option<CityId>,
    pub cities_named: u32,
    pub settlers_built: u32,
    pub weariness: i32,
    pub lifetime: Yields,
    pub income: Yields,
    pub upkeep: i64,
    pub religion: Option<Id>,
    pub tenets: Vec<Id>,
    pub ideology: Option<Id>,
    pub great_points: i64,
    pub great_count: u32,
    pub diplo_points: i32,
    pub overlord: Option<PlayerId>,
    pub timed: Vec<TimedMods>,
    pub minor: Option<MinorState>,
    pub stats: Stats,
    pub space_steps: i32,
    pub score: i64,
    /// Military strength as published at the start of the turn, see `Game::might`.
    #[serde(default, skip_serializing_if = "nought")]
    pub might: i64,
    /// Consecutive turns each held victory condition has been satisfied.
    pub victory_hold: BTreeMap<Id, u32>,
    /// Turn until which spies of (player) are barred after expulsion.
    pub spy_offences: BTreeMap<PlayerId, u32>,
    /// Laws signed, by the question they settled. Never removed.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub laws: BTreeMap<Id, Id>,
    #[serde(default)]
    pub law_after: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crisis: Option<Crisis>,
    #[serde(default)]
    pub crisis_after: u32,
    /// Crises already seen, and those on their way as the consequence of something.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub faced: BTreeSet<Id>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub looming: Vec<(Id, u32)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub vows: Vec<Vow>,
    /// How badly the world thinks of this civilisation's wars.
    #[serde(default)]
    pub infamy: i32,
    /// Mega projects that could be begun now, and the kinds already announced.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub openings: Vec<Opening>,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub offered: BTreeSet<Id>,
    /// Technologies (by base id) whose groundwork has been laid. Never forgotten.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub practised: BTreeSet<Id>,
    /// Tricks of foreign agents the people is on its guard against, and until when.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub alert: BTreeMap<Id, u32>,
    /// When each crisis was last faced.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub faced_at: BTreeMap<Id, u32>,
    /// The last disaster on this people's land: which, where, when.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub struck: Option<(Id, Option<CityId>, u32)>,
}

/// A place where a mega project makes sense.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Opening {
    pub kind: Id,
    /// The city that leads the work and keeps what it earns.
    pub city: CityId,
    pub tiles: Vec<TileId>,
    /// Hex direction of a straight work.
    pub dir: u8,
    pub cost: i64,
}
/// A mega project under way, standing or wrecked.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Work {
    pub id: u32,
    pub owner: PlayerId,
    pub kind: Id,
    pub city: CityId,
    pub tiles: Vec<TileId>,
    pub dir: u8,
    pub cost: i64,
    /// Hundredths, like all production.
    pub progress: i64,
    /// Per cent of the empire's production.
    pub effort: u8,
    /// Night shifts: faster, and people hate it.
    pub driven: bool,
    /// Thirds finished.
    pub stage: u8,
    pub halted: bool,
    /// It stood once and has been wrecked.
    pub broken: bool,
    pub begun: u32,
    pub done: Option<u32>,
    /// How it looked to others when they last saw it.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub seen: BTreeMap<PlayerId, u8>,
}
impl Work {
    /// Stage in thirds, 4 when it stands whole, 8 added when wrecked.
    pub fn look(&self) -> u8 {
        if self.done.is_some() { 4 } else { self.stage + if self.broken { 8 } else { 0 } }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Crisis {
    pub id: Id,
    pub until: u32,
    /// The city and the rival it is about.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub city: Option<CityId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub foe: Option<PlayerId>,
}
/// A promise made while settling a crisis.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Vow {
    pub crisis: Id,
    pub choice: u8,
    pub base: i64,
    pub until: u32,
}
/// A patch of weather on the move.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Front {
    pub kind: Id,
    pub tile: TileId,
    pub radius: i32,
    pub until: u32,
    pub heading: u8,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct War {
    pub since: u32,
    pub aggressor: PlayerId,
    pub casus_belli: Id,
}

/// Relation between players `a < b`, stored under key `a * 256 + b`.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Relation {
    pub war: Option<War>,
    /// Agreement id -> expiry turn (`u32::MAX` for open-ended).
    pub agreements: BTreeMap<Id, u32>,
    /// `[a's grievances against b, b's against a]`
    pub grievances: [i32; 2],
    pub denounced: Option<u32>,
    /// Turn on which `[a denounced b, b denounced a]`; zero is never.
    #[serde(default)]
    pub accused: [u32; 2],
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "t")]
pub enum DealItem {
    Gold { amount: i64 },
    GoldPerTurn { amount: i64 },
    Resource { id: Id, amount: i64 },
    City { id: CityId },
    Agreement { id: Id },
    Peace,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Deal {
    pub id: u32,
    pub from: PlayerId,
    pub to: PlayerId,
    pub give: Vec<DealItem>,
    pub take: Vec<DealItem>,
    pub accepted: bool,
    pub created: u32,
}

/// A running per-turn commitment created by a settled deal.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Obligation {
    pub from: PlayerId,
    pub to: PlayerId,
    pub item: DealItem,
    pub until: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TradeRoute {
    pub id: u32,
    pub owner: PlayerId,
    pub from: CityId,
    pub to: CityId,
    pub path: Vec<TileId>,
    pub until: u32,
    pub blocked: bool,
    /// Per-turn yields for the origin (hundredths).
    pub yields: Yields,
    /// Gold the destination receives (hundredths).
    pub partner_gold: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Spy {
    pub id: u32,
    pub owner: PlayerId,
    pub name: String,
    pub level: u8,
    pub xp: u8,
    pub city: Option<CityId>,
    pub mission: Option<Id>,
    /// Turn at which the current travel or mission completes.
    pub busy_until: u32,
    pub travelling: bool,
    pub cooldown_until: u32,
    pub captured_by: Option<PlayerId>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Session {
    pub resolution: Id,
    pub target_options: Vec<PlayerId>,
    pub closes: u32,
    /// player -> (support, target, votes)
    pub votes: BTreeMap<PlayerId, (bool, Option<PlayerId>, i64)>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Congress {
    pub next: u32,
    pub session: Option<Session>,
    pub history: Vec<(u32, Id, bool, Option<PlayerId>)>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WarGroup {
    /// Turn order within the group.
    pub members: Vec<PlayerId>,
    pub active: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub winner: PlayerId,
    pub condition: Id,
    pub turn: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GameState {
    pub schema_version: u32,
    pub ruleset_hash: String,
    pub config: MatchConfig,
    pub rng: Rng,
    pub turn: u32,
    pub next_id: u32,
    pub grid: Grid,
    pub tiles: Vec<Tile>,
    pub players: Vec<Player>,
    pub units: BTreeMap<UnitId, Unit>,
    pub cities: BTreeMap<CityId, City>,
    pub relations: BTreeMap<u16, Relation>,
    pub deals: BTreeMap<u32, Deal>,
    pub obligations: Vec<Obligation>,
    pub routes: BTreeMap<u32, TradeRoute>,
    pub spies: BTreeMap<u32, Spy>,
    pub congress: Congress,
    /// Long-lived ordering that keeps war turn order stable as groups merge and split.
    pub war_order: Vec<PlayerId>,
    pub war_groups: Vec<WarGroup>,
    pub wonders: BTreeMap<Id, CityId>,
    pub religions_founded: BTreeSet<Id>,
    pub outcome: Option<Outcome>,
    /// Monotonic event counter within the current turn.
    /// Natural wonders somebody has already seen, by tile.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub natural_found: BTreeSet<TileId>,
    pub event_seq: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fronts: Vec<Front>,
    /// The sign in the sky and the turn it fades.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub omen: Option<(Id, u32)>,
    #[serde(default)]
    pub omen_last: u32,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub works: BTreeMap<u32, Work>,
}

pub fn rel_key(a: PlayerId, b: PlayerId) -> u16 {
    (a.min(b) as u16) << 8 | a.max(b) as u16
}

impl GameState {
    pub fn new_id(&mut self) -> u32 {
        // Ids are a keyed permutation of a counter. Handed out in order they would tell every
        // player how much everyone else is building (the "German tank problem").
        loop {
            self.next_id += 1;
            let id = crate::rng::permute(self.next_id, self.config.seed);
            if id != 0 {
                return id;
            }
        }
    }
    pub fn tile(&self, t: TileId) -> &Tile {
        &self.tiles[t as usize]
    }
    pub fn tile_mut(&mut self, t: TileId) -> &mut Tile {
        &mut self.tiles[t as usize]
    }
    pub fn player(&self, p: PlayerId) -> &Player {
        &self.players[p as usize]
    }
    pub fn player_mut(&mut self, p: PlayerId) -> &mut Player {
        &mut self.players[p as usize]
    }
    pub fn majors(&self) -> impl Iterator<Item = &Player> {
        self.players.iter().filter(|p| p.kind == PlayerKind::Major && p.alive)
    }
    pub fn relation(&self, a: PlayerId, b: PlayerId) -> Option<&Relation> {
        self.relations.get(&rel_key(a, b))
    }
    pub fn relation_mut(&mut self, a: PlayerId, b: PlayerId) -> &mut Relation {
        self.relations.entry(rel_key(a, b)).or_default()
    }
    /// Free cities are hostile to everyone; otherwise look at the relation.
    pub fn team(&self, p: PlayerId) -> Option<u8> {
        self.config.slots.get(p as usize).and_then(|s| s.team)
    }
    /// On the same team. Nobody is their own ally.
    pub fn allied(&self, a: PlayerId, b: PlayerId) -> bool {
        a != b && self.team(a).is_some() && self.team(a) == self.team(b)
    }
    /// `p` and every living member of its team.
    pub fn side(&self, p: PlayerId) -> Vec<PlayerId> {
        self.majors().map(|o| o.id).filter(|&o| self.allied(o, p)).chain([p]).collect()
    }
    pub fn at_war(&self, a: PlayerId, b: PlayerId) -> bool {
        a != b
            && (self.player(a).kind == PlayerKind::Free
                || self.player(b).kind == PlayerKind::Free
                || self.relation(a, b).is_some_and(|r| r.war.is_some()))
    }
    pub fn enemies_of(&self, a: PlayerId) -> impl Iterator<Item = PlayerId> + '_ {
        self.players.iter().filter(move |p| p.alive && p.kind != PlayerKind::Free && self.at_war(a, p.id)).map(|p| p.id)
    }
    /// `a`'s grievances against `b`.
    pub fn grievance(&self, a: PlayerId, b: PlayerId) -> i32 {
        self.relation(a, b).map_or(0, |r| r.grievances[usize::from(a > b)])
    }
    /// The turn on which `a` last denounced `b`.
    pub fn accused(&self, a: PlayerId, b: PlayerId) -> Option<u32> {
        self.relation(a, b).map(|r| r.accused[usize::from(a > b)]).filter(|&t| t > 0)
    }
    pub fn add_grievance(&mut self, a: PlayerId, b: PlayerId, n: i32) {
        if a != b && self.player(a).kind == PlayerKind::Major && self.player(b).kind == PlayerKind::Major {
            let g = &mut self.relation_mut(a, b).grievances[usize::from(a > b)];
            *g = (*g + n).clamp(0, 300);
        }
    }
    pub fn cities_of(&self, p: PlayerId) -> impl Iterator<Item = &City> {
        self.cities.values().filter(move |c| c.owner == p)
    }
    pub fn units_of(&self, p: PlayerId) -> impl Iterator<Item = &Unit> {
        self.units.values().filter(move |u| u.owner == p)
    }
    pub fn units_at(&self, t: TileId) -> impl Iterator<Item = &Unit> {
        self.units.values().filter(move |u| u.tile == t)
    }
    pub fn city_at(&self, t: TileId) -> Option<&City> {
        let c = self.tile(t).city?;
        self.cities.get(&c).filter(|c| c.tile == t)
    }
}
