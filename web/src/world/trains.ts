// Trains between towns that share a line. Every carriage follows the curve of the rails on its own
// two bogies; driving wheels turn exactly as far as the train rolls, and the rods go round with them.
import * as THREE from "three";
import { Builder, type Level, mix } from "./kit.ts";
import type { Grid } from "./hex.ts";
import type { BurstId } from "./fx.ts";
import { hash } from "./noise.ts";
import { propMaterial } from "./shade.ts";
import type { PuffAt } from "./stage.ts";
import { GAUGE, railPoint } from "./works.ts";

export interface RailEnv {
  scene: THREE.Scene; grid: Grid; shadow: boolean; floor(x: number, z: number): number; near(x: number): number; seen(t: number): boolean; color(p: number): number; era(p: number): number;
  eye(): { x: number; z: number; d: number }; puff(id: BurstId, x: number, z: number, o?: PuffAt): void; sound(kind: "whistle" | "chuff", tile: number, gain: number): void;
}
type Car = "loco" | "tender" | "coach" | "box" | "tank" | "coal" | "logs" | "power" | "saloon";
interface Train { key: string; pts: [number, number][]; at: number[]; len: number; cars: Car[]; seed: number; t: number; back: boolean; wait: number; v: number; roll: number; owner: number; fast: boolean; breath: number; chuff: number }
const LONG: Record<Car, number> = { loco: 0.4, tender: 0.2, coach: 0.4, box: 0.27, tank: 0.27, coal: 0.25, logs: 0.29, power: 0.5, saloon: 0.46 }, GAP = 0.025, R = 0.034, Y = 0.018;
const IRON = 0x22252a, BRASS = 0xd9a441, RED = 0x9c2f28;

