// Mega projects on the map: great bridges, tunnels, canals, rings of bastions and the rest. Each one rises
// in three stages with its cranes and scaffolds, stands whole, and can be wrecked and stand as a ruin.
import type { View } from "../types";
import type { Grid } from "./hex.ts";
import { type Builder, mix } from "./kit.ts";
import { tower } from "./masonry.ts";
import { FIR, tint } from "./models.ts";
import { hash } from "./noise.ts";

type Ground = (x: number, z: number) => number;
type V3 = [number, number, number];
/** What one tile needs to know about the work it carries. */
export interface Mega {
  site: string; look: number; color: number; modern: boolean;
  /** This tile's place in a straight work, how many tiles it has, and which way it runs. */
  i: number; n: number; dir: number;
  /** Draws the whole of a straight work: the first tile that anyone has seen. */
  lead: boolean;
  /** From here to the leading city, or to the heart of a field of mirrors. */
  to: [number, number];
  /** Which neighbours round the city carry the ring too. */
  joined: [boolean, boolean]; seed: number;
}
const L = Math.sqrt(3), DIR = [0, 1, 2, 3, 4, 5].map((d) => [Math.cos((-Math.PI / 3) * d), Math.sin((-Math.PI / 3) * d)]);
const LINE = new Set(["strait", "range", "isthmus"]);
export const whole = (m: { look: number }) => m.look === 4;
/** How much of it stands, 0 to 1. */
const built = (m: Mega) => (m.look === 4 ? 1 : m.look >= 8 ? 0.8 : [0.1, 0.42, 0.74, 1][m.look]);
const smooth = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };

export function megas(v: View, g: Grid, site: (kind: string) => string | undefined, color: (p: number) => number): Map<number, Mega[]> {
  const out = new Map<number, Mega[]>(), add = (t: number, m: Mega) => { const l = out.get(t); l ? l.push(m) : out.set(t, [m]); };
  for (const w of v.works ?? []) {
    const s = site(w.kind); if (!s) continue;
    const lead = w.tiles.findIndex((t) => t !== null), home = v.cities[w.city]?.tile, all = new Set(w.tiles), modern = (v.players[w.owner]?.era ?? 0) >= 4;
    w.tiles.forEach((t, i) => {
      if (t === null || (s === "network" && v.tiles[t]?.[6] !== 1)) return;
      const aim = s === "sands" ? w.tiles[0] ?? t : home ?? t, d = [0, 1, 2, 3, 4, 5].find((q) => home !== undefined && g.neighbor(home, q) === t) ?? -1;
      add(t, { site: s, look: w.look, color: color(w.owner), modern, i, n: w.tiles.length, dir: s === "ring" ? d : w.dir, lead: i === lead, to: [g.dx(g.x(t), g.x(aim)), g.z(aim) - g.z(t)], joined: d < 0 || home === undefined ? [false, false] : [all.has(g.neighbor(home, (d + 1) % 6)), all.has(g.neighbor(home, (d + 5) % 6))], seed: hash(w.id, 5) * 1000 });
    });
  }
  return out;
}

// ---------- lines through the world ----------
/** The way along a bridge or through a tunnel, measured from the middle of its first tile. */
export interface Deck { a: number; b: number; half: number; y: (u: number) => number }
const HIGH = 0.6;
export function deckLine(site: string, n: number, G: Ground): Deck {
  if (site === "range") {
    const a = -1.02, b = L * (n - 1) + 1.02, y0 = Math.max(0.1, G(-1.2, 0)), y1 = Math.max(0.1, G(L * (n - 1) + 1.2, 0));
    return { a, b, half: 0.17, y: (u) => y0 + (y1 - y0) * smooth((u - a) / (b - a)) };
  }
  const a = -1.62, b = L * (n - 1) + 1.62, y0 = Math.max(0.1, G(a, 0)) + 0.012, y1 = Math.max(0.1, G(b, 0)) + 0.012, r = 0.98;
  return { a, b, half: 0.2, y: (u) => Math.min(y0 + (HIGH - y0) * smooth((u - a) / r), y1 + (HIGH - y1) * smooth((b - u) / r)) };
}
/** Ground that a work digs away: `h` is the land as it was. */
export interface Cut { x: number; z: number; nx: number; nz: number; f: (u: number, v: number, h: number) => number }
export function cutsOf(all: Map<number, Mega[]>, g: Grid): Map<number, Cut[]> {
  const out = new Map<number, Cut[]>(), add = (t: number, c: Cut) => { if (t < 0) return; const l = out.get(t); l ? l.push(c) : out.set(t, [c]); };
  for (const [t, l] of all) for (const m of l) {
    const [nx, nz] = DIR[Math.max(0, m.dir)], x = g.x(t), z = g.z(t);
    if (m.site === "isthmus" && (m.look & 7) > 0) {
      const wet = whole(m), dug = wet || m.look >= 8, floor = dug ? -0.34 : m.look === 1 ? 0.13 : 0.04, k: Cut["f"] = (_u, v, h) => { const q = smooth((Math.abs(v) - 0.2) / 0.1); return Math.min(h, floor + (Math.max(h, 0.2) - floor) * q); };
      add(t, { x, z, nx, nz, f: k });
      // The sea at each mouth is dredged as well.
      if (dug) for (const [end, d] of [[0, (m.dir + 3) % 6], [m.n - 1, m.dir]] as const) if (m.i === end) { const s = d === m.dir ? 1 : -1; add(g.neighbor(t, d), { x, z, nx, nz, f: (u, v, h) => { const q = Math.max(smooth((Math.abs(v) - 0.2) / 0.14), smooth((u * s - 1.4) / 0.5)); return Math.min(h, floor + (h - floor) * q); } }); }
    }
    if (m.site === "range") for (const s of [-1, 1]) if (m.i === (s < 0 ? 0 : m.n - 1)) {
      // A cutting leads up to the mouth, and the slope above it stays steep.
      const f: Cut["f"] = (u, v, h) => { const out2 = u * s, k = smooth((out2 - 0.6) / 0.1) * smooth((0.42 - Math.abs(v)) / 0.18), lip = smooth((out2 - 0.3) / 0.2) * smooth((0.75 - out2) / 0.1) * smooth((0.6 - Math.abs(v)) / 0.25), y = 0.24; return Math.min(Math.max(h, h + (0.86 - h) * lip * (h < 0.86 ? 1 : 0)), 9) * (1 - k) + Math.min(h, y) * k; };
      add(t, { x, z, nx, nz, f }); add(g.neighbor(t, s < 0 ? (m.dir + 3) % 6 : m.dir), { x, z, nx, nz, f });
    }
    if (m.site === "peak") add(t, { x, z, nx: 1, nz: 0, f: (u, v, h) => { const k = smooth((0.62 - Math.abs(u)) / 0.12) * smooth((v - 0.16) / 0.1); return h + (Math.min(h, 0.4) - h) * k; } });
  }
  return out;
}

