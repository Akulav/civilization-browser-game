// Trees and plants as large engines build them: sprays of leaves drawn once into an atlas, hung on
// a real trunk by the hundred, and lit as one soft crown instead of as loose cards.
import * as THREE from "three";
import { type Level, lin, mix } from "./kit.ts";
import { stream } from "./noise.ts";

const C = 512, COLS = 4, ROWS = 2;
export const CELL = { spray: 0, fine: 1, fir: 2, frond: 3, grass: 4, weed: 5, fern: 6, solid: 7 } as const;
let atlas: THREE.DataTexture | null = null;

/** One leaf from (x, y) along angle a: a pointed oval with a lit half, a shaded half and a rib. */
function leaf(g: CanvasRenderingContext2D, x: number, y: number, a: number, L: number, w: number, v: number) {
  g.save(); g.translate(x, y); g.rotate(a);
  const c = (k: number) => { const q = Math.round(Math.min(1, v * k) * 255); return `rgb(${q},${q},${Math.round(q * 0.94)})`; };
  const half = (s: number) => { g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.42, s * w, L, 0); g.quadraticCurveTo(L * 0.5, s * w * 0.06, 0, 0); g.fill(); };
  g.fillStyle = c(1.08); half(-1); g.fillStyle = c(0.84); half(1);
  g.strokeStyle = c(0.7); g.lineWidth = Math.max(1, w * 0.07); g.beginPath(); g.moveTo(0, 0); g.lineTo(L * 0.92, 0); g.stroke();
  g.restore();
}
export function foliageAtlas(): THREE.DataTexture {
  if (atlas) return atlas;
  const W = C * COLS, H = C * ROWS, e = document.createElement("canvas"); e.width = W; e.height = H;
  const g = e.getContext("2d", { willReadFrequently: true })!, cell = (i: number, f: () => void) => { g.save(); g.translate((i % COLS) * C, Math.floor(i / COLS) * C); g.beginPath(); g.rect(4, 4, C - 8, C - 8); g.clip(); f(); g.restore(); };
  const spray = (seed: number, twigs: number, per: number, L: number, w: number) => () => {
    const r = stream(seed), leaves: [number, number, number, number, number][] = [];
    for (let t = 0; t < twigs; t++) {
      let a = (t / twigs) * 6.283 + r() * 0.6, x = C / 2 + Math.cos(a) * 14, y = C / 2 + Math.sin(a) * 14; const step = (C * 0.4) / per;
      for (let k = 0; k < per; k++) {
        const nx = x + Math.cos(a) * step, ny = y + Math.sin(a) * step;
        g.strokeStyle = "rgb(92,80,62)"; g.lineWidth = 5 * (1 - k / per) + 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        x = nx; y = ny; a += (r() - 0.5) * 0.5;
        for (const s of [-1, 1]) leaves.push([x, y, a + s * (0.75 + r() * 0.5), L * (0.75 + r() * 0.5), 0.5 + 0.42 * r()]);
        if (k === per - 1) leaves.push([x, y, a, L * 1.1, 0.95]);
      }
    }
    for (let i = 0; i < per * 5; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * C * 0.3; leaves.push([C / 2 + Math.cos(a) * d, C / 2 + Math.sin(a) * d, r() * 6.283, L, 0.6 + 0.4 * r()]); }
    leaves.sort((p, q) => p[4] - q[4]).forEach((l) => leaf(g, l[0], l[1], l[2], l[3], l[3] * w, l[4]));
  };
  cell(CELL.spray, spray(3, 8, 7, 62, 0.5));
  cell(CELL.fine, spray(9, 10, 10, 42, 0.42));
  cell(CELL.fir, () => { // a bough from the left edge, needles both ways, side shoots
    const r = stream(5);
    const shoot = (x0: number, y0: number, a: number, L: number, n: number, depth: number) => {
      const x1 = x0 + Math.cos(a) * L, y1 = y0 + Math.sin(a) * L;
      if (depth) for (let k = 1; k < 11; k++) { const t = k / 11, l = L * 0.40 * (1 - t * 0.72); for (const s of [-1, 1]) shoot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, a + s * (0.82 - t * 0.25), l, 26, 0); }
      g.strokeStyle = "rgb(96,82,60)"; g.lineWidth = depth ? 8 : 3; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      for (let k = 0; k < n; k++) { const t = (k + r()) / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, q = Math.round((0.52 + 0.46 * r()) * 255); for (const s of [-1, 1]) { const b = a + s * (0.55 + r() * 0.35), l = 15 + r() * 9; g.strokeStyle = `rgb(${q},${q},${q})`; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l); g.stroke(); } }
    };
    shoot(8, C / 2, 0, C * 0.93, 70, 1);
  });
  cell(CELL.frond, () => { // palm: a rib with long leaflets, base at the left
    const r = stream(7);
    for (let k = 0; k < 31; k++) { const t = k / 30, x = 12 + t * (C - 40), l = 215 * Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.13)) + 20; for (const s of [-1, 1]) leaf(g, x, C / 2, s * (1.12 - t * 0.55 + (r() - 0.5) * 0.12), l * (0.80 + r() * 0.3), 12, 0.62 + 0.34 * r()); }
    g.strokeStyle = "rgb(205,205,165)"; g.lineWidth = 7; g.beginPath(); g.moveTo(4, C / 2); g.lineTo(C - 24, C / 2); g.stroke();
  });
  const blades = (seed: number, n: number, w: number, bend: number) => () => {
    const r = stream(seed);
    for (let k = 0; k < n; k++) {
      const v = 0.45 + 0.55 * (k / n), x = C * (0.16 + 0.68 * r()), h = C * (0.45 + 0.5 * r()) * (1 - Math.abs(x / C - 0.5) * 0.7), b = (r() - 0.5) * bend * C + (x - C / 2) * 0.35, ww = w * (0.7 + r() * 0.6);
      const q = Math.round(v * 255), gr = g.createLinearGradient(0, C, 0, C - h); gr.addColorStop(0, `rgb(${q * 0.45},${q * 0.45},${q * 0.42})`); gr.addColorStop(0.6, `rgb(${q},${q},${q * 0.95})`); gr.addColorStop(1, `rgb(255,255,${215})`);
      g.fillStyle = gr; g.beginPath(); g.moveTo(x - ww, C); g.quadraticCurveTo(x - ww * 0.8 + b * 0.2, C - h * 0.6, x + b, C - h); g.quadraticCurveTo(x + ww * 0.8 + b * 0.3, C - h * 0.55, x + ww, C); g.fill();
    }
  };
  cell(CELL.grass, blades(11, 40, 5.5, 0.42));
  cell(CELL.weed, () => { const r = stream(13); for (let k = 0; k < 13; k++) { const x = C * (0.28 + 0.44 * r()), h = C * (0.45 + 0.5 * r()); let px = x, py = C; const ph = r() * 6; for (let s = 1; s <= 22; s++) { const t = s / 22, nx = x + Math.sin(t * 5 + ph) * 26 * t, ny = C - h * t, v = 0.5 + 0.5 * t; g.strokeStyle = `rgb(${v * 200},${v * 200},${v * 180})`; g.lineWidth = 7 * (1 - t * 0.6); g.beginPath(); g.moveTo(px, py); g.lineTo(nx, ny); g.stroke(); leaf(g, nx, ny, (s % 2 ? -0.5 : 3.64) + (r() - 0.5) * 0.6, 46 * (1 - t * 0.35), 15, v); px = nx; py = ny; } } });
  cell(CELL.fern, () => { const r = stream(17); for (let k = 0; k < 9; k++) { const a = -Math.PI / 2 + ((k - 4) / 4) * 1.15, L = C * (0.72 + r() * 0.18); for (let s = 0; s < 26; s++) { const t = s / 26, x = C / 2 + Math.cos(a) * L * t, y = C - 6 + Math.sin(a) * L * t + t * t * Math.abs(k - 4) * 26, l = 74 * Math.sin(Math.PI * (0.12 + 0.86 * t)); for (const q of [-1, 1]) leaf(g, x, y, a + q * 1.05, l, l * 0.17, 0.55 + 0.4 * r()); } } });
  g.fillStyle = "#fff"; g.fillRect((CELL.solid % COLS) * C, C, C, C);
  // Clear texels take the colour of the leaves, so no dark fringe creeps in at the edges.
  const d = new Uint8Array(g.getImageData(0, 0, W, H).data.buffer.slice(0));
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) d[i] = d[i + 1] = d[i + 2] = 176;
  atlas = new THREE.DataTexture(d, W, H); atlas.magFilter = THREE.LinearFilter; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.generateMipmaps = true; atlas.anisotropy = 8; atlas.needsUpdate = true;
  return atlas;
}

