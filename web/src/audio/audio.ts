// Sound that is synthesised on the spot, so it can react to the game; records.ts adds recordings to it.
// Effects are short recipes; music is a slow generative piece whose mode and instruments
// follow the player's civilization; it gains voices as the ages pass, thins out in winter
// and turns into a war march, with low brass and drums, when they fight.
import type { Music } from "../types";
import type { Fx } from "../world/world";
import { lively, open, tape, under } from "./records.ts";

export interface Mix { master: number; music: number; effects: number; muted: boolean }
const KEY = "tesserae.audio";
export const levels: Mix = { master: 0.7, music: 0.5, effects: 0.8, muted: false, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };

let ctx: AudioContext | null = null;
let master: GainNode, music: GainNode, effects: GainNode, room: ConvolverNode, noise: AudioBuffer, grit: WaveShaperNode, duck: GainNode, tapes: GainNode;

/** Browsers only allow sound after a gesture; the first one calls this. */
export function wake() {
  if (ctx) { if (ctx.state === "suspended" && !document.hidden) void ctx.resume(); return; }
  ctx = new AudioContext();
  const c = ctx, limit = c.createDynamicsCompressor();
  limit.threshold.value = -14; limit.ratio.value = 6;
  master = c.createGain(); music = c.createGain(); effects = c.createGain(); room = c.createConvolver();
  noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  const n = noise.getChannelData(0);
  for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  const ir = c.createBuffer(2, c.sampleRate * 2.6, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.8; }
  room.buffer = ir;
  const wet = c.createGain();
  wet.gain.value = 0.32;
  effects.connect(master); room.connect(wet).connect(master);
  master.connect(limit).connect(c.destination);
  // A soft clip gives drums and brass their weight without getting louder.
  const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = (i / 512 - 1) * 2.2; curve[i] = Math.tanh(x); }
  grit = c.createWaveShaper(); grit.curve = curve;
  grit.connect(effects);
  duck = c.createGain();
  music.connect(duck).connect(master);
  tapes = c.createGain(); tapes.connect(duck); open(c, effects, room, tapes);
  apply();
  document.addEventListener("visibilitychange", () => void (document.hidden ? c.suspend() : c.resume()));
  schedule();
}
export function apply() {
  localStorage.setItem(KEY, JSON.stringify(levels));
  if (!ctx) return;
  const t = ctx.currentTime;
  master.gain.setTargetAtTime(levels.muted ? 0 : levels.master ** 1.6, t, 0.05);
  music.gain.setTargetAtTime(levels.music ** 1.6 * SWELL, t, 0.1); tapes.gain.setTargetAtTime(levels.music ** 1.6 * 1.7, t, 0.1);
  effects.gain.setTargetAtTime(levels.effects ** 1.6, t, 0.05);
}

interface Tone { f: number; to?: number; type?: OscillatorType; at?: number; len: number; vol: number; attack?: number; wet?: number; cut?: number }
/** The score is written softly, voice by voice; this lifts the whole orchestra to where it can be heard. */
const SWELL = 3.8;
let pan = 0, gain = 1;
function out(bus: AudioNode, wet: number) {
  const p = ctx!.createStereoPanner();
  p.pan.value = pan;
  p.connect(bus);
  if (wet) { const s = ctx!.createGain(); s.gain.value = wet * (bus === music ? levels.music ** 1.6 * SWELL : levels.effects ** 1.6); p.connect(s).connect(room); }
  return p;
}
function tone(o: Tone, bus: AudioNode = effects) {
  const c = ctx!, t = c.currentTime + (o.at ?? 0), osc = c.createOscillator(), g = c.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.vol * gain, t + (o.attack ?? 0.006));
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.len);
  let last: AudioNode = osc;
  if (o.cut) { const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = o.cut; last = osc.connect(f); }
  last.connect(g).connect(out(bus, o.wet ?? 0.25));
  osc.start(t); osc.stop(t + o.len + 0.05);
}
function hiss(o: { at?: number; len: number; vol: number; f: number; to?: number; q?: number; type?: BiquadFilterType; wet?: number; attack?: number }, bus: AudioNode = effects) {
  const c = ctx!, t = c.currentTime + (o.at ?? 0), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = noise; s.loop = true;
  f.type = o.type ?? "bandpass"; f.Q.value = o.q ?? 1; f.frequency.setValueAtTime(o.f, t);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.vol * gain, t + (o.attack ?? 0.004)); g.gain.exponentialRampToValueAtTime(0.0001, t + o.len);
  s.connect(f).connect(g).connect(out(bus, o.wet ?? 0.2));
  s.start(t, Math.random()); s.stop(t + o.len + 0.05);
}
const chord = (fs: number[], gap: number, len: number, vol: number, type: OscillatorType = "triangle") => fs.forEach((f, i) => tone({ f, at: i * gap, len, vol, type, wet: 0.5 }));

