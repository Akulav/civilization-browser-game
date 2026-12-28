// A tiny modelling kit: shapes with vertex colours baked into one buffer, so a whole
// neighbourhood of huts and fences costs a single draw call. Things that repeat by the
// hundred (trees, grass, boulders) are only noted down here and drawn as instances.
import * as THREE from "three";
import { type Level, type Shape, shapes } from "./shapes.ts";
import { isRound, SKIN, type Skin as Stuff, skinOf } from "./skins.ts";
export type { Level, Shape };

const cache = new Map<number, THREE.Color>();
export const lin = (c: number) => {
  let v = cache.get(c);
  if (!v) cache.set(c, (v = new THREE.Color(c)));
  return v;
};
export const hexColor = (s: string) => parseInt(s.slice(1), 16);
/** Mix two sRGB hex colours. */
export function mix(a: number, b: number, t: number) {
  const f = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
  return f(16) | f(8) | f(0);
}

export interface Put { x?: number; y?: number; z?: number; s?: number; sx?: number; sy?: number; sz?: number; ry?: number; rx?: number; rz?: number; ao?: number; sway?: number; glow?: number;
  /** What it is made of, when shape and colour would guess wrong. */ of?: Stuff;
  /** For slices of one long thing: how far along its x this slice sits, so that the picture runs on. */ along?: number }

/** One station along a tube: centre, half height, half width, and its colour when that changes. */
export type Ring = [x: number, y: number, z: number, up: number, side: number, color?: number];
export interface Skin {
  /** Colour of the underside: bellies are paler than backs. */
  under?: number;
  /** Which way is sideways; along z unless the tube itself runs that way. */
  side?: [number, number, number];
  /** 0 smooth, 1 strongly mottled. */
  mottle?: number;
  sway?: number; glow?: number; ao?: number;
  /** Changes the outline: angle (0 is up), place along the tube (0..1). Returns a factor. */
  shape?: (a: number, u: number) => number;
  seg?: number;
  /** Cut the ends straight instead of rounding them: hems, boots, sleeves. */
  flat?: boolean;
  /** What it is made of. */
  of?: Stuff;
}
/** One point of a sheet: where, its linear colour, how much it glows and sways. */
export type Dab = [x: number, y: number, z: number, color: readonly number[], glow?: number, sway?: number];
/** What moves together: one soldier, a horse with its rider, a gun. `free` ones find their own way, the rest stay fixed to the figure. */
export interface Actor { x: number; z: number; kind: 0 | 1 | 2 }

/** Growing typed storage: a city block runs to hundreds of thousands of vertices. */
class Pool {
  pos = new Float32Array(3 * 4096); nor = new Int8Array(4 * 4096); col = new Uint8Array(4 * 4096); aux = new Uint8Array(4 * 4096); pin = new Float32Array(3 * 4096); loc = new Int16Array(4 * 4096); n = 0;
  idx = new Uint32Array(3 * 8192); m = 0;
  room(v: number, i: number) {
    if ((this.n + v) * 3 > this.pos.length) {
      const c = Math.max(this.n + v, (this.pos.length / 3) * 2), g = <A extends Float32Array | Int8Array | Uint8Array | Int16Array>(a: A, b: A) => { b.set(a as never); return b; };
      this.pos = g(this.pos, new Float32Array(c * 3)); this.nor = g(this.nor, new Int8Array(c * 4)); this.col = g(this.col, new Uint8Array(c * 4)); this.aux = g(this.aux, new Uint8Array(c * 4)); this.pin = g(this.pin, new Float32Array(c * 3)); this.loc = g(this.loc, new Int16Array(c * 4));
    }
    if (this.m + i > this.idx.length) { const b = new Uint32Array(Math.max(this.m + i, this.idx.length * 2)); b.set(this.idx); this.idx = b; }
  }
}
/** Places on a piece are stored as whole numbers, this many to one unit of the world. */
const LOC = 4096;
/** The same small shift for the same spot, so that neighbours do not show the same stones. */
const noiseless = (x: number, z: number) => { const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return h - Math.floor(h); };
/** Where copies of one model stand: x, y, z, yaw, scale, height scale, then a colour. */
export const PLANT = 9;