type V = [number, number, number];
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Collects cards, trunks and dark hearts into one buffer. */
class Bush {
  p: number[] = []; n: number[] = []; c: number[] = []; a: number[] = []; u: number[] = []; i: number[] = [];
  constructor(readonly level: Level, readonly glow = 0) {}
  v(p: V, n: V, color: THREE.Color, shade: number, sway: number, cell: number, u: number, v: number) {
    const m = 3 / C, uu = Math.min(1 - m, Math.max(m, u)), vv = Math.min(1 - m, Math.max(m, v));
    this.p.push(...p); this.n.push(...unit(n)); this.c.push(color.r * shade, color.g * shade, color.b * shade); this.a.push(sway / 2, this.glow, 0, 0);
    this.u.push(((cell % COLS) + uu) / COLS, (Math.floor(cell / COLS) + vv) / ROWS);
    return this.p.length / 3 - 1;
  }
  /** A square spray centred at `at`, facing `out`, turned by `spin`. Its light comes from `soft`, the direction of the crown there. */
  card(cell: number, at: V, out: V, size: number, spin: number, soft: V, color: THREE.Color, shade: number, sway: number) {
    const h: V = Math.abs(out[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], s = unit(cross(h, out)), t = cross(out, s), ca = Math.cos(spin) * size, sa = Math.sin(spin) * size;
    const x: V = [s[0] * ca + t[0] * sa, s[1] * ca + t[1] * sa, s[2] * ca + t[2] * sa], y: V = [t[0] * ca - s[0] * sa, t[1] * ca - s[1] * sa, t[2] * ca - s[2] * sa];
    // Corners sag back around the crown, so a card is a shallow dome rather than a board.
    const q = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => this.v(add(add(add(at, x, a * 0.5), y, b * 0.5), out, -0.16 * size), add(soft, unit(add([x[0] * a, x[1] * a, x[2] * a], y, b)), 0.45), color, shade * (0.92 + 0.08 * b), sway, cell, a / 2 + 0.5, b / 2 + 0.5));
    const m = this.v(at, soft, color, shade * 1.08, sway, cell, 0.5, 0.5);
    for (let k = 0; k < 4; k++) this.i.push(m, q[k], q[(k + 1) % 4]);
  }
  /** A long strip along points, `w` wide, the texture running from root to tip. `fold` lifts the edges into a shallow V. */
  strip(cell: number, pts: V[], side: V, w: number, soft: (p: V) => V, color: THREE.Color, shade: (t: number) => number, sway: (t: number) => number, fold = 0, tall = false) {
    const N = pts.length - 1, base = this.p.length / 3, cols = fold ? [-1, 0, 1] : [-1, 1];
    pts.forEach((p, k) => { const t = k / N; for (const e of cols) { const q = add(p, side, e * w * 0.5); q[1] -= Math.abs(e) * fold * w; this.v(q, add(soft(q), side, e * 0.35), color, shade(t), sway(t), cell, tall ? e / 2 + 0.5 : t, tall ? 1 - t : e / 2 + 0.5); } });
    const M = cols.length; for (let k = 0; k < N; k++) for (let j = 0; j < M - 1; j++) { const a = base + k * M + j; this.i.push(a, a + 1, a + M + 1, a, a + M + 1, a + M); }
  }
  /** A tapering limb of bark. */
  limb(a: V, b: V, ra: number, rb: number, color: THREE.Color, sway = 0) {
    const n = this.level === 2 ? 8 : this.level ? 5 : 3, d = unit(add(b, a, -1)), h: V = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], s = unit(cross(h, d)), t = cross(d, s), base = this.p.length / 3;
    for (const [p, r, k] of [[a, ra, 0.72], [b, rb, 1]] as const) for (let i = 0; i <= n; i++) { const q = (i / n) * 6.283, o: V = [s[0] * Math.cos(q) + t[0] * Math.sin(q), s[1] * Math.cos(q) + t[1] * Math.sin(q), s[2] * Math.cos(q) + t[2] * Math.sin(q)]; this.v(add(p, o, r), o, color, k * (0.85 + 0.15 * Math.sin(i * 5)), k === 1 ? sway : 0, CELL.solid, 0.5, 0.5); }
    for (let i = 0; i < n; i++) { const q = base + i; this.i.push(q, q + n + 1, q + 1, q + 1, q + n + 1, q + n + 2); }
  }
  /** The dark inside of a crown, so no daylight shows through where leaves are thin. */
  heart(at: V, rx: number, ry: number, color: THREE.Color, shade: number, sway: number) {
    const g = new THREE.IcosahedronGeometry(1, this.level ? 1 : 0), q = g.attributes.position;
    for (let k = 0; k < q.count; k++) { const d: V = [q.getX(k), q.getY(k), q.getZ(k)]; this.i.push(this.v([at[0] + d[0] * rx, at[1] + d[1] * ry, at[2] + d[2] * rx], d, color, shade * (0.8 + 0.4 * d[1]), sway, CELL.solid, 0.5, 0.5)); }
    g.dispose();
  }
  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), f = (l: number[], n: number) => new THREE.BufferAttribute(new Float32Array(l), n);
    g.setAttribute("position", f(this.p, 3)); g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(this.n.map((x) => x * 127)), 3, true));
    g.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(this.c.map((x) => Math.min(255, x * 255))), 3, true));
    g.setAttribute("aux", new THREE.BufferAttribute(new Uint8Array(this.a.map((x) => Math.min(255, x * 255))), 4, true));
    g.setAttribute("uv", f(this.u, 2)); g.setIndex(this.i); g.computeBoundingSphere();
    return g;
  }
}
const BARK = lin(0x6b5844);
/** A broadleaf crown: several boughs, each a dome of sprays; darker below and inside, bright on top. */
function broad(seed: number, wide: number, high: number, tall: number, base: number, fine: boolean) {
  return (b: Bush) => {
    const r = stream(seed), L = b.level, lobes = L ? 7 : 4, crown: V = [0, tall + high * 0.45, 0], fork: V = [(r() - 0.5) * 0.05, tall * 0.75, (r() - 0.5) * 0.05];
    b.limb([0, -0.05, 0], [fork[0] * 0.5, tall * 0.35, fork[2] * 0.5], 0.030, 0.021, BARK); b.limb([fork[0] * 0.5, tall * 0.35, fork[2] * 0.5], fork, 0.021, 0.017, BARK);
    for (let k = 0; k < lobes; k++) {
      const a = k * 2.39996 + r() * 0.5, top = k === 0, y = top ? tall + high * 0.80 : tall + high * (0.20 + 0.42 * r()), d = top ? 0.04 : wide * (0.26 + 0.10 * r()), R = (top ? 0.30 : 0.24 + 0.08 * r()) * wide * (L ? 1 : 1.25), at: V = [Math.cos(a) * d, y, Math.sin(a) * d];
      if (L) b.limb(fork, [at[0] * 0.8, at[1] - R * 0.3, at[2] * 0.8], 0.012, 0.005, BARK, 0.3);
      const hue = lin(mix(base, r() < 0.5 ? 0x9db84a : 0x3d6b30, r() * 0.28)), up = (at[1] - tall) / high;
      b.heart(at, R * 0.66, R * 0.60, hue, 0.30, 0.6 + up);
      const n = L === 2 ? 17 : L ? 9 : 5;
      for (let c = 0; c < n; c++) {
        const t = 1 - 1.55 * ((c + 0.5) / n), q = c * 2.39996 + r() * 0.7, s = Math.sqrt(Math.max(0, 1 - t * t)), o: V = [Math.cos(q) * s, t, Math.sin(q) * s], p = add(at, o, R * (0.74 + r() * 0.22)), out = unit(add(o, [(r() - 0.5) * 0.9, (r() - 0.5) * 0.9 + 0.25, (r() - 0.5) * 0.9])), soft = unit(add(unit(add(p, crown, -1)), o, 0.75));
        b.card(fine ? CELL.fine : CELL.spray, p, out, R * (L === 2 ? 1.02 : L ? 1.3 : 1.7) * (0.85 + r() * 0.35), r() * 6.28, soft, hue, (0.50 + 0.34 * Math.max(0, Math.min(1, up + 0.35 * t)) + 0.30 * Math.max(0, t)) * (0.88 + r() * 0.24), 0.5 + up);
      }
    }
  };
}
/** A conifer: whorls of drooping boughs, short and bright at the tip of the tree. */
function fir(seed: number, whorls: number, wide: number, high: number, snow: boolean) {
  return (b: Bush) => {
    const r = stream(seed), L = b.level, n = L === 2 ? whorls : L ? whorls - 2 : 5;
    b.limb([0, -0.05, 0], [0, high * 0.96, 0], 0.024, 0.004, lin(0x5b4736), 0.5);
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1), y = high * (0.13 + 0.83 * t ** 0.92), R = wide * (0.5 * (1 - t) ** 0.8 + 0.045) * (0.9 + r() * 0.2), m = L === 2 ? Math.round(9 - 4 * t) : L ? Math.round(7 - 3 * t) : 5, base = lin(snow ? mix(0x3a6350, 0xf2f8fc, 0.34 + 0.4 * t) : mix(0x3f7a48, 0x7db062, t * 0.42 + r() * 0.12));
      for (let c = 0; c < m; c++) {
        const a = ((c + (k % 2) * 0.5 + (r() - 0.5) * 0.4) / m) * 6.283, d: V = [Math.cos(a), 0, Math.sin(a)], l = R * (0.85 + r() * 0.3), droop = (0.30 + 0.25 * (1 - t)) * l, pts: V[] = [];
        for (let s = 0; s <= (L === 2 ? 3 : 2); s++) { const u = s / (L === 2 ? 3 : 2); pts.push([d[0] * l * u, y + 0.06 * l * Math.sin(u * 3) - droop * u ** 1.5, d[2] * l * u]); }
        b.strip(CELL.fir, pts, [-d[2], 0, d[0]], l * (L === 2 ? 1.05 : L ? 1.35 : 1.7) * (1 + 0.5 * t), (p) => unit([p[0], 0.55 * wide + (p[1] - y) * 0.5, p[2]]), base, (u) => 0.42 + 0.62 * u, (u) => (0.3 + t) * (0.4 + u * 0.6), L ? 0.10 : 0);
      }
    }
    b.card(CELL.fir, [0, high * 0.97, 0], [1, 0, 0], high * 0.13, 1.57, [0, 1, 0], lin(snow ? 0xeaf4fa : 0x86b86a), 1, 1.2);
  };
}
function palm(seed: number, lean: number, high: number, fronds: number) {
  return (b: Bush) => {
    const r = stream(seed), L = b.level, n = L === 2 ? 9 : L ? 5 : 2; let p: V = [0, -0.04, 0];
    for (let k = 1; k <= n; k++) { const t = k / n, q: V = [lean * high * (0.35 * t + 0.45 * t * t), high * t, 0]; b.limb(p, q, 0.024 - 0.010 * (t - 1 / n) + (k % 2) * 0.0018, 0.022 - 0.010 * t, lin(mix(0x8d7150, 0xa88c62, k % 2 ? 0.7 : 0.1)), t * 0.35); p = q; }
    const m = L ? fronds : 7, segs = L === 2 ? 6 : L ? 4 : 2;
    for (let k = 0; k < m; k++) {
      const a = k * 2.39996, up = k / m, d: V = [Math.cos(a), 0, Math.sin(a)], l = 0.30 * (0.86 + r() * 0.26), rise = 0.62 * up + 0.05, pts: V[] = [];
      for (let s = 0; s <= segs; s++) { const u = s / segs; pts.push([p[0] + d[0] * l * u * (1 - 0.18 * u), p[1] + l * (rise * u * 1.5 - (0.62 + rise * 0.8) * u * u), p[2] + d[2] * l * u * (1 - 0.18 * u)]); }
      b.strip(CELL.frond, pts, [-d[2], 0, d[0]], 0.165, (q) => unit([q[0] - p[0], 0.24, q[2] - p[2]]), lin(mix(0x5b9a4c, 0x9cc46c, up * 0.6 + r() * 0.2)), (u) => 0.55 + 0.45 * Math.min(1, u * 2), (u) => 0.35 + u * 1.1, L ? 0.18 : 0);
    }
    if (L) for (let k = 0; k < 4; k++) b.heart([p[0] + Math.cos(k * 1.6) * 0.02, p[1] - 0.018, Math.sin(k * 1.6) * 0.02], 0.014, 0.016, lin(0x7a5530), 1, 0.35);
  };
}
/** Upright crossed cards: grass, ferns, seaweed. Lit from above like the ground they grow on. */
function tuft(cell: number, seed: number, n: number, wide: number, high: number, spread: number, color: number, sway: number, splay = 0) {
  return (b: Bush) => {
    const r = stream(seed), m = b.level === 2 ? n : Math.max(2, Math.round(n * 0.6));
    for (let k = 0; k < m; k++) {
      const a = (k / m) * Math.PI * (splay ? 2 : 1) + r() * 0.5, o = r() * 6.28, d = spread * Math.sqrt(r()), x = Math.cos(o) * d, z = Math.sin(o) * d, tip = splay * (0.7 + r() * 0.6), h = high * (0.75 + r() * 0.4), side: V = [Math.cos(a), 0, Math.sin(a)], pts: V[] = [[x, -0.02, z], [x + tip * 0.35 * -side[2], h * 0.55, z + tip * 0.35 * side[0]], [x + tip * -side[2], h, z + tip * side[0]]];
      b.strip(cell, b.level === 2 ? pts : [pts[0], pts[2]], side, wide * (0.8 + r() * 0.4), () => [0, 1, 0], lin(color), (t) => 0.80 + 0.34 * t, (t) => t * sway, 0, true);
    }
  };
}
function shrub(b: Bush) {
  const r = stream(23), n = b.level === 2 ? 20 : b.level ? 11 : 6, hue = lin(0x6b9440);
  b.heart([0, 0.24, 0], 0.30, 0.26, hue, 0.32, 0.3);
  for (let k = 0; k < n; k++) { const t = 1 - 1.15 * ((k + 0.5) / n), a = k * 2.39996, s = Math.sqrt(1 - t * t), o: V = [Math.cos(a) * s, t, Math.sin(a) * s]; b.card(k % 3 ? CELL.fine : CELL.spray, [o[0] * 0.34, 0.26 + o[1] * 0.28, o[2] * 0.34], unit(add(o, [(r() - 0.5) * 0.8, 0.3, (r() - 0.5) * 0.8])), b.level ? 0.46 : 0.7, r() * 6.28, o, hue, 0.62 + 0.45 * Math.max(0, t), 0.25 + 0.2 * t); }
}
const PLANTS: Record<string, [(b: Bush) => void, number?]> = {
  oak1: [broad(31, 0.46, 0.34, 0.15, 0x5f8a38, false)], oak2: [broad(47, 0.36, 0.42, 0.17, 0x567f36, true)], oak3: [broad(58, 0.54, 0.27, 0.14, 0x6a9040, false)],
  fir1: [fir(7, 11, 0.40, 0.64, false)], fir2: [fir(19, 13, 0.34, 0.78, false)], firsnow: [fir(8, 11, 0.38, 0.64, true)],
  palm1: [palm(3, 0.42, 0.50, 15)], palm2: [palm(4, -0.24, 0.58, 17)],
  bush: [shrub],
  grass: [tuft(CELL.grass, 41, 8, 0.95, 0.52, 0.30, 0x7fa045, 0.9, 0.62), 0.01],
  fern: [tuft(CELL.fern, 43, 6, 1.0, 0.5, 0.06, 0x6a9a48, 0.6, 0.6), 0.01],
  weed: [tuft(CELL.weed, 47, 6, 1.0, 0.8, 0.18, 0x4a7f40, 1.6, 0.5), 0.01],
};
export const LEAFY = new Set(Object.keys(PLANTS));
export function growPlant(name: string, level: Level) { const [f, glow = 0] = PLANTS[name], b = new Bush(level, glow); f(b); return b.done(); }
