// The landscape: one triangular lattice over the whole (wrapping) world, whose nodes fall
// exactly on hex centres and corners. Heights and colours are pure functions of nearby
// tiles, so only the area around a change is ever recomputed.
import * as THREE from "three";
import type { RulesetSrc, TileRow, View } from "../types";
import type { Cut } from "./colossi.ts";
import type { Site } from "./site.ts";
import { Grid, SQ3 } from "./hex.ts";
import { hash, vnoise } from "./noise.ts";

const SEA = 0;
export class Terrain {
  /** Lattice steps per hex side. */
  readonly n: number;
  readonly nk: number;
  readonly nj: number;
  readonly s: number;
  readonly dx: number;
  /** The finished ground, and the land as nature left it. */
  height: Float32Array;
  private wild: Float32Array;
  private rgb: Float32Array;
  private mat: Float32Array;
  private kind: number[][];
  /** What people did to the ground, by tile. */
  sites = new Map<number, Site>();
  /** Ground that mega projects dig away, by tile. */
  cuts = new Map<number, Cut[]>();
  private water: boolean[];
  private deep: boolean[];
  private dry: boolean[];
  private icy: boolean[];
  private tint: THREE.Color[];
  private feat: Map<number, [THREE.Color, number]>;
  /** Features whose model brings its own mountain. */
  private sculpted: Set<number>;

  constructor(readonly grid: Grid, src: RulesetSrc, detail: number) {
    this.n = detail;
    this.s = 1 / detail;
    this.dx = (SQ3 / 2) * this.s;
    this.nk = 2 * detail * grid.w;
    this.nj = Math.round((1.5 * (grid.h - 1) + 2) * detail) + 2;
    this.height = new Float32Array(this.nk * this.nj); this.wild = new Float32Array(this.nk * this.nj);
    this.rgb = new Float32Array(this.nk * this.nj * 3);
    this.mat = new Float32Array(this.nk * this.nj * 4);
    // Dry grass, sand, (unused), lasting snow.
    const KIND: Record<string, number[]> = { plains: [0.8, 0, 0, 0], desert: [1, 1, 0, 0], tundra: [0.85, 0, 0, 0.12], snow: [0.5, 0, 0, 1] };
    this.kind = src.terrain.terrain.map((t) => KIND[t.id] ?? [0, 0, 0, 0]);
    this.water = src.terrain.terrain.map((t) => t.water);
    this.dry = src.terrain.terrain.map((t) => t.id === "desert");
    this.icy = src.terrain.terrain.map((t) => t.id === "snow");
    this.deep = src.terrain.terrain.map((t) => t.deep);
    this.tint = src.terrain.terrain.map((t) => new THREE.Color(t.color));
    this.sculpted = new Set(src.terrain.feature.flatMap((x, i) => (x.natural_wonder && ["emberhorn", "aurora_spire"].includes(x.id) ? [i] : [])));
    const f = (id: string, c: string, a: number): [number, [THREE.Color, number]][] => {
      const i = src.terrain.feature.findIndex((x) => x.id === id);
      return i < 0 ? [] : [[i, [new THREE.Color(c), a]]];
    };
    this.feat = new Map([...f("forest", "#4c7434", 0.6), ...f("jungle", "#3f7a2e", 0.7), ...f("marsh", "#5b6b3c", 0.75), ...f("floodplain", "#7fa53f", 0.7), ...f("oasis", "#8fae55", 0.35)]);
  }

  x = (k: number) => k * this.dx;
  z = (k: number, j: number) => (j + (k & 1) * 0.5) * this.s - 1;
  private id = (k: number, j: number) => (((k % this.nk) + this.nk) % this.nk) * this.nj + Math.min(this.nj - 1, Math.max(0, j));

  /** Terrain height at a world position. */
  at = (x: number, z: number) => this.look(this.height, x, z);
  /** The same, before anybody built there. */
  natural = (x: number, z: number) => this.look(this.wild, x, z);
  private look(of: Float32Array, x: number, z: number): number {
    const fk = x / this.dx, k = Math.floor(fk), u = fk - k;
    const col = (kk: number) => {
      const f = (z + 1) / this.s - (kk & 1) * 0.5, j = Math.floor(f), v = f - j;
      return of[this.id(kk, j)] * (1 - v) + of[this.id(kk, j + 1)] * v;
    };
    return col(k) * (1 - u) + col(k + 1) * u;
  }
  /** Where something standing at (x,z) rests: ground, or the sea surface. */
  rest = (x: number, z: number) => Math.max(SEA, this.at(x, z));