// ---------- building sites ----------
const STONE = 0xd8cbaf, STONE2 = 0xb2a486, DARK = 0x8c8069, TIMBER = 0x9a7347, LAMP = 0xffd48a, RED = 0xb4452c;
function scaffold(b: Builder, x: number, y: number, z: number, w: number, h: number, d: number) {
  const nx = Math.max(1, Math.round(w / 0.13)), ny = Math.max(1, Math.round(h / 0.12)), r = 0.0038;
  for (const e of [-1, 1]) {
    const Z = z + (e * d) / 2;
    for (let i = 0; i <= nx; i++) { const X = x + (i / nx - 0.5) * w; b.bone(TIMBER, [X, y - 0.04, Z], [X, y + h + 0.05 + hash(i, ny) * 0.04, Z], r, {}, "cyl"); }
    if (b.level) for (let k = 1; k <= ny; k++) { const Y = y + (k / ny) * h; b.bone(0x86633d, [x - w / 2 - 0.02, Y, Z], [x + w / 2 + 0.02, Y, Z], r * 0.9, {}, "cyl"); for (let i = 0; i < nx; i++) if ((i + k) % 2) b.bone(0x7d5b38, [x + (i / nx - 0.5) * w, Y - h / ny, Z], [x + ((i + 1) / nx - 0.5) * w, Y, Z], r * 0.7, {}, "cyl"); }
  }
  for (let k = 1; k <= ny; k++) { const Y = y + (k / ny) * h - 0.004; for (const e of [-1, 1]) b.put("box", mix(0xb08a58, 0x8f6c42, hash(k, 3)), { x, y: Y, z: z + e * (d / 2 - 0.018), sx: w * 1.02, sy: 0.006, sz: 0.034 }); }
}
/** A treadwheel crane, or a lattice one once there is steel, with something heavy on the hook. */
function crane(b: Builder, x: number, y: number, z: number, h: number, yaw: number, modern: boolean) {
  b.at(x, y, z, yaw, 1, () => {
    const c = modern ? 0xd9a02c : 0x8a6238, r = modern ? 0.012 : 0.009, J = h * 0.62;
    if (modern) {
      const n = Math.max(3, Math.round(h / 0.1));
      for (const [p, q] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) b.bone(c, [p * r * 1.6, -0.04, q * r * 1.6], [p * r * 1.6, h, q * r * 1.6], 0.0035, {}, "cyl");
      if (b.level) for (let k = 0; k < n; k++) for (const q of [-1, 1]) { b.bone(c, [-r * 1.6, (k / n) * h, q * r * 1.6], [r * 1.6, ((k + 1) / n) * h, q * r * 1.6], 0.002, {}, "cyl"); b.bone(c, [q * r * 1.6, (k / n) * h, -r * 1.6], [q * r * 1.6, ((k + 1) / n) * h, r * 1.6], 0.002, {}, "cyl"); }
      b.put("box", 0xe9e2cf, { x: 0.03, y: h - 0.04, sx: 0.04, sy: 0.045, sz: 0.036 }); b.bone(c, [-J * 0.4, h + 0.01, 0], [J, h + 0.01, 0], 0.007, {}, "cyl"); b.bone(c, [0, h, 0], [0, h + 0.1, 0], 0.005, {}, "cyl"); for (const e of [J * 0.9, -J * 0.36]) b.bone(0x4a4a4a, [0, h + 0.1, 0], [e, h + 0.015, 0], 0.0018, {}, "cyl"); b.put("box", 0x6a6a68, { x: -J * 0.35, y: h - 0.05, sx: 0.05, sy: 0.05, sz: 0.045 });
    } else {
      b.bone(c, [0, -0.04, 0], [0, h, 0], 0.014, {}, "cyl"); for (const a of [0.6, 2.7, 4.8]) b.bone(c, [Math.cos(a) * 0.09, -0.04, Math.sin(a) * 0.09], [0, h * 0.6, 0], 0.008, {}, "cyl");
      b.bone(c, [-0.05, h * 0.72, 0], [J, h + 0.12, 0], 0.011, {}, "cyl"); b.bone(0xcdb88c, [0, h, 0], [J * 0.9, h + 0.1, 0], 0.0025, {}, "cyl"); b.put("ring", 0x7a5432, { x: -0.06, y: h * 0.3, z: 0.02, sx: 0.15, sy: 0.15, sz: 0.15, rx: Math.PI / 2 });
    }
    const top = modern ? h : h + 0.11, X = modern ? J * 0.8 : J * 0.98, low = h * 0.45;
    b.bone(0x3f3a34, [X, top, 0], [X, low + 0.05, 0], 0.0018, {}, "cyl"); b.put("box", STONE, { x: X, y: low, sx: 0.06, sy: 0.045, sz: 0.05 });
  });
}
/** Cut blocks, timber and tents beside the works. */
function camp(b: Builder, G: Ground, x: number, z: number, seed: number) {
  for (let i = 0; i < 9; i++) { const X = x + ((i % 3) - 1) * 0.07 + hash(i, seed) * 0.012, Z = z + (Math.floor(i / 3) - 1) * 0.062, y = G(X, Z); if (y < 0.03) continue; b.put("box", mix(STONE, STONE2, hash(i, seed, 2)), { x: X, y: y - 0.006 + (i > 6 ? 0.036 : 0), z: Z, sx: 0.056, sy: 0.036, sz: 0.046, ry: (hash(i, seed, 3) - 0.5) * 0.3 }); }
  for (let i = 0; i < 6; i++) { const X = x + 0.2 + (i % 3) * 0.02, y = G(X, z); if (y > 0.03) b.bone(0x9c7446, [X, y + 0.008 + (i > 2 ? 0.018 : 0), z - 0.1], [X, y + 0.008 + (i > 2 ? 0.018 : 0), z + 0.1], 0.009, {}, "cyl"); }
  const y = G(x - 0.22, z + 0.05); if (y > 0.04) b.put("gable", 0xe6dcc2, { x: x - 0.22, y: y - 0.01, z: z + 0.05, sx: 0.15, sy: 0.1, sz: 0.12, ry: hash(seed, 1) * 3 });
}
const lampPost = (b: Builder, x: number, y: number, z: number, h: number, lit: boolean) => { b.bone(0x2f2c2a, [x, y, z], [x, y + h, z], 0.0035, {}, "cyl"); b.put("ball", lit ? LAMP : 0x777269, { x, y: y + h - 0.004, z, s: 0.019, glow: lit ? 1.1 : 0, ao: 1 }); };
function flag(b: Builder, x: number, y: number, z: number, h: number, color: number, yaw = 0) { b.bone(0x5b4a3a, [x, y, z], [x, y + h, z], 0.0045, {}, "cyl"); b.put("ball", 0xe9b44c, { x, y: y + h - 0.004, z, s: 0.016 }); b.at(x, y, z, yaw, 1, () => b.put("box", color, { x: 0.052, y: h - 0.075, sx: 0.1, sy: 0.065, sz: 0.0025, sway: 0.5, ao: 1 })); }
const rubble = (b: Builder, x: number, y: number, z: number, r: number, n: number, seed: number) => { for (let i = 0; i < n; i++) { const a = i * 2.4, q = r * Math.sqrt((i + 0.5) / n), s = 0.03 + hash(i, seed) * 0.05; b.put(i % 3 ? "box" : "rock", mix(STONE2, 0x4d443a, hash(i, seed, 2)), { x: x + Math.cos(a) * q, y: y - 0.012, z: z + Math.sin(a) * q, sx: s, sy: s * 0.7, sz: s * 0.8, ry: a, rz: hash(i, seed, 4) - 0.5 }); } };

