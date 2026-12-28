// Front pages: sign in, home, lobby, friends, profile and settings.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { apply, levels, play, wake } from "../audio/audio";
import { api } from "../net";
import { attempt, booting, errorText, friends, go, lobby, me, prefs, refreshFriends, route, ruleset, signIn, signOut, toast, unreachable } from "../state";
import type { Achievement, CivDef, Ruleset } from "../types";
import { World } from "../world/world";
import { ago, Bar, Btn, Empty, Flag, flagUrl, Icon, Sheet, Tabs, Toggle, useLoad } from "./bits";
import { diorama } from "./diorama";
import { book, human } from "./words";

/** Repeating trim in a civilization's own pattern. */
const MOTIFS: Record<string, string> = {
  waves: "M0 4q3-5 6 0t6 0", orbits: "M3 3a2 2 0 1 0 .1 0M9 3h3", knots: "M0 5 4 1l4 4 4-4", chevrons: "M0 6 3 1l3 5 3-5 3 5", diamonds: "M3 0 6 3 3 6 0 3zM9 1.500 10.500 3 9 4.500 7.500 3z",
};
export function civStyle(c?: CivDef | null): Record<string, string> {
  if (!c) return {};
  const accent = luminance(c.color) < 90 ? c.color2 : c.color, svg = `<svg xmlns='http://www.w3.org/2000/svg' width='12' height='6'><path d='${MOTIFS[c.motif] ?? MOTIFS.waves}' fill='none' stroke='${luminance(accent) > 150 ? "#1a1a16" : "#fff"}' stroke-opacity='.55'/></svg>`;
  const lift = `color-mix(in oklab, ${accent}, white ${luminance(accent) < 120 ? 34 : 6}%)`;
  return { "--accent": lift, "--accent-ink": "#14100a", "--pattern": `url("data:image/svg+xml,${encodeURIComponent(svg)}")` };
}
const luminance = (h: string) => { const n = parseInt(h.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11); };
export function Crest({ civ, rs, color }: { civ?: CivDef | null; rs?: Ruleset | null; color?: string }) {
  void rs;
  if (civ?.flag) return <span class="crest flagged" style={{ borderColor: color ?? civ.color }}><Flag civ={civ} /></span>;
  return <span class="crest" style={{ background: color ?? civ?.color ?? "var(--s3)", color: civ ? (luminance(color ?? civ.color) > 150 ? "#17201f" : civ.color2) : "var(--mute)" }}>{civ ? civ.name[0] : "?"}</span>;
}
export const useRules = () => { const [rs, set] = useState<Ruleset | null>(null); useEffect(() => { ruleset().then(set, (e) => toast(errorText(e), "error")); }, []); return rs; };

/** The living world behind every page in front of a match. */
export function Diorama({ rs, children }: { rs: Ruleset | null; children?: ComponentChildren }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rs || !el.current) return;
    let w: World;
    try { w = new World(el.current, rs, diorama(rs), prefs.value.quality, { pick() {}, hover() {}, fx() {} }); } catch (e) { console.error(e); return; }
    w.showResources = false;
    let x = 20;
    w.lookAt(12 * 44 + 14, true, 19); w.hour = 0.63; w.whenWhole(() => el.current?.classList.add("whole"));
    const t = setInterval(() => { if (!w.reduced) w.focusXZ((x += 0.012), 17); }, 33);
    return () => { clearInterval(t); w.dispose(); };
  }, [rs]);
  return <div class="backdrop"><div class="map" ref={el} />{children}</div>;
}

