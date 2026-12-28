// The pieces that stay on screen during a match.
import { nodePic } from "./pictures.ts";
import { useEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { play } from "../audio/audio";
import { aim, atWarWith, chat, game, log, order, panel, prefs, query, rival, room, roomAct, selCity, selUnit, toast, type Live } from "../state";
import type { GameEvent, PlayerV, Preview, UnitV } from "../types";
import { PILLAGED, SITE, VISIBLE } from "../types";
import { onDark } from "../world/colors";
import { World } from "../world/world";
import { Bar, Btn, Flag, Icon, num, signed, Tabs, type YieldId, YIELDS, YNAME, YieldMap, YieldRow } from "./bits";
import { advice, Star } from "./advisor";
import { lands, want } from "./land";
import { alerts, newsTone, seeAlert } from "./moments";
import { freshWorks } from "./mega";
import { aside, crisisDef, later, openQuestions, standingOf } from "./statecraft";
import { status, turnsText } from "./tree";
import { book, human, modText } from "./words";

export const world = signal<World | null>(null);
export const hovered = signal(-1);
export interface Reach { unit: number; tiles: number[]; targets: number[]; improve: string[]; settle: string | null }
export const reach = signal<Reach | null>(null);
/** When set, the next map click answers this instead of selecting. */
export const picking = signal<{ hint: string; tiles?: number[]; done: (tile: number) => void } | null>(null);

/** A player's colour, lifted where it would sink into the dark panels. */
export const colorOf = (p: number) => `#${onDark(world.value?.color(p) ?? 0x888888).toString(16).padStart(6, "0")}`;
const bright = (h: string) => { const n = parseInt(h.slice(1), 16); return (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11 > 150; };
export function PCrest({ p }: { p: PlayerV }) {
  const g = game.value!, c = g.rs.src.civs[p.civ], col = colorOf(p.id);
  if (p.met && c?.flag) return <span class="crest flagged" style={{ borderColor: col }}><Flag civ={c} /></span>;
  return <span class="crest" style={{ background: col, color: bright(col) ? "#17201f" : "#fff" }}>{p.kind === "ancient" ? <Icon id="question" size={16} /> : p.kind === "minor" ? <Icon id="city" size={16} /> : p.met ? (c?.name[0] ?? "?") : "?"}</span>;
}
export const pname = (g: Live, id: number) => { const p = g.view.players[id]; return !p ? "Someone" : id === g.seat ? "You" : p.met ? p.name : "An unmet civilization"; };
export const eraName = (g: Live, e: number) => g.rs.src.techs.era[Math.min(e, g.rs.src.techs.era.length - 1)]?.name ?? "";

export function openDiplomacy(p: number) { rival.value = p; panel.value = "diplomacy"; }

// ---------- top bar ----------
/** A stock that runs to its new value instead of jumping, green on the way up and red on the way down. */
function Tally({ v }: { v: number }) {
  const [shown, set] = useState(v), was = useRef(v), [way, turn] = useState("");
  useEffect(() => {
    const a = was.current, t0 = performance.now(); was.current = v;
    if (a === v) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { set(v); return; }
    turn(v > a ? "up" : "down"); let id = 0;
    const step = () => { const k = Math.min(1, (performance.now() - t0) / 700), e = 1 - (1 - k) ** 3; set(k < 1 ? Math.round((a + (v - a) * e) / 100) * 100 : v); if (k < 1) id = requestAnimationFrame(step); else turn(""); };
    id = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(id); set(v); turn(""); };
  }, [v]);
  return <span class={`tally ${way}`}>{num(shown)}</span>;
}
export function Top() {
  const g = game.value!, me = g.view.players[g.seat], inc = me.income ?? [];
  const season = g.rs.src.environment.season.find((s) => s.id === g.view.season);
  const omen = g.view.omen ? g.rs.src.environment.omen?.find((o) => o.id === g.view.omen![0]) : undefined;
  const stat = (id: YieldId, main: string, sub: string, open: string, stock?: number) => <button type="button" class="stat" data-tip={id === "gold" ? "gold" : undefined} title={sub[0] === "+" || sub[0] === "−" ? `${YNAME[id]}: ${main}, ${sub} each turn` : `${YNAME[id]}: ${main} each turn`} onClick={() => { play("click"); panel.value = open; }}><span class={`y y-${id}`}><Icon id={id} size={18} />{stock === undefined ? main : <Tally v={stock} />}</span><small class="num">{sub}</small></button>;
  return <div class="top solid motif">
    {stat("gold", num(me.gold ?? 0), signed((inc[2] ?? 0) - (me.upkeep ?? 0)), "economy", me.gold ?? 0)}
    {stat("science", signed(inc[3] ?? 0), "Science", "tech")}
    {stat("culture", signed(inc[4] ?? 0), "Culture", "civic")}
    {stat("influence", num(me.influence ?? 0), signed(inc[5] ?? 0), "diplomacy", me.influence ?? 0)}
    <Goods g={g} list={me.resources ?? []} />{omen && <span class={`omen ${omen.id}`} title={`${omen.desc}\n${(omen.modifiers ?? []).map(modText).join(", ")}`}><Icon id={omen.id} size={18} /><span><b>{omen.name}</b><small>{Math.max(1, g.view.omen![1] - g.view.turn)} more</small></span></span>}
    <span class={`season ${g.view.season}`} title={`${season?.name ?? ""}, ${g.view.season_left} turns left`}><Icon id={g.view.season} size={20} /><span><b>{season?.name}</b><small>{g.view.season_left} {g.view.season_left === 1 ? "turn" : "turns"} left</small></span></span>
    <button type="button" class="stat" onClick={() => { panel.value = "victory"; }}><b class="num">Turn {g.view.turn}</b><small>{eraName(g, me.era)}</small></button>
    <Btn kind="ghost" icon="book" aria-label="Handbook" title="Handbook" onClick={() => { panel.value = "book"; }} />
    <Btn kind="ghost" icon="menu" aria-label="Menu" title="Menu" onClick={() => { panel.value = "menu"; }} />
  </div>;
}

/** What armies need stays in view; luxuries are one number, with the list behind it. */
function Goods({ g, list }: { g: Live; list: [string, number, number][] }) {
  const all = list.map(([id, have, used]) => ({ r: g.rs.src.terrain.resource.find((x) => x.id === id)!, free: have - used, have })), lux = all.filter((x) => x.r.kind === "luxury"), arms = all.filter((x) => x.r.kind !== "luxury");
  return <div class="row wrap grow goods">{arms.map(({ r, free, have }) => <span key={r.id} class="y" title={`${r.name}: ${free} free of ${have}`}><Icon id={r.icon} size={16} />{free}</span>)}{lux.length > 0 && <span class="y" title={`Luxuries: ${lux.map((x) => `${x.r.name} ${x.free}`).join(", ")}`}><Icon id="gems" size={16} />{lux.length}</span>}</div>;
}

// ---------- research and shortcuts ----------
function Research({ kind }: { kind: "tech" | "civic" }) {
  const g = game.value!, me = g.view.players[g.seat], r = me[kind]!, s = r.current ? status(g, kind, r.current) : null, next = r.queue[0] ? status(g, kind, r.queue[0]).n.name : null, left = g.rs.trees[me.civ][kind].length > r.known.length;
  return <button type="button" class={`research solid ${kind}${s || !left ? "" : " idle"}`} data-tip={kind} title={s ? `Gives: ${book(g.rs).sentence(s.n, me.civ)}` : undefined} onClick={() => { play("click"); panel.value = kind; }}>
    <span class="ring" style={{ "--p": `${s?.pct ?? 0}%` }}><Icon id={s ? nodePic(s.n) : kind === "tech" ? "science" : "culture"} size={34} /></span>
    <span class="rtext"><small>{s ? (kind === "tech" ? "Researching" : "Developing") : kind === "tech" ? "Technology" : "Civics"}</small><b>{s?.n.name ?? (left ? (kind === "tech" ? "Choose research" : "Choose a civic") : "All complete")}</b>{s && <em class="num">{turnsText(s.turns)}{next && <span>, then {next}</span>}</em>}</span>
  </button>;
}
export function Left() {
  const g = game.value!, v = g.view, me = v.players[g.seat], offers = v.deals.filter((d) => d.to === g.seat).length, vote = v.congress.session && !v.congress.session.voted.includes(g.seat) ? 1 : 0, cap = (c: string) => !!me.caps?.includes(c);
  const idle = v.spies.filter((s) => s.owner === g.seat && !s.mission && !s.travelling && s.captured_by === null && (s.cooldown_until ?? 0) <= v.turn).length, faith = !me.religion && cap("unlocks_religion") && v.religions.length < v.religion_slots ? 1 : 0;
  const [seen, mark] = useState(chat.value.length), unread = chat.value.length - seen;
  useEffect(() => { if (panel.value === "log") mark(chat.value.length); }, [panel.value, chat.value.length]);
  const b = (id: string, icon: string, label: string, pip = 0) => <Btn small icon={icon} data-tip={id} aria-label={label} title={label} onClick={() => { panel.value = id; }}>{pip > 0 ? <span class="pip">{pip}</span> : null}</Btn>;
  // A button appears the day it starts to mean something.
  return <div class="left"><Research kind="tech" /><Research kind="civic" />
    <div class="dock solid">{b("empire", "city", "Your empire")}{v.players.some((p) => p.id !== g.seat && p.met && p.kind !== "free") && b("diplomacy", "influence", "Diplomacy and trade", offers)}{(!!me.charters?.length || Object.keys(me.laws ?? {}).length > 0 || !!me.vows?.length) && b("laws", "code_of_laws", "Book of Laws", openQuestions(g).length)}{(!!me.openings?.length || Object.values(v.works ?? []).some((w) => w.owner === g.seat)) && b("works", "w_great_bridge", "Mega projects", freshWorks(g))}{(cap("unlocks_religion") || cap("unlocks_ideology") || !!me.religion || !!me.ideology) && b("faith", "faith", "Religion and ideology", faith)}{(cap("unlocks_spy_network") || v.spies.some((s) => s.owner === g.seat)) && b("spies", "mask", "Espionage", idle)}{(cap("unlocks_congress") || !!v.congress.session || v.congress.history.length > 0) && b("congress", "globe", "World Congress", vote)}{b("victory", "laurel", "Victory")}{b("log", "chat", "Chronicle and chat", unread)}</div>
    <News /></div>;
}

// ---------- news ----------
const NEWS_ICON: Record<string, string> = { war: "sword", halt: "eye", healed: "heart", peace: "dove", combat: "sword", city_captured: "sword", unit_lost: "skull", founded: "city", built: "hammer", trained: "helmet", wonder: "wonder", era: "crown", tech: "science", civic: "culture", disaster: "flame", deal_offer: "influence", congress: "globe", promoted: "star", route: "trade", route_done: "trade", religion: "faith", convert: "faith", great_person: "star4", quest: "scroll", quest_done: "scroll", victory_soon: "laurel", blockade: "ship", pillage: "flame", improved: "gear", site: "relic", contact: "people", suzerain: "influence", envoy: "influence", starve: "food", bankrupt: "gold", revolt: "flame", flip: "loyalty", mega_offer: "w_great_bridge", mega_start: "w_great_bridge", mega_stage: "w_great_bridge", mega_done: "w_great_bridge", mega_halt: "flame", mega_accident: "skull", mega_drop: "skull" };
export const newsIcon = (k: string) => NEWS_ICON[k] ?? (k.startsWith("spy") ? "mask" : "scroll");
export const goTo = (e: { tile?: number; to?: number }) => { const t = e.to ?? e.tile; if (t !== undefined && t !== null) world.value?.lookAt(t); };
/** News about other people that is still worth a line. */
const LOUD = new Set(["war", "peace", "city_captured", "wonder", "religion", "congress", "victory_soon", "quest", "deal_offer", "standing", "omen", "eliminated", "mega_done", "halt", "healed"]);
function News() {
  const g = game.value!, dull = new Set(["improved", "road", "route", "envoy", "controller", "treaty_end", "effect", "ability", "queue"]);
  // What touches you comes first; the rest of the world after.
  const weight = (e: GameEvent) => (newsTone(g, e) === "bad" ? 0 : newsTone(g, e) === "good" ? 1 : 2);
  const list = log.value.filter((e) => e.turn >= g.view.turn - 1 && e.kind !== "turn" && !dull.has(e.kind)).slice(-14).reverse().filter((e) => weight(e) < 2 || LOUD.has(e.kind)).sort((a, b) => weight(a) - weight(b)).slice(0, 4);
  return <div class="news" aria-label="News">{list.map((e) => <button type="button" class={`solid ${newsTone(g, e)}`} key={`${e.turn}.${e.seq}`} onClick={() => { play("click"); e.kind === "deal_offer" && e.actor !== undefined ? openDiplomacy(e.actor) : e.kind === "congress" ? (panel.value = "congress") : goTo(e); }}><Icon id={newsIcon(e.kind)} size={16} color={newsTone(g, e) ? undefined : "var(--mute)"} /><span>{e.text}</span></button>)}</div>;
}

// ---------- rivals ----------
export function Leaders() {
  const g = game.value!, v = g.view, wars = atWarWith(v, g.seat), seats = room.value?.seats;
  const list = v.players.filter((p) => p.kind === "major" && p.alive && p.met).sort((a, b) => b.score - a.score);
  return <div class="leaders">{list.map((p) => {
    const s = seats?.[p.id], me = p.id === g.seat, fame = standingOf(g, p.infamy ?? 0), mate = !me && p.team != null && p.team === v.players[g.seat].team;
    return <button type="button" key={p.id} class={`leader solid${wars.includes(p.id) ? " war" : mate ? " mate" : ""}`} title={`Score ${p.score}${p.might ? `, army strength ${p.might}` : ""}${p.techs !== undefined ? `, ${p.techs} technologies` : ""}`} onClick={() => { play("click"); me ? (panel.value = "empire") : openDiplomacy(p.id); }}>
      <PCrest p={p} /><span class="grow who"><b>{p.name}</b>{me && " (you)"}{mate && <span class="ally">Ally</span>}<small>{wars.includes(p.id) ? "At war with you" : !p.human ? "Bot" : s?.steward ? "Away, steward in charge" : s && !s.connected ? "Disconnected" : p.ready ? "Ready" : "Playing"}</small></span>
      {fame && <Icon id="flame" size={15} title={`${fame.name}: infamy ${p.infamy}`} />}{p.ready && <Icon id="check" size={15} title="Ready" />}<b class="num">{p.score}</b></button>;
  })}</div>;
}

// ---------- unit panel ----------
export const idleUnits = (g: Live) => Object.values(g.view.units).filter((u) => u.owner === g.seat && (u.moves ?? 0) > 0 && !u.order);
export function nextUnit(after?: number) {
  const g = game.value;
  if (!g) return;
  const l = idleUnits(g).sort((a, b) => a.id - b.id), i = l.findIndex((u) => u.id > (after ?? selUnit.value ?? -1)), u = l[i < 0 ? 0 : i];
  if (u) selectUnit(u.id, true); else { selectUnit(null); toast("Every unit has its orders."); }
}
export function selectUnit(id: number | null, look = false) {
  const g = game.value;
  aim.value = null; selCity.value = null; selUnit.value = id;
  if (id !== null) play("select");
  world.value?.select({ unit: id });
  world.value?.setPath(null); world.value?.setRoute(null);
  if (id === null) { reach.value = null; world.value?.setMarks({}); return; }
  if (look && g?.view.units[id]) world.value?.lookAt(g.view.units[id].tile);
  void loadReach();
}
/** Orders that keep a unit where it is or hand it over to itself: a stray click on the map must not march it off. */
export const settled = (u?: { order?: { t: string } | null } | null) => !!u?.order && u.order.t !== "goto";
/** The rest of a march already ordered, drawn until the unit arrives. */
async function loadRoute(id: number) {
  const u = game.value?.view.units[id], to = u?.order?.t === "goto" ? u.order.to : undefined;
  if (to == null) return world.value?.setRoute(null);
  try { const p = await query<{ steps: number[]; turns: number }>({ type: "path", unit: id, to }); if (selUnit.value === id) world.value?.setRoute([u!.tile, ...p.steps.filter((s) => s !== u!.tile)], p.turns); } catch { world.value?.setRoute(null); }
}
export async function loadReach() {
  const id = selUnit.value;
  if (id === null) return;
  void loadRoute(id);
  try {
    const r = await query<Reach>({ type: "reach", unit: id });
    if (selUnit.value !== id) return;
    reach.value = r;
    if (!picking.value) world.value?.setMarks({ reach: settled(game.value?.view.units[id]) ? [] : r.tiles, attack: r.targets });
  } catch { /* the unit is gone; the next update clears the selection */ }
}
/** The next click on the map says where the road should lead. */
export function pickRoad() {
  world.value?.setPath(null); world.value?.setMarks({});
  picking.value = { hint: "Where should the road lead? Rivers on the way get a bridge.", done: (to) => { picking.value = null; void unitOrder({ type: "road_to", to }); } };
}
/** Marching and fighting pass the turn on to the next unit once this one is spent. Any other order keeps it selected. */
export async function unitOrder(c: Record<string, unknown>, sound?: Parameters<typeof play>[0]) {
  const id = selUnit.value;
  if (id === null) return;
  aim.value = null; world.value?.setPath(null);
  if (!(await order({ unit: id, ...c }, sound))) return;
  setTimeout(() => {
    const u = game.value?.view.units[id];
    if (selUnit.value !== id) return;
    const passes = !u || ((c.type === "move" || c.type === "attack") && ((u.moves ?? 0) <= 0 || u.order));
    if (prefs.value.autoNext && passes) { const g = game.value; if (g && idleUnits(g).length) nextUnit(id); else if (!u) selectUnit(null); else void loadReach(); } else void loadReach();
    // Stay long enough to see the blow land.
  }, c.type === "attack" ? 1900 : c.type === "move" ? 650 : 260);
}
export function UnitPanel() {
  const g = game.value!, u = selUnit.value !== null ? g.view.units[selUnit.value] : null, r = reach.value;
  if (!u) return null;
  const b = book(g.rs), d = b.units.get(u.kind)!, cls = g.rs.src.units.class.find((c) => c.id === d.class)!, mine = u.owner === g.seat, has = (t: string) => cls.tags?.includes(t) || d.tags?.includes(t);
  const tile = g.view.tiles[u.tile]!, imp = g.rs.src.terrain.improvement, near = mine ? Object.values(g.view.units).filter((o) => o.owner === g.seat && o.id !== u.id && o.kind === u.kind && o.formation === 0 && world.value!.grid.distance(o.tile, u.tile) <= 1) : [];
  const act = (icon: string, label: string, c: object, key = "", kind: "plain" | "main" | "danger" = "plain", blocked?: string | null) => <Btn small kind={kind} icon={icon} data-tip={(c as any).type} disabled={!!blocked} title={blocked ? human(blocked) : key ? `${label} (${key})` : label} onClick={() => unitOrder(c as any)}>{label}</Btn>;
  const combat = d.strength > 0 || d.ranged > 0, builds = has("builds_improvements"), roads = !!g.view.players[g.seat].caps?.includes("unlocks_roads");
  return <section class="unit solid" aria-label={d.name}>
    <div class="row"><PCrest p={g.view.players[u.owner]} /><div class="grow"><h3>{d.name}{u.formation > 0 && ` ${u.formation === 1 ? "Corps" : "Army"}`}</h3><span class="mute small">{cls.name}{u.level ? `, level ${u.level}` : ""}{u.embarked ? ", at sea" : ""}</span></div><Btn kind="ghost" small icon="close" aria-label="Deselect" onClick={() => selectUnit(null)} /></div>
    <div class="row small"><Bar pct={u.hp} color={u.hp > 60 ? "var(--good)" : u.hp > 30 ? "var(--gold)" : "var(--bad)"} label={`Health ${u.hp}`} /><b class="num">{u.hp} HP</b></div>
    {mine && <div class="row wrap" style={{ gap: ".3rem" }}>
      <span class="chip num">Moves {num(u.moves ?? 0)}/{num(u.max_moves ?? 0)}</span>{d.strength > 0 && <span class="chip num"><Icon id="sword" size={13} />{d.strength}</span>}{d.ranged > 0 && <span class="chip num"><Icon id="target" size={13} />{d.ranged}, range {u.range}</span>}
      {d.charges > 0 && <span class="chip num">{u.charges} uses left</span>}{d.charges === 0 && builds && <span class="chip">Never wears out</span>}{(u.fatigue ?? 0) > 0 && <span class="chip bad">Fatigue {u.fatigue}</span>}{!u.supplied && combat && <span class="chip bad">Out of supply</span>}
    </div>}
    {mine && combat && <div class="small"><div class="row"><span class="mute">Experience</span><Bar pct={(100 * (u.xp ?? 0)) / Math.max(1, u.xp_next ?? 1)} /><span class="num">{u.xp}/{u.xp_next}</span></div></div>}
    {mine && !!u.choices?.length && <Btn kind="main" small icon="star" data-tip="promote" onClick={() => { panel.value = "promote"; }}>Choose a promotion</Btn>}
    {mine && u.order && <div class="doing"><Icon id={({ goto: "arrow", sleep: "sleep", fortify: "shield", heal: "heart", explore: "compass", automate: "gear", road: "road" } as Record<string, string>)[u.order.t] ?? "play"} size={16} /><span>{({ goto: "On the way, and it goes on every turn", sleep: "Resting until woken", fortify: u.hp < 100 ? "Dug in and healing" : "Dug in", heal: "Dug in until every wound has closed", explore: "Exploring by itself", road: "Laying a road, tile by tile", automate: u.order.to != null ? "Working by itself, on the way to its next job" : "Working by itself" } as Record<string, string>)[u.order.t] ?? "Busy"}</span></div>}
    {mine && <div class="acts">
      {d.class === "settler" && act("city", "Found city", { type: "found" }, "B", "main", r?.settle)}
      {d.abilities?.map((a) => <span key={a.id}>{act("star4", a.name, { type: "ability", ability: a.id }, "", "main")}</span>)}
      {builds && u.order?.t !== "automate" && act("gear", "Automate", { type: "automate" }, "A", "main")}
      {builds && r?.improve.map((id) => <span key={id}>{act(imp.find((x) => x.id === id)?.icon ?? "gear", imp.find((x) => x.id === id)?.name ?? id, { type: "improve", improvement: id })}</span>)}
      {builds && tile[2] >= 0 && act("axe", `Clear ${g.rs.src.terrain.feature[tile[2]].name.toLowerCase()}`, { type: "clear" })}
      {builds && !!(tile[5] & PILLAGED) && act("hammer", "Repair", { type: "repair" })}
      {builds && !g.rs.src.terrain.terrain[tile[0]].water && tile[6] !== 1 && act("road", "Build road", { type: "road" }, "", "plain", roads ? null : "Research The Wheel to build roads")}
      {builds && roads && d.charges === 0 && <Btn small icon="road" title="Pick a tile and this worker paves the whole way there (L)" data-tip="road_to" onClick={pickRoad}>Road to…</Btn>}
      {d.class === "trader" && <Btn small kind="main" icon="trade" data-tip="trade" onClick={() => { panel.value = "routes"; }}>Start a trade route</Btn>}
      {(has("setup") || d.class === "siege") && !u.setup && act("target", "Set up", { type: "setup" })}
      {combat && u.order?.t !== "fortify" && act("shield", "Fortify", { type: "fortify" }, "F")}{u.hp < 100 && u.order?.t !== "heal" && act("heart", "Heal until fit", { type: "heal" }, "E")}{!combat && u.order?.t !== "sleep" && act("sleep", "Sleep", { type: "sleep" }, "Z")}
      {(d.class === "recon" || combat) && u.order?.t !== "explore" && act("compass", "Explore", { type: "explore" }, "X")}
      {combat && (tile[4] >= 0 || tile[6] === 1) && tile[8] >= 0 && tile[8] !== g.seat && act("flame", "Pillage", { type: "pillage" }, "P", "danger")}
      {near.length > 0 && combat && u.formation < 2 && act("people", u.formation ? "Form army" : "Form corps", { type: "merge", with: near[0].id })}
      {u.upgrade && act("arrow", `Upgrade to ${b.units.get(u.upgrade.to)?.name} for ${u.upgrade.cost} Gold`, { type: "upgrade" })}
      {u.order && act("play", ({ automate: "Take back control", explore: "Take back control", fortify: "Break camp", heal: "Break camp", goto: "Stop here", road: "Stop here" } as Record<string, string>)[u.order.t] ?? "Wake", { type: "wake" }, "", u.order.t === "automate" ? "main" : "plain")}
      <Btn small kind="ghost" icon="next" title="Next unit (N)" onClick={() => nextUnit(u.id)}>Next</Btn>
      <Disband id={u.id} name={d.name} />
    </div>}
  </section>;
}
function Disband({ id, name }: { id: number; name: string }) {
  const [sure, ask] = useState(false);
  useEffect(() => ask(false), [id]);
  return sure ? <Btn small kind="danger" onClick={() => unitOrder({ type: "disband" })}>Really disband?</Btn> : <Btn small kind="ghost" icon="skull" aria-label={`Disband ${name}`} title="Disband" onClick={() => ask(true)} />;
}

// ---------- combat preview ----------
export function Odds() {
  const a = aim.value, g = game.value!;
  if (!a) return null;
  const p: Preview = a.preview, k = book(g.rs), nm = (id: string) => k.units.get(id)?.name ?? id;
  const kill = p.kill_chance, verdict = p.captures ? "This takes the city." : kill >= 75 ? "A likely kill." : p.death_chance >= 50 ? "You will probably lose this unit." : p.deals.avg > p.takes.avg * 1.25 ? "In your favour." : p.takes.avg > p.deals.avg * 1.25 ? "Costly for you." : "An even fight.";
  const side = (name: string, str: number, hp: number, hit: { min: number; avg: number; max: number }, parts: [string, number][], cls: string) => <div class={cls}><b>{name}</b><div class="big num">{str}</div>
    <span class="hpfx" title={`${hp} HP now`}><i style={{ width: `${hp}%` }} /><b style={{ width: `${Math.max(0, hp - hit.avg)}%` }} /></span><div class="small num">{hp} → {Math.max(0, hp - hit.max)} to {Math.max(0, hp - hit.min)} HP</div>
    <ul>{parts.map(([l, v], i) => <li key={i}><span>{l}</span><b class={`num ${i && v > 0 ? "good" : i && v < 0 ? "bad" : ""}`}>{i && v > 0 ? "+" : ""}{v}</b></li>)}</ul></div>;
  return <section class="odds solid" data-tip="odds" aria-label="Combat preview"><div class="sides">
    {side(nm(p.attacker), p.attack, p.attacker_hp, p.takes, p.attack_parts, "")}<Icon id={p.ranged ? "target" : "sword"} size={26} />{side(p.vs_city ? "City" : nm(p.defender), p.defense, p.defender_hp, p.deals, p.defense_parts, "them")}
    <div class="verdict"><div class="grow"><b>{verdict}</b><div class="small mute num">Kill {kill}%{p.death_chance > 0 && `, lose unit ${p.death_chance}%`}{p.withdraw_chance > 0 && `, they withdraw ${p.withdraw_chance}%`}{p.defender_walls > 0 && `, walls ${p.defender_walls} − ${p.wall_damage}`}</div></div>
      <Btn onClick={() => { aim.value = null; world.value?.setPath(null); }}>Cancel</Btn><Btn kind="danger" icon="sword" onClick={() => unitOrder({ type: "attack", target: a.tile })}>Attack</Btn></div>
  </div></section>;
}

// ---------- tile card ----------
export function TileCard() {
  const g = game.value!, t = hovered.value, row = t >= 0 ? g.view.tiles[t] : null;
  if (picking.value) return <div class="tilecard solid row"><b>{picking.value.hint}</b><Btn small onClick={() => { picking.value = null; void loadReach(); }}>Cancel</Btn></div>;
  if (!row) return null;
  const T = g.rs.src.terrain, k = book(g.rs), units = Object.values(g.view.units).filter((u) => u.tile === t), city = Object.values(g.view.cities).find((c) => c.tile === t);
  const parts = [T.terrain[row[0]].name + (row[1] === 1 ? " hills" : row[1] === 2 ? " mountain" : ""), row[2] >= 0 && T.feature[row[2]].name, row[3] >= 0 && T.resource[row[3]].name, row[4] >= 0 && T.improvement[row[4]].name + (row[5] & PILLAGED ? " (pillaged)" : ""), row[6] ? (row[6] === 2 ? "Ruined road" : "Road") : false, row[7] ? "River" : false, row[5] & SITE ? "Unexplored ruins" : false].filter(Boolean);
  const span = ["", "Bridge", "Tunnel", "Canal", "Bastions"][row[10] ?? 0], dry = !T.terrain[row[0]].water;
  if (span) parts.push(span);
  return <div class="tilecard solid"><b>{city ? `${city.name}, ` : ""}</b>{parts.join(", ")}{row[8] >= 0 && <span style={{ color: "var(--mute)" }}>, {row[8] === g.seat ? "yours" : pname(g, row[8])}</span>}{!(row[5] & VISIBLE) && <span class="mute">, out of sight</span>}
    {!city && <Land t={t} wall={row[1] === 2 && !span} dry={dry} />}
    {units.map((u) => <div key={u.id} class="small"><i class="dot" style={{ background: colorOf(u.owner), display: "inline-block", marginRight: ".4rem" }} />{k.units.get(u.kind)?.name}, {u.hp} HP{u.owner !== g.seat && `, ${pname(g, u.owner)}`}</div>)}</div>;
}

/** What the tile gives, what it costs to enter and how well it shelters. */
function Land({ t, wall, dry }: { t: number; wall: boolean; dry: boolean }) {
  const n = game.value!.n, l = lands.value.get(t);
  useEffect(() => want([t]), [t, n]);
  if (wall) return <div class="land mute">Nobody can cross or work this</div>;
  if (!l) return <div class="land mute">&nbsp;</div>;
  return <div class="land">{l.y.some((v) => v) ? <YieldRow y={l.y.map((v) => v * 100)} plus={false} /> : <span class="mute">Yields nothing</span>}{dry && l.cost > 100 && <span><Icon id="arrow" size={13} color="var(--mute)" />{num(l.cost)} moves to enter</span>}{l.shelter !== 0 && <span class={l.shelter > 0 ? "" : "bad"}><Icon id="shield" size={15} />{l.shelter > 0 ? "+" : "−"}{Math.abs(l.shelter)} in defence</span>}</div>;
}

// ---------- end turn ----------
function useClock(on: boolean) { const [, t] = useState(0); useEffect(() => { if (!on) return; const i = setInterval(() => t((n) => n + 1), 500); return () => clearInterval(i); }, [on]); }
export function doNext() {
  const g = game.value;
  if (!g) return;
  const s = nextStep(g);
  play("click");
  s.run();
}
function nextStep(g: Live): { label: string; note?: string; run: () => void; kind: "main" | "plain" | "danger" } {
  const v = g.view, me = v.players[g.seat], group = v.war_groups.find((w) => w.members.includes(g.seat));
  if (v.outcome) return { label: "See the result", run: () => { panel.value = "victory"; }, kind: "main" };
  if (!me.alive) return { label: "You are out of the game", run: () => {}, kind: "plain" };
  if (me.ready) return { label: "Waiting for the others", note: "Click to take your turn back", run: () => void order({ type: "unready" }), kind: "plain" };
  const a = alerts.value[0];
  if (a) return { label: a.text, note: alerts.value.length > 1 ? `Click to look, ${alerts.value.length - 1} more after this` : "Click to look", run: () => seeAlert(a), kind: "danger" };
  const crisis = crisisDef(g, me.crisis?.id);
  if (crisis) return { label: crisis.name, note: "Your word is needed", run: () => { aside.value = ""; }, kind: "danger" };
  // Nothing matters before there is a home to do it from.
  const pioneer = v.turn < 15 && !Object.values(v.cities).some((c) => c.owner === g.seat) ? Object.values(v.units).find((u) => u.owner === g.seat && (u.moves ?? 0) > 0 && book(g.rs).units.get(u.kind)?.class === "settler") : undefined;
  if (pioneer && !pioneer.order) return selUnit.value === pioneer.id ? { label: "Found city", note: "Or walk to a better spot first", run: () => void unitOrder({ type: "found" }), kind: "main" } : { label: "Found your first city", run: () => selectUnit(pioneer.id, true), kind: "main" };
  if (!me.tech?.current && g.rs.trees[me.civ].tech.some((n) => !me.tech!.known.includes(n.id))) return { label: "Choose research", run: () => { panel.value = "tech"; }, kind: "main" };
  if (!me.civic?.current && g.rs.trees[me.civ].civic.some((n) => !me.civic!.known.includes(n.id))) return { label: "Choose a civic", run: () => { panel.value = "civic"; }, kind: "main" };
  const empty = Object.values(v.cities).find((c) => c.owner === g.seat && c.queue && !c.queue.length);
  if (empty) return { label: "Choose production", note: empty.name, run: () => openCity(empty.id), kind: "main" };
  const question = openQuestions(g).find((c) => !later.value.includes(c));
  if (question) return { label: "Sign a law", note: "A question is waiting", run: () => { panel.value = "laws"; }, kind: "main" };
  const promo = Object.values(v.units).find((u) => u.owner === g.seat && u.choices?.length);
  if (promo) return { label: "Promote a unit", run: () => { selectUnit(promo.id, true); panel.value = "promote"; }, kind: "main" };
  if (me.phase === "WarWaiting" && group) return { label: "End turn", note: `${pname(g, group.members[group.active])} moves first; you may still run your cities`, run: () => void order({ type: "end_turn" }), kind: "plain" };
  const idle = idleUnits(g);
  if (idle.length) return { label: "Give orders", note: idle.length === 1 ? "1 unit is waiting" : `${idle.length} units are waiting`, run: () => nextUnit(), kind: "main" };
  return { label: "End turn", run: () => void order({ type: "end_turn" }), kind: "main" };
}
export function EndTurn() {
  const g = game.value!, r = room.value, s = nextStep(g), group = g.view.war_groups.find((w) => w.members.includes(g.seat)), me = g.view.players[g.seat];
  useClock(!!r?.left_ms);
  const left = r?.left_ms ? Math.max(0, r.left_ms - (r.paused ? 0 : Date.now() - r.at)) : null;
  return <div class="col hit" style={{ gap: ".45rem" }}>
    {group && group.members.length > 1 && <div class="queue solid" aria-label="War order"><Icon id="sword" size={16} />{group.members.map((m, i) => <span key={m} class={i === group.active ? "now" : i < group.active ? "mute" : ""}><i class="dot" style={{ background: colorOf(m) }} />{pname(g, m)}</span>)}</div>}
    {me.locked && <div class="solid small" style={{ padding: ".35rem .7rem" }}><Icon id="lock" size={14} /> War was declared. Armies may move again next turn.</div>}
    <Btn kind={s.kind} class={`endturn${s.label === "End turn" ? " ready" : ""}${s.label.length > 21 ? " long" : ""}`} data-tip="next" sound={null} onClick={doNext}><span class="btn-in">{s.label}{s.note && <small>{s.note}</small>}</span>{left !== null && r!.turn_seconds > 0 && <span class="timer"><i style={{ width: `${(100 * left) / (r!.turn_seconds * 1000)}%` }} /></span>}</Btn>
    <div class="row">{left !== null && <span class="mute small num grow">{Math.floor(left / 60000)}:{String(Math.floor(left / 1000) % 60).padStart(2, "0")} left</span>}{s.label !== "End turn" && !me.ready && me.alive && !g.view.outcome && <Btn small kind="ghost" style={{ marginLeft: "auto" }} onClick={() => order({ type: "end_turn" })}>End turn anyway</Btn>}</div>
  </div>;
}

export function PauseBar() {
  const r = room.value, g = game.value!;
  if (!r?.paused) return null;
  return <div class="paused solid hit"><Icon id="pause" /><b>Paused</b><span class="mute">{r.votes.length ? `${r.votes.length} voted to go on` : r.host === g.seat ? "Resume when everyone is ready." : "The host can resume, or vote to go on."}</span><Btn small kind="main" onClick={() => roomAct("resume")}>Resume</Btn></div>;
}

// ---------- minimap ----------
export function Minimap() {
  const ref = useRef<HTMLCanvasElement>(null), g = game.value!, w = world.value, v = g.view, k = 5;
  useEffect(() => {
    const cv = ref.current, c = cv?.getContext("2d");
    if (!cv || !c || !w) return;
    const base = document.createElement("canvas");
    base.width = v.w * k + k; base.height = v.h * k;
    const b = base.getContext("2d")!, T = g.rs.src.terrain;
    b.fillStyle = "#b8925c"; b.fillRect(0, 0, base.width, base.height);
    b.strokeStyle = "rgba(70,38,16,.3)"; b.lineWidth = 1; for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { b.beginPath(); b.moveTo((i / 6) * base.width, 0); b.lineTo((i / 6) * base.width + s * base.height, base.height); b.stroke(); }
    v.tiles.forEach((row, t) => {
      if (!row) return;
      const x = (t % v.w) * k + (Math.floor(t / v.w) & 1 ? k / 2 : 0), y = Math.floor(t / v.w) * k;
      b.fillStyle = row[1] === 2 ? "#8d857a" : T.terrain[row[0]].color; b.fillRect(x, y, k, k);
      if (row[8] >= 0) { b.globalAlpha = 0.72; b.fillStyle = colorOf(row[8]); b.fillRect(x, y, k, k); b.globalAlpha = 1; }
      if (!(row[5] & VISIBLE)) { b.fillStyle = "rgba(10,18,20,.42)"; b.fillRect(x, y, k, k); }
    });
    for (const x of Object.values(v.cities)) { const X = (x.tile % v.w) * k, Y = Math.floor(x.tile / v.w) * k; b.fillStyle = "#fff"; b.fillRect(X - 1, Y - 1, k + 2, k + 2); b.fillStyle = colorOf(x.owner); b.fillRect(X, Y, k, k); }
    cv.width = base.width; cv.height = base.height;
    const draw = () => {
      c.drawImage(base, 0, 0);
      const s = w.span, X = ((((s.x % w.grid.W) + w.grid.W) % w.grid.W) / w.grid.W) * v.w * k, Y = (s.z / 1.5) * k, hw = (s.hw / w.grid.W) * v.w * k, hh = (s.hh / 1.5) * k;
      c.strokeStyle = "#fff3c8"; c.lineWidth = 2;
      for (const o of [-v.w * k, 0, v.w * k]) c.strokeRect(X - hw + o, Y - hh, hw * 2, hh * 2);
    };
    draw();
    const t = setInterval(draw, 90);
    return () => clearInterval(t);
  }, [g, w]);
  const jump = (e: PointerEvent) => { if (!(e.buttons & 1) || !w) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); w.focusXZ(((e.clientX - r.left) / r.width) * w.grid.W, ((e.clientY - r.top) / r.height) * v.h * 1.5); };
  return <div class="mini solid"><canvas ref={ref} class="hit" aria-label="Minimap" onPointerDown={jump} onPointerMove={jump} /></div>;
}

