// Decisions nobody can take back: laws, crises that will not wait, promises that are counted,
// and what the world thinks of those who start wars.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { play } from "../audio/audio";
import { game, order, panel, type Live } from "../state";
import type { ChoiceDef, CrisisDef, StandingDef } from "../types";
import { Bar, Btn, Empty, Icon, Sheet } from "./bits";
import { human, modText } from "./words";

/** Questions the player has looked at and chosen to leave open for now. */
export const later = signal<string[]>([]);
/** A crisis can be set aside to look at the map; it comes back through the big button. */
export const aside = signal("");
export const crisisDef = (g: Live, id?: string): CrisisDef | undefined => g.rs.src.decisions?.crisis.find((c) => c.id === id);
export const lawDef = (g: Live, id?: string) => g.rs.src.decisions?.charter.flatMap((c) => c.law).find((l) => l.id === id);
export const openQuestions = (g: Live) => { const me = g.view.players[g.seat]; return (me.charters ?? []).length && (me.law_after ?? 0) <= g.view.turn ? me.charters! : []; };
export function standingOf(g: Live, infamy = 0): StandingDef | undefined { return [...(g.rs.src.diplomacy.standing ?? [])].filter((s) => infamy >= s.at).sort((a, b) => b.at - a.at)[0]; }

const GAIN: Record<string, string> = { gain_gold: "Gold", gain_influence: "Influence", gain_culture: "Culture", gain_science: "Science", gain_production: "Production in the capital", city_growth: "citizen in the capital" };
const effectText = (e: { kind: string; amount?: number }) => (e.kind === "infamy" ? `${(e.amount ?? 0) > 0 ? "+" : "−"}${Math.abs(e.amount ?? 0)} infamy` : `+${e.amount ?? 1} ${GAIN[e.kind] ?? human(e.kind).toLowerCase()}`);
const span = (n?: number) => (!n ? "for good" : `for ${n} turns`);

/** Hold to sign. A choice that lasts for ever should take longer than a click. */
export function Seal({ label, grim, disabled, title, onSeal }: { label: string; grim?: boolean; disabled?: boolean; title?: string; onSeal: () => void }) {
  const [p, set] = useState(0), raf = useRef(0), from = useRef(0), done = useRef(false);
  const stop = () => { cancelAnimationFrame(raf.current); from.current = 0; if (!done.current) set(0); };
  const start = () => {
    if (disabled || from.current || done.current) return;
    play("select"); from.current = performance.now();
    const step = () => { const k = Math.min(1, (performance.now() - from.current) / 850); set(k); if (k >= 1) { done.current = true; onSeal(); setTimeout(() => { done.current = false; set(0); }, 900); } else raf.current = requestAnimationFrame(step); };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return <button type="button" class={`seal${grim ? " grim" : ""}`} disabled={disabled} title={title} style={{ "--p": p }} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); start(); } }} onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") stop(); }} onContextMenu={(e) => e.preventDefault()}><i /><span>{label}</span></button>;
}

function Cost({ c }: { c: ChoiceDef }) {
  const now = [...(c.gold ? [`−${c.gold} Gold`] : []), ...(c.influence ? [`−${c.influence} Influence`] : []), ...(c.weariness ? [`${c.weariness > 0 ? "+" : "−"}${Math.abs(c.weariness)} war weariness`] : []), ...(c.effects ?? []).map(effectText)];
  return <ul class="toll">{now.map((t) => <li key={t} class={t[0] === "−" && !t.includes("infamy") && !t.includes("weariness") ? "bad" : ""}>{t}</li>)}
    {!!c.modifiers?.length && <li>{c.modifiers.map(modText).join(", ")} <em>{span(c.turns)}</em></li>}
    {c.vow && <li class="vow"><Icon id="quill" size={15} /> You promise: {c.vow.text} <em>{c.vow.turns} turns</em></li>}
    {c.then && <li class="echo">This will come back.</li>}{!now.length && !c.modifiers?.length && !c.vow && !c.then && <li>Nothing changes. Today.</li>}</ul>;
}

/** Takes the whole screen, because it should. */
export function Crisis() {
  const g = game.value!, x = g.view.players[g.seat].crisis, d = crisisDef(g, x?.id), ref = useRef<HTMLElement>(null), key = x ? `${x.id}.${x.until}` : "";
  useEffect(() => { if (d && aside.value !== key) { play("doom"); ref.current?.focus(); } }, [key]);
  if (!x || !d || aside.value === key) return null;
  const left = Math.max(1, x.until - g.view.turn);
  return <section class="crisis" role="dialog" aria-modal="true" aria-label={d.name} tabIndex={-1} ref={ref} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); aside.value = key; } }}>
    <i class="ash" /><div class="crisis-in"><span class="crisis-mark"><Icon id={d.icon} size={58} /></span><small class="eyebrow">Your word is needed</small><h1>{d.name}</h1><p class="lead-text">{d.desc}</p>
      <div class="fates">{d.choice.map((c, i) => { const no = x.blocked[i]; return <div class={`fate${c.grim ? " grim" : ""}${no ? " off" : ""}`} key={c.name}><h2>{c.name}</h2><Cost c={c} /><Seal label={no ? human(no) : "Hold to decide"} grim={c.grim} disabled={!!no} onSeal={() => { void order({ type: "decide", choice: i }, c.grim ? "doom" : "civic"); }} /></div>; })}</div>
      <div class="row crisis-foot"><span>{left === 1 ? "This is the last turn to answer." : `${left} turns to answer.`} If you stay silent, it becomes: <b>{d.choice[d.silence]?.name}</b>.</span><Btn icon="eye" onClick={() => { aside.value = key; }}>Look at the map first</Btn></div>
    </div></section>;
}