function Auth() {
  const [kind, setKind] = useState<"login" | "register">("login"), [name, setName] = useState(""), [pw, setPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault(); wake(); setBusy(true); setErr("");
    try { await signIn(kind, name.trim(), pw); play("select"); } catch (x) { setErr(errorText(x)); play("error"); }
    setBusy(false);
  };
  return (
    <div class="title"><div class="title-in"><Wordmark />
      <form class="auth-form" onSubmit={submit}>
        <Tabs tabs={[["login", "Sign in"], ["register", "Create account"]]} value={kind} onChange={(k) => { setKind(k); setErr(""); }} />
        <label class="field">Name<input autocomplete="username" value={name} onInput={(e) => setName(e.currentTarget.value)} required minLength={3} maxLength={20} /></label>
        <label class="field">Password<input type="password" autocomplete={kind === "login" ? "current-password" : "new-password"} value={pw} onInput={(e) => setPw(e.currentTarget.value)} required minLength={kind === "register" ? 8 : 1} /></label>
        {kind === "register" && <p class="mute small">At least 8 characters. Other players see your name.</p>}
        {err && <p class="bad" role="alert">{err}</p>}
        <Btn kind="main" type="submit" disabled={busy}>{kind === "login" ? "Sign in" : "Create account"}</Btn>
      </form>
    </div></div>
  );
}

const Wordmark = () => <h1 class="wordmark"><img src="/icon.svg" width="64" height="64" alt="" /><span>Tesserae</span></h1>;
/** A page laid over the living world: friends, profile. */
function Shell({ children }: { children: ComponentChildren }) {
  return <div class="front"><div class="front-in"><nav class="nav"><Btn kind="ghost" icon="back" onClick={() => go("")}>Main menu</Btn></nav><div class="solid leaf">{children}</div></div></div>;
}

const statusOf = (m: any) => (m.status === "finished" ? "Finished" : `Turn ${m.turn}`);
function Home() {
  const matches = useLoad<any[]>(() => api("/matches"), []), lobbies = useLoad<any[]>(() => api("/lobbies"), []), rs = useRules();
  useEffect(() => { const t = setInterval(lobbies.reload, 8000); return () => clearInterval(t); }, []);
  const [code, setCode] = useState("");
  const host = (settings: object, bots: number, seats: number, coop = false) => attempt(async () => { let r = await api("/lobbies", { settings, bots }); r = await api(`/lobbies/${r.lobby.id}`, { type: "resize", slots: seats }); if (coop) r = await api(`/lobbies/${r.lobby.id}`, { type: "coop", on: true }); lobby.value = r.lobby; go(`lobby/${r.lobby.id}`); });
  const live = matches.data?.filter((m) => m.status !== "finished") ?? [], past = matches.data?.filter((m) => m.status === "finished") ?? [];
  const row = (m: any) => <li key={m.id}>
    <Crest civ={rs?.src.civs[m.players[m.seat]?.civ]} />
    <div class="grow"><b>{m.name}</b><div class="mute small">{statusOf(m)}, {m.players.length} players, {ago(m.updated)}{m.status === "finished" && m.winner === m.seat ? <span class="good">, you won</span> : ""}</div></div>
    <Btn small icon="play" onClick={() => go(`replay/${m.id}`)}>Replay</Btn>
    {m.status !== "finished" && <Btn small kind="main" onClick={() => go(`match/${m.id}`)}>Resume</Btn>}
  </li>;
  const [set, open] = useState(false), [side, show] = useState<"matches" | "tables" | null>(null), asks = friends.value.incoming.length, tables = lobbies.data ?? [], calls = tables.filter((l) => l.invited).length;
  const tab = side ?? (tables.some((l) => l.invited || l.mine) || !matches.data?.length ? "tables" : "matches");
  const item = (label: string, note: string, run: () => void, cls = "", pip = 0) => <li><button type="button" class={cls} onPointerEnter={() => play("select", 0.25)} onClick={() => { play("select"); run(); }}><b>{label}{pip > 0 && <span class="chip">{pip}</span>}</b><small>{note}</small></button></li>;
  return <div class="title"><div class="title-in"><Wordmark />
    <nav aria-label="Main menu"><ul class="bigmenu">
      {live[0] && item("Continue", `${live[0].name}, ${statusOf(live[0]).toLowerCase()}`, () => go(`match/${live[0].id}`), "gold")}
      {item("Play solo", "You against the bots, at the level you like", () => void host({ name: "", public: false, map_size: "small" }, 3, 4), live[0] ? "" : "gold")}
      {item("Together", "You and your friends on one side, the bots on the other", () => void host({ name: "", public: true, map_size: "small" }, 2, 4, true))}
      {item("Against each other", "Every player for themselves, or in teams", () => void host({ name: "", public: true, map_size: "small" }, 0, 2))}
      {item("Friends", asks ? `${asks} asking to join you` : friends.value.friends.length ? `${friends.value.friends.filter((f) => f.status !== "offline").length} online` : "Find someone by name", () => go("friends"), "lesser", asks)}
      {item(me.value!.name, "Your matches, wins and achievements", () => go("profile"), "lesser")}
      {item("Settings", "Sound, graphics and help", () => open(true), "lesser")}
      {item("Sign out", "See you soon", () => void attempt(signOut), "lesser")}
    </ul></nav></div>
    <aside class="solid shelf"><Tabs tabs={[["matches", "Your matches"], ["tables", calls ? `Open tables (${calls})` : "Open tables"]]} value={tab} onChange={show} />
      {tab === "matches" ? <>{matches.error && <p class="bad">{matches.error}</p>}{matches.data && !matches.data.length && <Empty>Nothing yet. Play solo to learn the ropes; bots do not mind losing.</Empty>}<ul class="list">{live.map(row)}</ul>{past.length > 0 && <><h3>Finished</h3><ul class="list">{past.map(row)}</ul></>}</>
        : <><form class="row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) go(`lobby/${code.trim().toUpperCase()}`); }}><input aria-label="Table code" placeholder="Table code from a friend" maxLength={8} value={code} style={{ textTransform: code ? "uppercase" : "none", letterSpacing: code ? ".12em" : "" }} onInput={(e) => setCode(e.currentTarget.value)} /><Btn type="submit" disabled={!code.trim()}>Join</Btn></form>
          {lobbies.data && !tables.length && <Empty>No friend is waiting right now. Tables your friends open show up here by themselves.</Empty>}
          <ul class="list">{tables.map((l) => <li key={l.id}><div class="grow"><b>{l.name}</b><div class="mute small">{l.host}, {human(l.map)} map, {l.open} of {l.slots} seats open{l.invited ? ", you are invited" : ""}</div></div><Btn small kind={l.invited || l.mine ? "main" : "plain"} onClick={() => go(`lobby/${l.id}`)}>{l.mine ? "Return" : "Join"}</Btn></li>)}</ul></>}</aside>
    {set && <Settings onClose={() => open(false)} />}</div>;
}