/** Bogies: small wheels under a carriage at both ends. */
function bogies(b: Builder, L: number) {
  for (const e of [-1, 1]) for (const d of [-0.028, 0.028]) for (const s of [-1, 1]) { const x = e * (L / 2 - 0.062) + d; b.bone(0x5b5f66, [x, 0.017, s * (GAUGE - 0.006)], [x, 0.017, s * (GAUGE + 0.004)], 0.017, {}, "cyl"); b.bone(0x8b9097, [x, 0.017, s * (GAUGE + 0.004)], [x, 0.017, s * (GAUGE + 0.006)], 0.006, {}, "cyl"); }
  for (const e of [-1, 1]) for (const s of [-1, 1]) b.put("box", 0x2b2a2c, { x: e * (L / 2 - 0.062), y: 0.012, z: s * (GAUGE + 0.009), sx: 0.084, sy: 0.012, sz: 0.006 });
  b.put("box", 0x2e2b2a, { y: 0.032, sx: L - 0.01, sy: 0.012, sz: 0.09 });
  for (const e of [-1, 1]) { b.bone(0x3a3a3c, [e * (L / 2 - 0.01), 0.038, 0], [e * (L / 2 + GAP / 2), 0.038, 0], 0.005, {}, "cyl"); for (const s of [-1, 1]) b.bone(0x4a4d52, [e * (L / 2 - 0.006), 0.04, s * 0.03], [e * (L / 2 + 0.006), 0.04, s * 0.03], 0.008, {}, "cyl"); }
}
function windows(b: Builder, L: number, n: number, y: number, h: number, z: number, glow = 0.45) { for (const s of [-1, 1]) for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n - 0.5) * L; b.put("box", 0xe9dcb8, { x, y: y - 0.003, z: s * z, sx: (L / n) * 0.72, sy: h + 0.006, sz: 0.003, ao: 1 }); b.put("box", 0xffd48a, { x, y, z: s * (z + 0.0015), sx: (L / n) * 0.6, sy: h, sz: 0.003, ao: 1, glow }); } }
const MODEL: Record<Car, (b: Builder, c: number) => void> = {
  loco(b, c) {
    const paint = mix(c, 0x14181c, 0.45), rim = mix(c, BRASS, 0.55);
    // Frames, running board, cylinders, cowcatcher.
    b.put("box", 0x2a2422, { x: 0.01, y: 0.034, sx: 0.37, sy: 0.016, sz: 0.048 }); for (const s of [-1, 1]) { b.put("box", RED, { x: 0.02, y: 0.068, z: s * 0.05, sx: 0.31, sy: 0.007, sz: 0.026 }); b.bone(IRON, [0.10, 0.04, s * 0.052], [0.165, 0.04, s * 0.052], 0.017, {}, "cyl"); b.bone(BRASS, [0.165, 0.04, s * 0.052], [0.17, 0.04, s * 0.052], 0.0175, {}, "cyl"); }
    for (const s of [-1, 1]) for (const x of [0.12, 0.155]) b.bone(0x7a2620, [x, 0.017, s * (GAUGE - 0.006)], [x, 0.017, s * (GAUGE + 0.004)], 0.017, {}, "cyl");
    for (let i = 0; i < 9; i++) { const u = i / 8 - 0.5; b.bone(RED, [0.182, 0.05, u * 0.07], [0.222 - Math.abs(u) * 0.055, 0.006, u * 0.098], 0.0032, {}, "box"); } b.bone(RED, [0.196, 0.006, -0.05], [0.222, 0.006, 0], 0.004, {}, "box"); b.bone(RED, [0.196, 0.006, 0.05], [0.222, 0.006, 0], 0.004, {}, "box"); b.put("box", RED, { x: 0.184, y: 0.046, sx: 0.012, sy: 0.022, sz: 0.105 });
    // Boiler with brass bands, smokebox, round door, lamp.
    b.bone(paint, [-0.085, 0.118, 0], [0.11, 0.118, 0], 0.041, {}, "cyl"); b.bone(IRON, [0.11, 0.118, 0], [0.18, 0.118, 0], 0.043, {}, "cyl"); b.bone(0x34383e, [0.18, 0.118, 0], [0.186, 0.118, 0], 0.036, {}, "cyl"); b.bone(BRASS, [0.186, 0.118, 0], [0.191, 0.118, 0], 0.008, {}, "cyl");
    for (const x of [-0.06, 0.0, 0.055, 0.108]) b.bone(BRASS, [x, 0.118, 0], [x + 0.005, 0.118, 0], 0.0425, {}, "cyl");
    b.put("box", IRON, { x: 0.178, y: 0.158, sx: 0.022, sy: 0.026, sz: 0.026 }); b.bone(BRASS, [0.188, 0.172, 0], [0.196, 0.172, 0], 0.0125, {}, "cyl"); b.bone(0xfff0c0, [0.196, 0.172, 0], [0.198, 0.172, 0], 0.0105, { glow: 1.6, ao: 1 }, "cyl");
    // Chimney with a flared lip, sand and steam domes, whistle, bell.
    b.put("cyl", IRON, { x: 0.145, y: 0.152, sx: 0.034, sy: 0.05, sz: 0.034 }); b.put("flare", IRON, { x: 0.145, y: 0.196, sx: 0.056, sy: 0.026, sz: 0.056 }); b.put("cyl", BRASS, { x: 0.145, y: 0.219, sx: 0.052, sy: 0.005, sz: 0.052 });
    b.put("cyl", rim, { x: 0.075, y: 0.15, sx: 0.036, sy: 0.022, sz: 0.036 }); b.put("dome", BRASS, { x: 0.075, y: 0.17, sx: 0.036, sy: 0.02, sz: 0.036 }); b.put("cyl", rim, { x: 0.01, y: 0.15, sx: 0.042, sy: 0.022, sz: 0.042 }); b.put("dome", BRASS, { x: 0.01, y: 0.17, sx: 0.042, sy: 0.024, sz: 0.042 });
    b.put("cyl", BRASS, { x: -0.045, y: 0.155, sx: 0.008, sy: 0.03, sz: 0.008 }); b.put("dome", BRASS, { x: 0.042, y: 0.166, sx: 0.018, sy: 0.018, sz: 0.018 });
    for (const s of [-1, 1]) { b.bone(BRASS, [-0.08, 0.14, s * 0.043], [0.17, 0.14, s * 0.044], 0.0022, {}, "cyl"); }
    // Cab.
    b.put("box", paint, { x: -0.135, y: 0.062, sx: 0.1, sy: 0.068, sz: 0.104 }); b.put("box", rim, { x: -0.135, y: 0.128, sx: 0.102, sy: 0.004, sz: 0.106 }); for (const s of [-1, 1]) { for (const x of [-0.182, -0.137, -0.09]) b.put("box", paint, { x, y: 0.13, z: s * 0.048, sx: 0.009, sy: 0.05, sz: 0.008 }); b.put("box", rim, { x: -0.135, y: 0.085, z: s * 0.0525, sx: 0.06, sy: 0.026, sz: 0.002, ao: 1 }); }
    b.put("box", 0xff9a40, { x: -0.092, y: 0.1, sx: 0.004, sy: 0.022, sz: 0.03, ao: 1, glow: 0.9 }); b.put("roof", mix(paint, 0x101010, 0.3), { x: -0.138, y: 0.18, sx: 0.125, sy: 0.018, sz: 0.122 });
    b.put("box", 0x2e4058, { x: -0.15, y: 0.13, z: 0.02, sx: 0.022, sy: 0.03, sz: 0.026 }); b.put("ball", 0xd9a47a, { x: -0.15, y: 0.156, z: 0.02, s: 0.02 });
  },
  tender(b, c) { const L = 0.2, paint = mix(c, 0x14181c, 0.45); bogies(b, L); b.put("box", paint, { y: 0.044, sx: 0.18, sy: 0.07, sz: 0.098 }); b.put("box", mix(c, BRASS, 0.55), { y: 0.108, sx: 0.184, sy: 0.005, sz: 0.102 }); for (let i = 0; i < 26; i++) b.put("rock", 0x17171a, { x: (hash(i, 1) - 0.5) * 0.15, y: 0.1 + 0.018 * hash(i, 4), z: (hash(i, 2) - 0.5) * 0.075, s: 0.03 + hash(i, 3) * 0.012, ry: i }); },
  coach(b, c) { const L = 0.4; bogies(b, L); b.put("box", mix(c, 0x3a1a14, 0.35), { y: 0.044, sx: L - 0.02, sy: 0.05, sz: 0.1 }); b.put("box", 0xe8dcc0, { y: 0.094, sx: L - 0.022, sy: 0.046, sz: 0.098 }); windows(b, L - 0.05, 9, 0.098, 0.03, 0.0492); b.put("box", BRASS, { y: 0.09, sx: L - 0.018, sy: 0.004, sz: 0.102 }); b.put("roof", 0x4c5054, { y: 0.14, sx: L - 0.005, sy: 0.022, sz: 0.114 }); b.put("box", 0x565b60, { y: 0.154, sx: L * 0.8, sy: 0.014, sz: 0.036 }); for (const e of [-1, 1]) for (const s of [-1, 1]) b.bone(IRON, [e * (L / 2 - 0.004), 0.044, s * 0.044], [e * (L / 2 - 0.004), 0.14, s * 0.044], 0.003, {}, "cyl"); },
  box(b, c) { const L = 0.27; bogies(b, L); b.put("box", mix(0x8a4a32, c, 0.18), { y: 0.044, sx: L - 0.02, sy: 0.096, sz: 0.1 }); for (const s of [-1, 1]) { for (let i = 0; i < 9; i++) b.put("box", 0x6d3826, { x: ((i + 0.5) / 9 - 0.5) * (L - 0.02), y: 0.044, z: s * 0.0505, sx: 0.004, sy: 0.096, sz: 0.003 }); b.put("box", 0x9c5a3e, { x: 0.01, y: 0.05, z: s * 0.053, sx: 0.075, sy: 0.084, sz: 0.004 }); b.bone(0xcfc6b2, [-0.03, 0.055, s * 0.056], [0.05, 0.13, s * 0.056], 0.0024, {}, "box"); } b.put("roof", 0x5b5f63, { y: 0.14, sx: L - 0.008, sy: 0.018, sz: 0.112 }); },
  tank(b, c) { const L = 0.27; bogies(b, L); b.bone(mix(0xd9d6cc, c, 0.15), [-0.115, 0.092, 0], [0.115, 0.092, 0], 0.045, {}, "limb"); for (const x of [-0.07, 0.07]) b.bone(0x4a4d52, [x - 0.003, 0.092, 0], [x + 0.003, 0.092, 0], 0.0465, {}, "cyl"); b.put("cyl", 0x8b9097, { y: 0.13, sx: 0.04, sy: 0.022, sz: 0.04 }); b.bone(c, [-0.02, 0.092, 0], [0.02, 0.092, 0], 0.0463, {}, "cyl"); for (const s of [-1, 1]) b.bone(0x8b9097, [-0.1, 0.045, s * 0.047], [0.1, 0.045, s * 0.047], 0.002, {}, "cyl"); },
  coal(b, c) { const L = 0.25; bogies(b, L); for (const s of [-1, 1]) { b.put("box", mix(0x5a5f66, c, 0.12), { y: 0.044, z: s * 0.047, sx: L - 0.02, sy: 0.062, sz: 0.006 }); b.put("box", mix(0x5a5f66, c, 0.12), { x: s * (L / 2 - 0.012), y: 0.044, sx: 0.006, sy: 0.062, sz: 0.096 }); for (let i = 0; i < 6; i++) b.put("box", 0x42464c, { x: ((i + 0.5) / 6 - 0.5) * (L - 0.03), y: 0.044, z: s * 0.051, sx: 0.006, sy: 0.062, sz: 0.005 }); } b.put("box", 0x141417, { y: 0.05, sx: L - 0.03, sy: 0.04, sz: 0.09 }); for (let i = 0; i < 40; i++) { const x = (hash(i, 1) - 0.5) * (L - 0.05); b.put("rock", i % 5 ? 0x18181b : 0x26272c, { x, y: 0.078 + 0.03 * Math.cos(x * 12) * hash(i, 4), z: (hash(i, 2) - 0.5) * 0.07, s: 0.028 + hash(i, 3) * 0.014, ry: i }); } },
  logs(b) { const L = 0.29; bogies(b, L); b.put("box", 0x6b4a30, { y: 0.043, sx: L - 0.02, sy: 0.007, sz: 0.1 }); [[-0.03, 0.066], [0, 0.066], [0.03, 0.066], [-0.015, 0.092], [0.015, 0.092], [0, 0.118]].forEach(([z, y], i) => { const x = (hash(i, 6) - 0.5) * 0.02; b.bone(0x5f4329, [-0.125 + x, y, z], [0.125 + x, y, z], 0.0148, {}, "cyl"); for (const e of [-1, 1]) b.bone(0xd8b483, [e * 0.125 + x, y, z], [e * 0.1265 + x, y, z], 0.0125, {}, "cyl"); }); for (const x of [-0.09, 0.09]) for (const s of [-1, 1]) b.bone(IRON, [x, 0.045, s * 0.049], [x, 0.115, s * 0.049], 0.003, {}, "cyl"); },
  power(b, c) { const L = 0.5; bogies(b, L); b.tube(0xe9edf0, [[-0.245, 0.09, 0, 0.05, 0.05], [0.09, 0.09, 0, 0.05, 0.05], [0.17, 0.083, 0, 0.044, 0.047], [0.225, 0.066, 0, 0.026, 0.035], [0.252, 0.053, 0, 0.008, 0.014]]); b.tube(0x16202a, [[0.135, 0.128, 0, 0.007, 0.022], [0.17, 0.113, 0, 0.015, 0.027], [0.205, 0.093, 0, 0.008, 0.018]]); for (const s of [-1, 1]) { b.put("box", c, { x: -0.06, y: 0.064, z: s * 0.047, sx: 0.36, sy: 0.012, sz: 0.008, ao: 1 }); b.put("ball", 0xfff4d0, { x: 0.232, y: 0.055, z: s * 0.017, s: 0.012, ao: 1, glow: 1.6 }); } windows(b, 0.3, 7, 0.088, 0.024, 0.0485); },
  saloon(b, c) { const L = 0.46; bogies(b, L); b.tube(0xe9edf0, [[-0.225, 0.09, 0, 0.05, 0.05], [0.225, 0.09, 0, 0.05, 0.05]]); for (const s of [-1, 1]) b.put("box", c, { y: 0.064, z: s * 0.047, sx: L - 0.02, sy: 0.012, sz: 0.008, ao: 1 }); windows(b, L - 0.05, 11, 0.088, 0.024, 0.0485); b.bone(0x4a4d52, [-0.03, 0.14, 0], [0.02, 0.172, 0], 0.003, {}, "cyl"); b.bone(0x4a4d52, [0.02, 0.172, -0.03], [0.02, 0.172, 0.03], 0.003, {}, "cyl"); },
};

