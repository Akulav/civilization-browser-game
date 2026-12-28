// A live match: the 3D world, the HUD over it, and what clicks and keys mean.
import { effect } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { gust, play, studio } from "../audio/audio";
import { hear } from "../audio/records.ts";
import { atWarWith, aim, game, go, joinError, joinMatch, leaveMatch, online, panel, prefs, query, route, selCity, selUnit, self } from "../state";
import type { Preview } from "../types";
import { type Pick, World } from "../world/world";
import { Btn, Guard, Icon } from "./bits";
import { CityPanel, closeCity, cityStep, doNext, EndTurn, hovered, Leaders, Left, loadReach, Minimap, nextUnit, Odds, openCity, PauseBar, picking, reach, pickRoad, selectUnit, settled, stackAt, TileCard, Top, unitOrder, UnitPanel, world } from "./hud";
import { Advisor } from "./advisor";
import { artMarkup, hasArt } from "./art";
import { watchLand } from "./land";
import { civStyle } from "./menu";
import { Alerts, Moments, stage, watchMoments } from "./moments";
import { Panels } from "./panels";
import { Crisis, lookAt } from "./statecraft";

async function aimAt(tile: number) {
  const g = game.value!, unit = selUnit.value!;
  try {
    const preview = await query<Preview>({ type: "preview", unit, target: tile });
    if (selUnit.value !== unit) return;
    play("select");
    aim.value = { unit, tile, preview };
    world.value?.setPath([g.view.units[unit].tile, tile], 1, true);
  } catch { play("error"); }
}
function onPick(p: Pick) {
  const g = game.value;
  if (!g) return;
  if (picking.value) { if (p.button === 0 && (!picking.value.tiles || picking.value.tiles.includes(p.tile))) picking.value.done(p.tile); return; }
  const u = selUnit.value !== null ? g.view.units[selUnit.value] : null, mine = u && u.owner === g.seat ? u : null, r = reach.value;
  const city = p.city !== undefined ? g.view.cities[p.city] : Object.values(g.view.cities).find((c) => c.tile === p.tile), foe = r?.targets.includes(p.tile);
  if (aim.value && aim.value.tile === p.tile) { void unitOrder({ type: "attack", target: p.tile }); return; }
  if (mine && p.button === 2) { foe ? void aimAt(p.tile) : p.tile !== mine.tile && void unitOrder({ type: "move", to: p.tile }); return; }
  if (p.button === 2) return;
  if (mine && foe) { void aimAt(p.tile); return; }
  if (p.unit !== undefined && g.view.units[p.unit]?.owner === g.seat) { selectUnit(p.unit); return; }
  if (p.city !== undefined) { openCity(p.city); return; }
  const stack = stackAt(g, p.tile);
  if (stack.length && (!mine || settled(mine) || mine.tile === p.tile || !r?.tiles.includes(p.tile))) {
    const i = stack.findIndex((x) => x.id === selUnit.value);
    // Clicking a garrisoned city again opens the city itself.
    if (i === stack.length - 1 && city?.owner === g.seat) openCity(city.id);
    else selectUnit(stack[(i + 1) % stack.length].id);
    return;
  }
  if (mine && !settled(mine) && r?.tiles.includes(p.tile)) { void unitOrder({ type: "move", to: p.tile }); return; }
  if (city) { openCity(city.id); return; }
  // Too far for this turn: it sets out now and goes on by itself every turn.
  if (mine && !settled(mine) && p.tile !== mine.tile && p.tile >= 0) { void unitOrder({ type: "move", to: p.tile }); return; }
  if (selCity.value !== null) closeCity(); else selectUnit(null);
}
/** The pointer says what a click would do: a blade over a target, a hand over what can be picked or walked to. */
let blade = "";
function point(tile: number) {
  const g = game.value, el = document.querySelector<HTMLElement>(".map-gl");
  if (!g || !el) return;
  const id = selUnit.value, mine = id !== null && g.view.units[id]?.owner === g.seat, free = mine && !settled(g.view.units[id!]), r = reach.value;
  if (!blade && hasArt("sword")) blade = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 24 24">${artMarkup("sword")}</svg>`)}") 17 17, crosshair`;
  el.style.cursor = picking.value ? (!picking.value.tiles || picking.value.tiles.includes(tile) ? "pointer" : "not-allowed") : mine && r?.targets.includes(tile) ? blade || "crosshair"
    : (free && r?.tiles.includes(tile)) || stackAt(g, tile).length || Object.values(g.view.cities).some((c) => c.tile === tile) ? "pointer" : "";
}
let hoverTimer = 0;
function onHover(tile: number) {
  hovered.value = tile;
  point(tile);
  const w = world.value, g = game.value, id = selUnit.value;
  if (aim.value) return;
  w?.setPath(null);
  clearTimeout(hoverTimer);
  const u = id !== null ? g?.view.units[id] : null;
  if (!w || !u || u.owner !== g!.seat || settled(u) || tile < 0 || tile === u.tile || picking.value || reach.value?.targets.includes(tile)) return;
  hoverTimer = window.setTimeout(async () => {
    try { const p = await query<{ steps: number[]; turns: number }>({ type: "path", unit: u.id, to: tile }); if (hovered.value === tile && selUnit.value === u.id && !aim.value) { w.setPath([u.tile, ...p.steps.filter((s) => s !== u.tile)], p.turns); const el = document.querySelector<HTMLElement>(".map-gl"); if (el && !el.style.cursor) el.style.cursor = "pointer"; } } catch { /* unreachable: no line */ }
  }, 70);
}
/** A pans the map, except with a worker selected, where it hands over the work. */
const automates = () => { const g = game.value, u = g && selUnit.value !== null ? g.view.units[selUnit.value] : null; return !!u && u.owner === g!.seat && u.order?.t !== "automate" && !!document.querySelector('[data-tip="automate"]'); };
function onKey(e: KeyboardEvent) {
  if (stage.value.length) return;
  if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || e.ctrlKey || e.metaKey || e.altKey || !game.value) return;
  if (panel.value) { if (e.key === "Escape") panel.value = null; return; }
  if (e.key === "Enter" && (e.target as HTMLElement).tagName === "BUTTON") return;
  const u = selUnit.value !== null, keys: Record<string, () => void> = {
    Enter: () => (aim.value ? void unitOrder({ type: "attack", target: aim.value.tile }) : doNext()), n: () => nextUnit(), t: () => { panel.value = "tech"; }, c: () => { panel.value = "civic"; }, r: () => { panel.value = "diplomacy"; }, h: () => { const c = self.value?.capital, t = c ? game.value!.view.cities[c]?.tile : undefined; if (t !== undefined) world.value?.lookAt(t); },
    g: () => { prefs.value = { ...prefs.value, grid: !prefs.value.grid }; }, y: () => { prefs.value = { ...prefs.value, yields: !prefs.value.yields }; }, "[": () => cityStep(-1), "]": () => cityStep(1), "+": () => world.value?.zoom(0.8), "=": () => world.value?.zoom(0.8), "-": () => world.value?.zoom(1.25),
    Escape: () => { if (picking.value) { picking.value = null; void loadReach(); } else if (aim.value) { aim.value = null; world.value?.setPath(null); } else if (selCity.value !== null) closeCity(); else if (u) selectUnit(null); else panel.value = "menu"; },
    ...(u ? { f: () => void unitOrder({ type: "fortify" }), e: () => void unitOrder({ type: "heal" }), z: () => void unitOrder({ type: "sleep" }), x: () => void unitOrder({ type: "explore" }), b: () => void unitOrder({ type: "found" }), p: () => void unitOrder({ type: "pillage" }), ...(document.querySelector('[data-tip="road_to"]') ? { l: pickRoad } : {}), ...(automates() ? { a: () => void unitOrder({ type: "automate" }) } : {}) } : {}),
  };
  const f = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (f) { e.preventDefault(); f(); }
}

export function Match() {
  const id = route.value.id, el = useRef<HTMLDivElement>(null), g = game.value?.id === id ? game.value : null, ready = !!g, q = prefs.value.quality, [fail, setFail] = useState("");
  useEffect(() => { joinMatch(id); return () => { selUnit.value = null; selCity.value = null; aim.value = null; panel.value = null; leaveMatch(); }; }, [id]);
  useEffect(() => {
    if (!ready || !el.current || !game.value) return;
    let w: World;
    try { w = new World(el.current, game.value!.rs, game.value!.view, q, { pick: onPick, hover: onHover, fx: (k, gain, pan) => play(k, gain, pan), hear: (mix, wind, frost) => { hear(mix); gust(wind, frost); } }); } catch (e) { console.error(e); setFail("This browser could not start 3D graphics. Turn on hardware acceleration, or try another browser."); return; }
    world.value = w; lookAt.value = (t) => w.lookAt(t, false, 11); w.whenWhole(() => el.current?.classList.add("whole"));
    if (import.meta.env.DEV) Object.assign(window, { world: w, dev: { game, query, selectUnit, studio } });
    let last = game.value!.n;
    const stop = effect(() => {
      const s = game.value;
      if (!s || (s.n === last && !s.snap)) return;
      last = s.n;
      w.war = atWarWith(s.view, s.seat).some((p) => s.view.players[p]?.kind === "major");
      w.update(s.view, s.events, s.snap);
      if (selUnit.peek() !== null) { if (!s.view.units[selUnit.peek()!]) selectUnit(null); else if (aim.peek() === null) void loadReach(); }
    });
    const opts = effect(() => { const p = prefs.value; w.setLines(p.grid); w.showResources = p.resources; w.edgePan = p.edgePan; w.days = p.days; });
    const land = watchLand(w);
    return () => { stop(); opts(); land(); world.value = null; lookAt.value = null; w.dispose(); };
  }, [ready, q]);
  useEffect(() => (ready ? watchMoments() : undefined), [ready]);
  useEffect(() => { addEventListener("keydown", onKey); return () => removeEventListener("keydown", onKey); }, []);
  const over = g?.view.outcome;
  useEffect(() => { if (over) setTimeout(() => { panel.value = "victory"; }, 1600); }, [!!over]);
  const fallen = g && !over && !g.view.players[g.seat].alive;
  useEffect(() => { if (fallen) { play("defeat"); selectUnit(null); panel.value = "fallen"; } }, [!!fallen]);
  if (joinError.value || fail) return <div class="loading"><h2>{fail ? "No picture" : "You cannot enter this match"}</h2><p>{fail || joinError.value}</p><Btn kind="main" onClick={() => go("")}>Back to the start</Btn></div>;
  if (!g) return <div class="loading"><Icon id="wheel" size={44} />Unrolling the map</div>;
  return <div class="match" style={civStyle(g.rs.src.civs[g.view.players[g.seat].civ])}>
    <div class="map" ref={el} /><div class="loading unroll"><Icon id="wheel" size={44} />Unrolling the map</div>
    {world.value && <><div class={`hud${selCity.value !== null ? " incity" : ""}`}><Guard again={g.n}><Top /></Guard><Guard again={g.n}><Left /></Guard><span /><Guard again={`${g.n}/${selCity.value}`}>{selCity.value !== null ? <CityPanel key={selCity.value} /> : <div class="right"><Leaders /></div>}</Guard>
      <div class="bottom-left"><Guard again={`${g.n}/${selUnit.value}`}><UnitPanel /></Guard></div><div class="bottom-mid"><Guard again={hovered.value}>{aim.value ? <Odds /> : <TileCard />}</Guard></div>{selCity.value === null && <div class="bottom-right"><Guard again={g.n}><Minimap /></Guard><EndTurn /></div>}</div>
      <PauseBar /><Guard again={g.n}><Alerts /></Guard><Guard again={panel.value}><Panels /></Guard><Guard again={g.n}><Advisor /></Guard><Guard again={g.n}>{!panel.value && !stage.value.length && <Crisis />}</Guard><Guard again={g.n}><Moments /></Guard></>}
    {!online.value && <div class="paused solid"><Icon id="wheel" />Reconnecting</div>}
  </div>;
}
