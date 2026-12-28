// Models that stand on the map by the hundred: each is built once per level of detail and
// drawn as instances. Colours are the common case; a tint shifts each copy.
import type * as THREE from "three";
import { Builder, type Level, lin, mix } from "./kit.ts";
import { growPlant, LEAFY } from "./foliage.ts";
import { stream, vnoise } from "./noise.ts";

export const LEAF = 0x5f8436, FIR = 0x3f7a45, PALM = 0x5ea052, BLADE = 0x7fa045, ROCK = 0x8a837a, CORAL = 0xe8806a;
/** The multiplier that turns one colour into another. */
export function tint(from: number, to: number): [number, number, number] {
  const a = lin(from), b = lin(to);
  return [b.r / Math.max(a.r, 0.004), b.g / Math.max(a.g, 0.004), b.b / Math.max(a.b, 0.004)];
}
/** A cypress: one dark green flame of foliage. */
function cypress(b: Builder) {
  b.put("trunk", 0x6a5440, { y: -0.03, sx: 0.045, sy: 0.16, sz: 0.045 });
  const n = b.level ? 6 : 3;
  for (let i = 0; i < n; i++) { const t = i / (n - 1), w = 0.17 * Math.sin(Math.PI * (0.24 + 0.68 * t)) + 0.02; b.put("leaves", mix(0x35603a, 0x6f9a55, t * 0.35), { x: Math.sin(i * 2.3) * 0.008, y: 0.04 + t * 0.5, z: Math.cos(i * 2.3) * 0.008, sx: w, sy: b.level ? 0.26 : 0.36, sz: w, ry: i * 1.9, sway: 0.3 + t, ao: 0.62 }); }
}
function coralTree(b: Builder) {
  const r = stream(4);
  const grow = (x: number, y: number, z: number, dx: number, dy: number, dz: number, w: number, depth: number) => {
    const L = 0.3 * (0.72 ** (3 - depth)), e: [number, number, number] = [x + dx * L, y + dy * L, z + dz * L];
    b.bone(mix(CORAL, 0xffffff, (3 - depth) * 0.13), [x, y, z], e, w, { ao: 0.8 });
    if (depth > (b.level ? 0 : 2)) for (let k = 0; k < (b.level > 1 ? 3 : 2); k++) { const a = r() * 6.28, s = 0.75; const q = [dx + Math.cos(a) * s, dy + 0.2, dz + Math.sin(a) * s], l = Math.hypot(q[0], q[1], q[2]); grow(...e, q[0] / l, q[1] / l, q[2] / l, w * 0.72, depth - 1); }
  };
  for (let k = 0; k < 4; k++) { const a = k * 1.57 + 0.4; grow(Math.cos(a) * 0.06, 0, Math.sin(a) * 0.06, Math.cos(a) * 0.42, 0.9, Math.sin(a) * 0.42, 0.05, 3); }
}

const MODELS: Record<string, (b: Builder) => void> = {
  cypress,
  reeds: (b) => b.put("reeds", BLADE, { sway: 1.1, ao: 1, glow: 0.01 }),
  crop: (b) => b.put("crop", BLADE, { sway: 0.9, ao: 1 }),
  rock1: (b) => b.put("rock", ROCK, { y: -0.2, sy: 0.9, ao: 0.6 }),
  rock2: (b) => b.put("rock2", ROCK, { y: -0.2, sy: 0.8, ao: 0.6 }),
  pebbles: (b) => { const r = stream(9); for (let i = 0; i < (b.level > 1 ? 11 : 6); i++) { const a = i * 2.4, d = 0.12 + 0.38 * r(), s = 0.09 + r() * 0.14; b.put(i % 2 ? "ball" : "rock", mix(ROCK, i % 3 ? 0xd8cdb8 : 0x4a4440, r() * 0.6), { x: Math.cos(a) * d, y: -s * 0.3, z: Math.sin(a) * d, sx: s * 1.3, sy: s * 0.75, sz: s, ry: a, ao: 0.7 }); } },
  flowers: (b) => { const r = stream(12); for (let i = 0; i < (b.level > 1 ? 12 : 7); i++) { const a = i * 2.4, d = 0.45 * Math.sqrt((i + 0.5) / 12), x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.4 + r() * 0.35; b.put("slab", 0x5f8f3f, { x, z, sx: 0.025, sy: h, sz: 0.025, sway: 1 }); for (let k = 0; k < 5; k++) b.put("slab", 0xffffff, { x: x + Math.cos(k * 1.257) * 0.055, y: h - 0.02, z: z + Math.sin(k * 1.257) * 0.055, sx: 0.085, sy: 0.02, sz: 0.06, ry: -k * 1.257, sway: 1, ao: 1 }); b.put("rock", 0xf2c23c, { x, y: h - 0.01, z, sx: 0.06, sy: 0.05, sz: 0.06, sway: 1, ao: 1 }); } },
  cactus: (b) => { const c = 0x5f8a4a; b.put("limb", c, { sx: 0.3, sy: 1, sz: 0.3 }); for (const [s, y] of [[1, 0.42], [-1, 0.55]]) { b.bone(c, [0, y, 0], [s * 0.26, y + 0.06, 0], 0.09); b.bone(c, [s * 0.26, y + 0.02, 0], [s * 0.28, y + 0.36, 0], 0.085); } if (b.level) for (let i = 0; i < 9; i++) for (let k = 0; k < 7; k++) { const a = (i / 9) * 6.283; b.level > 1 && b.put("slab", 0xe6e2b8, { x: Math.cos(a) * 0.145, y: 0.12 + k * 0.12, z: Math.sin(a) * 0.145, sx: 0.045, sy: 0.008, sz: 0.008, ry: -a }); } },
  coral: coralTree,
  brain: (b) => { // a dome of winding folds
    const n = [8, 16, 34][b.level], c = lin(CORAL);
    b.sheet(n, n * 2, (u, v) => {
      const t = u * 1.9, a = v * 6.2832, x = Math.sin(t) * Math.cos(a), y = Math.cos(t), z = Math.sin(t) * Math.sin(a), q = Math.abs(vnoise(x * 4.5 + 20, z * 4.5 + y * 3 + 20, 512, 3) - 0.5) * 2, k = Math.min(1, q * 3.2), r = 0.42 + 0.055 * k + 0.05 * vnoise(x * 1.5 + 9, z * 1.5 + 9, 512, 8), e = (0.5 + 0.55 * k) * (0.7 + 0.3 * Math.max(0, y));
      return [x * r, 0.1 + y * r * 0.72, z * r, [c.r * e, c.g * e, c.b * e]];
    }, { loop: true });
  },
};
/** Little things that only matter up close. */
export const FINE = new Set(["grass", "pebbles", "flowers", "weed", "fern", "coral", "brain"]);

export class Models {
  private made = new Map<string, THREE.BufferGeometry>();
  get(name: string, level: Level): THREE.BufferGeometry {
    const k = `${name}${level}`;
    let g = this.made.get(k);
    if (!g && LEAFY.has(name)) this.made.set(k, (g = growPlant(name, level)));
    if (!g) { const b = new Builder(level, FINE.has(name) || name === "cactus" ? 0.18 : 1); (MODELS[name] ?? MODELS.rock1)(b); this.made.set(k, (g = b.build())); if (name === "flowers") { const a = g.attributes.aux.array; for (let i = 1; i < a.length; i += 4) a[i] = 1; } }
    return g;
  }
  dispose() { for (const g of this.made.values()) g.dispose(); }
}
