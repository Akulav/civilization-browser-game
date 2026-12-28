// Shapes the server sends. Only what the client reads is typed.
export type Id = string;
/** [terrain, elevation, feature, resource, improvement, flags, road, rivers, owner, city, span] */
export type TileRow = [number, number, number, number, number, number, number, number, number, number, number?];
/** What a mega project made of a tile; the top bit says it is wrecked. */
export const BRIDGE = 1, TUNNEL = 2, CANAL = 3, BULWARK = 4;
export const VISIBLE = 1, PILLAGED = 2, SITE = 4;

export interface Item { t: "unit" | "building"; id: Id }
export interface UnitV {
  id: number; owner: number; kind: Id; tile: number; hp: number; formation: number; embarked: boolean; fortified: boolean;
  moves?: number; max_moves?: number; range?: number; xp?: number; xp_next?: number; level?: number; promotions?: Id[]; choices?: Id[];
  upgrade?: { to: Id; cost: number } | null; setup?: boolean; attacks?: number; charges?: number; fatigue?: number; supplied?: boolean; reserve?: number;
  order?: { t: string; to?: number } | null;
}
export interface CityV {
  id: number; name: string; owner: number; tile: number; pop: number; stale?: boolean; hp: number; hp_max: number; walls: number; strength: number;
  capital: boolean; original_capital_of: number | null; founder: number; doctrine: Id | null; holy: boolean; loyalty: number; blockaded: boolean; occupied: number;
  food?: number; surplus?: number; growth_need?: number; queue?: Item[]; current?: { item: Item; cost: number; progress: number; rush: number } | null;
  buildings?: Id[]; tiles?: number[]; worked?: number[]; focus?: string; loyalty_delta?: number; happiness?: number; mood?: string;
  border?: number; border_need?: number; pressure?: number; can_strike?: boolean; rushed?: boolean; yields?: number[];
  /** What it does when nothing is queued. */ purpose?: Id | null; /** Building lots taken, and how many there are. */ room?: [number, number]; /** Per cent of a normal harvest this season. */ harvest?: number; /** Chance per turn that its guards catch a working spy. */ guard?: number;
}
export interface Research { known: Id[]; current: Id | null; queue: Id[]; progress: Record<Id, number>; pool: number }
export interface VictoryP { percent: number; detail: string; met: boolean }
export interface PlayerV {
  id: number; met: boolean; name: string; kind: "major" | "minor" | "free" | "ancient"; civ: Id; alive: boolean; human: boolean; bot: boolean;
  phase: "PeaceSimultaneous" | "WarActive" | "WarWaiting"; ready: boolean; score: number; era: number; might?: number; techs?: number; team?: number | null; religion: Id | null; tenets?: Id[]; ideology: Id | null;
  overlord: number | null; diplo_points: number; cities: number; victory: [Id, VictoryP][];
  minor?: { kind: Id; suzerain: number | null; influence: number; top: number; quests: { quest: Id; until: number; baseline: number }[] };
  gold?: number; reserved_gold?: number; influence?: number; income?: number[]; upkeep?: number; locked?: boolean; weariness?: number; lifetime?: number[];
  /** Per cent that the size of the realm adds to every research cost. */ sprawl?: number;
  capital?: number | null; caps?: string[]; tech?: Research; civic?: Research; tech_costs?: Record<Id, number>; civic_costs?: Record<Id, number>;
  resources?: [Id, number, number][]; great_points?: number; great_cost?: number; trade_capacity?: number; trade_used?: number; spy_capacity?: number;
  timed?: { source: string; until: number; mods?: any[] }[]; infamy?: number; laws?: Record<Id, Id>; law_after?: number; charters?: Id[]; crisis?: { id: Id; until: number; blocked: (string | null)[]; city?: string; at?: number | null; foe?: string; price?: [number, number][]; scale?: number } | null; /** Groundwork still missing, by technology: done, needed, what it is. */ practice?: Record<Id, [number, number, string]>; /** Counter-intelligence is on edge until this turn. */ alert?: Record<Id, number>; vows?: { text: string; until: number; now: number; need: number; kept: boolean }[]; openings?: Opening[]; work_share?: number; work_power?: number; stats?: Record<string, number>; space_steps?: number;
}
export type DealItem = { t: "gold"; amount: number } | { t: "gold_per_turn"; amount: number } | { t: "resource"; id: Id; amount: number } | { t: "city"; id: number } | { t: "agreement"; id: Id } | { t: "peace" };
export interface Deal { id: number; from: number; to: number; give: DealItem[]; take: DealItem[]; accepted: boolean; created: number }
export interface RelationV { a: number; b: number; war: { since: number; aggressor: number; casus_belli: Id } | null; agreements: Record<Id, number>; grievances: [number, number]; denounced: [number, number] | unknown; accused?: [number, number] }
export interface RouteV { id: number; owner: number; from?: number; to?: number; path: number[]; until?: number; blocked?: boolean; yields?: Record<string, number> }
export interface SpyV { id: number; owner: number; name: string; level: number; city?: number | null; mission?: Id | null; busy_until?: number; travelling?: boolean; cooldown_until?: number; captured_by: number | null }
export interface View {
  turn: number; turn_limit: number; season: Id; season_left: number; season_length?: number; pov: number | null; w: number; h: number; tiles: (TileRow | null)[];
  units: Record<string, UnitV>; cities: Record<string, CityV>; players: PlayerV[]; relations: RelationV[]; deals: Deal[];
  obligations: { from: number; to: number; item: DealItem; until: number }[]; routes: RouteV[]; spies: SpyV[];
  congress: { next: number; session: { resolution: Id; closes: number; options: number[]; voted: number[]; mine: unknown } | null; history: [number, Id, boolean, number | null][] };
  war_groups: { members: number[]; active: number }[]; wonders: Record<Id, number | null>; religions: Id[]; religion_slots: number;
  outcome: { winner: number; condition: Id; turn: number } | null;
  sky?: FrontV[]; omen?: [Id, number] | null; /** The hard season under way, or the one the signs point to and how far off it is. */ hardship?: Id | null; forecast?: [Id, number] | null; works?: WorkV[];
}
export interface Opening { kind: Id; city: number; tiles: number[]; dir: number; cost: number }
/** `look`: thirds finished, 4 when whole, 8 added when wrecked. Only the owner gets the books. */
export interface WorkV { id: number; owner: number; kind: Id; city: number; tiles: (number | null)[]; dir: number; look: number; cost?: number; progress?: number; effort?: number; driven?: boolean; halted?: boolean; broken?: boolean; begun?: number; done?: number | null }
export interface FrontV { kind: Id; tile: number; radius: number; until: number; heading: number }
export interface WorkDef extends Named { site: string; requires?: string[]; size: [number, number]; cost: number; per_tile?: number; walls?: number; city_yields?: Yields; tile_yields?: Yields; city?: any[]; empire?: any[] }
export interface LawDef extends Named { grim?: boolean; modifiers: any[] }
export interface CharterDef extends Named { icon: string; requires: string; law: LawDef[] }
export interface ChoiceDef { name: string; result: string; grim?: boolean; gold?: number; influence?: number; weariness?: number; effects?: { kind: string; amount?: number }[]; modifiers?: any[]; turns?: number; vow?: { text: string; turns: number } | null; then?: Id | null; scar?: string | null }
export interface CrisisDef extends Named { icon: string; silence: number; choice: ChoiceDef[]; /** 0 a choice, 1 a crisis, 2 the kind nobody sleeps after. */ gravity?: number; /** Which stage it is played on, see theatre.tsx. */ scene?: string; urgent?: boolean }
export interface HardshipDef extends Named { food_pct?: number; production_pct?: number; happiness?: number; unit_damage?: number; spared_tag?: string; spared_pct?: number }
export interface PurposeDef extends Named { icon: string; give: Yields; modifiers?: any[]; requires?: string | null; works?: boolean }
export interface StandingDef extends Named { at: number; modifiers: any[] }
export interface SkyDef extends Named { sight?: number; ranged?: number; move_cost?: number; unit_damage?: number; food_pct?: number; modifiers?: any[]; turns: any }
export interface GameEvent { turn: number; seq: number; kind: string; actor?: number; target?: number; tile?: number; to?: number; text: string; data?: Record<string, any> }

