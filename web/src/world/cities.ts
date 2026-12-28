// Cities: a street plan, houses in the manner of their people, a landmark in the middle and
// walls around it. A new civilization picks one of the styles below by name in its data.
import { fortress } from "./strange.ts";
import type { CityV } from "../types";
import type { Town } from "./site.ts";
import { type Builder, mix } from "./kit.ts";
import { chimney, facade, tower } from "./masonry.ts";
import { BLADE, LEAF, tint } from "./models.ts";
import { stream } from "./noise.ts";
import { SKIN } from "./skins.ts";

type Rand = () => number;
type Ground = (x: number, z: number) => number;
interface Look { wall: number[]; roof: number; trim: number; stone: number; tree: "oak3" | "palm1" | "fir1" | "cypress"; house: (b: Builder, r: Rand, L: Look, tall: number) => void; keep: (b: Builder, L: Look, color: number, capital: boolean) => void }
const any = (r: Rand, l: number[]) => l[Math.floor(r() * l.length)];
/** No two roofs were tiled in the same summer. */
const worn = (r: Rand, c: number) => mix(mix(c, 0x8a7a68, 0.18), r() < 0.55 ? 0x4a3a34 : 0xe0c8a0, r() * 0.42);
const pole = (b: Builder, color: number, x: number, y: number, z: number, h = 0.16) => { b.put("cyl", 0x4a3a2c, { x, y, z, sx: 0.006, sy: h, sz: 0.006 }); for (let k = 0; k < 3; k++) b.put("slab", k === 1 ? mix(color, 0xffffff, 0.25) : color, { x: x + 0.014 + k * 0.022, y: y + h - 0.05, z, sx: 0.023, sy: 0.044 - k * 0.006, sz: 0.004, sway: 0.9, ao: 1 }); };
const colonnade = (b: Builder, c: number, n: number, w: number, z: number, y: number, h: number, t = 0.02) => { for (let k = 0; k < n; k++) { const x = (k / (n - 1) - 0.5) * w; b.put("cyl", c, { x, y, z, sx: t, sy: h, sz: t }); if (b.level) { b.put("box", c, { x, y: y + h - 0.008, z, sx: t * 1.5, sy: 0.01, sz: t * 1.5 }); b.put("box", c, { x, y, z, sx: t * 1.5, sy: 0.008, sz: t * 1.5 }); } } };
const minaret = (b: Builder, L: Look, x: number, z: number, h: number) => { b.put("cyl", L.wall[0], { x, z, sx: 0.03, sy: h, sz: 0.03 }); for (const t of [0.55, 0.8]) b.put("flare", L.wall[1], { x, y: h * t, z, sx: 0.048, sy: 0.02, sz: 0.048 }); b.put("spire", L.roof, { x, y: h, z, sx: 0.034, sy: 0.1, sz: 0.034 }); b.put("ball", L.trim, { x, y: h + 0.095, z, s: 0.012 }); };

const gabledHouse = (steep: number, frame: number | null) => (b: Builder, r: Rand, L: Look, t: number) => {
  const h = 0.13 + 0.12 * t, c = any(r, L.wall), w = 0.17 + r() * 0.05;
  b.put("box", c, { sx: w, sy: h, sz: 0.17 }); b.put("roof", worn(r, L.roof), { y: h - 0.005, sx: w + 0.035, sy: steep, sz: 0.215 });
  if (!b.level) return;
  b.put("box", mix(L.stone, 0x6b6358, 0.3), { sx: w + 0.012, sy: 0.026, sz: 0.182 });
  if (frame !== null) {
    for (const z of [-0.0865, 0.0865]) { for (const x of [-0.5, -0.17, 0.17, 0.5]) b.put("box", frame, { x: x * (w - 0.012), z, sx: 0.011, sy: h, sz: 0.009 }); b.put("box", frame, { y: h * 0.52, z, sx: w, sy: 0.011, sz: 0.009 }); }
    b.put("box", mix(c, frame, 0.12), { y: h * 0.53, sx: w + 0.014, sy: h * 0.46, sz: 0.188 });
  }
  facade(b, w, h, 0.17, frame ?? mix(L.trim, 0x6a4a30, 0.6), 0x2c3a44, 0xffd58a);
  chimney(b, w * 0.3, h + steep * 0.4, -0.03, steep * 0.6 + 0.03, 0x86705f);
  if (r() < 0.4) { b.put("box", c, { y: h + 0.012, z: 0.062, sx: 0.045, sy: 0.05, sz: 0.05 }); b.put("gable", L.roof, { y: h + 0.06, z: 0.062, sx: 0.066, sy: 0.034, sz: 0.06, ry: 1.57 }); }
};
const flatHouse = (b: Builder, r: Rand, L: Look, t: number) => {
  const h = 0.12 + 0.13 * t, c = any(r, L.wall), w = 0.17 + r() * 0.05, up = r() < 0.45;
  b.put("box", c, { sx: w, sy: h, sz: 0.18 }); b.put("box", mix(c, 0x6a5238, 0.22), { y: h - 0.004, sx: w - 0.02, sy: 0.008, sz: 0.16 });
  if (up) b.put("box", c, { x: -w * 0.18, y: h, z: -0.03, sx: w * 0.55, sy: 0.08, sz: 0.1 });
  if (!b.level) return;
  for (const z of [-0.085, 0.085]) b.put("box", c, { y: h - 0.005, z, sx: w, sy: 0.026, sz: 0.012 });
  for (const x of [-1, 1]) b.put("box", c, { x: x * (w / 2 - 0.006), y: h - 0.005, sx: 0.012, sy: 0.026, sz: 0.18 });
  for (let k = 0; k < 5; k++) b.put("cyl", 0x5f4128, { x: (k / 4 - 0.5) * w * 0.8, y: h - 0.03, z: 0.1, sx: 0.011, sy: 0.03, sz: 0.011, rx: 1.57 });
  facade(b, w, h, 0.18, mix(c, 0x3a1d10, 0.4), 0x33241c, 0xffbf6a);
  if (!up) for (let k = 0; k < 4; k++) b.put("slab", k % 2 ? 0xefe4cc : L.trim, { x: w * 0.12 + (k - 1.5) * 0.022, y: h + 0.075, z: 0.02, sx: 0.022, sy: 0.004, sz: 0.1, rx: 0.12, ao: 1 });
  b.put("limb", 0xa9552f, { x: w * 0.36, y: h, z: 0.05, sx: 0.026, sy: 0.034, sz: 0.026 });
};
const domedHouse = (b: Builder, r: Rand, L: Look, t: number) => {
  if (r() < 0.62) return flatHouse(b, r, L, t);
  const h = 0.13 + 0.1 * t, c = any(r, L.wall); b.put("box", c, { sx: 0.19, sy: h, sz: 0.19 }); b.put("cyl", c, { y: h, sx: 0.15, sy: 0.022, sz: 0.15 }); b.put("dome", mix(c, L.roof, r() < 0.3 ? 1 : 0.12), { y: h + 0.02, sx: 0.14, sy: 0.075, sz: 0.14 });
  facade(b, 0.19, h, 0.19, mix(c, 0x3a1d10, 0.35), 0x33241c, 0xffcf7a);
};
const hipHouse = (b: Builder, r: Rand, L: Look, t: number) => {
  const h = 0.1 + 0.05 * t, c = any(r, L.wall), w = 0.19 + r() * 0.05, two = t > 0.6;
  b.put("box", 0x8d8578, { sx: w + 0.02, sy: 0.02, sz: 0.19 }); b.put("box", c, { y: 0.015, sx: w, sy: h, sz: 0.165 });
  b.put("hip", worn(r, L.roof), { y: h + 0.01, sx: w + 0.075, sy: two ? 0.05 : 0.1, sz: 0.245 });
  if (two) { b.put("box", c, { y: h + 0.03, sx: w * 0.66, sy: 0.075, sz: 0.11 }); b.put("hip", worn(r, L.roof), { y: h + 0.1, sx: w * 0.66 + 0.07, sy: 0.085, sz: 0.185 }); }
  if (!b.level) return;
  for (const x of [-0.5, -0.17, 0.17, 0.5]) for (const z of [-0.084, 0.084]) b.put("box", 0x4a3424, { x: x * (w - 0.01), y: 0.015, z, sx: 0.011, sy: h, sz: 0.009 });
  for (const x of [-0.33, 0, 0.33]) b.put("slab", 0xf4ecd6, { x: x * (w - 0.01), y: 0.03, z: 0.0845, sx: w * 0.26, sy: h * 0.68, sz: 0.003, glow: 0.35, ao: 1 });
};

/** Tiered towers with swept roofs. */
function pagoda(b: Builder, L: Look, w: number, tiers: number, h: number) {
  let y = 0;
  for (let k = 0; k < tiers; k++) { const q = w * (1 - k / (tiers + 1.2)); b.put("box", L.wall[0], { y, sx: q, sy: h, sz: q * 0.86 }); if (b.level) { b.at(0, y, 0, 0, 1, () => facade(b, q, h, q * 0.86, 0x4a3424, 0x2b2622, 0xffd890, k === 0)); b.put("box", 0x4a3424, { y: y + h - 0.014, sx: q + 0.01, sy: 0.012, sz: q * 0.86 + 0.01 }); } y += h - 0.006; b.put("hip", L.roof, { y, sx: q + 0.085, sy: k === tiers - 1 ? 0.12 : 0.055, sz: q * 0.86 + 0.085 }); y += k === tiers - 1 ? 0.11 : 0.03; }
  for (const s of [-1, 1]) b.put("spire", L.trim, { x: s * 0.022, y: y - 0.02, sx: 0.01, sy: 0.04, sz: 0.01 });
}
function church(b: Builder, L: Look, long: number, tall: number, spire: number) {
  b.put("box", L.wall[0], { sx: 0.16, sy: tall, sz: long }); b.at(0, tall - 0.005, 0, 1.571, 1, () => b.put("roof", L.roof, { sx: long + 0.02, sy: 0.12, sz: 0.2 }));
  b.put("box", L.wall[0], { sx: 0.32, sy: tall * 0.94, sz: 0.12, z: -long * 0.14 }); b.put("roof", L.roof, { y: tall * 0.93, z: -long * 0.14, sx: 0.33, sy: 0.1, sz: 0.15 });
  for (const s of spire > 0.5 ? [-1, 1] : [0]) { const x = s * 0.075, z = long / 2 + 0.01; b.put("box", L.wall[1], { x, z, sx: 0.085, sy: tall * 1.6, sz: 0.085 }); b.put("spire", mix(L.roof, 0x3a4650, 0.4), { x, y: tall * 1.58, z, sx: 0.1, sy: spire * 0.42, sz: 0.1 }); b.put("ball", L.trim, { x, y: tall * 1.58 + spire * 0.41, z, s: 0.012 }); if (b.level) b.at(x, 0, z, 0, 1, () => facade(b, 0.085, tall * 1.6, 0.085, L.wall[2], 0x223040, 0xffdf9a, false)); }
  if (!b.level) return;
  for (let k = 0; k < 6; k++) for (const s of [-1, 1]) { const z = (k / 5 - 0.5) * long * 0.86; b.put("box", L.wall[2], { x: s * 0.088, z, sx: 0.024, sy: tall * 0.86, sz: 0.018 }); b.put("slab", 0x5a86b0, { x: s * 0.081, y: 0.04, z: z + long * 0.075, sx: 0.004, sy: tall * 0.62, sz: 0.024, glow: 0.5, ao: 1 }); }
  b.put("ring", 0xf2c86a, { y: tall * 0.86, z: long / 2 + 0.056, s: 0.05, rx: 1.571, glow: 0.4 }); b.put("slab", 0x3a281a, { z: long / 2 + 0.054, sx: 0.034, sy: 0.07, sz: 0.004, ao: 1 });
}

