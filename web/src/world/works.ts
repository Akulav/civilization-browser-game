// What people do to the land: fields, orchards, pens, pits, camps and roads. The ground shader paints
// the same layout this file furnishes (see WORKS in shade.ts): plots, furrows, lanes and tracks all come
// from one small number per tile, so crops stand exactly in their rows and roads meet at every edge.
import type { TileRow, View } from "../types";
import { PILLAGED } from "../types";
import type { Grid } from "./hex.ts";
import { type Builder, mix, type Ring } from "./kit.ts";
import { chimney, facade, tower } from "./masonry.ts";
import { BLADE, LEAF, PALM, ROCK, tint } from "./models.ts";
import { hash } from "./noise.ts";

type Rand = () => number;
type Ground = (x: number, z: number) => number;
export const USE: Record<string, number> = { farm: 1, plantation: 2, pasture: 3, mine: 4, quarry: 5, camp: 6, lumber_mill: 7, fort: 8, oil_well: 9 };
/** A town is drawn from its own picture (Town in site.ts). */
export const USE_TOWN = 10;
/** Fields, orchards and meadows run into each other without a gap. */
const tilled = (u: number) => (u > 0 && u < 4 ? 1 : u);
export const CROP = { wheat: 0, young: 1, ploughed: 2, cabbage: 3, stubble: 4, bloom: 5, rice: 6, mixed: 7 } as const;

/** Four small numbers for the shader: use, roads by direction (bit 6: broken), layout seed, crop with flags (8: pillaged). */
export function workOf(v: View, g: Grid, t: number, imp: string[], res: string[], towns: Set<number>, line = 0, ends = 0): [number, number, number, number] {
  const row = v.tiles[t]; if (!row) return [0, 0, 0, 0];
  let roads = 0;
  if (row[6] || towns.has(t)) for (let d = 0; d < 6; d++) { const n = g.neighbor(t, d), o: TileRow | null = n >= 0 ? v.tiles[n] : null; if (o && ((o[6] && (row[6] || towns.has(t))) || (row[6] && towns.has(n)))) roads |= 1 << d; }
  // Where a great bridge or a tunnel begins, the road runs up to it.
  if (row[6]) roads |= ends;
  if (row[6] === 2) roads |= 64; if (row[6]) roads |= 128;
  const what = res[row[3]], crop = what === "wheat" ? CROP.wheat : what === "rice" ? CROP.rice : CROP.mixed;
  return [towns.has(t) ? 0 : USE[imp[row[4]]] ?? 0, roads, Math.floor(hash(t, 77) * 256), crop | (row[5] & PILLAGED ? 8 : 0) | (row[6] ? line << 4 : 0)];
}
/** The two ways a line joins, from its number (1 to 15), and the other way round. The shader counts the same way in railEnds. */
export function railEnds(id: number): [number, number] { let n = 0; for (let a = 0; a < 5; a++) for (let b = a + 1; b < 6; b++) if (++n === id) return [a, b]; return [0, 1]; }
export function railId(p: number, q: number) { const a = Math.min(p, q), b = Math.max(p, q); for (let n = 1; n < 16; n++) { const [x, y] = railEnds(n); if (x === a && y === b) return n; } return 0; }
/** A point on the curve from way `a` to way `b`, k from 0 to 1. */
export const railPoint = (a: number, b: number, k: number): [number, number] => { const p = APO * (1 - k) ** 2, q = APO * k * k; return [DIR[a][0] * p + DIR[b][0] * q, DIR[a][1] * p + DIR[b][1] * q]; };
/** Half the distance between the rails. */
export const GAUGE = 0.036;
/** Where a bridge rests: the roads on both banks have been brought to this height (see Way in site.ts). */
const footing = (g: Ground, d: number) => { const [nx, nz] = DIR[d]; return Math.max(0.1, g(nx * (APO - 0.35), nz * (APO - 0.35)), g(nx * (APO + 0.35), nz * (APO + 0.35))); };
/** The top of a bridge deck at a distance along it, or null beyond its ends. */
export function deckAt(g: Ground, d: number, stone: boolean, x: number, z: number): number | null {
  const [nx, nz] = DIR[d], u = x * nx + z * nz - APO, v = z * nx - x * nz, L = stone ? 0.34 : 0.33;
  if (Math.abs(u) > L + 0.02 || Math.abs(v) > 0.11) return null;
  const y0 = footing(g, d);
  return stone ? y0 + 0.008 + 0.07 * (1 - Math.min(1, Math.abs(u) / L) ** 2) : y0 + 0.016;
}
/** Sleepers and steel, laid over the ground and over bridges. */
export function track(b: Builder, line: number, g: Ground) {
  const [from, to] = railEnds(line), at = (k: number) => railPoint(from, to, k);
  {
    const N = 40, P = Array.from({ length: N + 1 }, (_, i) => at(i / N)), S = [0]; for (let i = 1; i <= N; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const len = S[N], put = (s: number) => { let i = 1; while (i < N && S[i] < s) i++; const u = (s - S[i - 1]) / (S[i] - S[i - 1] || 1), a = P[i - 1], c = P[i]; return { x: a[0] + (c[0] - a[0]) * u, z: a[1] + (c[1] - a[1]) * u, yaw: Math.atan2(-(c[1] - a[1]), c[0] - a[0]) }; };
    const n = Math.round(len / 0.046);
    for (let i = 0; i < n; i++) { const q = put(((i + 0.5) / n) * len); b.put("box", mix(0x4a3626, 0x6b5038, hash(i, line)), { x: q.x, y: g(q.x, q.z) - 0.004, z: q.z, sx: 0.02, sy: 0.012, sz: GAUGE * 3.3, ry: q.yaw + (hash(i, line, 5) - 0.5) * 0.05, ao: 0.9 }); }
    const m = b.level ? 18 : 9;
    for (const e of [-1, 1]) { let was: [number, number, number] | null = null; for (let i = 0; i <= m; i++) { const q = put((i / m) * len), x = q.x + Math.sin(q.yaw) * GAUGE * e, z = q.z + Math.cos(q.yaw) * GAUGE * e, p: [number, number, number] = [x, g(q.x, q.z) + 0.0145, z]; if (was) { b.bone(0x6d5a4e, [was[0], was[1] - 0.005, was[2]], [p[0], p[1] - 0.005, p[2]], 0.0042, {}, "box"); b.bone(0xc4ccd2, was, p, 0.0024, { ao: 1 }, "box"); } was = p; } }
  }
}
/** Where the line runs into town: a train shed with a glass roof and a clock over the arch. */
export function station(b: Builder, g: Ground, d: number, color: number) {
  const [nx, nz] = DIR[d], L = 0.2, W = 0.115, x0 = nx * (APO - 0.06), z0 = nz * (APO - 0.06), y = Math.max(0.03, g(x0, z0), g(x0 - nx * L, z0 - nz * L), g(x0 + nx * L, z0 + nz * L)), brick = 0xa4563c, stone = 0xdccfb4;
  b.at(x0, 0, z0, -Math.atan2(nz, nx), 1, () => {
    for (const s of [-1, 1]) {
      b.put("box", brick, { x: 0, y: y - 0.08, z: s * W, sx: L * 2, sy: 0.225, sz: 0.024, ao: 0.7 }); b.put("box", stone, { x: 0, y: y + 0.142, z: s * W, sx: L * 2 + 0.02, sy: 0.012, sz: 0.034 }); b.put("box", stone, { x: 0, y: y - 0.02, z: s * (W - 0.026), sx: L * 2.3, sy: 0.034, sz: 0.03, ao: 0.9 });
      for (let i = 0; i < 6; i++) { const x = ((i + 0.5) / 6 - 0.5) * L * 1.9; b.put("box", 0xffd79a, { x, y: y + 0.035, z: s * (W + 0.0125), sx: 0.03, sy: 0.075, sz: 0.003, ao: 1, glow: 0.35 }); b.put("box", stone, { x, y: y + 0.111, z: s * (W + 0.013), sx: 0.038, sy: 0.008, sz: 0.004 }); }
    }
    const n = b.level ? 12 : 7, R = W + 0.008, at = (k: number, r: number): [number, number] => { const a = (k / n) * Math.PI; return [y + 0.15 + Math.sin(a) * r * 0.82, Math.cos(a) * r]; };
    for (let k = 0; k < n; k++) { const [y1, z1] = at(k, R), [y2, z2] = at(k + 1, R), mid = [(y1 + y2) / 2, (z1 + z2) / 2], a = Math.atan2(y2 - y1, z2 - z1); b.put("box", k % 3 === 1 ? 0x9fc4cf : 0x7fa6b4, { x: 0, y: mid[0] - 0.002, z: mid[1], sx: L * 2, sy: 0.004, sz: Math.hypot(y2 - y1, z2 - z1), rx: -a, ao: 1, glow: 0.08 }); for (let i = 0; i <= 6; i++) { const x = (i / 6 - 0.5) * L * 2; b.bone(0x2f4a44, [x, y1, z1], [x, y2, z2], i % 6 ? 0.0036 : 0.008, {}, "box"); } }
    for (const e of [-1, 1]) { b.put("cyl", stone, { x: e * (L + 0.006), y: y + 0.25, z: 0, sx: 0.05, sy: 0.008, sz: 0.05, rz: Math.PI / 2 }); b.put("cyl", 0xfff6dc, { x: e * (L + 0.010), y: y + 0.25, z: 0, sx: 0.04, sy: 0.008, sz: 0.04, rz: Math.PI / 2, glow: 0.4 }); for (const s of [-1, 1]) { b.put("box", brick, { x: e * L, y: y - 0.08, z: s * W, sx: 0.045, sy: 0.27, sz: 0.045 }); b.put("pyramid", 0x3f5a54, { x: e * L, y: y + 0.19, z: s * W, sx: 0.056, sy: 0.045, sz: 0.056 }); } }
    b.bone(0x5b4a3a, [L, y + 0.23, -W], [L, y + 0.34, -W], 0.0035); b.put("box", color, { x: L - 0.032, y: y + 0.305, z: -W, sx: 0.06, sy: 0.034, sz: 0.002, sway: 0.3, ao: 1 });
  });
}

export const APO = Math.sqrt(3) / 2, DIR = [0, 1, 2, 3, 4, 5].map((d) => [Math.cos((-Math.PI / 3) * d), Math.sin((-Math.PI / 3) * d)]);
/** The layout of one worked tile, the same as the shader draws it. */
export class Plan {
  readonly use: number; readonly mask: number; readonly seed: number; readonly crop: number; readonly ruined: boolean; readonly broken: boolean;
  /** Along the furrows, and across them. */
  readonly u: [number, number]; readonly v: [number, number]; readonly line: number;
  readonly s0: number; readonly s1: number; readonly s2: number;
  /** The middle line of every road and railway on this tile. */
  readonly paths: [number, number][][] = [];
  constructor(w: [number, number, number, number], readonly near: number[]) {
    this.use = w[0]; this.mask = w[1] & 63; this.broken = !!(w[1] & 64); this.seed = w[2]; this.crop = w[3] & 7; this.ruined = !!(w[3] & 8); this.line = w[3] >> 4;
    const a = ((this.seed % 3) * 60 + 30) * (Math.PI / 180), V = this.seed;
    this.u = [Math.cos(a), Math.sin(a)]; this.v = [-this.u[1], this.u[0]];
    this.s0 = (((V >> 2) & 7) / 7 - 0.5) * 0.36; this.s1 = (((V >> 3) & 7) / 7 - 0.5) * 0.5; this.s2 = (((V >> 5) & 7) / 7 - 0.5) * 0.5;
    const on = DIR.filter((_, d) => this.mask & (1 << d)).map(([x, z]) => [x * APO, z * APO] as [number, number]);
    if (this.line) this.paths.push(Array.from({ length: 9 }, (_, i) => railPoint(...railEnds(this.line), i / 8)));
    if (this.line) { const ends = railEnds(this.line); DIR.forEach(([x, z], d) => { if (this.mask & (1 << d) && !ends.includes(d)) this.paths.push([[0, 0], [x * APO, z * APO]]); }); }
    else if (on.length === 2) { const [p, q] = on; this.paths.push(Array.from({ length: 9 }, (_, i) => { const k = i / 8; return [p[0] * (1 - k) ** 2 + q[0] * k * k, p[1] * (1 - k) ** 2 + q[1] * k * k] as [number, number]; })); }
    else for (const p of on) this.paths.push([[0, 0], p]);
  }
  /** Distance to the nearest road. */
  road(x: number, z: number) {
    let best = 9;
    for (const p of this.paths) for (let i = 0; i + 1 < p.length; i++) { const [ax, az] = p[i], dx = p[i + 1][0] - ax, dz = p[i + 1][1] - az, k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); best = Math.min(best, Math.hypot(x - ax - dx * k, z - az - dz * k)); }
    return best;
  }
  joined = (d: number) => tilled(this.near[d]) === tilled(this.use);
  /** How far inside the worked ground a point lies. */
  inside(x: number, z: number) { let m = 9; for (let d = 0; d < 6; d++) m = Math.min(m, APO - x * DIR[d][0] - z * DIR[d][1] - (this.joined(d) ? 0.025 : 0.1)); return m; }
  at = (u: number, v: number): [number, number] => [u * this.u[0] + v * this.v[0], u * this.u[1] + v * this.v[1]];
  yard(u: number, v: number) { return Math.hypot(u - 0.5, v - this.s0) - 0.21; }
  plot(u: number, v: number) { const s = v > this.s0 ? this.s1 : this.s2; return { id: (v > this.s0 ? 2 : 0) + (u > s ? 1 : 0), lane: Math.min(Math.abs(v - this.s0), Math.abs(u - s)) }; }
  sown(id: number) { return this.crop < 7 ? this.crop : (this.seed * 7 + id * 5 + (this.seed >> 4)) % 6; }
  yaw = () => -Math.atan2(this.u[1], this.u[0]);
}

