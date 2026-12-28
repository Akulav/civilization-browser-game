// Client state: who is signed in, what page is open, and the live match.
import { batch, computed, effect, signal } from "@preact/signals";
import { play, setMood, type Sound } from "./audio/audio";
import { api, ApiError, hasToken, type Incoming, patch, setToken, Socket } from "./net";
import type { Achievement, GameEvent, Preview, Room, Ruleset, View } from "./types";
import type { Quality } from "./world/world";

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- navigation ----------
export const route = signal(parse());
function parse() { const [page = "", id = ""] = location.hash.replace(/^#\/?/, "").split("/"); return { page, id: decodeURIComponent(id) }; }
addEventListener("hashchange", () => (route.value = parse()));
export const go = (path: string) => { location.hash = `#/${path}`; };

// ---------- notices ----------
export interface Toast { id: number; text: string; kind: "info" | "error" | "good"; action?: { label: string; run: () => void } }
export const toasts = signal<Toast[]>([]);
let toastId = 0;
export function toast(text: string, kind: Toast["kind"] = "info", action?: Toast["action"], ms = 5000) {
  const id = ++toastId;
  toasts.value = [...toasts.value.slice(-3), { id, text, kind, action }];
  setTimeout(() => dismiss(id), action ? 20000 : ms);
}
export const dismiss = (id: number) => { toasts.value = toasts.value.filter((t) => t.id !== id); };
export const unlocked = signal<Achievement[]>([]);
export const attempt = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
  try { return await f(); } catch (e) { play("error"); toast(errorText(e), "error"); return undefined; }
};

// ---------- settings ----------
export interface Prefs { quality: Quality; grid: boolean; /** Yields on every tile, all the time. */ yields: boolean; resources: boolean; edgePan: boolean; days: boolean; autoNext: boolean; largeText: boolean; moments: boolean; tips: boolean; tipsSeen: string[];
  /** Which build wrote this; see `stored`. */ rev?: number }
const PREFS = "tesserae.prefs";
/** A first guess from the graphics card; the player can always change it. */
const guess = (): Quality => {
  if (matchMedia("(pointer: coarse)").matches || (navigator.hardwareConcurrency ?? 4) <= 4) return "low";
  const gl = document.createElement("canvas").getContext("webgl2"), info = gl?.getExtension("WEBGL_debug_renderer_info"), card = `${info ? gl!.getParameter(info.UNMASKED_RENDERER_WEBGL) : ""}`;
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  if (/RTX [345]0[789]0|RX (6[89]|7[789]|90)\d\d|M[1-9] (Max|Ultra)/i.test(card)) return "ultra";
  return /RTX|RX [5-9]\d{3}|GTX 1[06][678]0|Arc|Apple M/i.test(card) ? "high" : "medium";
};
/** Older builds saved "medium" for everyone without asking. Those players get today's guess, once; a choice made since is kept. */
const stored = (): Partial<Prefs> => {
  const p: Partial<Prefs> = JSON.parse(localStorage.getItem(PREFS) ?? "{}");
  if (!p.rev && p.quality === "medium") delete p.quality;
  return p;
};
export const prefs = signal<Prefs>({ quality: guess(), grid: false, yields: false, resources: true, edgePan: false, days: true, autoNext: true, largeText: false, moments: true, tips: true, tipsSeen: [], ...stored(), rev: 2 });
effect(() => { localStorage.setItem(PREFS, JSON.stringify(prefs.value)); document.documentElement.classList.toggle("large", prefs.value.largeText); });

// ---------- account ----------
export interface Me { id: number; name: string; games: number; wins: number }
export const me = signal<Me | null>(null);
export const booting = signal(true);
export const unreachable = signal(false);
export const online = signal(false);
export const lobby = signal<any>(null);
export const friends = signal<{ friends: any[]; incoming: any[]; outgoing: any[]; blocked: any[] }>({ friends: [], incoming: [], outgoing: [], blocked: [] });
export const refreshFriends = () => attempt(async () => { friends.value = await api("/friends"); });
export const refreshMe = async () => { me.value = await api("/me"); };

export async function signIn(kind: "login" | "register", name: string, password: string) {
  const r = await api(`/${kind}`, { name, password });
  setToken(r.token);
  await start();
}
export async function signOut() {
  await api("/logout", {}).catch(() => {});
  setToken(null);
  socket.stop();
  batch(() => { me.value = null; game.value = null; lobby.value = null; });
  go("");
}
export async function start() {
  if (hasToken()) {
    // Only a refusal ends the session. A server that is restarting is worth waiting for.
    for (;;) {
      try { await refreshMe(); socket.open(); void refreshFriends(); break; }
      catch (e) {
        if (e instanceof ApiError && e.status < 500) { setToken(null); break; }
        unreachable.value = true;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    unreachable.value = false;
  }
  booting.value = false;
}

// ---------- rulesets ----------
const books = new Map<string, Promise<Ruleset>>();
export function ruleset(hash = ""): Promise<Ruleset> {
  let p = books.get(hash);
  if (!p) {
    p = api<Ruleset>(hash ? `/ruleset/${hash}` : "/ruleset");
    books.set(hash, p);
    p.then((r) => books.set(r.hash, p!), () => books.delete(hash));
  }
  return p;
}

// ---------- live match ----------
export interface Live { id: string; name: string; seat: number; view: View; rs: Ruleset; events: GameEvent[]; snap: boolean; n: number }
export const game = signal<Live | null>(null);
export const room = signal<Room | null>(null);
export const log = signal<GameEvent[]>([]);
export const chat = signal<{ from: string; text: string; at: number; system?: boolean }[]>([]);
export const joinError = signal<string | null>(null);
let joined = "", stream: string | undefined, seqN = 0;
/** Reads the seat's own player record. */
/** The browser tab says whose move it is, for those who are looking at another one. */
effect(() => { const g = game.value, p = g?.view.players[g.seat], mine = !!p && p.alive && !p.ready && !g!.view.outcome && p.phase !== "WarWaiting"; document.title = g ? `${mine ? "● Your move" : "Waiting"}, turn ${g.view.turn} | Tesserae` : "Tesserae"; });
export const self = computed(() => (game.value ? game.value.view.players[game.value.seat] : null));
export const atWarWith = (v: View, p: number) => v.relations.filter((r) => r.war && (r.a === p || r.b === p)).map((r) => (r.a === p ? r.b : r.a));

export function joinMatch(id: string) {
  if (joined !== id) {
    batch(() => { game.value = null; room.value = null; log.value = []; chat.value = []; joinError.value = null; });
    stream = undefined; seqN = 0;
  }
  joined = id;
  if (online.value) socket.send({ t: "join", match: id, ...(stream ? { stream, n: seqN } : {}) });
}
export function leaveMatch() {
  if (joined) socket.send({ t: "leave", match: joined });
  joined = ""; stream = undefined;
  game.value = null; room.value = null;
  setMood(null, false);
}
export const command = (c: object) => socket.command(joined, c);
export const query = <T = any>(q: object): Promise<T> => socket.query(joined, q);
export const roomAct = (t: "pause" | "resume") => socket.send({ t, match: joined });
export const say = (text: string) => socket.send({ t: "chat", match: joined, text });

/** Issue an order; problems are shown, never thrown. */
export async function order(c: object, sound?: Sound): Promise<boolean> {
  try { await command(c); if (sound) play(sound); return true; } catch (e) { play("error"); toast(errorText(e), "error"); return false; }
}

export const LOG_SKIP = new Set(["move", "phase", "ready", "growth", "queue"]);
/** Small news with a voice of its own. Turning points are voiced by the moment that shows them. */
const VOICE: Record<string, Sound> = { deal_offer: "deal", deal_accepted: "deal", spy_success: "spy", spy_captured: "spy", war_turn: "yourturn", route_done: "coin", quest_done: "coin", trained: "ready", built: "ready", contact: "deal" };
function hear(events: GameEvent[], seat: number) {
  for (const e of events) {
    if (e.kind === "turn") play("turn");
    if (e.kind === "victory") { play(e.actor === seat || events.some((x) => x.kind === "victory" && x.actor === seat) ? "victory" : "defeat"); continue; }
    if (e.kind === "war_turn" && e.actor !== seat) continue;
    const s = VOICE[e.kind];
    if (s && (e.actor === seat || e.target === seat)) play(s);
  }
}

const receive = async (m: Incoming) => {
  switch (m.t) {
    case "hello": if (joined) socket.send({ t: "join", match: joined, ...(stream ? { stream, n: seqN } : {}) }); break;
    case "denied": setToken(null); me.value = null; break;
    case "state": {
      if (m.match !== joined) return;
      stream = m.stream; seqN = m.n; loading = true;
      const rs = await ruleset(m.view.ruleset_hash).finally(() => { loading = false; });
      if (m.match !== joined || m.stream !== stream) return;
      // Updates that arrived while the ruleset was loading are replayed on top.
      batch(() => { game.value = { id: m.match, name: m.name, seat: m.seat, view: m.view, rs, events: [], snap: true, n: m.n }; log.value = (m.log ?? []).filter((e: GameEvent) => !LOG_SKIP.has(e.kind)); });
      const held = waiting; waiting = [];
      held.forEach(advance);
      break;
    }
    case "update": game.value && !loading ? advance(m) : waiting.push(m); break;
    case "room": if (m.match === joined || !m.match) room.value = { ...(m as any), at: Date.now() }; break;
    case "chat": chat.value = [...chat.value.slice(-199), { from: m.from ?? m.name ?? "", text: m.text, at: Date.now(), system: m.system }]; play("chat"); break;
    case "join_failed": joinError.value = m.error; break;
    case "error": toast(m.error, "error"); break;
    case "lobby": lobby.value = m.lobby; if (!m.lobby && route.value.page === "lobby") { go(""); toast("You have left the lobby."); } break;
    case "invite": play("deal"); toast(`${m.from} invites you to ${m.name}.`, "good", { label: "Join", run: () => go(`lobby/${m.lobby}`) }); break;
    case "match_started": lobby.value = null; play("era"); go(`match/${m.match}`); break;
    case "friends_changed": void refreshFriends(); if (m.by) toast(`${m.by} wants to be friends.`, "good", { label: "See", run: () => go("friends") }); break;
    case "presence": friends.value = { ...friends.value, friends: friends.value.friends.map((f) => (f.id === m.user ? { ...f, status: m.status } : f)) }; break;
    case "achievement": play("achievement"); unlocked.value = [...unlocked.value, m.achievement]; setTimeout(() => (unlocked.value = unlocked.value.slice(1)), 7000); break;
    case "result": if (m.audited) toast("Match replayed and verified. It counts.", "good"); void refreshMe().catch(() => {}); break;
  }
};
let waiting: Incoming[] = [], loading = false;
function advance(m: Incoming) {
  const g = game.value;
  if (!g || m.stream !== stream || m.n <= seqN) return;
  if (m.n !== seqN + 1) { stream = undefined; socket.send({ t: "join", match: joined }); return; } // a gap: ask for everything
  seqN = m.n;
  const view = m.d ? patch(g.view, m.d) : g.view, ev: GameEvent[] = m.ev ?? [];
  batch(() => {
    game.value = { ...g, view, events: ev, snap: false, n: m.n };
    const news = ev.filter((e) => !LOG_SKIP.has(e.kind));
    if (news.length) log.value = [...log.value, ...news].slice(-400);
  });
  hear(ev, g.seat);
}
export const socket = new Socket((m) => void receive(m), (up) => { online.value = up; });
effect(() => { const g = game.value; if (g) setMood(g.rs.src.civs[g.view.players[g.seat].civ]?.music, atWarWith(g.view, g.seat).some((p) => g.view.players[p]?.kind === "major"), g.view.players[g.seat].era, g.view.season, g.view.players[g.seat].civ); });

// ---------- selection on the map ----------
export const selUnit = signal<number | null>(null);
export const selCity = signal<number | null>(null);
export const panel = signal<string | null>(null);
/** The rival a diplomacy or trade panel is about. */
export const rival = signal<number | null>(null);
export const aim = signal<{ unit: number; tile: number; preview: Preview } | null>(null);