// ---------- city ----------
interface CityInfo { city: number; options: { item: { t: "unit" | "building"; id: string }; cost: number; turns: number; rush: number }[]; tiles: [number, number][]; yields: [number, number[]][]; pressure: [number, number][]; next_tile: number | null }
export function openCity(id: number) {
  const g = game.value, c = g?.view.cities[id];
  if (!g || !c) return;
  selectUnit(null);
  if (c.owner !== g.seat) { const p = g.view.players[c.owner]; if (p?.met && p.kind !== "free") openDiplomacy(c.owner); return; }
  play("open"); selCity.value = id;
  world.value?.select({ city: id });
  world.value?.lookAt(c.tile);
}
/** The next or previous of your cities, in the order they were founded. */
export function cityStep(by: 1 | -1) {
  const g = game.value; if (!g) return;
  const l = Object.values(g.view.cities).filter((c) => c.owner === g.seat).sort((a, b) => a.id - b.id), i = l.findIndex((c) => c.id === selCity.value);
  if (l.length) openCity(l[i < 0 ? 0 : (i + by + l.length) % l.length].id);
}
export function closeCity() { selCity.value = null; picking.value = null; world.value?.select({}); world.value?.setMarks({}); play("close"); }
export function CityPanel() {
  const g = game.value!, id = selCity.value!, c = g.view.cities[id], [info, setInfo] = useState<CityInfo | null>(null), [tab, setTab] = useState<"build" | "city">("build"), [buy, setBuy] = useState(false), [sure, ask] = useState(false);
  useEffect(() => { let live = true; query<CityInfo>({ type: "city", city: id }).then((i) => live && setInfo(i), () => {}); return () => { live = false; }; }, [id, g.n]);
  useEffect(() => {
    if (!info || !c || info.city !== id) return;
    const w = world.value;
    if (!w) return;
    if (buy) {
      w.setMarks({ buy: info.tiles.map((t) => t[0]) });
      picking.value = { hint: "Choose a tile to buy", tiles: info.tiles.map((t) => t[0]), done: (tile) => { void order({ type: "buy_tile", city: id, tile }, "coin"); } };
    } else { picking.value = null; w.setMarks({ worked: c.worked }); }
  }, [info, buy, id]);
  useEffect(() => () => { picking.value = null; }, [id]);
  if (!c || c.owner !== g.seat) return null;
  const k = book(g.rs), me = g.view.players[g.seat], y = c.yields ?? [], queue = c.queue ?? [], gold = (me.gold ?? 0) / 100;
  const setQueue = (items: any[]) => order({ type: "queue", city: id, items }, "click");
  const groups: [string, CityInfo["options"]][] = info ? [["Units", info.options.filter((o) => o.item.t === "unit")], ["Buildings", info.options.filter((o) => o.item.t === "building" && ["building", "district"].includes(k.buildings.get(o.item.id)?.kind ?? ""))], ["Wonders", info.options.filter((o) => k.buildings.get(o.item.id)?.kind === "wonder")], ["Projects", info.options.filter((o) => k.buildings.get(o.item.id)?.kind === "project")]] : [];
  const turnsLeft = c.current ? Math.max(1, Math.ceil((c.current.cost * 100 - c.current.progress) / Math.max(1, y[1]))) : 0;
  const pick = advice.value?.builds[id];
  const cheapest = info?.tiles.length ? Math.min(...info.tiles.map((t) => t[1])) : null;
  return <section class="city solid hit" aria-label={c.name}>
    <header class="motif"><Icon id={c.capital ? "star" : "city"} size={22} /><h2 class="grow">{c.name}</h2>{Object.values(g.view.cities).filter((x) => x.owner === g.seat).length > 1 && <><Btn kind="ghost" small icon="back" title="Previous city ([)" aria-label="Previous city" sound={null} onClick={() => cityStep(-1)} /><Btn kind="ghost" small icon="next" title="Next city (])" aria-label="Next city" sound={null} onClick={() => cityStep(1)} /></>}<Btn kind="ghost" icon="close" aria-label="Close city" sound={null} onClick={closeCity} /></header>
    <div class="city-body">
      <YieldRow y={y} />
      <div class="small"><div class="row"><span>{c.pop} {c.pop === 1 ? "citizen" : "citizens"}</span><Bar pct={(100 * (c.food ?? 0)) / Math.max(1, c.growth_need ?? 1)} color="var(--food)" /><span class="num">{(c.surplus ?? 0) > 0 ? `grows in ${Math.max(1, Math.ceil(((c.growth_need ?? 0) - (c.food ?? 0)) / c.surplus!))}` : (c.surplus ?? 0) < 0 ? <span class="bad">starving</span> : "steady"}</span></div>
        <div class="row"><span>Loyalty {c.loyalty}</span><Bar pct={c.loyalty} color={c.loyalty < 40 ? "var(--bad)" : "var(--influence)"} /><span class="num">{(c.loyalty_delta ?? 0) >= 0 ? "+" : "−"}{Math.abs(c.loyalty_delta ?? 0)}</span></div></div>
      <Tabs tabs={[["build", "Production", "hammer"], ["city", "City", "people"]]} value={tab} onChange={setTab} />
      {tab === "build" ? <>
        <div>{c.current ? <div class="card making"><div class="row"><Icon id={k.item(c.current.item).icon} size={40} /><div class="grow"><small>Building now</small><b>{k.item(c.current.item).name}</b><div class="small mute">{turnsLeft} {turnsLeft === 1 ? "turn" : "turns"} left</div></div>
          <Btn small icon="gold" disabled={c.current.rush > gold || !!c.rushed || c.occupied > 0} title={c.rushed ? "Already bought something this turn" : `Finish now for ${c.current.rush} Gold`} onClick={() => order({ type: "rush", city: id, item: c.current!.item }, "coin")}>{c.current.rush}</Btn></div><Bar pct={c.current.progress / Math.max(1, c.current.cost)} color="var(--production)" /></div> : <p class="mute">The workshops are idle. Pick something below.</p>}
          {queue.length > 1 && <ul class="list small">{queue.slice(1).map((q, i) => <li key={i} style={{ padding: ".2rem" }}><span class="grow">{i + 2}. {k.item(q).name}</span><Btn small kind="ghost" onClick={() => { const n = [...queue]; n.splice(i + 1, 1); n.unshift(q); void setQueue(n); }}>First</Btn><Btn small kind="ghost" icon="close" aria-label="Remove" onClick={() => setQueue(queue.filter((_, j) => j !== i + 1))} /></li>)}</ul>}</div>
        <Built c={c} k={k} g={g} />
        {groups.map(([name, list]) => list.length > 0 && <div key={name}><h3>{name}</h3>{list.map((o) => { const it = k.item(o.item), def = o.item.t === "building" ? k.buildings.get(o.item.id) : null; return <button type="button" class="build" key={o.item.id} title={it.desc} onClick={() => setQueue([...queue, o.item])}><span class={`orb gift g-${def ? (def.kind === "wonder" || def.kind === "project" ? "wonder" : "building") : "unit"}`}><Icon id={it.icon} size={34} /></span><b>{it.name}{pick?.t === o.item.t && pick.id === o.item.id && <> <Star /></>}{queue.some((q) => q.t === o.item.t && q.id === o.item.id) && <span class="chip inq">in queue</span>}</b><span class="cost num">{o.turns > 200 ? "—" : `${o.turns} ${o.turns === 1 ? "turn" : "turns"}`}</span><small>{def ? k.buildingStats(def) || it.desc : unitLine(k, o.item.id)}</small></button>; })}</div>)}
      </> : <>
        <label class="field">Citizens favour<select value={c.focus} onChange={(e) => order({ type: "focus", city: id, focus: e.currentTarget.value })}>{["balanced", ...YIELDS.slice(0, 5)].map((f) => <option key={f} value={f}>{human(f)}</option>)}</select></label>
        <dl class="kv"><dt>Mood</dt><dd>{human(c.mood ?? "")} ({(c.happiness ?? 0) >= 0 ? "+" : ""}{c.happiness})</dd><dt>Strength</dt><dd class="num">{c.strength}</dd><dt>Health</dt><dd class="num">{c.hp} / {c.hp_max}{c.walls > 0 && `, walls ${c.walls}`}</dd><dt>Next border tile</dt><dd class="num">{num(c.border ?? 0)} / {num(c.border_need ?? 0)}</dd>{c.doctrine && <><dt>Religion</dt><dd>{g.rs.src.doctrines.doctrine.find((d) => d.id === c.doctrine)?.name}</dd></>}</dl>
        <Btn icon="gold" class={buy ? "on" : ""} disabled={cheapest === null} onClick={() => setBuy(!buy)}>{buy ? "Stop buying land" : cheapest === null ? "No land to buy" : `Buy land, from ${cheapest} Gold`}</Btn>
        {buy && info && <p class="small mute">Highlighted tiles can be bought. {hovered.value >= 0 && info.tiles.find((t) => t[0] === hovered.value) ? <b class="y-gold">This one costs {info.tiles.find((t) => t[0] === hovered.value)![1]} Gold.</b> : "Hover one to see its price."}</p>}
        {c.can_strike && <Btn kind="danger" icon="target" onClick={() => { const foes = Object.values(g.view.units).filter((u) => atWarWith(g.view, g.seat).includes(u.owner) && world.value!.grid.distance(u.tile, c.tile) <= 3).map((u) => u.tile); if (!foes.length) { toast("No enemy is in range of the walls."); return; } world.value?.setMarks({ attack: foes }); picking.value = { hint: "Choose a target for the city", tiles: foes, done: (target) => { picking.value = null; void order({ type: "city_strike", city: id, target }); } }; }}>City bombardment</Btn>}
        {!!info?.pressure.length && <div><h3>Who the people listen to</h3>{info.pressure.map(([p, v]) => <div class="row small" key={p}><i class="dot" style={{ background: colorOf(p) }} /><span class="grow">{pname(g, p)}</span><b class="num">{v}</b></div>)}</div>}
        {c.occupied > 0 && <div class="row"><span class="grow mute small">Occupied for {c.occupied} more turns.</span>{c.founder !== g.seat && <Btn small onClick={() => order({ type: "liberate", city: id }).then(closeCity)}>Liberate</Btn>}{sure ? <Btn small kind="danger" onClick={() => order({ type: "raze", city: id }).then(closeCity)}>Burn it down?</Btn> : <Btn small kind="danger" onClick={() => ask(true)}>Raze</Btn>}</div>}
      </>}
    </div></section>;
}