// ---------- buildings and furniture ----------
export function hut(b: Builder, x: number, y: number, z: number, yaw: number, s: number, wall: number, roof: number) {
  b.at(x, y - 0.03, z, yaw, s, () => {
    b.put("box", 0x8d8578, { sx: 0.255, sy: 0.05, sz: 0.195 });
    b.put("box", wall, { sx: 0.24, sy: 0.17, sz: 0.18 });
    if (b.level) for (const dx of [-0.115, 0.115]) for (const dz of [-0.085, 0.085]) b.put("box", 0x6a4a30, { x: dx, z: dz, sx: 0.022, sy: 0.172, sz: 0.022 });
    b.put("roof", roof, { y: 0.165, sx: 0.29, sy: 0.12, sz: 0.25, ao: 0.85 });
    facade(b, 0.24, 0.15, 0.18, 0x5b4030, 0x2c3a44, 0xffd58a, true, 0.03);
    chimney(b, 0.07, 0.2, -0.05, 0.11, 0x8d8071);
    if (!b.level) b.put("box", 0x3b2a1e, { x: 0.05, z: 0.09, sx: 0.045, sy: 0.09, sz: 0.01 });
  });
}
function barn(b: Builder, x: number, y: number, z: number, yaw: number, s: number) {
  b.at(x, y - 0.03, z, yaw, s, () => {
    const red = 0x9c3b2a, trim = 0xe8dcc2;
    b.put("box", 0x857b6c, { sx: 0.35, sy: 0.05, sz: 0.24 }); b.put("box", red, { sx: 0.33, sy: 0.2, sz: 0.22 });
    b.put("roof", 0x5c4a40, { y: 0.195, sx: 0.38, sy: 0.17, sz: 0.29, ao: 0.85 });
    if (!b.level) return;
    for (let i = -7; i <= 7; i++) b.put("box", 0x84301f, { x: i * 0.022, z: 0.111, y: 0.03, sx: 0.003, sy: 0.17, sz: 0.004 });
    b.put("box", 0x6f2a1c, { z: 0.111, y: 0.03, sx: 0.11, sy: 0.13, sz: 0.008 });
    for (const s2 of [-1, 1]) { b.put("box", trim, { x: s2 * 0.056, z: 0.114, y: 0.03, sx: 0.01, sy: 0.14, sz: 0.008 }); b.bone(trim, [s2 * 0.05, 0.035, 0.118], [0, 0.155, 0.118], 0.005); }
    b.put("box", trim, { z: 0.114, y: 0.16, sx: 0.122, sy: 0.01, sz: 0.008 });
  });
}
/** A stack of straw round a pole. */
function rick(b: Builder, x: number, y: number, z: number, s: number) {
  b.tube(0xd6b458, [[x, y - 0.01, z, s * 0.42, s * 0.42, 0xa88a40], [x, y + s * 0.2, z, s * 0.5, s * 0.5], [x, y + s * 0.5, z, s * 0.44, s * 0.44, 0xe2c468], [x, y + s * 0.85, z, s * 0.16, s * 0.16], [x, y + s * 0.98, z, s * 0.03, s * 0.03, 0xb7964a]], { side: [0, 0, 1], shape: (a) => 1 + 0.05 * Math.sin(a * 7 + x * 40), mottle: 0.3, seg: b.level ? 18 : 8 });
  if (b.level) b.put("cyl", 0x6e4d31, { x, y: y + s * 0.8, z, sx: s * 0.05, sy: s * 0.42, sz: s * 0.05 });
}
function bale(b: Builder, x: number, y: number, z: number, yaw: number) {
  b.at(x, y + 0.027, z, yaw, 0.76, () => { b.tube(0xd9b85c, [[0, 0, -0.036, 0.042, 0.042, 0xc09a45], [0, 0, 0.036, 0.042, 0.042, 0xc09a45]], { side: [1, 0, 0], flat: true, mottle: 0.35, seg: b.level ? 16 : 8 }); if (b.level) for (const q of [-0.018, 0.018]) b.tube(0x9b7a34, [[0, 0, q - 0.002, 0.0435, 0.0435], [0, 0, q + 0.002, 0.0435, 0.0435]], { side: [1, 0, 0], flat: true, seg: 16 }); });
}
function wheel(b: Builder, x: number, y: number, z: number, rad: number) {
  b.put("ring", 0x5b3f29, { x, y, z, sx: rad * 2, sy: rad * 2, sz: rad * 2, rx: Math.PI / 2 });
  if (b.level) for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 4, c = Math.cos(a) * rad, s = Math.sin(a) * rad; b.bone(0x7a5637, [x - c, y - s, z], [x + c, y + s, z], rad * 0.09); }
}
function cart(b: Builder, x: number, y: number, z: number, yaw: number, load: number) {
  b.at(x, y, z, yaw, 1, () => {
    for (const s of [-1, 1]) { wheel(b, 0, 0.038, s * 0.05, 0.036); b.put("box", 0x8a6240, { y: 0.055, z: s * 0.036, sx: 0.15, sy: 0.026, sz: 0.006 }); b.bone(0x6e4d31, [0.07, 0.05, s * 0.022], [0.19, 0.012, s * 0.02], 0.0055); }
    b.put("box", 0x7a5637, { y: 0.045, sx: 0.15, sy: 0.012, sz: 0.075 });
    b.put("blob", load, { y: 0.05, sx: 0.13, sy: 0.055, sz: 0.065, ao: 0.9 });
  });
}
function crates(b: Builder, r: Rand, x: number, y: number, z: number) {
  for (const [dx, dy, dz, s] of [[0, 0, 0, 0.05], [0.055, 0, 0.01, 0.042], [0.02, 0.05, 0, 0.038]]) { const q = r() * 0.5; b.at(x + dx, y + dy - 0.004, z + dz, q, 1, () => { b.put("box", 0xb28a57, { sx: s, sy: s, sz: s }); if (b.level) for (const k of [-1, 1]) { b.put("box", 0x7c5a38, { x: k * s * 0.44, sx: s * 0.14, sy: s * 1.03, sz: s * 1.05 }); } }); }
  if (b.level) b.tube(0x8f6a42, [[x - 0.055, y - 0.004, z + 0.02, 0.018, 0.018], [x - 0.055, y + 0.028, z + 0.02, 0.023, 0.023], [x - 0.055, y + 0.058, z + 0.02, 0.018, 0.018]], { side: [0, 0, 1], flat: true, seg: 14 });
}
function logs(b: Builder, x: number, y: number, z: number, yaw: number, n: number, L: number) {
  b.at(x, y, z, yaw, 1, () => {
    const w = 0.027; let k = 0;
    for (let row = 0; k < n; row++) for (let i = 0; i < Math.max(1, 4 - row) && k < n; i++, k++) { const px = (i - (3 - row) / 2) * w * 2, py = w * 0.8 + row * w * 1.72, o = Math.sin(k * 5.1) * 0.014; b.tube(0x7d5b3c, [[px, py, -L / 2 + o, w, w, 0xd9b27c], [px, py, -L / 2 + 0.006 + o, w, w], [px, py, L / 2 - 0.006 + o, w * 0.94, w * 0.94], [px, py, L / 2 + o, w * 0.94, w * 0.94, 0xd9b27c]], { side: [1, 0, 0], flat: true, mottle: 0.3, seg: b.level ? 12 : 7 }); }
    if (b.level) for (const s of [-1, 1]) b.bone(0x5f4329, [s * 0.115, 0, 0], [s * 0.112, 0.1, 0], 0.007);
  });
}
/** A canvas tent on poles, open in front. */
function tent(b: Builder, x: number, y: number, z: number, yaw: number, s: number, cloth: number) {
  b.at(x, y, z, yaw, s, () => {
    const H = 0.17, W = 0.12, L = 0.13, dark = mix(cloth, 0x3a2a1a, 0.35);
    for (const q of [-1, 1]) { const hem: Ring[] = [[-L, H, 0, 0.003, 0.003, cloth], [L, H, 0, 0.003, 0.003, cloth]]; void hem; b.bone(0x6b4a2e, [q * L, 0, -0.004 * q], [q * L * 0.98, H + 0.025, 0], 0.005); b.bone(0xcbb890, [q * L, H, 0], [q * (L + 0.1), 0, 0], 0.0018); }
    b.put("roof", cloth, { y: 0, sx: L * 2, sy: H, sz: W * 2, ao: 0.7, sway: 0.05 });
    b.put("roof", dark, { x: 0.004, y: -0.004, sx: L * 2, sy: H * 0.86, sz: W * 1.45, ao: 0.4 });
    for (const q of [-1, 1]) for (const k of [-0.8, 0, 0.8]) b.bone(0xcbb890, [k * L, 0.03, q * W * 0.86], [k * L * 1.05, 0, q * (W + 0.045)], 0.0018);
  });
}
/** Posts and rails that follow the ground from one place to another, with a gap where a road goes through. */
function rails(b: Builder, g: Ground, p: [number, number], q: [number, number], wood: number, gap: boolean, r: Rand) {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(2, Math.round(L / 0.12)), pt = (k: number): [number, number] => { const w = Math.sin(k * 9 + p[0] * 7) * 0.012; return [p[0] + (q[0] - p[0]) * k - ((q[1] - p[1]) / L) * w, p[1] + (q[1] - p[1]) * k + ((q[0] - p[0]) / L) * w]; };
  const spans: [number, number][] = gap ? [[0, 0.5 - 0.1 / L], [0.5 + 0.1 / L, 1]] : [[0, 1]];
  for (const [k0, k1] of spans) {
    const m = Math.max(1, Math.round(n * (k1 - k0)));
    for (let i = 0; i <= m; i++) { const [x, z] = pt(k0 + ((k1 - k0) * i) / m), y = g(x, z); if (y > 0.02) b.tube(wood, [[x, y - 0.03, z, 0.0095, 0.0095, mix(wood, 0x2a1d12, 0.4)], [x + (r() - 0.5) * 0.008, y + 0.082 + r() * 0.012, z, 0.008, 0.008]], { side: [0, 0, 1], flat: true, seg: 6, mottle: 0.3 }); }
    for (const h of [0.036, 0.066]) { const ring: Ring[] = []; for (let i = 0; i <= m * 2; i++) { const [x, z] = pt(k0 + ((k1 - k0) * i) / (m * 2)), y = g(x, z); if (y < 0.02) continue; ring.push([x, y + h + Math.sin(i * 2.3 + h * 90) * 0.004, z, 0.0065, 0.0045]); } if (ring.length > 1) b.tube(mix(wood, 0xffffff, 0.1), ring, { side: [-(q[1] - p[1]) / L, 0, (q[0] - p[0]) / L], seg: 6, flat: true, mottle: 0.25 }); }
  }
}
/** Rough stones laid without mortar. */
function drywall(b: Builder, g: Ground, p: [number, number], q: [number, number], gap: boolean, r: Rand) {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.round(L / (b.level > 1 ? 0.034 : 0.05)), a = -Math.atan2(q[1] - p[1], q[0] - p[0]);
  for (let i = 0; i < n; i++) {
    const k = (i + 0.5) / n, x = p[0] + (q[0] - p[0]) * k, z = p[1] + (q[1] - p[1]) * k, y = g(x, z);
    if (y < 0.02 || (gap && Math.abs(k - 0.5) * L < 0.1)) continue;
    for (let h = 0; h < (b.level ? 2 : 1); h++) b.put("box", mix(0x8f887c, 0xb9b0a0, r()), { x: x + (r() - 0.5) * 0.006, y: y - 0.02 + h * 0.034, z: z + (r() - 0.5) * 0.006, sx: 0.036 + r() * 0.014, sy: h ? 0.026 + r() * 0.012 : 0.05, sz: 0.034 - h * 0.006, ry: a + (r() - 0.5) * 0.25, rz: (r() - 0.5) * 0.12, ao: 0.7 });
  }
}
function hedge(b: Builder, g: Ground, p: [number, number], q: [number, number], gap: boolean, r: Rand, tree: (x: number, y: number, z: number) => void) {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.round(L / 0.062);
  for (let i = 0; i < n; i++) {
    const k = (i + 0.5) / n, x = p[0] + (q[0] - p[0]) * k + (r() - 0.5) * 0.02, z = p[1] + (q[1] - p[1]) * k + (r() - 0.5) * 0.02, y = g(x, z);
    if (y < 0.03 || (gap && Math.abs(k - 0.5) * L < 0.1)) continue;
    b.plant("bush", x, y, z, r() * 6, 0.085 + r() * 0.035, tint(LEAF, mix(0x4b7a30, 0x7ba244, r())), 0.9 + r() * 0.35);
    if (r() < 0.07) tree(x, y, z);
  }
}
/** The stretch of a tile's edge in direction d, moved inward; it runs on to the true edge where the neighbour carries on. */
function side(p: Plan, d: number, inset: number): [[number, number], [number, number]] {
  const [nx, nz] = DIR[d], tx = nz, tz = -nx, o = APO - inset, end = (q: number) => 0.5 + (p.joined((d + q + 6) % 6) ? 0.577 : -0.577) * inset;
  // Turning with the direction number runs toward -z first, so the tangent below points at side d + 1.
  return [[nx * o - tx * end(-1), nz * o - tz * end(-1)], [nx * o + tx * end(1), nz * o + tz * end(1)]];
}

