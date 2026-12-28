//! Schemas for every file in `data/`. `deny_unknown_fields` everywhere so typos fail at startup.

use crate::modifiers::Modifier;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Id = String;
pub type Cap = String;

/// Declares a plain data struct with the derives every schema shares.
fn yes() -> bool {
    true
}
fn thirty() -> u32 {
    30
}
fn thirty_tiles() -> usize {
    30
}
fn fourteen() -> i64 {
    14
}
fn full() -> i64 {
    100
}
fn ever() -> [u8; 2] {
    [0, 255]
}
fn any() -> CrisisTest {
    CrisisTest::Any
}
fn guard_base() -> i32 {
    22
}
fn guard_catch() -> i32 {
    16
}
fn alert_turns() -> u32 {
    12
}
fn hundred() -> i32 {
    100
}

fn one() -> usize {
    1
}
/// What ground a mega project looks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkSite {
    Strait,
    Range,
    Isthmus,
    Ring,
    Network,
    Fields,
    Haven,
    Peak,
    Sands,
}

macro_rules! schema {
    ($($(#[$m:meta])* struct $name:ident { $($(#[$fm:meta])* $f:ident : $t:ty),* $(,)? })*) => {$(
        $(#[$m])*
        #[derive(Clone, Debug, Serialize, Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct $name { $($(#[$fm])* pub $f: $t),* }
    )*};
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct Yields {
    #[serde(skip_serializing_if = "z")]
    pub food: i64,
    #[serde(skip_serializing_if = "z")]
    pub production: i64,
    #[serde(skip_serializing_if = "z")]
    pub gold: i64,
    #[serde(skip_serializing_if = "z")]
    pub science: i64,
    #[serde(skip_serializing_if = "z")]
    pub culture: i64,
    #[serde(skip_serializing_if = "z")]
    pub influence: i64,
}
fn z(v: &i64) -> bool {
    *v == 0
}
impl Yields {
    pub fn array(&self) -> [i64; 6] {
        [self.food, self.production, self.gold, self.science, self.culture, self.influence]
    }
    pub fn from_array(a: [i64; 6]) -> Self {
        Yields { food: a[0], production: a[1], gold: a[2], science: a[3], culture: a[4], influence: a[5] }
    }
    pub fn scaled(&self, k: i64) -> Self {
        Self::from_array(self.array().map(|v| v * k))
    }
    pub fn pct(&self, p: i64) -> Self {
        Self::from_array(self.array().map(|v| v * p / 100))
    }
}
impl std::ops::AddAssign for Yields {
    fn add_assign(&mut self, o: Self) {
        self.food += o.food;
        self.production += o.production;
        self.gold += o.gold;
        self.science += o.science;
        self.culture += o.culture;
        self.influence += o.influence;
    }
}

schema! {
    // ---------- rules.toml ----------
    struct Rules {
        schema_version: u32,
        version: String,
        turns: TurnRules,
        pacing: PacingRules,
        economy: EconomyRules,
        city: CityRules,
        happiness: HappinessRules,
        loyalty: LoyaltyRules,
        combat: CombatRules,
        xp: XpRules,
        supply: SupplyRules,
        movement: MovementRules,
        diplomacy: DiplomacyRules,
        trade: TradeRules,
        espionage: SpyRules,
        congress: CongressRules,
        great_people: GreatRules,
        doctrine: DoctrineRules,
        mapgen: MapGenRules,
        #[serde(default, skip_serializing_if = "Option::is_none")] stronghold: Option<StrongholdRules>,
        ai: AiRules,
        speed: Vec<SpeedDef>,
        map_size: Vec<MapSizeDef>, #[serde(default)] map_type: Vec<MapTypeDef>,
        /// What a city does by itself when nobody has given it something to build.
        #[serde(default, skip_serializing_if = "Vec::is_empty")] purpose: Vec<PurposeDef>,
    }
    struct PurposeDef {
        id: Id, name: String, desc: String, icon: String,
        #[serde(default)] requires: Option<Cap>,
        /// Yields made from every hundred production.
        #[serde(default)] give: Yields,
        /// Lends its hands to the mega project under way, if there is one.
        #[serde(default)] works: bool,
        /// In force in this city for as long as it lives for this.
        #[serde(default)] modifiers: Vec<Modifier>,
        #[serde(default)] appeal: BTreeMap<String, i32>,
    }
    struct TurnRules {
        /// "defender" (strict anti-double-move) or "declarer".
        war_first_mover: String,
        sequential_wars_include_bots: bool,
        snapshot_interval: u32,
        war_lock_on_declare: bool,
        afk_grace_seconds: u32,
        /// Turns a disconnected human's war seat only defends before the bot may act freely.
        afk_defensive_turns: u32,
    }
    struct SpeedDef { id: Id, name: String, cost_pct: i64, turn_limit: u32 }
    struct MapSizeDef { id: Id, name: String, width: i32, height: i32, max_players: u32, minors: u32, #[serde(default)] natural_wonders: u32 }
    /// A recipe for the shape and climate of a world. Unset numbers fall back to `[mapgen]`.
    struct MapTypeDef {
        id: Id, name: String, desc: String,
        #[serde(default)] land_pct: Option<i32>,
        #[serde(default)] hill_pct: Option<i32>,
        #[serde(default)] mountain_pct: Option<i32>,
        /// Size of the blobs land is made of, in tiles: small numbers make islands.
        #[serde(default = "fourteen")] cell: i64,
        /// Positive gathers land in the middle of the map, negative pushes it to the rim.
        #[serde(default)] pull: i64,
        /// Number of open-ocean channels running pole to pole.
        #[serde(default)] split: i64,
        #[serde(default)] temp: i32,
        #[serde(default)] moist: i32,
        #[serde(default = "thirty_tiles")] min_landmass: usize,
    }
    struct PacingRules {
        era_cost_pct: Vec<i64>,
        /// Discount per met civ that already knows a tech.
        known_by_others_pct: i64,
        known_by_others_max_pct: i64,
        overflow_pct: i64,
        /// Per cent added to every cost for each city beyond `city_cost_free`.
        #[serde(default)] city_cost_pct: i64,
        #[serde(default)] city_cost_free: i64,
        /// Per cent added to a technology nobody here has laid the groundwork for (`[[practice]]`).
        #[serde(default)] unpractised_pct: i64,
    }
    struct EconomyRules {
        start_gold: i64,
        start_influence: i64,
        rush_gold_per_production: i64,
        rush_minimum: i64,
        free_unit_upkeep: i64,
        era_upkeep_pct: i64,
        bankrupt_disband_below: i64,
        tile_base_cost: i64,
        tile_distance_cost: i64,
        tile_owned_cost: i64,
        upgrade_gold_per_production: i64,
        upgrade_base: i64,
        resource_per_source: i64,
        settler_cost_step_pct: i64,
        sell_unit_pct: i64,
        /// Yield bonuses beyond this many per cent count only by `pct_over`. Zero switches it off.
        #[serde(default)] pct_soft_cap: i32,
        #[serde(default)] pct_over: i32,
        #[serde(default = "full")] building_upkeep_pct: i64,
    }
    struct CityRules {
        base_yields: Yields,
        center_minimum: Yields,
        per_pop: PerPop,
        capital_yields: Yields,
        food_per_pop: i64,
        growth_base: i64,
        growth_linear: i64,
        growth_quadratic: i64,
        work_radius: i32,
        border_radius: i32,
        min_distance: i32,
        hp: i32,
        base_strength: i32,
        strength_per_era: i32,
        hill_strength: i32,
        garrison_share_pct: i32,
        heal_per_turn: i32,
        wall_heal_per_turn: i32,
        strike_range: i32,
        border_base: i64,
        border_linear: i64,
        capture_pop_loss: u32,
        occupied_yield_pct: i64,
        occupied_turns: u32,
        /// Building lots of a new town, and the citizens that earn it one more. Zero: no limit.
        #[serde(default)] room_base: u32,
        #[serde(default)] room_per_pop: u32,
        /// After a citizen starves, the stores last this many turns before the next one does.
        #[serde(default)] hunger_turns: i64,
    }
    /// Hundredths of a yield per citizen.
    struct PerPop { science: i64, culture: i64, gold: i64 }
    struct HappinessRules {
        base: i32,
        per_luxury: i32,
        pop_per_unhappy: i32,
        free_cities: i32,
        per_extra_city: i32,
        weariness_per_unhappy: i32,
        deficit_penalty: i32,
        bands: Vec<HappyBand>,
    }
    struct HappyBand { at_least: i32, name: String, yield_pct: i64, growth_pct: i64, loyalty: i32 }
    struct LoyaltyRules {
        max: i32,
        after_capture: i32,
        radius: i32,
        own_bonus: i32,
        capital_bonus: i32,
        garrison_bonus: i32,
        max_pressure: i32,
        same_doctrine: i32,
        foreign_doctrine: i32,
        occupation_penalty: i32,
        spy_unrest_loss: i32,
        free_city_grace_turns: u32,
    }
    struct CombatRules {
        base_damage: i32,
        roll_min: i32,
        roll_max: i32,
        hp_penalty_per_10: i32,
        hill_defense: i32,
        river_penalty: i32,
        amphibious_penalty: i32,
        flank_bonus: i32,
        support_bonus: i32,
        fortify_per_turn: i32,
        fortify_max: i32,
        fatigue_penalty: i32,
        fatigue_max: u8,
        embarked_strength: i32,
        formation_bonus: Vec<i32>,
        formation_cap: Vec<Cap>,
        wall_melee_pct: i32,
        wall_ranged_pct: i32,
        heal_friendly: i32,
        heal_neutral: i32,
        heal_enemy: i32,
        heal_city: i32,
        pillage_heal: i32,
        aura_radius: i32,
        flanked_siege_penalty: i32,
        intercept_range: i32,
        capture_gold_per_pop: i64,
    }
    struct XpRules {
        attack: i32,
        defend: i32,
        ranged: i32,
        kill: i32,
        pillage: i32,
        explore_tiles_per_xp: i32,
        site: i32,
        garrison_per_turn: i32,
        garrison_max_level: i32,
        survive_bombard: i32,
        level_step: i32,
        max_level: i32,
        elite_level: i32,
        upgrade_carry_levels: i32,
        xp_per_reserve: i32,
        reserve_max: u8,
    }
    struct SupplyRules {
        land_range: i32,
        road_cost: i32,
        naval_range: i32,
        depot_range: i32,
        fatigue_recover: u8,
        attrition_harsh: i32,
        attrition_exhausted: i32,
    }
    struct MovementRules { rough_cost: i32, river_cost: i32, road_cost: i32, embarked_moves: i32, rail_cost: i32, rail_cap: Cap }
    struct DiplomacyRules {
        peace_until_turn: u32,
        spawn_buffer_radius: i32,
        spawn_buffer_turns: u32,
        min_war_turns: u32,
        truce_turns: u32,
        deal_turns: u32,
        proposal_expires: u32,
        grievance_decay: i32,
        grievance_war: i32,
        grievance_city_taken: i32,
        grievance_border: i32,
        grievance_border_radius: i32,
        grievance_pillage: i32,
        grievance_break_treaty: i32,
        grievance_spy: i32,
        weariness_per_war_turn: i32,
        weariness_per_loss: i32,
        weariness_peace_decay: i32,
        weariness_max: i32,
        vassal_tribute_pct: i64,
        research_agreement_pct: i64,
        dmz_radius: i32,
        /// Turns between a denunciation and the formal war it allows, and how long it stays good.
        #[serde(default)] denounce_from: u32,
        #[serde(default)] denounce_until: u32,
        #[serde(default)] infamy_city: i32,
        #[serde(default)] infamy_raze: i32,
        #[serde(default)] infamy_minor: i32,
        #[serde(default)] infamy_decay: i32,
    }
    struct TradeRules {
        cap: Cap,
        range_land: i32,
        range_sea: i32,
        duration: u32,
        base_gold: i64,
        gold_per_10_distance: i64,
        foreign_gold: i64,
        domestic_food: i64,
        domestic_production: i64,
        catchup_science_per_tech: i64,
        catchup_culture_per_civic: i64,
        catchup_max: i64,
        plunder_gold: i64,
        blockade_ships: usize,
    }
    struct SpyRules {
        cap: Cap,
        travel_turns: u32,
        level_bonus: i32,
        max_level: u8,
        defender_level_penalty: i32,
        expelled_turns: u32,
        min_chance: i32,
        max_chance: i32,
        /// What one guard takes off a mission in their city, and their chance each turn to lay hands on
        /// a foreign agent there. More guards help, each half as much as the last.
        #[serde(default = "guard_base")] guard_base: i32,
        #[serde(default = "guard_catch")] guard_catch: i32,
        /// Turns a people stays on its guard against a trick that has just worked on it.
        #[serde(default = "alert_turns")] alert_turns: u32,
    }
    struct CongressRules { cap: Cap, first_after: u32, interval: u32, vote_cost: i64, duration: u32, points_for_winning: i32, points_for_suzerain: i32 }
    struct GreatRules { base_cost: i64, step: i64, unit_pool: Vec<Id> }
    struct DoctrineRules { found_cost: i64, pressure_radius: i32, pressure_per_turn: i64, holy_city_mult: i64, trade_pressure: i64, convert_threshold: i64, max_religions_divisor: usize, /** Even the smallest match has this many. Old rulesets: one. */ #[serde(default)] min_religions: usize }
    struct MapGenRules {
        land_pct: i32,
        hill_pct: i32,
        mountain_pct: i32,
        river_per_1000_land: i32,
        sites_per_1000_land: i32,
        resource_density_pct: i32,
        min_start_distance: i32,
        min_minor_distance: i32,
        start_radius: i32,
        start_luxuries: usize,
        start_strategics: usize,
        start_fertility_tolerance_pct: i64,
        /// Share of coast and ocean tiles that hold something; land uses `resource_density_pct`.
        #[serde(default)] water_density_pct: Option<i32>,
        start_units: Vec<Id>,
        minor_start_units: Vec<Id>,
    }
    /// A silent fortress nobody built, on an island nobody charted. It never starts anything.
    struct StrongholdRules {
        /// How often a map has one when the table leaves it to chance.
        chance_pct: i32,
        min_start_distance: i32,
        /// Open water required on every side of the island.
        moat: i32,
        /// What the world calls it before and after somebody takes it.
        name: String, true_name: String, desc: String,
        terrain: Id, building: Id, guard: Id, guards: usize,
        /// It falls quiet again when no enemy soldier stays this close.
        calm_distance: i32,
        prize: Yields,
    }
    struct AiRules {
        path_nodes_per_search: u32,
        path_nodes_per_turn: u32,
        candidate_targets: usize,
        max_commands_per_turn: usize,
        difficulty: Vec<DifficultyDef>,
    }
    struct DifficultyDef { id: Id, name: String, budget_pct: u32, mistake_pct: i32, /** Retired: bots once had a yield handicap. Read from old archives, never used. */ #[serde(default, skip_serializing_if = "Option::is_none")] yield_pct: Option<i64>, /** How many steps ahead the bot looks when it plans research. */ #[serde(default)] foresight: u32, #[serde(default = "thirty")] war_from: u32, #[serde(default)] war_edge: i64, #[serde(default = "yes")] piles_on: bool,
        /// Gold a bot of this kind likes to keep back.
        #[serde(default)] keep_gold: Option<i64>,
        /// Weighs whole plans instead of single steps: tries out what a city could live for, reads the
        /// enemy's army before training its own, and finishes what it starts.
        #[serde(default)] shrewd: bool }

    // ---------- terrain.toml ----------
    struct TerrainFile { terrain: Vec<TerrainDef>, feature: Vec<FeatureDef>, resource: Vec<ResourceDef>, improvement: Vec<ImprovementDef> }
    struct TerrainDef {
        id: Id, name: String,
        #[serde(default)] water: bool,
        #[serde(default)] deep: bool,
        #[serde(default)] requires: Option<Cap>,
        #[serde(default)] harsh: bool,
        yields: Yields,
        /// Placement hints for the generator.
        #[serde(default)] biome: Option<Biome>,
        color: String,
    }
    struct Biome { min_temp: i32, max_temp: i32, min_moist: i32, max_moist: i32 }
    struct FeatureDef {
        id: Id, name: String,
        #[serde(default)] yields: Yields,
        #[serde(default)] rough: bool,
        #[serde(default)] blocks_sight: bool,
        #[serde(default)] defense: i32,
        #[serde(default)] harsh: bool,
        #[serde(default)] river_only: bool,
        #[serde(default)] water_only: bool,
        terrains: Vec<Id>,
        chance: i32,
        #[serde(default)] clear_requires: Option<Cap>,
        #[serde(default)] clear_production: i64,
        /// Per cent of the way from the equator to a pole.
        #[serde(default)] min_lat: i32,
        #[serde(default = "hundred")] max_lat: i32,
        #[serde(default)] natural_wonder: Option<NaturalWonderDef>,
    }
    /// One of a kind on the whole map. Cannot be settled, cleared or built on.
    struct NaturalWonderDef {
        desc: String,
        /// Shape of the ground it stands on.
        elevation: crate::state::Elevation,
        /// Every tile next to it yields this much more.
        aura: Yields,
        /// Paid once to the first civilisation to lay eyes on it.
        first: Yields,
        color: String,
    }
    struct ResourceDef {
        id: Id, name: String, kind: ResourceKind, yields: Yields, terrains: Vec<Id>,
        #[serde(default)] features: Vec<Id>,
        #[serde(default)] hills: bool,
        improvement: Id,
        #[serde(default)] reveal: Option<Cap>,
        weight: i32, icon: String,
        /// Useful from the first eras, so it may count as a start's guaranteed strategic.
        #[serde(default)] early: bool,
    }
    struct ImprovementDef {
        id: Id, name: String,
        #[serde(default)] requires: Option<Cap>,
        #[serde(default)] terrains: Vec<Id>,
        #[serde(default)] features: Vec<Id>,
        #[serde(default)] hills_only: bool,
        #[serde(default)] resource_only: bool,
        #[serde(default)] yields: Yields,
        #[serde(default)] bonus: Vec<CapYield>,
        #[serde(default)] tags: Vec<String>,
        #[serde(default)] defense: i32,
        icon: String,
    }
    struct CapYield { cap: Cap, yields: Yields }

    // ---------- tech_base.toml / civics.toml ----------
    struct TreeFile { #[serde(default)] tracks: Vec<String>, #[serde(default)] era: Vec<EraDef>, #[serde(default)] required_caps: Vec<Cap>, node: Vec<NodeDef>, #[serde(default, skip_serializing_if = "Vec::is_empty")] practice: Vec<PracticeDef> }
    /// Groundwork: what a people has to have done for a technology to come at its fair price.
    /// `count` lists keys of `Game::tally`; their sum has to reach `amount`.
    struct PracticeDef { node: Id, text: String, count: Vec<String>, amount: i64 }
    struct EraDef { id: Id, name: String }
    struct NodeDef {
        id: Id, name: String,
        #[serde(default)] desc: String,
        #[serde(default)] icon: String,
        #[serde(default)] era: u8,
        cost: i64,
        /// Row it is drawn on; index into `tracks`.
        #[serde(default)] track: u8,
        #[serde(default)] prereqs: Vec<Id>,
        #[serde(default)] grants: Vec<Cap>,
        #[serde(default)] modifiers: Vec<Modifier>,
        /// Set on merged nodes: canonical base id (for cross-civ "same tech" comparisons).
        #[serde(default)] base: Option<Id>,
        #[serde(default)] unique: bool,
    }

    // ---------- units.toml ----------
    struct UnitsFile { class: Vec<ClassDef>, unit: Vec<UnitDef> }
    struct ClassDef { id: Id, name: String, layer: Layer, domain: Domain, #[serde(default)] tree: Option<Id>, #[serde(default)] tags: Vec<String>, #[serde(default)] modifiers: Vec<Modifier>, icon: String }
    struct UnitDef {
        id: Id, name: String, class: Id,
        #[serde(default)] desc: String,
        cost: i64,
        #[serde(default)] upkeep: i64,
        #[serde(default)] strength: i32,
        #[serde(default)] ranged: i32,
        #[serde(default)] range: i32,
        moves: i32,
        #[serde(default = "two")] sight: i32,
        #[serde(default)] requires: Vec<Cap>,
        #[serde(default)] obsolete: Option<Cap>,
        #[serde(default)] upgrades_to: Option<Id>,
        #[serde(default)] resource: Option<Id>,
        #[serde(default)] tags: Vec<String>,
        #[serde(default)] charges: u8,
        #[serde(default)] modifiers: Vec<Modifier>,
        #[serde(default)] abilities: Vec<AbilityDef>,
        #[serde(default)] civ: Option<Id>,
        #[serde(default)] replaces: Option<Id>,
        #[serde(default)] era: u8,
        /// Which figurine the client shows, when the class alone does not say it.
        #[serde(default)] look: String,
        /// Never offered in city production (great people etc).
        #[serde(default)] special: bool,
    }
    struct AbilityDef { id: Id, name: String, desc: String, effects: Vec<EffectDef>, #[serde(default)] in_own_city: bool }
    /// An active, one-shot effect dispatched through the `EffectRegistry`.
    struct EffectDef { kind: Id, #[serde(default)] amount: i64, #[serde(default)] target: String }

    // ---------- promotions.toml ----------
    struct PromotionsFile { tree: Vec<PromoTree>, promotion: Vec<PromotionDef> }
    struct PromoTree { id: Id, name: String, branches: Vec<String> }
    struct PromotionDef {
        id: Id, name: String, desc: String, tree: Id, branch: String, tier: u8,
        /// Any one of these must be held.
        #[serde(default)] requires: Vec<Id>,
        #[serde(default)] elite: bool,
        #[serde(default)] modifiers: Vec<Modifier>,
        #[serde(default)] tags: Vec<String>,
    }

    // ---------- buildings.toml ----------
    struct BuildingsFile { building: Vec<BuildingDef> }
    struct BuildingDef {
        id: Id, name: String, kind: BuildingKind, cost: i64,
        #[serde(default)] desc: String,
        #[serde(default)] upkeep: i64,
        #[serde(default)] requires: Vec<Cap>,
        #[serde(default)] requires_building: Option<Id>,
        /// Ties up one unit of this strategic resource for as long as it stands.
        #[serde(default)] resource: Option<Id>,
        #[serde(default)] needs: Vec<Need>,
        #[serde(default)] yields: Yields,
        #[serde(default)] walls: i32,
        /// Found in the world, never built.
        #[serde(default)] special: bool,
        /// Apply in this city only.
        #[serde(default)] modifiers: Vec<Modifier>,
        /// Apply across the empire.
        #[serde(default)] empire: Vec<Modifier>,
        #[serde(default)] grants: Vec<Cap>,
        #[serde(default)] tags: Vec<String>,
        /// Fired once on completion.
        #[serde(default)] on_complete: Vec<EffectDef>,
        #[serde(default)] civ: Option<Id>,
        #[serde(default)] replaces: Option<Id>,
        #[serde(default)] icon: String,
        #[serde(default)] era: u8,
    }

    // ---------- doctrines.toml ----------
    struct DoctrinesFile { doctrine: Vec<DoctrineDef>, tenet: Vec<TenetDef>, tenets_per_religion: usize }
    struct DoctrineDef { id: Id, name: String, kind: DoctrineKind, requires: Cap, desc: String, color: String, #[serde(default)] cost: i64, #[serde(default)] empire: Vec<Modifier>, #[serde(default)] follower: Vec<Modifier> }
    struct TenetDef { id: Id, name: String, desc: String, #[serde(default)] empire: Vec<Modifier>, #[serde(default)] follower: Vec<Modifier> }

    // ---------- diplomacy.toml ----------
    struct DiplomacyFile { agreement: Vec<AgreementDef>, casus_belli: Vec<CasusBelliDef>, resolution: Vec<ResolutionDef>, #[serde(default, skip_serializing_if = "Vec::is_empty")] standing: Vec<StandingDef> }
    /// A rung of the ladder an aggressor climbs. The highest one reached applies.
    struct StandingDef { id: Id, name: String, desc: String, at: i32, #[serde(default)] modifiers: Vec<Modifier> }
    struct AgreementDef {
        id: Id, name: String, desc: String,
        #[serde(default)] requires: Option<Cap>,
        #[serde(default)] duration: u32,
        #[serde(default)] tags: Vec<String>,
        #[serde(default)] modifiers: Vec<Modifier>,
        #[serde(default)] peace_only: bool,
        #[serde(default)] max_grievance: Option<i32>,
        #[serde(default)] gold_cost: i64,
    }
    struct CasusBelliDef { id: Id, name: String, desc: String, #[serde(default)] requires: Option<Cap>, test: CbTest, grievance_pct: i32, #[serde(default)] weariness_pct: i32, /// Infamy it costs, if the ruleset keeps a ladder of standing.
        #[serde(default)] infamy: i32, /// Threshold for tests that need one.
        #[serde(default)] amount: i64 }
    struct ResolutionDef { id: Id, name: String, desc: String, #[serde(default)] targets_player: bool, #[serde(default)] effect: ResolutionEffect, #[serde(default)] modifiers: Vec<Modifier> }

    // ---------- espionage.toml ----------
    struct EspionageFile { names: Vec<String>, mission: Vec<MissionDef> }
    struct MissionDef {
        id: Id, name: String, desc: String,
        #[serde(default)] requires: Option<Cap>,
        turns: u32, success: i32, detect: i32, capture: i32, cooldown: u32,
        #[serde(default)] defensive: bool,
        #[serde(default)] effects: Vec<EffectDef>,
        #[serde(default)] grievance: i32,
    }

    // ---------- environment.toml ----------
    struct EnvironmentFile {
        season_length: u32, season: Vec<SeasonDef>, disaster: Vec<DisasterDef>, site: Vec<SiteDef>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")] weather: Vec<WeatherDef>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")] omen: Vec<OmenDef>,
        /// Omens: chance per thousand each turn, the first turn they may come, and the quiet between two.
        #[serde(default)] omen_per_1000: i32,
        #[serde(default)] omen_from: u32,
        #[serde(default)] omen_gap: u32,
    }
    /// A patch of sky that drifts across the map. It touches everybody beneath it alike.
    struct WeatherDef {
        id: Id, name: String, desc: String, chance_per_1000: i32,
        #[serde(default)] seasons: Vec<Id>,
        /// Where it may form; empty means anywhere.
        #[serde(default)] terrains: Vec<Id>,
        radius: i32,
        /// Shortest and longest life in turns.
        turns: [u32; 2],
        #[serde(default)] sight: i32,
        /// Extra hundredths of a movement point per tile entered on land.
        #[serde(default)] move_cost: i32,
        /// Added to the strength of ranged attacks made from beneath it.
        #[serde(default)] ranged: i32,
        #[serde(default)] unit_damage: i32,
        /// Harvest of a city centre beneath it, in per cent.
        #[serde(default = "full")] food_pct: i64,
    }
    /// A sign in the sky: rare, brief and the same for everyone.
    struct OmenDef { id: Id, name: String, desc: String, weight: i32, turns: u32, #[serde(default)] sight: i32, #[serde(default)] modifiers: Vec<Modifier> }
    // ---------- decisions.toml ----------
    /// Laws, crises and promises. Nothing in here can be taken back once chosen.
    struct DecisionsFile {
        /// Turns between two laws.
        #[serde(default)] law_cooldown: u32,
        /// First turn a crisis may come, turns to answer it, and the shortest gap between two.
        #[serde(default)] crisis_from: u32,
        #[serde(default)] crisis_turns: u32,
        #[serde(default)] crisis_gap: u32,
        /// The shortest gap before a crisis that something in the world has called up.
        #[serde(default)] urgent_gap: u32,
        /// Nothing comes twice, unless it says `again`.
        #[serde(default)] fresh_only: bool,
        /// Prices and gains grow by this many per cent with every era.
        #[serde(default)] era_pct: i64,
        #[serde(default)] charter: Vec<CharterDef>,
        #[serde(default)] crisis: Vec<CrisisDef>,
    }
    /// A question a civic raises. One of its laws can be signed, and the others are gone for good.
    struct CharterDef { id: Id, name: String, desc: String, icon: String, requires: Cap, law: Vec<LawDef> }
    struct LawDef {
        id: Id, name: String, desc: String,
        /// Harsh laws are marked before they are signed.
        #[serde(default)] grim: bool,
        #[serde(default)] modifiers: Vec<Modifier>,
        #[serde(default)] effects: Vec<EffectDef>,
        /// What bots of a given temper see in it: personality field -> weight.
        #[serde(default)] appeal: BTreeMap<String, i32>,
    }
    struct CrisisDef {
        id: Id, name: String, desc: String, icon: String,
        /// Zero: only ever comes as the consequence of something.
        weight: i32,
        #[serde(default = "any")] test: CrisisTest,
        #[serde(default)] amount: i32,
        /// Which weather, disaster or sign it answers to; empty is any.
        #[serde(default, skip_serializing_if = "Vec::is_empty")] of: Vec<Id>,
        /// It does not wait its turn, and may return after this many turns.
        #[serde(default)] urgent: bool,
        #[serde(default)] again: u32,
        /// How grave it looks: 0 a matter for the council, 1 grave, 2 the end of something.
        #[serde(default)] gravity: u8,
        /// The scene shown behind it.
        #[serde(default)] scene: String,
        #[serde(default = "ever")] era: [u8; 2],
        #[serde(default)] from_turn: u32,
        #[serde(default)] once: bool,
        /// Only for those who signed this law.
        #[serde(default)] after_law: Option<Id>,
        /// The answer given for a ruler who says nothing.
        #[serde(default)] silence: usize,
        choice: Vec<ChoiceDef>,
    }
    struct ChoiceDef {
        name: String, result: String,
        #[serde(default)] grim: bool,
        #[serde(default)] gold: i64,
        #[serde(default)] influence: i64,
        #[serde(default)] weariness: i32,
        #[serde(default)] effects: Vec<EffectDef>,
        #[serde(default)] modifiers: Vec<Modifier>,
        /// How long the modifiers last; 0 is forever, under the name `scar`.
        #[serde(default)] turns: u32,
        #[serde(default)] scar: Option<String>,
        /// Another crisis this leads to, and how many turns later.
        #[serde(default)] then: Option<Id>,
        #[serde(default)] after: u32,
        #[serde(default)] vow: Option<VowDef>,
        #[serde(default)] appeal: BTreeMap<String, i32>,
    }
    struct VowDef {
        text: String, test: VowTest, #[serde(default)] amount: i64, turns: u32,
        #[serde(default)] kept: Vec<EffectDef>,
        #[serde(default)] broken: Vec<EffectDef>,
        #[serde(default)] kept_mods: Vec<Modifier>,
        #[serde(default)] broken_mods: Vec<Modifier>,
        /// How long people remember either.
        #[serde(default)] echo: u32,
    }
    // ---------- projects.toml ----------
    /// Mega projects, see works.rs.
    struct ProjectsFile {
        max_active: usize, share_max: i64,
        shift_work_pct: i64, shift_unhappy: i32, shift_accident_pct: i32, accident_loss_pct: i64,
        repair_pct: i64, raid_loss_pct: i64, bulwark_defense: i32,
        #[serde(default)] work: Vec<WorkDef>,
    }
    struct WorkDef {
        id: Id, name: String, desc: String, site: WorkSite,
        #[serde(default)] requires: Vec<Cap>,
        /// Fewest and most tiles, and what lets it grow longer.
        size: [usize; 2],
        #[serde(default)] longer: Vec<Longer>,
        #[serde(default = "one")] limit: usize,
        cost: i64, #[serde(default)] per_tile: i64,
        #[serde(default)] walls: i32,
        /// For the city that leads it: once, and for every tile.
        #[serde(default)] city_yields: Yields,
        #[serde(default)] tile_yields: Yields,
        #[serde(default)] city: Vec<Modifier>,
        #[serde(default)] empire: Vec<Modifier>,
        #[serde(default)] appeal: BTreeMap<String, i32>,
    }
    struct Longer { cap: Cap, by: usize }
    struct SeasonDef { id: Id, name: String, #[serde(default)] turns: Option<u32>, sight: i32, #[serde(default)] rough_move_cost: i32, food_pct: i64, #[serde(default)] harsh_terrains: Vec<Id>, tint: String,
        /// How hard it may turn out. One is drawn for each year.
        #[serde(default, skip_serializing_if = "Vec::is_empty")] hardship: Vec<HardshipDef>,
        /// Turns before it begins that the signs can be read.
        #[serde(default)] forecast: u32 }
    struct HardshipDef {
        id: Id, name: String, desc: String,
        weight: i32,
        /// The first year it may come.
        #[serde(default)] from_year: u32,
        food_pct: i64,
        #[serde(default)] production_pct: i64,
        #[serde(default)] happiness: i32,
        /// Hurts whoever sleeps outside their own borders.
        #[serde(default)] unit_damage: i32,
        /// Part of the harvest lost that each building with this tag saves, in per cent.
        #[serde(default)] spared_tag: String,
        #[serde(default)] spared_pct: i64,
        /// Buildings with this tag keep one unhappiness of the cold away.
        #[serde(default)] warm_tag: String,
    }
    struct DisasterDef {
        id: Id, name: String, desc: String, chance_per_1000: i32,
        #[serde(default)] seasons: Vec<Id>,
        site: DisasterSite, radius: i32,
        #[serde(default)] unit_damage: i32,
        #[serde(default)] pop_loss: u32,
        #[serde(default)] pillage_pct: i32,
        #[serde(default)] city_damage: i32,
        #[serde(default)] fertility: bool,
        /// Buildings carrying this tag reduce the harm to their city's tiles.
        mitigation_tag: String, mitigation_pct: i32,
    }
    struct SiteDef { id: Id, name: String, weight: i32, effects: Vec<EffectDef> }

    // ---------- victory.toml ----------
    struct VictoryFile { condition: Vec<VictoryDef>, score: ScoreRules }
    struct VictoryDef { id: Id, name: String, kind: Id, desc: String, enabled: bool, #[serde(default)] params: BTreeMap<String, i64>, #[serde(default)] hold_turns: u32 }
    struct ScoreRules { per_city: i64, per_pop: i64, per_tech: i64, per_civic: i64, per_wonder: i64, per_100_culture: i64, per_kill: i64 }

    // ---------- minors.toml ----------
    struct MinorsFile { envoy_cost: i64, envoy_influence: i32, suzerain_threshold: i32, #[serde(default)] suzerain_margin: i32, decay_per_turn: i32, quest_reward: i32, quest_turns: u32, attack_penalty: i32, kind: Vec<MinorKind>, city: Vec<MinorCity>, quest: Vec<QuestDef> }
    struct MinorKind { id: Id, name: String, color: String, friend: Vec<Modifier>, suzerain: Vec<Modifier> }
    struct MinorCity { name: String, kind: Id }
    struct QuestDef { id: Id, desc: String, test: QuestTest, #[serde(default)] amount: i32 }

    // ---------- civs/*.toml ----------
    struct CivDef {
        id: Id, name: String, adjective: String, leader: String, archetype: String, desc: String,
        /// How rulers of this people are addressed: Rege, Sultan, Doge.
        #[serde(default)] title: String,
        /// One line on how the leader behaves, for the people playing against them.
        #[serde(default)] temper: String,
        /// A small SVG document, 30 by 20.
        #[serde(default)] flag: String,
        /// Which architecture the client builds, and the colour of its roofs.
        #[serde(default)] style: String, #[serde(default)] roof: String,
        #[serde(default)] voice: BTreeMap<String, String>,
        #[serde(default)] music: Option<Music>,
        trait_name: String, trait_desc: String,
        color: String, color2: String, motif: String,
        #[serde(default)] modifiers: Vec<Modifier>,
        #[serde(default)] grants: Vec<Cap>,
        bias: StartBias,
        cities: Vec<String>,
        personality: Personality,
        #[serde(default)] flavor: BTreeMap<Id, Flavor>,
        #[serde(default)] replace: Vec<NodeDef>,
        #[serde(default)] branch: Vec<NodeDef>,
        #[serde(default)] unit: Vec<UnitDef>,
        #[serde(default)] building: Vec<BuildingDef>,
    }
    struct Flavor { name: String, #[serde(default)] desc: Option<String>, #[serde(default)] icon: Option<String> }
    struct StartBias { #[serde(default)] coast: i32, #[serde(default)] river: i32, #[serde(default)] hills: i32, #[serde(default)] terrains: BTreeMap<Id, i32>, #[serde(default)] features: BTreeMap<Id, i32> }
    /// 0..=100 weights read by the bot policy.
    struct Personality { expansion: i32, military: i32, science: i32, culture: i32, gold: i32, espionage: i32, naval: i32, aggression: i32, loyalty: i32, #[serde(default)] army: BTreeMap<Id, i32> }
    /// A mode, a tempo and a tune; the client's orchestra does the rest. `root` in Hz, `beat` in ms.
    struct Music { scale: Vec<i32>, root: i32, beat: i32, lead: Id, #[serde(default)] drone: bool, pulse: Vec<i32>, theme: Vec<Vec<i32>> }
}
fn two() -> i32 {
    2
}

macro_rules! tags {
    ($($name:ident { $($v:ident),* $(,)? })*) => {$(
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($v),* }
    )*};
}
tags! {
    ResourceKind { Bonus, Luxury, Strategic }
    Layer { Military, Civilian, Support, Air }
    Domain { Land, Sea, Air }
    BuildingKind { District, Building, Wonder, Project }
    Need { Coast, River, Hill, FreshWater, Capital }
    DoctrineKind { Religion, Ideology }
    CbTest { Always, Grievance, Reconquest, ProtectMinor, IdeologyClash, HolyWar, RetaliateSpy, Denounced, Liberation, Infamy, Leader, Honour, Vassal }
    CrisisTest { Any, Unhappy, Starving, Weary, AtWar, Poor, Rich, Winter, LostCity, Occupier, Cities, Infamous, Faithful, Cold, Besieged, Invaded, Losing, Weather, Struck, Omen, Crowded, BigArmy, Behind, Wounded, Fallen, Works }
    VowTest { Peace, Happy, Buildings, Fed, Retake, Gold }
    ResolutionEffect { Modifiers, CatchUp, Sanction, DiplomaticPoints }
    DisasterSite { River, Coast, City, Hills, Any }
    QuestTest { TradeRoute, TechCount, CivicCount, KillCount, SameDoctrine, CityCount }
}
impl Default for ResolutionEffect {
    fn default() -> Self {
        ResolutionEffect::Modifiers
    }
}
impl Domain {
    pub fn as_str(&self) -> &'static str {
        match self {
            Domain::Land => "land",
            Domain::Sea => "sea",
            Domain::Air => "air",
        }
    }
}