// ---------- the great bridge ----------
function strait(b: Builder, m: Mega, G: Ground) {
  const D = deckLine("strait", m.n, G), W = D.half + 0.022, k = built(m), wreck = m.look >= 8, done = whole(m), fine = b.level, a = D.a + 0.5, e = D.b - 0.5, len = e - a, mid = (a + e) / 2;
  // Both halves grow from the shores toward each other.
  const laid = (u: number) => (done ? true : wreck ? Math.abs(u - mid - 0.1 + Math.sin(u * 40) * 0.03) > 0.34 : Math.min(u - D.a, D.b - u) < k * k * (D.b - D.a) * 0.52);
  const road = m.modern ? 0x55565a : 0xa8987a, n = Math.round((D.b - D.a) * [14, 26, 44][fine]);
  const slab = (f: (u: number, y: number, w: number, tilt: number) => void) => { for (let i = 0; i < n; i++) { const u = D.a + ((i + 0.5) / n) * (D.b - D.a), w = (D.b - D.a) / n; if (laid(u)) f(u, D.y(u), w, Math.atan2(D.y(u + w) - D.y(u - w), 2 * w)); } };
  if (m.modern) {
    // Steel: a stiffened deck hung from two great portals.
    const posts = Math.max(2, Math.round((len - 0.6) / 2.2) + 1), P = m.n === 1 ? [a + len * 0.24, e - len * 0.24] : Array.from({ length: posts }, (_, i) => a + 0.42 + (i / (posts - 1)) * (len - 0.84)), up = m.n === 1 ? 0.62 : 0.86, red = RED;
    slab((u, y, w, t) => { b.put("box", road, { x: u, y: y - 0.014, sx: w * 1.06, sy: 0.014, sz: W * 1.9, rz: t, along: u, of: "concrete" }); for (const s of [-1, 1]) { b.put("box", red, { x: u, y: y - 0.052, z: s * W, sx: w * 1.06, sy: 0.007, sz: 0.011, rz: t }); b.put("box", red, { x: u, y: y - 0.005, z: s * W, sx: w * 1.06, sy: 0.007, sz: 0.012, rz: t }); if (fine) b.put("box", 0xcfcfc8, { x: u, y: y + 0.028, z: s * (W + 0.002), sx: w * 1.06, sy: 0.003, sz: 0.004, rz: t }); } });
    let q = 0; slab((u, y, w) => { q++; if (fine && q % 3 === 0) for (const s of [-1, 1]) { b.bone(red, [u - w * 1.5, y - 0.05, s * W], [u, y, s * W], 0.0032, {}, "cyl"); b.bone(red, [u, y, s * W], [u + w * 1.5, y - 0.05, s * W], 0.0032, {}, "cyl"); b.bone(0xcfcfc8, [u, y, s * W], [u, y + 0.03, s * W], 0.002, {}, "cyl"); } if (fine && q % 3 === 1) b.put("box", 0xf2ecd8, { x: u, y: y + 0.0005, sx: w * 1.1, sy: 0.0012, sz: 0.007, ao: 1 }); });
    P.forEach((u, i) => {
      const y = D.y(u), rise = wreck && i === 0 ? 0.35 : done || wreck ? 1 : Math.max(0, (k - 0.1) / 0.64), h = y + up * rise, base = Math.min(-0.3, G(u, 0));
      b.put("box", 0xb9b2a4, { x: u, y: base, sx: 0.2, sy: 0.1 - base, sz: W * 2 + 0.16, ao: 0.6 }); b.put("box", 0xcbc4b4, { x: u, y: 0.09, sx: 0.23, sy: 0.022, sz: W * 2 + 0.19 });
      if (rise > 0) for (const s of [-1, 1]) { const z = s * (W + 0.022); for (let j = 0; j < 4; j++) { const y0 = 0.1 + ((h - 0.1) * j) / 4, w = 0.074 - j * 0.009; b.put("box", mix(red, 0xd0603a, j * 0.2), { x: u, y: y0, z, sx: w, sy: (h - 0.1) / 4 + 0.001, sz: w * 0.8 }); if (fine) b.put("box", mix(red, 0x000000, 0.18), { x: u, y: y0 + (h - 0.1) / 4 - 0.008, z, sx: w + 0.01, sy: 0.009, sz: w * 0.8 + 0.01 }); } }
      if (rise > 0.6) { for (const f of [0.34, 0.62, 0.9]) { const Y = y + up * f; b.put("box", red, { x: u, y: Y, sx: 0.034, sy: 0.034, sz: W * 2 }); if (fine) for (const s of [-1, 1]) b.bone(red, [u, Y - up * 0.24, s * W], [u, Y, -s * W], 0.007, {}, "cyl"); } for (const s of [-1, 1]) b.put("ball", done ? 0xff4a3a : 0x553028, { x: u, y: h, z: s * (W + 0.022), s: 0.022, glow: done ? 1.6 : 0, ao: 1 }); }
      if (!done && !wreck) crane(b, u + 0.17, 0.1, 0, Math.max(0.5, h * 0.9), i, true);
    });
    if (done) for (const s of [-1, 1]) {
      const z = s * (W + 0.022), stops: [number, number][] = [[D.a + 0.12, D.y(D.a + 0.12)], ...P.map((u): [number, number] => [u, D.y(u) + up]), [D.b - 0.12, D.y(D.b - 0.12)]];
      for (const [u, y] of [stops[0], stops[stops.length - 1]]) b.put("box", 0xb9b2a4, { x: u, y: y - 0.12, z, sx: 0.15, sy: 0.2, sz: 0.075 });
      for (let j = 0; j + 1 < stops.length; j++) {
        const [u0, y0] = stops[j], [u1, y1] = stops[j + 1], inner = j > 0 && j + 2 < stops.length, N = fine ? 18 : 8, at = (t: number): V3 => { const u = u0 + (u1 - u0) * t, sag = inner ? Math.min(y0, y1) - D.y((u0 + u1) / 2) - 0.07 : (y1 > y0 ? y1 - y0 : y0 - y1) * 0.16; return [u, y0 + (y1 - y0) * t - 4 * sag * t * (1 - t), z]; };
        for (let i = 0; i < N; i++) { const p = at(i / N), r = at((i + 1) / N); b.bone(red, p, r, 0.0062, {}, "cyl"); if (i && p[1] - D.y(p[0]) > 0.03) b.bone(0x8f4a38, p, [p[0], D.y(p[0]), z], 0.0018, {}, "cyl"); }
      }
    }
    if (fine) for (let u = a, i = 0; u < e; u += 0.2, i++) if (laid(u)) for (const s of [-1, 1]) lampPost(b, u, D.y(u), s * (W - 0.018), 0.085, done);
  } else {
    // Stone: high round arches on cutwater piers.
    const spans = Math.max(2, Math.round(len / 0.62)), w = len / spans, pier = 0.115;
    for (let i = 0; i <= spans; i++) {
      const u = a + i * w, base = Math.min(-0.25, G(u, 0)), top = D.y(u), h = done || wreck ? top : base + (top - base) * Math.min(1, 0.2 + k * 1.1);
      b.put("box", STONE2, { x: u, y: base, sx: pier, sy: h - base, sz: W * 2 - 0.02, ao: 0.6 });
      for (const s of [-1, 1]) { b.put("box", mix(STONE, STONE2, 0.4), { x: u, y: base, z: s * (W - 0.012), sx: pier * 0.76, sy: Math.min(h, 0.27) - base, sz: pier * 0.76, ry: Math.PI / 4 }); if (h > 0.27) b.put("pyramid", STONE, { x: u, y: 0.27, z: s * (W - 0.012), sx: pier * 0.92, sy: 0.07, sz: pier * 0.92, ry: Math.PI / 4 }); }
      if (fine) for (const y of [0.04, 0.13]) if (h > y) b.put("box", mix(DARK, 0x55604a, y < 0.1 ? 0.6 : 0), { x: u, y, sx: pier + 0.008, sy: 0.014, sz: W * 2 - 0.01 });
      if (!done && !wreck && i % 2 === 0) { scaffold(b, u, Math.max(0, base), 0, 0.2, Math.max(0.18, h + 0.06), W * 2 + 0.16); if (fine) for (let q = 0; q < 14; q++) { const t = (q / 14) * 6.283; b.bone(0x6e5030, [u + Math.cos(t) * 0.17, -0.3, Math.sin(t) * (W + 0.12)], [u + Math.cos(t) * 0.17, 0.045 + hash(q, i) * 0.02, Math.sin(t) * (W + 0.12)], 0.011, {}, "cyl"); } }
    }
    slab((u, y, dw, t) => {
      const inside = u > a && u < e, f = inside ? ((u - a) % w) / w - 0.5 : 1, r = (w - pier) / 2, d = f * w, spring = Math.max(0.08, y - 0.07 - r * 1.05), low = !inside ? Math.max(-0.05, G(u, 0)) - 0.06 : Math.abs(d) < r ? spring + Math.sqrt(1 - (d / r) ** 2) * Math.min(r * 1.05, y - 0.07 - spring) : 0.05;
      b.put("box", mix(STONE, STONE2, hash(Math.round(u * 90), 3) * 0.7), { x: u, y: low, sx: dw * 1.02, sy: Math.max(0.01, y - low - 0.004), sz: W * 2 - 0.012, ao: 0.78, along: u, of: "ashlar" });
      b.put("box", road, { x: u, y: y - 0.006, sx: dw * 1.05, sy: 0.007, sz: W * 1.84, rz: t, ao: 1, along: u, of: "ashlar" });
      for (const s of [-1, 1]) { b.put("box", mix(STONE, 0xffffff, 0.12), { x: u, y: y - 0.02, z: s * W, sx: dw * 1.05, sy: 0.014, sz: 0.034, rz: t, along: u }); b.put("box", mix(STONE, 0xffffff, 0.04 + hash(Math.round(u * 70), 9) * 0.1), { x: u, y: y - 0.008, z: s * W, sx: dw * 1.05, sy: 0.05, sz: 0.018, rz: t, along: u }); }
    });
    if (fine) for (let i = 0; i < spans; i++) { const c = a + (i + 0.5) * w, r = (w - pier) / 2; if (!laid(c - r * 0.9) || !laid(c + r * 0.9)) continue; const y = D.y(c), spring = Math.max(0.08, y - 0.07 - r * 1.05), rise = Math.min(r * 1.05, y - 0.07 - spring), N = 15; for (let q = 0; q < N; q++) { const t = Math.PI * ((q + 0.5) / N); for (const s of [-1, 1]) b.put("box", q === N >> 1 ? 0xf0e4c8 : mix(STONE, 0xf0e6cf, (q % 2) * 0.55), { x: c + Math.cos(t) * r, y: spring + Math.sin(t) * rise - 0.002, z: s * (W - 0.004), sx: (r * Math.PI) / N * 0.94, sy: 0.038, sz: 0.012, rz: t - Math.PI / 2, ao: 0.95 }); } }
    // Gate towers at both landings, and stone kings at the crown.
    for (const [u, s] of [[a - 0.04, 1], [e + 0.04, -1]] as const) { const y = D.y(u), h = 0.46 * (done ? 1 : wreck ? 0.6 : k); if (h > 0.08) for (const q of [-1, 1]) tower(b, u, Math.max(-0.1, y - 0.5), q * (W + 0.065), 0.066, 0.5 + h, STONE, done ? m.color : null); if (done) { b.put("box", STONE, { x: u, y: y + 0.27, sx: 0.075, sy: 0.11, sz: W * 2 + 0.04 }); for (let q = -2; q <= 2; q++) b.put("box", STONE, { x: u, y: y + 0.38, z: q * 0.09, sx: 0.08, sy: 0.034, sz: 0.045 }); b.put("box", m.color, { x: u - s * 0.042, y: y + 0.17, sx: 0.004, sy: 0.15, sz: 0.09, sway: 0.1, ao: 1 }); } }
    if (done) for (let u = a + w, i = 0; u < e - w * 0.5; u += w, i++) for (const s of [-1, 1]) { const y = D.y(u); b.put("box", STONE, { x: u, y, z: s * (W + 0.004), sx: 0.05, sy: 0.075, sz: 0.044 }); if (i % 2) { b.tube(0xe5dac0, [[u, y + 0.07, s * (W + 0.004), 0.02, 0.022], [u, y + 0.12, s * (W + 0.004), 0.016, 0.019], [u, y + 0.165, s * (W + 0.004), 0.018, 0.024], [u, y + 0.182, s * (W + 0.004), 0.008, 0.01]], { side: [0, 0, 1], flat: true }); b.put("ball", 0xe5dac0, { x: u, y: y + 0.182, z: s * (W + 0.004), s: 0.026 }); } else { b.put("ball", LAMP, { x: u, y: y + 0.08, z: s * (W + 0.004), s: 0.034, glow: 1.1, ao: 1 }); b.put("pyramid", 0x4b4038, { x: u, y: y + 0.112, z: s * (W + 0.004), sx: 0.04, sy: 0.022, sz: 0.04 }); } }
    if (!done && !wreck) { crane(b, a + w, Math.max(0.1, D.y(a + w) * k), 0, 0.5, 0.6, false); crane(b, e - w, Math.max(0.1, D.y(e - w) * k), 0, 0.5, 2.6, false); }
  }
  if (wreck) for (const u of [mid - 0.3, mid + 0.35]) rubble(b, u, 0.0, 0, 0.22, 12, m.seed + u);
  if (!done && !wreck) { camp(b, G, D.a + 0.1, 0.45, m.seed); camp(b, G, D.b - 0.1, -0.45, m.seed + 1); }
}

