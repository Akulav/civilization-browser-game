// A small made-up world for the front page, drawn by the same engine as the real one.
import type { CityV, Ruleset, TileRow, UnitV, View } from "../types";
import { Grid } from "../world/hex";
import { vnoise } from "../world/noise";

export function diorama(rs: Ruleset): View {
  const w = 44, h = 26, g = new Grid(w, h), te = rs.src.terrain;
  const T = (id: string) => te.terrain.findIndex((x) => x.id === id), F = (id: string) => te.feature.findIndex((x) => x.id === id), I = (id: string) => te.improvement.findIndex((x) => x.id === id), R = (id: string) => te.resource.findIndex((x) => x.id === id);
  const n = (t: number, f: number, s: number) => { const p = Math.round(g.W * f); return vnoise((g.x(t) * p) / g.W, g.z(t) * f, p, s); };
  const tiles: TileRow[] = [];
  for (let t = 0; t < w * h; t++) {
    const mid = 1 - Math.abs(g.row(t) - h / 2) / (h / 2), e = n(t, 0.14, 5) * 0.65 + n(t, 0.35, 6) * 0.35 + mid * 0.2 - 0.1, m = n(t, 0.2, 8), k = n(t, 0.6, 9);
    if (e < 0.44) { tiles.push([T("ocean"), 0, -1, -1, -1, 1, 0, 0, -1, -1]); continue; }
    const lat = Math.abs(g.row(t) / h - 0.5) * 2, ter = lat > 0.86 ? "snow" : lat > 0.72 ? "tundra" : m < 0.34 ? "desert" : m < 0.52 ? "plains" : "grassland";
    const elev = e > 0.7 && k > 0.42 ? 2 : e > 0.58 && k > 0.52 ? 1 : 0;
    const feat = elev === 2 ? -1 : m > 0.5 && k > 0.55 ? F(lat < 0.25 && m > 0.66 ? "jungle" : "forest") : -1;
    tiles.push([T(ter), elev, feat, elev < 2 && feat < 0 && k < 0.24 ? R(["wheat", "cattle", "horses", "wine", "deer"][t % 5]) : -1, -1, 1, 0, 0, -1, -1]);
  }
  for (let t = 0; t < tiles.length; t++) if (tiles[t][0] === T("ocean")) for (let d = 0; d < 6; d++) { const o = g.neighbor(t, d); if (o >= 0 && !te.terrain[tiles[o][0]].water) { tiles[t][0] = T("coast"); break; } }
  const civs = Object.keys(rs.src.civs).sort(), cities: Record<string, CityV> = {}, units: Record<string, UnitV> = {};
  const land = tiles.map((r, t) => t).filter((t) => !te.terrain[tiles[t][0]].water && tiles[t][1] < 2 && g.row(t) > 5 && g.row(t) < h - 6);
  const seats: number[] = [];
  for (let k = 0; k < land.length && seats.length < 9; k++) { const t = land[(k * 37 + 11) % land.length]; if (seats.every((s) => g.distance(s, t) >= 5)) seats.push(t); }
  let id = 1;
  const kinds = ["swordsman", "horseman", "archer", "catapult", "commander", "settler", "musketman", "knight"];
  seats.forEach((t, i) => {
    const o = i % civs.length;
    tiles[t][2] = tiles[t][3] = -1;
    cities[id] = { id: id++, name: rs.src.civs[civs[o]].name, owner: o, tile: t, pop: 5 + ((i * 5) % 14), hp: 100, hp_max: 100, walls: i % 2 ? 50 : 0, strength: 20, capital: i < civs.length, original_capital_of: null, founder: o, doctrine: null, holy: false, loyalty: 90, blockaded: false, occupied: 0, stale: true };
    for (let d = 0; d < 6; d++) {
      const a = g.neighbor(t, d);
      if (a < 0) continue;
      const wet = te.terrain[tiles[a][0]].water;
      tiles[a][8] = o;
      if (!wet && tiles[a][1] === 0 && tiles[a][2] < 0) { tiles[a][4] = I(["farm", "farm", "pasture", "plantation", "mine", "farm"][(d + i) % 6]); if (d % 3 === 0) tiles[a][6] = 1; }
      const b = g.neighbor(a, d);
      if (b >= 0) { tiles[b][8] = o; if (d === i % 6 && tiles[b][1] < 2) { const sea = te.terrain[tiles[b][0]].water; units[id] = { id: id++, owner: o, kind: sea ? "caravel" : kinds[i % kinds.length], tile: b, hp: 100, formation: 1, embarked: false, fortified: false }; } }
    }
    tiles[t][8] = o; tiles[t][6] = 1;
  });
  // Nobody owns the land in a picture: borders are for playing.
  for (const r of tiles) r[8] = -1;
  return {
    turn: 1, turn_limit: 1, season: "summer", season_left: 1, pov: null, w, h, tiles, units, cities, relations: [], deals: [], obligations: [], routes: [], spies: [], congress: { next: 0, session: null, history: [] }, war_groups: [], wonders: { a: 0, b: 1 }, religions: [], religion_slots: 0, outcome: null,
    players: civs.map((c, i) => ({ id: i, met: true, name: c, kind: "major", civ: c, alive: true, human: false, bot: true, phase: "PeaceSimultaneous", ready: false, score: 0, era: 2, religion: null, ideology: null, overlord: null, diplo_points: 0, cities: 1, victory: [] })),
  };
}