  /** Recomputes the lattice around `tiles` (all of it when null). */
  sculpt(v: View, tiles: number[] | null) {
    const g = this.grid;
    if (!tiles) {
      for (let k = 0; k < this.nk; k++) for (let j = 0; j < this.nj; j++) this.node(v, k, j);
      return;
    }
    const done = new Set<number>(), r = 1.8;
    for (const t of tiles) {
      const cx = g.x(t), cz = g.z(t);
      for (let k = Math.floor((cx - r) / this.dx); k <= (cx + r) / this.dx; k++)
        for (let j = Math.max(0, Math.floor((cz - r + 1) / this.s)); j <= Math.min(this.nj - 1, (cz + r + 1) / this.s); j++) {
          const id = this.id(k, j);
          if (!done.has(id)) { done.add(id); this.node(v, ((k % this.nk) + this.nk) % this.nk, j); }
        }
    }
  }

  /** Digs, fills and levels what the sites on these tiles ask for, always starting from the untouched land. */
  grade(tiles: Iterable<number>) {
    const g = this.grid;
    for (const t of tiles) {
      const cx = g.x(t), cz = g.z(t), site = this.sites.get(t);
      for (let k = Math.floor((cx - 0.9) / this.dx); k <= (cx + 0.9) / this.dx; k++)
        for (let j = Math.max(0, Math.floor((cz - 0.1) / this.s)); j <= Math.min(this.nj - 1, (cz + 2.1) / this.s); j++) {
          const x = this.x(k), z = this.z(k, j), id = this.id(k, j); if (g.pick(x, z) !== t) continue;
          this.height[id] = site ? site.grade(x - cx, z - cz, this.wild[id]) : this.wild[id];
        }
    }
  }

  /** Sharp-crested noise, 0..1: the raw material of ridges, dunes and drifts. */
  private crest(x: number, z: number, f: number, s: number) { const q = 1 - Math.abs(this.noise(x, z, f, s) * 2 - 1); return q * q * (3 - 2 * q); }
  private noise(x: number, z: number, f: number, s: number) {
    const p = Math.max(1, Math.round(this.grid.W * f));
    return vnoise((x * p) / this.grid.W, z * f, p, s);
  }

  /** Distance to the nearest river from a point given relative to the centre of tile `t`. */
  private river(v: View, t: number, px: number, pz: number): number {
    const g = this.grid, bit = (u: number, d: number) => (u >= 0 && v.tiles[u] ? (v.tiles[u]![7] >> d) & 1 : 0);
    let best = 9;
    for (let d = 0; d < 6; d++) {
      // The three edges meeting at the corner between directions d and d + 1.
      const e = (d + 1) % 6, out = bit(g.neighbor(t, d), (d + 2) % 6), n = bit(t, d) + bit(t, e) + out;
      if (!n) continue;
      const a = (-Math.PI / 3) * (d + 0.5), cx = Math.cos(a), cz = Math.sin(a);
      if ((px - cx) ** 2 + (pz - cz) ** 2 > 1.2) continue;
      const m: number[][] = [];
      const mid = (q: number) => [Math.cos((-Math.PI / 3) * q) * (SQ3 / 2), Math.sin((-Math.PI / 3) * q) * (SQ3 / 2)];
      if (bit(t, d)) m.push(mid(d));
      if (bit(t, e)) m.push(mid(e));
      if (out) m.push([cx * 1.5, cz * 1.5]);
      const seg = (x0: number, z0: number, x1: number, z1: number) => {
        const dx = x1 - x0, dz = z1 - z0, u = Math.max(0, Math.min(1, ((px - x0) * dx + (pz - z0) * dz) / (dx * dx + dz * dz || 1)));
        best = Math.min(best, Math.hypot(px - x0 - dx * u, pz - z0 - dz * u));
      };
      if (n === 1) { seg(m[0][0], m[0][1], cx, cz); continue; }
      // From the middle of one edge to the middle of the next, bending at the corner.
      for (let i = 0; i < m.length; i++) for (let k = i + 1; k < m.length; k++) {
        let ox = m[i][0], oz = m[i][1];
        for (let s = 1; s <= 6; s++) {
          const u = s / 6, w0 = (1 - u) ** 2, w1 = 2 * u * (1 - u), w2 = u * u, qx = w0 * m[i][0] + w1 * cx + w2 * m[k][0], qz = w0 * m[i][1] + w1 * cz + w2 * m[k][1];
          seg(ox, oz, qx, qz); ox = qx; oz = qz;
        }
      }
    }
    return best;
  }