const LOOKS: Record<string, Look> = {
  // Terracotta gables, white columns, a temple on its podium.
  roman: { wall: [0xeadcc0, 0xd9b48c, 0xf3ead8], roof: 0xb5532f, trim: 0xe6bf6a, stone: 0xd0c4aa, tree: "cypress", house: gabledHouse(0.075, null), keep: (b, L, color, cap) => {
    for (let k = 0; k < 4; k++) b.put("box", 0xe9e0cc, { y: k * 0.014, sx: 0.34 - k * 0.016, sy: 0.016, sz: 0.44 - k * 0.03 });
    b.put("box", 0xf0e8d6, { y: 0.055, z: -0.03, sx: 0.2, sy: 0.17, sz: 0.27 }); for (const z of [0.17, -0.18]) colonnade(b, 0xfaf5ea, 6, 0.26, z, 0.055, 0.17); for (const x of [-0.13, 0.13]) for (let k = 1; k < 7; k++) b.put("cyl", 0xfaf5ea, { x, y: 0.055, z: 0.17 - k * 0.05, sx: 0.02, sy: 0.17, sz: 0.02 });
    b.put("box", 0xf4ecdc, { y: 0.225, z: -0.005, sx: 0.29, sy: 0.022, sz: 0.38 }); b.at(0, 0.245, -0.005, 1.571, 1, () => b.put("roof", L.roof, { sx: 0.39, sy: 0.075, sz: 0.31 })); b.put("ball", L.trim, { y: 0.318, z: 0.185, s: 0.02 });
    if (cap) { for (const s of [-1, 1]) { b.put("cyl", 0xf4ecdc, { x: s * 0.24, z: 0.16, sx: 0.034, sy: 0.4, sz: 0.034 }); b.put("ball", L.trim, { x: s * 0.24, y: 0.4, z: 0.16, sx: 0.036, sy: 0.05, sz: 0.036 }); pole(b, color, s * 0.24, 0.42, 0.16, 0.12); } b.put("cyl", 0xe8dcc4, { x: -0.27, z: -0.12, sx: 0.19, sy: 0.16, sz: 0.19 }); b.put("dome", 0xc9b796, { x: -0.27, y: 0.16, z: -0.12, sx: 0.18, sy: 0.09, sz: 0.18 }); }
  } },
  // White walls, lead domes, slender towers.
  ottoman: { wall: [0xf1e9d8, 0xe2d3b6, 0xd9c2a0], roof: 0x6f8b93, trim: 0xf0c65a, stone: 0xcbbb9c, tree: "cypress", house: (b, r, L, t) => (r() < 0.24 ? domedHouse(b, r, L, t) : gabledHouse(0.085, 0x6a4630)(b, r, { ...L, roof: 0xa8583a }, t)), keep: (b, L, color, cap) => {
    b.put("box", L.wall[0], { sx: 0.34, sy: 0.15, sz: 0.34 }); facade(b, 0.34, 0.15, 0.34, L.wall[2], 0x2d4a58, 0xffdf9a);
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) b.put("dome", L.roof, { x: x * 0.1, y: 0.15, z: z * 0.1, sx: 0.19, sy: 0.085, sz: 0.19 }); for (const x of [-1, 1]) for (const z of [-1, 1]) b.put("dome", L.roof, { x: x * 0.135, y: 0.15, z: z * 0.135, sx: 0.075, sy: 0.045, sz: 0.075 });
    b.put("cyl", L.wall[0], { y: 0.2, sx: 0.215, sy: 0.055, sz: 0.215 }); if (b.level) for (let k = 0; k < 14; k++) { const a = k * 0.4488; b.put("slab", 0xffe0a0, { x: Math.cos(a) * 0.108, y: 0.212, z: Math.sin(a) * 0.108, sx: 0.004, sy: 0.03, sz: 0.018, ry: -a, glow: 0.7, ao: 1 }); }
    b.put("dome", L.roof, { y: 0.253, sx: 0.22, sy: 0.125, sz: 0.22 }); b.put("spire", L.trim, { y: 0.375, sx: 0.014, sy: 0.055, sz: 0.014 });
    for (const x of [-1, 1]) for (const z of cap ? [-1, 1] : [1]) minaret(b, L, x * 0.2, z * 0.2, cap ? 0.44 : 0.36); if (cap) pole(b, color, 0, 0.15, 0.17, 0.16);
  } },
  // Pink and ochre tuff with folded conical roofs.
  conical: { wall: [0xe3b7a0, 0xd08f78, 0xf0d9b8], roof: 0xa8452f, trim: 0xeec05a, stone: 0xb9a596, tree: "oak3", house: (b, r, L, t) => (r() < 0.2 ? (b.put("cyl", any(r, L.wall), { sx: 0.17, sy: 0.12, sz: 0.17 }), b.put("spire", worn(r, L.roof), { y: 0.12, sx: 0.19, sy: 0.15, sz: 0.19 })) : gabledHouse(0.09, null)(b, r, L, t)), keep: (b, L, color, cap) => {
    const c = L.wall[1]; b.put("box", mix(c, 0x6b5a50, 0.3), { sx: 0.4, sy: 0.03, sz: 0.36 }); b.put("box", c, { y: 0.02, sx: 0.34, sy: 0.17, sz: 0.17 }); b.put("roof", L.roof, { y: 0.185, sx: 0.36, sy: 0.08, sz: 0.2 }); b.put("box", c, { y: 0.02, sx: 0.17, sy: 0.17, sz: 0.31 }); b.at(0, 0.185, 0, 1.571, 1, () => b.put("roof", L.roof, { sx: 0.33, sy: 0.08, sz: 0.2 }));
    b.put("cyl", mix(c, 0xffffff, 0.1), { y: 0.21, sx: 0.15, sy: 0.15, sz: 0.15 }); b.put("spire", L.roof, { y: 0.355, sx: 0.175, sy: 0.2, sz: 0.175 }); b.put("slab", L.trim, { y: 0.55, sx: 0.006, sy: 0.05, sz: 0.006 }); b.put("slab", L.trim, { y: 0.576, sx: 0.03, sy: 0.006, sz: 0.006 });
    if (b.level) { for (let k = 0; k < 12; k++) { const a = k * 0.5236; b.put("cyl", L.wall[2], { x: Math.cos(a) * 0.076, y: 0.215, z: Math.sin(a) * 0.076, sx: 0.011, sy: 0.14, sz: 0.011 }); b.put("slab", 0x2a2420, { x: Math.cos(a + 0.26) * 0.0745, y: 0.255, z: Math.sin(a + 0.26) * 0.0745, sx: 0.004, sy: 0.07, sz: 0.012, ry: -a - 0.26, ao: 1 }); } b.at(0, 0.02, 0, 0, 1, () => { facade(b, 0.34, 0.17, 0.17, L.wall[2], 0x2a2420, 0xffcf7a, false); facade(b, 0.17, 0.17, 0.31, L.wall[2], 0x2a2420, 0xffcf7a); }); for (const x of [-0.17, 0.17]) { b.put("box", 0xb0806a, { x, z: 0.2, sx: 0.05, sy: 0.13, sz: 0.014 }); b.put("ring", 0xd9b294, { x, y: 0.095, z: 0.208, s: 0.036, rx: 1.571 }); } }
    if (cap) { b.put("box", c, { x: 0.26, z: -0.12, sx: 0.09, sy: 0.24, sz: 0.09 }); b.put("spire", L.roof, { x: 0.26, y: 0.24, z: -0.12, sx: 0.11, sy: 0.13, sz: 0.11 }); pole(b, color, -0.25, 0.02, 0.12, 0.3); }
  } },
  // Log houses under shingles; a stone-and-timber citadel with an andesite sun.
  timber: { wall: [0x9a7248, 0x86613e, 0xad8558], roof: 0x6a5a40, trim: 0xd8b25a, stone: 0xa39c8c, tree: "fir1", house: (b, r, L, t) => {
    const l = 0.2 + 0.05 * t, c = any(r, L.wall); b.put("box", L.stone, { sx: l + 0.015, sy: 0.04, sz: 0.17 });
    if (b.level) for (let k = 0; k < 6; k++) { const y = 0.044 + k * 0.0185; for (const z of [-0.076, 0.076]) b.put("cyl", mix(c, 0x3a2718, (k % 3) * 0.12), { x: l / 2 + 0.012, y, z, sx: 0.021, sy: l + 0.024, sz: 0.021, rz: 1.571 }); for (const x of [-1, 1]) b.put("cyl", mix(c, 0x3a2718, (k % 2) * 0.14), { x: (x * l) / 2, y: y + 0.006, z: -0.088, sx: 0.021, sy: 0.176, sz: 0.021, rx: 1.571 }); }
    b.put("box", c, { y: 0.035, sx: l - 0.004, sy: 0.115, sz: 0.148 }); b.put("roof", worn(r, L.roof), { y: 0.142, sx: l + 0.05, sy: 0.14, sz: 0.235 });
    if (!b.level) return; b.at(0, 0.035, 0, 0, 1, () => facade(b, l, 0.11, 0.165, 0x4a3220, 0x2e2420, 0xffc46a)); chimney(b, l * 0.25, 0.2, 0, 0.08, 0x7c756b); for (const x of [-1, 1]) b.bone(0x4a3220, [x * (l / 2 + 0.022), 0.27, 0.01], [x * (l / 2 + 0.022), 0.315, -0.022], 0.006, {}, "box");
  }, keep: (b, L, color, cap) => {
    for (const [i, w] of [0.32, 0.27, 0.22].entries()) { const y = i * 0.12; b.put("box", i < 2 ? L.stone : L.wall[1], { y, sx: w, sy: 0.12, sz: w }); if (b.level) { for (let k = 0; k < 7; k++) for (const z of [-1, 1]) b.put("cyl", 0x7a5636, { x: (k / 6 - 0.5) * w * 0.9, y: y + 0.06, z: (z * w) / 2 - 0.008, sx: 0.014, sy: 0.02, sz: 0.014, rx: 1.571 }); if (i) b.at(0, y, 0, 0, 1, () => facade(b, w, 0.12, w, 0x4a3220, 0x2a2018, 0xffc46a, false)); b.put("box", 0x6a4a2e, { y: y + 0.112, sx: w + 0.02, sy: 0.014, sz: w + 0.02 }); } }
    b.put("hip", L.roof, { y: 0.36, sx: 0.31, sy: 0.18, sz: 0.31 }); b.put("spire", L.trim, { y: 0.53, sx: 0.014, sy: 0.06, sz: 0.014 }); b.put("slab", 0x3a281a, { z: 0.162, sx: 0.05, sy: 0.085, sz: 0.006, ao: 1 });
    // The great round sanctuary of posts, and the sun disc beside it.
    b.at(0.02, 0, 0.3, 0, 1, () => { for (let k = 0; k < (b.level ? 26 : 10); k++) { const a = (k / (b.level ? 26 : 10)) * 6.283; b.put("box", k % 5 ? 0xb9b2a2 : 0x8a6a44, { x: Math.cos(a) * 0.1, z: Math.sin(a) * 0.1, sx: 0.012, sy: k % 5 ? 0.05 : 0.09, sz: 0.018, ry: -a }); } b.put("cyl", 0x97938a, { x: 0.17, y: 0.0, sx: 0.08, sy: 0.014, sz: 0.08 }); });
    if (cap) { for (const s of [-1, 1]) { tower(b, s * 0.25, 0, -0.06, 0.045, 0.3, L.stone, L.roof); pole(b, color, s * 0.25, 0.4, -0.06, 0.13); } }
  } },
  // Half-timbered streets around a cathedral.
  gabled: { wall: [0xece2cd, 0xdccba8, 0xc98d6c], roof: 0x8a4b3a, trim: 0xe6bf6a, stone: 0xb9b2a4, tree: "oak3", house: gabledHouse(0.15, 0x4a3426), keep: (b, L, color, cap) => { church(b, { ...L, wall: [0xd2c8b4, 0xc6bca8, 0xe2d9c6], roof: 0x5d666e }, 0.38, 0.17, cap ? 0.75 : 0.45); if (cap) { b.at(-0.27, 0, -0.05, 0, 1, () => { b.put("box", L.stone, { sx: 0.13, sy: 0.2, sz: 0.13 }); for (const x of [-1, 1]) for (const z of [-1, 1]) tower(b, x * 0.065, 0, z * 0.065, 0.018, 0.23, L.stone, 0x5d666e); }); pole(b, color, -0.27, 0.2, -0.05, 0.18); } } },
  // Plastered palaces over arches, and a bell tower to steer ships by.
  lagoon: { wall: [0xe4b08a, 0xd98f6c, 0xf0d9ae], roof: 0xb4553a, trim: 0xf4ead2, stone: 0xd9cdb8, tree: "cypress", house: (b, r, L, t) => {
    const h = 0.17 + 0.13 * t, c = any(r, L.wall), w = 0.16 + r() * 0.04; b.put("box", c, { sx: w, sy: h, sz: 0.17 }); b.put("hip", worn(r, L.roof), { y: h, sx: w + 0.03, sy: 0.055, sz: 0.2 }); if (!b.level) return;
    b.put("box", L.trim, { y: h * 0.42, sx: w + 0.01, sy: 0.009, sz: 0.18 }); b.put("box", L.trim, { y: h - 0.008, sx: w + 0.014, sy: 0.012, sz: 0.184 }); facade(b, w, h, 0.17, L.trim, 0x2c4a48, 0xffe0a0); b.put("flare", 0x9a5a40, { x: w * 0.3, y: h + 0.02, z: -0.03, sx: 0.026, sy: 0.06, sz: 0.026 });
  }, keep: (b, L, color, cap) => {
    b.put("box", 0xf3e7d4, { sx: 0.4, sy: 0.07, sz: 0.2 }); b.put("box", 0xeab9a0, { y: 0.07, sx: 0.41, sy: 0.12, sz: 0.21 }); b.put("hip", L.roof, { y: 0.19, sx: 0.42, sy: 0.05, sz: 0.22 });
    if (b.level) { for (let k = 0; k < 11; k++) { const x = (k / 10 - 0.5) * 0.38; b.put("cyl", 0xffffff, { x, z: 0.103, sx: 0.011, sy: 0.05, sz: 0.011 }); b.put("slab", 0x3a2c28, { x: x + 0.019, z: 0.101, sx: 0.022, sy: 0.052, sz: 0.003, ao: 1 }); b.put("cone", 0xffffff, { x, y: 0.19, z: 0.1, sx: 0.013, sy: 0.022, sz: 0.013 }); } for (let k = 0; k < 6; k++) b.put("slab", 0xffe0a0, { x: (k / 5 - 0.5) * 0.32, y: 0.1, z: 0.1065, sx: 0.022, sy: 0.05, sz: 0.003, glow: 0.6, ao: 1 }); }
    b.at(-0.02, 0, -0.17, 0, 1, () => { b.put("box", 0xe9dcc4, { sx: 0.22, sy: 0.11, sz: 0.14 }); for (const [x, z, k] of [[0, 0, 1], [0.075, 0, 0.7], [-0.075, 0, 0.7]]) { b.put("cyl", 0xe9dcc4, { x, y: 0.1, z, sx: 0.075 * k, sy: 0.03, sz: 0.075 * k }); b.put("dome", 0x8fa39c, { x, y: 0.13, z, sx: 0.09 * k, sy: 0.07 * k, sz: 0.09 * k }); b.put("spire", 0xf0c65a, { x, y: 0.13 + 0.066 * k, z, sx: 0.01, sy: 0.034, sz: 0.01 }); } });
    b.put("box", 0xb5563c, { x: 0.27, z: 0.1, sx: 0.07, sy: cap ? 0.46 : 0.32, sz: 0.07 }); const y = cap ? 0.46 : 0.32; b.put("box", 0xf3e7d4, { x: 0.27, y, z: 0.1, sx: 0.078, sy: 0.05, sz: 0.078 }); b.put("pyramid", 0x7ba08c, { x: 0.27, y: y + 0.05, z: 0.1, sx: 0.08, sy: 0.12, sz: 0.08 }); b.put("ball", 0xf0c65a, { x: 0.27, y: y + 0.165, z: 0.1, s: 0.014 }); pole(b, color, -0.18, 0.2, 0.08, 0.18);
  } },
  // Yellow and cream town houses, a palace with a green dome.
  slate: { wall: [0xe9cf94, 0xf0e2c0, 0xdcb088], roof: 0xa4452c, trim: 0xf6eedc, stone: 0xc2b8a4, tree: "oak3", house: gabledHouse(0.13, null), keep: (b, L, color, cap) => {
    b.put("box", 0xefe1bd, { sx: 0.46, sy: 0.15, sz: 0.14 }); b.put("roof", 0x6d7a80, { y: 0.145, sx: 0.47, sy: 0.07, sz: 0.17 }); facade(b, 0.46, 0.15, 0.14, L.trim, 0x2c3a44, 0xffe0a0); for (const s of [-1, 1]) { b.put("box", 0xefe1bd, { x: s * 0.2, z: 0.04, sx: 0.1, sy: 0.17, sz: 0.2 }); b.put("hip", 0x6d7a80, { x: s * 0.2, y: 0.17, z: 0.04, sx: 0.12, sy: 0.09, sz: 0.22 }); }
    b.put("box", 0xf6ecd2, { sx: 0.13, sy: 0.19, sz: 0.18 }); colonnade(b, 0xffffff, 5, 0.12, 0.098, 0.02, 0.14, 0.013); b.put("cyl", 0xf6ecd2, { y: 0.19, sx: 0.12, sy: 0.06, sz: 0.12 }); b.put("dome", 0x5f9a84, { y: 0.25, sx: 0.13, sy: 0.1, sz: 0.13 }); b.put("spire", 0xf0c65a, { y: 0.345, sx: 0.016, sy: 0.06, sz: 0.016 });
    if (cap) b.at(0.05, 0, -0.24, 1.571, 0.72, () => church(b, { ...L, wall: [0xe8dcc4, 0xdccfb4, 0xf4ead6], roof: 0xb5683a }, 0.34, 0.17, 0.48)); pole(b, color, -0.2, 0.25, 0.04, 0.16); pole(b, color, 0.2, 0.25, 0.04, 0.16);
  } },
  // Mud brick and turquoise tile, with a tower that winds up to the sky.
  cubes: { wall: [0xdcbd8c, 0xceab78, 0xe8d0a4], roof: 0x2f8fa3, trim: 0x2f8fa3, stone: 0xc9a878, tree: "palm1", house: domedHouse, keep: (b, L, color, cap) => {
    b.put("cyl", L.wall[0], { sx: 0.4, sy: 0.09, sz: 0.4 }); b.put("box", L.wall[2], { sx: 0.22, sy: 0.19, sz: 0.22 }); facade(b, 0.22, 0.19, 0.22, L.roof, 0x24424c, 0xffdf9a);
    for (const [x, z, a] of [[0, 1, 0], [0, -1, 0], [1, 0, 1.571], [-1, 0, 1.571]]) b.at(x * 0.17, 0, z * 0.17, a, 1, () => { b.put("box", L.wall[2], { sx: 0.1, sy: 0.17, sz: 0.05 }); b.put("box", L.roof, { sx: 0.076, sy: 0.14, sz: 0.054 }); b.put("slab", 0x2b3036, { sx: 0.048, sy: 0.1, sz: 0.058, ao: 1 }); });
    b.put("cyl", L.roof, { y: 0.19, sx: 0.17, sy: 0.045, sz: 0.17 }); b.put("dome", 0x2b8a86, { y: 0.234, sx: 0.185, sy: 0.15, sz: 0.185 }); b.put("spire", 0xf0c65a, { y: 0.38, sx: 0.016, sy: 0.06, sz: 0.016 });
    b.at(cap ? 0.27 : 0.25, 0, -0.14, 0, cap ? 1 : 0.7, () => { const n = b.level ? 44 : 10; for (let k = 0; k < n; k++) { const t = k / n, a = t * 6.283 * 4, q = 0.085 * (1 - t * 0.72); b.put("box", mix(L.wall[1], L.wall[2], k % 2), { x: Math.cos(a) * q * 0.62, y: 0, z: Math.sin(a) * q * 0.62, sx: q * 0.75, sy: 0.06 + t * 0.36, sz: q * 1.1, ry: -a }); } b.put("cyl", L.wall[2], { y: 0.41, sx: 0.04, sy: 0.05, sz: 0.04 }); }); pole(b, color, -0.16, 0.09, 0.1, 0.22);
  } },
  // White walls, dark swept roofs, a many-storeyed keep on a stone base.
  pagoda: { wall: [0xf4efe4, 0xe6dcc8, 0xc9a67c], roof: 0x5f7088, trim: 0xf0c65a, stone: 0x9a968c, tree: "fir1", house: hipHouse, keep: (b, L, color, cap) => {
    b.put("pyramid", L.stone, { sx: 0.5, sy: 0.3, sz: 0.46 }); b.put("box", mix(L.stone, 0xffffff, 0.1), { y: 0.0, sx: 0.36, sy: 0.115, sz: 0.33 }); b.at(0, 0.11, 0, 0, 1, () => pagoda(b, L, cap ? 0.28 : 0.23, cap ? 4 : 3, 0.12)); b.at(0.27, 0, 0.12, 0, 0.6, () => pagoda(b, { ...L, wall: [0xb5402c, 0xb5402c, 0xb5402c] }, 0.15, 5, 0.08));
    for (const s of [-1, 1]) b.put("cyl", 0xc23b28, { x: -0.23 + s * 0.045, z: 0.24, sx: 0.013, sy: 0.12, sz: 0.013 }); b.put("box", 0xc23b28, { x: -0.23, y: 0.115, z: 0.24, sx: 0.14, sy: 0.013, sz: 0.018 }); b.put("box", 0xc23b28, { x: -0.23, y: 0.088, z: 0.24, sx: 0.1, sy: 0.009, sz: 0.012 }); pole(b, color, -0.2, 0.02, -0.16, 0.34); pole(b, color, 0.18, 0.02, -0.2, 0.3);
  } },
  // Mud brick below, painted sandstone above: pylons, obelisks, a pyramid beyond.
  adobe: { wall: [0xd9b27c, 0xcaa06a, 0xe6c898], roof: 0xc9a45c, trim: 0x2f6fd0, stone: 0xd2b482, tree: "palm1", house: flatHouse, keep: (b, L, color, cap) => {
    const c = 0xe2c48c; for (const s of [-1, 1]) { b.put("taper", c, { x: s * 0.105, z: 0.13, sx: 0.17, sy: 0.27, sz: 0.09 }); b.put("box", c, { x: s * 0.105, y: 0.262, z: 0.13, sx: 0.125, sy: 0.018, sz: 0.07 }); b.put("taper", 0xe9dcc0, { x: s * 0.17, z: 0.24, sx: 0.034, sy: 0.33, sz: 0.034 }); b.put("pyramid", 0xf4cf5a, { x: s * 0.17, y: 0.33, z: 0.24, sx: 0.026, sy: 0.034, sz: 0.026, glow: 0.4 }); pole(b, color, s * 0.05, 0, 0.2, 0.36); if (b.level) for (let k = 0; k < 5; k++) b.put("slab", [0xb5402c, 0x2f6fd0, 0x3f7f52][k % 3], { x: s * (0.07 + (k % 3) * 0.03), y: 0.06 + Math.floor(k / 3) * 0.08, z: 0.172, sx: 0.016, sy: 0.05, sz: 0.012, ao: 1 }); }
    b.put("box", c, { y: 0, z: 0.13, sx: 0.07, sy: 0.17, sz: 0.07 }); b.put("slab", 0x2a1c12, { z: 0.168, sx: 0.036, sy: 0.12, sz: 0.004, ao: 1 }); b.put("box", mix(c, 0xffffff, 0.15), { z: -0.04, sx: 0.3, sy: 0.15, sz: 0.27 }); b.put("box", L.wall[1], { y: 0.146, z: -0.04, sx: 0.26, sy: 0.008, sz: 0.23 }); if (b.level) for (const x of [-0.156, 0.156]) for (let k = 0; k < 6; k++) { b.put("cyl", 0xf0dcb0, { x, z: 0.06 - k * 0.043, sx: 0.022, sy: 0.13, sz: 0.022 }); b.put("flare", 0x3f7f9a, { x, y: 0.115, z: 0.06 - k * 0.043, sx: 0.032, sy: 0.024, sz: 0.032 }); }
    if (cap) { b.put("pyramid", 0xe0c591, { x: -0.3, z: -0.26, sx: 0.26, sy: 0.24, sz: 0.26 }); b.put("pyramid", 0xf4e2b8, { x: -0.3, y: 0.196, z: -0.26, sx: 0.05, sy: 0.046, sz: 0.05 }); }
  } },
  // Whitewashed houses below a marble temple on its rock, with a theatre cut into the slope.
  hellenic: { wall: [0xf6f1e6, 0xefe6d2, 0xf3dcc0], roof: 0xc9663e, trim: 0x3f78a8, stone: 0xd8cdb6, tree: "cypress", house: (b, r, L, t) => {
    if (r() < 0.55) return gabledHouse(0.062, null)(b, r, L, t);
    const h = 0.11 + 0.09 * t, c = any(r, L.wall), w = 0.18 + r() * 0.04; b.put("box", c, { sx: w, sy: h, sz: 0.17 }); b.put("roof", worn(r, L.roof), { x: -w * 0.24, y: h - 0.004, sx: w * 0.56, sy: 0.05, sz: 0.2 }); if (!b.level) return;
    facade(b, w, h, 0.17, L.trim, 0x274a66, 0xffdc9a); for (let k = 0; k < 4; k++) b.put("cyl", 0xfaf5ea, { x: w * (0.06 + k * 0.13), y: h, z: 0.07, sx: 0.011, sy: 0.05, sz: 0.011 }); b.put("box", 0x8a6a48, { x: w * 0.25, y: h + 0.05, z: 0.03, sx: w * 0.5, sy: 0.007, sz: 0.1 }); for (let k = 0; k < 5; k++) b.put("ball", 0x5f8a36, { x: w * (0.06 + k * 0.1), y: h + 0.054, z: 0.02 + (k % 2) * 0.04, s: 0.03, sway: 0.2 });
  }, keep: (b, L, color, cap) => {
    b.put("rock", 0xb8a78a, { y: -0.03, sx: 0.62, sy: 0.17, sz: 0.52 }); b.put("rock2", 0xa8977c, { x: 0.12, y: -0.03, z: 0.1, sx: 0.36, sy: 0.14, sz: 0.34, ry: 1 }); b.put("box", L.stone, { y: 0.03, sx: 0.44, sy: 0.08, sz: 0.34 });
    const M = 0xf6efe0, y = 0.11; for (let k = 0; k < 3; k++) b.put("box", mix(M, 0xcdbd9f, k * 0.12), { y: y + k * 0.011, sx: 0.38 - k * 0.022, sy: 0.012, sz: 0.25 - k * 0.022 });
    b.put("box", 0xe6d8bc, { y: y + 0.03, sx: 0.24, sy: 0.15, sz: 0.12 }); const n = b.level ? 11 : 5, m = b.level ? 6 : 3; for (const s of [-1, 1]) colonnade(b, M, n, 0.31, s * 0.093, y + 0.033, 0.148, 0.018); for (const s of [-1, 1]) for (let k = 1; k < m - 1; k++) b.put("cyl", M, { x: s * 0.155, y: y + 0.033, z: (k / (m - 1) - 0.5) * 0.186, sx: 0.018, sy: 0.148, sz: 0.018 });
    b.put("box", M, { y: y + 0.18, sx: 0.345, sy: 0.02, sz: 0.22 }); if (b.level) for (let k = 0; k < 16; k++) for (const s of [-1, 1]) b.put("slab", k % 2 ? 0x3f78a8 : 0xb5482c, { x: (k / 15 - 0.5) * 0.32, y: y + 0.184, z: s * 0.111, sx: 0.011, sy: 0.012, sz: 0.003, ao: 1 });
    b.put("roof", L.roof, { y: y + 0.198, sx: 0.35, sy: 0.06, sz: 0.235 }); for (const s of [-1, 1]) { b.put("ball", 0xf0c65a, { x: s * 0.176, y: y + 0.255, s: 0.017 }); for (const q of [-1, 1]) b.put("ball", 0xf0c65a, { x: s * 0.172, y: y + 0.2, z: q * 0.112, s: 0.013 }); }
    b.at(-0.24, y - 0.03, 0.14, 0, 1, () => { b.put("cyl", M, { sx: 0.045, sy: 0.03, sz: 0.045 }); b.put("taper", 0xb98a3c, { y: 0.03, sx: 0.03, sy: 0.1, sz: 0.026 }); b.put("ball", 0xd8a848, { y: 0.128, s: 0.02 }); b.bone(0xd8a848, [0.016, 0.02, 0.012], [0.018, 0.2, 0.014], 0.005, {}, "cyl"); });
    if (cap) b.at(0.27, 0, 0.13, 0.5, 1, () => { for (let k = 0; k < (b.level ? 6 : 3); k++) for (let q = 0; q < 11; q++) { const a = (q / 10) * 3.14, d = 0.055 + k * 0.018; b.put("box", mix(0xe6dac0, 0xb8a888, (q % 2) * 0.35), { x: Math.sin(a) * d, z: Math.cos(a) * d, sx: 0.02, sy: 0.016 + k * 0.015, sz: d * 0.33, ry: a - 1.571 }); } b.put("cyl", 0xd8c49c, { sx: 0.1, sy: 0.008, sz: 0.1 }); b.put("box", M, { x: -0.05, sx: 0.03, sy: 0.055, sz: 0.15 }); });
    pole(b, color, 0.19, y, 0.12, 0.26);
  } },
  // Turf roofs, tarred boards, dragons on the gables.
  longhall: { wall: [0x7d5836, 0x6b4a2e, 0x8f6a42], roof: 0x5d6b3c, trim: 0xd8a848, stone: 0x8c8a80, tree: "fir1", house: (b, r, L, t) => {
    const l = 0.23 + 0.08 * t, c = any(r, L.wall), turf = mix(worn(r, L.roof), 0x6f8a3c, 0.4); b.put("box", L.stone, { sx: l + 0.02, sy: 0.05, sz: 0.17 }); b.put("box", c, { y: 0.03, sx: l, sy: 0.08, sz: 0.15 }); b.put("roof", turf, { y: 0.075, sx: l + 0.05, sy: 0.15, sz: 0.24 });
    if (!b.level) return; for (const s of [-1, 1]) { b.bone(0x4a3220, [s * (l / 2 + 0.02), 0.09, -0.115], [s * (l / 2 + 0.02), 0.268, 0.028], 0.008, {}, "box"); b.bone(0x4a3220, [s * (l / 2 + 0.02), 0.09, 0.115], [s * (l / 2 + 0.02), 0.268, -0.028], 0.008, {}, "box"); }
    for (let k = 0; k < 9; k++) b.put("ball", k % 3 ? mix(turf, 0x9ab050, 0.5) : 0xf0d860, { x: ((k * 37) % 100 / 100 - 0.5) * l, y: 0.13 + (k % 3) * 0.03, z: (k % 2 ? 1 : -1) * (0.068 - (k % 3) * 0.022), sx: 0.028, sy: 0.012, sz: 0.028, ao: 1 });
    b.at(0, 0.025, 0, 0, 1, () => facade(b, l, 0.085, 0.15, 0x3e2a1a, 0x201812, 0xffb45a)); b.put("cyl", 0x2a211a, { y: 0.215, sx: 0.03, sy: 0.02, sz: 0.03 });
  }, keep: (b, L, color, cap) => {
    // The great hall: its ridge sags like a keel, its walls belly like a ship's.
    const n = b.level ? 9 : 4, W = 0.52; for (let k = 0; k < n; k++) { const u = ((k + 0.5) / n - 0.5) * 2, w = 0.2 - 0.055 * u * u, y = 0.2 + 0.05 * u * u; b.put("box", L.wall[k % 2], { x: (u * W) / 2, z: -0.05, sx: W / n + 0.004, sy: 0.1, sz: w }); b.put("roof", mix(0x8a6a42, 0x5f4a30, (k % 2) * 0.35), { x: (u * W) / 2, y: 0.09, z: -0.05, sx: W / n + 0.006, sy: y - 0.02, sz: w + 0.09 }); if (b.level) for (const s of [-1, 1]) b.bone(0x4a3220, [(u * W) / 2, 0, -0.05 + s * (w / 2 + 0.06)], [(u * W) / 2, 0.11, -0.05 + s * (w / 2 + 0.01)], 0.009, {}, "box"); }
    for (const s of [-1, 1]) { b.put("slab", 0x2a1a10, { x: s * (W / 2 + 0.003), y: 0, z: -0.05, sx: 0.006, sy: 0.09, sz: 0.05, ao: 1 }); for (const q of [-1, 1]) b.tube(L.trim, [[s * (W / 2 + 0.01), 0.3, -0.05 - q * 0.004, 0.009, 0.007], [s * (W / 2 + 0.045), 0.345, -0.05 + q * 0.022, 0.009, 0.007], [s * (W / 2 + 0.085), 0.35, -0.05 + q * 0.03, 0.011, 0.007], [s * (W / 2 + 0.11), 0.335, -0.05 + q * 0.032, 0.003, 0.003]]); if (b.level) for (let k = 0; k < 7; k++) { const x = (k / 6 - 0.5) * 0.4; b.put("cyl", k % 2 ? color : 0xe8dcc0, { x, y: 0.05, z: -0.05 + s * 0.118, sx: 0.045, sy: 0.007, sz: 0.045, rx: 1.571, ao: 1 }); b.put("ball", 0xb9c2c8, { x, y: 0.05, z: -0.05 + s * 0.124, s: 0.012, ao: 1 }); } }
    // A stave church, roof upon roof.
    if (cap) b.at(0.05, 0, 0.21, 0, 1.05, () => { const T = 0x3f2c1e, S = 0x54402c; let y = 0; for (const [i, [w, h, q]] of ([[0.2, 0.075, 0.07], [0.15, 0.06, 0.07], [0.1, 0.07, 0.09], [0.055, 0.05, 0.05]] as const).entries()) { b.put("box", i % 2 ? 0x6b4a2e : 0x5a3e28, { y, sx: w, sy: h, sz: w * 0.82 }); y += h - 0.01; b.put(i === 2 ? "roof" : "hip", S, { y, sx: w + 0.055, sy: q, sz: w * 0.82 + 0.055 }); if (b.level && i !== 1) for (const s of [-1, 1]) b.bone(L.trim, [s * (w / 2 + 0.02), y + q * (i === 2 ? 0.95 : 0.2), 0], [s * (w / 2 + 0.05), y + q * (i === 2 ? 0.95 : 0.2) + 0.03, 0], 0.006, {}, "taper"); y += q * 0.5; } b.put("spire", T, { y: y + 0.01, sx: 0.06, sy: 0.14, sz: 0.06 }); });
    b.at(-0.28, 0, 0.17, 0.4, 1, () => { b.put("box", 0x9a978c, { sx: 0.05, sy: 0.12, sz: 0.018 }); b.put("dome", 0x9a978c, { y: 0.118, sx: 0.05, sy: 0.025, sz: 0.018 }); b.put("ring", 0xb5402c, { y: 0.075, z: 0.01, s: 0.036, rx: 1.571, ao: 1 }); }); pole(b, color, -0.2, 0, 0.13, 0.32); pole(b, color, 0.31, 0, 0.05, 0.3);
  } },
  // Felt tents by the hundred, ropes, and the great tent of the khan.
  yurt: { wall: [0xf2ead8, 0xe4d8c0, 0xd9cbb0], roof: 0xefe6d2, trim: 0xd8682c, stone: 0xb0a284, tree: "oak3", house: (b, r, L, t) => {
    const w = 0.15 + 0.05 * r() + 0.03 * t, c = any(r, L.wall), h = 0.065 + 0.012 * t; if (r() < 0.16) { b.at(0, 0, 0, 0, 0.8, () => { for (const x of [-0.07, 0.07]) for (const s of [-1, 1]) { b.put("ring", 0x6b4a30, { x, y: 0.05, z: s * 0.07, sx: 0.1, sy: 0.12, sz: 0.1, rx: 1.571 }); b.bone(0x6b4a30, [x, 0.05, s * 0.07], [x, 0.09, s * 0.07], 0.007); } b.put("box", 0x7d5a3a, { y: 0.075, sx: 0.24, sy: 0.02, sz: 0.12 }); b.put("cyl", c, { y: 0.09, sx: 0.15, sy: 0.05, sz: 0.13 }); b.put("cone", mix(c, 0xffffff, 0.2), { y: 0.14, sx: 0.17, sy: 0.05, sz: 0.15 }); }); return; }
    b.put("cyl", c, { sx: w, sy: h, sz: w }); b.put("cone", mix(c, L.roof, 0.6), { y: h - 0.004, sx: w * 1.1, sy: 0.075, sz: w * 1.1 }); b.put("cyl", 0x5a4632, { y: h + 0.058, sx: 0.04, sy: 0.014, sz: 0.04 }); b.put("slab", [0xc8502c, 0x2f6fa8, 0x3f7f52][Math.floor(r() * 3)], { z: w * 0.49, sx: 0.04, sy: h * 0.86, sz: 0.012, ao: 1 });
    if (!b.level) return; for (const y of [0.25, 0.7]) b.put("ring", 0x8a6a48, { y: h * y, sx: w * 1.02, sy: 0.04, sz: w * 1.02 }); for (let k = 0; k < 8; k++) { const a = k * 0.785 + 0.39; b.bone(0x8a6a48, [Math.cos(a) * w * 0.53, h, Math.sin(a) * w * 0.53], [Math.cos(a) * 0.022, h + 0.064, Math.sin(a) * 0.022], 0.0028); } b.put("ring", L.trim, { y: h + 0.002, sx: w * 1.09, sy: 0.05, sz: w * 1.09 });
  }, keep: (b, L, color, cap) => {
    b.put("cyl", 0x9a7a52, { sx: 0.56, sy: 0.03, sz: 0.56 }); b.put("ring", L.trim, { y: 0.03, sx: 0.56, sy: 0.06, sz: 0.56 });
    const ger = (x: number, z: number, w: number, h: number, c: number, gold: boolean) => { b.put("cyl", c, { x, y: 0.028, z, sx: w, sy: h, sz: w }); b.put("cone", mix(c, 0xffffff, 0.3), { x, y: 0.024 + h, z, sx: w * 1.12, sy: h * 0.95, sz: w * 1.12 }); if (b.level) { for (let k = 0; k < 16; k++) { const a = k * 0.3927; b.bone(gold ? 0xe8b84a : 0x8a6a48, [x + Math.cos(a) * w * 0.55, 0.026 + h, z + Math.sin(a) * w * 0.55], [x + Math.cos(a) * 0.03, 0.02 + h * 1.84, z + Math.sin(a) * 0.03], 0.0036); b.put("slab", k % 2 ? color : L.trim, { x: x + Math.cos(a) * w * 0.503, y: 0.028 + h * 0.66, z: z + Math.sin(a) * w * 0.503, sx: 0.005, sy: h * 0.26, sz: w * 0.12, ry: -a, ao: 1 }); } for (const y of [0.1, 0.62, 0.96]) b.put("ring", gold ? 0xe8b84a : 0x8a6a48, { x, y: 0.028 + h * y, z, sx: w * 1.03, sy: 0.05, sz: w * 1.03 }); } b.put("cyl", gold ? 0xe8b84a : 0x5a4632, { x, y: h * 1.86, z, sx: 0.07, sy: 0.026, sz: 0.07 }); if (gold) b.put("dome", 0xf0c65a, { x, y: h * 1.86 + 0.025, z, sx: 0.055, sy: 0.05, sz: 0.055 }); b.put("slab", 0xb5402c, { x, y: 0.028, z: z + w * 0.5, sx: w * 0.2, sy: h * 0.84, sz: 0.014, ao: 1 }); };
    ger(0, -0.03, cap ? 0.35 : 0.27, 0.13, L.wall[0], true); if (cap) for (const s of [-1, 1]) ger(s * 0.21, 0.13, 0.15, 0.07, L.wall[1], false);
    // Spirit banners of horsehair before the door.
    for (const [x, h] of [[-0.09, 0.26], [0, 0.32], [0.09, 0.26]]) { b.put("cyl", 0x5a3a24, { x, z: 0.25, sx: 0.008, sy: h, sz: 0.008 }); b.put("cone", x ? 0xf4efe2 : 0x2a2220, { x, y: h - 0.062, z: 0.25, sx: 0.045, sy: 0.055, sz: 0.045, sway: 0.7 }); b.put("spire", 0xd8dee2, { x, y: h, z: 0.25, sx: 0.013, sy: 0.04, sz: 0.013 }); } pole(b, color, -0.25, 0, -0.12, 0.3); pole(b, color, 0.25, 0, -0.12, 0.3);
  } },
  // Vermilion pillars and golden tiles over white marble terraces.
  imperial: { wall: [0xe9e2d2, 0xb9a88e, 0xa8483a], roof: 0x6b7078, trim: 0xe0a83c, stone: 0x8f8a80, tree: "fir1", house: hipHouse, keep: (b, L, color, cap) => {
    const RED = 0xb23a28, GOLD = 0xd99a2e, MARBLE = 0xf0ece2; for (let k = 0; k < 3; k++) { const w = 0.52 - k * 0.055; b.put("box", mix(MARBLE, 0xc9c2b4, k * 0.12), { y: k * 0.026, sx: w, sy: 0.027, sz: w * 0.72 }); if (b.level) for (let q = 0; q < 14; q++) for (const s of [-1, 1]) b.put("box", MARBLE, { x: (q / 13 - 0.5) * w * 0.97, y: k * 0.026 + 0.026, z: s * w * 0.352, sx: 0.007, sy: 0.018, sz: 0.007 }); }
    b.put("slab", 0xd8d0c0, { y: 0.0, z: 0.19, sx: 0.07, sy: 0.008, sz: 0.09, rx: 0.72 }); const y = 0.078, w = 0.33, d = 0.18; b.put("box", mix(RED, 0x3a1410, 0.25), { y, sx: w - 0.03, sy: 0.1, sz: d - 0.03 }); const n = b.level ? 10 : 4; for (const s of [-1, 1]) for (let k = 0; k < n; k++) b.put("cyl", RED, { x: (k / (n - 1) - 0.5) * w, y, z: (s * d) / 2, sx: 0.015, sy: 0.1, sz: 0.015 });
    if (b.level) for (let k = 0; k < 7; k++) b.put("slab", 0xf0c45a, { x: (k / 6 - 0.5) * w * 0.8, y: y + 0.01, z: d / 2 - 0.013, sx: 0.028, sy: 0.07, sz: 0.004, glow: 0.35, ao: 1 }); for (const [q, c] of [[0, 0x2f7f7a], [0.012, 0x2f5f9a]] as const) b.put("box", c, { y: y + 0.096 + q, sx: w + 0.012 + q, sy: 0.013, sz: d + 0.012 + q });
    b.put("hip", GOLD, { y: y + 0.12, sx: w + 0.13, sy: 0.075, sz: d + 0.13 }); b.put("box", RED, { y: y + 0.15, sx: w - 0.05, sy: 0.05, sz: d - 0.06 }); b.put("box", 0x2f7f7a, { y: y + 0.194, sx: w - 0.04, sy: 0.01, sz: d - 0.05 }); b.put("roof", GOLD, { y: y + 0.225, sx: w - 0.04, sy: 0.075, sz: d * 0.62 }); b.put("hip", GOLD, { y: y + 0.202, sx: w + 0.07, sy: 0.06, sz: d + 0.05 }); b.put("box", 0xf0c45a, { y: y + 0.296, sx: w - 0.05, sy: 0.012, sz: 0.012 }); for (const s of [-1, 1]) b.put("crystal", 0xf0c45a, { x: s * (w / 2 - 0.025), y: y + 0.29, sx: 0.016, sy: 0.045, sz: 0.012, rz: s * -0.3 });
    // The round altar hall under its blue roofs, and the drum tower.
    if (cap) { b.at(0.33, 0, -0.14, 0, 1, () => { for (let k = 0; k < 3; k++) b.put("cyl", MARBLE, { y: k * 0.014, sx: 0.2 - k * 0.03, sy: 0.015, sz: 0.2 - k * 0.03 }); let v = 0.042; for (let k = 0; k < 3; k++) { const q = 0.11 - k * 0.024; b.put("cyl", RED, { y: v, sx: q, sy: 0.05, sz: q }); v += 0.046; b.put("cone", 0x274f9a, { y: v, sx: q + 0.05, sy: k === 2 ? 0.075 : 0.042, sz: q + 0.05 }); v += 0.018; } b.put("ball", 0xf0c45a, { y: v + 0.055, s: 0.024 }); });
      b.at(-0.33, 0, -0.1, 0, 0.72, () => pagoda(b, { ...L, wall: [0xc9a67c, 0xc9a67c, 0xc9a67c], roof: 0x4f7f6a }, 0.15, 7, 0.07)); }
    for (const s of [-1, 1]) { b.put("box", 0x9a958a, { x: s * 0.13, z: 0.25, sx: 0.03, sy: 0.025, sz: 0.036 }); b.put("ball", MARBLE, { x: s * 0.13, y: 0.024, z: 0.255, sx: 0.028, sy: 0.034, sz: 0.036 }); } pole(b, color, -0.24, 0.05, 0.15, 0.3); pole(b, color, 0.24, 0.05, 0.15, 0.3);
  } },
  // Close-fitted stone under thatch, and terraces that climb to the sun.
  terrace: { wall: [0xb9a88c, 0xa8957a, 0xc4b498], roof: 0xb8934e, trim: 0xf0c24a, stone: 0x9d9280, tree: "oak3", house: (b, r, L, t) => {
    const l = 0.18 + 0.05 * t, c = any(r, L.wall), h = 0.09 + 0.05 * t; b.put("box", mix(c, 0x6b6050, 0.3), { sx: l + 0.02, sy: 0.03, sz: 0.17 }); b.put("box", c, { sx: l, sy: h, sz: 0.155 }); b.put("roof", worn(r, L.roof), { y: h - 0.012, sx: l + 0.03, sy: 0.15, sz: 0.215 });
    if (!b.level) return; for (let k = 0; k < 12; k++) b.put("box", mix(c, k % 2 ? 0xe0d4bc : 0x6f6452, 0.35), { x: (((k * 37) % 100) / 100 - 0.5) * l * 0.86, y: 0.012 + ((k * 5) % 4) * 0.022, z: (k % 2 ? 1 : -1) * 0.077, sx: 0.028, sy: 0.016, sz: 0.007 }); for (const x of [-0.27, 0.27]) b.put("slab", 0x2a2018, { x: x * l, y: 0.0, z: 0.0785, sx: 0.028, sy: 0.062, sz: 0.004, ao: 1 }); for (const y of [0.35, 0.68]) for (const s of [-1, 1]) b.put("cyl", 0x7a5e34, { y: h + 0.138 * y, z: s * 0.107 * (1 - y), x: -l / 2 - 0.012, sx: 0.008, sy: l + 0.024, sz: 0.008, rz: -1.571 });
  }, keep: (b, L, color, cap) => {
    const n = cap ? 5 : 4, H = 0.055; for (let k = 0; k < n; k++) { const w = 0.52 - k * 0.075, y = k * H; b.put("box", mix(L.stone, 0xc8b894, k * 0.12), { y, sx: w, sy: H, sz: w * 0.84 }); b.put("box", 0x7d9a44, { y: y + H - 0.004, sx: w - 0.018, sy: 0.008, sz: w * 0.84 - 0.018 }); if (b.level) for (let q = 0; q < 13; q++) for (const s of [-1, 1]) { b.put("box", mix(L.stone, (q + k) % 2 ? 0xd8ccb4 : 0x6f6656, 0.35), { x: ((q + 0.5) / 13 - 0.5) * w, y: y + 0.008 + (q % 2) * 0.018, z: s * w * 0.421, sx: w / 15, sy: 0.02, sz: 0.007 }); if (q % 2) b.put("cone", [0x9ab84a, 0xd8b83c, 0x7fa03c][(q + k) % 3], { x: ((q + 0.5) / 13 - 0.5) * w * 0.95, y: y + H, z: s * w * 0.395, sx: 0.016, sy: 0.026, sz: 0.016, sway: 0.4 }); } }
    b.put("slab", 0xc8b894, { z: 0.24, y: -0.01, sx: 0.07, sy: 0.02, sz: 0.36, rx: -0.98 }); const y = n * H; b.put("box", 0xc9b898, { y, sx: 0.19, sy: 0.095, sz: 0.13 }); b.put("box", L.trim, { y: y + 0.066, sx: 0.194, sy: 0.014, sz: 0.134, glow: 0.25 }); b.put("roof", L.roof, { y: y + 0.085, sx: 0.22, sy: 0.12, sz: 0.19 }); for (const x of [-0.055, 0, 0.055]) b.put("slab", 0x2a2018, { x, y, z: 0.066, sx: 0.026, sy: 0.058, sz: 0.004, ao: 1 });
    // The face of the sun.
    b.at(cap ? 0.3 : 0.25, 0, 0.18, -0.35, 1, () => { b.put("box", L.stone, { sx: 0.05, sy: 0.13, sz: 0.04 }); b.put("cyl", 0xf4c640, { y: 0.19, z: -0.006, sx: 0.12, sy: 0.014, sz: 0.12, rx: 1.571, glow: 0.45 }); for (let k = 0; k < 16; k++) { const a = k * 0.3927; b.bone(0xe8b030, [Math.cos(a) * 0.06, 0.19 + Math.sin(a) * 0.06, 0], [Math.cos(a) * (k % 2 ? 0.082 : 0.098), 0.19 + Math.sin(a) * (k % 2 ? 0.082 : 0.098), 0], 0.009, { glow: 0.3 }, "taper"); } }); pole(b, color, -0.09, y, -0.05, 0.3); pole(b, color, -0.26, 0, 0.2, 0.28);
  } },
  // Smooth mud walls bristling with palm beams; every spring the whole town replasters the mosque.
  sahel: { wall: [0xd19a62, 0xc08750, 0xdeb27a], roof: 0xb5794a, trim: 0xf4ead2, stone: 0xc28f5c, tree: "palm1", house: (b, r, L, t) => {
    const h = 0.12 + 0.12 * t, c = any(r, L.wall), w = 0.16 + r() * 0.05; b.put("box", c, { sx: w, sy: h, sz: 0.17 }); if (r() < 0.14) { b.put("cyl", c, { x: w * 0.8, sx: 0.09, sy: 0.09, sz: 0.09 }); b.put("cone", 0xc9a45c, { x: w * 0.8, y: 0.085, sx: 0.13, sy: 0.08, sz: 0.13 }); }
    for (const x of [-1, 1]) for (const z of [-1, 1]) b.put("cone", c, { x: (x * w) / 2, y: h - 0.01, z: z * 0.085, sx: 0.028, sy: 0.06, sz: 0.028 }); if (!b.level) return; b.put("box", mix(c, 0x6a4020, 0.35), { y: h - 0.002, sx: w - 0.03, sy: 0.006, sz: 0.14 }); for (const s of [-1, 1]) { b.put("box", c, { y: h, z: s * 0.08, sx: w, sy: 0.018, sz: 0.012 }); b.put("box", c, { x: s * (w / 2 - 0.006), y: h, sx: 0.012, sy: 0.018, sz: 0.17 }); b.put("cone", c, { y: h + 0.01, z: s * 0.08, sx: 0.022, sy: 0.035, sz: 0.022 }); for (let k = 0; k < 5; k++) b.put("cyl", 0x5a3a22, { x: (k / 4 - 0.5) * w * 0.78, y: h - 0.03, z: s * 0.085 - 0.018, sx: 0.008, sy: 0.036, sz: 0.008, rx: 1.571 }); }
    facade(b, w, h - 0.02, 0.17, mix(c, 0x4a2814, 0.45), 0x2a1a10, 0xffb45a);
  }, keep: (b, L, color, cap) => {
    const M = L.wall[0], beams = (x: number, z: number, w: number, y0: number, y1: number) => { if (!b.level) return; for (let y = y0; y < y1; y += 0.042) for (const q of [-0.3, 0, 0.3]) for (const [ax, s] of [[0, 1], [0, -1], [1, 1], [1, -1]]) { const p: [number, number, number] = ax ? [x + s * w * 0.4, y, z + q * w] : [x + q * w, y, z + s * w * 0.4]; b.bone(0x4f321c, p, ax ? [x + s * w * 0.74, y, z + q * w] : [x + q * w, y, z + s * w * 0.74], 0.0052, {}, "cyl"); } };
    b.put("box", mix(M, 0x7a5030, 0.2), { sx: 0.5, sy: 0.035, sz: 0.42 }); b.put("box", M, { y: 0.03, z: -0.04, sx: 0.44, sy: 0.16, sz: 0.26 }); b.put("box", mix(M, 0x7a5030, 0.3), { y: 0.188, z: -0.04, sx: 0.4, sy: 0.006, sz: 0.22 });
    for (let k = 0; k < 11; k++) for (const s of [-1, 1]) b.put("cone", M, { x: (k / 10 - 0.5) * 0.43, y: 0.18, z: -0.04 + s * 0.125, sx: 0.032, sy: k % 2 ? 0.045 : 0.07, sz: 0.026 }); if (b.level) for (let k = 0; k < 12; k++) b.put("taper", mix(M, 0xffffff, 0.06), { x: (k / 11 - 0.5) * 0.43, y: 0.03, z: 0.095, sx: 0.018, sy: 0.17, sz: 0.02 });
    for (const [x, h] of [[-0.14, 0.31], [0, cap ? 0.42 : 0.35], [0.14, 0.31]]) { b.put("box", M, { x, y: 0.03, z: 0.09, sx: 0.085, sy: h * 0.72, sz: 0.075 }); b.put("box", M, { x, y: 0.03 + h * 0.7, z: 0.09, sx: 0.062, sy: h * 0.18, sz: 0.055 }); b.put("cone", M, { x, y: 0.03 + h * 0.86, z: 0.09, sx: 0.07, sy: h * 0.27, sz: 0.062 }); b.put("ball", 0xfdf8ea, { x, y: 0.03 + h * 1.11, z: 0.09, sx: 0.016, sy: 0.024, sz: 0.016 }); beams(x, 0.09, 0.085, 0.08, h * 0.7); b.put("slab", 0x2a1a10, { x, y: 0.035, z: 0.129, sx: 0.022, sy: 0.075, sz: 0.004, ao: 1 }); }
    if (cap) { b.at(-0.3, 0, -0.2, 0, 1, () => { b.put("box", M, { sx: 0.14, sy: 0.08, sz: 0.14 }); b.put("pyramid", M, { y: 0.06, sx: 0.15, sy: 0.27, sz: 0.15 }); beams(0, 0, 0.085, 0.1, 0.24); }); for (const s of [-1, 1]) { b.put("cyl", 0x5a3a22, { x: s * 0.05 + 0.3, z: 0.17, sx: 0.006, sy: 0.07, sz: 0.006 }); } b.put("slab", color, { x: 0.3, y: 0.07, z: 0.17, sx: 0.13, sy: 0.005, sz: 0.09, ao: 1, sway: 0.2 }); for (let k = 0; k < 5; k++) b.put("box", 0xfaf6ee, { x: 0.27 + (k % 3) * 0.028, y: k > 2 ? 0.014 : 0, z: 0.17, sx: 0.024, sy: 0.014, sz: 0.04 }); }
    pole(b, color, -0.2, 0.18, -0.12, 0.24); pole(b, color, 0.2, 0.18, -0.12, 0.24);
  } },
  // Cream stone boulevards under blue slate, with a cathedral and, one day, an iron tower.
  mansard: { wall: [0xefe4cc, 0xe6d6b8, 0xf4ecda], roof: 0x566270, trim: 0xf6eedc, stone: 0xcbbfa6, tree: "oak3", house: (b, r, L, t) => {
    const h = 0.17 + 0.12 * t, c = any(r, L.wall), w = 0.17 + r() * 0.05, s = worn(r, L.roof); b.put("box", c, { sx: w, sy: h, sz: 0.17 }); const n = b.level ? 5 : 2; for (let k = 0; k < n; k++) { const q = 0.022 * (k / n) ** 0.7; b.put("box", s, { y: h + (k * 0.075) / n, sx: w + 0.008 - q * 2, sy: 0.075 / n + 0.001, sz: 0.178 - q * 2 }); } b.put("hip", mix(s, 0x8a949c, 0.4), { y: h + 0.074, sx: w - 0.026, sy: 0.022, sz: 0.142 });
    if (!b.level) return; facade(b, w, h, 0.17, L.trim, 0x33475a, 0xffe0a0); for (const y of [0.075, h - 0.006]) b.put("box", L.trim, { y, sx: w + 0.014, sy: 0.009, sz: 0.184 }); for (const z of [-1, 1]) for (const x of [-0.28, 0.02, 0.31]) { b.put("box", L.trim, { x: x * w, y: h + 0.012, z: z * 0.08, sx: 0.028, sy: 0.044, sz: 0.022 }); b.put("slab", 0x33475a, { x: x * w, y: h + 0.017, z: z * 0.092, sx: 0.017, sy: 0.031, sz: 0.003, ao: 1 }); } for (const x of [-0.38, 0.38]) { b.put("box", 0xd8b490, { x: x * w, y: h + 0.05, sx: 0.022, sy: 0.075, sz: 0.09 }); for (let k = 0; k < 4; k++) b.put("cyl", 0xa85a3a, { x: x * w, y: h + 0.122, z: (k - 1.5) * 0.021, sx: 0.01, sy: 0.018, sz: 0.01 }); }
  }, keep: (b, L, color, cap) => {
    // Two square towers, a rose between them, buttresses flying down the nave.
    const S = 0xded2ba, D = 0x6d7a80, T = 0.17; b.at(-0.02, 0, 0.0, 1.571, 1.05, () => { b.put("box", S, { z: -0.05, sx: 0.13, sy: T, sz: 0.36 }); b.at(0, T - 0.005, -0.05, 1.571, 1, () => b.put("roof", D, { sx: 0.38, sy: 0.09, sz: 0.15 })); b.put("box", S, { z: -0.06, sx: 0.26, sy: T, sz: 0.1 }); b.put("roof", D, { y: T - 0.005, z: -0.06, sx: 0.27, sy: 0.085, sz: 0.12 }); b.put("spire", D, { y: T + 0.06, z: -0.06, sx: 0.04, sy: 0.24, sz: 0.04 }); b.put("ball", 0xf0c65a, { y: T + 0.3, z: -0.06, s: 0.01 });
      for (const s of [-1, 1]) { b.put("box", S, { x: s * 0.062, z: 0.155, sx: 0.085, sy: 0.33, sz: 0.09 }); b.put("box", mix(S, 0xffffff, 0.3), { x: s * 0.062, y: 0.325, z: 0.155, sx: 0.094, sy: 0.012, sz: 0.1 }); if (b.level) { for (const q of [-1, 1]) for (const z of [-1, 1]) b.put("spire", S, { x: s * 0.062 + q * 0.04, y: 0.33, z: 0.155 + z * 0.042, sx: 0.014, sy: 0.03, sz: 0.014 }); for (const q of [-0.018, 0.018]) b.put("slab", 0x2a2c30, { x: s * 0.062 + q, y: 0.23, z: 0.201, sx: 0.018, sy: 0.085, sz: 0.004, ao: 1 }); for (let k = 0; k < 6; k++) { const z = 0.07 - k * 0.055; b.put("box", S, { x: s * 0.12, z, sx: 0.02, sy: 0.12, sz: 0.012 }); b.put("spire", S, { x: s * 0.12, y: 0.12, z, sx: 0.02, sy: 0.03, sz: 0.016 }); b.bone(S, [s * 0.12, 0.112, z], [s * 0.062, 0.155, z], 0.01, {}, "box"); b.put("slab", 0x5a86c0, { x: s * 0.0665, y: 0.05, z: z - 0.027, sx: 0.004, sy: 0.095, sz: 0.024, glow: 0.45, ao: 1 }); } } }
      b.put("box", S, { z: 0.15, sx: 0.06, sy: 0.25, sz: 0.08 }); b.put("ring", 0xf6eedc, { y: 0.165, z: 0.193, s: 0.062, rx: 1.571 }); b.put("cyl", 0x4a78c0, { y: 0.165, z: 0.189, sx: 0.05, sy: 0.004, sz: 0.05, rx: 1.571, glow: 0.6, ao: 1 }); for (const x of [-0.062, 0, 0.062]) b.put("slab", 0x3a281a, { x, z: 0.2, sx: 0.034, sy: 0.075, sz: 0.004, ao: 1 }); });
    if (cap) b.at(0.24, 0, -0.17, 0.4, 1, () => { const I = 0x7a6248, H = 0.62, q = (u: number) => 0.075 * Math.pow(1 - u, 2.1) + 0.006, n = b.level ? 12 : 5; for (const x of [-1, 1]) for (const z of [-1, 1]) for (let k = 0; k < n; k++) { const u = k / n, v = (k + 1) / n; b.bone(I, [x * q(u), u * H, z * q(u)], [x * q(v), v * H, z * q(v)], 0.0125 * (1 - u * 0.7), {}, "box"); if (b.level) { b.bone(I, [x * q(u), u * H, z * q(u)], [-x * q(v), v * H, z * q(v)], 0.004, {}, "box"); b.bone(I, [x * q(u), u * H, z * q(u)], [x * q(v), v * H, -z * q(v)], 0.004, {}, "box"); } } for (const [u, w] of [[0.2, 0.125], [0.42, 0.078], [0.9, 0.032]]) b.put("box", mix(I, 0xffffff, 0.15), { y: u * H, sx: w, sy: 0.012, sz: w }); b.put("spire", I, { y: H, sx: 0.012, sy: 0.06, sz: 0.012 }); });
    pole(b, color, -0.24, 0, 0.17, 0.3); pole(b, color, 0.27, 0, 0.17, 0.3);
  } },
};
const PLAIN: Look = { ...LOOKS.gabled, wall: [0xdccfb4, 0xcdbb98, 0xe6dcc6], roof: 0xa86a48, house: gabledHouse(0.12, null), keep: (b, L, color) => { b.put("box", L.stone, { sx: 0.24, sy: 0.2, sz: 0.24 }); facade(b, 0.24, 0.2, 0.24, L.trim, 0x2c3a44, 0xffd58a); for (const x of [-1, 1]) for (const z of [-1, 1]) tower(b, x * 0.12, 0, z * 0.12, 0.034, 0.27, L.stone, L.roof); pole(b, color, 0, 0.2, 0, 0.26); } };
/** Matches recorded before civilizations named a style. */
const OLD: Record<string, string> = { thalassa: "cubes", auric: "slate", ilmaren: "timber", khardun: "adobe", umbra: "lagoon" };

