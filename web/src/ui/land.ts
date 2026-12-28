// What land is worth: asked of the server once per tile and update, shown on the tile card and, when it helps, on the map.
import { effect, signal } from "@preact/signals";
import { game, prefs, query, selCity, selUnit } from "../state";
import { book } from "./words";
import type { World } from "../world/world";

export interface Worth { y: number[]; cost: number; shelter: number }
/** Tile to worth, for the update of the match it was asked in. */
export const lands = signal<Map<number, Worth>>(new Map());
let match = "", fresh = new Map<number, number>(), asked = new Set<number>(), timer = 0;
/** Makes sure these tiles are known; answers arrive in `lands`. Several requests in one moment become one question. */
export function want(tiles: number[]) {
  const g = game.peek();
  if (!g) return;
  if (match !== g.id) { match = g.id; fresh = new Map(); asked = new Set(); lands.value = new Map(); }
  for (const t of tiles) if (g.view.tiles[t] && fresh.get(t) !== g.n) asked.add(t);
  if (!asked.size || timer) return;
  timer = window.setTimeout(async () => {
    timer = 0;
    const now = game.peek(), list = [...asked].slice(0, 1400); asked = new Set([...asked].slice(1400));
    if (!now || now.id !== match) return;
    list.forEach((t) => fresh.set(t, now.n));
    try {
      const rows = await query<[number, number[], number, number][]>({ type: "land", tiles: list });
      if (game.peek()?.id !== match) return;
      const m = new Map(lands.peek()); for (const [t, y, cost, shelter] of rows) m.set(t, { y, cost, shelter });
      lands.value = m;
    } catch { list.forEach((t) => fresh.delete(t)); }
    if (asked.size) want([]);
  }, 45);
}

/** The tiles whose yields belong on the map now: all of them if asked for, else the land that the open city, the settler or the worker is about. */
function lens(w: World): number[] {
  const g = game.value, city = selCity.value, unit = selUnit.value;
  if (!g) return [];
  const v = g.view, near = (at: number, r: number, ok: (t: number) => boolean) => v.tiles.flatMap((row, t) => (row && w.grid.distance(at, t) <= r && ok(t) ? [t] : []));
  if (prefs.value.yields) return v.tiles.flatMap((row, t) => (row ? [t] : []));
  const c = city !== null ? v.cities[city] : null, u = unit !== null ? v.units[unit] : null;
  if (c) return near(c.tile, g.rs.src.rules.city.work_radius, (t) => v.tiles[t]![8] === g.seat || v.tiles[t]![8] < 0);
  const kind = u && u.owner === g.seat ? book(g.rs).units.get(u.kind)?.class : "";
  if (kind === "settler") return near(u!.tile, 3, (t) => v.tiles[t]![8] === g.seat || v.tiles[t]![8] < 0);
  if (kind === "builder" && u!.order?.t !== "automate") return near(u!.tile, 2, (t) => v.tiles[t]![8] === g.seat);
  return [];
}
/** Keeps the map's yields in step with the match and the selection. */
export const watchLand = (w: World) => effect(() => {
  const l = lens(w), m = lands.value;
  want(l);
  w.yields = l.length ? new Map(l.flatMap((t) => (m.has(t) ? [[t, m.get(t)!.y] as [number, number[]]] : []))) : null;
});