export interface Yields { food?: number; production?: number; gold?: number; science?: number; culture?: number; influence?: number }
export interface Named { id: Id; name: string; desc?: string }
export interface NodeDef extends Named { icon: string; era: number; cost: number; prereqs: Id[]; grants: string[]; modifiers: any[]; base?: Id | null; unique: boolean; track?: number }
export interface UnitDef extends Named { special?: boolean; look?: string; class: Id; cost: number; upkeep: number; strength: number; ranged: number; range: number; moves: number; sight: number; requires: string[]; tags: string[]; charges: number; era: number; resource?: Id | null; civ?: Id | null; replaces?: Id | null; abilities: { id: Id; name: string; desc: string; in_own_city: boolean }[] }
export interface ClassDef extends Named { layer: string; domain: string; tree?: Id | null; tags: string[]; icon: string }
export interface BuildingDef extends Named { special?: boolean; kind: "district" | "building" | "wonder" | "project"; cost: number; upkeep: number; yields: Yields; era: number; requires: string[]; walls: number; civ?: Id | null }
export interface CivDef extends Named { adjective: string; leader: string; archetype: string; trait_name: string; trait_desc: string; color: string; color2: string; motif: string; title?: string; temper?: string; flag?: string; style?: string; roof?: string; voice?: Record<string, string>; music?: Music | null; unit: UnitDef[]; building: BuildingDef[]; branch: NodeDef[]; replace: NodeDef[] }
export interface Music { scale: number[]; root: number; beat: number; lead: string; drone: boolean; pulse: number[]; theme: number[][] }
export interface PromotionDef extends Named { tree: Id; branch: string; tier: number; requires: Id[]; elite: boolean }
export interface RulesetSrc {
  rules: Record<string, any> & { purpose?: PurposeDef[] };
  terrain: { terrain: (Named & { water: boolean; deep: boolean; color: string; yields: Yields })[]; feature: (Named & { yields: Yields; defense: number; clear_requires?: string | null; natural_wonder?: { desc: string; elevation: string; aura: Yields; first: Yields; color: string } | null })[]; resource: (Named & { kind: "bonus" | "luxury" | "strategic"; icon: string; improvement: Id; yields: Yields; reveal?: string | null })[]; improvement: (Named & { icon: string; yields: Yields; requires?: string | null; bonus?: { cap: string; yields: Yields }[]; defense?: number })[] };
  techs: { era: Named[]; node: NodeDef[]; tracks?: string[] }; civics: { era: Named[]; node: NodeDef[]; tracks?: string[] };
  units: { class: ClassDef[]; unit: UnitDef[] }; promotions: { tree: (Named & { branches: string[] })[]; promotion: PromotionDef[] };
  buildings: { building: BuildingDef[] };
  doctrines: { doctrine: (Named & { kind: "religion" | "ideology"; requires: string; color: string; cost: number })[]; tenet: Named[]; tenets_per_religion: number };
  diplomacy: { agreement: (Named & { tags: string[]; peace_only: boolean })[]; casus_belli: (Named & { grievance_pct: number; infamy?: number })[]; standing?: StandingDef[]; resolution: (Named & { targets_player: boolean })[] };
  espionage: { mission: (Named & { turns: number; defensive: boolean })[] };
  environment: { season_length: number; season: (Named & { tint: string; hardship?: HardshipDef[]; turns?: number })[]; disaster: Named[]; weather?: SkyDef[]; omen?: SkyDef[] };
  projects?: { max_active: number; share_max: number; shift_work_pct: number; shift_unhappy: number; repair_pct: number; work: WorkDef[] };
  decisions?: { charter: CharterDef[]; crisis: CrisisDef[]; law_cooldown: number };
  victory: { condition: (Named & { kind: string; enabled: boolean })[] };
  minors: { envoy_cost: number; envoy_influence: number; suzerain_threshold: number; kind: (Named & { color: string })[]; quest: (Named & { amount: number })[] };
  civs: Record<Id, CivDef>;
}
export interface Ruleset { hash: string; src: RulesetSrc; trees: Record<Id, { tech: NodeDef[]; civic: NodeDef[] }> }
export interface Preview {
  attacker: string; defender: string; vs_city: boolean; ranged: boolean; attack: number; defense: number; attack_parts: [string, number][]; defense_parts: [string, number][];
  attacker_hp: number; defender_hp: number; defender_walls: number; wall_damage: number; deals: { min: number; avg: number; max: number }; takes: { min: number; avg: number; max: number };
  kill_chance: number; death_chance: number; withdraw_chance: number; captures: boolean;
}
export interface RoomSeat { seat: number; human: boolean; connected: boolean; steward: boolean }
export interface Room { host: number | null; name: string; paused: boolean; votes: number[]; left_ms: number | null; turn_seconds: number; on_disconnect: string; seats: RoomSeat[]; finished: boolean; at: number }
export interface Achievement { id: Id; name: string; desc: string; icon: string; tier: "bronze" | "silver" | "gold"; secret: boolean; goal: number; earned: number | null; progress: number; share: number }
