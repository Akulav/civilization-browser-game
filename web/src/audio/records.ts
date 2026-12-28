// Recordings that play beside the coded sound: battle noises layered over the synthesised ones, places that
// can be heard (surf, rain, woods, night), and music. Sources and licences are listed in CREDITS.md.
// Everything loads after the first click and in the background; without the files the game sounds as before.

const LIST = ["bang1", "bang2", "bang3", "blade1", "blade2", "blade3", "book1", "book2", "book3", "bow1", "cannon1", "cannon2", "cannon3", "cannon4", "cannon5", "cannonade1", "clash1", "clash2", "clash3", "clash4", "clash5", "clash6", "coins1", "coins2", "coins3", "cry1", "musket1", "shot1", "shot2", "shot3", "stones1", "stones2", "stones3", "swish2", "swish3", "swish4", "trot1", "wood1", "wood2", "wood3"];
const bank = new Map<string, AudioBuffer>();
let c: AudioContext, bus: AudioNode, wetBus: AudioNode, beds: GainNode;

export function open(ctx: AudioContext, effects: AudioNode, room: AudioNode, music: AudioNode) {
  c = ctx; bus = effects; wetBus = room; beds = c.createGain(); beds.gain.value = 0.55; beds.connect(effects);
  void (async () => { for (const n of [...LIST]) { try { const r = await fetch(`/sound/${n}.webm`); if (r.ok) bank.set(n, await c.decodeAudioData(await r.arrayBuffer())); } catch { /* the coded sound is enough */ } } })();
  tape.connect(music);
}

// ---------- blows and shots ----------
interface Cue { at?: number; vol?: number; rate?: number; from?: number; len?: number; wet?: number; cut?: number }
/** One of the recordings whose name starts with `kind`, at a slightly different speed every time. */
function hit(kind: string, o: Cue, vol: number, pan: number) {
  const l = LIST.filter((n) => n.startsWith(kind) && bank.has(n)); if (!l.length) return;
  const t = c.currentTime + (o.at ?? 0), s = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner(), len = o.len ?? 9; s.buffer = bank.get(l[Math.floor(Math.random() * l.length)])!; s.playbackRate.value = (o.rate ?? 1) * (0.92 + Math.random() * 0.16);
  g.gain.setValueAtTime((o.vol ?? 1) * vol, t); if (o.len) g.gain.setTargetAtTime(0, t + len * 0.7, len * 0.12); p.pan.value = Math.max(-1, Math.min(1, pan + (Math.random() - 0.5) * 0.3));
  let n: AudioNode = s; if (o.cut) { const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = o.cut; s.connect(f); n = f; }
  n.connect(g).connect(p).connect(bus); if (o.wet) { const w = c.createGain(); w.gain.value = o.wet; p.connect(w).connect(wetBus); }
  s.start(t, o.from ?? 0, len);
}
type Play = (kind: string, o?: Cue) => void;
const several = (n: number, f: (i: number) => void) => { for (let i = 0; i < n; i++) f(i); }, R = Math.random;
const LIVE: Record<string, (p: Play) => void> = {
  melee: (p) => { p("cry", { vol: 0.22, wet: 0.5, rate: 0.95 }); several(9, (i) => p("clash", { at: 0.05 + i * 0.17 + R() * 0.1, vol: 0.16 + R() * 0.16, wet: 0.3 })); several(5, (i) => p("swish", { at: i * 0.28 + R() * 0.15, vol: 0.14 })); several(3, (i) => p("wood", { at: 0.2 + i * 0.4 + R() * 0.2, vol: 0.3, rate: 0.7, wet: 0.2 })); },
  ranged: (p) => { several(6, (i) => p("bow", { at: i * 0.05 + R() * 0.05, vol: 0.2 })); several(4, (i) => p("wood", { at: 0.75 + i * 0.07 + R() * 0.05, vol: 0.12, rate: 1.3 })); },
  volley: (p) => { several(5, (i) => p(i % 2 ? "shot" : "bang", { at: i * 0.05 + R() * 0.04, vol: 0.3, wet: 0.35 })); p("musket", { vol: 0.3, len: 1.6, wet: 0.3 }); },
  boom: (p) => { p("cannonade", { vol: 0.42, wet: 0.4 }); p("cannon", { at: 0.04, vol: 0.5, rate: 0.85, wet: 0.5 }); several(3, (i) => p("stones", { at: 0.75 + i * 0.12, vol: 0.3, rate: 0.8 })); },
  capture: (p) => { p("cry", { at: 0.3, vol: 0.34, wet: 0.6 }); p("cry", { at: 0.62, vol: 0.24, rate: 0.85, wet: 0.6 }); },
  gallop: (p) => p("trot", { vol: 0.5, rate: 1.35, from: R() * 8, len: 1.5 }),
  build: (p) => { several(3, (i) => p("wood", { at: i * 0.17, vol: 0.4 })); p("stones", { at: 0.35, vol: 0.3 }); },
  coin: (p) => p("coins", { vol: 0.35 }),
  open: (p) => p("book", { vol: 0.32 }),
  close: (p) => p("book", { vol: 0.2, rate: 1.25 }),
};
export const lively = (id: string, vol: number, pan: number) => { LIVE[id]?.((k, o) => hit(k, o ?? {}, vol, pan)); };
/** How loud the coded version still plays once its recording is there. */
export const under = (id: string) => (LIVE[id] && bank.size >= LIST.length ? 0.4 : 1);