/** What a plantation grows, row by row. */
function orchard(b: Builder, id: string, x: number, y: number, z: number, r: Rand, u: [number, number]) {
  const shrub = (s: number, leaf: number, fruit: number, n: number, size: number, tall = 1) => {
    b.plant("bush", x, y, z, r() * 6, s, tint(LEAF, mix(leaf, 0xffffff, r() * 0.08)), tall);
    if (b.level) for (let k = 0; k < n; k++) { const a = k * 2.4 + x * 20, h = s * tall * (0.16 + 0.5 * ((k + 0.5) / n)), w = s * 0.5 * Math.sqrt(1 - (h / (s * tall * 0.8)) ** 2 * 0.8); b.put("ball", fruit, { x: x + Math.cos(a) * w, y: y + h, z: z + Math.sin(a) * w, s: size, ao: 0.95 }); }
  };
  switch (id) {
    case "bananas": b.plant(r() < 0.5 ? "palm1" : "palm2", x, y, z, r() * 6, 0.62 + r() * 0.12, tint(PALM, mix(0x4f9a4a, 0x86c05a, r()))); if (b.level) for (let k = 0; k < 4; k++) b.put("ball", 0xf6d33c, { x: x + Math.cos(k * 1.6) * 0.022, y: y + 0.17 + (k % 2) * 0.012, z: z + Math.sin(k * 1.6) * 0.022, sx: 0.013, sy: 0.034, sz: 0.013 }); break;
    case "wine": { // trained along wires between posts
      const wood = 0x6b4c33; b.put("cyl", wood, { x, y: y - 0.01, z, sx: 0.011, sy: 0.125, sz: 0.011 });
      for (const h of [0.06, 0.105]) b.bone(0x8a7458, [x - u[0] * 0.05, y + h, z - u[1] * 0.05], [x + u[0] * 0.05, y + h, z + u[1] * 0.05], 0.0022);
      for (const k of [-0.032, 0, 0.032]) b.plant("bush", x + u[0] * k, y + 0.032, z + u[1] * k, r() * 6, 0.066 + r() * 0.016, tint(LEAF, mix(0x557f2f, 0x8cae48, r())), 1.15);
      if (b.level) for (let k = 0; k < 3; k++) { const q = (k - 1) * 0.034, s = k % 2 ? 1 : -1; b.put("ball", mix(0x5b1f52, 0x8a3a78, r()), { x: x + u[0] * q - u[1] * 0.031 * s, y: y + 0.04, z: z + u[1] * q + u[0] * 0.031 * s, sx: 0.015, sy: 0.026, sz: 0.015 }); }
      break;
    }
    case "cotton": shrub(0.09, 0x6f8f4a, 0xffffff, 6, 0.022, 1.1); break;
    case "coffee": shrub(0.12, 0x2f6a34, 0xc9302a, 7, 0.013, 1.2); break;
    case "silk": shrub(0.14, 0x6fa04a, 0xf5efe0, 4, 0.017, 1.5); break;
    case "spices": shrub(0.1, 0x7aa53e, 0xe2551f, 6, 0.015, 1.1); break;
    case "incense": shrub(0.13, 0x93a074, 0xf0d486, 4, 0.014, 1.2); break;
    case "dyes": b.plant("flowers", x, y, z, r() * 6, 0.12, tint(0xffffff, [0x6a5cf0, 0xe23a94][Math.floor(r() * 2)])); shrub(0.06, 0x5f8f3f, 0x5a4fe0, 3, 0.016); break;
    case "sugar": for (let k = 0; k < 2; k++) b.plant("reeds", x + (r() - 0.5) * 0.05, y, z + (r() - 0.5) * 0.05, r() * 6, 0.16, tint(BLADE, mix(0x8fbe4a, 0xc2cf6a, r())), 1.7 + r() * 0.5); break;
    default: shrub(0.12, 0x55863a, 0xe8a03a, 5, 0.018, 1.1);
  }
}

