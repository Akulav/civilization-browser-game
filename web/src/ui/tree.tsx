// Technology and civics: straight lanes read left to right, with a pane that spells out what
// each step does before you commit to it.
import { useEffect, useMemo, useState } from "preact/hooks";
import { play } from "../audio/audio";
import { game, order, panel, type Live } from "../state";
import type { NodeDef } from "../types";
import { Bar, Btn, Icon, num, Sheet, signed } from "./bits";
import { advice, Star } from "./advisor";
import { eraName } from "./hud";
import { book, tone, type Unlock } from "./words";
import { nodePic } from "./pictures.ts";

export type Kind = "tech" | "civic";
const NW = 248, NH = 86, GX = 42, GY = 8, HEAD = 40, LANE = 132;

/** Columns follow the prerequisites, rows are the lanes named in the data. */
export function layout(nodes: NodeDef[], lanes: number) {
  const by = new Map(nodes.map((n) => [n.id, n])), col = new Map<string, number>(), eras = [...new Set(nodes.map((n) => n.era))].sort((a, b) => a - b), start: number[] = [];
  let from = 0;
  for (const e of eras) {
    start[e] = from;
    const depth = (n: NodeDef): number => { const have = col.get(n.id); if (have !== undefined) return have; const d = Math.max(from, ...n.prereqs.map((p) => by.get(p)).filter((p): p is NodeDef => !!p).map((p) => (p.era === e ? depth(p) + 1 : (col.get(p.id) ?? 0) + 1))); col.set(n.id, d); return d; };
    nodes.filter((n) => n.era === e).forEach(depth);
    from = Math.max(from, ...nodes.filter((n) => n.era === e).map((n) => col.get(n.id)!)) + 1;
  }
  const lane = (n: NodeDef) => (n.unique && n.track === undefined ? lanes : (n.track ?? lanes)), taken = new Set<string>();
  for (const n of [...nodes].sort((a, b) => col.get(a.id)! - col.get(b.id)!)) { let c = col.get(n.id)!; while (taken.has(`${c}.${lane(n)}`)) c++; col.set(n.id, c); taken.add(`${c}.${lane(n)}`); from = Math.max(from, c + 1); }
  const rows = Math.max(...nodes.map(lane)) + 1;
  const at = (id: string) => ({ x: LANE + col.get(id)! * (NW + GX), y: HEAD + lane(by.get(id)!) * (NH + GY) });
  return { at, start, rows, lane: (id: string) => lane(by.get(id)!), w: LANE + from * (NW + GX), h: HEAD + rows * (NH + GY) };
}

/** Where one node stands for the player looking at it. */
export function status(g: Live, kind: Kind, id: string) {
  const me = g.view.players[g.seat], r = me[kind]!, per = me.income?.[kind === "tech" ? 3 : 4] ?? 0, n = g.rs.trees[me.civ][kind].find((x) => x.id === id)!;
  const cost = ((kind === "tech" ? me.tech_costs : me.civic_costs)?.[id] ?? n.cost) * 100, have = r.progress[id] ?? 0, queue = [r.current, ...r.queue].filter(Boolean) as string[], q = queue.indexOf(id), done = r.known.includes(id);
  const state: "done" | "now" | "queued" | "open" | "locked" = done ? "done" : q === 0 ? "now" : q > 0 ? "queued" : n.prereqs.every((p) => r.known.includes(p)) ? "open" : "locked";
  return { n, cost, have, per, q, state, turns: per > 0 ? Math.max(1, Math.ceil((cost - have) / per)) : null, pct: (100 * have) / cost };
}
export const turnsText = (t: number | null) => (t === null ? "stalled" : t === 1 ? "1 turn" : `${t} turns`);

/** The colour of a lane: what a step is about. Steps of one civilization alone have their own. */
export const HUES: Record<Kind, string[]> = { tech: ["#2b8fd6", "#d99a1c", "#4f9f36", "#6a63d8", "#c8743a", "#c33d3a"], civic: ["#b44ec4", "#d99a1c", "#c33d3a"] };
export const nodeHue = (kind: Kind, n: NodeDef) => (n.unique && n.track === undefined ? "#1f9c8c" : HUES[kind][n.track ?? -1] ?? "#1f9c8c");
/** The round badge of a technology or civic. */
export const Badge = ({ kind, n, size = 48 }: { kind: Kind; n: NodeDef; size?: number }) => <span class="badge" style={{ "--b": nodeHue(kind, n), width: `${size}px`, height: `${size}px` }}><Icon id={nodePic(n)} size={Math.round(size * 0.68)} /></span>;
/** One unlock as a small tile: its picture on the colour of its kind, with an arrow if it improves something you have. */
export const Gift = ({ u, size = 29 }: { u: Unlock; size?: number }) => <span class={`gift g-${tone(u)}`} style={{ width: `${size}px`, height: `${size}px` }} title={`${u.kind}: ${u.name}`}><Icon id={u.icon} size={Math.round(size * 0.82)} />{u.better && <i><Icon id="better" size={Math.round(size * 0.5)} /></i>}</span>;

