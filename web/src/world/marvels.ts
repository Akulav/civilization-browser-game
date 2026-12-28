// The sights of the world: natural wonders, atolls, springs, oases and veins of ore. Each is one
// sculpted skin with its colours worked out point by point, plus shared plants and boulders.
import { type Builder, lin, mix } from "./kit.ts";
import { CORAL, FIR, LEAF, PALM, ROCK, BLADE, tint } from "./models.ts";
import { hash, vnoise } from "./noise.ts";

type Rand = () => number;
type Ground = (x: number, z: number) => number;
type RGB = readonly [number, number, number];

const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const n2 = (x: number, z: number, f: number, s = 0) => vnoise(x * f + 400, z * f + 400, 1024, s) * 2 - 1;
const fbm = (x: number, z: number, f: number, s = 0) => n2(x, z, f, s) * 0.55 + n2(x, z, f * 2.1, s + 1) * 0.28 + n2(x, z, f * 4.3, s + 2) * 0.17;
/** Thin lines where the noise crosses zero. */
const vein = (x: number, z: number, f: number, s = 0) => 1 - Math.min(1, Math.abs(fbm(x, z, f, s)) * 5);
const rgb = (c: number): RGB => { const v = lin(c); return [v.r, v.g, v.b]; };
const lerp = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dim = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
/** A run of colours along 0..1. */
function run(...stops: [number, number][]) {
  const s = stops.map(([t, c]) => [t, rgb(c)] as const);
  return (t: number): RGB => { for (let i = 1; i < s.length; i++) if (t <= s[i][0]) return lerp(s[i - 1][1], s[i][1], clamp((t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]))); return s[s.length - 1][1]; };
}
/** Grid sizes shrink with distance. */
const fine = (b: Builder, n: number) => Math.max(5, Math.round(n * [0.22, 0.55, 1][b.level]));

/** A round patch of land: `f` gives height, colour and glow at each spot. `R` is its edge at an angle. */
function patch(b: Builder, nu: number, nv: number, R: (a: number) => number, f: (x: number, z: number, d: number, a: number, u: number) => [number, RGB, number?, number?], cx = 0, cz = 0) {
  b.sheet(fine(b, nu), fine(b, nv), (u, v) => { const a = v * TAU, d = u * R(a), x = Math.cos(a) * d, z = Math.sin(a) * d, [y, c, g, s] = f(x + cx, z + cz, d, a, u); return [x + cx, y, z + cz, c, g, s]; }, { loop: true });
}
/** Still water in a hollow: `deep` runs from the rim to the middle. */
function pond(b: Builder, cx: number, cz: number, R: number, y: (x: number, z: number) => number, deep: (t: number) => RGB, seed: number, wob = 0.16, glow = 0) {
  patch(b, 14, 44, (a) => R * (1 + wob * n2(Math.cos(a) * 1.4 + cx * 9, Math.sin(a) * 1.4 + cz * 9, 1, seed)), (x, z, _d, _a, u) => [y(x, z), deep(clamp(1 - u + 0.05 * n2(x, z, 14, seed + 3))), glow], cx, cz);
}
/** A boulder with a grain of its own; `skin` colours it by place and by how high up it is. */
function lump(b: Builder, x: number, y: number, z: number, sx: number, sy: number, sz: number, seed: number, skin: (x: number, y: number, z: number, up: number) => [RGB, number?], rough = 0.3) {
  b.sheet(fine(b, 26), fine(b, 40), (u, v) => {
    const th = u * Math.PI, a = v * TAU, nx = Math.sin(th) * Math.cos(a), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(a);
    // Broken faces: the ball is planed off along a few random cuts.
    let r = 1; for (let k = 0; k < 9; k++) { const p = hash(seed, k) * TAU, q = hash(seed, k, 1) * 1.7 - 0.5, c = Math.sqrt(Math.max(0, 1 - q * q * 0.5)), d = nx * Math.cos(p) * c + ny * q * 0.7 + nz * Math.sin(p) * c; if (d > 0.35) r = Math.min(r, (0.62 + hash(seed, k, 2) * 0.24) / d); }
    r *= 1 + rough * 0.3 * (fbm(nx * 2 + seed, nz * 2 + ny * 1.7, 1.6, 4));
    const [c, g] = skin(nx, ny, nz, clamp(ny * 0.5 + 0.5));
    return [x + nx * r * sx, y + ny * r * sy, z + nz * r * sz, dim(c, 0.62 + 0.38 * smooth(-0.3, 0.6, ny)), g];
  }, { loop: true, solid: true });
}
/** A six-sided crystal from a foot, along a lean, deep-coloured below and clear at the tip. */
function shard(b: Builder, x: number, y: number, z: number, len: number, w: number, lean: number, turn: number, cols: (t: number) => RGB, glow = 0, sides = 6) {
  const dx = Math.sin(lean) * Math.cos(turn), dz = Math.sin(lean) * Math.sin(turn), dy = Math.cos(lean), px = Math.cos(turn) * dy, pz = Math.sin(turn) * dy, py = -Math.sin(lean), qx = -Math.sin(turn), qz = Math.cos(turn), s0 = hash(Math.round(x * 999), Math.round(z * 999));
  const at = (k: number, t: number): [number, number, number] => { const a = (k / sides) * TAU + s0 * 6, r = w * (0.82 + 0.3 * hash(k % sides, Math.round(s0 * 1e4))) * (t < 0.99 ? 1 - t * 0.12 : 0), off = t < 0.99 && t > 0.5 ? (hash(k % sides, 7, Math.round(s0 * 1e4)) - 0.5) * 0.16 : 0, u = Math.cos(a) * r, v = Math.sin(a) * r, l = len * (t + off); return [x + dx * l + px * u + qx * v, y + dy * l + py * u, z + dz * l + pz * u + qz * v]; };
  for (let k = 0; k < sides; k++) {
    const k2 = 0.78 + 0.34 * hash(k, 3, Math.round(s0 * 1e4));
    b.sheet(b.level ? 5 : 1, 1, (u, v) => [...at(k + v, u * 0.74), dim(cols(u * 0.74), k2), glow * (0.4 + u)] as never, { solid: false });
    b.sheet(1, 1, (u, v) => [...at(k + v, u ? 1 : 0.74), dim(cols(u ? 1 : 0.8), k2 * 1.08), glow * 1.5] as never);
  }
}
const ICE = run([0, 0x2f7fae], [0.35, 0x74bfe0], [0.75, 0xcdeefb], [1, 0xffffff]);
const rocks = (b: Builder, r: Rand, x: number, y: number, z: number, s: number, c: number, n = 3) => { for (let i = 0; i < n; i++) b.plant(i % 2 ? "rock2" : "rock1", x + (r() - 0.5) * s, y, z + (r() - 0.5) * s, r() * 6, s * (0.4 + r() * 0.5), tint(ROCK, mix(c, 0x3b3633, r() * 0.35)), 0.7 + r() * 0.6); };
const around = (r: Rand, n: number, a: number, c: number, f: (x: number, z: number, i: number) => void) => { for (let i = 0; i < n; i++) { const t = ((i + r() * 0.8) / n) * TAU, d = a + (c - a) * Math.sqrt(r()); f(Math.cos(t) * d, Math.sin(t) * d, i); } };
const rough = (R: number, seed: number, k = 0.1) => (a: number) => R * (1 + k * n2(Math.cos(a) * 1.6, Math.sin(a) * 1.6, 1.5, seed) + k * 0.5 * n2(Math.cos(a) * 1.6, Math.sin(a) * 1.6, 5, seed));