export function furnish(b: Builder, id: string, res: string, r: Rand, g: Ground, p: Plan, water: boolean, density: number, tree: (x: number, y: number, z: number, s: number) => void, solid: (x: number, z: number, r: number) => void = () => {}) {
  const wood = 0x8a6843, clear = (x: number, z: number, m = 0.1) => p.road(x, z) > m;
  if (p.ruined && !water) {
    // Black stumps, fallen beams and a last thread of smoke.
    for (let i = 0; i < 9; i++) { const a = i * 2.4, d = 0.2 + 0.4 * r(), x = Math.cos(a) * d, z = Math.sin(a) * d, y = g(x, z); i % 3 ? b.bone(0x2a2320, [x, y - 0.01, z], [x + (r() - 0.5) * 0.1, y + 0.05 + r() * 0.1, z + (r() - 0.5) * 0.1], 0.012) : b.bone(0x352b25, [x - 0.08, y + 0.01, z], [x + 0.08, y + 0.03 + r() * 0.03, z + 0.05], 0.013); }
    b.plant("pebbles", 0.1, g(0.1, 0.1), 0.1, 0, 0.3, tint(ROCK, 0x3a332e));
    return;
  }
  /** Runs `f` along every side where the worked land ends. */
  const border = (inset: number, f: (a: [number, number], c: [number, number], gap: boolean, d: number) => void) => { for (let d = 0; d < 6; d++) if (!p.joined(d)) { const [a, c] = side(p, d, inset); f(a, c, !!(p.mask & (1 << d)), d); } };
  const pick = (d: number) => hash(p.seed * 7 + d, 3), oak = (x: number, y: number, z: number) => tree(x, y, z, 0.55);
  switch (id) {
    case "farm": {
      const step = density > 0.8 ? 1 : density > 0.5 ? 0.7 : 0.45;
      for (let v = -1; v < 1; v += 0.0225) {
        const lane = Math.round(v / 0.0225);
        for (let u = -1 + ((lane & 1) * 0.04); u < 1; u += 0.045) {
          const [x, z] = p.at(u, v); if (Math.abs(z) > 0.98 || Math.abs(x) > 0.88) continue;
          const q = p.plot(u, v), crop = p.sown(q.id), k = Math.round((u + 1) / 0.045);
          // Each crop keeps its own spacing; the shader's furrows use the same numbers.
          const every = crop === 0 ? 4 : crop === 1 ? 3 : crop === 3 ? 5 : crop === 5 ? 3 : crop === 6 ? 4 : 0, along = crop === 3 || crop === 0 ? 2 : crop === 6 ? 2 : 2;
          if (!every || ((lane % every) + every) % every || k % along) continue;
          if (q.lane < 0.04 || p.yard(u, v) < 0.02 || p.inside(x, z) < 0.03 || !clear(x, z, 0.15) || Math.hypot(x, z) < 0.13 || r() > step) continue;
          const y = g(x, z), j = (r() - 0.5) * 0.012; if (y < 0.15 || (y < 0.26 && Math.min(g(x + 0.06, z), g(x - 0.06, z), g(x, z + 0.06), g(x, z - 0.06)) < 0.12)) continue;
          if (crop === 0) b.plant("crop", x + j, y - 0.004, z - j, r() * 6, 0.15 + r() * 0.03, tint(BLADE, mix(0xd9ac3e, 0xf0cf6c, r())), 0.85 + r() * 0.2);
          else if (crop === 1) b.plant("crop", x + j, y - 0.004, z - j, r() * 6, 0.1, tint(BLADE, mix(0x6fae34, 0x9ccc4c, r())), 0.75);
          else if (crop === 3) b.plant("bush", x, y - 0.006, z, r() * 6, 0.056 + r() * 0.012, tint(LEAF, p.seed & 1 ? mix(0x5c9a5c, 0x8cc48a, r()) : mix(0x7a4a72, 0x9a6a90, r())), 0.75);
          else if (crop === 5) b.plant("flowers", x + j, y - 0.004, z - j, r() * 6, 0.1, tint(0xffffff, p.seed & 2 ? mix(0x8a5ad8, 0xb088f0, r()) : mix(0xf2c81e, 0xffe04a, r())), 1.1);
          else b.plant("crop", x + j, y - 0.01, z - j, r() * 6, 0.095, tint(BLADE, mix(0x7fc04a, 0xa8d860, r())), 0.9);
        }
      }
      for (let q = 0; q < 4; q++) {
        const cu = q & 1 ? 0.42 : -0.42, cv = q & 2 ? 0.42 : -0.42, crop = p.sown(q);
        if (crop === 4) for (let k = 0; k < 7; k++) { const u = cu + (((k * 0.37) % 1) - 0.5) * 0.55, v = cv + (((k * 0.61) % 1) - 0.5) * 0.5, [x, z] = p.at(u, v); if (p.plot(u, v).id !== q || p.plot(u, v).lane < 0.06 || p.inside(x, z) < 0.06 || !clear(x, z, 0.13) || p.yard(u, v) < 0.05 || Math.hypot(x, z) < 0.24) continue; const y = g(x, z); k % 3 ? bale(b, x, y, z, p.yaw() + r() * 0.6) : rick(b, x, y, z, 0.1 + r() * 0.025); }
        else if (crop === 2 && q === p.seed % 4) { const [x, z] = p.at(cu * 0.9, cv); if (p.inside(x, z) > 0.08 && clear(x, z, 0.14)) scarecrow(b, x, g(x, z), z, r() * 6); }
      }
      const [hx, hz] = p.at(0.5, p.s0), a = p.yaw();
      if (clear(hx, hz, 0.16)) b.at(hx, 0, hz, a, 1, () => {
        const G = (u: number, v: number) => { const [x, z] = p.at(0.5 + u, p.s0 + v); return g(x, z); };
        hut(b, 0.02, G(0.02, -0.1), -0.1, 0, 0.62, p.seed & 4 ? 0xe9dcc0 : 0xd8bd94, p.seed & 8 ? 0xb06a34 : 0xa04a34);
        barn(b, -0.03, G(-0.03, 0.09), 0.1, Math.PI, 0.52);
        rick(b, 0.125, G(0.125, 0.06), 0.06, 0.09); cart(b, -0.15, G(-0.15, -0.03), -0.03, 0.4, 0xd9b85c);
        if (b.level) { b.tube(0x8d8578, [[0.13, G(0.13, -0.03) - 0.01, -0.03, 0.019, 0.019], [0.13, G(0.13, -0.03) + 0.03, -0.03, 0.02, 0.02]], { side: [0, 0, 1], flat: true, seg: 14 }); for (const s of [-1, 1]) b.bone(wood, [0.13, G(0.13, -0.03), -0.03 + s * 0.02], [0.13, G(0.13, -0.03) + 0.075, -0.03 + s * 0.02], 0.004); b.put("roof", 0x8a4a34, { x: 0.13, y: G(0.13, -0.03) + 0.07, z: -0.03, sx: 0.05, sy: 0.022, sz: 0.062, ry: Math.PI / 2 }); }
      });
      border(0.075, (s, e, gap, d) => { const k = pick(d); k < 0.42 ? hedge(b, g, s, e, gap, r, oak) : k < 0.66 ? drywall(b, g, s, e, gap, r) : k < 0.88 ? rails(b, g, s, e, wood, gap, r) : undefined; });
      for (let d = 0; d < 3; d++) if (p.joined(d) && pick(d) < 0.4) { const [s, e] = side(p, d, 0); hedge(b, g, s, e, !!(p.mask & (1 << d)), r, oak); }
      break;
    }
    case "plantation": {
      const gapV = res === "bananas" ? 0.26 : res === "wine" || res === "sugar" ? 0.13 : 0.15, gapU = res === "bananas" ? 0.24 : res === "wine" ? 0.1 : res === "sugar" ? 0.07 : 0.125;
      for (let i = -8; i <= 8; i++) for (let k = -14; k <= 14; k++) {
        const v = i * gapV + p.s0, u = k * gapU + (i & 1) * gapU * 0.5, [x, z] = p.at(u, v); if (p.inside(x, z) < 0.05 || p.yard(u, v) < 0.06 || !clear(x, z, 0.15) || Math.hypot(x, z) < 0.15) continue;
        const y = g(x, z); if (y > 0.15) orchard(b, res, x, y, z, r, p.u);
      }
      const [hx, hz] = p.at(0.5, p.s0); if (clear(hx, hz, 0.15)) { hut(b, hx, g(hx, hz), hz, p.yaw(), 0.85, 0xf0e2c6, 0xb5663d); const [cx, cz] = p.at(0.36, p.s0 + 0.12); cart(b, cx, g(cx, cz), cz, p.yaw() + 0.5, 0x9a6a3a); const [kx, kz] = p.at(0.46, p.s0 - 0.13); crates(b, r, kx, g(kx, kz), kz); }
      border(0.075, (s, e, gap, d) => (pick(d) < 0.55 ? drywall(b, g, s, e, gap, r) : hedge(b, g, s, e, gap, r, oak)));
      break;
    }
    case "pasture": {
      border(0.1, (s, e, gap) => rails(b, g, s, e, 0x9a7a52, gap, r));
      const [bx, bz] = p.at(0.52, p.s0); if (clear(bx, bz, 0.2)) solid(bx, bz, 0.17), barn(b, bx, g(bx, bz), bz, p.yaw() - Math.PI / 2, 0.72);
      const [tx, tz] = p.at(0.3, p.s0 + 0.3), ty = g(tx, tz);
      if (clear(tx, tz)) solid(tx, tz, 0.08), b.at(tx, ty, tz, p.yaw(), 1, () => { b.put("box", 0x7a5637, { sx: 0.17, sy: 0.035, sz: 0.055 }); b.put("box", 0x4f9fb8, { y: 0.029, sx: 0.15, sy: 0.008, sz: 0.037, ao: 1 }); });
      const [rx, rz] = p.at(-0.5, p.s0 - 0.28); if (clear(rx, rz)) solid(rx, rz, 0.08), rick(b, rx, g(rx, rz), rz, 0.15);
      break;
    }
    case "mine": {
      // A gallery driven into its own hillock, with rails, a loaded tub and the winding gear above.
      const flip = p.seed & 16 ? 1 : -1, mx = 0.26 * flip, mz = -0.3, my = g(mx, mz), a = -0.35 * flip;
      b.at(mx, my, mz, a, 1, () => {
        for (const [x, z, s, h] of [[0, -0.16, 0.44, 0.42], [-0.19, -0.1, 0.3, 0.27], [0.2, -0.12, 0.32, 0.3], [0.03, -0.3, 0.42, 0.3]]) b.plant(h > 0.3 ? "rock1" : "rock2", x, -0.05, z, x * 9 + 2, s, tint(ROCK, mix(0x7d7064, 0x6a5f58, h)), h / s + 0.35);
        b.put("box", 0x0d0a09, { y: -0.01, z: 0.0, sx: 0.12, sy: 0.15, sz: 0.05, ao: 1 });
        for (const d of [-0.07, 0.07]) b.tube(0x7a5838, [[d, -0.03, 0.035, 0.012, 0.012], [d * 0.93, 0.155, 0.035, 0.011, 0.011]], { side: [0, 0, 1], flat: true, seg: 8 });
        b.tube(0x86623f, [[-0.095, 0.158, 0.035, 0.013, 0.013], [0.095, 0.158, 0.035, 0.013, 0.013]], { side: [0, 0, 1], flat: true, seg: 8 });
        for (const d of [-0.026, 0.026]) b.put("box", 0x6e7076, { x: d, y: 0.008 + 0.0, z: 0.17, sx: 0.006, sy: 0.007, sz: 0.36 });
        for (let i = 0; i < 8; i++) b.put("box", 0x5b4129, { y: 0, z: 0.01 + i * 0.045, sx: 0.085, sy: 0.009, sz: 0.014 });
        b.at(0, 0.016, 0.24, 0, 1, () => { b.tube(0x4d5056, [[0, 0.012, 0, 0.02, 0.03], [0, 0.028, 0, 0.026, 0.038], [0, 0.06, 0, 0.03, 0.045]], { side: [0, 0, 1], flat: true, seg: 10 }); b.put("blob", res === "iron" ? 0x9a5a42 : res === "copper" ? 0x3da68a : res === "gold_ore" ? 0xe8b93a : res === "coal" ? 0x2b2a30 : 0x8a7a68, { y: 0.045, sx: 0.055, sy: 0.04, sz: 0.075, ao: 0.95 }); for (const s of [-1, 1]) for (const q of [-1, 1]) b.put("ring", 0x2f3034, { x: s * 0.026, y: 0.01, z: q * 0.025, sx: 0.02, sy: 0.02, sz: 0.02, rz: Math.PI / 2 }); });
      });
      const wx = -0.42 * flip, wz = 0.16, wy = g(wx, wz);
      if (clear(wx, wz, 0.12)) b.at(wx, wy, wz, a, 1, () => {
        // Headframe: four legs, a wheel, a rope down the shaft.
        b.tube(0x7d7467, [[0, -0.02, 0, 0.075, 0.075], [0, 0.03, 0, 0.07, 0.07]], { side: [0, 0, 1], flat: true, seg: 14 }); b.put("cyl", 0x0d0a09, { y: 0.028, sx: 0.105, sy: 0.004, sz: 0.105, ao: 1 });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.bone(wood, [sx * 0.09, -0.02, sz * 0.075], [sx * 0.018, 0.34, sz * 0.022], 0.009);
        for (const y of [0.12, 0.22]) { const k = 1 - y / 0.42; for (const s of [-1, 1]) { b.bone(wood, [-0.085 * k, y, s * 0.072 * k], [0.085 * k, y, s * 0.072 * k], 0.006); b.bone(wood, [s * 0.085 * k, y, -0.072 * k], [s * 0.085 * k, y, 0.072 * k], 0.006); } }
        wheel(b, 0, 0.35, 0, 0.05); b.bone(0xc8b48a, [0.05, 0.35, 0], [0.005, 0.03, 0], 0.003); b.bone(0xc8b48a, [-0.05, 0.35, 0], [-0.24, 0.05, 0], 0.003);
        hut(b, -0.27, 0, 0, Math.PI / 2, 0.6, 0x9a7a55, 0x5d5a58);
      });
      for (let i = 0; i < 4; i++) { const [x, z] = [[0.36 * flip, 0.4], [0.18 * flip, 0.52], [-0.36 * flip, -0.36], [-0.12 * flip, -0.62]][i]; if (!clear(x, z, 0.12)) continue; const y = g(x, z), s = 0.09 + r() * 0.05, c = mix(0x7a6a5a, 0x5d5148, r()); b.tube(c, [[x, y - 0.02, z, s * 1.15, s * 1.1], [x, y + s * 0.35, z, s * 0.72, s * 0.7], [x, y + s * 0.72, z, s * 0.12, s * 0.12, mix(c, 0xffffff, 0.12)]], { side: [0, 0, 1], shape: (q) => 1 + 0.12 * Math.sin(q * 3 + i) + 0.06 * Math.sin(q * 7), mottle: 0.5, seg: b.level ? 18 : 8 }); b.plant("pebbles", x, y, z, r() * 6, s * 2.8, tint(ROCK, c)); }
      const kx = -0.14 * flip, kz = -0.3; if (clear(kx, kz)) crates(b, r, kx, g(kx, kz), kz);
      break;
    }
    case "quarry": {
      const pale = res === "marble" ? 0xf2eee6 : 0xd2c6ae, qx = 0.04, qz = -0.34, a = Math.PI / 2 + (p.seed & 16 ? 0.25 : -0.25);
      // Benches cut back into the hill, each a course of sawn blocks.
      b.at(qx, g(qx, qz) - 0.03, qz, a, 1, () => {
        for (let s = 0; s < 4; s++) { const n = 7 - s, w = 0.098; for (let k = 0; k < n; k++) for (let e = 0; e < 2; e++) { if (s === 3 && (k + e) % 2) continue; if (r() < 0.1) continue; b.put("box", mix(pale, 0x8b8272, r() * 0.32), { x: 0.02 + s * 0.07 + e * 0.068, y: s * 0.066 - 0.02, z: (k - (n - 1) / 2) * w + (r() - 0.5) * 0.006, sx: 0.066, sy: 0.07 + (r() - 0.5) * 0.006, sz: w - 0.006 - r() * 0.006, ry: (r() - 0.5) * 0.05, ao: 0.62 }); } }
        for (const [x, z, s] of [[0.32, -0.3, 0.24], [0.34, 0.28, 0.26], [0.36, 0, 0.26]]) b.plant("rock1", x, -0.04, z, z * 9, s, tint(ROCK, mix(pale, 0x8b8272, 0.45)), 1.25);
      });
      for (let i = 0; i < 6; i++) { const [x, z] = [-0.52 + (i % 3) * 0.085, 0.2 + (i > 2 ? 0.09 : 0)]; if (clear(x, z)) b.put("box", mix(pale, 0xffffff, r() * 0.25), { x, y: g(x, z) - 0.008, z, sx: 0.07, sy: 0.052, sz: 0.06, ry: a + r() * 0.15 }); }
      const cx = 0.4, cz = 0.2, cy = g(cx, cz); // a crane with a block on the hook
      if (clear(cx, cz)) b.at(cx, cy, cz, Math.PI - 0.5, 1, () => {
        for (const s of [-1, 1]) b.bone(wood, [s * 0.075, -0.02, 0.05], [0, 0.36, 0], 0.011); b.bone(wood, [0, -0.02, -0.1], [0, 0.36, 0], 0.011); b.bone(0x7a5838, [0, 0.13, -0.05], [0.3, 0.42, 0.0], 0.012);
        b.bone(0xc8b48a, [0.3, 0.42, 0], [0.3, 0.17, 0], 0.003); b.bone(0xc8b48a, [0.3, 0.42, 0], [0, 0.06, -0.03], 0.003); b.put("box", pale, { x: 0.3, y: 0.11, sx: 0.065, sy: 0.052, sz: 0.055, ry: 0.3 }); wheel(b, 0, 0.07, -0.02, 0.045);
      });
      const tx = -0.16, tz = 0.46; if (clear(tx, tz)) cart(b, tx, g(tx, tz), tz, a + 0.3, pale);
      break;
    }
    case "lumber_mill": {
      const a = p.yaw(), put = (u: number, v: number, m: number, f: (x: number, y: number, z: number) => void) => { const [x, z] = p.at(u, v); if (clear(x, z, m)) f(x, g(x, z), z); };
      put(0.44, 0.22, 0.17, (x, y, z) => b.at(x, y - 0.02, z, a - Math.PI / 2, 1, () => { // open saw shed
        for (const sx of [-1, 0, 1]) for (const sz of [-1, 1]) b.tube(0x7a5838, [[sx * 0.15, 0, sz * 0.085, 0.01, 0.01], [sx * 0.15, 0.17, sz * 0.085, 0.009, 0.009]], { side: [0, 0, 1], flat: true, seg: 8 });
        b.put("roof", 0x6f7a50, { y: 0.165, sx: 0.4, sy: 0.12, sz: 0.27, ao: 0.8 }); b.put("box", 0x9a7650, { y: 0.045, sx: 0.36, sy: 0.018, sz: 0.06 });
        b.put("cyl", 0xc9ced2, { x: 0.02, y: 0.066, z: -0.004, sx: 0.1, sy: 0.006, sz: 0.1, rx: Math.PI / 2 }); b.tube(0x8a6644, [[-0.16, 0.088, 0, 0.024, 0.024, 0xd9b27c], [-0.03, 0.088, 0, 0.023, 0.023]], { side: [0, 0, 1], flat: true, seg: 12 });
      }));
      put(0.42, -0.2, 0.13, (x, y, z) => logs(b, x, y, z, a, 9, 0.3)); put(0.14, 0.5, 0.12, (x, y, z) => logs(b, x, y, z, a + 0.5, 7, 0.26));
      put(0.2, -0.42, 0.1, (x, y, z) => b.at(x, y, z, a, 1, () => { for (let k = 0; k < 5; k++) for (let e = 0; e < 3; e++) b.put("box", mix(0xd9b27c, 0xb88a56, r()), { x: (e - 1) * 0.034, y: k * 0.016, sx: 0.03, sy: 0.013, sz: 0.24 }); }));
      for (let i = 0; i < 9; i++) { const q = i * 2.4 + p.seed, d = 0.3 + 0.38 * Math.sqrt(r()), x = Math.cos(q) * d, z = Math.sin(q) * d; if (!clear(x, z) || p.inside(x, z) < 0) continue; const y = g(x, z), s = 0.024 + r() * 0.012; b.tube(0x7d5b3c, [[x, y - 0.02, z, s * 1.5, s * 1.5, 0x5f4630], [x, y + 0.012, z, s * 1.05, s * 1.05], [x, y + 0.045, z, s, s], [x, y + 0.046, z, s * 0.96, s * 0.96, 0xe0bd88]], { side: [0, 0, 1], flat: true, seg: 11, shape: (w) => 1 + 0.07 * Math.sin(w * 5) }); }
      break;
    }
    case "camp": {
      const a = p.yaw(), spot = (u: number, v: number, f: (x: number, y: number, z: number) => void) => { const [x, z] = p.at(u, v); if (clear(x, z, 0.13)) solid(x, z, 0.13), f(x, g(x, z), z); };
      spot(0.42, -0.16, (x, y, z) => tent(b, x, y, z, a + 0.5, 1.05, 0xe0cda0)); spot(0.4, 0.26, (x, y, z) => tent(b, x, y, z, a - 0.6, 0.9, 0xc9a878)); spot(-0.42, 0.34, (x, y, z) => tent(b, x, y, z, a + 1.9, 0.85, 0xd8c096));
      spot(0.1, 0.46, (x, y, z) => { // fire in a ring of stones, a pot over it
        for (let k = 0; k < 9; k++) { const q = k * 0.698; b.put("rock", mix(0x7d766c, 0x4c4640, r()), { x: x + Math.cos(q) * 0.05, y: y - 0.008, z: z + Math.sin(q) * 0.05, s: 0.026 }); }
        for (let k = 0; k < 4; k++) { const q = k * 1.57 + 0.4; b.bone(0x3a2a20, [x + Math.cos(q) * 0.036, y + 0.004, z + Math.sin(q) * 0.036], [x, y + 0.035, z], 0.007); }
        b.tube(0xff9a3c, [[x, y + 0.005, z, 0.024, 0.024, 0xff5a1a], [x + 0.004, y + 0.04, z, 0.017, 0.017], [x, y + 0.085, z, 0.003, 0.003, 0xffe08a]], { side: [0, 0, 1], glow: 1.5, sway: 1.2, seg: 10 });
        for (let k = 0; k < 3; k++) { const q = k * 2.09; b.bone(0x5b4129, [x + Math.cos(q) * 0.085, y, z + Math.sin(q) * 0.085], [x, y + 0.17, z], 0.005); }
        b.put("ball", 0x2f2e30, { x, y: y + 0.095, z, sx: 0.045, sy: 0.034, sz: 0.045 });
      });
      for (const [u, v] of [[-0.24, -0.42], [-0.05, -0.47]]) spot(u, v, (x, y, z) => b.at(x, y, z, a + 0.2, 1, () => { // hides stretched on frames
        for (const s of [-1, 1]) b.bone(wood, [s * 0.07, 0, 0], [s * 0.064, 0.17, -0.02], 0.006); for (const h of [0.03, 0.155]) b.bone(wood, [-0.075, h, -h * 0.12], [0.075, h, -h * 0.12], 0.005);
        b.tube(res === "furs" ? 0x8a5a38 : 0xb98a5c, [[0, 0.04, -0.005, 0.004, 0.04], [0, 0.07, -0.009, 0.004, 0.052], [0, 0.115, -0.014, 0.004, 0.044], [0, 0.148, -0.018, 0.004, 0.02]], { side: [1, 0, 0], shape: (q) => 1 + 0.16 * Math.sin(q * 4), mottle: 0.5, seg: 12 });
      }));
      spot(-0.5, 0.02, (x, y, z) => logs(b, x, y, z, a + 1.2, 5, 0.18)); spot(0.55, 0.05, (x, y, z) => crates(b, r, x, y, z));
      break;
    }
    case "fishing_boats":
      // Boats lie along the edge of the ground they work: clear of the school, and between the rocks of the crabs.
      for (const [q, d, s] of res === "crabs" ? [[1.3, 0.8, 1], [3.4, 0.74, 0.85], [5.15, 0.8, 0.75]] : [[0.5, 0.74, 1], [2.5, 0.74, 0.85], [4.4, 0.73, 0.75]]) { const x = Math.cos(q) * d, z = Math.sin(q) * d, a = Math.atan2(-Math.cos(q), -Math.sin(q)); b.at(x, -0.015, z, a, s, () => {
        const hull = p.ruined ? 0x3a2d24 : [0xb04a34, 0x3f7a9a, 0x9b6b42][Math.floor(hash(p.seed, 9 + s * 10) * 3)];
        // Round bilge, raised stem, thwarts, mast with a brailed sail, net over the side.
        b.tube(hull, [[-0.17, 0.045, 0, 0.022, 0.03], [-0.13, 0.026, 0, 0.034, 0.056], [0, 0.018, 0, 0.038, 0.068], [0.12, 0.03, 0, 0.034, 0.042], [0.19, 0.07, 0, 0.018, 0.006]], { under: 0x5b3a26, seg: b.level ? 18 : 8, shape: (q) => (Math.cos(q) > 0.55 ? 0.62 : 1) });
        b.tube(0xe9dcc0, [[-0.165, 0.062, 0, 0.004, 0.031], [-0.12, 0.054, 0, 0.004, 0.056], [0, 0.05, 0, 0.004, 0.067], [0.11, 0.058, 0, 0.004, 0.042], [0.175, 0.078, 0, 0.004, 0.008]], { seg: 8 });
        b.tube(0x6b4a30, [[-0.14, 0.056, 0, 0.004, 0.036], [0, 0.053, 0, 0.004, 0.055], [0.1, 0.059, 0, 0.004, 0.034]], { seg: 8 });
        b.bone(0x7a5637, [0.02, 0.03, 0], [0.015, 0.34, 0], 0.006);
        if (p.ruined) return;
        b.bone(0x7a5637, [0.02, 0.3, -0.1], [0.02, 0.33, 0.11], 0.004);
        b.tube(0xf3e8cf, [[0.024, 0.31, 0, 0.003, 0.1], [0.055, 0.22, 0, 0.003, 0.098], [0.05, 0.13, 0, 0.003, 0.09], [0.028, 0.095, 0, 0.003, 0.085]], { side: [0, 0, 1], sway: 0.5, seg: 10 });
        b.put("blob", 0xb9a77c, { x: -0.1, y: 0.05, sx: 0.08, sy: 0.03, sz: 0.07, ao: 0.9 });
        for (let k = 0; k < 6; k++) b.put("ball", k % 2 ? 0xf2f0e6 : 0xe2552e, { x: -0.24 - k * 0.045, y: 0.008, z: Math.sin(k * 1.1) * 0.06, s: 0.017, sway: 0.3 });
      }); }
      break;
    case "oil_well": {
      const a = p.yaw(), steel = 0x5a6268, [dx, dz] = p.at(0.4, 0.2), [jx, jz] = p.at(0.05, -0.42), [ox, oz] = p.at(-0.42, 0.16), base = (x: number, z: number) => Math.max(water ? 0.09 : -9, g(x, z));
      if (water) for (const [x, z] of [[dx, dz], [ox, oz]]) { b.put("box", 0x8b8f90, { x, y: 0.075, z, sx: 0.38, sy: 0.02, sz: 0.34, ry: a }); for (const s of [-1, 1]) for (const q of [-1, 1]) b.bone(0x6a4a34, [x + s * 0.13, -0.5, z + q * 0.12], [x + s * 0.13, 0.08, z + q * 0.12], 0.014); }
      b.at(dx, base(dx, dz) - 0.01, dz, a, 1, () => {
        const at = (s: number, q: number, y: number): [number, number, number] => { const k = 0.105 * (1 - y / 0.86); return [s * k, y, q * k]; };
        for (const s of [-1, 1]) for (const q of [-1, 1]) b.bone(steel, at(s, q, 0), at(s, q, 0.68), 0.008);
        for (let k = 0; k < 5; k++) { const y0 = k * 0.136, y1 = y0 + 0.136; for (const s of [-1, 1]) { b.bone(0x7b858c, at(-1, s, y1), at(1, s, y1), 0.005); b.bone(0x7b858c, at(s, -1, y1), at(s, 1, y1), 0.005); if (b.level) { b.bone(0x7b858c, at(-1, s, y0), at(1, s, y1), 0.0035); b.bone(0x7b858c, at(s, 1, y0), at(s, -1, y1), 0.0035); } } }
        b.put("box", 0xc23f2a, { y: 0.68, sx: 0.07, sy: 0.035, sz: 0.07 }); b.bone(0x2f3236, [0, 0, 0], [0, 0.66, 0], 0.006); b.put("box", 0x7a6a55, { y: 0, sx: 0.15, sy: 0.022, sz: 0.15 }); hut(b, -0.2, 0.01, 0, Math.PI / 2, 0.55, 0x8a9298, 0x5d666c);
      });
      if (!water && clear(jx, jz, 0.13)) b.at(jx, g(jx, jz), jz, a, 1, () => { // nodding donkey
        b.put("box", 0x8d8b86, { sx: 0.32, sy: 0.018, sz: 0.09 }); for (const s of [-1, 1]) for (const q of [-1, 1]) b.bone(0xd9a42a, [s * 0.04, 0.015, q * 0.03], [0, 0.16, q * 0.008], 0.007);
        b.tube(0xe0ac2e, [[-0.12, 0.145, 0, 0.012, 0.009], [0, 0.17, 0, 0.014, 0.01], [0.12, 0.19, 0, 0.012, 0.009]], { seg: 8 }); b.tube(0xc23f2a, [[0.12, 0.225, 0, 0.012, 0.01], [0.142, 0.19, 0, 0.018, 0.011], [0.138, 0.15, 0, 0.014, 0.01]], { seg: 8 });
        b.bone(0x2f3236, [0.146, 0.16, 0], [0.146, 0, 0], 0.003); b.tube(0x3a4046, [[-0.13, 0.05, -0.012, 0.036, 0.036], [-0.13, 0.05, 0.012, 0.036, 0.036]], { side: [1, 0, 0], flat: true, seg: 16 }); b.bone(0x3a4046, [-0.13, 0.05, 0.016], [-0.115, 0.145, 0.01], 0.005);
      });
      b.at(ox, base(ox, oz) - 0.01, oz, a, 1, () => { for (const [x, z, s] of [[0, 0, 0.082], [0.02, 0.2, 0.07]]) { b.tube(0xd8dcdd, [[x, 0, z, s, s], [x, 0.012, z, s, s], [x, 0.12, z, s, s], [x, 0.14, z, s * 0.6, s * 0.6], [x, 0.146, z, 0.008, 0.008]], { side: [0, 0, 1], seg: b.level ? 26 : 12, flat: true }); if (b.level) { b.tube(0xc23f2a, [[x, 0.095, z, s * 1.01, s * 1.01], [x, 0.109, z, s * 1.01, s * 1.01]], { side: [0, 0, 1], seg: 26, flat: true }); for (const q of [-0.01, 0.01]) b.bone(0x7b858c, [x + s * 1.03, 0, z + q], [x + s * 1.03, 0.15, z + q], 0.002); } } });
      break;
    }
    case "fort": {
      const R = 0.58, stone = 0xa79a84, base = g(0, 0);
      for (let i = 0; i < 6; i++) {
        const a = (-Math.PI / 3) * (i + 0.5), a2 = a + Math.PI / 3, P: [number, number] = [Math.cos(a) * R, Math.sin(a) * R], Q: [number, number] = [Math.cos(a2) * R, Math.sin(a2) * R], n = 12, gate = p.mask ? !!(p.mask & (1 << i)) : i === 5, yaw = -Math.atan2(Q[1] - P[1], Q[0] - P[0]);
        const top = Math.max(base, g(P[0], P[1]), g(Q[0], Q[1])) + 0.17;
        for (let k = 0; k < n; k++) {
          const u = (k + 0.5) / n, x = P[0] + (Q[0] - P[0]) * u, z = P[1] + (Q[1] - P[1]) * u, y = g(x, z) - 0.05, door = gate && Math.abs(u - 0.5) < 0.17;
          if (!door) b.put("box", mix(stone, 0x7f7462, r() * 0.35), { x, y, z, sx: R / n + 0.003, sy: top - y, sz: 0.062, ry: yaw, ao: 0.6 });
          else b.put("box", stone, { x, y: top - 0.045, z, sx: R / n + 0.003, sy: 0.045, sz: 0.07, ry: yaw });
          if (b.level && k % 2 === 0) b.put("box", mix(stone, 0xffffff, 0.12), { x: x * 1.03, y: top - 0.002, z: z * 1.03, sx: R / n, sy: 0.034, sz: 0.022, ry: yaw });
        }
        tower(b, P[0], g(P[0], P[1]) - 0.05, P[1], 0.078, top - g(P[0], P[1]) + 0.13, 0x9d907a, i % 2 ? null : 0x7d4a38);
      }
      for (const [x, z, a] of [[-0.24, 0.22, 0.5], [0.26, 0.2, -0.5]]) if (clear(x, z, 0.1)) tent(b, x, g(x, z), z, a, 0.62, 0xe6d8b4);
      if (clear(0.05, -0.33)) hut(b, 0.05, g(0.05, -0.33), -0.33, 0, 0.72, 0xb8a684, 0x7d4a38);
      break;
    }
    default: hut(b, 0.42, g(0.42, 0.3), 0.3, 0.3, 1, 0xd9c7a2, 0xa8553a);
  }
}
function scarecrow(b: Builder, x: number, y: number, z: number, yaw: number) {
  b.at(x, y, z, yaw, 1, () => { b.bone(0x7a5637, [0, 0, 0], [0, 0.15, 0], 0.005); b.bone(0x7a5637, [0, 0.105, -0.06], [0, 0.11, 0.06], 0.004); b.tube(0x4f6a9a, [[0, 0.05, 0, 0.012, 0.026], [0, 0.085, 0, 0.012, 0.022], [0, 0.118, 0, 0.01, 0.028]], { side: [0, 0, 1], sway: 0.4, seg: 8 }); b.put("ball", 0xe2c78a, { y: 0.125, s: 0.03 }); b.put("cone", 0xa8843f, { y: 0.146, sx: 0.05, sy: 0.028, sz: 0.05 }); });
}
/** Stone arches, or planks on trestles, where a road meets a river on this tile's edge. */
export function bridge(b: Builder, g: Ground, d: number, stone: boolean) {
  const [nx, nz] = DIR[d], y0 = footing(g, d), yaw = -Math.atan2(nz, nx);
  /** The ground beside the bridge, in its own frame. */
  const G = (x: number, z: number) => g(nx * (APO + x) - nz * z, nz * (APO + x) + nx * z);
  b.at(nx * APO, 0, nz * APO, yaw, 1, () => {
    if (!stone) {
      const L = 0.33, W = 0.066, H = y0 + 0.008, n = 18;
      // Log cribs hold the banks, and planks run out over the earth.
      for (const e of [-1, 1]) for (let k = 0; k < 4; k++) b.bone(mix(0x6e4d31, 0x4e3622, hash(k, d, 8)), [e * (L - 0.05 - k * 0.012), y0 - 0.012 - k * 0.03, -W * 1.5], [e * (L - 0.05 - k * 0.012), y0 - 0.012 - k * 0.03, W * 1.5], 0.015);
      for (const s of [-1, 1]) b.tube(0x6e4d31, [[-L, H - 0.012, s * W * 0.7, 0.009, 0.008], [L, H - 0.012, s * W * 0.7, 0.009, 0.008]], { flat: true, seg: 8 });
      for (let i = 0; i < n; i++) b.put("box", mix(0x9a7650, 0x7a5a3a, hash(i, d)), { x: ((i + 0.5) / n * 2 - 1) * L, y: H - 0.003 + hash(i, d, 2) * 0.004, sx: (2 * L) / n - 0.004, sy: 0.01, sz: W * 2 + (hash(i, d, 5) - 0.5) * 0.02, ry: (hash(i, d, 3) - 0.5) * 0.06 });
      for (const x of [-0.2, 0, 0.2]) { for (const s of [-1, 1]) b.bone(0x5f4329, [x, -0.3, s * W * 1.15], [x, H - 0.005, s * W * 0.75], 0.008); b.bone(0x5f4329, [x, H * 0.35, -W], [x, H * 0.7, W], 0.005); }
      for (const s of [-1, 1]) { for (const x of [-0.28, -0.1, 0.1, 0.28]) b.bone(0x7a5637, [x, H, s * W], [x, H + 0.065, s * W], 0.005); b.bone(0x8a6240, [-0.29, H + 0.06, s * W], [0.29, H + 0.06, s * W], 0.004); }
      return;
    }
    const L = 0.34, W = 0.075, H = y0 + 0.004, n = b.level ? 18 : 8, rise = (u: number) => H + 0.07 * (1 - u * u);
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) / n) * 2 - 1, x = u * L, top = rise(u), arch = Math.abs(u) < 0.56 ? Math.sqrt(1 - (u / 0.56) ** 2) * (H + 0.012) : -0.12;
      b.put("box", mix(0xb3a68f, 0x91866f, hash(i, d)), { x, y: arch, sx: (2 * L) / n + 0.002, sy: top - arch, sz: W * 2, rz: 0, ao: 0.65 });
      for (const s of [-1, 1]) b.put("box", mix(0xc2b69e, 0xa0947c, hash(i, d, 4)), { x, y: top, z: s * (W - 0.008), sx: (2 * L) / n + 0.001, sy: 0.034, sz: 0.017 });
      b.put("box", 0xa8946e, { x, y: top - 0.001, sx: (2 * L) / n + 0.001, sy: 0.005, sz: W * 1.75, ao: 0.95 });
    }
    // Abutments: dressed stone that goes down into the bank, and wings that open toward the road and sink into the grass.
    for (const e of [-1, 1]) {
      b.put("box", 0x9a8f7a, { x: e * (L - 0.055), y: -0.25, sx: 0.13, sy: H + 0.245, sz: W * 2.36, ao: 0.55 });
      for (const s of [-1, 1]) for (let k = 0; k < 5; k++) { const q = (k + 0.5) / 5, x = e * (L + 0.012 + q * 0.12), z = s * (W + 0.006 + q * q * 0.075), top = H + 0.034 - q * 0.034, low = Math.min(G(x, z), G(x, z + s * 0.03)) - 0.06; if (top > low) b.put("box", mix(0xb9ad95, 0x958a74, hash(k, d, 11 + s)), { x, y: low, z, sx: 0.031, sy: top - low, sz: 0.024, ry: -e * s * q * 0.95, ao: 0.6 }); }
    }
    // Cutwaters split the stream on either side of the arch, on stones thrown in to keep the river off.
    for (const e of [-1, 1]) for (const s of [-1, 1]) { b.put("box", 0xa1967f, { x: e * 0.205, y: -0.25, z: s * W, sx: 0.05, sy: 0.25 + H * 0.75, sz: 0.05, ry: Math.PI / 4, ao: 0.6 }); b.put("pyramid", 0xb9ad95, { x: e * 0.205, y: H * 0.75, z: s * W, sx: 0.05, sy: 0.03, sz: 0.05, ry: Math.PI / 4 }); if (b.level) for (let k = 0; k < 3; k++) b.put("rock", mix(0x8a8172, 0xa39a88, hash(k, d, 21)), { x: e * (0.18 + 0.05 * hash(k, d, 22)), y: -0.12, z: s * (W + 0.03 + k * 0.022), s: 0.045 + 0.02 * hash(k, d, 23), ry: k * 2 }); }
    for (const s of [-1, 1]) for (const e of [-1, 1]) { b.put("box", 0xc2b69e, { x: e * L, y: -0.05, z: s * W, sx: 0.036, sy: H + 0.12, sz: 0.036 }); b.put("pyramid", 0xcfc4ac, { x: e * L, y: H + 0.07, z: s * W, sx: 0.044, sy: 0.022, sz: 0.044 }); }
  });
}