/** A railway from one town to another: every tile on the way, both towns included. */
export interface Line { path: number[]; owner: number }
/** Finds towns joined by unbroken roads of people who know steel, and lays one line for each pair; no two lines share a tile, so trains never meet.
 *  `road` gives the ways out of a tile, or 0 where no railway can run. */
export function railways(g: Grid, towns: Map<number, number>, road: (t: number) => number): Line[] {
  const gap = (a: number, b: number) => Math.min(Math.abs(a - b), 6 - Math.abs(a - b)), found: number[][] = [], used = new Set<number>(), done = new Set<string>(), out: Line[] = [];
  for (const from of towns.keys()) {
    // Breadth first over (tile, way in): a train cannot turn on the spot, and takes a hairpin only where the road leaves no choice.
    const seen = new Map<string, string | null>(), queue: [number, number][] = [];
    for (let d = 0; d < 6; d++) { const n = g.neighbor(from, d), back = (d + 3) % 6; if (n >= 0 && !towns.has(n) && road(n) & (1 << back)) { queue.push([n, back]); seen.set(`${n}/${back}`, null); } }
    for (let i = 0; i < queue.length; i++) {
      const [t, a] = queue[i], m = road(t), ways = [0, 1, 2, 3, 4, 5].filter((d) => d !== a && m & (1 << d)), wide = ways.filter((d) => gap(a, d) > 1);
      for (const out of wide.length ? wide : ways) {
        const n = g.neighbor(t, out), back = (out + 3) % 6; if (n < 0) continue;
        if (towns.has(n)) { if (n <= from) continue; const path = [n]; let k: string | null = `${t}/${a}`; while (k) { path.unshift(Number(k.split("/")[0])); k = seen.get(k)!; } path.unshift(from); found.push(path); continue; }
        const k = `${n}/${back}`; if (road(n) & (1 << back) && !seen.has(k)) { seen.set(k, `${t}/${a}`); queue.push([n, back]); }
      }
    }
  }
  for (const p of found.sort((a, b) => a.length - b.length)) {
    const mid = p.slice(1, -1), pair = `${p[0]},${p[p.length - 1]}`; if (!mid.length || done.has(pair) || new Set(mid).size < mid.length || mid.some((t) => used.has(t)) || out.length >= 40) continue;
    done.add(pair); mid.forEach((t) => used.add(t)); out.push({ path: p, owner: towns.get(p[0])! });
  }
  return out;
}