const POOL = run([0, 0x8fd8c4], [0.25, 0x3fb7b4], [0.7, 0x1f8aa6], [1, 0x17688f]);

/** Models of the features and natural wonders. Returns false for ids it does not know. */
export function marvel(b: Builder, id: string, r: Rand, g: Ground): boolean {
  const y0 = g(0, 0), rim = Math.min(...[0, 1, 2, 3, 4, 5].map((k) => g(Math.cos(k * 1.047) * 0.8, Math.sin(k * 1.047) * 0.8)));
  switch (id) {
    case "emberhorn": { // a volcano with a burning throat
      const H = 1.18, C = 0.155, stone = run([0, 0x4a3d34], [0.3, 0x3a302c], [0.62, 0x2b2524], [0.86, 0x4b3a36], [1, 0x7a4a3c]), hot = run([0, 0x5a1408], [0.3, 0xc7300c], [0.65, 0xff7a1c], [1, 0xffe08a]);
      const flows = [0.5, 1.75, 2.75, 4.0, 5.2].map((a, i) => ({ a, reach: [0.74, 0.5, 0.8, 0.46, 0.68][i], w: [0.1, 0.07, 0.11, 0.065, 0.085][i] }));
      patch(b, 100, 230, rough(0.84, 3, 0.09), (x, z, d, a) => {
        if (d < C) { const k = d / C, c = vein(x, z, 26, 5) * 0.75 + 0.25, wall = smooth(0.62, 1, k); return [rim + H * (0.8 + 0.17 * wall), lerp(hot(clamp(c + 0.15)), rgb(0x2c1512), wall * 0.85), (0.5 + 1.5 * c) * (1 - wall * 0.9)]; }
        const t = clamp((d - C) / (0.84 - C)), ribs = Math.abs(n2(Math.cos(a) * 3.2, Math.sin(a) * 3.2, 2.2, 8)), mouth = 0.05 * n2(Math.cos(a) * 2, Math.sin(a) * 2, 2, 12);
        let h = H * ((1 - t) ** 1.55 * (0.97 + mouth) + 0.0), lava = 0;
        h += (ribs - 0.35) * 0.17 * smooth(0, 0.3, t) * smooth(1, 0.6, t) + fbm(x, z, 11, 2) * 0.035 * smooth(1, 0.8, t);
        for (const f of flows) { const m = f.a + 0.16 * Math.sin(d * 13 + f.a * 5) + 0.07 * Math.sin(d * 29 + f.a), da = Math.abs(((a - m + Math.PI * 3) % TAU) - Math.PI) * d, w = f.w * (0.34 + 0.5 * smooth(0, 0.5, t)) * smooth(f.reach + 0.05, f.reach - 0.25, d); if (w > 0) lava = Math.max(lava, 1 - smooth(w * 0.25, w, da)); }
        h -= lava * 0.018;
        const crust = clamp(vein(x, z, 20, 9) * 0.6 + 0.5), c = lava * crust * (1 - 0.45 * t), k = clamp(1 - t + fbm(x, z, 7, 4) * 0.22);
        let col = lerp(stone(k), rgb(0x8d8078), smooth(0.35, 0.75, n2(x, z, 9, 6)) * 0.35 * smooth(0.1, 0.5, t)); col = dim(col, 0.72 + 0.5 * ribs);
        if (lava > 0.02) col = lerp(dim(col, 0.6), hot(clamp(c * 1.25)), smooth(0.05, 0.4, lava));
        return [Math.max(g(x, z) + 0.012, rim - 0.02 + h) - smooth(0.95, 1, t) * 0.05, col, lava > 0.05 ? 1.9 * c * c : 0];
      });
      around(r, 12, 0.6, 0.84, (x, z) => rocks(b, r, x, g(x, z), z, 0.1 + r() * 0.08, 0x3a3230, 2));
      return true;
    }
    case "veil_falls": { // a horseshoe cliff with a curtain of water
      const H = 0.62, foot = Math.min(y0, g(0, 0.35)) + 0.004, strata = run([0, 0x5a554b], [0.22, 0x837a68], [0.38, 0x6a6356], [0.6, 0x968b74], [0.78, 0x746c5c], [1, 0x8d866f]);
      const edge = (x: number) => -0.1 - 0.17 * Math.cos(clamp(x / 0.42, -1, 1) * Math.PI * 0.5) ** 2 + 0.05 * n2(x, 0, 7, 3), tall = (x: number) => H * (1 - smooth(0.35, 0.8, Math.abs(x) + 0.06 * n2(x, 3, 4, 8))) * (1 + 0.08 * n2(x, 1, 6, 5));
      const face = (x: number, t: number, off = 0): [number, number, number] => { // t: 0 the back slope, 0.45 the lip, 1 the foot
        const h = tall(x), e = edge(x);
        if (t < 0.45) { const k = t / 0.45; return [x, Math.max(g(x, -0.8 + (e + 0.8) * k), foot + h * smooth(0, 0.75, k) * (1 + 0.05 * fbm(x, k, 6, 1))) + off, -0.8 + (e + 0.8) * k]; }
        const k = (t - 0.45) / 0.55, step = Math.floor(k * 6 + n2(x, 0, 9, 2) * 0.7) / 6, bulge = (step * 0.1 + 0.05 * k) * (0.5 + h / H * 0.5) + fbm(x * 1.6, k * 0.7, 9, 7) * 0.045;
        return [x, foot - 0.06 + (h + 0.06) * (1 - k), e + bulge + off];
      };
      b.sheet(fine(b, 90), fine(b, 130), (u, v) => {
        const x = -0.8 + 1.6 * v, [px, py, pz] = face(x, u), k = clamp((py - foot) / H + 0.05 * fbm(x, py, 6, 4)), top = smooth(0.47, 0.4, u), moss = smooth(0.05, 0.4, fbm(px, pz + py, 8, 6));
        let c = lerp(strata(k), rgb(0x4d6b33), Math.max(top * 0.95, moss * 0.45)); if (u > 0.45) c = dim(c, 0.72 + 0.4 * (0.5 + 0.5 * n2(x * 3, py, 9, 3)) - 0.24 * smooth(0.3, 0.12, Math.abs(x)));
        return [px, py, pz, c];
      });
      // The river above, the fall, and its spray-white foot.
      const white = rgb(0xf6fdff), blue = rgb(0x7cc4dc), W = 0.17;
      b.sheet(fine(b, 60), fine(b, 40), (u, v) => {
        const s = v * 2 - 1, t = 0.16 + u * 0.84, fall = smooth(0.42, 0.5, t), w = W * smooth(0, 0.12, u) * (0.62 + 0.38 * smooth(0.2, 0.5, t) + 0.12 * fall * u), x = s * w + 0.05 * Math.sin(t * 9) * (1 - fall), [px, py, pz] = face(x, t, 0), streak = 0.5 + 0.5 * n2(s * 3, u * 0.7, 9, 2);
        return [px, py + (1 - fall) * 0.012, pz + fall * (0.035 + 0.02 * (1 - s * s) + 0.012 * streak), lerp(blue, white, clamp(fall * (0.35 + 0.65 * streak) + smooth(0.75, 1, u) * 0.5)), 0.1 * fall, 0.25 * fall];
      });
      const pool = run([0, 0xb9b08c], [0.1, 0x86cfc0], [0.4, 0x3aa9b2], [1, 0x1f7f9c]);
      patch(b, 26, 70, (a) => 0.4 * (1 + 0.15 * n2(Math.cos(a) * 1.5, Math.sin(a) * 1.5, 1.4, 5)) * (Math.sin(a) < 0 ? 0.8 : 1), (x, z, _d, _a, u) => { const f = smooth(0.24, 0.05, Math.hypot(x * 0.9, z - 0.06)) * (0.75 + 0.25 * n2(x, z, 30, 2)); return [Math.max(foot, g(x, z)) + 0.008 + f * 0.014, lerp(pool(1 - u), white, clamp(f + 0.25 * smooth(0.55, 0.9, vein(x, z, 9, 4)))), 0.05]; }, 0, 0.24);
      for (let i = 0; i < 15; i++) { const a = i / 15 * TAU + r() * 0.2, x = Math.cos(a) * 0.43, z = 0.24 + Math.sin(a) * 0.42; if (z > -0.02) rocks(b, r, x, Math.max(foot - 0.02, g(x, z)), z, 0.1 + r() * 0.07, 0x7c776a, 2); }
      for (let i = 0; i < 26; i++) { const x = (r() - 0.5) * 1.35, k = 0.12 + r() * 0.28, p = face(x, k); if (Math.abs(x) < 0.2) continue; b.plant(r() < 0.55 ? "fir1" : "fir2", p[0], p[1] - 0.01, p[2], r() * 6, 0.4 + r() * 0.32, tint(FIR, mix(0x2f6240, 0x5d9150, r()))); }
      around(r, 12, 0.6, 0.86, (x, z) => { if (z > 0.1) (r() < 0.5 ? b.plant("bush", x, g(x, z), z, r() * 6, 0.12 + r() * 0.06, tint(LEAF, mix(0x47792c, 0x7fae48, r()))) : b.plant("fir2", x, g(x, z), z, r() * 6, 0.5 + r() * 0.3, tint(FIR, 0x47794a))); });
      return true;
    }
    case "glass_flats": { // a salt mirror, cracked into plates, with blades of glass
      const salt = run([0, 0xd9d2bd], [0.12, 0xf1f1ea], [0.4, 0xd5e8ee], [1, 0xa9d3e4]);
      const cell = (x: number, z: number) => { const q = 7.5; let a = 9, c = 9; const i = Math.floor(x * q), j = Math.floor(z * q); for (let m = -1; m <= 1; m++) for (let n = -1; n <= 1; n++) { const d = Math.hypot(i + m + hash(i + m + 50, j + n + 50) - x * q, j + n + hash(i + m + 50, j + n + 50, 4) - z * q); if (d < a) { c = a; a = d; } else if (d < c) c = d; } return c - a; };
      patch(b, 84, 210, rough(0.8, 6, 0.12), (x, z, _d, _a, u) => { const e = 1 - smooth(0.03, 0.2, cell(x, z)); return [Math.max(g(x, z), y0 - 0.01) + 0.012 + e * 0.012 - smooth(0.9, 1, u) * 0.03, lerp(dim(salt(1 - u + 0.06 * n2(x, z, 8)), 0.94 + 0.08 * n2(x, z, 3, 2)), [1, 1, 1], e * 0.85), 0.04]; });
      const glass = run([0, 0x1f6f86], [0.3, 0x49b3c6], [0.7, 0xa9ecf2], [1, 0xffffff]), violet = run([0, 0x4a3f94], [0.35, 0x8478cf], [0.75, 0xcfc8f7], [1, 0xffffff]);
      for (let k = 0; k < 7; k++) {
        const a = k * 0.9 + 0.3 + r() * 0.3, d = 0.34 + (k % 3) * 0.14, cx = Math.cos(a) * d, cz = Math.sin(a) * d, big = k % 3 === 0 ? 1.35 : 0.85, col = k % 3 === 1 ? violet : glass;
        for (let i = 0; i < 9; i++) { const t = i * 2.4 + r(), e = i ? 0.03 + r() * 0.055 : 0; shard(b, cx + Math.cos(t) * e, y0 - 0.02, cz + Math.sin(t) * e, big * (i ? 0.14 + r() * 0.2 : 0.46), big * (i ? 0.014 + r() * 0.012 : 0.034), i ? 0.2 + r() * 0.55 : r() * 0.16, t, col, 0.14); }
      }
      return true;
    }
    case "weeping_stones": { // arches carved by wind and water, still dripping
      const band = run([0, 0x9a5a3a], [0.18, 0xc98a5c], [0.32, 0xa8663f], [0.5, 0xdba878], [0.64, 0xb97648], [0.82, 0xe3b888], [1, 0xc58a5a]);
      const arch = (cx: number, cz: number, yaw: number, span: number, h: number, w: number, s: number) => b.at(cx, 0, cz, yaw, 1, () => {
        const c = Math.cos(yaw), q = Math.sin(yaw), low = (x: number) => g(cx + x * c, cz - x * q) - 0.05;
        b.sheet(fine(b, 90), fine(b, 34), (u, v) => {
          const a = Math.PI * (1 - u), e = Math.sin(a), X = Math.cos(a) * span, t = v * TAU, foot = smooth(0.5, 0, e), wd = w * (0.6 + foot * 0.7) * (1 + 0.42 * n2(u * 3.4, s, 2, s)), Y = low(X) * (1 - e) + low(0) * e + h * e ** 0.62;
          const nx = Math.cos(a) * 0.8, ny = e, l = Math.hypot(nx, ny), y = Y + Math.cos(t) * wd * (ny / l), lay = y * 11 + n2(X, y, 3, s) * 0.5, cut = 1 + 0.11 * Math.tanh(2.5 * Math.sin(lay * TAU)) + 0.34 * n2(X * 2.6 + s + Math.cos(t) * 0.35, y * 2.6 + Math.sin(t) * 0.35, 2.2, s) + 0.12 * fbm(X * 2 + Math.sin(t) * 0.2 + s, y * 2, 9, s);
          const x = X + Math.cos(t) * wd * (nx / l) * cut, yy = Y + Math.cos(t) * wd * (ny / l) * cut, z = Math.sin(t) * wd * 0.82 * cut, wet = smooth(0.35, 0.7, n2(X * 5, z * 5, 2.2, s + 5)) * smooth(-0.2, -0.9, Math.cos(t));
          let k = lay - Math.floor(lay); k = 0.5 + 0.5 * Math.sin(k * TAU); let col = lerp(band(clamp((yy - y0) / 0.9 + k * 0.12)), rgb(0x7f4a30), k * 0.3); col = lerp(dim(col, 0.78 + 0.26 * Math.max(0, Math.cos(t))), rgb(0x4f6b33), smooth(0.55, 0.95, Math.cos(t)) * smooth(0.0, 0.5, fbm(X, z, 9, s + 2)) * 0.8);
          return [x, yy, z, lerp(col, rgb(0x3d3a33), wet * 0.6)];
        }, { loop: true, solid: false });
        // What drips from the brow.
        for (let i = 0; i < 5; i++) { const x = (r() - 0.5) * span * 0.9, y = low(0) + h * Math.sqrt(1 - (x / span) ** 2) ** 0.62 - w * 0.6; b.bone(0xbfeaf4, [x, y, 0.02], [x + 0.004, low(x) + 0.05, 0.03], 0.0032, { glow: 0.25, sway: 0.3, ao: 1 }, "cyl"); }
      });
      patch(b, 40, 110, rough(0.76, 23, 0.16), (x, z, _d, _a, u) => { const k = 0.5 + 0.5 * fbm(x, z, 5, 3); return [g(x, z) + 0.012 + 0.012 * k - smooth(0.86, 1, u) * 0.03, lerp(rgb(0xd3a472), rgb(0xa8693f), k * 0.8 * (1 - u * 0.3))]; });
      arch(-0.02, -0.2, 0.1, 0.42, 0.62, 0.15, 2); arch(0.42, 0.28, -0.75, 0.22, 0.32, 0.095, 7); arch(-0.46, 0.3, 0.8, 0.2, 0.25, 0.085, 11);
      // Pillars whose arch fell long ago.
      for (const [x, z, h, w] of [[0.62, -0.18, 0.42, 0.085], [-0.62, -0.05, 0.3, 0.09], [0.2, 0.55, 0.17, 0.08]]) { const y = g(x, z); lump(b, x, y + h * 0.42, z, w, h * 0.62, w * 0.9, Math.round(x * 100) + 70, (_x, ny) => { const k = 0.5 + 0.5 * Math.sin((ny * h * 0.6) * 70); return [lerp(band(clamp(ny * 0.5 + 0.5)), rgb(0x7f4a30), k * 0.35)]; }, 0.5); }
      pond(b, 0, -0.12, 0.25, (x, z) => Math.max(g(x, z), y0) + 0.034, POOL, 4);
      around(r, 14, 0.24, 0.84, (x, z, i) => (i % 3 ? b.plant("bush", x, g(x, z), z, r() * 6, 0.08 + r() * 0.05, tint(LEAF, mix(0x5c8a3a, 0x9aa850, r()))) : rocks(b, r, x, g(x, z), z, 0.13, 0xb97a50, 3)));
      return true;
    }
    case "lantern_grove": { // trees lit from within, over a floor of glowing caps
      around(r, 11, 0.2, 0.78, (x, z) => {
        const y = g(x, z), s = 1.05 + r() * 0.5; b.plant(["oak1", "oak2", "oak3"][Math.floor(r() * 3)], x, y, z, r() * 6, s, tint(LEAF, mix(0x2c6a5c, 0x3f8f80, r())), 1 + r() * 0.2);
        for (let k = 0; k < 7; k++) { const a = r() * TAU, d = 0.09 + r() * 0.1 * s, h = y + (0.17 + r() * 0.12) * s, L = 0.02 + r() * 0.05, px = x + Math.cos(a) * d * s, pz = z + Math.sin(a) * d * s, c = [0xffcf5a, 0xffa84a, 0x8af0c8][k % 3]; b.bone(0x2f4a3a, [px, h + 0.05, pz], [px, h - L, pz], 0.0018, { sway: 0.5 }); b.tube(c, [[px, h - L, pz, 0.008, 0.008], [px, h - L - 0.014, pz, 0.017, 0.017], [px, h - L - 0.034, pz, 0.009, 0.009]], { side: [1, 0, 0], glow: 1.5, sway: 0.6, ao: 1 }); }
      });
      around(r, 26, 0.1, 0.84, (x, z, i) => { const y = g(x, z), h = 0.022 + r() * 0.03, w = 0.012 + r() * 0.014, c = i % 3 ? 0x7af0d0 : 0xffc86a; b.tube(0xe6dcc4, [[x, y - 0.01, z, w * 0.3, w * 0.3], [x, y + h, z, w * 0.24, w * 0.24]], { side: [1, 0, 0], glow: 0.2 }); b.tube(c, [[x, y + h - 0.004, z, w, w], [x, y + h + w * 0.4, z, w * 0.8, w * 0.8], [x, y + h + w * 0.8, z, w * 0.25, w * 0.25]], { side: [1, 0, 0], glow: 0.9, ao: 1 }); });
      return true;
    }
    case "steaming_terraces": { // basins of travertine, each spilling into the next
      const N = 7, H = Math.max(0.32, (y0 - rim) * 1.3 + 0.06), water = run([0, 0xd8f4ec], [0.3, 0x7fdcd8], [1, 0x35a9c0]), wall = run([0, 0xb98a5a], [0.4, 0xe6cfa6], [0.8, 0xfaf3e2], [1, 0xffffff]);
      patch(b, 130, 250, rough(0.82, 4, 0.08), (x, z, _d, _a, u) => {
        const s = clamp(1 - Math.hypot((x - 0.1) * 0.95, z + 0.3) / 0.98) * 1.12, q = s * N + 1.1 * n2(x, z, 2.6, 5) + 0.75 * (0.5 - Math.abs(n2(x, z, 7, 6))) + 0.12 * n2(x, z, 17, 6), k = Math.floor(q), f = q - k, up = smooth(0.02, 0.3, f), lip = smooth(0.3, 0.36, f) * smooth(0.5, 0.4, f), pool = smooth(0.42, 0.5, f), y = ((k + up) / N) * H;
        const drip = 0.5 + 0.5 * n2(x, z, 34, 3), col = pool > 0 ? lerp(wall(1), water(clamp((f - 0.45) * 2.2)), pool) : lerp(wall(clamp(up * 0.9 + lip)), rgb(0xcf9a62), (1 - up) * drip * 0.7);
        const e = smooth(0.93, 1, u); return [Math.max(g(x, z) + 0.01, rim + y * (1 - e) + lip * 0.014 - pool * 0.006) - e * 0.04, col, pool * 0.05];
      });
      around(r, 9, 0.72, 0.86, (x, z) => (r() < 0.5 ? rocks(b, r, x, g(x, z), z, 0.1, 0xcdbb98, 2) : b.plant("fir1", x, g(x, z), z, r() * 6, 0.45 + r() * 0.2, tint(FIR, 0x3f7048))));
      return true;
    }
    case "aurora_spire": { // a needle of ice; the light above it is made of sparks (see BREATH)
      const deep = run([0, 0x1f5f92], [0.3, 0x5aa9d6], [0.65, 0xb8e4f6], [1, 0xffffff]), b0 = y0 - 0.1;
      shard(b, 0, b0, 0, 1.95, 0.21, 0.05, 1, deep, 0.05, 7);
      for (let i = 0; i < 15; i++) { const a = i * 2.4 + r() * 0.4, d = 0.13 + (i / 15) * 0.4, h = (1.05 - i * 0.055) * (0.75 + r() * 0.4); shard(b, Math.cos(a) * d, Math.min(b0 + 0.05, g(Math.cos(a) * d, Math.sin(a) * d) - 0.06), Math.sin(a) * d, h, 0.05 + 0.07 * (1 - i / 15) + r() * 0.02, 0.1 + d * 0.65, a, i % 4 === 1 ? ICE : deep, 0.05, 5 + (i % 2)); }
      around(r, 16, 0.5, 0.82, (x, z) => lump(b, x, g(x, z), z, 0.05 + r() * 0.05, 0.03 + r() * 0.03, 0.05 + r() * 0.05, Math.floor(r() * 1e4), (_x, _y, _z, up) => [lerp(rgb(0x8cc6e4), [1, 1, 1], up)]));
      return true;
    }
    case "giants_steps": // basalt columns, packed like a honeycomb and broken off at every height
      for (let q = -9; q <= 9; q++) for (let k = -9; k <= 9; k++) {
        const S = 0.077, x = (q + (k & 1) * 0.5) * S, z = k * S * 0.866, e = Math.hypot(x, z) + 0.05 * n2(x, z, 5, 3); if (e > 0.66) continue;
        const y = g(x, z), h = Math.max(0.03, 0.66 * smooth(0.95, 0.05, Math.hypot(x + 0.2, z + 0.2)) + 0.1 * n2(x, z, 6, 1) + (hash(q + 40, k + 40) - 0.5) * 0.09), c = mix(0x4a4a4e, 0x83817c, hash(q + 9, k + 60)), top = mix(c, hash(q, k + 80) < 0.24 ? 0x6f8a48 : 0xa9a496, 0.5);
        b.put("hex", c, { x, y: y - 0.05, z, sx: S * 0.97, sy: h + 0.05, sz: S * 0.97, ao: 0.42 });
        for (let j = 1; j * 0.07 < h && b.level; j++) b.put("hex", mix(c, 0x2c2c30, 0.35), { x, y: y + j * 0.07 + hash(q, k, j) * 0.03, z, sx: S * 0.985, sy: 0.004, sz: S * 0.985, ao: 1 });
        b.put("hex", top, { x, y: y + h, z, sx: S * 0.93, sy: 0.006, sz: S * 0.93, ao: 1 });
      }
      around(r, 10, 0.68, 0.86, (x, z) => rocks(b, r, x, g(x, z), z, 0.1, 0x5c5b5a, 2));
      return true;
    case "atoll": case "coral_crown": case "blue_eye": { // a ring of reef and sand round a lagoon
      const crown = id === "coral_crown", eye = id === "blue_eye", R0 = eye ? 0.62 : 0.58, sand = run([0, 0xb9a878], [0.35, 0xe2cf9c], [1, 0xf6e9c4]), lagoon = eye ? run([0, 0x9fe6d6], [0.18, 0x3fc3cf], [0.3, 0x1f86b8], [0.44, 0x0f4c8a], [1, 0x061f4c]) : run([0, 0xbdf0dc], [0.3, 0x6fdccf], [1, 0x2fb4bd]);
      const isle = (a: number) => (crown ? 0.55 : eye ? 0.35 : 1) * (0.5 + 0.75 * n2(Math.cos(a) * 1.5, Math.sin(a) * 1.5, 1.5, eye ? 8 : 5)) * smooth(0.1, 0.45, Math.abs(((a - 1.2 + Math.PI * 3) % TAU) - Math.PI));
      const mid = (a: number) => R0 * (1 + 0.09 * n2(Math.cos(a) * 1.6, Math.sin(a) * 1.6, 1.3, 9)), width = (a: number) => 0.13 + 0.05 * n2(Math.cos(a) * 2, Math.sin(a) * 2, 2, 4);
      patch(b, 80, 200, (a) => mid(a) + width(a) * 1.9, (x, z, d, a) => {
        const k = (d - mid(a)) / width(a), h = Math.exp(-k * k * 1.3) * (0.04 + 0.075 * Math.max(0, isle(a))) - 0.045 + 0.006 * fbm(x, z, 16, 2);
        if (k < -1.05) { const e = mid(a) - width(a) * 1.05, k3 = (d / e) ** 3, t = clamp((1 - d / (e * k3 + 0.45 * (1 - k3))) * 1.15); return [-0.034 - 0.014 * smooth(0, 0.3, t), lagoon(clamp(t + 0.04 * n2(x, z, 5, 3) * smooth(0, 0.2, t))), eye ? 0.02 : 0.06]; }
        const green = smooth(0.034, 0.056, h + 0.01 * n2(x, z, 12, 7)); let c = lerp(sand(clamp((h + 0.03) / 0.07)), rgb(0x7fa34c), green * 0.85); if (k > 1.2) c = lerp(c, rgb(0x3f8f98), smooth(1.2, 1.9, k)); if (k < -0.6) c = lerp(c, lagoon(0), smooth(-0.6, -1.05, k));
        return [h - smooth(1.4, 1.9, k) * 0.12, c];
      });
      for (let i = 0; i < 70; i++) {
        const a = r() * TAU, k = (r() - 0.45) * 2.6, d = mid(a) + width(a) * k, x = Math.cos(a) * d, z = Math.sin(a) * d, h = Math.exp(-k * k * 1.3) * (0.04 + 0.075 * Math.max(0, isle(a))) - 0.045;
        if (h > 0.03 && !crown) { if (i % 3 === 0) b.plant(r() < 0.5 ? "palm1" : "palm2", x, h - 0.01, z, r() * 6, 0.7 + r() * 0.35, tint(PALM, mix(0x3f8a50, 0x78b56a, r()))); else b.plant(i % 3 === 1 ? "bush" : "grass", x, h - 0.004, z, r() * 6, 0.07 + r() * 0.06, tint(i % 3 === 1 ? LEAF : BLADE, 0x6d9a44)); }
        else if (Math.abs(k) > 0.8 || crown) b.plant(["coral", "coral", "brain", "rock1"][i % 4], x, Math.min(h, crown ? 0.012 : -0.03) - 0.012, z, r() * 6, (i % 4 === 2 ? 0.07 : i % 4 === 3 ? 0.06 : crown ? 0.12 : 0.08) + r() * 0.06, i % 4 === 3 ? tint(ROCK, 0xb7a98c) : tint(CORAL, [0xff7d6b, 0xffb35c, 0xe86aa8, 0xa77af0, 0xffd9c0][Math.floor(r() * 5)]));
      }
      return true;
    }
    case "oasis": {
      const sand = run([0, 0x6f8f45], [0.45, 0xa6a35c], [1, 0xdcb878]), Y = y0 - 0.006;
      patch(b, 34, 90, rough(0.62, 8, 0.12), (x, z, _d, _a, u) => [g(x, z) + 0.008 - smooth(0.8, 1, u) * 0.03, sand(clamp(u * 1.15 - 0.15 + 0.2 * n2(x, z, 12, 2)))], 0.08, 0);
      pond(b, 0.08, 0, 0.36, (x, z) => Math.max(Y, g(x, z)) + 0.014, run([0, 0xcdb583], [0.08, 0x9fd6b8], [0.3, 0x43b6b2], [1, 0x176f92]), 5, 0.22);
      for (let i = 0; i < 34; i++) { const a = r() * TAU, d = 0.37 + r() * 0.13, x = 0.08 + Math.cos(a) * d, z = Math.sin(a) * d; b.plant("reeds", x, g(x, z), z, r() * 6, 0.08 + r() * 0.06, tint(BLADE, mix(0x5f9a3a, 0x9dbb55, r()))); }
      around(r, 9, 0.5, 0.68, (x, z, i) => (i % 3 === 2 ? rocks(b, r, x, g(x, z), z, 0.11, 0xb8905e, 2) : b.plant(i % 2 ? "palm1" : "palm2", x, g(x, z), z, r() * 6, 0.85 + r() * 0.4, tint(PALM, mix(0x3f8a50, 0x78b56a, r())))));
      return true;
    }
    case "geothermal": { // hot springs: blue hearts, ringed by everything that likes the heat
      const spring = run([0, 0x9a5a34], [0.1, 0xd98a3a], [0.2, 0xe8c04e], [0.32, 0x8fc46a], [0.48, 0x35b3b0], [1, 0x0f5f9c]), crust = run([0, 0xb79a72], [0.5, 0xe2d2b0], [1, 0xf3ead6]);
      for (const [x, z, R] of SPRINGS) {
        patch(b, 30, 90, rough(R * 1.75, Math.round(x * 50) + 60, 0.2), (X, Z, _d, _a, u) => { const e = smooth(1, 0.55, u), k = 0.5 + 0.5 * fbm(X, Z, 18, 4); return [g(X, Z) + 0.01 + e * 0.016 + 0.005 * k * e - smooth(0.85, 1, u) * 0.03, lerp(crust(e * 0.7 + k * 0.3), rgb(0xc77f45), smooth(0.55, 0.9, vein(X, Z, 7, 9)) * 0.6)]; }, x, z);
        pond(b, x, z, R, (X, Z) => Math.max(g(X, Z), g(x, z)) + 0.03, spring, Math.round(x * 100) + 80, 0.18, 0.05);
      }
      around(r, 9, 0.5, 0.82, (x, z) => { if (SPRINGS.every(([X, Z, R]) => Math.hypot(x - X, z - Z) > R * 1.7)) rocks(b, r, x, g(x, z), z, 0.1, 0xb9a888, 2); });
      return true;
    }
  }
  return false;
}
const SPRINGS: [number, number, number][] = [[-0.12, -0.14, 0.27], [0.44, 0.24, 0.13], [-0.42, 0.42, 0.11], [0.4, -0.4, 0.09]];

