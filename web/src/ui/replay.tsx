// Time travel: scrub through any stored turn, from any allowed point of view.
import { useEffect, useRef, useState } from "preact/hooks";
import { play } from "../audio/audio";
import { api } from "../net";
import { attempt, go, LOG_SKIP, prefs, route, ruleset, toast } from "../state";
import type { GameEvent, Ruleset, View } from "../types";
import { World } from "../world/world";
import { Btn, Empty, Flag, Icon, Sheet, useLoad } from "./bits";
import { newsIcon } from "./hud";
import { human } from "./words";

interface Timeline { id: string; name: string; seat: number; finished: boolean; ruleset: string; frames: { idx: number; turn: number; hash: string | null; commands: number | null }[]; players: { name: string; civ: string; human: boolean; score: number }[]; marks: { turn: number; kind: string; text: string; actor?: number; tile?: number }[] }
interface Frame { idx: number; turn: number; hash: string | null; verified: boolean; view: View; events: GameEvent[] }
interface Audit { ok: boolean; replayed: boolean; commands: number; frames: number; bad_signatures: number; mismatches: { turn: number; why: string }[] }

export function Replay() {
  const id = route.value.id, el = useRef<HTMLDivElement>(null), world = useRef<World | null>(null), cache = useRef(new Map<string, Promise<Frame>>()), shown = useRef<{ i: number; pov: string }>({ i: -9, pov: "" });
  const [tl, setTl] = useState<Timeline | null>(null), [rs, setRs] = useState<Ruleset | null>(null), [err, setErr] = useState(""), [i, setI] = useState(0), [pov, setPov] = useState(""), [running, run] = useState(false), [speed, setSpeed] = useState(1), [frame, setFrame] = useState<Frame | null>(null), [audit, setAudit] = useState<Audit | null>(null), [busy, setBusy] = useState(false), [bots, showBots] = useState(false);
  useEffect(() => { let live = true; (async () => { try { const t = await api<Timeline>(`/matches/${id}/timeline`), r = await ruleset(t.ruleset); if (live) { setTl(t); setRs(r); setPov(t.finished ? "all" : String(t.seat)); } } catch (e) { if (live) setErr((e as Error).message); } })(); return () => { live = false; }; }, [id]);
  const load = (n: number) => {
    const key = `${n}.${pov}`, c = cache.current;
    let p = c.get(key);
    if (!p) { p = api<Frame>(`/matches/${id}/frames/${tl!.frames[n].idx}${pov === "all" ? "" : `?pov=${pov}`}`); p.catch(() => c.delete(key)); c.set(key, p); if (c.size > 40) c.delete(c.keys().next().value!); }
    return p;
  };
  useEffect(() => {
    if (!tl || !rs || !pov || !tl.frames.length) return;
    let live = true;
    // While dragging, only the frame you stop on is fetched.
    const t = setTimeout(async () => {
      try {
        const f = await load(i);
        if (!live) return;
        const step = shown.current.i === i - 1 && shown.current.pov === pov;
        const from = step ? (await load(i - 1)).events : [];
        if (!live || !el.current) return;
        if (!world.current) { world.current = new World(el.current, rs, f.view, prefs.value.quality, { pick: () => {}, hover: () => {}, fx: (k, g, p) => play(k, g, p) }); world.current.setLines(prefs.value.grid); world.current.whenWhole(() => el.current?.classList.add("whole")); if (import.meta.env.DEV) (window as any).world = world.current; }
        else world.current.update(f.view, from, !step);
        shown.current = { i, pov }; setFrame(f);
        if (i + 1 < tl.frames.length) void load(i + 1).catch(() => {});
      } catch (e) { if (live) { run(false); toast((e as Error).message, "error"); } }
    }, running ? 0 : 90);
    return () => { live = false; clearTimeout(t); };
  }, [tl, rs, i, pov]);
  useEffect(() => () => { world.current?.dispose(); world.current = null; }, []);
  // The next step waits for the current frame to be on screen.
  useEffect(() => { if (!running || !tl || !frame || frame.idx !== tl.frames[i].idx) return; if (i >= tl.frames.length - 1) { run(false); return; } const t = setTimeout(() => setI(i + 1), 1500 / speed); return () => clearTimeout(t); }, [running, frame, i, speed]);
  const last = (tl?.frames.length ?? 1) - 1, to = (n: number) => { run(false); setI(Math.max(0, Math.min(last, n))); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (/INPUT|SELECT/.test((e.target as HTMLElement).tagName)) return; if (e.key === "ArrowLeft") to(i - 1); else if (e.key === "ArrowRight") to(i + 1); else if (e.key === " ") { e.preventDefault(); run((r) => !r); } else if (e.key === "Home") to(0); else if (e.key === "End") to(last); else return; e.stopImmediatePropagation(); }; addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true); }, [i, last]);
  if (err || (tl && !tl.frames.length)) return <div class="loading"><h2>No replay here</h2><p>{err || "This match has no recorded turns yet."}</p><Btn kind="main" onClick={() => go("")}>Back to the start</Btn></div>;
  if (!tl || !rs) return <div class="loading"><Icon id="wheel" size={44} />Opening the archive</div>;
  const color = (p?: number) => (p === undefined || !world.current ? "var(--mute)" : `#${world.current.color(p).toString(16).padStart(6, "0")}`), first = tl.frames[0].turn, span = Math.max(1, tl.frames[last].turn - first), check = tl.finished || tl.players.filter((p) => p.human).length < 2;
  const news = (frame?.events ?? []).filter((e) => e.kind !== "turn" && !LOG_SKIP.has(e.kind) && !["improved", "road", "envoy", "route"].includes(e.kind)).slice(-8).reverse(), score = frame?.view.players.filter((p) => p.kind === "major" && p.met).sort((a, b) => b.score - a.score) ?? [];
  return <div class="match replay"><div class="map" ref={el} />{!frame && <div class="loading"><Icon id="wheel" size={44} />Rebuilding turn {tl.frames[i].turn}</div>}
    <div class="hud"><div class="top solid motif"><Btn kind="ghost" icon="back" onClick={() => go("")}>Leave</Btn><h2 class="grow">{tl.name}</h2>
        <label class="row"><span style={{ whiteSpace: "nowrap" }}>Seen by</span><select value={pov} onChange={(e) => { play("click"); setPov(e.currentTarget.value); }}>{tl.finished && <option value="all">Everything revealed</option>}{tl.players.map((p, n) => (tl.finished || n === tl.seat) && <option key={n} value={n}>{p.name}, {rs.src.civs[p.civ]?.name}</option>)}</select></label>
        {check && <Btn small icon="shield" disabled={busy} onClick={() => attempt(async () => { setBusy(true); try { setAudit(await api<Audit>(`/matches/${id}/verify`, {})); } finally { setBusy(false); } })}>{busy ? "Replaying every order" : "Verify the match"}</Btn>}<Btn small icon="gear" onClick={() => showBots(true)}>Bot log</Btn></div>
      <div class="left"><div class="news">{news.map((e) => <button type="button" class="solid" key={e.seq} onClick={() => { const t = e.to ?? e.tile; if (t !== undefined && t !== null) world.current?.lookAt(t); }}><Icon id={newsIcon(e.kind)} size={16} color={color(e.actor)} /><span>{e.text}</span></button>)}</div></div><span />
      <div class="right"><div class="leaders">{score.map((p) => <div class="leader solid" key={p.id}>{rs.src.civs[p.civ]?.flag ? <span class="crest flagged" style={{ borderColor: color(p.id) }}><Flag civ={rs.src.civs[p.civ]} /></span> : <i class="dot" style={{ background: color(p.id) }} />}<span class="grow"><b>{p.name}</b><small>{rs.src.civs[p.civ]?.name}, {p.cities} {p.cities === 1 ? "city" : "cities"}</small></span><b class="num">{p.score}</b></div>)}</div></div></div>
    <div class="scrub solid hit" style={{ zIndex: 3 }}><div class="track"><div class="marks">{tl.marks.map((m, n) => <i key={n} title={m.text} style={{ left: `${(100 * (m.turn - first)) / span}%`, background: color(m.actor) }} />)}</div><input type="range" aria-label="Turn" min="0" max={last} value={i} onInput={(e) => to(+e.currentTarget.value)} /></div>
      <div class="row wrap"><Btn small icon="back" aria-label="Previous turn" onClick={() => to(i - 1)} /><Btn small kind="main" icon={running ? "pause" : "play"} onClick={() => { if (i >= last) setI(0); run(!running); }}>{running ? "Pause" : "Play"}</Btn><Btn small icon="next" aria-label="Next turn" onClick={() => to(i + 1)} />
        <select style={{ width: "auto" }} aria-label="Speed" value={speed} onChange={(e) => setSpeed(+e.currentTarget.value)}>{[0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s}x</option>)}</select><b class="num">Turn {tl.frames[i].turn}</b>
        <select style={{ width: "auto", maxWidth: "20rem" }} aria-label="Jump to a moment" value="" onChange={(e) => { const m = tl.marks[+e.currentTarget.value]; e.currentTarget.value = ""; if (!m) return; to(tl.frames.findIndex((f) => f.turn >= m.turn)); if (m.tile !== undefined && m.tile !== null) world.current?.lookAt(m.tile); }}><option value="">Jump to a moment</option>{tl.marks.map((m, n) => <option key={n} value={n}>Turn {m.turn}: {m.text}</option>)}</select>
        <span class="grow" />{frame?.hash && <span class={`small num ${frame.verified ? "good" : "bad"}`} title={`State hash ${frame.hash}`}><Icon id={frame.verified ? "check" : "close"} size={14} /> {frame.verified ? "State matches" : "State differs"} {String(frame.hash).slice(0, 10)}</span>}</div></div>
    {audit && <Sheet title={audit.ok ? "This match checks out" : "Something does not add up"} icon="shield" onClose={() => setAudit(null)}><p>{audit.replayed ? `${audit.commands} signed orders were replayed from the first turn and compared with ${audit.frames} stored states.` : `The game engine was updated since this match was played, so its ${audit.commands} orders cannot be replayed exactly. Their signatures and the stored states were checked instead.`}</p><p class={audit.ok ? "good" : "bad"}>{audit.ok ? "Every signature is valid and every state is as it was recorded." : `${audit.bad_signatures} invalid signatures, ${audit.mismatches.length} differences.`}</p>{audit.mismatches.map((m, n) => <p class="small" key={n}>Turn {m.turn}: {m.why}</p>)}</Sheet>}
    {bots && <Bots id={id} names={tl.players.map((p) => p.name)} close={() => showBots(false)} />}</div>;
}
function Bots({ id, names, close }: { id: string; names: string[]; close: () => void }) {
  const r = useLoad<{ turn: number; seat: number; stance: string; reason: string; command: { type: string } }[]>(() => api(`/matches/${id}/bots`), [id]);
  return <Sheet title="Bot log" icon="gear" onClose={close}>{r.error ? <Empty>{r.error}</Empty> : !r.data ? <Empty>Reading the log</Empty> : !r.data.length ? <Empty>No steward has acted for you. While a match runs you only see actions taken in your own name.</Empty> : <table class="grid"><thead><tr><th>Turn</th><th>For</th><th>Order</th><th>Why</th></tr></thead><tbody>{r.data.map((b, n) => <tr key={n}><td class="num">{b.turn}</td><td>{names[b.seat]}</td><td>{human(b.command.type)}</td><td class="mute">{human(b.reason)}</td></tr>)}</tbody></table>}</Sheet>;
}
