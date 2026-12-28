// Turns ruleset data into sentences.
import { buildingPic, nodePic, statPic, unitPic } from "./pictures.ts";
import type { BuildingDef, Item, NodeDef, Ruleset, UnitDef, Yields } from "../types";

export const human = (id: string) => { const s = id.replace(/_/g, " "); return s[0].toUpperCase() + s.slice(1); };
const STAT: Record<string, string> = { combat: "strength", moves: "movement", xp: "experience", city_strength: "city strength", city_hp: "city health", spy_offense: "mission success", spy_defense: "counter-intelligence", trade_yield: "trade yields", unit_cost: "unit cost", withdraw_chance: "chance to withdraw", heal: "healing", growth: "growth" };
const COND: Record<string, string> = { attacking: "attacking", defending: "defending", ranged: "with ranged attacks", melee: "in melee", vs_city: "against cities", rough: "in rough terrain", open: "in open terrain", friendly_land: "in friendly land", foreign_land: "in foreign land", at_war: "while at war", at_peace: "while at peace", capital: "in the capital", coastal: "in coastal cities", city_river: "in river cities", happy: "in happy cities", garrisoned: "with a garrison", river_crossing: "across rivers", trade_hub: "in trade hubs", aura: "near a commander", wounded_self: "when wounded", wounded_target: "against wounded units", follows_doctrine: "where your faith is followed", flanking: "when flanking", fortified: "while fortified", amphibious: "landing from the sea", settled: "in established cities", winter: "in winter" };
export function modText(m: { stat: string; add?: number; pct?: number; when?: string[] }) {
  const n = m.add ? `${m.add > 0 ? "+" : "−"}${Math.abs(m.add)}` : `${(m.pct ?? 0) > 0 ? "+" : "−"}${Math.abs(m.pct ?? 0)}%`;
  const when = (m.when ?? []).map((c) => COND[c] ?? (c.startsWith("vs:") ? `against ${human(c.slice(3)).toLowerCase()}` : c.startsWith("building:") ? `with a ${human(c.slice(9)).toLowerCase()}` : c.startsWith("era_min:") ? "in later eras" : c.includes(":") ? `for ${human(c.split(":")[1]).toLowerCase()}` : human(c).toLowerCase()));
  return `${n} ${STAT[m.stat] ?? human(m.stat).toLowerCase()}${when.length ? " " + when.join(", ") : ""}`;
}

const YWORD: Record<string, string> = { food: "Food", production: "Production", gold: "Gold", science: "Science", culture: "Culture", influence: "Influence" };
export const yieldText = (y: Yields | undefined | null) => Object.entries(y ?? {}).filter(([, v]) => v).map(([k, v]) => `+${v} ${YWORD[k] ?? k}`).join(", ");
/** Powers the engine grants directly, in plain words. */
const POWER: Record<string, [icon: string, name: string, what: string]> = {
  unlocks_coastal_embark: ["boats", "Cross the shallows", "Land units may board boats and travel along the coast."],
  unlocks_ocean_embark: ["ship", "Cross the ocean", "Land units may board boats on deep water too."],
  can_cross_deep_ocean: ["compass", "Deep-water ships", "Your ships may sail the open ocean. Other continents are now in reach."],
  unlocks_roads: ["road", "Roads", "Builders lay roads tile by tile, or all the way to a place you pick. Units move faster along them, and supplies flow. Rivers get a timber bridge."],
  unlocks_railroads: ["train", "Railroads", "Your roads become railways: movement along them costs almost nothing."],
  unlocks_trade_routes: ["trade", "Trade routes", "Traders can link two cities and bring home Gold, and Science from those ahead of you."],
  unlocks_spy_network: ["mask", "Espionage", "Train spies, plant them in foreign cities and steal, sabotage or listen. A new panel opens on the left."],
  unlocks_religion: ["faith", "Found a religion", "Choose a faith and its tenets. It spreads from city to city and holds your people together."],
  unlocks_ideology: ["scroll", "Adopt an ideology", "Choose how your modern state is run. Others who chose differently will push back."],
  unlocks_congress: ["globe", "World Congress", "Nations vote on resolutions that bind everyone. Influence buys votes."],
  unlocks_embassies: ["influence", "Embassies", "Exchange envoys with others and see how they are doing."],
  unlocks_vassalage: ["crown", "Vassals", "A beaten rival may bend the knee instead of dying."],
  forms_corps: ["helmet", "Corps", "Merge two units of a kind into a stronger one."],
  forms_armies: ["helmet", "Armies", "Merge a corps with a third unit into an army."],
  builds_monuments: ["wonder", "Monuments", "Stone that outlives its builders."],
  builds_bridges: ["bridge", "Bridges", "Your timber crossings become stone bridges, and roads cross rivers without slowing anyone down."],
};
/** The colour family of an unlock, so that kinds can be told apart at a glance. */
export type Tone = "unit" | "building" | "wonder" | "land" | "power" | "law" | "bonus";
const TONE: Record<string, Tone> = { Unit: "unit", "Reason for war": "unit", Building: "building", District: "building", Project: "wonder", Wonder: "wonder", "Builders can make": "land", "Builders can": "land", "Better land": "land", "Reveals on the map": "land", "A question to settle": "law", Treaty: "law", "Lasting bonus": "bonus" };
export const tone = (u: Unlock): Tone => TONE[u.kind] ?? "power";
export interface Unlock { icon: string; better?: boolean; kind: string; name: string; stats?: string; desc?: string; civ?: string | null; replaces?: string | null; id?: string }