// ---------- the tunnel ----------
function range(b: Builder, m: Mega, G: Ground) {
  const D = deckLine("range", m.n, G), k = built(m), done = whole(m), wreck = m.look >= 8, far = L * (m.n - 1);
  for (const s of [-1, 1]) {
    const u = s < 0 ? 0 : far, X = 0.67, y = D.y(u + s * X), F = (q: number, z: number) => G(u + s * q, z * s);
    b.at(u, 0, 0, s < 0 ? Math.PI : 0, 1, () => {
      const R = 0.2, H = 0.17, N = b.level ? 17 : 9, face = X + 0.03;
      // The dark behind the arch, with a line of lamps running into it.
      b.put("box", 0x0b0a0c, { x: X - 0.24, y: y - 0.02, sx: 0.5, sy: H + 0.05, sz: R * 2 - 0.004, ao: 1 }); b.put("cyl", 0x0b0a0c, { x: X + 0.01, y: y + H, sx: R * 2 - 0.004, sy: 0.5, sz: R * 2 - 0.004, rz: Math.PI / 2, ao: 1 });
      if (done && b.level) for (const z of [-1, 1]) for (let i = 0; i < 3; i++) b.put("ball", LAMP, { x: face - 0.012 + i * 0.001, y: y + H * (0.98 - i * 0.2), z: z * (R - 0.03 - i * 0.045), s: 0.02 - i * 0.004, glow: 1.4, ao: 1 });
      if (k < 0.3) { scaffold(b, X + 0.08, y, 0, 0.13, 0.4, 0.56); camp(b, F, 1.12, 0.5, m.seed + s); crane(b, 1.0, y, -0.38, 0.5, 2.6, true); return; }
      const w = 0.66, h = 0.56 * (done || wreck ? 1 : 0.5 + k * 0.5);
      for (let i = 0; i < 11; i++) { const z0 = (i / 10 - 0.5) * w * 1.55, az = Math.abs(z0), step = az > w / 2 ? h * (1 - (az - w / 2) / 0.34) : h, low = az < R - 0.02 ? y + H + Math.sqrt(Math.max(0, R * R - z0 * z0)) : Math.min(y, F(X, z0)) - 0.1; if (step > 0.05 && y + step > low) for (let c = 0; c < 6; c++) { const y0 = low + ((y + step - low) * c) / 6; b.put("box", mix(0xa89c86, 0xcabfa6, hash(i, c, s + 4)), { x: X, y: y0, z: z0, sx: 0.13 + hash(i, c) * 0.006, sy: (y + step - low) / 6 - 0.0025, sz: (w * 1.55) / 10 - 0.002, ao: 0.9 }); } }
      for (let i = 0; i < N; i++) { const t = (Math.PI * (i + 0.5)) / N; if (wreck && hash(i, 7) < 0.35) continue; b.put("box", i === N >> 1 ? 0xf2e7cc : mix(0xd9cdb1, 0xb9ab8c, i % 2), { x: face + 0.026, y: y + H + Math.sin(t) * (R + 0.005) - 0.002, z: Math.cos(t) * (R + 0.005), sx: 0.05, sy: 0.062, sz: ((Math.PI * R) / N) * 1.1, rx: Math.PI / 2 - t, ao: 1 }); }
      for (const z of [-1, 1]) for (let c = 0; c < 4; c++) b.put("box", mix(0xd9cdb1, 0xb9ab8c, c % 2), { x: face + 0.026, y: y + (c * H) / 4 - 0.004, z: z * (R + 0.034), sx: 0.05, sy: H / 4 - 0.003, sz: 0.064 });
      if (done || wreck) {
        b.put("box", 0xe3d8bd, { x: X + 0.014, y: y + h - 0.004, sx: 0.18, sy: 0.03, sz: w + 0.06 }); b.put("box", 0xcfc3a6, { x: X + 0.01, y: y + h + 0.025, sx: 0.13, sy: 0.05, sz: w * 0.62 }); b.put("box", 0x3a3f44, { x: X + 0.079, y: y + h + 0.032, sx: 0.006, sy: 0.034, sz: w * 0.42 });
        for (const z of [-1, 1]) { b.put("box", 0xd9cdb1, { x: X + 0.022, y: y - 0.05, z: z * (w / 2 - 0.035), sx: 0.17, sy: h + 0.12, sz: 0.09 }); b.put("pyramid", 0xe9dfc6, { x: X + 0.022, y: y + h + 0.068, z: z * (w / 2 - 0.035), sx: 0.19, sy: 0.05, sz: 0.11 }); if (done) flag(b, X + 0.022, y + h + 0.1, z * (w / 2 - 0.035), 0.2, m.color, z * 0.4); }
      } else { scaffold(b, X + 0.13, y, 0, 0.08, h, w * 1.05); crane(b, 1.02, y, -0.4, 0.62, 2.7, true); camp(b, F, 1.14, 0.5, m.seed + s); }
      // Walls hold back the cutting; the road runs out between them.
      for (const z of [-1, 1]) for (let i = 0; i < 7; i++) { const x = X + 0.1 + i * 0.055, hh = 0.25 * (1 - i / 8); b.put("box", mix(0xa89c86, 0xc3b79d, hash(i, z + 2)), { x, y: y - 0.06, z: z * (0.255 + i * 0.012), sx: 0.054, sy: 0.06 + hh, sz: 0.04 }); if (b.level) b.put("box", 0xdcd0b4, { x, y: y + hh, z: z * (0.255 + i * 0.012), sx: 0.058, sy: 0.012, sz: 0.054 }); }
      for (let i = 0; i < 9; i++) { const x = X - 0.02 + i * 0.06; b.put("box", 0x5b5a58, { x, y: Math.max(D.y(u + s * x), Math.min(F(x, 0), y + 0.05)) - 0.006, sx: 0.062, sy: 0.011, sz: 0.27, ao: 1 }); if (i % 2) b.put("box", 0xf2ecd8, { x, y: Math.max(D.y(u + s * x), Math.min(F(x, 0), y + 0.05)) + 0.0052, sx: 0.036, sy: 0.001, sz: 0.007, ao: 1 }); }
      if (done) for (const z of [-1, 1]) lampPost(b, X + 0.24, y, z * 0.2, 0.17, true);
      if (wreck) rubble(b, X + 0.12, y + 0.01, 0, 0.2, 16, m.seed + s);
    });
  }
}

// ---------- the canal ----------
function isthmus(b: Builder, m: Mega, G: Ground) {
  const k = built(m), done = whole(m), wreck = m.look >= 8, a = -0.82, e = L * (m.n - 1) + 0.82, W = 0.225, n = Math.round((e - a) * [10, 16, 26][b.level]), top = (u: number, s: number) => Math.max(0.14, G(u, s * 0.36));
  if (k < 0.3) { for (let u = a + 0.1; u < e; u += 0.24) for (const s of [-1, 1]) { const y = G(u, s * W); b.bone(0xc9a56a, [u, y - 0.02, s * W], [u, y + 0.09, s * W], 0.005, {}, "cyl"); b.put("box", 0xd8432e, { x: u + 0.018, y: y + 0.066, z: s * W, sx: 0.034, sy: 0.022, sz: 0.002, sway: 0.5 }); } camp(b, G, 0.1, 0.5, m.seed); camp(b, G, e - 0.6, -0.5, m.seed + 3); crane(b, 0.2, G(0.2, -0.36), -0.36, 0.5, 1.2, m.modern); return; }
  if (done || wreck || k > 0.6) for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
    const u = a + ((i + 0.5) / n) * (e - a), y = top(u, s), w = (e - a) / n; if (wreck && hash(i, s + 3) < 0.22) continue; if (!done && !wreck && hash(i, s + 5) > 0.75) continue;
    for (let c = 0; c < 3; c++) b.put("box", mix(0xb7ab92, 0x978b72, hash(i, c, s + 2)), { x: u, y: -0.36 + ((y + 0.36) * c) / 3, z: s * W, sx: w - 0.002, sy: (y + 0.36) / 3 - 0.002, sz: 0.06 });
    b.put("box", 0xe0d6bd, { x: u, y: y - 0.002, z: s * (W + 0.012), sx: w * 1.01, sy: 0.016, sz: 0.1 });
    if (done && b.level && i % 4 === 1) { b.put("cyl", 0x3b3a3c, { x: u, y: y + 0.012, z: s * (W - 0.012), sx: 0.016, sy: 0.024, sz: 0.016 }); b.put("cyl", 0x3b3a3c, { x: u, y: y + 0.032, z: s * (W - 0.012), sx: 0.024, sy: 0.007, sz: 0.024 }); }
    if (done && i % 7 === 3) { lampPost(b, u, y, s * (W + 0.05), 0.14, true); b.plant("cypress", u + 0.12, G(u + 0.12, s * 0.44) - 0.01, s * 0.44, hash(i, 2) * 6, 0.55, tint(FIR, 0x4c7a4a)); }
  }
  if (done) {
    // A pair of gates in every stretch, open to let the traffic through, and the keeper's house.
    for (let t = 0; t < m.n; t++) { const u = t * L; for (const s of [-1, 1]) { const y = top(u, s); for (const x of [-0.1, 0.1]) { b.put("box", 0xcbbfa4, { x: u + x, y: -0.2, z: s * (W - 0.012), sx: 0.06, sy: y + 0.31, sz: 0.09 }); } b.put("box", 0x2f3f3a, { x: u, y: -0.16, z: s * (W - 0.035), sx: 0.15, sy: y + 0.24, sz: 0.016 }); for (let q = 0; q < 4; q++) b.put("box", 0x54685f, { x: u, y: -0.02 + q * 0.055, z: s * (W - 0.045), sx: 0.15, sy: 0.009, sz: 0.012 }); b.bone(0xf0ead8, [u - 0.02, y + 0.09, s * (W + 0.02)], [u + 0.02, y + 0.1, s * (W + 0.24)], 0.011, {}, "cyl"); }
      const z = 0.5, y = G(u, z); b.at(u, y - 0.03, z, 0, 1, () => { b.put("box", 0xeee3ca, { sx: 0.2, sy: 0.17, sz: 0.13 }); b.put("hip", 0x9b4a34, { y: 0.165, sx: 0.25, sy: 0.09, sz: 0.18 }); for (const x of [-0.055, 0.055]) b.put("box", LAMP, { x, y: 0.07, z: -0.067, sx: 0.034, sy: 0.05, sz: 0.004, glow: 0.8, ao: 1 }); b.put("box", 0x4a3524, { y: 0.03, z: -0.067, sx: 0.034, sy: 0.085, sz: 0.004 }); }); flag(b, u + 0.17, y - 0.02, z - 0.02, 0.36, m.color); }
  } else if (!wreck) { for (let u = a + 0.3; u < e; u += 0.62) { crane(b, u, top(u, 1), 0.36, 0.52, 1.9, m.modern); for (let q = 0; q < 3; q++) b.put("rock", mix(0x8a6b48, 0x6e5438, hash(q, u)), { x: u + 0.18 + q * 0.09, y: G(u + 0.2, -0.46) - 0.05, z: -0.46 + (q % 2) * 0.06, sx: 0.2, sy: 0.13, sz: 0.17, ry: q }); } camp(b, G, 0.05, 0.6, m.seed); }
}