  private node(v: View, k: number, j: number) {
    const g = this.grid, x = this.x(k), z = this.z(k, j), id = this.id(k, j);
    // Bend the plane a little so coasts and hills do not look stamped.
    const wx = x + (this.noise(x, z, 1.1, 1) - 0.5) * 0.42, wz = z + (this.noise(x, z, 1.1, 2) - 0.5) * 0.42;
    const own = g.pick(x, z);
    if (own >= 0 && !v.tiles[own]) {
      let dark = true;
      for (let d = 0; d < 6 && dark; d++) { const u = g.neighbor(own, d); if (u >= 0 && v.tiles[u]) dark = false; }
      if (dark) { this.height[id] = this.wild[id] = -0.12; return; }
    }
    let h = 0, W = 0, peak = 0, dune = 0, drift = 0, r = 0, gr = 0, b = 0, C = 0, m0 = 0, m1 = 0, m3 = 0;
    const n1 = this.noise(x, z, 1.7, 3), n2 = this.noise(x, z, 3.4, 4);
    const take = (t: number) => {
      if (t < 0) return;
      const row: TileRow | null = v.tiles[t];
      if (!row) return;
      const d2 = (g.dx(g.x(t), wx) ** 2 + (g.z(t) - wz) ** 2) / 2.35;
      if (d2 >= 1) return;
      const w = (1 - d2) ** 3, wet = this.water[row[0]];
      let y: number;
      if (wet) y = (this.deep[row[0]] ? -0.95 : -0.34) + (n1 - 0.5) * 0.16;
      else if (row[1] === 2 && this.sculpted.has(row[2])) y = 0.4 + (n2 - 0.5) * 0.06; // the wonder is its own mountain
      else if (row[1] === 2) {
        y = 0.5 + (n2 - 0.5) * 0.3;
        // Neighbouring mountains grow together into a range, dipping to a pass between them.
        for (let d = 0; d < 6; d++) {
          const u = g.neighbor(t, d); if (u < 0 || v.tiles[u]?.[1] !== 2 || this.sculpted.has(v.tiles[u]![2])) continue;
          const ax = g.dx(g.x(t), wx), az = wz - g.z(t), ex = g.dx(g.x(t), g.x(u)), ez = g.z(u) - g.z(t), q = Math.max(0, Math.min(1, (ax * ex + az * ez) / 3)), off = Math.hypot(ax - ex * q, az - ez * q);
          const lo = Math.min(t, u), hi = Math.max(t, u); // the same spine seen from both sides
          peak = Math.max(peak, (0.84 - (0.12 + 0.26 * hash(lo, hi, 6)) * Math.sin(q * Math.PI)) * Math.max(0, 1 - off / 0.86) ** 1.35);
        }
        // One steep summit per tile, a little off centre, with ridges running down from it.
        const px = g.dx(g.x(t) + (hash(t, 1, 5) - 0.5) * 0.62, wx), pz = wz - g.z(t) - (hash(t, 2, 5) - 0.5) * 0.62, rad = Math.hypot(px, pz), a = Math.atan2(pz, px);
        const ridge = 0.82 + 0.18 * Math.abs(Math.sin(a * 2.5 + hash(t, 3, 5) * 6)) + (n2 - 0.5) * 0.24;
        const tall = hash(t, 4, 5); peak = Math.max(peak, (1.12 + 0.95 * tall * tall) * Math.max(0, 1 - rad / (1.06 * ridge)) ** 1.28);
        // Half of them carry a lower shoulder summit.
        if (hash(t, 5, 5) > 0.45) { const q = hash(t, 6, 5) * 6.283, sx = px - Math.cos(q) * 0.42, sz = pz - Math.sin(q) * 0.42; peak = Math.max(peak, (0.72 + 0.42 * hash(t, 7, 5)) * Math.max(0, 1 - Math.hypot(sx, sz) / (0.66 * ridge)) ** 1.2); }
      }
      else if (row[1] === 1) y = 0.5 + (n1 - 0.4) * 0.38 + (n2 - 0.5) * 0.1;
      else y = 0.235 + (n1 - 0.5) * 0.07;
      h += y * w; W += w;
      if (this.dry[row[0]]) dune += w; else if (this.icy[row[0]]) drift += w;
      if (wet) return;
      const cw = w * w, c = this.tint[row[0]], f = this.feat.get(row[2]);
      const m = f ? f[1] : 0;
      r += cw * (f ? c.r * (1 - m) + f[0].r * m : c.r);
      gr += cw * (f ? c.g * (1 - m) + f[0].g * m : c.g);
      b += cw * (f ? c.b * (1 - m) + f[0].b * m : c.b);
      const kd = this.kind[row[0]];
      m0 += cw * kd[0]; m1 += cw * kd[1]; m3 += cw * kd[3];
      C += cw;
    };
    if (own >= 0) { take(own); for (let d = 0; d < 6; d++) take(g.neighbor(own, d)); }
    h = (W > 0 ? h / W : -0.12) + peak;
    // Mountains are carved by water: buttresses between gullies, finer toward the crest.
    if (peak > 0.04) {
      const k = Math.min(1, peak * 1.7), ux = wx + (n1 - 0.5) * 0.5, uz = wz + (n2 - 0.5) * 0.4;
      h += k * ((this.crest(ux, uz, 1.9, 10) - 0.55) * 0.34 + (this.crest(ux + h * 0.3, uz, 3.9, 6) - 0.5) * 0.22 + (this.crest(x, z, 7.7, 7) - 0.5) * 0.12 + (this.noise(x, z, 15, 17) - 0.5) * 0.05);
    }
    if (W > 0 && h > 0.12) {
      const flat = (1 - Math.min(1, peak * 4)) * Math.min(1, (h - 0.12) / 0.1);
      // Dunes march across the wind; snow lies in long low drifts.
      if (dune > 0) { const u = x * 0.86 + z * 0.5, w2 = z * 0.86 - x * 0.5, q = this.crest(u * 1.0 + (n1 - 0.5) * 0.9, w2 * 0.45, 1.5, 12); h += (dune / W) * flat * (q * 0.13 + this.crest(u, w2 * 0.5, 3.3, 13) * 0.03 - 0.03); }
      if (drift > 0) h += (drift / W) * flat * ((this.noise(x, z, 0.8, 21) - 0.3) * 0.22 + this.crest(x * 0.8 + z * 0.35, z * 0.6 - x * 0.2, 1.5, 14) * 0.095 + this.crest(x, z, 5.2, 15) * 0.022);
    }
    // Broad beaches here, low rocky cliffs there, and a shallow shelf in front of them.
    if (h > 0 && h < 0.2 && drift > W * 0.22) h = 0.2 * (h / 0.2) ** 0.4; // ice meets the sea in a cliff
    else if (h > 0 && h < 0.2) { const c = this.noise(x, z, 0.42, 16), rock = Math.max(0, Math.min(1, (c - 0.6) / 0.12)); h = 0.2 * (h / 0.2) ** (rock > 0 ? 2.1 - 1.65 * rock : 2.1 + (0.6 - c) * 0.9); }
    else if (h < 0 && h > -0.32) h = -0.32 * (-h / 0.32) ** 1.55;
    // Rivers follow hex edges in long bends; press a channel through whatever is there.
    if (own >= 0) {
      const away = this.river(v, own, g.dx(g.x(own), x) + (this.noise(x, z, 2.1, 8) - 0.5) * 0.16, z - g.z(own) + (this.noise(x, z, 2.1, 9) - 0.5) * 0.16);
      if (away < 0.42) { const q = Math.max(0, away - 0.05) / 0.37, e = q * q * (3 - 2 * q); h = Math.min(h, -0.17 + (Math.max(h, 0.1) + 0.17) * e); }
    }
    if (own >= 0 && this.cuts.size) for (const c of this.cuts.get(own) ?? []) { const p = g.dx(c.x, x), q = z - c.z; h = c.f(p * c.nx + q * c.nz, q * c.nx - p * c.nz, h); }
    this.height[id] = this.wild[id] = h;
    const o = id * 3, sand = 0.42;
    if (C > 0) { this.rgb[o] = r / C; this.rgb[o + 1] = gr / C; this.rgb[o + 2] = b / C; }
    else { this.rgb[o] = sand; this.rgb[o + 1] = sand * 0.86; this.rgb[o + 2] = sand * 0.56; }
    const w4 = id * 4;
    this.mat[w4] = C > 0 ? m0 / C : 0; this.mat[w4 + 1] = C > 0 ? m1 / C : 1; this.mat[w4 + 2] = 0; this.mat[w4 + 3] = C > 0 ? m3 / C : 0;
    const j2 = 0.94 + 0.12 * hash(k, j, 9);
    this.rgb[o] *= j2; this.rgb[o + 1] *= j2; this.rgb[o + 2] *= j2;
  }

