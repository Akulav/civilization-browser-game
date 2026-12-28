// What people do to the ground itself. Nature makes the land first (terrain.ts); then every tile where somebody
// built something gets a Site, and everything that touches that tile asks the same Site: the landscape for how high
// the ground is (roads cut in, rise to meet bridges, towns stand level above their quays), the ground shader for what
// lies on it (a picture per town, see `paint`), and the models for where to stand. Nothing is placed by guesswork.
import { stream } from "./noise.ts";
import { APO, DIR, type Plan } from "./works.ts";

type Ground = (x: number, z: number) => number;
type P2 = [number, number];
const step = (a: number, b: number, x: number) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** A way that the ground is made to carry: smooth along its length, level across it, and up to the deck of a bridge. */
class Way {
  private y: number[] = [];
  constructor(readonly pts: P2[], ground: Ground, private bridged: number[], heart: number | null, private half: number) {
    const raw = pts.map(([x, z]) => ground(x, z)), n = pts.length;
    this.y = raw.map((y, i) => (i === 0 || i === n - 1 ? y : (raw[i - 1] + 2 * y + raw[i + 1]) / 4)).map((y) => Math.max(0.1, y));
    // Roads that meet in the middle of a tile agree on how high the crossing lies.
    pts.forEach(([x, z], i) => { if (heart !== null) { const k = 1 - step(0.02, 0.3, Math.hypot(x, z)); this.y[i] += (heart - this.y[i]) * k; } });
    for (const d of bridged) { const deck = deckHeight(ground, d) + 0.02; pts.forEach(([x, z], i) => { const k = step(APO - 0.62, APO - 0.4, x * DIR[d][0] + z * DIR[d][1]) * (Math.abs(z * DIR[d][0] - x * DIR[d][1]) < 0.2 ? 1 : 0); this.y[i] += (deck - this.y[i]) * k; }); }
  }
  grade(x: number, z: number, h: number): number {
    let best = 9, y = 0;
    for (let i = 0; i + 1 < this.pts.length; i++) {
      const [ax, az] = this.pts[i], dx = this.pts[i + 1][0] - ax, dz = this.pts[i + 1][1] - az, k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), q = Math.hypot(x - ax - dx * k, z - az - dz * k);
      if (q < best) { best = q; y = this.y[i] + (this.y[i + 1] - this.y[i]) * k; }
    }
    let w = 1 - step(this.half, this.half + 0.17, best);
    for (const d of this.bridged) w *= 1 - step(APO - 0.29, APO - 0.23, x * DIR[d][0] + z * DIR[d][1]); // the bridge itself spans the water
    return h + (y - h) * w;
  }
}
/** How high a bridge in this direction starts. Both banks work it out from the untouched land, so they agree. */
export const deckHeight = (g: Ground, d: number) => { const [nx, nz] = DIR[d]; return Math.max(0.1, g(nx * (APO - 0.36), nz * (APO - 0.36)), g(nx * (APO + 0.36), nz * (APO + 0.36))); };

export interface Site { grade(x: number, z: number, h: number): number }

/** Roads and working ground outside the towns. */
export class Works implements Site {
  private ways: Way[] = [];
  private pads: [number, number, number, number][] = [];
  constructor(plan: Plan, g: Ground, bridged: number[]) {
    const heart = (g(0, 0) * 2 + g(0.12, 0) + g(-0.12, 0) + g(0, 0.12) + g(0, -0.12)) / 6;
    for (const p of plan.paths) { const ends = bridged.filter((d) => p.some(([x, z]) => Math.hypot(x - DIR[d][0] * APO, z - DIR[d][1] * APO) < 0.02)); this.ways.push(new Way(finer(p), g, ends, p.length === 2 ? heart : null, 0.085)); }
    const pad = (x: number, z: number, r: number) => { const y = (g(x, z) * 2 + g(x + r * 0.6, z) + g(x - r * 0.6, z) + g(x, z + r * 0.6) + g(x, z - r * 0.6)) / 6; if (y > 0.12) this.pads.push([x, z, r, y]); };
    if (plan.use === 1 || plan.use === 2) { const [x, z] = plan.at(0.5, plan.s0); pad(x, z, 0.19); }
    else if (plan.use === 3) { const [x, z] = plan.at(0.52, plan.s0); pad(x, z, 0.17); }
    else if (plan.use > 4) pad(0, 0, plan.use === 8 ? 0.6 : 0.4);
  }
  get empty() { return !this.ways.length && !this.pads.length; }
  grade(x: number, z: number, h: number) {
    for (const [px, pz, r, y] of this.pads) { const w = 1 - step(r * 0.75, r + 0.14, Math.hypot(x - px, z - pz)); h += (y - h) * w * 0.9; }
    for (const w of this.ways) h = w.grade(x, z, h);
    return h;
  }
}
/** The same line with points no further apart than a tenth. */
function finer(p: P2[]): P2[] {
  const o: P2[] = [p[0]];
  for (let i = 1; i < p.length; i++) { const [ax, az] = p[i - 1], [bx, bz] = p[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.08)); for (let k = 1; k <= n; k++) o.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]); }
  return o;
}

