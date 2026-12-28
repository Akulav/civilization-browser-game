// Decisions nobody can take back: laws, crises that will not wait, promises that are counted,
// and what the world thinks of those who start wars.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { atmosphere, play } from "../audio/audio";
import { game, order, panel, type Live } from "../state";
import type { CharterDef, ChoiceDef, CrisisDef, LawDef, StandingDef } from "../types";
import { Bar, Btn, Empty, Icon, Sheet } from "./bits";
import { Theatre } from "./theatre";
import { human, modText } from "./words";

/** Questions the player has looked at and chosen to leave open for now. */
export const later = signal<string[]>([]);
/** A crisis can be set aside to look at the map; it comes back through the big button. */
export const aside = signal("");
/** Filled in by the match: moves the camera to a tile. */
export const lookAt = signal<((t: number) => void) | null>(null);
export const crisisDef = (g: Live, id?: string): CrisisDef | undefined => g.rs.src.decisions?.crisis.find((c) => c.id === id);
export const lawDef = (g: Live, id?: string) => g.rs.src.decisions?.charter.flatMap((c) => c.law).find((l) => l.id === id);
export const openQuestions = (g: Live) => { const me = g.view.players[g.seat]; return (me.charters ?? []).length && (me.law_after ?? 0) <= g.view.turn ? me.charters! : []; };
export function standingOf(g: Live, infamy = 0): StandingDef | undefined { return [...(g.rs.src.diplomacy.standing ?? [])].filter((s) => infamy >= s.at).sort((a, b) => b.at - a.at)[0]; }