  /** Ground and water geometry for lattice columns k0..k1 and rows j0..j1, local to x of k0. */
  patch(k0: number, k1: number, j0: number, j1: number): { land: THREE.BufferGeometry; water: THREE.BufferGeometry | null } {
    const cols = k1 - k0 + 1, rows = j1 - j0 + 1, N = cols * rows;
    const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), col = new Float32Array(N * 3), mat = new Float32Array(N * 4), dep = new Float32Array(N), flat = new Float32Array(N * 3);
    const H = (k: number, j: number) => this.height[this.id(k, j)];
    let q = 0;
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++, q++) {
      const y = H(k, j), odd = k & 1;
      pos[q * 3] = (k - k0) * this.dx; pos[q * 3 + 1] = y; pos[q * 3 + 2] = this.z(k, j);
      flat[q * 3] = pos[q * 3]; flat[q * 3 + 2] = pos[q * 3 + 2];
      dep[q] = -y;
      const l = (H(k - 1, j + odd - 1) + H(k - 1, j + odd)) / 2, r = (H(k + 1, j + odd - 1) + H(k + 1, j + odd)) / 2;
      const nx = (l - r) / (2 * this.dx), nz = (H(k, j - 1) - H(k, j + 1)) / (2 * this.s), m = Math.hypot(nx, 1, nz);
      nor[q * 3] = nx / m; nor[q * 3 + 1] = 1 / m; nor[q * 3 + 2] = nz / m;
      const c = this.id(k, j) * 3;
      col[q * 3] = this.rgb[c]; col[q * 3 + 1] = this.rgb[c + 1]; col[q * 3 + 2] = this.rgb[c + 2];
      const e = this.id(k, j) * 4;
      mat[q * 4] = this.mat[e]; mat[q * 4 + 1] = this.mat[e + 1]; mat[q * 4 + 2] = this.mat[e + 2]; mat[q * 4 + 3] = this.mat[e + 3];
    }
    const land: number[] = [], wet: number[] = [];
    const tri = (a: number, b: number, c: number) => {
      land.push(a, b, c);
      if (Math.max(dep[a], dep[b], dep[c]) > -0.075) wet.push(a, b, c);
    };
    for (let k = 0; k < cols - 1; k++) for (let j = 0; j < rows - 1; j++) {
      const a = k * rows + j, b = a + 1, c = a + rows, d = c + 1;
      if ((k + k0) & 1) { tri(a, d, c); tri(a, b, d); } else { tri(a, b, c); tri(b, d, c); }
    }
    const make = (p: Float32Array, i: number[]) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
      geo.setIndex(i);
      return geo;
    };
    const L = make(pos, land);
    L.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    L.setAttribute("color", new THREE.BufferAttribute(col, 3));
    L.setAttribute("mat", new THREE.BufferAttribute(mat, 4));
    L.computeBoundingSphere();
    if (!wet.length) return { land: L, water: null };
    const w = make(flat, wet), un = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) un[i * 3 + 1] = 1;
    w.setAttribute("normal", new THREE.BufferAttribute(un, 3));
    w.setAttribute("depth", new THREE.BufferAttribute(dep, 1));
    w.computeBoundingSphere();
    return { land: L, water: w };
  }
}
