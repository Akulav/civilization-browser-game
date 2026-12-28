// The vocabulary of shapes everything is modelled from, each at three levels of detail:
// 0 for far away and weak machines, 1 for normal play, 2 for close-ups.
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { stream } from "./noise.ts";

/** Positions, normals, optional brightness per vertex, triangles. Spans 0..1 in y and -0.5..0.5 in x and z. */
export interface Tpl { p: Float32Array; n: Float32Array; c: Float32Array | null; i: Uint32Array }
export type Level = 0 | 1 | 2;
type V3 = [number, number, number];
const TAU = Math.PI * 2;
const pick = <X>(l: Level, a: X, b: X, c: X) => (l === 0 ? a : l === 1 ? b : c);

const tpl = (g: THREE.BufferGeometry, c: Float32Array | null = null): Tpl => {
  const p = g.attributes.position.array as Float32Array, n = g.attributes.normal.array as Float32Array;
  return { p, n, c, i: g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: p.length / 3 }, (_, k) => k) };
};
const up = (g: THREE.BufferGeometry) => tpl(g.translate(0, 0.5, 0));

/** Collects loose faces into one template. */
class Acc {
  p: number[] = []; n: number[] = []; c: number[] = []; i: number[] = [];
  v(p: V3, n: V3, c = 1) { const l = Math.hypot(...n) || 1; this.p.push(...p); this.n.push(n[0] / l, n[1] / l, n[2] / l); this.c.push(c); return this.c.length - 1; }
  tri(a: number, b: number, c: number) { this.i.push(a, b, c); }
  /** Four corners, counter-clockwise from the front. */
  quad(a: number, b: number, c: number, d: number) { this.i.push(a, b, c, a, c, d); }
  add(t: Tpl, f: (x: number, y: number, z: number) => V3, k = 1) {
    const o = this.c.length;
    for (let q = 0; q < t.p.length; q += 3) { const w = f(t.p[q], t.p[q + 1], t.p[q + 2]); this.p.push(...w); this.n.push(t.n[q], t.n[q + 1], t.n[q + 2]); this.c.push((t.c?.[q / 3] ?? 1) * k); }
    for (const x of t.i) this.i.push(o + x);
  }
  done(): Tpl { return { p: new Float32Array(this.p), n: new Float32Array(this.n), c: new Float32Array(this.c), i: new Uint32Array(this.i) }; }
}

/** Turns a profile of [radius, height] about the y axis. Hard profiles keep a crisp edge between pieces. */
function lathe(profile: [number, number][], seg: number, smooth = false, wob?: (a: number, y: number) => number): Tpl {
  const A = new Acc(), dirs = profile.slice(1).map(([r, y], k) => { const [r0, y0] = profile[k]; const l = Math.hypot(r - r0, y - y0) || 1; return [(y - y0) / l, -(r - r0) / l]; });
  const ring = (k: number, d: number[]) => { const [r, y] = profile[k], at = A.c.length; for (let s = 0; s <= seg; s++) { const a = ((s % seg) / seg) * TAU, R = wob ? r * wob(a, y) : r; A.v([Math.cos(a) * R, y, Math.sin(a) * R], [Math.cos(a) * d[0], d[1], Math.sin(a) * d[0]]); } return at; };
  const strip = (lo: number, hi: number) => { for (let s = 0; s < seg; s++) A.quad(lo + s, hi + s, hi + s + 1, lo + s + 1); };
  if (smooth) {
    const rows = profile.map((_, k) => { const a = dirs[Math.max(0, k - 1)], b = dirs[Math.min(dirs.length - 1, k)]; return ring(k, [a[0] + b[0], a[1] + b[1]]); });
    for (let k = 0; k < dirs.length; k++) strip(rows[k], rows[k + 1]);
  } else dirs.forEach((d, k) => strip(ring(k, d), ring(k + 1, d)));
  return A.done();
}
/** A sphere pushed in and out by `f`, welded and smoothly lit. */
function orb(detail: number, f: (x: number, y: number, z: number) => number, shade?: (x: number, y: number, z: number, r: number) => number): Tpl {
  const g0 = new THREE.IcosahedronGeometry(1, detail);
  g0.deleteAttribute("uv"); g0.deleteAttribute("normal");
  const g = mergeVertices(g0), a = g.attributes.position, c = new Float32Array(a.count);
  for (let k = 0; k < a.count; k++) { const x = a.getX(k), y = a.getY(k), z = a.getZ(k), r = f(x, y, z); a.setXYZ(k, x * r, y * r, z * r); c[k] = shade ? shade(x, y, z, r) : 1; }
  g.computeVertexNormals();
  g.translate(0, 0.5, 0);
  return tpl(g, c);
}
const dirs = (n: number, seed: number): V3[] => { const r = stream(seed); return Array.from({ length: n }, () => { const y = r() * 2 - 1, a = r() * TAU, s = Math.sqrt(1 - y * y); return [Math.cos(a) * s, y, Math.sin(a) * s]; }); };