/** Peoples who lay their streets out with a line and a square. Elsewhere towns grow in rings round the market. */
const GRID = new Set(["roman", "hellenic", "imperial", "pagoda", "slate", "mansard", "adobe"]);
export const straight = (style: string) => GRID.has(OLD[style] ?? style);

/** Mud towns are plastered, not planked, and the great roofs of the east are glazed tiles rather than straw. */
const MUD = { [SKIN.planks]: "plaster", [SKIN.brick]: "plaster", [SKIN.thatch]: "plaster" } as const, GLAZED = { [SKIN.thatch]: "tile" } as const;
const LOCAL: Record<string, Builder["local"]> = { adobe: MUD, cubes: MUD, sahel: MUD, imperial: GLAZED, pagoda: GLAZED };

export function city(b: Builder, i: { c: CityV; style: string; roof: number; color: number; wonders: number; site: Town }, g: Ground) {
  b.local = LOCAL[OLD[i.style] ?? i.style] ?? null; town(b, i, g); b.local = null;
}

function town(b: Builder, i: { c: CityV; style: string; roof: number; color: number; wonders: number; site: Town }, g: Ground) {
  if (i.style === "unknown") { b.at(0, g(0, 0) - 0.03, 0, 0.3, 1, () => fortress(b, i.c.stale || i.c.walls > 0, i.c.owner === i.c.founder ? null : i.color)); return; }
  const { c, color, site } = i, base0 = LOOKS[OLD[i.style] ?? i.style] ?? PLAIN, L = i.roof ? { ...base0, roof: i.roof } : base0, r = stream(c.founder * 977 + c.tile + 1);
  const { size, turn } = site;
  // The landmark stands on the main square.
  b.at(0, g(0, 0) - 0.012, 0, turn, c.capital ? 0.92 : 0.74, () => L.keep(b, L, color, c.capital));
  for (const l of site.lots) {
    // Every house has a footing that goes down to the lowest corner of its plot, so none of them hangs in the air.
    const cs = Math.cos(l.yaw), sn = Math.sin(l.yaw), at = (u: number, v: number) => g(l.x + u * cs + v * sn, l.z - u * sn + v * cs), a = l.w * 0.46, d = l.d * 0.46;
    const ys = [at(0, d), at(-a, -d), at(a, -d), at(-a, d), at(a, d)], y = Math.max(ys[0], ys.reduce((p, q) => p + q, 0) / 5), low = Math.min(...ys), out = l.f > 1;
    if (low < 0.02) continue;
    b.at(l.x, y - 0.004, l.z, l.yaw, l.k, () => {
      if (y - low > 0.004 || b.level > 1) b.put("box", mix(L.stone, 0x6b6358, 0.35), { y: -(y - low + 0.03) / l.k, sx: l.w / l.k + 0.004, sy: (y - low + 0.036) / l.k, sz: l.d / l.k + 0.002, ao: 0.6 });
      L.house(b, r, L, out ? 0.12 : l.k < 0.5 ? 0.2 * size : Math.max(0, (1 - l.f) * 1.3 * size + r() * 0.45));
      if (b.level && l.k > 0.5) { b.put("box", 0xa39a88, { y: -0.012, z: l.d / l.k / 2 + 0.012, sx: 0.06, sy: 0.022, sz: 0.022, ao: 0.8 }); if (r() < 0.16) barrels(b, r, l.w / l.k / 2 - 0.02, l.d / l.k / 2 + 0.018); }
    });
  }
  // Trees in the yards, wells, woodpiles; beyond the last houses, gardens in their beds.
  for (const [x, z, near] of site.greens) {
    const y = g(x, z), q = r(), big = near > 0.075; if (y < 0.1) continue;
    if (big && q < 0.62) b.plant(L.tree, x, y - 0.004, z, r() * 6, 0.3 + r() * 0.14, [0.8, 0.84, 0.76]);
    else if (q < 0.86) b.plant("bush", x, y - 0.003, z, r() * 6, 0.05 + r() * 0.03, tint(LEAF, mix(0x5f8a36, 0x7fa04a, r())));
    else if (b.level) well(b, x, y, z, r() * 6);
  }
  for (const e of site.beds) {
    const cs = Math.cos(e.yaw), sn = Math.sin(e.yaw), W = e.w / 2, D = e.d / 2, at = (u: number, v: number): [number, number] => [e.x + u * cs + v * sn, e.z - u * sn + v * cs];
    for (let v = 0; v <= D - 0.01; v += 0.04) for (const s of v ? [-1, 1] : [1]) for (let u = -W + 0.015; u < W - 0.01; u += 0.026) { const [x, z] = at(u, v * s); if (r() < 0.12) continue; if (e.crop === 0) b.plant("bush", x, g(x, z) - 0.004, z, r() * 6, 0.03 + r() * 0.008, tint(LEAF, mix(0x5c9a5c, 0x8cc48a, r())), 0.8); else if (e.crop === 1) b.plant("crop", x, g(x, z) - 0.004, z, r() * 6, 0.06, tint(BLADE, 0x8fc04a), 0.9); else if (e.crop === 2) b.plant("bush", x, g(x, z) - 0.004, z, r() * 6, 0.036, tint(LEAF, mix(0x4f7f35, 0x86a04a, r())), 1.5); else b.plant("flowers", x, g(x, z) - 0.004, z, r() * 6, 0.05, [1, 1, 1]); }
    // Low wattle round the bed, with a gap to go in by.
    if (b.level) for (const [p, q, open] of [[[-W, -D], [W, -D], 0], [[W, -D], [W, D], 0], [[W, D], [-W, D], 1], [[-W, D], [-W, -D], 0]] as [number[], number[], number][]) { const n = Math.max(2, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.035)); let was: [number, number, number] | null = null; for (let k = 0; k <= n; k++) { const m = 1.12, [x, z] = at((p[0] + ((q[0] - p[0]) * k) / n) * m, (p[1] + ((q[1] - p[1]) * k) / n) * m), y = g(x, z), now: [number, number, number] = [x, y + 0.021, z]; b.bone(0x6e5338, [x, y - 0.01, z], [x, y + 0.032, z], 0.0032); if (was && !(open && k === n >> 1)) b.bone(0x8a6c48, was, now, 0.0045); was = now; } }
  }
  if (!(c.walls > 0)) quays(b, L, site, g);
  if (b.level) {
    // Market stalls round the square.
    for (let k = 0; k < 3 + Math.round(size * 4); k++) {
      const a = turn + 0.7 + k * 0.9, q0 = site.square - 0.045, x = Math.cos(a) * q0, z = Math.sin(a) * q0, y = g(x, z);
      if (y < 0.05) continue;
      b.at(x, y, z, -a, 0.55, () => { for (const px of [-0.04, 0.04]) for (const pz of [-0.03, 0.03]) b.put("cyl", 0x7a5a3c, { x: px, z: pz, sx: 0.007, sy: 0.085, sz: 0.007 }); for (let q = 0; q < 4; q++) b.put("slab", q % 2 ? 0xf3e9d2 : color, { x: -0.0375 + q * 0.025, y: 0.085, sx: 0.025, sy: 0.005, sz: 0.085, rx: 0.2, ao: 1 }); b.put("box", 0x9a7147, { y: 0.022, sx: 0.085, sy: 0.012, sz: 0.045 }); for (let q = 0; q < 6; q++) b.put("ball", [0xd9482f, 0xe8b23c, 0x7fae43][q % 3], { x: -0.03 + (q % 3) * 0.03, y: 0.03, z: q > 2 ? 0.01 : -0.01, s: 0.016 }); });
    }
  }
  if (c.walls > 0) walls(b, L, color, site, g);
  for (const [x, z, a] of site.wonders) {
    b.at(x, g(x, z) - 0.02, z, a, 1, () => {
      b.put("pyramid", 0xe9dcc0, { sx: 0.3, sy: 0.08, sz: 0.3 }); b.put("taper", 0xf4ead4, { y: 0.06, sx: 0.12, sy: 0.55, sz: 0.12 }); b.put("ball", 0xf6cf5a, { y: 0.6, s: 0.1, glow: 0.5 });
      if (b.level) { for (let q = 0; q < 4; q++) b.put("box", 0xdccda8, { y: q * 0.018, sx: 0.36 - q * 0.05, sy: 0.02, sz: 0.36 - q * 0.05 }); for (let q = 0; q < 8; q++) { const e = q * 0.785; b.put("cyl", 0xfaf4e6, { x: Math.cos(e) * 0.1, y: 0.07, z: Math.sin(e) * 0.1, sx: 0.02, sy: 0.22, sz: 0.02 }); } b.put("cyl", 0xe9dcc0, { y: 0.285, sx: 0.25, sy: 0.02, sz: 0.25 }); b.put("ring", 0xf6cf5a, { y: 0.5, s: 0.13 }); }
    });
  }
  if (c.loyalty < 40) b.put("cone", 0xff7a2c, { x: 0.3, y: g(0, 0) + 0.1, z: 0.28, sx: 0.12, sy: 0.22, sz: 0.12, glow: 1.3, sway: 1.5 });
}