// ---------- an orchestra in a few lines ----------
/** A brass section: detuned saws whose filter opens as they swell, like breath into a horn. */
function brass(f: number, at: number, len: number, vol: number, bus: AudioNode = effects, bright = 1) {
  const c = ctx!, t = c.currentTime + at, g = c.createGain(), lp = c.createBiquadFilter(), end = t + len;
  lp.type = "lowpass"; lp.Q.value = 0.8;
  lp.frequency.setValueAtTime(f * 1.2, t);
  lp.frequency.linearRampToValueAtTime(Math.min(9000, f * 5.5 * bright), t + Math.min(0.28, len * 0.35));
  lp.frequency.linearRampToValueAtTime(f * 2.2, end);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol * gain, t + Math.min(0.09, len * 0.25));
  g.gain.setValueAtTime(vol * gain * 0.85, Math.max(t + 0.1, end - len * 0.35));
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.25);
  for (const d of [-7, 0, 6]) {
    const o = c.createOscillator();
    o.type = "sawtooth"; o.detune.value = d;
    // Players scoop up to the note.
    o.frequency.setValueAtTime(f * 0.965, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.07);
    o.connect(lp); o.start(t); o.stop(end + 0.3);
  }
  lp.connect(g).connect(out(bus, 0.75));
}
/** Voices: two vowels' worth of formants over a soft saw. */
function choir(f: number, at: number, len: number, vol: number, bus: AudioNode = effects) {
  const c = ctx!, t = c.currentTime + at, g = c.createGain(), src = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol * gain, t + len * 0.35); g.gain.linearRampToValueAtTime(0.0001, t + len);
  for (const d of [-11, 4, 12]) { const o = c.createOscillator(), v = c.createOscillator(), a = c.createGain(); o.type = "sawtooth"; o.frequency.value = f; o.detune.value = d; v.frequency.value = 4.6 + d * 0.03; a.gain.value = f * 0.006; v.connect(a).connect(o.frequency); o.connect(src); for (const x of [o, v]) { x.start(t); x.stop(t + len + 0.05); } }
  for (const [ff, q, k] of [[620, 5, 1], [1080, 7, 0.55], [2650, 9, 0.18]]) { const b = c.createBiquadFilter(), k2 = c.createGain(); b.type = "bandpass"; b.frequency.value = ff; b.Q.value = q; k2.gain.value = k; src.connect(b).connect(k2).connect(g); }
  g.connect(out(bus, 1));
}
/** A big skin drum: a falling thud, a slap and a rumble in the hall. */
function drum(at: number, vol: number, f = 72, bus: AudioNode = grit) {
  tone({ f: f * 2.1, to: f * 0.62, at, len: 0.55, vol, wet: 0.55 }, bus);
  tone({ f: f * 1.02, to: f * 0.5, at, len: 0.8, vol: vol * 0.6, wet: 0.5 }, bus);
  hiss({ at, len: 0.07, vol: vol * 0.3, f: 1100, q: 0.6, wet: 0.5 }, bus);
}
const taiko = (hits: [number, number][], beat: number, at = 0, f = 72) => hits.forEach(([b, v]) => drum(at + b * beat, v, f));
function cymbal(at: number, len: number, vol: number, bus: AudioNode = effects) { hiss({ at, len, vol, f: 7200, q: 0.4, type: "highpass", wet: 0.6 }, bus); hiss({ at, len: len * 0.6, vol: vol * 0.6, f: 4100, q: 1.6, wet: 0.6 }, bus); }
/** A swell of noise and bass that leads into a downbeat. */
function riser(at: number, len: number, vol: number) { hiss({ at, len: 0.06 + len, vol, f: 400, to: 6000, q: 0.7, attack: len, wet: 0.6 }); }
function bell(f: number, at: number, vol: number, len = 2.6, bus: AudioNode = effects) { for (const [k, v, l] of [[1, 1, 1], [2.01, 0.5, 0.7], [2.99, 0.32, 0.5], [4.17, 0.2, 0.32], [5.43, 0.12, 0.2]]) tone({ f: f * k, at, len: len * l, vol: vol * v, wet: 0.8 }, bus); }
/** A plucked string: bright at the finger, mellow as it rings. */
function pluck(f: number, at: number, vol: number, len = 1.4, bus: AudioNode = effects) { tone({ f, at, len, vol, type: "triangle", wet: 0.6 }, bus); tone({ f: f * 2, at, len: len * 0.4, vol: vol * 0.35, type: "sawtooth", cut: f * 6, wet: 0.5 }, bus); hiss({ at, len: 0.02, vol: vol * 0.5, f: f * 4, wet: 0.2 }, bus); }
const steel = (at: number, vol: number) => { const f = 1500 + Math.random() * 900; hiss({ at, len: 0.09, vol, f: 5200, q: 3, wet: 0.35 }); for (const k of [1, 1.51, 2.32]) tone({ f: f * k, at, len: 0.34 / k, vol: vol * 0.22, type: "square", cut: 8000, wet: 0.5 }); };
const N = { C3: 130.8, D3: 146.8, Eb3: 155.6, E3: 164.8, F3: 174.6, G3: 196, Ab3: 207.7, A3: 220, Bb3: 233.1, B3: 246.9, C4: 261.6, D4: 293.7, Eb4: 311.1, E4: 329.6, F4: 349.2, G4: 392, Ab4: 415.3, A4: 440, B4: 493.9, C5: 523.3, D5: 587.3, E5: 659.3, F5: 698.5, G5: 784, A5: 880, C6: 1046.5, E6: 1318.5 };