export function Chat({ lines, onSend }: { lines: { from: string; text: string; system?: boolean }[]; onSend: (t: string) => void }) {
  const [t, set] = useState(""), box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo(0, 1e9); }, [lines.length]);
  return <div class="col"><div class="chatlog" ref={box} aria-live="polite">{lines.length ? lines.map((l, i) => <div key={i} class={l.system ? "mute" : ""}><b>{l.from}</b> {l.text}</div>) : <span class="mute">No messages yet.</span>}</div>
    <form class="row" onSubmit={(e) => { e.preventDefault(); if (t.trim()) { onSend(t.trim()); set(""); } }}><input aria-label="Message" placeholder="Say something" maxLength={300} value={t} onInput={(e) => set(e.currentTarget.value)} /><Btn type="submit" sound={null}>Send</Btn></form></div>;
}

function Lobby() {
  const id = route.value.id, rs = useRules(), l = lobby.value, [who, setWho] = useState(""), [peek, look] = useState<string | null>(null);
  const act = (a: object) => attempt(async () => { const r = await api(`/lobbies/${id}`, a); if (r?.lobby !== undefined) lobby.value = r.lobby; return r; });
  useEffect(() => {
    void attempt(async () => {
      const r = await api(`/lobbies/${id}`).catch(() => ({ lobby: null }));
      if (r.lobby?.slots.some((s: any) => s.user === me.value!.id)) { lobby.value = r.lobby; return; }
      try { lobby.value = (await api(`/lobbies/${id}`, { type: "join" })).lobby; } catch (e) { toast(errorText(e), "error"); go(""); }
    });
  }, [id]);
  if (!l || !rs) return <div class="loading"><Icon id="wheel" size={40} />Finding your seat</div>;
  const s = l.settings, R = rs.src.rules, mine = l.slots.findIndex((x: any) => x.user === me.value!.id), host = l.host === me.value!.id, my = l.slots[mine], civs = Object.values(rs.src.civs);
  const set = (p: object) => act({ type: "settings", settings: { ...s, ...p } }), people = l.slots.filter((x: any) => x.kind === "human").length, coop = l.slots.some((x: any) => x.kind === "bot") && l.slots.every((x: any) => x.team === (x.kind === "bot" ? 2 : 1)), teams = l.slots.some((x: any) => x.team);
  // Seats that change while everyone plays together keep to their side.
  const seat = async (a: object) => { const was = coop; await act(a); if (was) await act({ type: "coop", on: true }); };
  const type = R.map_type.find((m: any) => m.id === s.map_type);
  const waiting = l.slots.filter((x: any) => x.kind === "human" && !x.ready && x.user !== l.host).length, open = l.slots.filter((x: any) => x.kind === "open").length;
  const pick = (k: string, label: string, opts: [any, string][]) => <label class="field">{label}<select disabled={!host} value={s[k]} onChange={(e) => { const v = e.currentTarget.value; void set({ [k]: typeof opts[0][0] === "number" ? Number(v) : v }); }}>{opts.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>;
  const face = peek ? rs.src.civs[peek] : rs.src.civs[my?.civ], k = book(rs), locked = !host;
  const chips = (key: string, label: string, opts: [any, string][]) => <div class="field"><span>{label}</span><div class="segs" role="group" aria-label={label}>{opts.map(([v, n]) => <button type="button" key={v} disabled={locked} aria-pressed={s[key] === v} onClick={() => { play("click"); void set({ [key]: v }); }}>{n}</button>)}</div></div>;
  const size = R.map_size.find((m: any) => m.id === s.map_size), pace = R.speed.find((m: any) => m.id === s.speed);
  return <div class="table-room" style={civStyle(face)}>
    <header class="room-top"><Btn kind="ghost" icon="back" onClick={() => act({ type: "leave" }).then(() => { lobby.value = null; go(""); })}>Leave</Btn><h1 class="grow">{s.name}</h1>
      <button type="button" class="code" title="Copy the code" onClick={() => { play("click"); navigator.clipboard?.writeText(l.id).then(() => toast("Code copied. Send it to your friend.", "good"), () => {}); }}>Table code <b>{l.id}</b></button></header>
    <section class="roster"><h2>Players</h2>
      <div class="segs wide" role="group" aria-label="Who fights whom"><button type="button" aria-pressed={coop} disabled={!host} title="People on one side: shared sight, shared wars, shared victory" onClick={() => { play("select"); void act({ type: "coop", on: true }); }}>People against bots</button><button type="button" aria-pressed={!teams} disabled={!host} title="Or set your own teams on the seats below" onClick={() => { play("select"); void act({ type: "coop", on: false }); }}>Everyone alone</button></div>
      {l.slots.map((x: any, i: number) => { const c = rs.src.civs[x.civ], url = flagUrl(c), can = i === mine || (host && x.kind === "bot"); return <div class={`seat${x.team ? ` t${x.team}` : ""}${x.kind === "open" ? " vacant" : ""}${i === mine ? " me" : ""}`} key={i} style={{ "--c": c?.color ?? "#3a4c59", "--flag": url ? `url("${url}")` : "none" }}>
        <div class="seat-in"><div class="grow"><b>{x.kind === "open" ? "Open seat" : x.name || "Bot"}</b><small>{x.kind === "human" ? (x.user === l.host ? "Host" : x.ready ? "Ready" : "Choosing") : x.kind === "bot" ? c?.leader ?? "Nobody knows who yet" : "Waiting for someone"}</small></div>
          {x.kind === "human" && (x.ready || x.user === l.host) && <Icon id="check" size={20} color="var(--good)" />}
          {x.kind === "bot" && <select aria-label="Difficulty" value={x.difficulty} disabled={!host} onChange={(e) => act({ type: "slot", slot: i, kind: "bot", difficulty: e.currentTarget.value })}>{R.ai.difficulty.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
          {x.kind === "open" && host && <Btn small onClick={() => seat({ type: "slot", slot: i, kind: "bot" })}>Add bot</Btn>}
          {host && x.kind !== "open" && i !== mine && <Btn kind="ghost" small icon="close" aria-label="Clear seat" title="Clear the seat" onClick={() => seat(x.kind === "human" ? { type: "kick", slot: i } : { type: "slot", slot: i, kind: "open" })} />}</div>
        {x.kind !== "open" && <div class="seat-in"><select class="grow" aria-label={`Civilization for seat ${i + 1}`} value={x.civ} disabled={!can} onChange={(e) => act({ type: "civ", civ: e.currentTarget.value, slot: i })}><option value="random">Surprise me</option>{civs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          {!coop && <select aria-label={`Team for seat ${i + 1}`} value={x.team ?? 0} disabled={!(host || i === mine)} onChange={(e) => act({ type: "team", slot: i, team: +e.currentTarget.value || null })}><option value={0}>No team</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Team {n}</option>)}</select>}</div>}</div>; })}
      {host && <div class="row"><Btn small kind="ghost" disabled={l.slots.length <= 2} onClick={() => seat({ type: "resize", slots: l.slots.length - 1 })}>Remove a seat</Btn><Btn small kind="ghost" disabled={l.slots.length >= size.max_players} onClick={() => seat({ type: "resize", slots: l.slots.length + 1 })}>Add a seat</Btn></div>}
      <form class="row" onSubmit={(e) => { e.preventDefault(); void act({ type: "invite", name: who }).then((r) => { if (r) { toast(`Invitation sent to ${who}.`, "good"); setWho(""); } }); }}><input list="friend-names" aria-label="Player name" placeholder="Invite someone by name" value={who} onInput={(e) => setWho(e.currentTarget.value)} /><datalist id="friend-names">{friends.value.friends.map((f) => <option key={f.id} value={f.name} />)}</datalist><Btn type="submit" disabled={!who}>Invite</Btn></form>
      {(people > 1 || l.chat.length > 0) && <Chat lines={l.chat.map(([from, text]: [string, string]) => ({ from, text }))} onSend={(text) => act({ type: "chat", text })} />}
    </section>
    <section class="stand" aria-label="Your civilization">
      <div class="stand-face" key={face?.id ?? "random"}>{face ? <Flag civ={face} big /> : <span class="anyone"><Icon id="question" size={90} /></span>}
        <div class="stand-say"><small>{face ? face.leader : "Fate decides"}</small><h2>{face?.name ?? "Surprise me"}</h2>
          {face ? <><p class="trait"><b>{face.trait_name}</b> {face.trait_desc}</p>{face.temper && <p class="temper">{face.temper}</p>}</> : <p class="trait">You will learn who you are when the first morning breaks.</p>}
          {face && <ul class="uniques">{[...face.unit.map((u) => [u, k.unitIcon(u.id)] as const), ...face.building.map((b) => [b, k.buildingIcon(b)] as const)].map(([u, pic]) => <li key={u.id} title={u.desc}><Icon id={pic} size={40} /><span><b>{u.name}</b><small>{rs.src.techs.era[u.era]?.name}</small></span></li>)}</ul>}</div></div>
      <div class="flags" onPointerLeave={() => look(null)}>{civs.map((c) => <button type="button" key={c.id} aria-pressed={my?.civ === c.id} aria-label={c.name} title={c.name} onPointerEnter={() => look(c.id)} onClick={() => { play("select"); void act({ type: "civ", civ: c.id }); }}><Flag civ={c} /></button>)}<button type="button" aria-pressed={my?.civ === "random"} aria-label="Surprise me" title="Surprise me" onPointerEnter={() => look("random")} onClick={() => { play("select"); void act({ type: "civ", civ: "random" }); }}><Icon id="question" size={28} /></button></div>
    </section>
    <section class="terms"><h2>The world</h2>
      {pick("map_type", "Shape", [["random", "Surprise me"], ...R.map_type.map((m: any) => [m.id, m.name])])}
      <p class="mute small">{type?.desc ?? "A different kind of world every time. You find out by exploring."}</p>
      {chips("map_size", `Size, up to ${size.max_players} players`, R.map_size.map((m: any) => [m.id, m.name]))}
      {chips("speed", `Pace, ${pace?.turn_limit} turns`, R.speed.map((m: any) => [m.id, m.name]))}
      {pick("turn_seconds", "Turn timer", [[0, "No timer"], [60, "1 minute"], [120, "2 minutes"], [180, "3 minutes"], [300, "5 minutes"], ...([0, 60, 120, 180, 300].includes(s.turn_seconds) ? [] : [[s.turn_seconds, `${s.turn_seconds} seconds`] as [number, string]])])}
      <details><summary>More rules</summary><div class="col">
        <Toggle on={s.minors} onChange={(v) => host && set({ minors: v })}>City-states</Toggle><Toggle on={s.religions} onChange={(v) => host && set({ religions: v })}>Religions</Toggle><Toggle on={s.disasters} onChange={(v) => host && set({ disasters: v })}>Natural disasters</Toggle><Toggle on={s.public} onChange={(v) => host && set({ public: v })}>Friends may sit down uninvited</Toggle>
        {pick("stronghold", "Uncharted places", [["", "Perhaps something strange"], ["always", "Certainly something strange"], ["never", "Nothing unexplained"]])}
        {pick("on_disconnect", "If someone drops out", [["steward", "A steward plays it safe"], ["pause", "Pause the game"], ["wait", "Just wait"]])}
        {people < 2 && <label class="field">Map seed (solo only)<input inputMode="numeric" placeholder="Random" value={s.seed ?? ""} disabled={!host} onChange={(e) => { const v = e.currentTarget.value.trim(); void set({ seed: v && Number.isFinite(+v) ? Math.abs(Math.floor(+v)) % 4294967296 : null }); }} /></label>}</div></details>
      <details><summary>Ways to win</summary><div class="col">{rs.src.victory.condition.filter((v) => v.enabled).map((v) => <Toggle key={v.id} on={!s.disabled_victories.includes(v.id)} onChange={(on) => host && set({ disabled_victories: on ? s.disabled_victories.filter((x: string) => x !== v.id) : [...s.disabled_victories, v.id] })}>{v.name}</Toggle>)}</div></details>
      <div class="go">{host ? <Btn kind="main" class="endturn" disabled={waiting > 0 || l.slots.length - open < 2} onClick={() => act({ type: "start" })}><span class="btn-in">{l.slots.length - open < 2 ? "You need a rival" : waiting ? `Waiting for ${waiting}` : "Begin"}{l.slots.length - open > 1 && !waiting && <small>{l.slots.length - open} players{open ? `, ${open} ${open === 1 ? "seat" : "seats"} left empty` : ""}</small>}</span></Btn>
        : <Btn kind="main" class="endturn" icon={my?.ready ? "check" : undefined} onClick={() => act({ type: "ready", ready: !my?.ready })}>{my?.ready ? "Ready" : "I am ready"}</Btn>}</div>
    </section>
  </div>;
}

function Friends() {
  const [name, set] = useState(""), f = friends.value;
  useEffect(() => { void refreshFriends(); }, []);
  const act = (n: string, action: string) => attempt(async () => { await api("/friends", { name: n, action }); await refreshFriends(); });
  return <Shell><div class="home"><section><h1 style={{ marginBottom: "1rem" }}>Friends</h1>
    {!f.friends.length && <Empty>No friends added yet. Look someone up by name on the right.</Empty>}
    <ul class="list">{f.friends.map((x) => <li key={x.id}><i class="dot" style={{ background: x.status === "offline" ? "transparent" : "var(--good)" }} /><div class="grow"><a href={`#/profile/${x.name}`}><b>{x.name}</b></a><div class="mute small">{human(x.status)}</div></div>
      {lobby.value && x.status !== "offline" && <Btn small kind="main" onClick={() => attempt(async () => { await api(`/lobbies/${lobby.value.id}`, { type: "invite", name: x.name }); toast("Invitation sent.", "good"); })}>Invite</Btn>}
      <Btn small kind="ghost" onClick={() => act(x.name, "remove")}>Remove</Btn><Btn small kind="ghost" onClick={() => act(x.name, "block")}>Block</Btn></li>)}</ul></section>
    <section class="col"><form class="row" onSubmit={(e) => { e.preventDefault(); void act(name, "request").then(() => set("")); }}><input aria-label="Player name" placeholder="Player name" value={name} onInput={(e) => set(e.currentTarget.value)} /><Btn type="submit" kind="main" disabled={!name}>Add</Btn></form>
      {f.incoming.length > 0 && <div><h2>Asking to join you</h2><ul class="list">{f.incoming.map((x) => <li key={x.id}><b class="grow">{x.name}</b><Btn small kind="main" onClick={() => act(x.name, "accept")}>Accept</Btn><Btn small onClick={() => act(x.name, "decline")}>Decline</Btn></li>)}</ul></div>}
      {f.outgoing.length > 0 && <div><h2>Waiting for an answer</h2><ul class="list">{f.outgoing.map((x) => <li key={x.id}><b class="grow">{x.name}</b><Btn small onClick={() => act(x.name, "remove")}>Withdraw</Btn></li>)}</ul></div>}
      {f.blocked.length > 0 && <div><h2>Blocked</h2><ul class="list">{f.blocked.map((x) => <li key={x.id}><b class="grow">{x.name}</b><Btn small onClick={() => act(x.name, "unblock")}>Unblock</Btn></li>)}</ul></div>}</section></div></Shell>;
}

export function Trophies({ list, own }: { list: Achievement[]; own: boolean }) {
  return <div class="trophies">{[...list].sort((a, b) => Number(!!b.earned) - Number(!!a.earned) || b.progress / b.goal - a.progress / a.goal).map((a) => <div key={a.id} class={a.earned ? "" : "off"}>
    <span class={`medal ${a.earned ? a.tier : "locked"}`}><Icon id={a.icon} size={24} /></span>
    <div class="grow"><b>{a.name}</b><div class="mute small">{a.desc}</div>{a.earned ? <div class="small">{ago(a.earned)}, held by {a.share}% of players</div> : own && a.goal > 1 && <div class="row small"><Bar pct={(100 * a.progress) / a.goal} /><span class="num">{a.progress.toLocaleString()} / {a.goal.toLocaleString()}</span></div>}</div></div>)}</div>;
}
function Profile() {
  const name = route.value.id || me.value!.name, own = name.toLowerCase() === me.value!.name.toLowerCase(), rs = useRules();
  const p = useLoad<any>(() => api(`/profile/${encodeURIComponent(name)}`), [name]), all = useLoad<Achievement[]>(() => (own ? api("/achievements") : Promise.resolve([])), [name]);
  if (!p.data) return <Shell><Empty>{p.error ?? "Looking them up"}</Empty></Shell>;
  const d = p.data, list: Achievement[] = own ? (all.data ?? []) : d.achievements;
  return <Shell><h1>{d.name}</h1><p class="mute">Playing since {new Date(d.since).toLocaleDateString()}</p>
    <div class="figures num" style={{ margin: "1.2rem 0 2rem" }}><div><b>{d.games}</b>Matches</div><div><b>{d.wins}</b>Wins</div><div><b>{d.achievements.length}</b>Achievements</div></div>
    <h2>Achievements</h2>{list.length ? <Trophies list={list} own={own} /> : <Empty>None earned yet.</Empty>}
    <h2 style={{ margin: "2rem 0 .4rem" }}>Match history</h2>{!d.history.length ? <Empty>No finished matches.</Empty> : <table class="grid"><thead><tr><th>Match</th><th>Civilization</th><th>Place</th><th>Score</th><th /></tr></thead><tbody>{d.history.map((h: any) => <tr key={h.id}><td><b>{h.name}</b><div class="mute small">{h.turn} turns, {ago(h.when)}</div></td><td>{rs?.src.civs[h.civ]?.name ?? h.civ}</td><td class="num">{h.placement} of {h.players}</td><td class="num">{h.score}</td><td>{own && <Btn small icon="play" onClick={() => go(`replay/${h.id}`)}>Replay</Btn>}</td></tr>)}</tbody></table>}
  </Shell>;
}

export function SettingsBody() {
  const [, tick] = useState(0), p = prefs.value, set = (x: Partial<typeof p>) => { prefs.value = { ...p, ...x }; };
  const vol = (k: "master" | "music" | "effects", label: string) => <label class="field">{label}<input type="range" min="0" max="1" step="0.02" value={levels[k]} onInput={(e) => { wake(); levels[k] = +e.currentTarget.value; apply(); tick((n) => n + 1); }} onChange={() => k !== "music" && play("select")} /></label>;
  return <div class="table"><section class="col"><h3>Sound</h3>{vol("master", "Overall")}{vol("music", "Music")}{vol("effects", "Effects")}<Toggle on={levels.muted} onChange={(v) => { levels.muted = v; wake(); apply(); tick((n) => n + 1); }}>Mute everything</Toggle></section>
    <section class="col"><h3>Display</h3>
      <label class="field">Graphics<select value={p.quality} onChange={(e) => set({ quality: e.currentTarget.value as any })}><option value="low">Low, for older machines</option><option value="medium">Medium</option><option value="high">High</option><option value="ultra">Ultra, every leaf and roof tile</option></select></label>
      <Toggle on={p.grid} onChange={(grid) => set({ grid })}>Show the hex grid</Toggle><Toggle on={p.yields} onChange={(yields) => set({ yields })}>Show what every tile yields</Toggle><Toggle on={p.resources} onChange={(resources) => set({ resources })}>Show resource markers</Toggle><Toggle on={p.days} onChange={(days) => set({ days })}>Let day turn to night</Toggle><Toggle on={p.edgePan} onChange={(edgePan) => set({ edgePan })}>Pan at the screen edge</Toggle><Toggle on={p.autoNext} onChange={(autoNext) => set({ autoNext })}>Jump to the next unit after a move or an attack</Toggle><Toggle on={p.largeText} onChange={(largeText) => set({ largeText })}>Larger text</Toggle>
      <Toggle on={p.moments} onChange={(moments) => set({ moments })}>Full-screen moments for big events</Toggle><Toggle on={p.tips} onChange={(tips) => set(tips ? { tips, tipsSeen: [] } : { tips })}>Advisor tips while you play</Toggle></section>
    <p class="mute small" style={{ gridColumn: "1 / -1" }}>Music by Kevin MacLeod (incompetech.com), CC BY 4.0. Battle sounds by StarNinjas, rubberduck, Thimras, kurt, EZduzziteh, yorgen (CC0), artisticdude and spookymodem (CC BY 3.0). Ground photographs and sky from polyhaven.com (CC0). The full list is in CREDITS.md.</p></div>;
}
const Settings = ({ onClose }: { onClose: () => void }) => <Sheet title="Settings" icon="gear" onClose={onClose}><SettingsBody /></Sheet>;

/** One world keeps turning behind the menu, the table and the profile, so that moving between them never cuts. */
export function Front() {
  const rs = useRules();
  if (booting.value) return <div class="loading"><Icon id="wheel" size={40} />{unreachable.value && "The server is not answering. Trying again."}</div>;
  const page = route.value.page, body = !me.value ? <Auth /> : page === "lobby" ? <Lobby /> : page === "friends" ? <Friends /> : page === "profile" ? <Profile /> : <Home />;
  return <div class={`frontal ${me.value ? page || "home" : "home"}`}><Diorama rs={rs} />{body}</div>;
}