const barrels = (b: Builder, r: Rand, x: number, z: number) => { for (let k = 0; k < 2 + Math.floor(r() * 2); k++) b.tube(0x8f6a42, [[x - k * 0.036, 0, z + (k % 2) * 0.012, 0.014, 0.014], [x - k * 0.036, 0.024, z + (k % 2) * 0.012, 0.018, 0.018], [x - k * 0.036, 0.048, z + (k % 2) * 0.012, 0.014, 0.014]], { side: [0, 0, 1], flat: true, seg: 10 }); };
const well = (b: Builder, x: number, y: number, z: number, yaw: number) => b.at(x, y, z, yaw, 0.8, () => { b.put("ring", 0x9a9284, { y: 0.012, sx: 0.05, sy: 0.05, sz: 0.05 }); b.put("cyl", 0x8d8578, { y: -0.02, sx: 0.045, sy: 0.045, sz: 0.045 }); b.put("cyl", 0x24333a, { y: 0.0245, sx: 0.033, sy: 0.002, sz: 0.033, ao: 1 }); for (const s of [-1, 1]) b.bone(0x6e4d31, [s * 0.024, 0, 0], [s * 0.024, 0.08, 0], 0.004); b.put("roof", 0x8a5a3c, { y: 0.075, sx: 0.07, sy: 0.026, sz: 0.055 }); });