const unitLine = (k: ReturnType<typeof book>, id: string) => { const u = k.units.get(id)!; return [u.strength > 0 && `Strength ${u.strength}`, u.ranged > 0 && `ranged ${u.ranged}`, `moves ${u.moves}`].filter(Boolean).join(", ") + (u.desc ? `. ${u.desc}` : ""); };
/** Everything standing in the city, always in view above the build list. */
function Built({ c, k, g }: { c: Live["view"]["cities"][string]; k: ReturnType<typeof book>; g: Live }) {
  const list = (c.buildings ?? []).map((b) => k.buildings.get(b)).filter((b) => !!b).sort((a, b) => Number(b.kind === "wonder") - Number(a.kind === "wonder") || a.era - b.era);
  void g;
  return <details class="built" open={list.length < 7}><summary><Icon id="check" size={15} color="var(--good)" /> Already built <b class="num">{list.length}</b></summary>{list.length ? <ul>{list.map((b) => <li key={b.id} class={b.kind} title={`${b.desc ?? ""}\n${k.buildingStats(b)}`}><Icon id={k.buildingIcon(b)} size={16} /><b>{b.name}</b><YieldMap y={b.yields as any} /></li>)}</ul> : <p class="mute small">Nothing yet. A monument or granary is a good start.</p>}</details>;
}

export const stackAt = (g: Live, t: number): UnitV[] => Object.values(g.view.units).filter((u) => u.tile === t && u.owner === g.seat).sort((a, b) => a.id - b.id);
export type { GameEvent };