const SIMPLE = new Set<Shape>(["ball", "cyl", "taper", "flare", "cone", "limb", "box", "ring", "dome"]);
const ROOFS = new Set<Shape>(["roof", "hip", "spire", "gable", "pyramid", "rock", "rock2"]);
export class Builder {
  private q = new Pool();
  /** Instances by model name. */
  readonly plants = new Map<string, number[]>();
  /** The body and moving part that following pieces belong to (see PART in shade.ts). */
  body = 0;
  part = 0;
  /** Everyone in this model, by body number. Number 0 is the figure itself. */
  readonly actors: Actor[] = [{ x: 0, z: 0, kind: 0 }];
  private pin: [number, number, number] = [0, 0, 0];
  private jointed = false;
  /** How this figure strikes: 0 swings, 1 thrusts, 2 draws a bow, 3 fires a gun, 4 is unarmed. */
  style = 4;
  /** Passengers and deck cargo: no joints and no walking about. */
  still = false;
  /** Figures and animals: cloth, leather and iron instead of walls and roofs. */
  doll = false;
  /** Everything put down from here on is made of this, whatever it looks like. */
  of: Stuff | null = null;
  /** What the people here build with instead: mud where others use timber, glazed tiles where others use straw. */
  local: Partial<Record<number, Stuff>> | null = null;
  /** Says no to plants where something was built (in the frame the model is drawn in). */
  grows: ((x: number, z: number) => boolean) | null = null;
  // Current group frame.
  private o = { x: 0, y: 0, z: 0, c: 1, s: 0, k: 1, a: 0 };
  private set: ReturnType<typeof shapes>;
  readonly level: Level;
  /** `unit`: how large one unit ends up in the world, for models that are scaled where they stand. */
  private unit: number;
  constructor(level: Level = 0, unit = 1) { this.unit = unit; this.level = level; this.set = shapes(level); }
  /** Rivets and petals do not need the triangles a boulder does. */
  private pick(shape: Shape, a: number, b: number, c: number) {
    if (!this.level) return this.set[shape];
    const mid = (a + b + c - Math.max(a, b, c) - Math.min(a, b, c)) * this.o.k * this.unit;
    if (!SIMPLE.has(shape)) return mid < 0.2 && ROOFS.has(shape) ? shapes(mid < 0.05 ? 0 : 1)[shape] : this.set[shape];
    return mid < 0.03 ? shapes(0)[shape] : mid < 0.1 ? shapes(1)[shape] : this.set[shape];
  }