// ---------- the ring of bastions ----------
/** Across a tile that looks outward along +x: from one shared corner over the gate to the other. */
const STAR: [number, number][] = [[-0.087, -0.95], [0.6, 0], [-0.087, 0.95]];
function ring(b: Builder, m: Mega, G: Ground) {
  const k = built(m), done = whole(m), wreck = m.look >= 8, tall = 0.27 * (done || wreck ? 1 : Math.max(0.12, k)), wall = m.modern ? 0xb8b1a2 : 0xcabd9f, top = m.modern ? 0x9a9488 : 0xb3a582;
  const seg = (p: [number, number], q: [number, number]) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.round(len / [0.12, 0.07, 0.045][b.level]), yaw = -Math.atan2(q[1] - p[1], q[0] - p[0]), side = Math.sign(q[1] - p[1]);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t, y = G(x, z), w = len / n; if (y < 0.02 || (wreck && Math.abs(t - 0.5) < 0.2 + hash(i, 4) * 0.08)) continue;
      b.at(x, y, z, yaw, 1, () => {
        const o = -side; // which way the enemy stands
        b.put("box", 0x6d7c46, { y: -0.09, z: -o * 0.085, sx: w * 1.03, sy: 0.09 + tall * 0.62, sz: 0.13, ao: 0.8, along: t * len, of: "thatch" });
        for (let c = 0; c < 4; c++) b.put("box", mix(wall, DARK, 0.08 + hash(i >> 2, c, m.i) * 0.14), { y: -0.09 + ((tall + 0.09) * c) / 4, z: o * (0.028 - c * 0.007), sx: w * 1.01, sy: (tall + 0.09) / 4 - 0.0015, sz: 0.09, ao: 0.92, along: t * len, of: "ashlar" });
        if (done || wreck) { b.put("box", mix(top, 0xffffff, 0.15), { y: tall - 0.012, z: o * 0.012, sx: w * 1.02, sy: 0.014, sz: 0.125, along: t * len }); if (i % 2 || !b.level) b.put("box", wall, { y: tall, z: o * 0.05, sx: w * (b.level ? 1.02 : 0.7), sy: 0.044, sz: 0.026 }); }
        if (done && b.level && i % 9 === 4) { b.put("cyl", 0x2c2b2e, { y: tall + 0.022, z: o * 0.05, sx: 0.022, sy: 0.085, sz: 0.022, rx: (o * Math.PI) / 2 }); b.put("box", 0x6b4a2c, { y: tall, z: 0, sx: 0.026, sy: 0.02, sz: 0.05 }); }
      });
    }
  };
  const mid = (p: [number, number], q: [number, number], t: number): [number, number] => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  seg(STAR[0], STAR[1]); seg(STAR[1], STAR[2]);
  const bastion = ([x, z]: [number, number], r: number, h: number, cap: boolean) => { const y = G(x, z); if (y < 0.02) return; const H = h * (done ? 1 : wreck ? 0.55 : Math.max(0.15, k)); if (m.modern) { b.put("hip", wall, { x, y: y - 0.1, z, sx: r * 3.1, sy: 0.12 + H, sz: r * 3.1 }); b.put("cyl", wall, { x, y: y - 0.05, z, sx: r * 2.1, sy: H + 0.05, sz: r * 2.1 }); b.put("dome", top, { x, y: y + H - 0.002, z, sx: r * 2.1, sy: r * 0.8, sz: r * 2.1 }); b.put("box", 0x1b1a1c, { x, y: y + H - 0.036, z, sx: r * 2.14, sy: 0.016, sz: r * 1.2 }); } else tower(b, x, y - 0.06, z, r, H + 0.06, wall, cap && done ? m.color : null); };
  bastion(STAR[0], 0.1, 0.4, true); if (!m.joined[0] && !m.joined[1]) bastion(STAR[2], 0.1, 0.4, true); else bastion(STAR[2], 0.1, 0.4, true);
  for (const s of [0, 1]) bastion(mid(STAR[s], STAR[s + 1], 0.5), 0.056, 0.33, false);
  // The gate, with its banner over the road.
  { const [x, z] = STAR[1], y = G(x, z); if (y > 0.02) { for (const s of [-1, 1]) bastion([x - 0.01, z + s * 0.1], 0.068, 0.44, true); if (done) { b.put("box", wall, { x, y: y + 0.17, z, sx: 0.1, sy: 0.2, sz: 0.13 }); b.put("box", 0x17130f, { x, y: y - 0.01, z, sx: 0.094, sy: 0.18, sz: 0.085, ao: 1 }); for (const e of [-1, 1]) b.put("box", m.color, { x: x + e * 0.053, y: y + 0.2, z, sx: 0.004, sy: 0.14, sz: 0.07, sway: 0.08, ao: 1 }); for (const s of [-1, 1]) b.put("ball", LAMP, { x: x + 0.06, y: y + 0.13, z: s * 0.06, s: 0.022, glow: 1.2, ao: 1 }); } } }
  if (!done && !wreck) { const p = mid(STAR[0], STAR[1], 0.3), q = mid(STAR[1], STAR[2], 0.7); for (const c of [p, q]) scaffold(b, c[0] + 0.1, Math.max(0, G(c[0] + 0.1, c[1])), c[1], 0.16, 0.12 + tall, 0.2); crane(b, 0.3, G(0.3, 0.05), 0.05, 0.5, m.seed, m.modern); camp(b, G, 0.0, -0.25, m.seed + m.i); }
  if (wreck) for (const s of [0, 1]) { const p = mid(STAR[s], STAR[s + 1], 0.5); rubble(b, p[0], G(p[0], p[1]), p[1], 0.17, 14, m.seed + s); }
}
const toLine = (x: number, z: number, p: [number, number], q: [number, number]) => { const dx = q[0] - p[0], dz = q[1] - p[1], t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / (dx * dx + dz * dz))); return Math.hypot(x - p[0] - dx * t, z - p[1] - dz * t); };