/** A sentry's fire: stones, crossed logs, coals and three tongues of flame. */
export function hearth(b: Builder) {
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; b.put("rock", mix(0x8d8478, 0x5d564e, hash(i, 3)), { x: Math.cos(a) * 0.062, z: Math.sin(a) * 0.062, y: -0.006, sx: 0.026 + hash(i, 5) * 0.01, sy: 0.022, sz: 0.026, ry: i * 1.7 }); }
  for (let i = 0; i < 5; i++) { const a = i * 1.2566 + 0.3; b.bone(0x3a261a, [Math.cos(a) * 0.052, 0.008, Math.sin(a) * 0.052], [Math.cos(a + 2.7) * 0.012, 0.052, Math.sin(a + 2.7) * 0.012], 0.0075, {}, "cyl"); }
  b.put("dome", 0xff5a1c, { y: 0.004, sx: 0.07, sy: 0.018, sz: 0.07, glow: 0.9, ao: 1 });
  for (const [x, z, h] of [[0, 0, 0.12], [0.014, 0.01, 0.08], [-0.012, 0.008, 0.07]]) b.tube(0xffa03c, [[x, 0.01, z, 0.02, 0.02, 0xff5a1a], [x + 0.003, h * 0.45, z, 0.015, 0.015], [x, h, z, 0.002, 0.002, 0xffe08a]], { glow: 1.1, sway: 1.6, ao: 1 });
}