  /** Runs `f` in a local frame: moved, turned about y and scaled. */
  at(x: number, y: number, z: number, yaw: number, k: number, f: () => void) {
    const p = this.o, c = Math.cos(yaw), s = Math.sin(yaw);
    this.o = {
      x: p.x + p.k * (x * p.c + z * p.s), y: p.y + p.k * y, z: p.z + p.k * (z * p.c - x * p.s),
      c: p.c * c - p.s * s, s: p.s * c + p.c * s, k: p.k * k, a: p.a + yaw,
    };
    f();
    this.o = p;
  }
  /** Where the current frame has its middle. */
  get origin(): [number, number] { return [this.o.x, this.o.z]; }
  /** Starts a new body at a place in the current frame: 1 walks, 2 rides, 0 stays put. */
  actor(x: number, z: number, kind: 0 | 1 | 2 = 1) {
    if (this.still) return 0;
    const o = this.o;
    this.actors.push({ x: o.x + o.k * (x * o.c + z * o.s), z: o.z + o.k * (z * o.c - x * o.s), kind });
    return (this.body = this.actors.length - 1);
  }
  /** Everything drawn in `f` hangs from a joint and moves the way `part` says (see PART in shade.ts). */
  joint(part: number, x: number, y: number, z: number, f: () => void) {
    if (this.still) return f();
    const o = this.o, was = this.part, pin = this.pin;
    this.jointed = true;
    this.part = part; this.pin = [o.x + o.k * (x * o.c + z * o.s), o.y + o.k * y, o.z + o.k * (z * o.c - x * o.s)];
    f();
    this.part = was; this.pin = pin;
  }
  /** A smooth skin drawn over rings: necks, trunks, bellies, sleeves. The ends close by themselves. */
  tube(color: number, rings: Ring[], q: Skin = {}) {
    const L = this.level, sub = [2, 4, 7][L], size = Math.max(...rings.map((e) => Math.max(e[3], e[4]))) * this.o.k * this.unit, seg = q.seg ?? (L === 0 ? 6 : size < 0.012 ? 6 : size < 0.03 ? 10 : L === 1 ? 14 : 22);
    const fine = size < 0.012 ? Math.min(3, sub) : sub, N = rings.length, cols = rings.map((e) => lin(e[5] ?? color)), under = q.under === undefined ? null : lin(q.under), Z = q.side ?? [0, 0, 1];
    // Stations between the rings follow a Catmull-Rom curve, so few rings make a long clean line.
    const st: number[][] = [], cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    for (let i = 0; i < N - 1; i++) for (let k = 0; k < fine + (i === N - 2 ? 1 : 0); k++) {
      const t = k / fine, A = rings[Math.max(0, i - 1)], B = rings[i], C = rings[i + 1], D = rings[Math.min(N - 1, i + 2)], v = [0, 1, 2, 3, 4].map((e) => cr(A[e]!, B[e]!, C[e]!, D[e]!, t));
      v[3] = Math.max(0.0004, v[3]); v[4] = Math.max(0.0004, v[4]);
      st.push([...v, cols[i].r + (cols[i + 1].r - cols[i].r) * t, cols[i].g + (cols[i + 1].g - cols[i].g) * t, cols[i].b + (cols[i + 1].b - cols[i].b) * t]);
    }
    // Round caps: two shrinking stations at each end.
    const cap = (e: number[], n: number[], s: number) => { const d = [e[0] - n[0], e[1] - n[1], e[2] - n[2]], l = Math.hypot(d[0], d[1], d[2]) || 1, m = Math.min(e[3], e[4]) * (q.flat ? 0.06 : 1); return [e[0] + (d[0] / l) * m * s, e[1] + (d[1] / l) * m * s, e[2] + (d[2] / l) * m * s]; };
    const h = st[0], t = st[st.length - 1], c0 = [0.62, 0.95].map((s, i) => [...cap(h, st[1], s), h[3] * [0.72, 0.02][i], h[4] * [0.72, 0.02][i], h[5], h[6], h[7]]), c1 = [0.62, 0.95].map((s, i) => [...cap(t, st[st.length - 2], s), t[3] * [0.72, 0.02][i], t[4] * [0.72, 0.02][i], t[5], t[6], t[7]]);
    const all = [c0[1], c0[0], ...st, ...c1], M = all.length, W = seg + 1, b = this.q, base = b.n, o = this.o;
    b.room(M * W, (M - 1) * seg * 6);
    const pos = new Float32Array(M * W * 3), dir = new Float32Array(M * W);
    for (let i = 0; i < M; i++) {
      const a = all[Math.max(0, i - 1)], e = all[Math.min(M - 1, i + 1)], p = all[i];
      let tx = e[0] - a[0], ty = e[1] - a[1], tz = e[2] - a[2]; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      // Up is square to both the way along and sideways.
      let ux = Z[1] * tz - Z[2] * ty, uy = Z[2] * tx - Z[0] * tz, uz = Z[0] * ty - Z[1] * tx; const m = Math.hypot(ux, uy, uz) || 1; ux /= m; uy /= m; uz /= m;
      const sx = ty * uz - tz * uy, sy = tz * ux - tx * uz, sz = tx * uy - ty * ux;
      for (let s = 0; s <= seg; s++) {
        const an = ((s % seg) / seg) * Math.PI * 2, f = q.shape ? q.shape(an, i / (M - 1)) : 1, cu = Math.cos(an) * p[3] * f, cs = Math.sin(an) * p[4] * f, w = (i * W + s) * 3;
        pos[w] = p[0] + ux * cu + sx * cs; pos[w + 1] = p[1] + uy * cu + sy * cs; pos[w + 2] = p[2] + uz * cu + sz * cs; dir[i * W + s] = Math.cos(an);
      }
    }
    const { sway = 0, glow = 0, ao = 0.8, mottle = 0 } = q, G = Math.min(255, Math.round(glow * 127)), stuff = q.of ?? this.of, made = stuff ? SKIN[stuff] : sway && !glow && !this.doll ? SKIN.linen : 0, K = LOC * o.k * this.unit;
    for (let i = 0; i < M; i++) for (let s = 0; s <= seg; s++) {
      const w = i * W + s, at = (ii: number, ss: number) => (Math.min(M - 1, Math.max(0, ii)) * W + ((ss + seg) % seg)) * 3, i0 = at(i - 1, s), i1 = at(i + 1, s), s0 = at(i, s - 1), s1 = at(i, s + 1);
      const ax = pos[i1] - pos[i0], ay = pos[i1 + 1] - pos[i0 + 1], az = pos[i1 + 2] - pos[i0 + 2], bx = pos[s1] - pos[s0], by = pos[s1 + 1] - pos[s0 + 1], bz = pos[s1 + 2] - pos[s0 + 2];
      let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax; const p = all[i], ox = pos[w * 3] - p[0], oy = pos[w * 3 + 1] - p[1], oz = pos[w * 3 + 2] - p[2];
      if (nx * ox + ny * oy + nz * oz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      if (i === 0 || i === M - 1) { const o2 = all[i ? M - 2 : 1]; nx = p[0] - o2[0]; ny = p[1] - o2[1]; nz = p[2] - o2[2]; } // the very tip faces straight out
      const l = 127 / (Math.hypot(nx, ny, nz) || 1), v = base + w, X = pos[w * 3], Y = pos[w * 3 + 1], Q = pos[w * 3 + 2];
      b.pos[v * 3] = o.x + o.k * (X * o.c + Q * o.s); b.pos[v * 3 + 1] = o.y + o.k * Y; b.pos[v * 3 + 2] = o.z + o.k * (Q * o.c - X * o.s);
      b.nor[v * 4] = (nx * o.c + nz * o.s) * l; b.nor[v * 4 + 1] = ny * l; b.nor[v * 4 + 2] = (nz * o.c - nx * o.s) * l;
      const d = dir[w], k = under ? Math.min(1, Math.max(0, (-d - 0.05) * 1.5)) : 0, spot = mottle ? 1 - mottle * 0.5 * (0.5 + 0.5 * Math.sin(i * 1.7 + s * 2.3) * Math.sin(i * 0.9 - s * 1.1 + 2)) : 1, e = (ao + (1 - ao) * (0.5 + 0.5 * d)) * spot * 255;
      b.col[v * 4] = Math.min(255, (p[5] + ((under?.r ?? 0) - p[5]) * k) * e + 0.5); b.col[v * 4 + 1] = Math.min(255, (p[6] + ((under?.g ?? 0) - p[6]) * k) * e + 0.5); b.col[v * 4 + 2] = Math.min(255, (p[7] + ((under?.b ?? 0) - p[7]) * k) * e + 0.5); b.col[v * 4 + 3] = 255;
      b.aux[v * 4] = Math.min(255, Math.max(0, (sway * i * 127) / M)); b.aux[v * 4 + 1] = G; b.aux[v * 4 + 2] = this.body; b.aux[v * 4 + 3] = this.part;
      b.pin.set(this.pin, v * 3); b.loc[v * 4] = X * K; b.loc[v * 4 + 1] = Y * K; b.loc[v * 4 + 2] = Q * K; b.loc[v * 4 + 3] = made;
      if (i && s) { const c = v - W - 1; b.idx[b.m++] = c; b.idx[b.m++] = c + 1; b.idx[b.m++] = v; b.idx[b.m++] = c; b.idx[b.m++] = v; b.idx[b.m++] = v - 1; }
    }
    b.n += M * W;
    // Sideways may point either way; keep the outside facing out.
    const P = b.pos, I = b.idx, from = b.m - (M - 1) * seg * 6, mid = from + Math.floor(((M - 1) * seg * 0.5)) * 6, [i0, i1, i2] = [I[mid], I[mid + 1], I[mid + 2]];
    const e1 = [0, 1, 2].map((c) => P[i1 * 3 + c] - P[i0 * 3 + c]), e2 = [0, 1, 2].map((c) => P[i2 * 3 + c] - P[i0 * 3 + c]), nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (nn[0] * b.nor[i0 * 4] + nn[1] * b.nor[i0 * 4 + 1] + nn[2] * b.nor[i0 * 4 + 2] < 0) for (let i = from; i < b.m; i += 3) { const x = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = x; }
  }
  /** Any skin at all: `f` gives a place, a linear colour, a glow and a sway for each (u, v) of a grid.
   *  `loop` joins the two v edges, `solid` turns the outside away from the middle instead of up. */
  sheet(nu: number, nv: number, f: (u: number, v: number) => Dab, q: { loop?: boolean; solid?: boolean } = {}) {
    const W = nv + 1, H = nu + 1, b = this.q, base = b.n, o = this.o, P = new Float32Array(W * H * 3), N = new Float32Array(W * H * 3);
    b.room(W * H, nu * nv * 6);
    let mx = 0, my = 0, mz = 0;
    for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) {
      const w = i * W + j, v = base + w;
      if (q.loop && j === nv) { P.copyWithin(w * 3, (w - nv) * 3, (w - nv) * 3 + 3); b.col.copyWithin(v * 4, (v - nv) * 4, (v - nv) * 4 + 4); b.aux.copyWithin(v * 4, (v - nv) * 4, (v - nv) * 4 + 4); }
      else {
        const [x, y, z, c, glow = 0, sway = 0] = f(i / nu, j / nv);
        P[w * 3] = x; P[w * 3 + 1] = y; P[w * 3 + 2] = z;
        for (let k = 0; k < 3; k++) b.col[v * 4 + k] = Math.min(255, Math.max(0, c[k] * 255 + 0.5));
        b.col[v * 4 + 3] = 255; b.aux[v * 4] = Math.min(255, sway * 127); b.aux[v * 4 + 1] = Math.min(255, glow * 127); b.aux[v * 4 + 2] = this.body; b.aux[v * 4 + 3] = this.part;
      }
      mx += P[w * 3]; my += P[w * 3 + 1]; mz += P[w * 3 + 2];
    }
    mx /= W * H; my /= W * H; mz /= W * H;
    const from = b.m; let out = 0;
    const tri = (a: number, c: number, d: number) => {
      const A = a * 3, C = c * 3, D = d * 3, e0 = P[C] - P[A], e1 = P[C + 1] - P[A + 1], e2 = P[C + 2] - P[A + 2], g0 = P[D] - P[A], g1 = P[D + 1] - P[A + 1], g2 = P[D + 2] - P[A + 2];
      const x = e1 * g2 - e2 * g1, y = e2 * g0 - e0 * g2, z = e0 * g1 - e1 * g0;
      for (const w of [A, C, D]) { N[w] += x; N[w + 1] += y; N[w + 2] += z; }
      out += q.solid ? x * (P[A] - mx) + y * (P[A + 1] - my) + z * (P[A + 2] - mz) : y;
      b.idx[b.m++] = base + a; b.idx[b.m++] = base + c; b.idx[b.m++] = base + d;
    };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const w = i * W + j; tri(w, w + W, w + W + 1); tri(w, w + W + 1, w + 1); }
    if (q.loop) for (let i = 0; i < H; i++) for (let k = 0; k < 3; k++) { const a = i * W * 3 + k, e = a + nv * 3, s = N[a] + N[e]; N[a] = N[e] = s; }
    // Where a whole row meets in one point, everybody shares one normal.
    for (const i of [0, nu]) { const a = i * W * 3, e = a + Math.floor(nv / 2) * 3; if (Math.hypot(P[a] - P[e], P[a + 1] - P[e + 1], P[a + 2] - P[e + 2]) < 1e-5) for (let k = 0; k < 3; k++) { let s = 0; for (let j = 0; j < W; j++) s += N[a + j * 3 + k]; for (let j = 0; j < W; j++) N[a + j * 3 + k] = s; } }
    const S = out < 0 ? -1 : 1, made = this.of ? SKIN[this.of] : 0, K = LOC * o.k * this.unit;
    if (S < 0) for (let i = from; i < b.m; i += 3) { const x = b.idx[i + 1]; b.idx[i + 1] = b.idx[i + 2]; b.idx[i + 2] = x; }
    for (let w = 0; w < W * H; w++) {
      const v = base + w, x = P[w * 3], y = P[w * 3 + 1], z = P[w * 3 + 2], nx = N[w * 3], ny = N[w * 3 + 1], nz = N[w * 3 + 2], l = (127 * S) / (Math.hypot(nx, ny, nz) || 1);
      b.pos[v * 3] = o.x + o.k * (x * o.c + z * o.s); b.pos[v * 3 + 1] = o.y + o.k * y; b.pos[v * 3 + 2] = o.z + o.k * (z * o.c - x * o.s);
      b.nor[v * 4] = (nx * o.c + nz * o.s) * l; b.nor[v * 4 + 1] = ny * l; b.nor[v * 4 + 2] = (nz * o.c - nx * o.s) * l;
      if (this.jointed) b.pin.set(this.pin, v * 3);
      b.loc[v * 4] = x * K; b.loc[v * 4 + 1] = y * K; b.loc[v * 4 + 2] = z * K; b.loc[v * 4 + 3] = made;
    }
    b.n += W * H;
  }
  /** Stands a copy of a shared model here. `tint` multiplies its colours. */
  plant(model: string, x: number, y: number, z: number, yaw: number, s: number, tint: [number, number, number] = [1, 1, 1], tall = 1) {
    const o = this.o;
    if (this.grows && !this.grows(o.x + o.k * (x * o.c + z * o.s), o.z + o.k * (z * o.c - x * o.s))) return;
    let l = this.plants.get(model);
    if (!l) this.plants.set(model, (l = []));
    l.push(o.x + o.k * (x * o.c + z * o.s), o.y + o.k * y, o.z + o.k * (z * o.c - x * o.s), o.a + yaw, s * o.k, s * o.k * tall, tint[0], tint[1], tint[2]);
  }

  put(shape: Shape, color: number, q: Put = {}) {
    const t = this.pick(shape, q.sx ?? q.s ?? 1, q.sy ?? q.s ?? 1, q.sz ?? q.s ?? 1), b = this.q, c = lin(color), o = this.o, nv = t.p.length / 3, base = b.n;
    b.room(nv, t.i.length);
    const { x = 0, y = 0, z = 0, s = 1, ry = 0, rx = 0, rz = 0, ao = 0.72, sway = 0, glow = 0 } = q;
    const sx = q.sx ?? s, sy = q.sy ?? s, sz = q.sz ?? s, cy = Math.cos(ry), sY = Math.sin(ry), cx = Math.cos(rx), sX = Math.sin(rx), cz = Math.cos(rz), sZ = Math.sin(rz);
    // Rows of the turn: about x, then z, then y, then the group's own yaw.
    const a00 = cz, a01 = -sZ * cx, a02 = sZ * sX, m10 = sZ, m11 = cz * cx, m12 = -cz * sX, a21 = sX, a22 = cx;
    const b00 = a00 * cy, b01 = a01 * cy + a21 * sY, b02 = a02 * cy + a22 * sY, b20 = -a00 * sY, b21 = a21 * cy - a01 * sY, b22 = a22 * cy - a02 * sY;
    const m00 = b00 * o.c + b20 * o.s, m01 = b01 * o.c + b21 * o.s, m02 = b02 * o.c + b22 * o.s, m20 = b20 * o.c - b00 * o.s, m21 = b21 * o.c - b01 * o.s, m22 = b22 * o.c - b02 * o.s;
    const X = o.x + o.k * (x * o.c + z * o.s), Y = o.y + o.k * y, Z = o.z + o.k * (z * o.c - x * o.s), k = o.k, P = b.pos, N = b.nor, C = b.col, A = b.aux, D = b.loc, g = Math.min(255, Math.round(glow * 127));
    // What it is made of, and where on the piece each point lies. Grain and boards run along the longest side.
    const K = o.k * this.unit, ex = sx * K, ey = sy * K, ez = sz * K, mid = ex + ey + ez - Math.max(ex, ey, ez) - Math.min(ex, ey, ez), stuff = q.of ?? this.of, usual = stuff ? SKIN[stuff] : skinOf(shape, color, mid, sway, glow, this.doll), swap = this.local && !stuff && mid > 0.035 ? this.local[usual] : undefined, made = swap ? SKIN[swap] : usual;
    const turn = made !== SKIN.planks || ey >= ex && ey >= ez ? 0 : ex >= ez ? 1 : 2, round = isRound(shape) && made !== SKIN.crag && !turn ? 32 : 0, code = made + round, F = LOC * K, o1 = made && q.along === undefined ? Math.floor(noiseless(X, Z) * 4096) : 0, o0 = q.along === undefined ? 0 : ((q.along * K) % 6) * LOC;
    for (let i = 0; i < nv; i++) {
      const i3 = i * 3, ly = t.p[i3 + 1], px = t.p[i3] * sx, py = ly * sy, pz = t.p[i3 + 2] * sz, w = base + i, w3 = w * 3, w4 = w * 4;
      P[w3] = X + k * (m00 * px + m01 * py + m02 * pz); P[w3 + 1] = Y + k * (m10 * px + m11 * py + m12 * pz); P[w3 + 2] = Z + k * (m20 * px + m21 * py + m22 * pz);
      const nx = t.n[i3] / sx, ny = t.n[i3 + 1] / sy, nz = t.n[i3 + 2] / sz, l = 127 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      N[w4] = (m00 * nx + m01 * ny + m02 * nz) * l; N[w4 + 1] = (m10 * nx + m11 * ny + m12 * nz) * l; N[w4 + 2] = (m20 * nx + m21 * ny + m22 * nz) * l;
      // Darker toward the base: a cheap, warm contact shadow.
      const e = (ao + (1 - ao) * Math.min(1, Math.max(0, ly))) * (t.c ? t.c[i] : 1) * 255;
      C[w4] = Math.min(255, c.r * e + 0.5); C[w4 + 1] = Math.min(255, c.g * e + 0.5); C[w4 + 2] = Math.min(255, c.b * e + 0.5); C[w4 + 3] = 255;
      A[w4] = Math.min(255, Math.max(0, sway * ly * 127)); A[w4 + 1] = g; A[w4 + 2] = this.body; A[w4 + 3] = this.part;
      if (made) { const q0 = px * F + o0, q1 = py * F, q2 = pz * F; if (turn === 1) { D[w4] = q1; D[w4 + 1] = q0 + o1; D[w4 + 2] = q2; } else if (turn === 2) { D[w4] = q0; D[w4 + 1] = q2 + o1; D[w4 + 2] = q1; } else { D[w4] = q0; D[w4 + 1] = q1 + o1; D[w4 + 2] = q2; } }
      D[w4 + 3] = code;
      if (this.jointed) { b.pin[w3] = this.pin[0]; b.pin[w3 + 1] = this.pin[1]; b.pin[w3 + 2] = this.pin[2]; }
    }
    for (let i = 0; i < t.i.length; i++) b.idx[b.m + i] = base + t.i[i];
    b.n += nv; b.m += t.i.length;
  }
  /** A limb between two points. */
  bone(color: number, a: [number, number, number], e: [number, number, number], r: number, q: Put = {}, shape: Shape = "limb") {
    const dx = e[0] - a[0], dy = e[1] - a[1], dz = e[2] - a[2], len = Math.hypot(dx, dy, dz) || 1e-4;
    this.put(shape, color, { x: a[0], y: a[1], z: a[2], sx: r * 2, sy: len, sz: r * 2, ry: Math.atan2(-dz, dx), rz: -Math.acos(Math.max(-1, Math.min(1, dy / len))), ...q });
  }

  /** A strip through points, draped by the caller. `w` is the half width. */
  ribbon(pts: [number, number, number][], w: number, color: number) {
    const b = this.q, c = lin(color), o = this.o;
    b.room(pts.length * 2, pts.length * 6);
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], e = pts[Math.min(pts.length - 1, i + 1)], dx = e[0] - a[0], dz = e[2] - a[2], l = Math.hypot(dx, dz) || 1;
      for (const s of [-1, 1]) {
        const n = b.n++, x = p[0] + (s * w * -dz) / l, z = p[2] + (s * w * dx) / l;
        b.pos.set([o.x + o.k * (x * o.c + z * o.s), o.y + o.k * p[1], o.z + o.k * (z * o.c - x * o.s)], n * 3);
        b.nor.set([0, 127, 0, 0], n * 4); b.col.set([c.r * 255, c.g * 255, c.b * 255, 255], n * 4); b.aux.set([0, 0, 0, 0], n * 4); b.loc.set([0, 0, 0, 0], n * 4);
      }
      if (i) { const k = b.n - 2; b.idx.set([k - 2, k - 1, k, k - 1, k + 1, k], b.m); b.m += 6; }
    });
  }

  get empty() { return !this.q.m; }
  get triangles() { return this.q.m / 3; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), b = this.q, n = b.n;
    g.setAttribute("position", new THREE.BufferAttribute(b.pos.slice(0, n * 3), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(b.nor.slice(0, n * 4), 4, true));
    g.setAttribute("color", new THREE.BufferAttribute(b.col.slice(0, n * 4), 4, true));
    g.setAttribute("aux", new THREE.BufferAttribute(b.aux.slice(0, n * 4), 4, true));
    g.setAttribute("loc", new THREE.BufferAttribute(b.loc.slice(0, n * 4), 4));
    if (this.jointed) g.setAttribute("pin", new THREE.BufferAttribute(b.pin.slice(0, n * 3), 3));
    g.userData = { actors: this.actors, style: this.style };
    g.setIndex(new THREE.BufferAttribute(b.idx.slice(0, b.m), 1));
    g.computeBoundingSphere();
    return g;
  }
}