// ---------- the king in the mountain ----------
function peak(b: Builder, m: Mega, G: Ground) {
  const k = built(m), done = whole(m), wreck = m.look >= 8, y = Math.max(0.1, Math.min(0.42, G(0, 0.6))), S = mix(0xcbbd9e, 0xa9a08e, hash(m.seed, 2)), S2 = mix(S, 0x5a5146, 0.3), gold = 0xf0b83a;
  b.at(0, y, 0.36, 0, 1.08, () => {
    // A terrace, steps, and the frame cut into the rock.
    b.put("box", S2, { y: -0.3, z: 0.02, sx: 1.06, sy: 0.33, sz: 0.56 }); for (let i = 0; i < 5; i++) b.put("box", mix(S, 0xffffff, 0.06 * (i % 2)), { y: -0.3, z: 0.31 + i * 0.032, sx: 0.44 - i * 0.012, sy: 0.32 - i * 0.034, sz: 0.036 });
    for (const s of [-1, 1]) for (let c = 0; c < 8; c++) if (c / 8 < k * 1.15) b.put("box", mix(S, S2, hash(c, s + 2) * 0.5), { x: s * 0.44, y: 0.03 + c * 0.13, z: -0.1, sx: 0.13 - c * 0.002, sy: 0.128, sz: 0.24 });
    if (k > 0.7) { b.put("box", S, { y: 1.07, z: -0.1, sx: 1.04, sy: 0.1, sz: 0.27 }); b.put("box", mix(S, 0xffffff, 0.12), { y: 1.165, z: -0.09, sx: 1.12, sy: 0.035, sz: 0.32 }); if (done) { b.put("cyl", gold, { y: 1.125, z: 0.045, sx: 0.13, sy: 0.02, sz: 0.13, rx: Math.PI / 2, glow: 0.14 }); for (const s of [-1, 1]) for (let i = 0; i < 5; i++) b.put("box", gold, { x: s * (0.1 + i * 0.045), y: 1.105 + i * 0.004, z: 0.042, sx: 0.05, sy: 0.016 + (4 - i) * 0.004, sz: 0.012, rz: s * 0.12, glow: 0.08 }); } }
    b.put("box", mix(S2, 0x3a332c, 0.35), { y: 0.03, z: -0.19, sx: 0.78, sy: 1.05 * Math.min(1, k * 1.2), sz: 0.05 });
    if (k < 0.3) { b.put("rock", S2, { y: -0.02, sx: 0.55, sy: 0.6, sz: 0.4 }); scaffold(b, 0, 0.02, 0.16, 0.8, 0.55, 0.2); crane(b, 0.46, 0.02, 0.16, 0.8, 2.6, m.modern); return; }
    // The king himself, seated, hands on his knees.
    b.of = "carved";
    b.put("box", S, { y: 0.03, z: -0.06, sx: 0.47, sy: 0.33, sz: 0.24 }); b.put("box", S2, { y: 0.03, z: 0.17, sx: 0.44, sy: 0.04, sz: 0.2 }); for (const s of [-1, 1]) b.put("box", S2, { x: s * 0.24, y: 0.03, z: 0.02, sx: 0.035, sy: 0.38, sz: 0.36 });
    const o = { ao: 0.72, flat: true } as const, skin = mix(S, 0xffffff, 0.1);
    for (const s of [-1, 1]) {
      const x = s * 0.1;
      b.tube(skin, [[x, 0.065, 0.165, 0.052, 0.05], [x, 0.17, 0.16, 0.056, 0.058], [x, 0.27, 0.16, 0.06, 0.062], [x, 0.36, 0.15, 0.054, 0.066]], { ...o, side: [1, 0, 0] });
      b.put("ball", skin, { x, y: 0.055, z: 0.225, sx: 0.09, sy: 0.055, sz: 0.15 }); b.tube(skin, [[x, 0.355, 0.2, 0.05, 0.062], [x, 0.36, 0.08, 0.062, 0.072], [x * 0.9, 0.37, -0.05, 0.075, 0.085]], { ...o, side: [1, 0, 0] });
      if (b.level) for (let i = 0; i < 4; i++) b.put("box", mix(skin, S2, 0.4), { x: x + (i - 1.5) * 0.03, y: 0.36, z: 0.155, sx: 0.006, sy: 0.035, sz: 0.19 });
    }
    b.put("box", mix(gold, S, done ? 0 : 1), { y: 0.3, z: 0.222, sx: 0.1, sy: 0.09, sz: 0.012 });
    if (k > 0.7) {
      b.tube(skin, [[0, 0.37, -0.05, 0.095, 0.15], [0, 0.48, -0.055, 0.082, 0.135], [0, 0.6, -0.055, 0.1, 0.175], [0, 0.68, -0.06, 0.082, 0.19], [0, 0.735, -0.06, 0.05, 0.09]], { ...o, side: [1, 0, 0] });
      for (const s of [-1, 1]) { b.tube(skin, [[s * 0.195, 0.67, -0.055, 0.056, 0.052], [s * 0.225, 0.56, -0.04, 0.05, 0.05], [s * 0.215, 0.45, 0.01, 0.043, 0.043]], { side: [0, 0, 1] }); b.tube(skin, [[s * 0.215, 0.45, 0.0, 0.043, 0.04], [s * 0.16, 0.425, 0.1, 0.036, 0.036], [s * 0.115, 0.418, 0.17, 0.028, 0.032]], { side: [1, 0, 0] }); b.put("ball", skin, { x: s * 0.108, y: 0.392, z: 0.19, sx: 0.06, sy: 0.034, sz: 0.075 }); }
      if (b.level) for (let i = 0; i < 13; i++) { const a = (i / 12 - 0.5) * 2.4; b.put("box", mix(done ? (i % 2 ? gold : 0x3f8fb0) : S2, S, done ? 0.1 : 0.4), { x: Math.sin(a) * 0.135, y: 0.665 - Math.cos(a) * 0.055, z: 0.04 + Math.cos(a) * 0.012, sx: 0.022, sy: 0.05, sz: 0.012, rz: a * 0.8 }); }
    }
    if (done || (wreck && k > 0.75)) {
      if (!wreck) {
        b.tube(skin, [[0, 0.735, -0.05, 0.052, 0.055], [0, 0.79, -0.045, 0.078, 0.071], [0, 0.86, -0.05, 0.09, 0.08], [0, 0.93, -0.06, 0.07, 0.066]], { side: [1, 0, 0] });
        // Headdress, beard, features.
        for (const s of [-1, 1]) { b.tube(S, [[s * 0.075, 0.93, -0.06, 0.05, 0.03], [s * 0.105, 0.83, -0.06, 0.05, 0.032], [s * 0.115, 0.72, -0.02, 0.035, 0.042], [s * 0.105, 0.62, 0.035, 0.014, 0.036]], { side: [1, 0, 0], flat: true }); b.put("ball", 0x2a2521, { x: s * 0.032, y: 0.855, z: 0.034, sx: 0.028, sy: 0.011, sz: 0.012, of: "none" }); b.put("box", S2, { x: s * 0.032, y: 0.876, z: 0.03, sx: 0.038, sy: 0.007, sz: 0.012 }); }
        b.put("taper", skin, { y: 0.826, z: 0.035, sx: 0.022, sy: 0.042, sz: 0.032 }); b.put("box", S2, { y: 0.803, z: 0.029, sx: 0.038, sy: 0.007, sz: 0.012 }); b.put("taper", mix(gold, S, 0.35), { y: 0.67, z: 0.032, sx: 0.045, sy: 0.115, sz: 0.036 });
        b.of = "metal"; b.put("cyl", gold, { y: 0.925, z: -0.055, sx: 0.185, sy: 0.035, sz: 0.185, glow: 0.1 }); for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.283 + 1.571; b.put("cone", gold, { x: Math.cos(a) * 0.082, y: 0.955, z: -0.055 + Math.sin(a) * 0.082, sx: 0.04, sy: 0.085 + (i ? 0 : 0.04), sz: 0.02, ry: -a + 1.571, glow: 0.1 }); } b.put("ball", 0xd8322c, { y: 0.942, z: 0.036, s: 0.026, glow: 0.4, of: "none" });
      } else rubble(b, 0.05, 0.05, 0.33, 0.2, 14, m.seed);
    }
    b.of = null;
    if (done) for (const s of [-1, 1]) { b.put("flare", 0x4a3a2c, { x: s * 0.4, y: 0.03, z: 0.2, sx: 0.09, sy: 0.13, sz: 0.09 }); b.tube(0xffa03c, [[s * 0.4, 0.15, 0.2, 0.028, 0.028, 0xff5a1a], [s * 0.4, 0.2, 0.2, 0.02, 0.02], [s * 0.4, 0.26, 0.2, 0.003, 0.003, 0xffe08a]], { side: [1, 0, 0], glow: 1.3, sway: 1.4, ao: 1 }); }
    else if (!wreck) { scaffold(b, 0, 0.03, 0.12, 0.76, k > 0.7 ? 1.02 : 0.62, 0.34); crane(b, 0.5, 0.03, 0.12, 1.15, 2.7, m.modern); camp(b, () => 0.03, -0.3, 0.3, m.seed); }
  });
}