const GAIN: Record<string, string> = { gain_gold: "Gold", gain_influence: "Influence", gain_culture: "Culture", gain_science: "Science", gain_production: "Production in the capital", city_growth: "citizen in the capital" };
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`, amt = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
/** What an effect does, and whether it hurts. `scale` lifts gains with the ages, as the rules do. */
export function effectText(e: { kind: string; amount?: number; target?: string | null }, scale = 100, city = "the city"): [string, boolean] {
  const n = e.amount ?? 1, a = Math.abs(n);
  switch (e.kind) {
    case "infamy": return [`${amt(n)} infamy`, n > 0];
    case "lose_people": return [`${many(a, "citizen")} of ${city} ${a === 1 ? "dies" : "die"}`, true];
    case "lose_people_all": return [`${many(a, "citizen")} lost in every city`, true];
    case "loyalty_all": return [`${amt(n)} loyalty in every city`, n < 0];
    case "wound_army": return n < 0 ? [`Your wounded recover ${a} health`, false] : [`Every soldier loses ${a} health`, true];
    case "desert": return [`${many(a, "company", "companies")} ${a === 1 ? "is" : "are"} gone for good`, true];
    case "militia": return [`${many(a, "company", "companies")} of townspeople take up arms`, false];
    case "stores": return [n < 0 ? `${a}% of the food stores are gone` : `Food stores filled by ${a}%`, n < 0];
    case "burn_building": return [`${many(a, "building")} in ${city} ${a === 1 ? "is" : "are"} lost`, true];
    case "weariness": return [`${amt(n)} war weariness`, n > 0];
    default: { const v = e.kind.startsWith("gain_") ? Math.floor((n * scale) / 100) : n; return [`${amt(v)} ${GAIN[e.kind] ?? human(e.kind).toLowerCase()}`, v < 0]; }
  }
}
const span = (n?: number) => (!n ? "for good" : `for ${n} turns`);

/** Holding a button down: `p` runs from 0 to 1, and only the end of it counts. */
function useHold(onDone: () => void, ms: number, off?: boolean) {
  const [p, set] = useState(0), raf = useRef(0), from = useRef(0), done = useRef(false);
  const stop = () => { cancelAnimationFrame(raf.current); from.current = 0; if (!done.current) set(0); };
  const start = () => {
    if (off || from.current || done.current) return;
    play("quill"); from.current = performance.now();
    const step = () => { const k = Math.min(1, (performance.now() - from.current) / ms); set(k); if (k >= 1) { done.current = true; onDone(); setTimeout(() => { done.current = false; from.current = 0; set(0); }, 1600); } else raf.current = requestAnimationFrame(step); };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const press = (e: KeyboardEvent) => e.key === "Enter" || e.key === " ";
  return { p, on: { onPointerDown: start, onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onContextMenu: (e: Event) => e.preventDefault(), onKeyDown: (e: KeyboardEvent) => { if (press(e)) { e.preventDefault(); e.stopPropagation(); start(); } }, onKeyUp: (e: KeyboardEvent) => { if (press(e)) stop(); } } };
}
/** Hold to sign. A choice that lasts for ever should take longer than a click. */
export function Seal({ label, grim, disabled, title, onSeal }: { label: string; grim?: boolean; disabled?: boolean; title?: string; onSeal: () => void }) {
  const { p, on } = useHold(onSeal, 850, disabled);
  return <button type="button" class={`seal${grim ? " grim" : ""}`} disabled={disabled} title={title} style={{ "--p": p }} {...on}><i /><span>{label}</span></button>;
}

/** What a choice costs and brings, worst first, each line marked for good or ill. */
function Cost({ c, x, i }: { c: ChoiceDef; x: Asked; i: number }) {
  const [gold, influence] = x.price?.[i] ?? [c.gold ?? 0, c.influence ?? 0], line: [string, boolean][] = [];
  if (gold) line.push([gold > 0 ? `Pay ${gold} Gold` : `+${-gold} Gold`, gold > 0]);
  if (influence) line.push([influence > 0 ? `Pay ${influence} Influence` : `+${-influence} Influence`, influence > 0]);
  if (c.weariness) line.push([`${amt(c.weariness)} war weariness`, c.weariness > 0]);
  for (const e of c.effects ?? []) line.push(effectText(e, x.scale, x.city ?? "the city"));
  const mods = (c.modifiers ?? []).map((m: any): [string, boolean] => [modText(m), hurts(m)]);
  return <ul class="toll">{line.sort((a, b) => Number(b[1]) - Number(a[1])).map(([t, bad]) => <li key={t} class={bad ? "bad" : "good"}>{t}</li>)}
    {mods.map(([t, bad]) => <li key={t} class={bad ? "bad" : "good"}>{t} <em>{span(c.turns)}</em></li>)}
    {c.vow && <li class="vow">A promise: {c.vow.text} <em>within {c.vow.turns} turns</em></li>}
    {c.scar && <li class="echo">Remembered as {c.scar}</li>}
    {c.then && <li class="echo">This will come back.</li>}{!line.length && !mods.length && !c.vow && !c.then && <li>Nothing changes. Today.</li>}</ul>;
}
type Asked = NonNullable<Live["view"]["players"][number]["crisis"]>;
/** Costs and weariness are the only things that are good when they fall. */
const hurts = (m: { stat: string; add?: number; pct?: number }) => ((m.add ?? 0) + (m.pct ?? 0) < 0) !== /cost|weariness|upkeep/.test(m.stat);
const WEIGHT = ["A choice is asked of you", "A crisis", "Nobody will sleep after this"];
/** The scene behind a crisis stays for its answer. */
export const sceneOf = (g: Live, id?: string) => crisisDef(g, id)?.scene ?? "night";

/** Takes the whole screen, because it should. */
export function Crisis() {
  const g = game.value!, x = g.view.players[g.seat].crisis, d = crisisDef(g, x?.id), ref = useRef<HTMLElement>(null), key = x ? `${x.id}.${x.until}` : "", [dread, fear] = useState(false), open = !!x && !!d && aside.value !== key;
  useEffect(() => { if (!open) return; play((d?.gravity ?? 0) > 0 ? "doom" : "congress"); ref.current?.focus(); return atmosphere(d?.scene ?? "night"); }, [key, open]);
  if (!x || !d || !open) return null;
  const left = Math.max(1, x.until - g.view.turn), say = (t: string) => t.replaceAll("{city}", x.city ?? "the capital").replaceAll("{foe}", x.foe ?? "the enemy"), n = d.gravity ?? 0;
  return <section class={`crisis g${n}${dread ? " dread" : ""}`} role="dialog" aria-modal="true" aria-label={say(d.name)} tabIndex={-1} ref={ref} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); aside.value = key; } }}>
    <Theatre scene={d.scene ?? "night"} /><i class="lbx t" /><i class="lbx b" /><i class="dreadful" />
    <header class="crisis-top"><span class="glass" title={`${left} ${left === 1 ? "turn" : "turns"} left to answer`}>{[...Array(Math.max(left, 1))].map((_, i) => <i key={i} />)}<b>{left === 1 ? "Last turn to answer" : `${left} turns to answer`}</b></span><Btn icon="eye" onClick={() => { if (x.at != null) lookAt.value?.(x.at); aside.value = key; }}>Look at the map first</Btn></header>
    <div class="crisis-in"><div class="crisis-say"><small class="eyebrow">{WEIGHT[n]}{x.city && ` · ${x.city}`}</small><h1>{say(d.name)}</h1><p class="lead-text">{say(d.desc ?? "").split(/(?<=[.?!]) /).map((t, i) => <span key={i} style={{ "--i": i }}>{t} </span>)}</p></div>
      <div class={`fates n${d.choice.length}`}>{d.choice.map((c, i) => { const no = x.blocked[i]; return <article class={`fate${c.grim ? " grim" : ""}${no ? " off" : ""}`} key={c.name} style={{ "--i": i }} onPointerEnter={() => fear(!!c.grim && !no)} onPointerLeave={() => fear(false)}><h2>{say(c.name)}</h2><Cost c={c} x={x} i={i} /><Seal label={no ? human(no) : "Hold to decide"} grim={c.grim} disabled={!!no} onSeal={() => { play("stamp"); void order({ type: "decide", choice: i }); }} /></article>; })}</div>
      <p class="crisis-foot">If you stay silent, it becomes: <b>{say(d.choice[d.silence]?.name ?? "")}</b></p>
    </div></section>;
}

/** One law, written out and waiting for a name under it. */
function Decree({ l, q, wait, n, onSign }: { l: LawDef; q: CharterDef; wait: number; n: number; onSign: () => void }) {
  const [sealed, seal] = useState(false), g = game.value!, civ = g.rs.src.civs[g.view.players[g.seat].civ], { p, on } = useHold(() => { seal(true); play("stamp"); setTimeout(onSign, 1150); }, 1300, wait > 0 || sealed);
  // A law's text is a sentence of story, then its figures.
  const parts = (l.desc ?? "").split(/(?<=\.) /), figures = /\d/.test(parts[parts.length - 1]) ? parts.pop()! : "", story = parts.join(" "), ill = (t: string) => /^[-−]/.test(t) !== /cost|weariness|upkeep/i.test(t);
  return <article class={`decree${l.grim ? " grim" : ""}${sealed ? " sealed" : ""}`} style={{ "--p": p, "--i": n }}>
    <header><Icon id={q.icon} size={42} /><small>By order of {civ?.leader ?? "the crown"}</small><h2>{l.name}</h2></header>
    <p class="story">{story}</p>{figures && <ul>{figures.replace(/\.$/, "").split(/, |(?<=matter less): /).map((t) => <li key={t} class={/^[-−+]/.test(t) ? (ill(t) ? "ill" : "well") : ""}>{t[0].toUpperCase() + t.slice(1).replace(/-(?=\d)/g, "−")}</li>)}</ul>}
    <button type="button" class="signhere" disabled={wait > 0 || sealed} {...on}><svg viewBox="0 0 220 60" aria-hidden="true"><path pathLength="1" d="M8 40c14-34 26-30 20-6s-12 20-2 4 18-18 16-4 8 8 14-4 12-10 10 0 10 6 16-6c8-18 18-26 16-8s-14 30-10 20 16-22 24-18-2 16 8 12 14-20 22-14-4 16 6 13 12-14 20-12 6 10 14 6 12-9 26-13" /></svg><span>{wait ? `The ink dries in ${wait} ${wait === 1 ? "turn" : "turns"}` : sealed ? "It is law" : "Hold to sign"}</span></button>
    <i class="wax">{civ?.name[0] ?? "✦"}</i></article>;
}
export function Laws() {
  const g = game.value!, me = g.view.players[g.seat], all = g.rs.src.decisions?.charter ?? [], laws = me.laws ?? {}, open = me.charters ?? [], wait = Math.max(0, (me.law_after ?? 0) - g.view.turn), [at, pick] = useState<string | null>(open[0] ?? null), [reading, read] = useState(!open.length);
  useEffect(() => { later.value = [...new Set([...later.value, ...open])]; }, [open.join()]);
  const q = all.find((c) => c.id === (at && open.includes(at) ? at : open[0])), hall = !!q && !reading;
  useEffect(() => { if (hall) { play("congress"); return atmosphere("court"); } }, [hall]);
  const signed = all.filter((c) => laws[c.id]), ahead = all.length - signed.length - open.length, shut = () => { panel.value = null; };
  if (hall) return <section class="lawhall" role="dialog" aria-modal="true" aria-label={q.name} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } }}>
    <Theatre scene="court" /><i class="lbx t" /><i class="lbx b" />
    <header class="crisis-top">{open.length > 1 ? <div class="tabs">{open.map((id) => { const c = all.find((x) => x.id === id)!; return <button type="button" key={id} aria-selected={id === q.id} onClick={() => { play("click"); pick(id); }}>{c.name}</button>; })}</div> : <span />}<div class="row"><Btn icon="book" onClick={() => read(true)}>Signed laws</Btn><Btn icon="close" onClick={shut}>Not now</Btn></div></header>
    <div class="law-in"><small class="eyebrow">Your people ask</small><h1>{q.name}</h1><p class="lead-text">{q.desc}</p>
      <div class="decrees" key={q.id}>{q.law.map((l, i) => <Decree key={l.id} l={l} q={q} wait={wait} n={i} onSign={() => { void order({ type: "enact", charter: q.id, law: l.id }).then(() => { if (open.length < 2) shut(); }); }} />)}</div>
      <p class="crisis-foot">One of these becomes law. The others are gone for the rest of the match, and no later ruler can repeal it.</p></div></section>;
  const lasting = (me.timed ?? []).filter((t) => t.until > 1e9), passing = (me.timed ?? []).filter((t) => t.until <= 1e9);
  return <Sheet wide title="Book of Laws" icon="code_of_laws" onClose={shut} tools={<span class="mute">{signed.length} of {all.length} questions settled</span>}>
    {open.length > 0 && <div class="card row" style={{ marginBottom: "1.2rem" }}><Icon id="quill" size={26} /><b class="grow">{open.length === 1 ? "A question is" : `${open.length} questions are`} waiting for your name.</b><Btn kind="main" onClick={() => read(false)}>Go and answer</Btn></div>}
    {signed.length ? <div class="codex">{signed.map((c) => { const l = lawDef(g, laws[c.id]); return <article key={c.id} class={l?.grim ? "grim" : ""}><Icon id={c.icon} size={34} /><div><small>{c.name}</small><h3>{l?.name}</h3><p>{l?.desc}</p></div></article>; })}</div> : <Empty>{ahead ? "Nothing is written yet. You rule by habit and by weather. New civics raise the first question." : "Every question has been settled."}</Empty>}
    <div class="table" style={{ marginTop: "1.4rem" }}><section><h3>Promises</h3>{me.vows?.length ? <ul class="list">{me.vows.map((v, i) => <li key={i}><div class="grow"><b>{v.text}</b><div class="small mute">{v.until - g.view.turn} turns left</div></div><b class={v.kept ? "good" : "bad"}>{v.kept ? "On course" : "Being broken"}</b></li>)}</ul> : <p class="mute">You owe nobody your word.</p>}</section>
      <section>{(lasting.length > 0 || passing.length > 0) && <><h3>What people remember</h3><ul class="list">{[...lasting, ...passing].map((t, i) => <li key={i}><div class="grow"><b>{human(t.source)}</b><div class="small mute">{(t.mods ?? []).map(modText).join(", ")}</div></div><span class="small mute">{t.until > 1e9 ? "For good" : `${t.until - g.view.turn} turns`}</span></li>)}</ul></>}</section></div></Sheet>;
}

/** How the world regards one civilization, and what that costs it. */
export function Reputation({ g, id }: { g: Live; id: number }) {
  const p = g.view.players[id], n = p.infamy ?? 0, s = standingOf(g, n), next = [...(g.rs.src.diplomacy.standing ?? [])].sort((a, b) => a.at - b.at).find((x) => x.at > n);
  if (!g.rs.src.diplomacy.standing?.length || p.kind !== "major") return null;
  return <div class={`repute${s ? " " + s.id : ""}`}><Icon id={s ? "flame" : "dove"} size={22} /><div class="grow"><b>{s?.name ?? "In good standing"}</b><div class="small">{s?.desc ?? `No court holds anything serious against ${id === g.seat ? "you" : "them"}.`}</div></div><div class="gauge"><Bar pct={(100 * n) / (next?.at ?? Math.max(1, n))} color={n >= 60 ? "var(--bad)" : n >= 25 ? "var(--gold)" : "var(--good)"} /><small class="num">Infamy {n}{next && `, ${next.name.toLowerCase()} at ${next.at}`}</small></div></div>;
}