const RECIPES: Record<string, () => void> = {
  // interface
  click: () => { tone({ f: 620, to: 420, len: 0.06, vol: 0.12, type: "triangle", wet: 0 }); hiss({ len: 0.03, vol: 0.06, f: 3200, wet: 0 }); },
  select: () => { tone({ f: 392, len: 0.12, vol: 0.12, type: "triangle", wet: 0.1 }); tone({ f: 588, at: 0.045, len: 0.16, vol: 0.09, type: "triangle", wet: 0.2 }); },
  open: () => { hiss({ len: 0.2, vol: 0.07, f: 900, to: 2600, q: 0.7, attack: 0.05, wet: 0.1 }); },
  close: () => { hiss({ len: 0.16, vol: 0.06, f: 2400, to: 800, q: 0.7, attack: 0.02, wet: 0.1 }); },
  error: () => { tone({ f: 196, len: 0.16, vol: 0.13, type: "square", cut: 900, wet: 0 }); tone({ f: 165, at: 0.09, len: 0.2, vol: 0.12, type: "square", cut: 800, wet: 0 }); },
  coin: () => { for (const [f, at] of [[1760, 0], [2349, 0.06], [2093, 0.13]]) tone({ f, at, len: 0.3, vol: 0.06, wet: 0.3 }); },
  // map
  move: () => { for (let i = 0; i < 4; i++) hiss({ at: i * 0.11, len: 0.07, vol: 0.13, f: 340 + (i % 2) * 80, q: 1.6, wet: 0.05 }); },
  chart: () => { hiss({ len: 0.5, vol: 0.07, f: 700, to: 2600, q: 0.6, attack: 0.12, wet: 0.2 }); for (let i = 0; i < 16; i++) hiss({ at: 0.08 + Math.random() * 1.1, len: 0.02 + Math.random() * 0.03, vol: 0.05 + Math.random() * 0.09, f: 1800 + Math.random() * 3800, q: 1.4, wet: 0.15 }); hiss({ at: 0.1, len: 1.3, vol: 0.05, f: 320, to: 900, q: 0.5, attack: 0.4, wet: 0.3 }); [N.G4, N.D5, N.G5].forEach((f, i) => pluck(f, 0.45 + i * 0.12, 0.04, 1.4)); },
  sail: () => { hiss({ len: 0.7, vol: 0.12, f: 500, to: 1100, q: 0.5, attack: 0.2, wet: 0.3 }); },
  melee: () => { for (let i = 0; i < 5; i++) steel(0.42 + i * 0.13 + Math.random() * 0.05, 0.16); for (const at of [0.44, 0.7, 0.92]) { hiss({ at, len: 0.18, vol: 0.34, f: 170, q: 0.9, wet: 0.3 }); drum(at, 0.22, 60); } for (let i = 0; i < 4; i++) tone({ f: 170 + Math.random() * 70, to: 130, at: 0.26 + i * 0.07, len: 0.5, vol: 0.035, type: "sawtooth", cut: 900, attack: 0.08, wet: 0.8 }); },
  ranged: () => { for (let i = 0; i < 7; i++) { hiss({ at: 0.12 + i * 0.035, len: 0.3, vol: 0.09, f: 3400, to: 1200, q: 3, wet: 0.3 }); tone({ f: 210, to: 120, at: 0.12 + i * 0.035, len: 0.09, vol: 0.05, type: "triangle", wet: 0.2 }); hiss({ at: 0.74 + i * 0.04, len: 0.07, vol: 0.13, f: 420 + Math.random() * 200, q: 1.4, wet: 0.25 }); } },
  boom: () => { for (let i = 0; i < 3; i++) { const at = 0.14 + i * 0.16; hiss({ at, len: 0.12, vol: 0.3, f: 2400, to: 500, q: 0.5, wet: 0.5 }, grit); tone({ f: 150, to: 38, at, len: 0.45, vol: 0.5, wet: 0.6 }, grit); const h = 0.72 + i * 0.16; tone({ f: 110, to: 26, at: h, len: 1.1, vol: 0.6, wet: 0.8 }, grit); hiss({ at: h, len: 1.2, vol: 0.32, f: 1100, to: 70, type: "lowpass", wet: 0.9 }, grit); } },
  death: () => { drum(0, 0.4, 54); tone({ f: 185, to: 70, len: 0.8, vol: 0.12, type: "sawtooth", cut: 600, attack: 0.05, wet: 0.8 }); hiss({ at: 0.2, len: 0.5, vol: 0.12, f: 300, q: 0.8, wet: 0.4 }); },
  found: () => { [N.C4, N.E4, N.G4, N.C5].forEach((f, i) => pluck(f, i * 0.09, 0.13, 1.8)); choir(N.C4, 0.3, 2.4, 0.09); choir(N.G4, 0.4, 2.3, 0.07); drum(0, 0.3, 64); },
  capture: () => { taiko([[0, 0.5], [0.5, 0.35], [1, 0.55], [2, 0.7]], 0.24); [[N.G3, 0], [N.C4, 0.26], [N.E4, 0.52], [N.G4, 0.78]].forEach(([f, at]) => brass(f, at, at > 0.7 ? 1.7 : 0.32, 0.1)); [N.C3, N.G3, N.C4, N.E4].forEach((f) => brass(f, 0.78, 1.8, 0.07)); cymbal(0.78, 1.8, 0.1); },
  build: () => { for (const at of [0, 0.17, 0.3]) { hiss({ at, len: 0.05, vol: 0.2, f: 2100, q: 3 }); tone({ f: 780, at, len: 0.09, vol: 0.06, type: "square", cut: 2600 }); } },
  whistle: () => { for (const [at, len] of [[0, 0.5], [0.62, 1.25]]) { for (const f of [466, 554, 698]) tone({ f: f * 0.985, to: f, at, len, vol: 0.075, attack: 0.05, type: "triangle", wet: 0.75 }); hiss({ at, len, vol: 0.05, f: 2300, q: 0.6, attack: 0.04, wet: 0.6 }); } },
  chuff: () => { hiss({ len: 0.17, vol: 0.2, f: 620, to: 260, q: 0.7, attack: 0.012, wet: 0.25 }); hiss({ at: 0.21, len: 0.13, vol: 0.12, f: 520, to: 240, q: 0.7, attack: 0.012, wet: 0.25 }); },
  gallop: () => { for (let i = 0; i < 9; i++) hiss({ at: i * 0.13 + (i % 3) * 0.02, len: 0.06, vol: 0.12, f: 240 + (i % 3) * 60, q: 1.4, wet: 0.1 }); },
  volley: () => { for (let i = 0; i < 6; i++) { const at = i * 0.045 + Math.random() * 0.03; hiss({ at, len: 0.09, vol: 0.24, f: 2600, to: 700, q: 0.5, wet: 0.5 }, grit); tone({ f: 170, to: 55, at, len: 0.12, vol: 0.2, wet: 0.4 }, grit); } },
  thunder: () => { hiss({ len: 0.16, vol: 0.34, f: 3600, to: 700, q: 0.4, wet: 0.5 }, grit); hiss({ at: 0.05, len: 2.6, vol: 0.5, f: 190, to: 42, type: "lowpass", attack: 0.03, wet: 0.9 }, grit); for (let i = 0; i < 6; i++) hiss({ at: 0.25 + i * 0.3 + Math.random() * 0.2, len: 0.7, vol: 0.24 / (1 + i * 0.3), f: 120, to: 45, type: "lowpass", attack: 0.06, wet: 0.8 }, grit); },
  disaster: () => { riser(0, 0.7, 0.2); hiss({ at: 0.2, len: 3.4, vol: 0.45, f: 150, to: 50, type: "lowpass", attack: 0.4, wet: 0.8 }, grit); for (let i = 0; i < 5; i++) drum(0.5 + i * 0.37 + Math.random() * 0.1, 0.4, 44); tone({ f: 46, to: 27, len: 3, vol: 0.4, attack: 0.3, wet: 0.5 }, grit); },
  sparkle: () => chord([783.99, 987.77, 1174.7, 1568], 0.055, 0.5, 0.06, "sine"),
  // moments
  turn: () => { drum(0, 0.22, 58, effects); bell(N.F4, 0.02, 0.075, 2.4); bell(N.C5, 0.17, 0.045, 2); },
  yourturn: () => { taiko([[0, 0.5], [1, 0.5], [1.5, 0.35], [2, 0.6]], 0.19); brass(N.D3, 0.38, 0.9, 0.1); brass(N.A3, 0.38, 0.9, 0.08); },
  tech: () => { riser(0, 0.32, 0.08); [N.C4, N.E4, N.G4, N.B4, N.D5, N.G5].forEach((f, i) => { bell(f, 0.28 + i * 0.075, 0.05, 2.6); pluck(f / 2, 0.28 + i * 0.075, 0.06, 1.2); }); [N.C4, N.G4, N.D5].forEach((f) => choir(f, 0.5, 3, 0.05)); tone({ f: N.C3 / 2, at: 0.34, len: 2.6, vol: 0.2, wet: 0.6 }); },
  civic: () => { riser(0, 0.32, 0.07); [N.A3, N.E4, N.A4, N.C5, N.E5].forEach((f, i) => pluck(f, 0.26 + i * 0.1, 0.09, 1.9)); [N.F3, N.A3, N.C4].forEach((f) => choir(f, 0.3, 1.7, 0.06)); [N.G3, N.B3, N.D4].forEach((f) => choir(f, 1.7, 2.6, 0.06)); bell(N.D5, 1.75, 0.05); },
  era: () => { riser(0, 0.9, 0.16); taiko([[0, 0.6], [1, 0.3], [1.5, 0.35], [2, 0.6], [3, 0.35], [3.5, 0.4], [4, 0.8]], 0.36, 0.85); const c = [[N.C3, N.G3, N.C4, N.E4], [N.F3, N.C4, N.F4, N.A4], [N.G3, N.D4, N.G4, N.B4]]; c.forEach((h, i) => h.forEach((f) => { brass(f, 0.85 + i * 0.72, 0.68, 0.06); choir(f, 0.8 + i * 0.72, 1, 0.035); })); [N.C3, N.G3, N.C4, N.E4, N.G4, N.C5].forEach((f) => { brass(f, 3.02, 2.8, 0.055); choir(f, 2.95, 3.6, 0.045); }); [[N.G4, 0.85], [N.C5, 1.57], [N.D5, 2.29], [N.E5, 3.02]].forEach(([f, at], i) => brass(f, at, i === 3 ? 2.6 : 0.62, 0.065)); cymbal(0.85, 1.6, 0.09); cymbal(3.02, 3, 0.13); tone({ f: 65.4, at: 3.02, len: 3.4, vol: 0.32, wet: 0.7 }); },
  war: () => { [[N.D3, 0, 1.5], [N.A3, 1.35, 1.9]].forEach(([f, at, l]) => { brass(f, at, l, 0.15, grit, 0.8); brass(f / 2, at, l, 0.12, grit, 0.7); }); taiko([[0, 0.7], [1, 0.4], [1.5, 0.45], [2, 0.7], [3, 0.4], [3.33, 0.42], [3.66, 0.46], [4, 0.85], [5, 0.45], [5.5, 0.5], [6, 0.85], [7, 0.5], [7.33, 0.55], [7.66, 0.6], [8, 1]], 0.3, 0.9); [N.D3, N.A3, N.D4, N.F4].forEach((f) => { brass(f, 3.3, 2.2, 0.075); choir(f, 3.2, 2.8, 0.05); }); cymbal(3.3, 2.6, 0.13); riser(2.4, 0.9, 0.12); for (let i = 0; i < 4; i++) steel(3.35 + i * 0.11, 0.05); },
  peace: () => { [[N.F3, N.A3, N.C4], [N.Bb3, N.D4, N.F4], [N.F3, N.C4, N.F4, N.A4]].forEach((c, i) => c.forEach((f) => choir(f, i * 1.15, i === 2 ? 3.4 : 1.7, 0.055))); [N.F4, N.A4, N.C5, N.F5, N.A5].forEach((f, i) => pluck(f, 0.2 + i * 0.28, 0.08, 2.4)); bell(N.F5, 2.35, 0.05, 3); },
  deal: () => { tone({ f: 587.3, len: 0.35, vol: 0.09, type: "triangle", wet: 0.4 }); tone({ f: 783.99, at: 0.11, len: 0.5, vol: 0.09, type: "triangle", wet: 0.4 }); },
  spy: () => { tone({ f: 311.1, len: 0.7, vol: 0.08, type: "triangle", wet: 0.7 }); tone({ f: 293.7, at: 0.24, len: 0.9, vol: 0.08, type: "triangle", wet: 0.7 }); hiss({ len: 0.8, vol: 0.04, f: 5200, attack: 0.3 }); },
  achievement: () => { [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => bell(f, i * 0.08, 0.06, 2)); [N.C4, N.E4, N.G4].forEach((f) => brass(f, 0.3, 1.1, 0.06)); cymbal(0.3, 1.2, 0.05); },
  victory: () => { taiko([[0, 0.7], [1, 0.4], [2, 0.6], [3, 0.4], [4, 0.7], [5, 0.4], [6, 0.6], [6.5, 0.5], [7, 0.55], [7.5, 0.6], [8, 1]], 0.36); [[N.C3, N.E4, N.G4], [N.F3, N.F4, N.A4], [N.G3, N.G4, N.B4], [N.A3, N.A4, N.C5]].forEach((c, i) => c.forEach((f) => { brass(f, i * 0.72, 0.7, 0.075); choir(f, i * 0.72, 1, 0.045); })); [[N.C5, 0], [N.C5, 0.54], [N.D5, 0.72], [N.E5, 1.44], [N.D5, 1.98], [N.E5, 2.16], [N.G5, 2.88]].forEach(([f, at]) => brass(f, at, f === N.G5 ? 4 : 0.5, 0.075, effects, 1.2)); [N.C3, N.G3, N.C4, N.E4, N.G4, N.C5, N.E5].forEach((f) => { brass(f, 2.88, 4.2, 0.05); choir(f, 2.8, 5, 0.045); }); cymbal(0, 1.6, 0.09); cymbal(2.88, 4, 0.16); for (let i = 0; i < 6; i++) bell([N.C5, N.G5, N.E5][i % 3], 3 + i * 0.36, 0.04); },
  defeat: () => { [[N.A3, N.C4, N.E4], [N.G3, N.Bb3, N.D4], [N.D3, N.F3, N.A3]].forEach((c, i) => c.forEach((f) => choir(f, i * 1.3, i === 2 ? 4 : 1.9, 0.07))); bell(N.A3, 0, 0.09, 4); bell(N.D3, 2.6, 0.1, 5); drum(2.6, 0.5, 44); },
  wonder: () => { riser(0, 0.8, 0.12); [N.F3, N.C4, N.F4, N.A4, N.C5].forEach((f, i) => { choir(f, 0.7, 4.2, 0.05); brass(f, 0.8 + (i > 2 ? 0.04 : 0), 2.4, 0.05); }); [N.F4, N.A4, N.C5, N.F5, N.A5, N.C6].forEach((f, i) => bell(f, 0.85 + i * 0.13, 0.045, 3)); cymbal(0.8, 3, 0.12); drum(0.8, 0.7, 52); tone({ f: 43.7, at: 0.8, len: 3.4, vol: 0.3, wet: 0.6 }); },
  triumph: () => { taiko([[0, 0.55], [1, 0.35], [1.5, 0.4], [2, 0.75]], 0.26, 0.1); [[N.G4, 0.1], [N.G4, 0.36], [N.C5, 0.62]].forEach(([f, at], i) => { brass(f, at, i === 2 ? 2 : 0.22, 0.09, effects, 1.2); brass(f / 2, at, i === 2 ? 2 : 0.22, 0.07); }); [N.C3, N.E4, N.G4].forEach((f) => brass(f, 0.62, 2, 0.06)); choir(N.C5, 0.6, 2.6, 0.05); cymbal(0.62, 2.2, 0.1); },
  doom: () => { drum(0, 0.95, 42); drum(0.9, 0.7, 40); drum(1.8, 0.95, 38); [N.C3 / 2, N.C3, N.Eb3, N.Ab3].forEach((f) => brass(f, 0.05, 2.2, 0.1, grit, 0.55)); [N.B3 / 2, N.D3, N.G3].forEach((f) => brass(f, 1.85, 2.6, 0.09, grit, 0.5)); [N.C4, N.Eb4, N.Ab4].forEach((f) => choir(f, 0.1, 2, 0.05)); bell(N.C3, 0, 0.12, 5); },
  faith: () => { bell(N.D4, 0, 0.09, 4); bell(N.A4, 0.7, 0.06, 4); [N.D3, N.A3, N.D4, N.E4, N.A4].forEach((f, i) => choir(f, 0.2 + i * 0.22, 4.6 - i * 0.2, 0.06)); },
  congress: () => { for (const at of [0, 0.3, 0.6]) { hiss({ at, len: 0.05, vol: 0.35, f: 900, q: 1.5, wet: 0.8 }); tone({ f: 190, to: 120, at, len: 0.12, vol: 0.25, wet: 0.7 }); } [N.D4, N.F4, N.A4].forEach((f) => brass(f, 0.95, 1.6, 0.06)); brass(N.D3, 0.95, 1.6, 0.08); },
  alarm: () => { for (const at of [0, 0.3]) { brass(N.A3, at, 0.2, 0.12, grit); brass(N.Eb4, at, 0.2, 0.09, grit); } taiko([[0, 0.55], [1, 0.55], [2, 0.7]], 0.3); },
  ready: () => { pluck(N.G4, 0, 0.08, 0.7); pluck(N.C5, 0.09, 0.08, 0.9); hiss({ len: 0.06, vol: 0.1, f: 1900, q: 2 }); },
  // A pen across thick paper, and hot wax under a heavy seal.
  quill: () => { for (let i = 0; i < 9; i++) hiss({ at: i * 0.105 + Math.random() * 0.04, len: 0.05 + Math.random() * 0.07, vol: 0.05 + Math.random() * 0.05, f: 3000 + Math.random() * 2600, to: 2200, q: 2.4, attack: 0.012, wet: 0.12 }); },
  stamp: () => { drum(0, 0.95, 50); drum(0.02, 0.5, 34); hiss({ len: 0.09, vol: 0.34, f: 520, q: 0.7, wet: 0.7 }); hiss({ at: 0.06, len: 0.5, vol: 0.06, f: 4200, to: 1500, q: 0.6, wet: 0.6 }); [N.D3, N.A3, N.D4].forEach((f) => brass(f, 0.12, 1.5, 0.05, grit, 0.6)); bell(N.D3, 0.1, 0.08, 4); },
  freeze: () => { hiss({ len: 4.6, vol: 0.34, f: 320, to: 900, q: 1.1, attack: 1.8, wet: 0.7 }); hiss({ at: 0.6, len: 3.4, vol: 0.07, f: 1500, to: 2300, q: 9, attack: 1.4, wet: 0.9 }); for (let i = 0; i < 9; i++) bell(2093 * 2 ** (Math.floor(Math.random() * 9) / 12), 0.5 + i * 0.27 + Math.random() * 0.12, 0.012, 1.6); [N.D3, N.F3, N.A3].forEach((f, i) => choir(f, 0.7 + i * 0.3, 4.2, 0.05)); drum(0.2, 0.5, 38); },
  insight: () => { [N.E4, N.B4, N.E5].forEach((f, i) => { pluck(f, i * 0.09, 0.07, 1.5); bell(f * 2, 0.04 + i * 0.09, 0.02, 1.6); }); },
  chat: () => tone({ f: 880, to: 990, len: 0.12, vol: 0.06, wet: 0.2 }),
};
export type Sound = keyof typeof RECIPES | Fx;
/** For the browser console in development. */
export const studio = () => ({ ctx, master, sounds: Object.keys(RECIPES) as Sound[], play, setMood });
const HUSH: Record<string, number> = { war: 5.2, era: 5.4, wonder: 3.6, triumph: 2.4, doom: 4, victory: 6.5, defeat: 5.5, peace: 4, faith: 4, tech: 2, civic: 2.4, capture: 2.2, congress: 2, alarm: 1.2 };
const recent = new Map<string, number>();
export function play(id: Sound, vol = 1, side = 0) {
  if (!ctx || ctx.state !== "running" || levels.muted || !levels.effects) return;
  // The same sound many times at once is just noise.
  const now = ctx.currentTime;
  if (now - (recent.get(id) ?? -1) < 0.07) return;
  recent.set(id, now);
  pan = side; gain = vol;
  gain = vol * under(id); RECIPES[id]?.(); lively(id, vol, side);
  // Let the music step back while something important speaks.
  const hush = HUSH[id];
  if (hush) { duck.gain.cancelScheduledValues(now); duck.gain.setTargetAtTime(0.18, now, 0.12); duck.gain.setTargetAtTime(1, now + hush, 0.9); }
  pan = 0; gain = 1;
}