export function Laws() {
  const g = game.value!, me = g.view.players[g.seat], all = g.rs.src.decisions?.charter ?? [], laws = me.laws ?? {}, open = me.charters ?? [], wait = Math.max(0, (me.law_after ?? 0) - g.view.turn), [at, pick] = useState<string | null>(open[0] ?? null);
  useEffect(() => { later.value = [...new Set([...later.value, ...open])]; }, [open.join()]);
  const q = all.find((c) => c.id === (at && open.includes(at) ? at : open[0])), signed = all.filter((c) => laws[c.id]), ahead = all.length - signed.length - open.length;
  const lasting = (me.timed ?? []).filter((t) => t.until > 1e9), passing = (me.timed ?? []).filter((t) => t.until <= 1e9);
  return <Sheet wide title="Book of Laws" icon="code_of_laws" onClose={() => { panel.value = null; }} tools={<span class="mute">{signed.length} of {all.length} questions settled</span>}>
    {q ? <section class="charter">{open.length > 1 && <div class="tabs">{open.map((id) => { const c = all.find((x) => x.id === id)!; return <button type="button" key={id} aria-selected={id === q.id} onClick={() => { play("click"); pick(id); }}>{c.name}</button>; })}</div>}
      <h1>{q.name}</h1><p class="lead-text">{q.desc}</p>
      <div class="fates">{q.law.map((l) => <div class={`fate${l.grim ? " grim" : ""}`} key={l.id}><h2>{l.name}</h2><p>{l.desc}</p><Seal label={wait ? `The ink dries in ${wait} ${wait === 1 ? "turn" : "turns"}` : "Hold to sign"} disabled={wait > 0} grim={l.grim} onSeal={() => { void order({ type: "enact", charter: q.id, law: l.id }, "civic"); }} /></div>)}</div>
      <p class="mute small">One of these becomes law, and the others are gone for the rest of the match. No later ruler can repeal it.</p></section>
      : <Empty>{ahead ? "No question is waiting. New civics raise the next one." : "Every question has been settled."}</Empty>}
    <div class="table" style={{ marginTop: "1.4rem" }}><section><h3>Signed</h3>{signed.length ? <ul class="list">{signed.map((c) => { const l = lawDef(g, laws[c.id]); return <li key={c.id}><Icon id={c.icon} size={20} /><div class="grow"><b class={l?.grim ? "grimtext" : ""}>{l?.name}</b><div class="small mute">{l?.desc}</div></div></li>; })}</ul> : <p class="mute">Nothing yet. You rule by habit and by weather.</p>}</section>
      <section><h3>Promises</h3>{me.vows?.length ? <ul class="list">{me.vows.map((v, i) => <li key={i}><div class="grow"><b>{v.text}</b><div class="small mute">{v.until - g.view.turn} turns left</div></div><b class={v.kept ? "good" : "bad"}>{v.kept ? "On course" : "Being broken"}</b></li>)}</ul> : <p class="mute">You owe nobody your word.</p>}
        {(lasting.length > 0 || passing.length > 0) && <><h3 style={{ marginTop: "1rem" }}>What people remember</h3><ul class="list">{[...lasting, ...passing].map((t, i) => <li key={i}><div class="grow"><b>{human(t.source)}</b><div class="small mute">{(t.mods ?? []).map(modText).join(", ")}</div></div><span class="small mute">{t.until > 1e9 ? "For good" : `${t.until - g.view.turn} turns`}</span></li>)}</ul></>}</section></div></Sheet>;
}

/** How the world regards one civilization, and what that costs it. */
export function Reputation({ g, id }: { g: Live; id: number }) {
  const p = g.view.players[id], n = p.infamy ?? 0, s = standingOf(g, n), next = [...(g.rs.src.diplomacy.standing ?? [])].sort((a, b) => a.at - b.at).find((x) => x.at > n);
  if (!g.rs.src.diplomacy.standing?.length || p.kind !== "major") return null;
  return <div class={`repute${s ? " " + s.id : ""}`}><Icon id={s ? "flame" : "dove"} size={22} /><div class="grow"><b>{s?.name ?? "In good standing"}</b><div class="small">{s?.desc ?? `No court holds anything serious against ${id === g.seat ? "you" : "them"}.`}</div></div><div class="gauge"><Bar pct={(100 * n) / (next?.at ?? Math.max(1, n))} color={n >= 60 ? "var(--bad)" : n >= 25 ? "var(--gold)" : "var(--good)"} /><small class="num">Infamy {n}{next && `, ${next.name.toLowerCase()} at ${next.at}`}</small></div></div>;
}