/** Where a town meets the water: a stone face going down below the surface, a coping, mooring posts and steps. */
function quays(b: Builder, L: Look, site: Town, g: Ground) {
  const n = site.rim.length, stone = mix(L.stone, 0x8a8172, 0.35), at = (i: number, o = 0) => { const a = (i / n) * 6.2832, q = site.rim[(i + n) % n] + o; return [Math.cos(a) * q, Math.sin(a) * q]; };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n; if (!site.wet[i] || !site.wet[j]) continue;
    const [ax, az] = at(i, 0.018), [bx, bz] = at(i + 1, 0.018), mx = (ax + bx) / 2, mz = (az + bz) / 2, len = Math.hypot(bx - ax, bz - az) + 0.012, a = Math.atan2(mz, mx), yaw = -Math.atan2(bz - az, bx - ax);
    if (site.spec.bridged.some((d) => Math.cos(a + (Math.PI / 3) * d) > 0.985)) { b.at(mx, 0, mz, yaw, 1, () => b.put("box", stone, { y: -0.3, sx: len, sy: 0.3 + site.level - 0.03, sz: 0.05, ao: 0.5 })); continue; }
    const top = Math.max(site.level, g(mx * 0.93, mz * 0.93)) + 0.004;
    b.at(mx, 0, mz, yaw, 1, () => {
      b.put("box", stone, { y: -0.3, sx: len, sy: 0.3 + top, sz: 0.05, ao: 0.45 });
      b.put("box", mix(stone, 0xffffff, 0.22), { y: top, sx: len, sy: 0.014, sz: 0.064, ao: 0.9 });
      if (!b.level) return;
      // The tide line, dark and green.
      b.put("box", 0x4a5238, { y: -0.02, sx: len, sy: 0.045, sz: 0.054, ao: 0.9 });
      if (i % 2 === 0) { b.put("cyl", 0x5a4634, { y: top + 0.006, sx: 0.017, sy: 0.032, sz: 0.017 }); b.put("cyl", 0x6f5a44, { y: top + 0.034, sx: 0.024, sy: 0.007, sz: 0.024 }); }
    });
  }
}