/** An outcrop of host rock run through with bright veins. */
export function lode(b: Builder, r: Rand, g: Ground, rock: number, seam: number, glow: number, id = "") {
  const seed = Math.floor(r() * 1e4), R = rgb(rock), D = rgb(mix(rock, 0x2a2624, 0.45)), S = rgb(seam), hi = rgb(mix(seam, 0xffffff, 0.35)), X = 0.47, Z = -0.28;
  const skin = (s: number) => (x: number, y: number, z: number, up: number): [RGB, number?] => {
    const v = smooth(0.35, 0.8, vein(x * 1.4 + s, z * 1.4 + y * 2.2, 2.1, s % 50)), n = 0.5 + 0.5 * fbm(x * 2 + y, z * 2 + s, 3, 6), lay = 0.5 + 0.5 * Math.sin(y * 17 + n * 5);
    const c = lerp(lerp(D, R, n), dim(R, 1.18), lay * 0.3 + up * 0.12); return [v > 0 ? lerp(c, lerp(S, hi, n), v) : c, v * (glow < 1 ? glow * 0.3 : glow)];
  };
  for (const [dx, dz, w, h] of [[0, 0, 0.17, 0.2], [0.15, 0.08, 0.11, 0.12], [-0.15, 0.05, 0.12, 0.13], [0.03, 0.16, 0.09, 0.075], [-0.05, -0.15, 0.1, 0.11]]) { const s = seed + Math.round(dx * 100) + 50, k = 0.85 + r() * 0.3; lump(b, X + dx, g(X + dx, Z + dz) + h * 0.25, Z + dz, w * k, h * k, w * (0.8 + r() * 0.35), s, skin(s)); }
  for (let i = 0; i < 9; i++) { const a = r() * TAU, d = 0.2 + r() * 0.13, x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d, s = 0.016 + r() * 0.02; lump(b, x, g(x, z) + s * 0.3, z, s * 1.2, s, s, seed + i, i % 3 ? skin(seed + i) : () => [lerp(S, hi, 0.4), glow * 0.35]); }
  b.plant("pebbles", X, g(X, Z), Z + 0.1, r() * 6, 0.4, tint(ROCK, rock));
  if (id === "gems") for (let c = 0; c < 6; c++) {
    const a = c * 1.05 + r() * 0.4, d = c ? 0.1 + r() * 0.05 : 0, x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d, y = g(x, z) + (c ? 0.09 : 0.18), cols = [run([0, 0x0f6f8a], [0.5, 0x3fc4dc], [1, 0xe2fbff]), run([0, 0x7a1f86], [0.5, 0xd05ad0], [1, 0xffe6ff]), run([0, 0x14703f], [0.5, 0x45c47a], [1, 0xe4ffe9])][c % 3];
    for (let i = 0; i < 6; i++) shard(b, x + (r() - 0.5) * 0.03, y, z + (r() - 0.5) * 0.03, 0.05 + r() * 0.07, 0.009 + r() * 0.007, 0.15 + r() * 0.7, c ? a + (r() - 0.5) * 1.6 : r() * TAU, cols, 0.3);
  }
}
/** A dried pan with cubes of salt standing in it. */
export function saltPan(b: Builder, r: Rand, g: Ground) {
  const c = run([0, 0xcfc0a8], [0.2, 0xf4efe8], [1, 0xffffff]);
  patch(b, 30, 90, rough(0.3, 31, 0.22), (x, z, _d, _a, u) => { const v = smooth(0.4, 0.9, vein(x, z, 7, 3)); return [g(x, z) + 0.012 + v * 0.01 - smooth(0.85, 1, u) * 0.03, lerp(c(1 - u), rgb(0xf1cfcb), (0.5 + 0.5 * n2(x, z, 6, 2)) * 0.35)]; }, 0.42, -0.22);
  for (let k = 0; k < 7; k++) { const a = r() * TAU, d = r() * 0.2, x = 0.42 + Math.cos(a) * d, z = -0.22 + Math.sin(a) * d; for (let i = 0; i < 6; i++) { const s = 0.014 + r() * 0.03; b.put("box", mix(0xffffff, 0xf3d3cf, r() * 0.7), { x: x + (r() - 0.5) * 0.06, y: g(x, z) + r() * 0.012, z: z + (r() - 0.5) * 0.06, s, ry: r() * 6, rx: r() * 0.7, rz: r() * 0.7, ao: 0.85 }); } }
}
/** One dark pool of a marsh, edged with mud. */
export function mire(b: Builder, r: Rand, x: number, z: number, g: Ground) {
  const R = 0.13 + r() * 0.12, s = Math.floor(r() * 900), y = g(x, z);
  // Water finds its level: no pools on a slope or over the edge of a bank.
  for (let k = 0; k < 8; k++) if (Math.abs(g(x + Math.cos(k * 0.785) * R * 1.4, z + Math.sin(k * 0.785) * R * 1.4) - y) > 0.035) return;
  patch(b, 8, 36, rough(R * 1.35, s, 0.22), (X, Z, _d, _a, u) => [g(X, Z) + 0.006 - smooth(0.7, 1, u) * 0.025, lerp(rgb(0x3d3a26), rgb(0x5f6b35), u)], x, z);
  pond(b, x, z, R, (X, Z) => Math.max(g(X, Z), g(x, z)) + 0.01, run([0, 0x5d6a48], [0.2, 0x4a6c62], [1, 0x24433f]), s, 0.24);
  for (let i = 0; i < 4; i++) { const a = r() * TAU, d = R * r() * 0.75, w = 0.012 + r() * 0.012; b.put("cyl", mix(0x5f8f3f, 0x86b050, r()), { x: x + Math.cos(a) * d, y: g(x, z) + 0.012, z: z + Math.sin(a) * d, sx: w * 2, sy: 0.003, sz: w * 1.7, ry: r() * 6, ao: 1 }); }
}
/** Black seep with a skin of rainbow, among stained stones. */
export function seep(b: Builder, r: Rand, g: Ground) {
  const film = run([0, 0x4a3a2a], [0.12, 0x15110f], [0.5, 0x1d1a26], [0.66, 0x3a2a5a], [0.76, 0x1f5a5a], [0.85, 0x6a5a2a], [1, 0x14101a]);
  for (const [x, z, R] of [[0.42, -0.22, 0.17], [0.6, 0.04, 0.07], [0.2, -0.42, 0.06]]) { patch(b, 14, 48, rough(R * 1.45, 70, 0.2), (X, Z, _d, _a, u) => [g(X, Z) + 0.008 - smooth(0.8, 1, u) * 0.03, lerp(rgb(0x2b231d), rgb(0x6f5c40), smooth(0.6, 1, u))], x, z); pond(b, x, z, R, (X, Z) => Math.max(g(X, Z), g(x, z)) + 0.014, (t) => film(clamp(t + 0.25 * n2(t * 9, x, 3, 2))), 90, 0.25); }
  for (let i = 0; i < 8; i++) { const a = i * 0.8, x = 0.42 + Math.cos(a) * 0.25, z = -0.22 + Math.sin(a) * 0.23; rocks(b, r, x, g(x, z), z, 0.08, 0x4a4038, 2); }
}

