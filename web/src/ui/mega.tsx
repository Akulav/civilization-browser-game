// Mega projects: what could be built, what is rising, and how much of the empire each one takes.
import { useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { game, order, panel, type Live } from "../state";
import type { Opening, WorkDef, WorkV } from "../types";
import { Btn, Empty, Icon, num, Sheet, Toggle } from "./bits";
import { colorOf, pname, world } from "./hud";
import { human, modText, yieldText } from "./words";

/** Proposals the player has already looked at, so the badge only counts new ones. */
export const looked = signal<string[]>([]);
export const openingKey = (o: Opening) => `${o.kind}.${o.tiles[0]}`;
export const workDef = (g: Live, id?: string): WorkDef | undefined => g.rs.src.projects?.work.find((w) => w.id === id);
export const workPic = (id?: string) => `w_${id}`;
const mine = (g: Live) => Object.values(g.view.works ?? []).filter((w) => w.owner === g.seat);
export const rising = (g: Live) => mine(g).filter((w) => w.done == null);
export const proposals = (g: Live) => g.view.players[g.seat].openings ?? [];
export const freshWorks = (g: Live) => proposals(g).filter((o) => !looked.value.includes(openingKey(o))).length;
const mid = (l: (number | null)[]) => l[Math.floor(l.length / 2)] ?? l.find((t) => t !== null) ?? undefined;

/** Turns until it stands, if nothing changes. */
function turns(g: Live, left: number, share: number, driven = false) {
  const each = ((g.view.players[g.seat].work_power ?? 0) * share * (driven ? 100 + (g.rs.src.projects?.shift_work_pct ?? 0) : 100)) / 10000;
  return each > 0 ? Math.max(1, Math.ceil(left / each)) : Infinity;
}
const inTurns = (n: number) => (n === Infinity ? "Work stands still" : n === 1 ? "Done next turn" : `${n.toLocaleString()} turns`);

/** What a finished work gives, in plain words. */
export function gives(d: WorkDef, tiles: number): string[] {
  const own = { ...d.city_yields } as Record<string, number>;
  for (const [k, v] of Object.entries(d.tile_yields ?? {})) own[k] = (own[k] ?? 0) + (v ?? 0) * tiles;
  const way: Record<string, string> = { strait: "Land units and caravans cross on foot, ships pass beneath", range: "A road straight through the mountains", isthmus: "Ships sail from one sea to the other", ring: "Enemies must stop at the works, and defenders fight stronger on them", network: "Every city joined by paved road" };
  return [way[d.site], yieldText(own) && `${yieldText(own)} in the leading city`, d.walls && `+${d.walls} walls`, ...(d.city ?? []).map((m) => `${modText(m)} in the leading city`), ...(d.empire ?? []).map((m) => `${modText(m)} across your empire`)].filter(Boolean) as string[];
}

/** Flies there and lights up the ground it would stand on. */
export function showWork(tiles: (number | null)[]) {
  const w = world.value, at = mid(tiles);
  if (!w || at === undefined) return;
  panel.value = null; w.lookAt(at, false, Math.min(26, 10 + tiles.length));
  w.setMarks({ buy: tiles.filter((t): t is number => t !== null) });
  setTimeout(() => { if (game.value && !panel.value) w.setMarks({}); }, 9000);
}

function Share({ value, max, set, done }: { value: number; max: number; set: (n: number) => void; done?: (n: number) => void }) {
  const top = Math.max(value, max);
  return <label class="share"><input type="range" min={0} max={top} step={5} value={value} aria-label="Share of all production" style={{ "--p": `${top ? (100 * value) / top : 0}%` }} onInput={(e) => set(+e.currentTarget.value)} onChange={(e) => done?.(+e.currentTarget.value)} /><b class="num">{value}%</b></label>;
}
const spare = (g: Live, but = 0) => (g.rs.src.projects?.share_max ?? 80) - (g.view.players[g.seat].work_share ?? 0) + but;
const suggest = (g: Live) => Math.max(0, Math.min(30, spare(g)));

/** One proposal with its slider. Also shown inside the pop-up. */
export function Proposal({ g, o, big, onDone }: { g: Live; o: Opening; big?: boolean; onDone?: () => void }) {
  const d = workDef(g, o.kind), [n, set] = useState(() => suggest(g)), rs = g.rs.src.projects!;
  if (!d) return null;
  const city = g.view.cities[o.city]?.name, full = rising(g).filter((w) => !w.broken).length >= rs.max_active, power = (g.view.players[g.seat].work_power ?? 0) * n / 100;
  return <article class={`mega${big ? " big" : ""}`}>
    {!big && <header><span class="mega-pic"><Icon id={workPic(d.id)} size={54} /></span><div class="grow"><h3>{d.name}</h3><small>Led by {city}{o.tiles.length > 1 && `, ${o.tiles.length} tiles`}</small></div></header>}
    {!big && <p>{d.desc}</p>}
    <ul class="gain">{gives(d, o.tiles.length).map((t) => <li key={t}><Icon id="check" size={14} />{t}</li>)}</ul>
    <div class="mega-cost"><span class="y y-production"><Icon id="production" size={18} />{o.cost.toLocaleString()}</span><span>{n ? <>All your cities give <b class="num">{num(power)}</b> a turn</> : "Your cities give nothing yet"}</span><b class="num">{inTurns(turns(g, o.cost * 100, n))}</b></div>
    <Share value={n} max={Math.max(0, spare(g))} set={set} />
    <div class="row"><Btn small={!big} icon="eye" onClick={() => { onDone?.(); showWork(o.tiles); }}>Show me where</Btn><div class="grow" />{big && <Btn onClick={onDone}>Not now</Btn>}
      <Btn small={!big} kind="main" icon="hammer" sound={null} disabled={full} title={full ? `Only ${rs.max_active} may be under way at a time` : undefined} onClick={async () => { if (await order({ type: "start_work", kind: o.kind, tile: o.tiles[0], effort: n }, "wonder")) { onDone?.(); world.value?.lookAt(mid(o.tiles)!, false, 13); } }}>Break ground</Btn></div>
  </article>;
}

function Rising({ g, w }: { g: Live; w: WorkV }) {
  const d = workDef(g, w.kind), [drag, set] = useState<number | null>(null), [sure, ask] = useState(false), rs = g.rs.src.projects!;
  if (!d) return null;
  const n = drag ?? w.effort ?? 0, left = (w.cost ?? 0) * 100 - (w.progress ?? 0), pct = Math.floor((100 * (w.progress ?? 0)) / Math.max(1, (w.cost ?? 1) * 100));
  const send = (effort: number, driven: boolean) => void order({ type: "set_work", work: w.id, effort, driven }, "select").then(() => set(null));
  return <article class={`mega rising${w.halted ? " halted" : ""}`}>
    <header><span class="mega-pic"><Icon id={workPic(d.id)} size={54} /></span><div class="grow"><h3>{d.name}</h3><small>{w.halted ? "Enemies on the site. The crews have fled." : w.broken ? "Wrecked in war. Being put right." : ["Laying foundations", "Rising", "Nearly whole"][Math.min(2, w.look & 3)]}</small></div><b class="num pct">{pct}%</b></header>
    <div class="thirds" role="img" aria-label={`${pct}% complete`}>{[0, 1, 2].map((i) => <i key={i}><b style={{ width: `${Math.max(0, Math.min(100, (pct - i * 33.33) * 3))}%` }} /></i>)}</div>
    <div class="mega-cost"><span class="y y-production"><Icon id="production" size={18} />{num(w.progress ?? 0)} of {(w.cost ?? 0).toLocaleString()}</span><div class="grow" /><b class="num">{w.halted ? "Halted" : inTurns(turns(g, left, n, w.driven))}</b></div>
    <Share value={n} max={Math.max(0, spare(g, w.effort))} set={set} done={(v) => send(v, !!w.driven)} />
    <div class="row wrap"><Toggle on={!!w.driven} onChange={(v) => send(n, v)}><span>Night shifts <small class="mute">+{rs.shift_work_pct}% work, −{rs.shift_unhappy} happiness, accidents</small></span></Toggle><div class="grow" /><Btn small icon="eye" onClick={() => showWork(w.tiles)}>See it</Btn>
      {!w.broken && (sure ? <Btn small kind="danger" onClick={() => order({ type: "drop_work", work: w.id })}>Lose it all?</Btn> : <Btn small kind="ghost" icon="skull" title="Give it up" aria-label={`Give up ${d.name}`} onClick={() => ask(true)} />)}</div>
  </article>;
}

const HUES = ["#e9b44c", "#5cc3b0", "#c98bf0"];
export function Works() {
  const g = game.value!, me = g.view.players[g.seat], rs = g.rs.src.projects, up = rising(g), open = proposals(g), own = mine(g).filter((w) => w.done != null), others = Object.values(g.view.works ?? []).filter((w) => w.owner !== g.seat), share = me.work_share ?? 0;
  const key = open.map(openingKey).join();
  if (key && !open.every((o) => looked.value.includes(openingKey(o)))) queueMicrotask(() => { looked.value = [...new Set([...looked.value, ...open.map(openingKey)])]; });
  const later = (rs?.work ?? []).filter((d) => !(d.requires ?? []).every((c) => me.caps?.includes(c))), nowhere = (rs?.work ?? []).filter((d) => !later.includes(d) && !open.some((o) => o.kind === d.id) && !mine(g).some((w) => w.kind === d.id));
  const lacks = (d: WorkDef) => { const t = g.rs.trees[me.civ]; return (d.requires ?? []).filter((c) => !me.caps?.includes(c)).map((c) => [...t.tech, ...t.civic].find((n) => n.grants?.includes(c))?.name ?? human(c)).join(" and "); };
  return <Sheet wide title="Mega projects" icon="w_great_bridge" onClose={() => { panel.value = null; }} tools={<span class="mute">{up.length} of {rs?.max_active ?? 0} under way</span>}>
    <section class="power"><div class="row"><b>What your cities make</b><div class="grow" /><span class="y y-production"><Icon id="production" size={18} />{num(me.work_power ?? 0)} a turn</span></div>
      <div class="powerbar">{up.filter((w) => w.effort).map((w, i) => <i key={w.id} style={{ flexGrow: w.effort, background: HUES[i % 3] }}><span>{workDef(g, w.kind)?.name} {w.effort}%</span></i>)}<i class="rest" style={{ flexGrow: 100 - share }}><span>Left for the cities {100 - share}%</span></i></div></section>
    {up.length > 0 && <><h3>Under way</h3><div class="megas">{up.map((w) => <Rising key={w.id} g={g} w={w} />)}</div></>}
    <h3>Your engineers propose</h3>
    {open.length ? <div class="megas">{open.map((o) => <Proposal key={openingKey(o)} g={g} o={o} />)}</div> : <Empty>{Object.values(g.view.cities).some((c) => c.owner === g.seat) ? "Nothing yet. They keep looking for straits, mountain passes and good ground as you explore and learn." : "Found a city first."}</Empty>}
    {own.length > 0 && <><h3>Standing</h3><ul class="list">{own.map((w) => { const d = workDef(g, w.kind)!; return <li key={w.id}><Icon id={workPic(w.kind)} size={34} /><div class="grow"><b>{d.name}</b><div class="small mute">{gives(d, w.tiles.length).join(" · ")}</div></div><Btn small icon="eye" onClick={() => showWork(w.tiles)}>See it</Btn></li>; })}</ul></>}
    {others.length > 0 && <><h3>Seen abroad</h3><ul class="list">{others.map((w) => <li key={w.id}><Icon id={workPic(w.kind)} size={34} /><div class="grow"><b>{workDef(g, w.kind)?.name}</b><div class="small" style={{ color: colorOf(w.owner) }}>{pname(g, w.owner)}<span class="mute">, {w.look >= 8 ? "wrecked" : w.look === 4 ? "complete" : "being built"}</span></div></div><Btn small icon="eye" onClick={() => showWork(w.tiles)}>See it</Btn></li>)}</ul></>}
    {(later.length > 0 || nowhere.length > 0) && <><h3>Still ahead</h3><div class="ahead">{nowhere.map((d) => <span key={d.id} title={d.desc}><Icon id={workPic(d.id)} size={26} /><span><b>{d.name}</b><small>No fitting place found yet</small></span></span>)}{later.map((d) => <span key={d.id} class="off" title={d.desc}><Icon id={workPic(d.id)} size={26} /><span><b>{d.name}</b><small>Needs {lacks(d)}</small></span></span>)}</div></>}
  </Sheet>;
}