export class Trains {
  private list: Train[] = [];
  /** Headlamps that burn now: x, z and the way they look, in radians. */
  readonly beams: [number, number, number][] = [];
  private pool = new Map<string, THREE.InstancedMesh>();
  private mat = propMaterial({ fog: false });
  private wheel: THREE.InstancedMesh; private rod: THREE.InstancedMesh;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e3 = new THREE.Euler(0, 0, 0, "YZX"); private p = new THREE.Vector3(); private s = new THREE.Vector3();
  constructor(private e: RailEnv, private level: Level) {
    const one = (f: (b: Builder) => void, n: number) => { const b = new Builder(level); f(b); return this.mesh(b, n); };
    this.wheel = one((b) => {
      for (const z of [-1, 1]) b.bone(0xb9c0c6, [0, 0, z * 0.0045 - 0.0005], [0, 0, z * 0.0045 + 0.0005], R * 1.01, {}, "cyl");
      b.bone(0x5e1d18, [0, 0, -0.0042], [0, 0, 0.0042], R * 0.97, {}, "cyl");
      for (const z of [-1, 1]) { for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; b.bone(RED, [0, 0, z * 0.0058], [Math.cos(a) * R * 0.84, Math.sin(a) * R * 0.84, z * 0.0058], 0.0022, { ao: 1 }, "box"); } b.bone(0x9c2f28, [0, 0, z * 0.005], [0, 0, z * 0.0085], 0.0085, {}, "cyl"); for (let i = -2; i <= 2; i++) { const a = Math.PI + i * 0.2; b.bone(0x7a2620, [Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, z * 0.006], [Math.cos(a) * R * 0.88, Math.sin(a) * R * 0.88, z * 0.006], 0.006, {}, "box"); } }
    }, 240);
    this.rod = one((b) => { b.bone(0xd4dade, [-0.074, 0, 0], [0.074, 0, 0], 0.0042, {}, "box"); for (const x of [-0.074, 0, 0.074]) b.bone(0xe8ecee, [x, 0, -0.004], [x, 0, 0.004], 0.0068, {}, "cyl"); }, 80);
  }
  private mesh(b: Builder, n: number) { const m = new THREE.InstancedMesh(b.build(), this.mat, n); m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = this.e.shadow; this.e.scene.add(m); return m; }
  private car(c: Car, owner: number) { const color = this.e.color(owner), k = `${c}|${color}`; let m = this.pool.get(k); if (!m) { const b = new Builder(this.level); MODEL[c](b, color); m = this.mesh(b, 40); this.pool.set(k, m); } return m; }
  dispose() { for (const m of [this.wheel, this.rod, ...this.pool.values()]) { m.geometry.dispose(); m.dispose(); } this.mat.dispose(); }

  /** One train for every line. */
  sync(lines: Line[]) {
    const g = this.e.grid, old = new Map(this.list.map((t) => [t.key, t])); this.list = [];
    for (const { path, owner } of lines) {
      const mid = path.slice(1, -1), a0 = path[0], b0 = path[path.length - 1], key2 = path.join(), was = old.get(key2); if (was) { this.list.push(was); continue; }
      const f = { path, a: a0, b: b0 };
      const pts: [number, number][] = []; let ox = g.x(mid[0]);
      mid.forEach((t, i) => { ox += g.dx(ox, g.x(t)); const way = (n: number) => [0, 1, 2, 3, 4, 5].find((d) => g.neighbor(t, d) === n)!, a = way(f.path[i]), b = way(f.path[i + 2]); for (let k = i ? 1 : 0; k <= 14; k++) { const [x, z] = railPoint(a, b, k / 14); pts.push([ox + x, g.z(t) + z]); } });
      const grow = (p: [number, number], q: [number, number]): [number, number] => { const l = Math.hypot(p[0] - q[0], p[1] - q[1]); return [p[0] + ((p[0] - q[0]) / l) * 0.13, p[1] + ((p[1] - q[1]) / l) * 0.13]; }; pts.unshift(grow(pts[0], pts[1])); pts.push(grow(pts[pts.length - 1], pts[pts.length - 2]));
      const at = [0]; for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const seed = hash(f.a, f.b, 9), fast = this.e.era(owner) >= 6, load: Car[] = ["coach", "box", "coal", "tank", "logs"], n = Math.max(2, Math.min(fast ? 5 : 6, Math.round(mid.length * 1.4)));
      const cars: Car[] = fast ? ["power", ...Array<Car>(n - 1).fill("saloon")] : ["loco", "tender", ...(seed < 0.4 ? Array<Car>(Math.max(1, n - 2)).fill("coach") : Array.from({ length: n }, (_, i) => load[Math.floor(hash(i, f.a, f.b) * 5)]))];
      this.list.push({ key: key2, pts, at, len: at[at.length - 1], cars, seed, t: seed * at[at.length - 1], back: false, wait: 0, v: 0, roll: 0, owner, fast, breath: 0, chuff: 0 });
    }
  }
  private point(t: Train, s: number): [number, number] { const l = t.at; s = Math.max(0, Math.min(t.len, s)); let a = 0, b = l.length - 1; while (b - a > 1) { const m = (a + b) >> 1; l[m] <= s ? (a = m) : (b = m); } const u = (s - l[a]) / (l[b] - l[a] || 1), p = t.pts[a], q = t.pts[b]; return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]; }
  private put(m: THREE.InstancedMesh, x: number, y: number, z: number, yaw: number, pitch: number, k = 1, roll = 0) { if (m.count >= m.instanceMatrix.count) return; this.q.setFromEuler(this.e3.set(roll, yaw, pitch)); m.setMatrixAt(m.count++, this.m.compose(this.p.set(x, y, z), this.q, this.s.setScalar(k))); }

  tick(dt: number, now: number) {
    const e = this.e, eye = e.eye(); this.beams.length = 0; for (const m of [this.wheel, this.rod, ...this.pool.values()]) m.count = 0;
    for (const t of this.list) {
      // `t.t` is how far the nose has come; the tail clears the far shed before the train turns round out of sight.
      const total = t.cars.reduce((n, c) => n + LONG[c] + GAP, 0), end = t.len + total, top = t.fast ? 1.9 : 0.95;
      if (t.wait > 0) { t.wait -= dt; if (t.wait <= 0) { const [x, z] = this.point(t, t.back ? t.len : 0), tile = e.grid.pick(((x % e.grid.W) + e.grid.W) % e.grid.W, z); if (e.seen(tile) && Math.hypot(e.near(x) - eye.x, z - eye.z) < eye.d) e.sound("whistle", tile, 0.35); } }
      else { const want = Math.min(top, 0.22 + Math.max(0, end - t.t) * 0.9, 0.3 + t.t * 0.9); t.v += (want - t.v) * Math.min(1, dt * 1.6); t.t += t.v * dt; t.roll += t.v * dt; if (t.t >= end) { t.t = 0; t.v = 0; t.back = !t.back; t.wait = 2 + 3 * hash(t.seed * 999, now); } }
      if (t.wait > 0) continue;
      let nose = t.t;
      for (const [i, c] of t.cars.entries()) {
        const L = LONG[c], mid = nose - L / 2; nose -= L + GAP;
        if (mid < 0 || mid > t.len) continue;
        const at = (s: number) => this.point(t, t.back ? t.len - s : s), half = L / 2 - 0.062, a = at(mid + half), b = at(mid - half), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, X = e.near(x), far = Math.hypot(X - eye.x, z - eye.z);
        if (far > eye.d * 2.4 + 5) continue;
        const tile = e.grid.pick(((x % e.grid.W) + e.grid.W) % e.grid.W, z); if (!e.seen(tile)) continue;
        const ya = e.floor(a[0], a[1]), yb = e.floor(b[0], b[1]), yaw = Math.atan2(-(a[1] - b[1]), a[0] - b[0]), pitch = Math.atan2(ya - yb, half * 2), k = Math.min(1, 0.3 + Math.min(mid, t.len - mid) * 6), rock = Math.sin(t.roll * 9 + i * 1.7) * 0.010 * Math.min(1, t.v), y = (ya + yb) / 2 + Y;
        this.put(this.car(c, t.owner), X, y, z, yaw, pitch, k, rock);
        if (i === 0) this.beams.push([X + Math.cos(yaw) * L * 0.5, z - Math.sin(yaw) * L * 0.5, -yaw]);
        if (c !== "loco") continue;
        const cs = Math.cos(yaw), sn = Math.sin(yaw), th = -t.roll / R, local = (lx: number, ly: number, lz: number): [number, number, number] => [X + lx * cs + lz * sn, y + ly + lx * Math.sin(pitch), z - lx * sn + lz * cs];
        for (const s of [-1, 1]) {
          const off = s > 0 ? 0 : Math.PI / 2; // the two sides work a quarter turn apart
          for (const lx of [-0.074, 0, 0.074]) this.put(this.wheel, ...local(lx - 0.01, R, s * GAUGE), yaw, th + off, k);
          this.put(this.rod, ...local(-0.01 + Math.cos(th + off) * R * 0.55, R + Math.sin(th + off) * R * 0.55, s * (GAUGE + 0.013)), yaw, pitch, k);
        }
        if (eye.d < 34 && (t.breath -= dt * (0.4 + t.v)) < 0) {
          // One breath for every quarter turn of the wheels at low speed, a steady plume at high.
          t.breath = 0.075; const [px, , pz] = local(0.145, 0, 0);
          e.puff("plume", px, pz, { y: y + 0.24 - Math.max(-0.05, (ya + yb) / 2), k: 0.8 + 0.4 * Math.abs(Math.sin(th)), dir: [cs, -sn] });
          if (Math.random() < 0.10) e.puff("embers", px, pz, { y: 0.24, k: 0.4, n: 2 });
          if (t.v < 0.6) for (const s of [-1, 1]) { const [qx, , qz] = local(0.15, 0, s * 0.07); e.puff("steam", qx, qz, { y: 0.03, k: 0.8, n: 1, dir: [sn * s, cs * s] }); }
        }
        if (far < eye.d * 0.8 && eye.d < 15 && (t.chuff -= dt * t.v) < 0) { t.chuff = 0.42; e.sound("chuff", tile, 0.16); }
      }
    }
    for (const m of [this.wheel, this.rod, ...this.pool.values()]) if (m.count) m.instanceMatrix.needsUpdate = true;
  }
}