// ---------- the grand haven ----------
function haven(b: Builder, m: Mega, G: Ground) {
  const k = built(m), done = whole(m), wreck = m.look >= 8, a = Math.atan2(-m.to[1], -m.to[0]);
  b.at(0, 0, 0, -a, 1, () => {
    const c = Math.cos(a), s = Math.sin(a), F: Ground = (u, v) => G(u * c - v * s, v * c + u * s), arm = (from: number, to: number, share: number) => {
      const n = Math.round(Math.abs(to - from) / [0.12, 0.075, 0.05][b.level]);
      for (let i = 0; i < n * share; i++) { const t = from + ((to - from) * (i + 0.5)) / n, R = 0.77, x = Math.cos(t) * R, z = Math.sin(t) * R; if (wreck && hash(i, 2) < 0.18) continue; b.put("box", mix(0xcabfa6, 0xa99d83, 0.3 + hash(i >> 2, 1) * 0.3), { x, y: -0.4, z, sx: 0.12, sy: 0.485, sz: (R * Math.abs(to - from)) / n + 0.003, ry: -t, of: "ashlar", along: t * R }); b.put("box", 0xe3d9c0, { x: Math.cos(t) * (R + 0.047), y: 0.07, z: Math.sin(t) * (R + 0.047), sx: 0.026, sy: 0.055, sz: (R * Math.abs(to - from)) / n + 0.003, ry: -t, of: "ashlar", along: t * R }); if (b.level) for (const q of [0, 1]) b.put("rock", mix(0x7d776c, 0x59554e, hash(i, q)), { x: Math.cos(t) * (R + 0.11 + q * 0.05), y: -0.1 - q * 0.04, z: Math.sin(t) * (R + 0.11 + q * 0.05) + hash(i, q, 2) * 0.03, sx: 0.09, sy: 0.12, sz: 0.09, ry: i + q }); }
    };
    arm(2.25, -0.12, Math.min(1, k * 1.1)); arm(-2.25, -0.72, Math.min(1, k * 1.2));
    // Quays toward the town.
    if (k > 0.3) for (let i = 0; i < 9; i++) { const z = (i - 4) * 0.105, y = 0.085; b.put("box", mix(0xd6caae, 0xb4a88c, hash(i, 8)), { x: -0.68, y: -0.35, z, sx: 0.24, sy: 0.35 + y, sz: 0.104 }); b.put("box", 0xe6dcc4, { x: -0.565, y: y - 0.004, z, sx: 0.03, sy: 0.014, sz: 0.105 }); }
    if (k > 0.6) for (const z of [-0.26, 0.2]) { b.put("box", 0xa8855a, { x: -0.38, y: 0.045, z, sx: 0.42, sy: 0.018, sz: 0.085 }); for (let i = 0; i < 5; i++) for (const s2 of [-1, 1]) b.bone(0x5f4329, [-0.54 + i * 0.085, -0.3, z + s2 * 0.036], [-0.54 + i * 0.085, 0.075, z + s2 * 0.036], 0.008, {}, "cyl"); }
    // The light at the end of the mole.
    { const x = Math.cos(-0.14) * 0.78, z = Math.sin(-0.14) * 0.78, h = done ? 1 : wreck ? 0.5 : Math.max(0, k - 0.2);
      b.put("cyl", 0xb7ab92, { x, y: -0.4, z, sx: 0.32, sy: 0.5, sz: 0.32 }); b.put("cyl", 0xe3d9c0, { x, y: 0.09, z, sx: 0.29, sy: 0.03, sz: 0.29 });
      if (h > 0) { for (let i = 0; i < 6; i++) if (i / 6 < h) { const r0 = 0.092 - i * 0.0085; b.put("cyl", i % 2 ? 0xc8412f : 0xf4eee0, { x, y: 0.115 + i * 0.128, z, sx: r0 * 2, sy: 0.129, sz: r0 * 2, ao: 0.95 }); if (b.level && !(i % 2)) b.put("box", 0x2a2f36, { x: x - r0 * 0.99, y: 0.16 + i * 0.128, z, sx: 0.006, sy: 0.034, sz: 0.018 }); }
        if (done) { b.put("cyl", 0x3a3f46, { x, y: 0.882, z, sx: 0.13, sy: 0.014, sz: 0.13 }); for (let i = 0; i < 10; i++) { const t = (i / 10) * 6.283; b.bone(0x3a3f46, [x + Math.cos(t) * 0.062, 0.89, z + Math.sin(t) * 0.062], [x + Math.cos(t) * 0.062, 0.925, z + Math.sin(t) * 0.062], 0.0022, {}, "cyl"); } b.put("cyl", 0xfff2c0, { x, y: 0.893, z, sx: 0.066, sy: 0.075, sz: 0.066, glow: 2, ao: 1 }); b.put("dome", 0xc8412f, { x, y: 0.965, z, sx: 0.094, sy: 0.055, sz: 0.094 }); b.put("ball", 0xe9b44c, { x, y: 1.015, z, s: 0.02 }); } } }
    if (done) {
      for (const [i, z] of [-0.36, -0.05, 0.36].entries()) b.at(-0.72, 0.08, z, Math.PI / 2, 1, () => { b.put("box", [0xe4d5b4, 0xc77c58, 0xd9c08c][i], { sx: 0.2, sy: 0.13, sz: 0.12 }); b.put("roof", [0x8c4634, 0x5f5148, 0x9b4a34][i], { y: 0.128, sx: 0.225, sy: 0.075, sz: 0.15 }); for (let q = -1; q <= 1; q++) b.put("box", q ? LAMP : 0x4a3524, { x: q * 0.06, y: 0.02, z: 0.062, sx: 0.034, sy: 0.06, sz: 0.004, glow: q ? 0.7 : 0, ao: 1 }); });
      crane(b, -0.52, 0.06, -0.26, 0.34, 0.4, m.modern); crane(b, -0.52, 0.06, 0.2, 0.34, -0.5, m.modern);
      for (const [x, z, y2] of [[-0.3, -0.37, 0], [-0.32, 0.31, 0], [0.12, 0.42, 0.7]]) b.at(x, 0, z, y2, 0.62, () => { b.put("box", 0x7a4f2e, { y: -0.03, sx: 0.36, sy: 0.075, sz: 0.09 }); b.put("box", 0xb98d58, { y: 0.043, sx: 0.33, sy: 0.008, sz: 0.075 }); for (const q of [-0.08, 0.07]) { b.bone(0x5b3f28, [q, 0.04, 0], [q, 0.42, 0], 0.007, {}, "cyl"); b.put("slab", q < 0 ? 0xf3ead4 : m.color, { x: q + 0.012, y: 0.14, sx: 0.012, sy: 0.23, sz: 0.19, sway: 0.15, ao: 1 }); } });
      for (let i = 0; i < 5; i++) lampPost(b, -0.6, 0.085, (i - 2) * 0.22, 0.13, true); flag(b, -0.57, 0.085, 0.0, 0.42, m.color);
    } else if (!wreck) { crane(b, -0.62, k > 0.3 ? 0.08 : Math.max(0, F(-0.72, 0)), 0.1, 0.55, 0.3, m.modern); crane(b, Math.cos(1.2) * 0.77, 0.08, Math.sin(1.2) * 0.77, 0.4, 2, m.modern); if (k > 0.3) scaffold(b, 0.77, 0.1, -0.11, 0.26, Math.max(0.2, k * 0.75), 0.26); }
    else rubble(b, 0.7, 0.0, 0.1, 0.24, 14, m.seed);
  });
}