export class Book {
  units = new Map<string, UnitDef>();
  buildings = new Map<string, BuildingDef>();
  private byCap = new Map<string, Unlock[]>();
  constructor(public rs: Ruleset) {
    const s = rs.src, civs = Object.values(s.civs), add = (cap: string | null | undefined, u: Unlock) => { if (!cap) return; const l = this.byCap.get(cap) ?? []; l.push(u); this.byCap.set(cap, l); };
    for (const [list, civ] of [[s.units.unit, null], ...civs.map((c) => [c.unit, c.id])] as [UnitDef[], string | null][]) for (const u of list) {
      this.units.set(u.id, u);
      const cls = s.units.class.find((c) => c.id === u.class), res = u.resource ? s.terrain.resource.find((r) => r.id === u.resource)?.name : null;
      const stats = [u.strength > 0 && `Strength ${u.strength}`, u.ranged > 0 && `Ranged ${u.ranged}, reaches ${u.range}`, `Moves ${u.moves}`, u.charges > 0 && `${u.charges} uses`, res && `needs ${res}`].filter(Boolean).join(" · ");
      (u.requires ?? []).forEach((c) => add(c, { icon: this.unitIcon(u.id), kind: "Unit", name: u.name, stats, desc: u.desc || cls?.desc, civ, replaces: u.replaces, id: u.id }));
    }
    for (const [list, civ] of [[s.buildings.building, null], ...civs.map((c) => [c.building, c.id])] as [BuildingDef[], string | null][]) for (const b of list) {
      this.buildings.set(b.id, b);
      (b.requires ?? []).forEach((c) => add(c, { icon: this.buildingIcon(b), kind: human(b.kind), name: b.name, stats: this.buildingStats(b), desc: b.desc, civ, replaces: (b as any).replaces, id: b.id }));
    }
    for (const i of s.terrain.improvement) {
      const on = s.terrain.resource.filter((r) => r.improvement === i.id).map((r) => r.name);
      add(i.requires, { icon: i.icon, kind: "Builders can make", name: i.name, stats: yieldText(i.yields) || (i.defense ? `+${i.defense} defence` : ""), desc: on.length ? `Works ${on.slice(0, 7).join(", ")}${on.length > 7 ? " and more" : ""}.` : i.desc });
      for (const b of i.bonus ?? []) add(b.cap, { icon: i.icon, better: true, kind: "Better land", name: `Every ${i.name.toLowerCase().replace(/s$/, "")}`, stats: yieldText(b.yields) });
    }
    for (const f of s.terrain.feature) add(f.clear_requires, { icon: "axe", kind: "Builders can", name: `Clear ${f.name.toLowerCase()}`, desc: "Opens the ground and gives a burst of Production." });
    for (const r of s.terrain.resource) add(r.reveal, { icon: r.icon, kind: "Reveals on the map", name: r.name, stats: r.kind === "strategic" ? "Strategic resource" : yieldText(r.yields), desc: this.usedFor(r.id) });
    for (const c of s.decisions?.charter ?? []) add(c.requires, { icon: c.icon, kind: "A question to settle", name: c.name, desc: `${c.law.map((l) => l.name).join(", ")}: one becomes law, for good.` });
    for (const a of s.diplomacy.agreement as any[]) add(a.requires, { icon: "t_diplomatic_service", kind: "Treaty", name: a.name, desc: a.desc });
    for (const a of s.diplomacy.casus_belli as any[]) add(a.requires, { icon: "sword", kind: "Reason for war", name: a.name, desc: `${a.desc} ${a.infamy ? `Costs ${a.infamy} infamy.` : "The world will not hold it against you."}` });
  }
  private usedFor(res: string) {
    const all = this.rs.src.units.unit.filter((u) => u.resource === res).map((u) => u.name).concat([...this.buildings.values()].filter((b) => (b as any).resource === res).map((b) => b.name));
    return all.length ? `Needed for ${[...new Set(all)].join(", ")}.` : undefined;
  }
  buildingIcon = (b?: BuildingDef | null) => (b ? buildingPic(b.id, (b as any).replaces, b.kind === "wonder" ? "wonder" : b.kind === "project" ? "rocket" : b.kind === "district" ? "arch" : "city") : "city");
  nodeIcon = nodePic;
  /** Everything a building does, on one line. */
  buildingStats(b: BuildingDef) {
    const x = b as any;
    return [yieldText(b.yields), ...(x.modifiers ?? []).map(modText), ...(x.empire ?? []).map((m: any) => `${modText(m)} across your empire`), b.walls > 0 && `Walls ${b.walls}`, x.resource && `needs ${this.rs.src.terrain.resource.find((r) => r.id === x.resource)?.name}`].filter(Boolean).join(" · ");
  }
  unitIcon = (id: string) => { const u = this.units.get(id); return unitPic(id, u?.replaces, this.rs.src.units.class.find((c) => c.id === u?.class)?.icon); };
  item(i: Item) {
    if (i.t === "unit") { const u = this.units.get(i.id); return { name: u?.name ?? i.id, icon: this.unitIcon(i.id), desc: u?.desc ?? "" }; }
    const b = this.buildings.get(i.id);
    return { name: b?.name ?? i.id, icon: this.buildingIcon(b), desc: b?.desc ?? "" };
  }
  /** What a technology or civic opens up for one civilization, in plain words. */
  gives(n: NodeDef, civ: string): Unlock[] {
    const out: Unlock[] = [];
    for (const cap of n.grants ?? []) {
      const l = (this.byCap.get(cap) ?? []).filter((x) => !x.civ || x.civ === civ), mine = l.filter((x) => x.civ === civ).map((x) => x.replaces);
      const use = l.filter((x) => x.civ || !mine.includes(x.id)), p = POWER[cap];
      if (p) out.push({ icon: p[0], kind: "New power", name: p[1], desc: p[2] });
      out.push(...use.filter((x) => !p || x.name !== p[1]));
      if (!p && !use.length) out.push({ icon: "check", kind: "New power", name: human(cap.replace(/^(unlocks|builds|trains|can|reveals|allows|casus)_/, "")) });
    }
    for (const m of n.modifiers ?? []) { const t = modText(m); out.push({ icon: statPic(m.stat), better: true, kind: "Lasting bonus", name: t[0].toUpperCase() + t.slice(1) }); }
    const rank = ["A question to settle", "New power", "Unit", "Wonder", "District", "Building"];
    return out.sort((a, b) => (rank.indexOf(a.kind) + 1 || 9) - (rank.indexOf(b.kind) + 1 || 9));
  }
  /** The unlocks as one readable sentence. */
  sentence(n: NodeDef, civ: string) {
    const g = this.gives(n, civ), names = g.map((x) => (x.kind === "Reveals on the map" ? `${x.name} on the map` : x.kind === "Better land" ? `${x.stats} on ${x.name.toLowerCase()}` : x.name));
    return names.length ? names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] : "A step toward greater things";
  }
}
const books = new WeakMap<Ruleset, Book>();
export const book = (rs: Ruleset) => { let b = books.get(rs); if (!b) books.set(rs, (b = new Book(rs))); return b; };