export interface Lot { x: number; z: number; yaw: number; w: number; d: number; k: number; /** 0 in the middle of town, 1 at its edge, above that outside. */ f: number }
export interface Bed { x: number; z: number; yaw: number; w: number; d: number; crop: number }
export interface Street { pts: P2[]; half: number; end: number }
export interface TownSpec { seed: number; pop: number; capital: boolean; /** Straight streets or rings. */ grid: boolean; roads: number; bridged: number[]; hill: boolean; wonders: number; walls: boolean }

const RIM = 48, SPAN = 1.9;
const spread = (pop: number) => Math.min(1, 0.25 + pop / 16);
/** The plan of a town: square, streets, plots facing them, quays along the water, gardens outside. */
export class Town implements Site {
  readonly R: number; readonly size: number; readonly turn: number; readonly level: number; readonly square: number;
  readonly streets: Street[] = [];
  readonly lots: Lot[] = [];
  readonly beds: Bed[] = [];
  readonly greens: [number, number, number][] = [];
  readonly wonders: [number, number, number][] = [];
  /** Angles where a street leaves the town. */
  readonly gates: number[] = [];
  /** How far the town reaches in each direction, and whether water stops it there. */
  readonly rim = new Float32Array(RIM);
  readonly wet: boolean[] = [];
  private ways: Way[] = [];
  constructor(readonly spec: TownSpec, g: Ground) {
    const r = stream(spec.seed), size = (this.size = spread(spec.pop)), R = (this.R = 0.41 + 0.33 * size), turn = (this.turn = (r() - 0.5) * 0.7);
    this.level = spec.hill ? 0.46 : 0.24; this.square = spec.capital ? 0.31 : 0.235;
    // Where the ground runs out into a river or the sea, the town stops at a quay.
    const full = R + 0.05;
    for (let i = 0; i < RIM; i++) { const a = (i / RIM) * 6.2832; let q = 0.2; while (q < full && g(Math.cos(a) * (q + 0.03), Math.sin(a) * (q + 0.03)) > 0.095) q += 0.02; this.rim[i] = Math.min(full, q); }
    for (let k = 0; k < 2; k++) { const was = this.rim.slice(); for (let i = 0; i < RIM; i++) this.rim[i] = Math.min(was[i], (was[(i + 1) % RIM] + was[(i + RIM - 1) % RIM]) / 2 + 0.012); }
    for (let i = 0; i < RIM; i++) { const a = (i / RIM) * 6.2832, q = this.rim[i] + 0.16; this.wet[i] = this.rim[i] < full - 0.015 && g(Math.cos(a) * q, Math.sin(a) * q) < 0.06; }

    // Streets: out to every road that arrives, then the ones the town laid for itself.
    const S = this.square, add = (pts: P2[], half: number, end = half) => { this.streets.push({ pts, half, end }); return pts; };
    const curve = (a0: number, q0: number, a1: number, q1: number, bow: number) => { const x0 = Math.cos(a0) * q0, z0 = Math.sin(a0) * q0, x1 = Math.cos(a1) * q1, z1 = Math.sin(a1) * q1; return Array.from({ length: 11 }, (_, i): P2 => { const k = i / 10, w = Math.sin(k * Math.PI) * bow * (1 - k * 0.6); return [x0 + (x1 - x0) * k - (z1 - z0) * w, z0 + (z1 - z0) * k + (x1 - x0) * w]; }); };
    for (let d = 0; d < 6; d++) if (spec.roads & (1 << d)) { const a = -(Math.PI / 3) * d; this.gates.push(a); const pts = add(curve(a + (r() - 0.5) * 0.3, S * 0.8, a, APO, (r() - 0.5) * 0.12), 0.034, 0.072); this.ways.push(new Way(pts, (x, z) => this.flat(x, z, g(x, z)), spec.bridged.filter((q) => q === d), null, 0.05)); }
    if (this.gates.length < 2) for (const s of this.gates.length ? [Math.PI] : [0, Math.PI]) { const a = (this.gates[0] ?? turn + 0.4) + s; this.gates.push(a); add(curve(a, S * 0.8, a, this.at(a) + 0.02, 0.05), 0.03); }
    const ct = Math.cos(turn), st = Math.sin(turn), rot = (x: number, z: number): P2 => [x * ct + z * st, z * ct - x * st];
    if (spec.grid) for (let q = S - 0.03; q < R; q += 0.275) for (const s of [-1, 1]) for (const way of [0, 1]) this.lay(Array.from({ length: 25 }, (_, i) => { const u = (i / 24 - 0.5) * 2 * R; return way ? rot(u, s * q) : rot(s * q, u); }), 0.021);
    else for (let q = S + 0.285; q < R; q += 0.285) { const p1 = r() * 6, p2 = r() * 6; this.lay(Array.from({ length: 41 }, (_, i) => { const a = (i / 40) * 6.2832, w = q * (1 + 0.05 * Math.sin(2 * a + p1) + 0.035 * Math.sin(3 * a + p2)); return [Math.cos(a) * w, Math.sin(a) * w]; }), 0.021); }
    // Lanes where two gates lie far apart.
    if (!spec.grid) { const l = this.gates.map((a) => ((a % 6.2832) + 6.2832) % 6.2832).sort((a, b) => a - b); l.forEach((a, i) => { const next = i + 1 < l.length ? l[i + 1] : l[0] + 6.2832, n = Math.floor((next - a) / 1.15); for (let k = 1; k <= n; k++) { const q = a + ((next - a) * k) / (n + 1) + (r() - 0.5) * 0.15; if (this.at(q) > S + 0.12) add(curve(q, S * 0.9, q + (r() - 0.5) * 0.3, this.at(q) - 0.02, (r() - 0.5) * 0.15), 0.017); } }); }

    // Works of wonder take the best places before anybody else.
    for (let k = 0; k < Math.min(3, spec.wonders); k++) for (let t = 0; t < 12; t++) { const a = turn + 0.9 + k * 2.1 + t * 0.35, q = Math.min(this.at(a) - 0.12, R * 0.82), x = Math.cos(a) * q, z = Math.sin(a) * q; if (q < S + 0.1 || this.street(x, z) < 0.05) continue; this.wonders.push([x, z, a]); break; }
    // Plots along both sides of every street, the square first: whole houses, then sheds in the gaps.
    const ring: P2[] = Array.from({ length: 33 }, (_, i) => [Math.cos((i / 32) * 6.2832) * S, Math.sin((i / 32) * 6.2832) * S]);
    for (const k of [0.66, 0.6, 0.47]) {
      this.front(r, ring, 0.004, k, (f) => f < 1);
      for (const s of this.streets) this.front(r, s.pts, s.half, k, (f) => f < 1);
    }
    // Along the roads outside there are cottages, and behind them kitchen gardens.
    const out = (x: number, z: number) => APO - Math.max(...DIR.map(([a, c]) => a * x + c * z));
    const land = (x: number, z: number) => out(x, z) > 0.08 && [[0.06, 0], [-0.06, 0], [0, 0.06], [0, -0.06]].every(([a, c]) => g(x + a, z + c) > 0.13);
    if (!spec.walls || size > 0.5) for (const s of this.streets) if (s.end > 0.05) this.front(r, s.pts, 0.055, 0.5, (f, x, z) => f > (spec.walls ? 1.14 : 1.03) && land(x, z) && !spec.bridged.some((d) => x * DIR[d][0] + z * DIR[d][1] > 0.42 && Math.abs(z * DIR[d][0] - x * DIR[d][1]) < 0.2), 0.05);
    for (let k = 0; k < 70 && this.beds.length < 3 + size * 9; k++) {
      const a = r() * 6.2832, q = this.at(a) + 0.07 + r() * 0.24, x = Math.cos(a) * q, z = Math.sin(a) * q, b: Bed = { x, z, yaw: -a + (r() - 0.5) * 0.5, w: 0.11 + r() * 0.1, d: 0.09 + r() * 0.07, crop: Math.floor(r() * 4) };
      if (!land(x, z) || this.corners(b, 0.02).some(([u, v]) => this.street(u, v) < 0.03 || u * u + v * v < (this.at(Math.atan2(v, u)) + 0.02) ** 2 || !land(u, v)) || this.lots.some((l) => hits(l, b, 0.02)) || this.beds.some((l) => hits(l, b, 0.02))) continue;
      this.beds.push(b);
    }
    // Trees, wells and woodpiles in what is left.
    for (let k = 0; k < 260; k++) {
      const a = r() * 6.2832, q = Math.sqrt(r()) * (this.at(a) + (k % 3 ? 0 : 0.2)), x = Math.cos(a) * q, z = Math.sin(a) * q; if (this.street(x, z) < 0.022 || g(x, z) < 0.1 || out(x, z) < 0.05) continue;
      const near = this.gap(x, z); if (near < 0.035 || this.wonders.some(([u, v]) => Math.hypot(x - u, z - v) < 0.2) || this.beds.some((b) => hits(b, { x, z, yaw: 0, w: 0.04, d: 0.04 }, 0)) || this.greens.some(([u, v]) => Math.hypot(x - u, z - v) < 0.085)) continue;
      this.greens.push([x, z, near]);
    }
  }
  /** A street of the town's own: only the stretches that lie inside it. */
  private lay(p: P2[], half: number) { let run: P2[] = []; const end = () => { if (run.length > 2) this.streets.push({ pts: run, half, end: half }); run = []; }; for (const q of p) { if (Math.hypot(q[0], q[1]) < this.at(Math.atan2(q[1], q[0])) - 0.03 && Math.hypot(q[0], q[1]) > this.square * 0.9) run.push(q); else end(); } end(); }
  /** Houses with their doors to a street, on both sides, wherever there is room. */
  private front(r: () => number, p: P2[], half: number, k: number, may: (f: number, x: number, z: number) => boolean, gap = 0.006) {
    const S = [0]; for (let i = 1; i < p.length; i++) S.push(S[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    for (const side of [-1, 1]) for (let s = r() * 0.05; s < S[S.length - 1]; ) {
      const w = (0.2 + r() * 0.035) * k, d = 0.185 * k; let i = 1; while (i < p.length - 1 && S[i] < s) i++;
      const u = (s - S[i - 1]) / (S[i] - S[i - 1] || 1), dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * side, nz = (dx / l) * side, o = half + 0.007 + d / 2;
      const x = p[i - 1][0] + dx * u + nx * o, z = p[i - 1][1] + dz * u + nz * o, lot: Lot = { x, z, yaw: Math.atan2(-nx, -nz), w, d, k, f: Math.hypot(x, z) / this.at(Math.atan2(z, x)) };
      const c = this.corners(lot, 0), inside = lot.f < 1, ok = may(lot.f, x, z) && (!inside || c.every(([a, b]) => Math.hypot(a, b) < this.at(Math.atan2(b, a)) - 0.022)) && c.every(([a, b]) => this.street(a, b) > 0) && this.street(x, z) > d * 0.4 && !this.lots.some((q) => hits(q, lot, gap)) && !this.wonders.some(([a, b]) => Math.hypot(a - x, b - z) < 0.2 + d / 2);
      if (ok) { this.lots.push(lot); s += w + gap; } else s += 0.022;
    }
  }
  private corners(l: { x: number; z: number; yaw: number; w: number; d: number }, m: number): P2[] { const c = Math.cos(l.yaw), s = Math.sin(l.yaw), a = l.w / 2 + m, b = l.d / 2 + m; return ([[-a, -b], [a, -b], [a, b], [-a, b]] as P2[]).map(([u, v]) => [l.x + u * c + v * s, l.z - u * s + v * c]); }
  /** How far the town reaches at an angle. */
  at(a: number) { const f = ((((a / 6.2832) % 1) + 1) % 1) * RIM, i = Math.floor(f) % RIM, k = f - Math.floor(f); return this.rim[i] * (1 - k) + this.rim[(i + 1) % RIM] * k; }
  isWet(a: number) { return this.wet[Math.round((((a / 6.2832) % 1) + 1) % 1 * RIM) % RIM]; }
  /** Signed distance to the edge of the nearest street or the square; below zero on the pavement. */
  street(x: number, z: number) {
    let best = Math.hypot(x, z) - this.square;
    for (const s of this.streets) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], dx = s.pts[i + 1][0] - ax, dz = s.pts[i + 1][1] - az, k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); best = Math.min(best, Math.hypot(x - ax - dx * k, z - az - dz * k) - wide(s, (i + k) / (s.pts.length - 1))); }
    return best;
  }
  /** Distance to the wall of the nearest house. */
  gap(x: number, z: number) { let m = 9; for (const l of this.lots) m = Math.min(m, box(l, x, z)); return m; }
  /** Level ground under the town, down to the edge of the quay. */
  private flat(x: number, z: number, h: number) {
    const q = Math.hypot(x, z), a = Math.atan2(z, x), e = q - this.at(a), w = this.isWet(a) ? 1 - step(-0.005, 0.05, e) : 1 - step(-0.02, 0.24, e);
    return h + (this.level - h) * w * (this.isWet(a) ? 1 : 0.9);
  }
  grade(x: number, z: number, h: number) { h = this.flat(x, z, h); for (const w of this.ways) h = w.grade(x, z, h); return h; }

  /** The picture the ground shader lays on this tile: distance to a street, distance to the edge of town, garden rows, distance to a wall. */
  paint(out: Uint8Array, from: number, n: number) {
    const px = SPAN / n, at = (i: number) => (i + 0.5) * px - SPAN / 2, st = new Float32Array(n * n).fill(0.1), wall = new Float32Array(n * n).fill(0.08), bed = new Float32Array(n * n);
    const each = (x0: number, x1: number, z0: number, z1: number, f: (i: number, x: number, z: number) => void) => { const lo = (v: number) => Math.max(0, Math.floor((v + SPAN / 2) / px)), hi = (v: number) => Math.min(n - 1, Math.ceil((v + SPAN / 2) / px)); for (let j = lo(z0); j <= hi(z1); j++) for (let i = lo(x0); i <= hi(x1); i++) f(j * n + i, at(i), at(j)); };
    const S = this.square; each(-S - 0.1, S + 0.1, -S - 0.1, S + 0.1, (i, x, z) => { st[i] = Math.max(-0.1, Math.min(st[i], Math.hypot(x, z) - S)); });
    for (const s of this.streets) for (let q = 0; q + 1 < s.pts.length; q++) { const [ax, az] = s.pts[q], [bx, bz] = s.pts[q + 1], dx = bx - ax, dz = bz - az, m = 0.1 + s.end, L = dx * dx + dz * dz || 1; each(Math.min(ax, bx) - m, Math.max(ax, bx) + m, Math.min(az, bz) - m, Math.max(az, bz) + m, (i, x, z) => { const k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)); st[i] = Math.min(st[i], Math.hypot(x - ax - dx * k, z - az - dz * k) - wide(s, (q + k) / (s.pts.length - 1))); }); }
    for (const l of this.lots) each(l.x - 0.2, l.x + 0.2, l.z - 0.2, l.z + 0.2, (i, x, z) => { wall[i] = Math.min(wall[i], box(l, x, z)); });
    for (const b of this.beds) { const c = Math.cos(b.yaw), s = Math.sin(b.yaw); each(b.x - 0.2, b.x + 0.2, b.z - 0.2, b.z + 0.2, (i, x, z) => { const v = (x - b.x) * s + (z - b.z) * c; bed[i] = Math.max(bed[i], step(0.012, -0.012, box(b, x, z)) * (0.72 + 0.28 * Math.cos((v / 0.04) * 6.2832))); }); }
    each(-1, 1, -1, 1, (i, x, z) => { const o = from + i * 4, b8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))); out[o] = b8(st[i] * 5 + 0.5); out[o + 1] = b8((Math.hypot(x, z) - this.at(Math.atan2(z, x))) * 2 + 0.5); out[o + 2] = b8(bed[i]); out[o + 3] = b8(wall[i] / 0.08); });
  }
}
const wide = (s: Street, k: number) => s.half + (s.end - s.half) * step(0.45, 1, k);
type Box = { x: number; z: number; yaw: number; w: number; d: number };
const box = (l: Box, x: number, z: number) => { const c = Math.cos(l.yaw), s = Math.sin(l.yaw), dx = x - l.x, dz = z - l.z, u = Math.abs(dx * c - dz * s) - l.w / 2, v = Math.abs(dx * s + dz * c) - l.d / 2; return u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v); };
/** Whether two boxes come closer than `gap` (separating axes). */
function hits(a: Box, b: Box, gap: number) {
  const dx = b.x - a.x, dz = b.z - a.z; if (dx * dx + dz * dz > ((a.w + a.d + b.w + b.d) / 2 + gap) ** 2) return false;
  for (const q of [a, b]) for (const t of [0, Math.PI / 2]) {
    const ux = Math.cos(q.yaw + t), uz = -Math.sin(q.yaw + t), r = (l: Box) => (Math.abs(ux * Math.cos(l.yaw) - uz * Math.sin(l.yaw)) * l.w + Math.abs(ux * Math.sin(l.yaw) + uz * Math.cos(l.yaw)) * l.d) / 2;
    if (Math.abs(dx * ux + dz * uz) > r(a) + r(b) + gap) return false;
  }
  return true;
}