// ---------- weather one can hear ----------
let blow: GainNode | null = null, howled = 0;
/** One wolf: up quickly, held with a tremble, and slowly down again. */
function wolf(at: number, f: number, vol: number) {
  const c = ctx!, t = c.currentTime + at, o = c.createOscillator(), o2 = c.createOscillator(), v = c.createOscillator(), a = c.createGain(), g = c.createGain(), lp = c.createBiquadFilter(), g2 = c.createGain(), len = 2.6 + Math.random() * 1.4;
  o.type = "triangle"; o2.type = "sine"; g2.gain.value = 0.3; v.frequency.value = 5.2; a.gain.value = f * 0.012; v.connect(a); a.connect(o.frequency);
  for (const [q, k] of [[o, 1], [o2, 2]] as const) { q.frequency.setValueAtTime(f * 0.62 * k, t); q.frequency.exponentialRampToValueAtTime(f * k, t + 0.55); q.frequency.setValueAtTime(f * k, t + len * 0.55); q.frequency.exponentialRampToValueAtTime(f * 0.7 * k, t + len); }
  lp.type = "lowpass"; lp.frequency.value = 900; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.6); g.gain.setValueAtTime(vol, t + len * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(lp); o2.connect(g2).connect(lp); lp.connect(g).connect(out(effects, 1.4)); for (const q of [o, o2, v]) { q.start(t); q.stop(t + len + 0.1); }
}
/** The wind over the map, 0 to 1. In a cruel winter the ice groans and the wolves come down. Called every second or two. */
export function gust(k: number, frost: number) {
  if (!ctx || ctx.state !== "running") return;
  const c = ctx, t = c.currentTime;
  if (!blow) {
    if (k < 0.04) return;
    blow = c.createGain(); blow.gain.value = 0; blow.connect(out(effects, 0.5));
    for (const [type, f, q, vol, hz, deep, sway] of [["bandpass", 390, 1.2, 0.3, 0.083, 210, 0.6], ["bandpass", 1120, 11, 0.05, 0.13, 460, 0.85], ["bandpass", 640, 14, 0.06, 0.059, 190, 0.9], ["lowpass", 150, 0.7, 0.24, 0.07, 50, 0.4]] as const) {
      const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(), o = c.createOscillator(), a = c.createGain(), v = c.createGain();
      s.buffer = noise; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = vol; o.frequency.value = hz; a.gain.value = deep; v.gain.value = vol * sway;
      s.connect(b).connect(g).connect(blow); o.connect(a).connect(b.frequency); o.connect(v).connect(g.gain); s.start(t, Math.random()); o.start(t);
    }
  }
  blow.gain.setTargetAtTime(k < 0.02 ? 0 : k * (0.7 + 0.3 * Math.random()), t, 1.6);
  if (frost > 0.4 && t - howled > 40 && Math.random() < 0.03 * frost) { howled = t; const f = 330 + Math.random() * 60; wolf(0, f, 0.035); if (Math.random() < 0.7) wolf(1.3 + Math.random(), f * 1.19, 0.022); if (Math.random() < 0.4) wolf(2.4 + Math.random(), f * 0.89, 0.018); }
  else if (frost > 0.4 && Math.random() < 0.05 * frost) { hiss({ len: 0.5 + Math.random() * 0.5, vol: 0.09, f: 210, to: 90, q: 7, attack: 0.03, wet: 1 }); hiss({ at: 0.08, len: 0.05, vol: 0.05, f: 2600, q: 4, wet: 0.9 }); } // ice under strain
}
/** A place that goes on sounding until the returned function is called: the air behind a crisis. */
export function atmosphere(scene: string): () => void {
  if (!ctx || ctx.state !== "running" || levels.muted || !levels.effects) return () => {};
  const c = ctx, g = c.createGain(), parts: AudioScheduledSourceNode[] = [], timers: number[] = [], t = c.currentTime;
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1, t + 1.6); g.connect(out(effects, 0.4));
  const air = (type: BiquadFilterType, f: number, q: number, vol: number, sway: [number, number, number] = [0, 0, 0]) => {
    const s = c.createBufferSource(), b = c.createBiquadFilter(), k = c.createGain(); s.buffer = noise; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; k.gain.value = vol; s.connect(b).connect(k).connect(g); s.start(t, Math.random()); parts.push(s);
    if (sway[0]) { const o = c.createOscillator(), a = c.createGain(), v = c.createGain(); o.frequency.value = sway[0]; a.gain.value = sway[1]; v.gain.value = vol * sway[2]; o.connect(a).connect(b.frequency); o.connect(v).connect(k.gain); o.start(t); parts.push(o); }
  };
  const every = (ms: number, f: () => void) => timers.push(window.setInterval(() => { if (c.state === "running") f(); }, ms));
  const wind = (k: number) => { air("bandpass", 420, 1.3, 0.26 * k, [0.11, 230, 0.55]); air("bandpass", 1180, 9, 0.06 * k, [0.17, 420, 0.8]); air("lowpass", 160, 0.7, 0.2 * k, [0.07, 50, 0.4]); };
  switch (scene) {
    case "snow": wind(1.15); break;
    case "grave": wind(0.6); every(5200, () => bell(N.D3, 0, 0.05, 5)); break;
    case "fire": air("lowpass", 520, 0.6, 0.34, [0.6, 160, 0.3]); wind(0.4); every(90, () => { if (Math.random() < 0.6) hiss({ len: 0.03 + Math.random() * 0.05, vol: 0.05 + Math.random() * 0.12, f: 1400 + Math.random() * 3200, q: 1.4 }); }); break;
    case "storm": case "flood": air("highpass", 2300, 0.5, 0.07); air("lowpass", 420, 0.6, 0.26, [0.13, 180, 0.5]); wind(scene === "storm" ? 0.9 : 0.4); if (scene === "storm") every(5600, () => { gain = 0.7; RECIPES.thunder(); gain = 1; }); break;
    case "sea": air("lowpass", 480, 0.6, 0.3, [0.12, 260, 0.75]); wind(0.35); break;
    case "war": case "siege": wind(0.35); air("bandpass", 330, 1.2, 0.09, [0.4, 90, 0.4]); every(1150, () => { drum(0, 0.34, 50); drum(0.58, 0.18, 66); }); break;
    case "crowd": case "street": case "triumph": air("bandpass", 520, 1.6, 0.13, [0.9, 130, 0.4]); air("bandpass", 980, 2.4, 0.055, [1.7, 240, 0.5]); wind(0.2); break;
    case "works": air("bandpass", 480, 1.2, 0.06, [0.8, 90, 0.4]); every(780, () => { if (Math.random() < 0.8) steel(Math.random() * 0.3, 0.05); }); break;
    case "quake": air("lowpass", 90, 0.8, 0.5, [0.23, 30, 0.6]); wind(0.4); every(1700, () => hiss({ len: 0.5, vol: 0.12, f: 260, q: 0.8 })); break;
    case "court": for (const f of [N.D3 / 2, N.A3 / 2, N.D3]) { const o = c.createOscillator(), b = c.createBiquadFilter(), k = c.createGain(); o.type = "sawtooth"; o.frequency.value = f * (1 + Math.random() * 0.004); b.type = "lowpass"; b.frequency.value = 330; k.gain.value = 0.035; o.connect(b).connect(k).connect(g); o.start(t); parts.push(o); } air("bandpass", 300, 0.8, 0.03); break;
    default: wind(0.5); every(7300, () => bell(N.A3 / 2, 0, 0.04, 5));
  }
  return () => { timers.forEach(clearInterval); const e = c.currentTime; g.gain.cancelScheduledValues(e); g.gain.setTargetAtTime(0, e, 0.35); setTimeout(() => { parts.forEach((p) => p.stop()); g.disconnect(); }, 1800); };
}