// ---------- waterways, mirrors, milestones ----------
function fields(b: Builder, m: Mega, G: Ground) {
  const k = built(m), done = whole(m), d = Math.hypot(...m.to) || 1, a = Math.atan2(m.to[1] / d, m.to[0] / d);
  const run = (p: [number, number], q: [number, number], lift: number) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(2, Math.round(len / [0.14, 0.09, 0.06][b.level])), yaw = -Math.atan2(q[1] - p[1], q[0] - p[0]);
    for (let i = 0; i < n * Math.min(1, k * 1.1); i++) { const t = (i + 0.5) / n, x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t, y = G(x, z), w = (len / n) * 1.02; if (y < 0.03) continue; b.at(x, y + lift, z, yaw, 1, () => { for (const s of [-1, 1]) b.put("box", mix(0xd9ccac, 0xb6a883, hash(i, s + 2, m.i)), { y: -0.05 - lift, z: s * 0.034, sx: w - 0.001, sy: 0.082 + lift, sz: 0.017 }); if (done) b.put("box", mix(0x3f93b8, 0x6fc3d8, hash(i, 6)), { y: 0.012, sx: w, sy: 0.006, sz: 0.054, ao: 1, glow: 0.02 }); if (lift > 0.05 && b.level && i % 2) b.put("box", 0xb6a883, { y: -lift - 0.05, sx: 0.03, sy: lift + 0.05, sz: 0.06 }); }); }
  };
  const C = Math.cos(a), S = Math.sin(a), at = (u: number, v: number): [number, number] => [u * C - v * S, u * S + v * C];
  run(at(0.86, 0), at(0.13, 0), 0.03); for (const [u, v] of [[-0.42, 0.62], [-0.42, -0.62], [-0.8, 0]]) run(at(u * 0.17, v * 0.17), at(u, v), 0);
  const y = G(0, 0); b.put("cyl", 0xd9ccac, { y: y - 0.05, sx: 0.27, sy: 0.115, sz: 0.27 });
  if (done) { b.put("cyl", 0x4fa9c8, { y: y + 0.06, sx: 0.225, sy: 0.007, sz: 0.225, ao: 1, glow: 0.03 }); b.put("flare", 0xe9dfc4, { y: y + 0.05, sx: 0.075, sy: 0.085, sz: 0.075 }); b.tube(0xd9f1f8, [[0, y + 0.12, 0, 0.012, 0.012], [0, y + 0.19, 0, 0.008, 0.008], [0, y + 0.215, 0, 0.016, 0.016], [0, y + 0.2, 0, 0.026, 0.026]], { side: [1, 0, 0], glow: 0.25, sway: 0.5, ao: 1 }); for (const [u, v] of [[0.2, 0.2], [0.2, -0.2], [-0.24, 0.05], [0.55, 0.12], [0.55, -0.12]]) { const [x, z] = at(u, v); b.plant("cypress", x, G(x, z) - 0.01, z, u * 9, 0.5, tint(FIR, 0x4f7f49)); } for (const [u, v] of [[-0.2, 0.29], [-0.2, -0.29], [0.42, 0]]) { const [x, z] = at(u, v), g = G(x, z); b.at(x, g, z, -a, 1, () => { for (const s of [-1, 1]) b.put("box", 0x7a5637, { z: s * 0.05, sx: 0.014, sy: 0.15, sz: 0.014 }); b.put("box", 0x7a5637, { y: 0.142, sx: 0.018, sy: 0.014, sz: 0.125 }); b.put("box", 0x5a6a62, { y: 0.075, sx: 0.008, sy: 0.055, sz: 0.066 }); }); } }
  else if (m.look < 8 && m.i % 2 === 0) { scaffold(b, 0, y, 0, 0.3, 0.2, 0.3); camp(b, G, 0.3, -0.3, m.seed + m.i); }
}
function sands(b: Builder, m: Mega, G: Ground) {
  const k = built(m), done = whole(m), wreck = m.look >= 8, heart = Math.hypot(...m.to) < 0.1, step = [0.19, 0.14, 0.115][b.level];
  for (let r = 1; r * step < 2.2 * L; r++) {
    const R = 0.12 + r * step, n = Math.floor((6.283 * R) / (step * 1.15));
    if (Math.abs(Math.hypot(...m.to) - R) > 1.05) continue;
    for (let i = 0; i < n; i++) {
      const t = (i / n) * 6.283 + r * 0.37, x = m.to[0] + Math.cos(t) * R, z = m.to[1] + Math.sin(t) * R, q = Math.max(Math.abs(x) * 0.866 + Math.abs(z) * 0.5, Math.abs(z)); // the hexagon
      if (Math.abs(x) > 0.82 || Math.abs(x) * 0.5 + Math.abs(z) * 0.866 > 0.83 || (!done && hash(i, r, 5) > k) || (wreck && hash(i, r, 7) < 0.4)) continue; void q;
      const y = G(x, z), face = Math.atan2(m.to[0] - x, m.to[1] - z), tilt = -(0.5 + 0.55 / (0.6 + R)); if (y < 0.03) continue;
      b.bone(0x8d9298, [x, y - 0.01, z], [x, y + 0.042, z], 0.004, {}, "cyl"); b.put("box", mix(0x86b4dc, 0xdceefa, hash(i, r)), { x, y: y + 0.042, z, sx: step * 0.8, sy: step * 0.52, sz: 0.004, ry: face, rx: tilt, ao: 1, glow: done ? 0.03 : 0 });
    }
  }
  if (heart) {
    const y = G(0, 0), h = 1.25 * (done ? 1 : wreck ? 0.5 : Math.max(0.15, k));
    b.put("cyl", 0xd9d6cc, { y: y - 0.05, sx: 0.24, sy: 0.08, sz: 0.24 }); b.tube(0xe9e6dc, [[0, y, 0, 0.062, 0.062], [0, y + h * 0.4, 0, 0.042, 0.042], [0, y + h * 0.8, 0, 0.034, 0.034], [0, y + h, 0, 0.036, 0.036]], { side: [1, 0, 0], flat: true });
    if (done) { b.put("cyl", 0xfffbe2, { y: y + h * 0.86, sx: 0.094, sy: h * 0.12, sz: 0.094, glow: 2.2, ao: 1 }); b.put("cyl", 0x4a4e54, { y: y + h * 0.98, sx: 0.1, sy: 0.03, sz: 0.1 }); b.put("cyl", 0x4a4e54, { y: y + h * 0.845, sx: 0.1, sy: 0.02, sz: 0.1 }); b.put("ball", 0xff4a3a, { y: y + h + 0.03, s: 0.02, glow: 1.6, ao: 1 }); for (const a of [0.7, 2.8, 4.9]) b.at(Math.cos(a) * 0.17, y - 0.02, Math.sin(a) * 0.17, a, 1, () => { b.put("box", 0xe4e1d6, { sx: 0.09, sy: 0.07, sz: 0.06 }); b.put("box", 0x4d7ea8, { x: 0.046, y: 0.03, sx: 0.003, sy: 0.02, sz: 0.044 }); }); }
    else if (!wreck) crane(b, 0.14, y, 0.04, 1.35, 2.2, true); else rubble(b, 0.05, y, 0.1, 0.25, 12, m.seed);
  } else if (!done && !wreck && m.i === 1) camp(b, G, 0.1, 0.1, m.seed);
}
/** Milestones and shade trees beside the royal road. */
function network(b: Builder, m: Mega, G: Ground, road: (x: number, z: number) => number) {
  let n = 0;
  for (let i = 0; i < 40 && n < 4; i++) { const t = i * 2.4 + m.seed, R = 0.25 + 0.5 * hash(i, m.i), x = Math.cos(t) * R, z = Math.sin(t) * R, d = road(x, z), y = G(x, z); if (d < 0.105 || d > 0.15 || y < 0.05) continue; if (n++ % 2) { b.plant("cypress", x, y - 0.01, z, t, 0.62, tint(FIR, 0x4f7f49)); continue; } b.put("box", STONE2, { x, y: y - 0.02, z, sx: 0.056, sy: 0.045, sz: 0.056 }); b.put("taper", 0xe6dbc0, { x, y: y + 0.02, z, sx: 0.04, sy: 0.13, sz: 0.04 }); b.put("ball", 0xe9b44c, { x, y: y + 0.145, z, s: 0.02, glow: 0.15 }); }
}

/** Everything a mega project puts on one tile. `G` is the ground around the middle of that tile. */
export function colossus(b: Builder, m: Mega, G: Ground, road: (x: number, z: number) => number) {
  if (LINE.has(m.site)) {
    if (!m.lead) return;
    const [nx, nz] = DIR[m.dir], back = m.i * L;
    b.at(-back * nx, 0, -back * nz, -Math.atan2(nz, nx), 1, () => { const F: Ground = (u, v) => G((u - back) * nx - v * nz, (u - back) * nz + v * nx); (m.site === "strait" ? strait : m.site === "range" ? range : isthmus)(b, m, F); });
  } else if (m.site === "ring") { if (m.dir < 0) return; const [nx, nz] = DIR[m.dir]; b.at(0, 0, 0, -Math.atan2(nz, nx), 1, () => ring(b, m, (u, v) => G(u * nx - v * nz, u * nz + v * nx))); }
  else if (m.site === "peak") peak(b, m, G); else if (m.site === "haven") haven(b, m, G); else if (m.site === "fields") fields(b, m, G); else if (m.site === "sands") sands(b, m, G); else if (m.site === "network") network(b, m, G, road);
}
/** Whether trees and grass may still grow at a point of the tile. */
export function clearOf(l: Mega[]): (x: number, z: number) => boolean {
  return (x, z) => l.every((m) => {
    const [nx, nz] = DIR[Math.max(0, m.dir)], u = x * nx + z * nz, v = z * nx - x * nz;
    switch (m.site) {
      case "isthmus": return Math.abs(v) > 0.36;
      case "range": return Math.abs(v) > 0.45 || Math.abs(u) < 0.4;
      case "ring": return m.dir < 0 || Math.min(toLine(u, v, STAR[0], STAR[1]), toLine(u, v, STAR[1], STAR[2])) > 0.13;
      case "peak": return z < 0.1 || Math.abs(x) > 0.66;
      case "fields": { const d = Math.hypot(...m.to) || 1, p = (x * m.to[0] + z * m.to[1]) / d, q = (z * m.to[0] - x * m.to[1]) / d; return Math.hypot(x, z) > 0.2 && !(p > 0 && Math.abs(q) < 0.07) && !(p < 0 && (Math.abs(q) < 0.06 || Math.abs(Math.abs(q) - Math.abs(p) * 1.476) < 0.1)); }
      case "sands": return false;
      default: return true;
    }
  });
}
/** Lamps for the night: where from the middle of the tile, how far they reach, how strong. */
export function lights(m: Mega): [number, number, number, number][] {
  if (!whole(m)) return [];
  const [nx, nz] = DIR[Math.max(0, m.dir)];
  switch (m.site) {
    case "strait": return [[0, 0, 1.0, 0.7]];
    case "range": return [...(m.i === 0 ? [[-nx * 0.95, -nz * 0.95, 0.8, 1.2] as [number, number, number, number]] : []), ...(m.i === m.n - 1 ? [[nx * 0.95, nz * 0.95, 0.8, 1.2] as [number, number, number, number]] : [])];
    case "isthmus": return [[0, 0, 1.1, 0.6]];
    case "ring": return m.dir < 0 ? [] : [[nx * 0.7, nz * 0.7, 0.7, 0.8]];
    case "peak": return [[0, 0.75, 0.85, 1.6]];
    case "haven": { const d = Math.hypot(...m.to) || 1; return [[(-m.to[0] / d) * 0.7, (-m.to[1] / d) * 0.7, 1.7, 1.3]]; }
    case "sands": return Math.hypot(...m.to) < 0.1 ? [[0, 0, 1.6, 1.1]] : [];
    default: return [];
  }
}
export const lineDir = (d: number) => DIR[d];