// ---------- places ----------
export type Place = "surf" | "rain" | "night" | "forest";
const bed = new Map<Place, { g: GainNode; goal: number } | null>();
/** What can be heard where the camera is; each bed loads the first time it is needed. */
export function hear(mix: Record<Place, number>) {
  if (!c || c.state !== "running") return;
  for (const k of Object.keys(mix) as Place[]) {
    const b = bed.get(k);
    if (b) { b.g.gain.setTargetAtTime(mix[k], c.currentTime, 1.3); continue; }
    if (b === null || mix[k] < 0.03) continue;
    bed.set(k, null);
    void fetch(`/sound/${k}.webm`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((a) => c.decodeAudioData(a)).then((buf) => { const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; s.loop = true; g.gain.value = 0; s.connect(g).connect(beds); s.start(0, Math.random() * buf.duration); bed.set(k, { g, goal: 0 }); }).catch(() => undefined);
  }
}

// ---------- the record player ----------
const SHELF: Record<string, string[]> = {
  menu: ["heroic_age", "dreams_become_real"],
  court: ["angevin", "suonatore_di_liuto", "village_consort", "folk_round"], north: ["skye_cuillin", "achaidh_cheide", "folk_round", "frost_waltz"],
  desert: ["ibn_al_noor", "desert_city", "tabuk"], east: ["ishikari_lore", "mountain_emperor"], antique: ["rites", "teller_of_the_tales", "virtutes_instrumenti"], south: ["kumasi_groove", "shamanistic", "rites"],
  late: ["impact_andante", "dreams_become_real", "despair_and_triumph", "virtutes_instrumenti"],
  war: ["five_armies", "crusade", "prelude_and_action", "clash_defiant", "hall_of_the_mountain_king"],
};
const HOME: Record<string, string> = { england: "court", france: "court", poland: "court", hungary: "court", venice: "court", norse: "north", dacia: "north", abbasids: "desert", ottomans: "desert", armenia: "desert", egypt: "desert", japan: "east", china: "east", mongolia: "east", rome: "antique", greece: "antique", mali: "south", inca: "south" };
class Tape {
  private a: { el: HTMLAudioElement; g: GainNode; war: boolean } | null = null;
  private out: AudioNode | null = null; private rest = 0; private last: string[] = [];
  connect(n: AudioNode) { this.out = n; }
  /** Whether a record is on, so that the coded orchestra keeps quiet. */
  get on() { return !!this.a; }
  tick(civ: string | null, era: number, war: boolean, loud: boolean) {
    if (!this.out) return;
    const now = c.currentTime;
    if (this.a && (this.a.war !== war || !loud)) this.fade(loud ? 2.2 : 0.3, war ? 0 : 6);
    if (this.a || !loud || now < this.rest) return;
    const shelf = !civ ? SHELF.menu : war ? SHELF.war : [...(SHELF[HOME[civ] ?? "court"]), ...(era >= 3 ? SHELF.late : [])], fresh = shelf.filter((x) => !this.last.includes(x)), id = (fresh.length ? fresh : shelf)[Math.floor(Math.random() * (fresh.length || shelf.length))];
    this.last = [...this.last, id].slice(-3);
    const el = new Audio(`/music/${id}.webm`), g = c.createGain(), me = { el, g, war }; el.preload = "auto";
    c.createMediaElementSource(el).connect(g).connect(this.out); g.gain.setValueAtTime(0, now); g.gain.setTargetAtTime(1, now, war ? 0.5 : 1.6);
    this.a = me;
    el.onended = () => { if (this.a === me) { this.a = null; this.rest = c.currentTime + (this.a ? 0 : war ? 3 : 55 + Math.random() * 50); } g.disconnect(); };
    const no = () => { if (this.a === me) { this.a = null; this.rest = c.currentTime + 90; } g.disconnect(); }; el.onerror = no; el.play().catch(no);
  }
  private fade(s: number, rest: number) { const { el, g } = this.a!; this.a = null; this.rest = c.currentTime + rest; g.gain.setTargetAtTime(0, c.currentTime, s / 3); setTimeout(() => { el.pause(); el.removeAttribute("src"); g.disconnect(); }, s * 1000 + 200); }
}
export const tape = new Tape();