/** What rises from these places, for the particle system: kind, seconds between puffs, where. */
export const BREATH: Record<string, { id: "steam" | "smoke" | "embers" | "aurora" | "splash" | "fireflies"; every: number; at: [number, number, number][]; k?: number; n?: number }[]> = {
  geothermal: [{ id: "steam", every: 0.5, at: SPRINGS.map(([x, z]) => [x, 0.03, z]) }],
  emberhorn: [{ id: "smoke", every: 0.3, at: [[0, 1.05, 0]], k: 1.4, n: 2 }, { id: "embers", every: 0.35, at: [[0, 0.9, 0]], n: 4 }],
  veil_falls: [{ id: "steam", every: 0.14, at: [[-0.1, 0.04, 0.02], [0, 0.04, 0.05], [0.1, 0.04, 0.02]], k: 0.8 }],
  steaming_terraces: [{ id: "steam", every: 0.3, at: [[0.1, 0.4, -0.25], [-0.2, 0.25, 0], [0.35, 0.2, 0.05], [0.05, 0.12, 0.35]] }],
  aurora_spire: [{ id: "aurora", every: 0.05, at: [[-0.7, 1.5, 0.1], [-0.45, 1.6, -0.1], [-0.2, 1.7, 0], [0.05, 1.75, 0.12], [0.3, 1.7, 0.05], [0.5, 1.6, -0.12], [0.75, 1.5, 0]] }],
  lantern_grove: [{ id: "fireflies", every: 0.25, at: [[-0.4, 0.1, 0.3], [0.3, 0.15, 0.4], [0.45, 0.1, -0.2], [-0.3, 0.1, -0.4], [0, 0.2, 0]] }],
};