export function UnlockList({ list, big }: { list: Unlock[]; big?: boolean }) {
  return <ul class={`unlocks${big ? " big" : ""}`}>{list.map((u, i) => <li key={i}><Gift u={u} size={big ? 48 : 42} /><div><small>{u.kind}</small><b>{u.name}</b>{u.stats && <span class="ustat">{u.stats}</span>}{u.desc && <p>{u.desc}</p>}</div></li>)}</ul>;
}

export function Tree({ kind }: { kind: Kind }) {
  const g = game.value!, me = g.view.players[g.seat], nodes = g.rs.trees[me.civ][kind], r = me[kind]!, k = book(g.rs), src = kind === "tech" ? g.rs.src.techs : g.rs.src.civics, lanes = src.tracks ?? [], color = `var(--${kind === "tech" ? "science" : "culture"})`;
  const best = kind === "tech" ? advice.value?.tech : advice.value?.civic, L = useMemo(() => layout(nodes, lanes.length), [nodes]), known = new Set(r.known), queue = [r.current, ...r.queue].filter(Boolean) as string[], name = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;
  const first = r.current ?? nodes.find((n) => !known.has(n.id) && n.prereqs.every((p) => known.has(p)))?.id ?? nodes[0].id, [sel, pick] = useState(first), S = status(g, kind, sel), now = r.current ? status(g, kind, r.current) : null;
  useEffect(() => { document.querySelector(".treewrap")?.scrollTo({ left: Math.max(0, L.at(first).x - LANE - 60) }); }, []);
  const choose = (id: string) => { pick(id); if (status(g, kind, id).state !== "done") void order({ type: "research", tree: kind, node: id }, "select"); };
  const next = nodes.filter((n) => n.prereqs.includes(sel)), missing = S.n.prereqs.filter((p) => !known.has(p)), verb = kind === "tech" ? "Research" : "Develop";
  return <Sheet wide title={kind === "tech" ? "Technology" : "Civics"} icon={kind === "tech" ? "science" : "culture"} onClose={() => { panel.value = null; }} tools={<>{!!me.sprawl && <span class="chip" title={`Each city beyond ${g.rs.src.rules?.pacing?.city_cost_free ?? 5} makes every technology and civic dearer. A small realm learns faster, a large one works harder.`}><Icon id="city" size={13} /> {me.cities} cities, costs +{me.sprawl}%</span>}<span class="mute">{r.known.length} of {nodes.length} done, {signed(me.income?.[kind === "tech" ? 3 : 4] ?? 0)} {kind === "tech" ? "Science" : "Culture"} each turn</span></>}>
    <div class="treepage" style={{ "--hue": color }}>
      <div class="nowbar">{now ? <><span class="ring" style={{ "--p": `${now.pct}%` }}><Icon id={nodePic(now.n)} size={30} /></span><div><small>{kind === "tech" ? "Researching now" : "Developing now"}</small><b>{now.n.name}</b></div><Bar pct={now.pct} color={color} /><b class="num">{turnsText(now.turns)}</b></> : <><Icon id="question" size={26} color="var(--accent)" /><b class="grow">Nothing chosen. Pick a highlighted card to begin.</b></>}
        {queue.length > 1 && <span class="then">then {queue.slice(1).map((q, i) => <span key={q} class="chip"><b>{i + 2}</b>{name(q)}</span>)}</span>}<div class="legend"><span class="lg done">Done</span><span class="lg now">Working on it</span><span class="lg queued">In line</span><span class="lg open">You can start this</span><span class="lg locked">Needs earlier steps</span></div></div>
      <div class="treewrap"><div class="tree" style={{ width: `${L.w}px`, height: `${L.h}px` }}>
        {L.start.map((x, e) => <span key={e} class={`eraname${e === me.era ? " here" : ""}`} style={{ left: `${LANE + x * (NW + GX)}px` }}>{eraName(g, e)}</span>)}
        {Array.from({ length: L.rows }, (_, i) => <div key={i} class={`lane${i >= lanes.length ? " own" : ""}`} style={{ "--b": HUES[kind][i] ?? "#1f9c8c", top: `${HEAD + i * (NH + GY) - GY / 2}px`, height: `${NH + GY}px` }}><b>{lanes[i] ?? "Only yours"}</b></div>)}
        <svg width={L.w} height={L.h} aria-hidden="true">{nodes.flatMap((n) => n.prereqs.map((p) => {
          const a = L.at(p), b = L.at(n.id), x1 = a.x + NW, y1 = a.y + NH / 2, y2 = b.y + NH / 2, on = known.has(p) && known.has(n.id), lit = known.has(p), same = y1 === y2, m = b.x - GX / 2;
          return <path key={p + n.id} class={on ? "on" : lit ? "lit" : ""} d={same ? `M${x1} ${y1}H${b.x}` : `M${x1} ${y1}H${m - 10 > x1 ? m - 10 : x1}Q${m} ${y1} ${m} ${y1 + Math.sign(y2 - y1) * 10}V${y2 - Math.sign(y2 - y1) * 10}Q${m} ${y2} ${Math.min(b.x, m + 10)} ${y2}H${b.x}`} />;
        }))}</svg>
        {nodes.map((n) => { const s = status(g, kind, n.id), { x, y } = L.at(n.id), gives = k.gives(n, me.civ), cross = n.prereqs.filter((p) => L.lane(p) !== L.lane(n.id) && !known.has(p));
          return <button type="button" key={n.id} class={`node ${s.state}${sel === n.id ? " sel" : ""}${n.unique ? " unique" : ""}`} style={{ left: `${x}px`, top: `${y}px`, "--b": nodeHue(kind, n) }} aria-label={`${n.name}, ${s.state === "done" ? "done" : turnsText(s.turns)}`} onMouseEnter={() => pick(n.id)} onFocus={() => pick(n.id)} onClick={() => choose(n.id)}>
            <Badge kind={kind} n={n} size={54} /><span class="nm"><b>{n.name}</b><small class="num">{best === n.id && s.state !== "now" && s.state !== "done" && <Star />}{s.state === "done" ? "Done" : s.state === "now" ? `Researching, ${turnsText(s.turns)}` : s.state === "queued" ? `Next in line, ${turnsText(s.turns)}` : cross.length ? `Also needs ${name(cross[0])}` : turnsText(s.turns)}</small></span>
            <span class="gives">{gives.slice(0, gives.length > 5 ? 4 : 5).map((v, i) => <Gift key={i} u={v} />)}{gives.length < 3 ? <em>{gives.map((v) => v.name).join(", ")}</em> : gives.length > 5 && <em>+{gives.length - 4}</em>}</span>
            {s.state === "done" ? <span class="mark"><Icon id="check" size={13} /></span> : s.state === "queued" ? <span class="mark num">{s.q + 1}</span> : s.state === "locked" ? <span class="mark"><Icon id="lock" size={12} /></span> : null}
            {s.state !== "done" && s.pct > 0 && <Bar pct={s.pct} color={color} />}</button>; })}
      </div></div>
      <aside class="explain">
        <div class="ex-head"><Badge kind={kind} n={S.n} size={72} /><div class="grow"><small>{eraName(g, S.n.era)}{S.n.unique ? ", only yours" : ""}</small><h2>{S.n.name}</h2><p class="mute">{S.n.desc}{best === S.n.id && " Your advisor would take this next."}</p>{me.practice?.[S.n.id] && <p class={`lore ${me.practice[S.n.id][0] >= me.practice[S.n.id][1] ? "met" : ""}`}><Icon id={me.practice[S.n.id][0] >= me.practice[S.n.id][1] ? "check" : "hammer"} size={18} /><b>{me.practice[S.n.id][2]}</b> <span class="num">{Math.min(me.practice[S.n.id][0], me.practice[S.n.id][1])} of {me.practice[S.n.id][1]}</span>. {me.practice[S.n.id][0] >= me.practice[S.n.id][1] ? "Your people know the craft, so this costs its plain price." : "Until your people have done this, it costs half as much again."}</p>}</div>
          <div class="ex-act">{S.state === "done" ? <b class="good"><Icon id="check" size={16} /> You have this</b> : <><b class="num">{num(S.cost - S.have)} {kind === "tech" ? "Science" : "Culture"}, {turnsText(S.turns)}</b>{S.state === "now" ? <span class="chip">Being worked on now</span> : <Btn small kind="main" onClick={() => choose(S.n.id)}>{missing.length ? `Work toward it (${missing.length + 1}+ steps)` : `${verb} this now`}</Btn>}</>}</div></div>
        <div class="ex-body"><section><h3>What you get</h3><UnlockList list={k.gives(S.n, me.civ)} /></section>
          <section class="ex-side">{missing.length > 0 && <><h3>First you need</h3><p>{missing.map(name).join(", ")}</p></>}<h3>Leads to</h3>{next.length ? next.map((n) => <button type="button" key={n.id} class="lead" onClick={() => { play("click"); pick(n.id); }}><Badge kind={kind} n={n} size={30} /><span><b>{n.name}</b><small>{k.sentence(n, me.civ)}</small></span></button>) : <p class="mute">The end of this road.</p>}</section></div>
      </aside>
    </div></Sheet>;
}