/** Billowing: a ball made of many smaller swellings. */
const billow = (detail: number, seed: number) => { const d = dirs(18, seed); return orb(detail, (x, y, z) => { let m = 0; for (const q of d) { const k = x * q[0] + y * q[1] + z * q[2]; if (k > 0.62) m = Math.max(m, 1 - ((1 - k) / 0.38) ** 2); } return 0.43 + 0.075 * m; }, (_x, _y, _z, r) => 0.86 + (r - 0.43) * 2.4); };
/** A boulder: a sphere cut by random planes, then roughened. */
const boulder = (detail: number, seed: number) => {
  const cuts = dirs(17, seed), r = stream(seed + 5), depth = cuts.map(() => 0.36 + r() * 0.13);
  return orb(detail, (x, y, z) => { let m = 0.52; cuts.forEach((q, i) => { const k = x * q[0] + y * q[1] + z * q[2]; if (k > 0.2) m = Math.min(m, depth[i] / k); }); return m + 0.012 * Math.sin(x * 23 + seed) * Math.sin(y * 29) * Math.sin(z * 19 + 1); }, (x, y, z) => 0.9 + 0.14 * Math.sin(y * 21 + x * 5 + z * 3));
};
/** A crown of single leaves around a dark heart. */
function leaves(n: number, seed: number, size: number, core: number): Tpl {
  const A = new Acc(), r = stream(seed), lumps = dirs(9, seed + 1);
  A.add(orb(core, () => 0.29, () => 0.3), (x, y, z) => [x, y, z]);
  for (let k = 0; k < n; k++) {
    // Evenly over the sphere, denser on the sunny side, gathered into lumps.
    const y = 1 - 2 * ((k + 0.5) / n) ** 1.12, a = k * 2.39996 + r() * 0.5, s = Math.sqrt(Math.max(0, 1 - y * y)), d: V3 = [Math.cos(a) * s, y, Math.sin(a) * s];
    let m = 0;
    for (const q of lumps) m = Math.max(m, d[0] * q[0] + d[1] * q[1] + d[2] * q[2]);
    const R = 0.29 + 0.13 * m ** 3 + r() * 0.12, c: V3 = [d[0] * R, d[1] * R + 0.5, d[2] * R];
    // Leaf frame: mostly facing out, tipped at random.
    const f: V3 = [d[0] + (r() - 0.5) * 1.7, d[1] + 0.3 + (r() - 0.5) * 1.7, d[2] + (r() - 0.5) * 1.7], fl = Math.hypot(...f);
    f[0] /= fl; f[1] /= fl; f[2] /= fl;
    const t = r() * TAU, h: V3 = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let u: V3 = [h[1] * f[2] - h[2] * f[1], h[2] * f[0] - h[0] * f[2], h[0] * f[1] - h[1] * f[0]]; const ul = Math.hypot(...u); u = [u[0] / ul, u[1] / ul, u[2] / ul];
    const w: V3 = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]], ct = Math.cos(t), st = Math.sin(t), L = size * (0.75 + r() * 0.5), W = L * 0.5;
    const at = (p: number, q: number, o: number): V3 => { const e = p * ct - q * st, g = p * st + q * ct; return [c[0] + u[0] * e + w[0] * g + f[0] * o, c[1] + u[1] * e + w[1] * g + f[1] * o, c[2] + u[2] * e + w[2] * g + f[2] * o]; };
    const nn: V3 = [d[0] + f[0] * 0.55, d[1] + f[1] * 0.55 + 0.2, d[2] + f[2] * 0.55], sh = (0.55 + 0.6 * (R - 0.29) / 0.25) * (0.86 + r() * 0.26) * (0.82 + 0.2 * (d[1] * 0.5 + 0.5));
    const p0 = A.v(at(-L, 0, 0), nn, sh * 0.8), p1 = A.v(at(0, -W, L * 0.16), nn, sh), p2 = A.v(at(L, 0, -L * 0.1), nn, sh * 1.12), p3 = A.v(at(0, W, L * 0.16), nn, sh);
    A.quad(p0, p1, p2, p3);
  }
  return A.done();
}
/** One whorl of a conifer: drooping, feathered branches. */
function skirt(branches: number, steps: number, seed: number): Tpl {
  const A = new Acc(), r = stream(seed);
  A.add(lathe([[0.3, 0.12], [0.02, 0.95]], Math.max(8, branches >> 1), true), (x, y, z) => [x, y, z], 0.4);
  for (let layer = 0; layer < 2; layer++) for (let b = 0; b < branches; b++) {
    const a = ((b + layer * 0.5 + (r() - 0.5) * 0.5) / branches) * TAU, len = (0.5 - layer * 0.13) * (0.86 + r() * 0.2), ca = Math.cos(a), sa = Math.sin(a), sh = 0.84 + r() * 0.24, base = A.c.length;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps, R = 0.03 + len * t, y = 0.96 + layer * 0.03 - 0.92 * t ** 0.86 + 0.1 * t * t * t, wide = (0.5 * TAU * 0.5) / branches * (0.35 + 1.5 * t) * (1 - t ** 3.2) * (s % 2 ? 1.3 : 0.72);
      for (const e of [-1, 0, 1]) A.v([ca * R - sa * wide * e, y - Math.abs(e) * 0.07, sa * R + ca * wide * e], [ca * 0.6 - sa * e * 0.35, 0.8, sa * 0.6 + ca * e * 0.35], sh * (0.62 + 0.55 * t) * (e ? 1 : 1.12));
      if (s) { const q = base + s * 3; A.quad(q - 3, q - 2, q + 1, q); A.quad(q - 2, q - 1, q + 2, q + 1); }
    }
  }
  const t = A.done();
  // Whichever way they were wound, needles face the sky.
  for (let k = 0; k < t.i.length; k += 3) { const [a, b, c] = [t.i[k] * 3, t.i[k + 1] * 3, t.i[k + 2] * 3]; const ny = (t.p[b + 2] - t.p[a + 2]) * (t.p[c] - t.p[a]) - (t.p[b] - t.p[a]) * (t.p[c + 2] - t.p[a + 2]); if (ny < 0) { const q = t.i[k + 1]; t.i[k + 1] = t.i[k + 2]; t.i[k + 2] = q; } }
  return t;
}
/** A palm frond along +x: a drooping rib with leaflets down both sides, visible from above and below. */
function frond(pairs: number): Tpl {
  const A = new Acc(), at = (t: number): V3 => [t, 0.32 * Math.sin(t * 2.1) - 0.62 * t * t * t, 0];
  for (let k = 1; k <= pairs; k++) for (const s of [-1, 1]) {
    const t = k / pairs, o = at(t * 0.96), L = 0.26 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.12)) + 0.03, tip: V3 = [o[0] + L * 0.55, o[1] - L * 0.42, s * L], w = 0.52 / pairs, sh = 0.78 + 0.3 * t;
    for (const f of [1, -1]) { const n: V3 = [0.1, f, s * 0.35], a = A.v([o[0] - w, o[1], 0], n, sh * 0.8), b = A.v([o[0] + w, o[1], 0], n, sh * 0.8), c = A.v(tip, n, sh * 1.1), m = A.v([o[0] + L * 0.3, o[1] - L * 0.05, s * L * 0.55], n, sh); if (f * s > 0) { A.tri(a, m, b); A.tri(b, m, c); } else { A.tri(a, b, m); A.tri(b, c, m); } }
  }
  return A.done();
}
/** A patch of curved blades, dark at the root. */
function sward(n: number, seed: number, tall: number, thick: number, ears: boolean, grain = 1): Tpl {
  const A = new Acc(), r = stream(seed), steps = 3;
  for (let k = 0; k < n; k++) {
    const a = k * 2.39996, R = 0.5 * Math.sqrt((k + 0.5) / n), x = Math.cos(a) * R + (r() - 0.5) * 0.08, z = Math.sin(a) * R + (r() - 0.5) * 0.08, yaw = r() * TAU, h = tall * (0.55 + r() * 0.45) * (1 - R * 0.5), lean = (0.12 + r() * 0.38) * h, sh = 0.85 + r() * 0.3, cx = Math.cos(yaw), cz = Math.sin(yaw);
    for (const f of [1, -1]) {
      const base = A.c.length;
      for (let s = 0; s <= steps; s++) { const t = s / steps, w = thick * (1 - t * (ears ? 0.4 : 0.94)), px = x + cx * lean * t * t, pz = z + cz * lean * t * t, y = h * t * (1 - 0.12 * t); for (const e of [-1, 1]) A.v([px - cz * w * e, y, pz + cx * w * e], [cx * 0.25 * f, 1, cz * 0.25 * f], sh * (0.5 + 0.62 * t)); if (s) { const q = base + s * 2; f > 0 ? A.quad(q - 2, q - 1, q + 1, q) : A.quad(q - 1, q - 2, q, q + 1); } }
    }
    if (ears) A.add(orb(grain, (_x, y) => 0.5 * (1 - 0.35 * y)), (ex, ey, ez) => [x + cx * lean + ex * thick * 4, h * 0.8 + ey * 0.3 * tall, z + cz * lean + ez * thick * 4], sh * 1.25);
  }
  return A.done();
}
/** A gable roof laid in overlapping courses of rounded tiles; the ridge runs along x. */
function tiled(cols: number, courses: number, per: number): Tpl {
  const A = new Acc(), r = stream(77), N = cols * per;
  for (const s of [-1, 1]) for (let k = 0; k < courses; k++) {
    const lo = k / courses, hi = Math.min(1, (k + 1.25) / courses), rows: number[] = [];
    const tone = Array.from({ length: cols + 1 }, () => 0.8 + r() * 0.34);
    for (const [t, lift, sh] of [[lo, 0.004, 0.45], [lo, 0.05, 1], [hi, 0.012, 0.86]] as V3[]) {
      rows.push(A.c.length);
      for (let c = 0; c <= N; c++) { const u = c / N, ph = (c % per) / per, w = Math.sin(ph * Math.PI), e = lift * (0.45 + 0.75 * w); A.v([(u - 0.5) * 1.02, t + e * 0.5, s * (0.5 * (1 - t) + e * 0.9)], [-Math.cos(ph * Math.PI) * 0.55, 0.5, s], sh * tone[Math.min(cols, Math.floor(c / per))]); }
    }
    for (let q = 0; q < 2; q++) for (let c = 0; c < N; c++) { const a = rows[q] + c, b = rows[q + 1] + c; s > 0 ? A.quad(a, a + 1, b + 1, b) : A.quad(a + 1, a, b, b + 1); }
  }
  for (const e of [-1, 1]) { const x = e * 0.485, a = A.v([x, 0, -0.5], [e, 0, 0], 0.62), b = A.v([x, 0, 0.5], [e, 0, 0], 0.62), c = A.v([x, 0.98, 0], [e, 0, 0], 0.72); e > 0 ? A.tri(b, a, c) : A.tri(a, b, c); }
  A.add(lathe([[0.03, 0], [0.034, 0.02], [0.034, 0.98], [0.03, 1]], 10), (x, y, z) => [y * 1.05 - 0.525, 1.0 + x, z * 1.2], 0.9);
  return A.done();
}
/** Overlapping courses on a round (or four-sided) spire. */
const spire = (seg: number, courses: number) => {
  const p: [number, number][] = [[0, 0]];
  for (let k = 0; k < courses; k++) { const t = k / courses, u = (k + 1) / courses; p.push([0.5 * (1 - t) + 0.012, t], [0.5 * (1 - u) * 1.0 + 0.004, u]); }
  return lathe(p, seg, false);
};
const turned = (t: Tpl, a: number, k: number): Tpl => { const c = Math.cos(a), s = Math.sin(a), f = (q: Float32Array, m: number) => { for (let i = 0; i < q.length; i += 3) { const x = q[i], z = q[i + 2]; q[i] = (x * c - z * s) * m; q[i + 2] = (x * s + z * c) * m; } }; f(t.p, k); f(t.n, 1); return t; };
/** Straight sides need one normal per face, not one per corner. */
function prism(profile: [number, number][], sides: number): Tpl {
  const A = new Acc();
  for (let k = 1; k < profile.length; k++) for (let s = 0; s < sides; s++) {
    const a = (s / sides) * TAU, b = ((s + 1) / sides) * TAU, m = (a + b) / 2, [r0, y0] = profile[k - 1], [r1, y1] = profile[k], q = Math.cos(Math.PI / sides), l = Math.hypot(y1 - y0, (r1 - r0) * q) || 1, n: V3 = [(Math.cos(m) * (y1 - y0)) / l, (-(r1 - r0) * q) / l, (Math.sin(m) * (y1 - y0)) / l], sh = 0.94 + 0.12 * ((s * 5) % 7) / 7;
    const v = (r: number, y: number, t: number) => A.v([Math.cos(t) * r, y, Math.sin(t) * r], n, sh);
    A.quad(v(r0, y0, a), v(r1, y1, a), v(r1, y1, b), v(r0, y0, b));
  }
  return A.done();
}
/** A volcano's flank: gullied, steepening toward the crater. */
const mount = (seg: number, rows: number) => {
  const p: [number, number][] = Array.from({ length: rows + 1 }, (_, k) => { const t = k / rows; return [0.13 + 0.37 * (1 - t) ** 1.5, t] as [number, number]; });
  p.push([0.1, 0.985], [0.08, 0.93], [0, 0.92]);
  const t = lathe(p, seg, true, (a, y) => 1 + (1 - y) * (0.07 * Math.sin(a * 7) + 0.05 * Math.sin(a * 13 + y * 7) + 0.03 * Math.sin(a * 29 + y * 17)) + 0.02 * Math.sin(a * 5 + 1));
  t.c = new Float32Array(t.p.length / 3).map((_, k) => { const a = Math.atan2(t.p[k * 3 + 2], t.p[k * 3]), y = t.p[k * 3 + 1]; return 0.85 + 0.2 * Math.sin(a * 13 + y * 7) * (1 - y) + 0.12 * Math.sin(y * 40 + a * 3); });
  return t;
};
/** The lines of a boat, bow toward +x, for x from -1 to 1: half breadth at the deck, and the height of the deck edge.
 *  Shared by hull, rails and decks so they meet, and by whoever puts guns in the side. */