// ---------- music ----------
/** What the orchestra plays from: a mode, a tempo, a tune and the instrument that carries it.
 *  Civilizations bring their own in data/civs. */
type Score = Music;
const MENU: Score = { scale: [0, 2, 4, 7, 9], root: 175, beat: 720, lead: "strings", drone: false, pulse: [0, 0, 0, 0, 0, 0, 0, 0], theme: [[0, 2, 3, 4, -1, 3, 2, 4], [5, 4, 2, 3, -1, -1, -1, -1]] };
/** One note on a civilization's own instrument. */
function solo(kind: string, f: number, at: number, len: number, vol: number, bus: AudioNode) {
  switch (kind) {
    case "lute": pluck(f, at, vol * 1.25, Math.min(len, 1.6), bus); if (len > 0.9) for (let k = 1; k < 4; k++) pluck(f, at + len * 0.4 + k * 0.085, vol * 0.42, 0.5, bus); break;
    case "harp": pluck(f, at, vol * 1.1, 2.4, bus); pluck(f / 2, at + 0.012, vol * 0.5, 2.6, bus); break;
    case "koto": tone({ f: f * 1.045, to: f, at, len: 0.12, vol: vol * 0.8, type: "triangle", wet: 0.5 }, bus); pluck(f, at + 0.02, vol * 1.4, 1.9, bus); tone({ f: f * 3, at, len: 0.25, vol: vol * 0.2, type: "square", cut: 5000, wet: 0.4 }, bus); break;
    case "horn": brass(f / 2, at, len * 0.95, vol * 0.8, bus, 0.8); break;
    // Air moving through wood: a soft tone, its breath, and a slide into the note.
    case "pipe": tone({ f: f * 0.97, to: f, at, len: 0.12, vol: vol * 0.5, type: "triangle", wet: 0.9 }, bus); tone({ f, at, len, vol: vol * 0.95, type: "triangle", cut: 2600, attack: 0.06, wet: 0.95 }, bus); tone({ f: f * 2.003, at, len: len * 0.9, vol: vol * 0.2, attack: 0.09, wet: 0.9 }, bus); hiss({ at, len: len * 0.8, vol: vol * 0.16, f: f * 2, q: 5, attack: 0.05, wet: 0.8 }, bus); break;
    case "reed": tone({ f, at, len, vol: vol * 0.42, type: "sawtooth", cut: 3000, attack: 0.03, wet: 0.7 }, bus); tone({ f: f * 1.006, at, len, vol: vol * 0.3, type: "square", cut: 2200, attack: 0.03, wet: 0.7 }, bus); if (len > 0.8) tone({ f: f * 1.09, to: f, at: at + len * 0.42, len: 0.16, vol: vol * 0.3, type: "sawtooth", cut: 2600, wet: 0.7 }, bus); break;
    // An apricot-wood reed, low and close to a human voice.
    case "duduk": tone({ f: f * 0.94, to: f / 1, at, len: 0.22, vol: vol * 0.4, type: "triangle", wet: 1 }, bus); tone({ f, at: at + 0.05, len: len * 1.15, vol: vol * 0.8, type: "triangle", cut: 1500, attack: 0.16, wet: 1 }, bus); tone({ f: f * 1.004, at: at + 0.05, len: len * 1.1, vol: vol * 0.34, type: "sawtooth", cut: 950, attack: 0.2, wet: 1 }, bus); break;
    default: tone({ f, at, len, vol: vol * 0.55, type: "sawtooth", cut: 2300, attack: 0.09, wet: 0.9 }, bus); tone({ f: f * 1.005, at, len, vol: vol * 0.45, type: "sawtooth", cut: 1900, attack: 0.12, wet: 0.9 }, bus); tone({ f, at, len, vol: vol * 0.4, type: "triangle", attack: 0.05, wet: 0.9 }, bus);
  }
}
const pitch = (m: Score, deg: number, oct = 0) => { const S = m.scale, n = S.length; return m.root * 2 ** ((S[((deg % n) + n) % n] + 12 * (Math.floor(deg / n) + oct)) / 12); };
/** A few bars of someone's own tune, for the moment you meet them. */
export function anthem(m?: Music | null) {
  if (!ctx || levels.muted) return;
  const s = m ?? MENU, beat = Math.min(0.42, (s.beat / 1000) * 0.62), now = ctx.currentTime;
  s.theme.flat().forEach((d, i) => { if (d >= 0) { solo(s.lead, pitch(s, d, 1), 0.7 + i * beat, beat * 1.6, 0.18, effects); solo("strings", pitch(s, d, 0), 0.7 + i * beat, beat * 1.4, 0.05, effects); } });
  for (const [k, d] of [[0, 0], [8, 2]] as const) for (const x of [0, 4]) tone({ f: pitch(s, d + x, -1), at: 0.6 + k * beat, len: beat * 8, vol: 0.1, type: "sawtooth", cut: 600, attack: 0.5, wet: 0.8 });
  s.pulse.concat(s.pulse).forEach((v, i) => { if (v) drum(0.7 + i * beat, 0.11 * v, v > 1 ? 66 : 120, effects); });
  duck.gain.cancelScheduledValues(now); duck.gain.setTargetAtTime(0.06, now, 0.12); duck.gain.setTargetAtTime(1, now + 16 * beat + 1, 1.2);
}
let score = MENU;
let mood = { war: false, era: 0, season: "", civ: null as string | null };
/** The score follows the story: whose land, which age, what weather, and whether there is blood. */
export const setMood = (music: Music | null | undefined, war: boolean, era = 0, season = "", civ: string | null = null) => { score = music ?? MENU; mood = { war, era, season, civ }; };
const PROG = [[0, 2, 4], [3, 5, 7], [4, 6, 8], [0, 2, 4], [5, 7, 9], [3, 5, 7], [1, 3, 5], [4, 6, 8]];
/** Darker roots for wartime: tonic, flat side, back. */
const MARCH = [[0, 2, 4], [0, 2, 4], [5, 7, 9], [4, 6, 8], [0, 2, 4], [3, 5, 7], [5, 7, 9], [4, 6, 8]];
let step = 0, next = 0, line = 4, heat = 0;
function schedule() {
  const c = ctx!, loud = levels.music > 0 && !levels.muted;
  if (c.state === "running") tape.tick(mood.civ, mood.era, mood.war, loud);
  if (c.state === "running" && loud && !tape.on) {
    if (next < c.currentTime) next = c.currentTime + 0.1;
    while (next < c.currentTime + 0.9) { bar(next - c.currentTime); next += (score.beat / 1000) * (heat > 0.5 ? 0.72 : mood.season === "winter" ? 1.1 : 1); step++; }
  }
  setTimeout(schedule, 350);
}
function bar(at: number) {
  heat += ((mood.war ? 1 : 0) - heat) * 0.12;
  const m = score, f = (deg: number, oct = 0) => pitch(m, deg, oct);
  const war = heat > 0.5, prog = war ? MARCH : PROG, ch = prog[Math.floor(step / 8) % prog.length], b = step % 8, beat = (m.beat / 1000) * (war ? 0.72 : 1), phrase = Math.floor(step / 16) % 6, cold = mood.season === "winter" && !war, grand = Math.min(1, mood.era / 4);
  if (b === 0) {
    // Strings: warm underneath, richer with every age.
    for (const d of ch) { tone({ f: f(d), at, len: beat * 9.5, vol: 0.03 + grand * 0.012, type: "sawtooth", cut: 480 + grand * 420 + heat * 300, attack: beat * 2.2, wet: 0.8 }, music); tone({ f: f(d) * 1.004, at, len: beat * 9.5, vol: 0.026, type: "triangle", attack: beat * 2.6, wet: 0.8 }, music); }
    tone({ f: f(ch[0], -1), at, len: beat * 8, vol: 0.085, attack: 0.3, wet: 0.4 }, music);
    if (mood.era >= 1 && phrase % 2 === 1) for (const d of ch.slice(0, mood.era >= 3 ? 3 : 2)) choir(f(d, d > 5 ? 0 : 1), at, beat * 8.4, 0.02 + grand * 0.012, music);
    if (m.drone && !war) for (const [d, o] of [[0, -1], [4, -1], [0, 0]]) tone({ f: f(d, o) * 1.002, at, len: beat * 9, vol: o ? 0.03 : 0.014, type: "sawtooth", cut: 420, attack: beat * 1.5, wet: 0.7 }, music);
    if (war) for (const d of [ch[0], ch[2]]) brass(f(d, -1), at, beat * 3.4, 0.05, music, 0.7);
  }
  // Plucked accompaniment, sparse so it can play for hours; bells instead when it snows.
  if (!war && ((b % 2 === 0 && Math.random() < 0.74) || Math.random() < 0.16)) { const n = f(ch[[0, 2, 1, 2][(b >> 1) % 4]], 1); cold ? bell(n, at, 0.016, 2.2, music) : pluck(n, at, 0.03, 1.5, music); }
  if (war && b % 2 === 1) for (const k of [0, 0.5]) tone({ f: f(ch[(b >> 1) % 3], 0), at: at + k * beat, len: beat * 0.42, vol: 0.03, type: "sawtooth", cut: 1300, attack: 0.012, wet: 0.35 }, music);
  // The theme comes back every few phrases; between returns the tune wanders by step.
  const theme = m.theme, lead = (deg: number, len: number) => { if (war || (grand >= 0.75 && phrase === 0)) brass(f(deg, 0), at, len * 0.8, war ? 0.036 : 0.026, music); else { solo(m.lead, f(deg, 1), at, len, 0.045, music); if (mood.era >= 2) tone({ f: f(deg, 0), at, len, vol: 0.018, type: "sawtooth", cut: 1100, attack: 0.12, wet: 0.9 }, music); } };
  if (phrase === 0 || phrase === 3) { const d = theme[Math.floor(step / 8) % 2][b]; if (d >= 0) lead(d, beat * (b === 4 ? 3.2 : 1.7)); }
  else if (phrase !== 5 && (b % 4 === 0 || Math.random() < 0.34)) {
    line += Math.floor(Math.random() * 3) - 1;
    if (b === 0) line = ch[Math.floor(Math.random() * 3)] + (line > 6 ? 5 : 0);
    line = Math.max(0, Math.min(11, line));
    lead(line, beat * 2.4);
  }
  // Percussion: a soft pulse in later ages, a full war march when it matters.
  if (heat > 0.25) {
    const v = heat * 0.26, pat = [1, 0, 0.35, 0.5, 0.85, 0, 0.45, 0.6][b];
    if (pat) drum(at, v * pat, b % 4 === 0 ? 58 : 82, music);
    if (b === 7) for (const k of [0.33, 0.66]) drum(at + k * beat, v * 0.5, 90, music);
    if (b === 4) hiss({ at, len: 0.16, vol: 0.06 * heat, f: 1900, wet: 0.6 }, music);
    if (b === 0 && step % 32 === 0) cymbal(at, 2, 0.04, music);
  } else if (m.pulse[b] && phrase !== 5) { const v = m.pulse[b]; drum(at, (0.012 + grand * 0.014) * v, v > 2 ? 60 : v > 1 ? 88 : 150, music); if (v === 1) hiss({ at, len: 0.05, vol: 0.008, f: 3800, wet: 0.4 }, music); }
  else if (mood.era >= 2 && b % 4 === 0) drum(at, 0.05 + grand * 0.04, 60, music);
}