/** Curtain walls on the edge of town, with towers at the bends and a gatehouse wherever a street goes out. */
function walls(b: Builder, L: Look, color: number, site: Town, g: Ground) {
  const stone = L.stone, H = 0.15, TAU = Math.PI * 2, turnOf = (a: number) => ((a % TAU) + TAU) % TAU, gates = site.gates.map(turnOf).sort((p, q) => p - q), stops: [number, boolean][] = [];
  gates.forEach((a, k) => { const half = 0.085 / site.at(a), next = (gates[k + 1] ?? gates[0] + TAU) - half, n = Math.max(1, Math.round((next - a - half) / 0.44)); stops.push([a - half, true]); for (let i = 0; i < n; i++) stops.push([a + half + ((next - a - half) * i) / n, false]); });
  const spot = (a: number): [number, number] => { const q = site.at(a) + 0.012; return [Math.cos(a) * q, Math.sin(a) * q]; };
  stops.forEach(([a, gate], i) => {
    const [x, z] = spot(a), [x1, z1] = spot(stops[(i + 1) % stops.length][0]), mx = (x + x1) / 2, mz = (z + z1) / 2, len = Math.hypot(x1 - x, z1 - z), m = Math.atan2(mz, mx), yaw = Math.atan2(x1 - x, z1 - z), foot = Math.min(g(x, z), g(mx, mz), g(x1, z1)), ground = Math.max(g(mx, mz), 0.05), low = Math.max(foot, -0.2) - ground - 0.1;
    // Outward is local +x, whichever way round the segment runs.
    const face = Math.cos(yaw) * Math.cos(m) - Math.sin(yaw) * Math.sin(m) < 0 ? Math.PI : 0;
    b.at(mx, ground, mz, yaw + face, 1, () => {
      if (gate) {
        for (const s of [-1, 1]) { b.put("box", stone, { x: 0.004, y: low, z: s * (len / 2 - 0.018), sx: 0.075, sy: H + 0.09 - low, sz: 0.05, ao: 0.6 }); tower(b, 0.012, low, s * (len / 2 + 0.006), 0.036, H + 0.13 - low, mix(stone, 0x8a7d66, 0.25), L.roof); }
        b.put("box", stone, { x: 0.004, y: 0.105, sx: 0.075, sy: H - 0.015, sz: len, ao: 0.7 });
        b.put("slab", color, { x: 0.046, y: 0.15, sx: 0.004, sy: 0.07, sz: 0.036, ao: 1 });
        if (b.level) { for (let k = 0; k < 5; k++) b.bone(0x4a3a2c, [0.03, 0.098, (k / 4 - 0.5) * 0.075], [0.03, 0.072, (k / 4 - 0.5) * 0.075], 0.0026); for (const s of [-1, 1]) b.put("box", 0x5a4028, { x: -0.052, y: 0, z: s * 0.05, sx: 0.045, sy: 0.1, sz: 0.007 }); }
      } else b.put("box", stone, { y: low, sx: 0.045, sy: H - low, sz: len, ao: 0.6 });
      if (!b.level || gate) return;
      b.put("box", mix(stone, 0x5a5044, 0.25), { y: low, sx: 0.06, sy: 0.03 - low, sz: len }); b.put("box", mix(stone, 0xffffff, 0.1), { y: H - 0.015, sx: 0.058, sy: 0.014, sz: len });
      const teeth = Math.max(3, Math.round(len / 0.032)); for (let k = 0; k < teeth; k++) b.put("box", mix(stone, 0xffffff, 0.06 + (k % 3) * 0.04), { x: 0.021, y: H - 0.004, z: ((k + 0.5) / teeth - 0.5) * len, sx: 0.013, sy: 0.026, sz: (len / teeth) * 0.58 });
      for (let k = 0; k < (b.level > 1 ? 14 : 6); k++) b.put("box", mix(stone, k % 2 ? 0x8d8168 : 0xe0d6be, 0.45), { x: 0.022, y: 0.015 + ((k * 5) % 7) * 0.015, z: (((k * 37) % 100) / 100 - 0.5) * len * 0.9, sx: 0.007, sy: 0.012, sz: 0.028 });
    });
    if (gate || stops[(i + stops.length - 1) % stops.length][1]) return;
    const ty = Math.max(-0.25, g(x, z) - 0.12); tower(b, x, ty, z, 0.046, ground + H + 0.06 - ty, mix(stone, 0x8a7d66, 0.3), L.roof);
    if (b.level && i % 3 === 0) pole(b, color, x, ground + H + 0.16, z, 0.12);
  });
}