export const LINES = {
  wood: { beam: (x: number) => Math.sqrt(Math.max(0, 1 - Math.abs(x) ** (x > 0 ? 2.2 : 4))), rise: (x: number) => x * x * (x > 0 ? 0.55 : 0.35), keel: (y: number) => 0.45 + 0.55 * y ** 0.6 },
  steel: { beam: (x: number) => (x > -0.2 ? Math.max(0, 1 - ((x + 0.2) / 1.2) ** 2.1) : 1 - 0.3 * ((-0.2 - x) / 0.8) ** 2), rise: (x: number) => (x > 0 ? 0.42 * x ** 2.4 : 0), keel: (y: number) => 0.62 + 0.38 * y },
};
type Lines = (typeof LINES)["wood"];
/** Where the side of a boat is at length x (-1..1) and height y, in the units of its shape. */
export const sideOf = (l: Lines, x: number, y: number): [number, number] => [y + l.rise(x) * y, 0.5 * l.beam(x) * l.keel(y)];
function hull(l: Lines, nx: number, ny: number, nz: number, planks: boolean): Tpl {
  const g = new THREE.BoxGeometry(1, 1, 1, nx, ny, nz).translate(0, 0.5, 0), p = g.attributes.position, c = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 2, y = p.getY(i);
    p.setZ(i, p.getZ(i) * l.beam(x) * l.keel(y));
    p.setY(i, y + l.rise(x) * y);
    c[i] = planks && ny > 1 && Math.round(y * ny) % 2 ? 0.8 : 1;
  }
  g.computeVertexNormals();
  return tpl(g, c);
}
/** A band round a boat between two heights, standing `out` proud of the side and `thick` deep: bulwarks, wales, painted streaks. */
function wale(l: Lines, n: number, lo: number, hi: number, out: number, thick: number): Tpl {
  const A = new Acc();
  for (const s of [-1, 1]) {
    const at = (k: number, y: number, inn: number): V3 => { const x = (k / n) * 2 - 1, [h, z] = sideOf(l, x, Math.min(1, y)); return [x * 0.5, h + Math.max(0, y - 1), s * Math.max(0, z + (z > 0 ? out : 0) - inn)]; };
    const slope = (k: number): V3 => { const a = at(Math.max(0, k - 1), hi, 0), b = at(Math.min(n, k + 1), hi, 0); return [s * (a[2] - b[2]), 0, s * (b[0] - a[0])]; };
    const strip = (f: (k: number) => [V3, V3], nn: (k: number) => V3, sh: number, flip: boolean) => { const base = A.c.length; for (let k = 0; k <= n; k++) { const [a, b] = f(k), m = nn(k); A.v(a, m, sh); A.v(b, m, sh); if (k) { const q = base + k * 2; (s > 0) !== flip ? A.quad(q - 2, q, q + 1, q - 1) : A.quad(q, q - 2, q - 1, q + 1); } } };
    strip((k) => [at(k, lo, 0), at(k, hi, 0)], slope, 1, false);
    strip((k) => [at(k, hi, 0), at(k, hi, thick)], () => [0, 1, 0], 1.12, false);
    strip((k) => [at(k, lo, thick), at(k, hi, thick)], (k) => { const m = slope(k); return [-m[0], 0, -m[2]]; }, 0.7, true);
  }
  return A.done();
}
/** The deck of a boat in planks along its length, dark in the seams. */
function deck(l: Lines, n: number, planks: number, seams: boolean): Tpl {
  const A = new Acc();
  for (let q = 0; q < planks; q++) {
    const sh = seams ? 0.86 + 0.2 * (((q * 5) % 7) / 7) : 1;
    for (const [a, b, k0] of (seams ? [[q, q + 0.9, sh], [q + 0.9, q + 1, 0.45]] : [[q, q + 1, 1]]) as V3[]) {
      const base = A.c.length;
      for (let k = 0; k <= n; k++) { const x = (k / n) * 2 - 1, [h, z] = sideOf(l, x, 1); for (const e of [a, b]) A.v([x * 0.5, h + 0.01, (e / planks * 2 - 1) * z * 0.97], [0, 1, 0], k0); if (k) { const w = base + k * 2; A.quad(w - 2, w - 1, w + 1, w); } }
    }
  }
  return A.done();
}
/** A square sail filled with wind toward +x: seamed cloth, both faces, roped at the edges, hollow at the foot. */
function sail(nu: number, nv: number, cloths: number): Tpl {
  const A = new Acc(), f = (u: number, v: number): V3 => { const e = 1 - (2 * u) ** 2; return [0.5 * Math.sin(Math.PI * (0.12 + 0.88 * v) ** 0.8) * (0.45 + 0.55 * e), v + 0.11 * e * (1 - v) ** 2, u * (1 - 0.14 * v)]; };
  for (const s of [1, -1]) {
    const base = A.c.length;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const u = i / nu - 0.5, v = j / nv, a = f(Math.max(-0.5, u - 0.02), v), b = f(Math.min(0.5, u + 0.02), v), c = f(u, Math.max(0, v - 0.02)), d = f(u, Math.min(1, v + 0.02)), p = f(u, v);
      const U: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], V: V3 = [d[0] - c[0], d[1] - c[1], d[2] - c[2]], n: V3 = [s * (V[1] * U[2] - V[2] * U[1]), s * (V[2] * U[0] - V[0] * U[2]), s * (V[0] * U[1] - V[1] * U[0])];
      const seam = Math.abs(((u + 0.5) * cloths) % 1 - 0.5) > 0.42 ? 0.86 : 1, edge = i === 0 || j === 0 || i === nu || j === nv ? 0.72 : 1;
      A.v([p[0] + s * 0.006, p[1], p[2]], n, (s > 0 ? 1 : 0.86) * Math.min(seam, edge));
      if (i && j) { const q = base + i * (nv + 1) + j, w = q - nv - 1; s > 0 ? A.quad(w - 1, w, q, q - 1) : A.quad(w, w - 1, q - 1, q); }
    }
  }
  return A.done();
}
/** A three-cornered sail: foot from (0,0) to (1,0), head at (0,1), bellying to +z. */
function jib(n: number): Tpl {
  const A = new Acc(), f = (u: number, v: number): V3 => { const w = 1 - u - v; return [u, v, 2.2 * u * v * 0.4 + 2.2 * w * v * 0.5]; };
  for (const s of [1, -1]) {
    const row: number[] = [];
    for (let j = 0; j <= n; j++) { row.push(A.c.length); for (let i = 0; i <= n - j; i++) { const p = f(i / n, j / n), edge = i === 0 || j === 0 || i === n - j; A.v([p[0], p[1], p[2] + s * 0.006], [0, 0.2, s], (s > 0 ? 1 : 0.88) * (edge ? 0.78 : 1)); } }
    for (let j = 0; j < n; j++) for (let i = 0; i < n - j; i++) { const a = row[j] + i, c = row[j + 1] + i; s > 0 ? A.tri(a, a + 1, c) : A.tri(a + 1, a, c); if (i < n - j - 1) s > 0 ? A.tri(a + 1, c + 1, c) : A.tri(c + 1, a + 1, c); }
  }
  return A.done();
}
/** A box with its edges rounded off, so it catches the light. */
function rounded(seg: number, r: number): Tpl {
  const n = seg * 2 + 1, g = new THREE.BoxGeometry(1, 1, 1, n, n, n), p = g.attributes.position, q = g.attributes.normal, h = 0.5 - r;
  const snap = (x: number) => { const k = Math.round((x + 0.5) * n); return k <= seg ? -0.5 + (k / seg) * r : 0.5 - ((n - k) / seg) * r; };
  const v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(snap(p.getX(i)), snap(p.getY(i)), snap(p.getZ(i)));
    c.set(Math.max(-h, Math.min(h, v.x)), Math.max(-h, Math.min(h, v.y)), Math.max(-h, Math.min(h, v.z)));
    v.sub(c);
    if (v.lengthSq() > 1e-9) v.normalize(); else v.set(q.getX(i), q.getY(i), q.getZ(i));
    q.setXYZ(i, v.x, v.y, v.z);
    p.setXYZ(i, c.x + v.x * r, c.y + v.y * r, c.z + v.z * r);
  }
  return up(g);
}

function make(l: Level) {
  const S = pick(l, 9, 20, 32), edge = 0.022;
  const bar = (a: number, b: number): Tpl => (l === 0 ? up(new THREE.CylinderGeometry(b, a, 1, S)) : lathe([[0, 0], [a - edge, 0], [a, edge], [b, 1 - edge], [b - edge, 1], [0, 1]], S));
  const cone = () => (l === 0 ? up(new THREE.ConeGeometry(0.5, 1, 9)) : lathe([[0, 0], [0.48, 0], [0.5, 0.03], [0.25, 0.515], [0.006, 1]], S));
  const slab = up(new THREE.BoxGeometry(1, 1, 1));
  const pyramid = () => (l === 0 ? up(new THREE.ConeGeometry(0.7071, 1, 4).rotateY(Math.PI / 4)) : turned(prism([[0, 0], [0.7071, 0], [0, 1]], 4), Math.PI / 4, 1));
  const gable = () => { const s = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]); return tpl(new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(Math.PI / 2)); };
  const curve = (f: (t: number) => number, n: number) => Array.from({ length: n + 1 }, (_, k) => [f(k / n), k / n] as [number, number]);
  return {
    slab,
    box: l === 0 ? slab : rounded(l, 0.055),
    cyl: bar(0.5, 0.5), taper: bar(0.5, 0.32), flare: bar(0.3, 0.5), cone: cone(), pyramid: pyramid(),
    ball: up(new THREE.SphereGeometry(0.5, pick(l, 9, 20, 30), pick(l, 6, 14, 20))),
    blob: billow(pick(l, 1, 4, 7), 3),
    rock: l === 0 ? up(new THREE.IcosahedronGeometry(0.5, 0)) : boulder(l === 1 ? 4 : 8, 11),
    rock2: l === 0 ? up(new THREE.IcosahedronGeometry(0.5, 0)) : boulder(l === 1 ? 4 : 8, 42),
    ring: tpl(new THREE.TorusGeometry(0.42, 0.08, pick(l, 5, 10, 16), pick(l, 14, 36, 60)).rotateX(Math.PI / 2)),
    /** Half a hoop in the xy plane, bulging toward +x. */
    arc: tpl(new THREE.TorusGeometry(0.5, 0.05, pick(l, 5, 8, 10), pick(l, 10, 22, 32), 2.4).rotateZ(-1.2).translate(-0.18, 0, 0)),
    dome: tpl(new THREE.SphereGeometry(0.5, pick(l, 10, 24, 40), pick(l, 5, 12, 18), 0, TAU, 0, Math.PI / 2).scale(1, 2, 1)),
    roof: l === 0 ? gable() : tiled(l === 1 ? 8 : 13, l === 1 ? 5 : 8, l === 1 ? 2 : 4),
    gable: gable(),
    hull: l === 0 ? hull(LINES.wood, 8, 1, 2, true) : hull(LINES.wood, l === 1 ? 20 : 36, l === 1 ? 6 : 10, 6, true),
    steelhull: hull(LINES.steel, pick(l, 8, 20, 40), pick(l, 1, 3, 5), 2, false),
    /** Bulwarks, a painted streak along the gun deck, and the deck: put them exactly like the hull they belong to. */
    bulwark: wale(LINES.wood, pick(l, 8, 20, 36), 0.9, 1.2, 0.012, 0.05), streak: wale(LINES.wood, pick(l, 8, 20, 36), 0.6, 0.84, 0.01, 0.02), deck: deck(LINES.wood, pick(l, 6, 16, 28), pick(l, 1, 9, 13), l > 0),
    steelrail: wale(LINES.steel, pick(l, 8, 20, 40), 0.94, 1.03, 0.006, 0.03), boot: wale(LINES.steel, pick(l, 8, 20, 40), 0.24, 0.42, 0.006, 0.02), steeldeck: deck(LINES.steel, pick(l, 6, 16, 28), pick(l, 1, 9, 15), l > 0),
    sail: sail(pick(l, 4, 16, 28), pick(l, 3, 8, 14), 7), jib: jib(pick(l, 2, 6, 12)),
    spire: l === 0 ? cone() : spire(S, l === 1 ? 6 : 10),
    hip: l === 0 ? pyramid() : turned(prism(Array.from({ length: l === 1 ? 11 : 19 }, (_, k) => { const c = l === 1 ? 5 : 9, t = Math.floor(k / 2) / c, u = Math.ceil(k / 2) / c; return (k % 2 ? [0.7071 * (1 - t) + 0.02, t] : [0.7071 * (1 - u), u]) as [number, number]; }), 4), Math.PI / 4, 1),
    /** Rounded bar with a little muscle: arms, legs, necks. */
    limb: l === 0 ? up(new THREE.CylinderGeometry(0.42, 0.5, 1, 7)) : lathe([[0, 0], [0.26, 0.015], [0.4, 0.06], ...curve((t) => 0.46 + 0.04 * Math.sin(t * Math.PI * 1.3) - 0.07 * t, 5).map(([r, y]) => [r, 0.12 + y * 0.76] as [number, number]), [0.34, 0.95], [0.2, 0.99], [0, 1]], pick(l, 7, 12, 18), true),
    /** Hips, waist, chest and shoulders. */
    torso: l === 0 ? up(new THREE.CylinderGeometry(0.32, 0.5, 1, 9)) : lathe([[0, 0], [0.5, 0], [0.48, 0.12], [0.4, 0.34], [0.43, 0.58], [0.47, 0.76], [0.42, 0.89], [0.24, 0.97], [0.12, 1], [0, 1]], pick(l, 9, 18, 28), true),
    trunk: l === 0 ? up(new THREE.CylinderGeometry(0.32, 0.5, 1, 7)) : lathe([[0.85, 0], [0.56, 0.05], [0.46, 0.14], [0.42, 0.35], [0.38, 0.6], [0.34, 0.85], [0.3, 1], [0, 1.01]], pick(l, 7, 14, 20), true, (a, y) => 1 + 0.12 * (1 - y) * Math.sin(a * 5) + 0.05 * Math.sin(a * 9 + y * 11)),
    hex: l === 0 ? up(new THREE.CylinderGeometry(0.5, 0.5, 1, 6)) : prism([[0.5, 0], [0.5, 0.97], [0.46, 1], [0, 1]], 6),
    crystal: l === 0 ? up(new THREE.ConeGeometry(0.5, 1, 5)) : prism([[0.36, 0], [0.5, 0.18], [0.44, 0.72], [0.2, 0.92], [0, 1]], 6),
    mount: l === 0 ? up(new THREE.ConeGeometry(0.5, 1, 14)) : mount(l === 1 ? 60 : 110, l === 1 ? 18 : 36),
    leaves: l === 0 ? billow(1, 3) : leaves(l === 1 ? 100 : 280, 21, l === 1 ? 0.19 : 0.125, l === 1 ? 1 : 2),
    skirt: l === 0 ? cone() : skirt(l === 1 ? 13 : 22, l === 1 ? 3 : 6, 9),
    frond: frond(pick(l, 4, 10, 18)),
    grass: sward(pick(l, 6, 34, 60), 5, 1, 0.018, false),
    reeds: sward(pick(l, 5, 16, 26), 8, 1, 0.022, false),
    crop: sward(pick(l, 5, 16, 28), 13, 1, 0.014, true, l > 1 ? 1 : 0),
  };
}
const cache: Partial<Record<Level, ReturnType<typeof make>>> = {};
/** All shapes at a level of detail, made the first time they are needed. */
export const shapes = (l: Level) => (cache[l] ??= make(l));
export type Shape = keyof ReturnType<typeof make>;
