// Living things: herds that graze and wander, schools of fish, whales that breathe and dive, and birds
// that fly the way their kind flies. All of it is decoration drawn from tiles the player already knows.
import * as THREE from "three";
import type { Ruleset, View } from "../types";
import { barred, FIXED, type Lane, lanes, part, SHAPES, space, swim } from "./crowd.ts";
import { FAUNA } from "./fauna.ts";
import { Builder, type Level } from "./kit.ts";
import type { BurstId } from "./fx.ts";
import type { MarkId, Stamp } from "./trail.ts";
import type { Grid } from "./hex.ts";
import { hash } from "./noise.ts";
import { critterMaterial } from "./shade.ts";
import type { PuffAt } from "./stage.ts";
import type { Terrain } from "./terrain.ts";

const TAU = Math.PI * 2, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** Where crabs scuttle: low sandy rocks that stand out of the shallows. Drawn by props.ts. */
export const SKERRY: [number, number, number][] = [[0.42, 0.16, 0.26], [-0.33, 0.37, 0.25], [-0.07, -0.43, 0.27]];
/** Who lives where: species in the herd, how many, how large, how fast they walk. How much room each needs is in crowd.ts. */
const HERDS: Record<string, { who: string[]; n: number; s: number; v: number; sea?: "school" | "whale" | "crab" }> = {
  cattle: { who: ["cow", "ox", "cow"], n: 5, s: 0.92, v: 0.15 }, sheep: { who: ["sheep", "sheep", "sheep", "ram"], n: 7, s: 0.85, v: 0.15 }, bison: { who: ["bison"], n: 5, s: 1.0, v: 0.16 },
  deer: { who: ["stag", "doe", "doe"], n: 5, s: 0.98, v: 0.2 }, horses: { who: ["bay", "dun", "black", "grey"], n: 5, s: 0.95, v: 0.22 }, ivory: { who: ["elephant"], n: 3, s: 0.92, v: 0.17 }, furs: { who: ["fox"], n: 4, s: 0.95, v: 0.26 },
  fish: { who: ["fish", "fish", "snapper"], n: 13, s: 1.05, v: 0.3, sea: "school" }, tuna: { who: ["tuna"], n: 7, s: 1.1, v: 0.42, sea: "school" }, whales: { who: ["whale"], n: 2, s: 0.92, v: 0.2, sea: "whale" }, crabs: { who: ["crab"], n: 6, s: 0.95, v: 0.12, sea: "crab" },
};
/** How a kind of animal is built and behaves: its hip height, how fast it runs, how quickly it turns, how far it sinks when it lies down (0: it never does), how easily it takes fright. */
interface Ways { hip: number; run: number; turn: number; lie: number; shy: number }
const WAYS: Record<string, Ways> = {
  cattle: { hip: 0.18, run: 0.4, turn: 1.1, lie: 0.115, shy: 0.1 }, sheep: { hip: 0.105, run: 0.42, turn: 1.9, lie: 0.062, shy: 0.6 }, bison: { hip: 0.175, run: 0.5, turn: 1.0, lie: 0.1, shy: 0.3 },
  deer: { hip: 0.205, run: 0.85, turn: 2.2, lie: 0.14, shy: 1 }, horses: { hip: 0.245, run: 0.85, turn: 1.6, lie: 0, shy: 0.7 }, ivory: { hip: 0.29, run: 0.36, turn: 0.65, lie: 0, shy: 0.1 }, furs: { hip: 0.112, run: 0.75, turn: 2.8, lie: 0.075, shy: 0.8 },
};
type Mood = "graze" | "stand" | "walk" | "lie" | "run";
interface Beast { kind: string; x: number; z: number; tx: number; tz: number; yaw: number; ph: number; pace: number; low: number; till: number; rest: boolean; s: number; hop: number; seed: number; spot: number; mood: Mood; v: number; turn: number; bend: number; look: number; gaze: number; down: number }
interface Herd { t: number; id: string; x: number; z: number; pen: boolean; m: Beast[]; lanes?: Lane[]; /** When the herd next moves on, until when it runs, and where on its round it is. */ next: number; dash: number; round: number; spin: number; manned: boolean }

type Style = "glide" | "soar" | "vee" | "flutter" | "dart" | "swarm" | "wade";
interface Kind { style: Style; n: [number, number]; h: [number, number]; v: number; beat: number; s: number; turn: number }
const BIRDS: Record<string, Kind> = {
  gull: { style: "glide", n: [2, 4], h: [0.8, 1.6], v: 1.25, beat: 9, s: 0.95, turn: 1.3 }, eagle: { style: "soar", n: [1, 1], h: [1.9, 2.8], v: 1.0, beat: 6, s: 1.05, turn: 0.6 },
  goose: { style: "vee", n: [5, 7], h: [2.0, 2.7], v: 1.6, beat: 8, s: 0.85, turn: 0.4 }, parrot: { style: "flutter", n: [2, 3], h: [0.75, 1.3], v: 1.35, beat: 15, s: 0.95, turn: 2.6 },
  swallow: { style: "dart", n: [3, 4], h: [0.35, 1.3], v: 2.1, beat: 17, s: 1.35, turn: 4.5 }, finch: { style: "swarm", n: [6, 9], h: [0.5, 1.4], v: 1.5, beat: 20, s: 1.45, turn: 3 },
  heron: { style: "wade", n: [1, 3], h: [0.6, 1.3], v: 0.95, beat: 5, s: 0.95, turn: 0.8 },
};
interface Bird { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; roll: number; ph: number; pace: number; fold: number; flap: number; ox: number; oy: number; oz: number; seed: number; s: number; dive: number }
interface Flock { kind: string; k: Kind; x: number; z: number; a: number; h: number; hx: number; hz: number; age: number; life: number; m: Bird[] }

export interface WildEnv { scene: THREE.Scene; grid: Grid; terrain: Terrain; rs: Ruleset; shadow: boolean; view(): View; near(x: number): number; seen(t: number): boolean; puff(id: BurstId, x: number, z: number, o?: PuffAt): void; tread(id: MarkId, x: number, z: number, yaw: number, s: Stamp): void }

export class Wild {
  private herds: Herd[] = [];
  private flocks: Flock[] = [];
  private mesh = new Map<string, THREE.InstancedMesh>();
  private geo = new Map<string, THREE.BufferGeometry>();
  private beast = critterMaterial("beast");
  private bird = critterMaterial("bird");
  private n = new Map<string, number>();
  private wait = 0;
  /** Tiles where people stand: the animals keep clear of them. */
  private manned = new Set<number>();
  constructor(private e: WildEnv) {}
  dispose() { for (const g of this.geo.values()) g.dispose(); for (const m of this.mesh.values()) m.dispose(); for (const k of [this.beast, this.bird]) { k.mat.dispose(); k.depth.dispose(); } }

  /** Herds follow what the map shows; those already grazing stay where they are. */
  sync(taken: (t: number) => boolean) {
    const v = this.e.view(), te = this.e.rs.src.terrain, g = this.e.grid, old = new Map(this.herds.map((h) => [h.t, h]));
    this.herds = []; this.manned = new Set(Object.values(v.units).map((u) => u.tile));
    v.tiles.forEach((row, t) => {
      const id = row && row[3] >= 0 ? te.resource[row[3]].id : "", k = HERDS[id];
      if (!row || !k || taken(t)) return;
      const pen = row[4] >= 0, was = old.get(t);
      if (was?.id === id) { was.pen = pen; if (this.manned.has(t) && !was.manned && Math.random() < WAYS[id]?.shy) was.dash = -1; was.manned = this.manned.has(t); this.herds.push(was); return; }
      const x = g.x(t), z = g.z(t), m = Array.from({ length: k.n }, (_, i): Beast => {
        const a = hash(t, i + 1) * TAU, r = 0.25 + hash(t, i + 40) * 0.42, spot = i % SKERRY.length;
        const calf = k.sea === "crab" ? 0.8 : id === "whales" ? (i ? 0.55 : 1) : i === k.n - 1 && k.n > 3 && !k.sea ? 0.68 : 0.9 + hash(t, i + 9) * 0.2;
        return { kind: k.who[Math.floor(hash(t, i + 77) * k.who.length)], x: x + Math.cos(a) * r, z: z + Math.sin(a) * r, tx: x, tz: z, yaw: hash(t, i + 5) * TAU, ph: hash(t, i) * TAU, pace: 0, low: 0, till: 0, rest: false, s: k.s * calf, hop: -1 - hash(t, i + 13) * 14, seed: hash(t, i + 21), spot, mood: hash(t, i + 60) < 0.6 ? "graze" : "stand", v: 0, turn: 0, bend: 0, look: 0, gaze: 0, down: 0 };
      });
      if (k.sea === "crab") for (const b of m) { const [sx, sz, r] = SKERRY[b.spot], a = b.ph + (m.indexOf(b) >= SKERRY.length ? Math.PI : 0); b.x = x + sx + Math.cos(a) * r * 0.5; b.z = z + sz + Math.sin(a) * r * 0.5; }
      if (!k.sea || k.sea === "crab") part(m, 30);
      this.herds.push({ t, id, x, z, pen, m, lanes: k.sea === "school" ? lanes(id) : undefined, next: 0, dash: 0, round: hash(t, 3) * TAU, spin: hash(t, 4) < 0.5 ? -1 : 1, manned: this.manned.has(t) });
    });
  }

  private put(kind: string, level: Level, feather: boolean, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, s: number, ph: number, pace: number, a: number, b: number, bend = 0, look = 0, down = 0, id = 0) {
    const key = `${kind}${level}`; let m = this.mesh.get(key);
    if (!m) {
      let g = this.geo.get(key);
      if (!g) { const q = new Builder(level); q.doll = true; FAUNA[kind](q); g = q.build(); g.setAttribute("pose", new THREE.InstancedBufferAttribute(new Float32Array(4 * 160), 4).setUsage(THREE.DynamicDrawUsage)); g.setAttribute("flex", new THREE.InstancedBufferAttribute(new Float32Array(4 * 160), 4).setUsage(THREE.DynamicDrawUsage)); this.geo.set(key, g); }
      const k = feather ? this.bird : this.beast; m = new THREE.InstancedMesh(g, k.mat, 160); m.customDepthMaterial = k.depth; m.castShadow = m.receiveShadow = this.e.shadow; m.frustumCulled = false; m.count = 0; this.mesh.set(key, m); this.e.scene.add(m);
    }
    const i = this.n.get(key) ?? 0; if (i >= 160) return;
    this.n.set(key, i + 1);
    this.eu.set(roll, yaw, pitch, "YZX");
    m.setMatrixAt(i, this.m4.compose(this.at.set(this.e.near(x), y, z), this.qt.setFromEuler(this.eu), this.sc.setScalar(s)));
    (m.geometry.attributes.pose as THREE.InstancedBufferAttribute).setXYZW(i, ph, pace, a, b);
    (m.geometry.attributes.flex as THREE.InstancedBufferAttribute).setXYZW(i, bend, look, down, id);
  }
  private m4 = new THREE.Matrix4(); private qt = new THREE.Quaternion(); private eu = new THREE.Euler(); private at = new THREE.Vector3(); private sc = new THREE.Vector3();

  tick(dt: number, now: number, cx: number, cz: number, d: number) {
    this.n.clear();
    const g = this.e.grid, R = d * 0.95 + 2, level: Level = d < 15 ? 2 : d < 26 ? 1 : 0;
    if (d < 40) for (const h of this.herds) if (Math.abs(h.z - cz) < R && Math.abs(g.dx(cx, h.x)) < R * 1.2) this.herd(h, dt, now, level);
    this.air(dt, now, cx, cz, d, level);
    for (const [key, m] of this.mesh) {
      m.count = this.n.get(key) ?? 0; m.visible = m.count > 0;
      if (m.count) { m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, m.count * 16); m.instanceMatrix.needsUpdate = true; for (const k of ["pose", "flex"]) { const p = m.geometry.attributes[k] as THREE.InstancedBufferAttribute; p.clearUpdateRanges(); p.addUpdateRange(0, m.count * 4); p.needsUpdate = true; } }
    }
  }

  // ---------- on the ground and in the water ----------
  private herd(h: Herd, dt: number, now: number, level: Level) {
    const k = HERDS[h.id];
    if (k.sea === "whale") return this.whales(h, dt, now, level);
    if (k.sea !== "school") part(h.m);
    h.m.forEach((b, i) => {
      if (k.sea === "school") {
        // A school turns as one: everybody keeps a lane round a middle that wanders, faster and slower but never into a neighbour.
        const u = now * k.v * 0.9 + h.t * 0.7 + 0.45 * Math.sin(now * 0.21 + h.t), l = h.lanes![i], [ox, oz, yaw] = swim({ r: l.r, lag: l.lag + 0.04 * Math.sin(now * 0.6 + b.seed * 9) }, u, h.t, !h.pen);
        const sp = Math.hypot(h.x + ox - b.x, h.z + oz - b.z) / Math.max(dt, 1e-3); b.x = h.x + ox; b.z = h.z + oz; b.yaw = yaw; b.ph += dt * (6 + Math.min(1, sp) * 18); b.hop += dt;
        const air = b.kind === "tuna" ? 0.85 : 0.6, H = b.kind === "tuna" ? 0.24 : 0.14; let y = -0.035 - b.seed * 0.035 + Math.sin(now * 1.3 + i) * 0.008, pitch = 0;
        if (b.hop > 0) { const q = b.hop / air; if (q < 1) { y = -0.03 + H * 4 * q * (1 - q); pitch = (1 - 2 * q) * 0.95; if (b.hop - dt <= 0) this.e.puff("splash", b.x, b.z, { k: 0.45, n: 7 }); } else { this.e.puff("splash", b.x, b.z, { k: 0.6, n: 10 }); b.hop = -rnd(4, 16); } }
        this.put(b.kind, level, false, b.x, y, b.z, b.yaw, pitch, 0, b.s, b.ph, 1, 0, 0); return;
      }
      if (k.sea === "crab") {
        const [sx, sz, r] = SKERRY[b.spot], ox = b.x, oz = b.z;
        if (now > b.till) { b.rest = Math.random() < 0.45; [b.tx, b.tz] = this.clear(h, b, () => { const a = Math.random() * TAU, q = Math.sqrt(Math.random()) * r * 0.68; return [h.x + sx + Math.cos(a) * q, h.z + sz + Math.sin(a) * q]; }); b.till = now + rnd(0.6, 2.6); }
        const dx = b.tx - b.x, dz = b.tz - b.z, far = Math.hypot(dx, dz);
        if (!b.rest && far > 0.012) { if (this.blocked(h, b, Math.atan2(-dz, dx))) { b.rest = true; b.till = now + rnd(0.3, 1.2); } else { b.x += (dx / far) * Math.min(k.v * dt, far); b.z += (dz / far) * Math.min(k.v * dt, far); } }
        const sp = Math.min(k.v, Math.hypot(b.x - ox, b.z - oz) / Math.max(dt, 1e-3));
        // Sideways, always sideways.
        if (sp > 0.02) { const dy = wrap(Math.atan2(-dz, dx) + Math.PI / 2 - b.yaw); b.yaw += dy * Math.min(1, dt * 6); } b.ph += dt * sp * 160; b.pace += ((sp > 0.02 ? 1 : 0) - b.pace) * Math.min(1, dt * 10);
        const q = Math.hypot(b.x - h.x - sx, b.z - h.z - sz) / (r * 1.15); this.put(b.kind, level, false, b.x, 0.005 + 0.036 * Math.sqrt(Math.max(0, 1 - q * q)), b.z, b.yaw, 0, 0, b.s, b.ph, b.pace, 0, 0); return;
      }
    });
    if (!k.sea) this.graze(h, dt, now, level);
  }
  /** Land animals. The herd decides together where to go; each one steers there by itself, giving way to the others, to trees, barns, people and the shore. */
  private graze(h: Herd, dt: number, now: number, level: Level) {
    const k = HERDS[h.id], w = WAYS[h.id], T = this.e.terrain, rad = h.pen ? (h.id === "deer" || h.id === "furs" || h.id === "ivory" ? 0.34 : 0.5) : 0.7, solid = FIXED.get(h.t) ?? [], step_ = Math.min(dt, 0.05);
    const wall = h.manned && !h.pen ? [...solid, [0, 0, 0.34] as [number, number, number]] : solid;
    /** Room for a gallop: a dry ring with nothing standing on it. */
    const open = () => { for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU, x = Math.cos(a) * 0.52, z = Math.sin(a) * 0.52; if (T.at(h.x + x, h.z + z) < 0.09 || wall.some(([u, v, r]) => Math.hypot(u - x, v - z) < r + 0.1)) return false; } return !h.pen; };
    if (h.dash < 0) { if (open()) h.dash = now + rnd(2.5, 4); else { h.dash = 0; h.next = 0; } } // startled
    if (now > h.next) {
      h.next = now + rnd(16, 34);
      if (w.run > 0.45 && Math.random() < 0.3 && open()) { h.dash = now + rnd(4, 7); h.spin = Math.random() < 0.5 ? -1 : 1; h.round = Math.atan2(h.m[0].z - h.z, h.m[0].x - h.x); }
      else { // fresh grass a little further on
        const a = Math.random() * TAU, q = rnd(0, 0.24) * (h.pen ? 0.5 : 1), cx = h.x + Math.cos(a) * q, cz = h.z + Math.sin(a) * q;
        for (const b of h.m) if (Math.random() < 0.75) { [b.tx, b.tz] = this.clear(h, b, () => { const c = Math.random() * TAU, r = Math.sqrt(Math.random()) * rad * 0.8; return [cx + Math.cos(c) * r, cz + Math.sin(c) * r]; }, wall); b.mood = b.mood === "lie" && Math.random() < 0.7 ? "lie" : "walk"; b.till = now + rnd(9, 14); b.hop = now + rnd(0, 3.5); }
      }
    }
    const dash = now < h.dash; if (dash) h.round += (h.spin * w.run * 0.9 * dt) / 0.52;
    for (const [i, b] of h.m.entries()) {
      const S = SHAPES[b.kind], half = S[2] * b.s;
      if (dash && b.mood !== "run") { b.mood = "run"; b.till = h.dash + rnd(0, 0.7); } else if (!dash && b.mood === "run" && now > b.till) { b.mood = "stand"; b.till = now + rnd(2, 5); }
      if (b.mood === "run" && dash) { const a = h.round - h.spin * i * (TAU / Math.max(6, h.m.length + 1)), r = 0.52 + 0.05 * Math.sin(i * 2.4); b.tx = h.x + Math.cos(a) * r; b.tz = h.z + Math.sin(a) * r; }
      if (now > b.till && b.mood !== "run") {
        const q = Math.random(), was = b.mood;
        if (q < 0.2 && was !== "walk") { const a = b.yaw + rnd(-0.7, 0.7), d = rnd(0.09, 0.16); b.tx = b.x + Math.cos(a) * d; b.tz = b.z - Math.sin(a) * d; b.mood = "walk"; b.till = now + 4; b.hop = 0; if (Math.hypot(b.tx - h.x, b.tz - h.z) > rad) b.mood = "graze"; }
        else if (q < 0.32 && w.lie && was !== "walk") { b.mood = "lie"; b.till = now + rnd(14, 30); }
        else if (q < 0.55) { b.mood = "stand"; b.till = now + rnd(2.5, 6); }
        else { b.mood = "graze"; b.till = now + rnd(5, 12); }
      }
      // Where it wants to go, and everything that pushes it aside.
      let wx = 0, wz = 0, want = 0; const dx = b.tx - b.x, dz = b.tz - b.z, far = Math.hypot(dx, dz) || 1e-6, up = b.down < 0.02;
      if (b.mood === "walk" && now > b.hop && up) { if (far < 0.035) { b.mood = Math.random() < 0.75 ? "graze" : "stand"; b.till = now + rnd(4, 11); } else { wx = dx / far; wz = dz / far; want = k.v * Math.min(1, 0.35 + far * 6) * (0.9 + 0.2 * b.seed); } }
      else if (b.mood === "run" && up) { wx = dx / far; wz = dz / far; want = w.run * (0.75 + 0.35 * Math.min(1, far * 2.5)) * (0.94 + 0.12 * b.seed); }
      const berth = want > k.v * 1.3 ? 0.13 : want ? 0.075 : 0.018; let px = 0, pz = 0;
      for (const o of h.m) if (o !== b) { const [gap, nx, nz] = space(b, o); if (gap < berth) { const f = Math.min(1.6, ((berth - gap) / berth) * 1.25); px += nx * f; pz += nz * f; } }
      for (const [x, z, r] of wall) { const ox = b.x - h.x - x, oz = b.z - h.z - z, q = Math.hypot(ox, oz) || 1e-3, gap = q - r - half - 0.03; if (gap < 0.11) { const f = Math.min(2, ((0.11 - gap) / 0.11) * 1.3), nx = ox / q, nz = oz / q, side = Math.sign(nx * wz - nz * wx) || 1; px += nx * f + (want ? nz * side * -f * 0.9 : 0); pz += nz * f + (want ? nx * side * f * 0.9 : 0); } }
      const cx = b.x - h.x, cz = b.z - h.z, out = Math.hypot(cx, cz); if (out > rad) { px -= (cx / out) * (out - rad) * 9; pz -= (cz / out) * (out - rad) * 9; }
      const c0 = Math.cos(b.yaw), s0 = -Math.sin(b.yaw); if (T.at(b.x + c0 * 0.2, b.z + s0 * 0.2) < 0.06) { px -= (cx / (out || 1)) * 1.6; pz -= (cz / (out || 1)) * 1.6; }
      const push = Math.hypot(px, pz); if (!want && push > 0.25 && up) { want = k.v * 0.7; b.mood = b.mood === "lie" ? "stand" : b.mood; } // somebody leans on it: it takes a step
      const vx = wx + px, vz = wz + pz, free = Math.hypot(vx, vz); let dy = 0;
      if (want && free > 0.05) { dy = wrap(Math.atan2(-vz, vx) - b.yaw); if (free < 0.45 && wx * px + wz * pz < 0) want *= 0.25; want *= Math.max(0.12, Math.cos(Math.min(1.5, Math.abs(dy)))); } else want = 0;
      // Heavy bodies start slowly, stop slowly and swing round on a curve.
      const fast = b.mood === "run" ? 1.5 : 1, spin = want ? Math.max(-w.turn * fast, Math.min(w.turn * fast, dy * 2.6)) : 0;
      b.turn += (spin - b.turn) * Math.min(1, dt * 5); b.v += Math.max(-0.7 * step_, Math.min((b.mood === "run" ? 0.75 : 0.28) * step_, want - b.v)); if (b.v < 0.002 && !want) b.v = 0;
      b.yaw += b.turn * step_; b.x += Math.cos(b.yaw) * b.v * step_; b.z -= Math.sin(b.yaw) * b.v * step_;
      // Feet cover exactly the ground the body does (the same sums as in limb, shade.ts), and step on the spot in a tight turn.
      const pacing = Math.max(b.v, Math.abs(b.turn) * 0.05 * b.s), gait = pacing < 0.004 ? 0 : pacing <= k.v * 1.25 ? Math.min(1, 0.45 + (0.55 * pacing) / k.v) : 1 + Math.min(1, (pacing - k.v * 1.25) / (w.run - k.v * 1.25));
      b.pace += (gait - b.pace) * Math.min(1, dt * 4.5);
      const go = Math.min(b.pace, 1), run = Math.max(0, Math.min(1, b.pace - 1)), hold = 0.64 - 0.34 * run, e = Math.min(1, go / 0.25), arc = Math.min((0.357 + 0.536 * run) * 0.5 * hold * Math.max(0.3, go) * e * e * (3 - 2 * e), w.hip * 0.62), was = b.ph;
      if (arc > 0.004) b.ph += Math.min(0.12, (pacing * step_) / (((2 * arc) / hold) * b.s)) * TAU;
      if (pacing > 0.01) for (const [at, side, ahead] of [[0, 1, -0.11], [0.25, 1, 0.13], [0.5, -1, -0.11], [0.75, -1, 0.13]]) if (Math.floor(was / TAU + at) !== Math.floor(b.ph / TAU + at)) { const c = Math.cos(b.yaw), s = Math.sin(b.yaw), x = (ahead + 0.08) * b.s, z = side * 0.034 * b.s; this.e.tread("hoof", b.x + x * c + z * s, b.z - x * s + z * c, b.yaw, { len: 0.024 * b.s, wid: 0.021 * b.s, life: 1 }); if (run > 0.6 && ahead < 0 && Math.random() < 0.35) this.e.puff("dust", b.x + x * c, b.z - x * s, { y: 0.01, k: 0.3, n: 1 }); }
      // Head down to eat, up and round to look; the neck goes first into every turn.
      const still = !want && b.v < 0.02, eat = b.mood === "graze" && Math.sin(now * 0.31 + b.seed * 40) > -0.6 ? 1 : 0; b.low += (eat * (still ? 1 : 0.8) * (1 - run) - b.low) * Math.min(1, dt * 1.5);
      if (Math.sin(now * (0.5 + 0.3 * b.seed) + b.seed * 50) > 0.985) b.gaze = rnd(-0.85, 0.85); const turnTo = still ? (b.mood === "stand" || b.mood === "lie" ? b.gaze : b.gaze * 0.35) : Math.max(-0.7, Math.min(0.7, dy * 0.7)); b.look += (turnTo - b.look) * Math.min(1, dt * 2.6);
      const curve = Math.max(-2.4, Math.min(2.4, b.turn / Math.max(0.16, b.v * 2))) * 0.85 + b.look * (still ? 0.35 : 0); b.bend += (curve - b.bend) * Math.min(1, dt * 4);
      const sink = b.mood === "lie" && still ? w.lie : 0; b.down += Math.max(-0.085 * step_, Math.min(0.055 * step_, sink - b.down));
      const q = 0.1 * b.s, c = Math.cos(b.yaw), s = Math.sin(b.yaw), pitch = Math.atan2(T.at(b.x + c * q, b.z - s * q) - T.at(b.x - c * q, b.z + s * q), 2 * q), lean = Math.max(-0.22, Math.min(0.22, b.turn * b.v * 0.28));
      this.put(b.kind, level, false, b.x, T.at(b.x, b.z) - 0.004, b.z, b.yaw, pitch * 0.8, lean, b.s, b.ph, b.pace, 0, b.low, b.bend, b.look, b.down, b.seed * 60);
    }
  }
  /** Of a few places to go, the one with the most room around it. */
  private clear(h: Herd, b: Beast, pick: () => [number, number], wall?: [number, number, number][]): [number, number] {
    let best = pick(), room = -1;
    for (let n = 0; n < 8; n++) { const p = n ? pick() : best; let q = wall?.some(([x, z, r]) => Math.hypot(p[0] - h.x - x, p[1] - h.z - z) < r + 0.14) || (wall && this.e.terrain.at(p[0], p[1]) < 0.09) ? 0 : barred(wall, b.x - h.x, b.z - h.z, p[0] - h.x, p[1] - h.z, 0.05) ? 0.05 : 9; for (const o of h.m) if (o !== b) q = Math.min(q, Math.hypot(p[0] - o.x, p[1] - o.z), Math.hypot(p[0] - o.tx, p[1] - o.tz)); if (q > room) { room = q; best = p; } }
    return best;
  }
  /** Whether somebody stands right in front on the way along `yaw`. */
  private blocked(h: Herd, b: Beast, yaw: number) { for (const o of h.m) if (o !== b) { const [gap, nx, nz] = space(b, o); if (gap < 0.03 && nx * Math.cos(yaw) - nz * Math.sin(yaw) < -0.35) return true; } return false; }
  private whales(h: Herd, dt: number, now: number, level: Level) {
    h.m.forEach((b, i) => {
      // Swim deep, rise, blow twice, arch the back and lift the flukes. Now and then the big one leaps.
      const P = 15, t = (now + h.t * 1.7 + i * 1.3) % P, turn = Math.floor((now + h.t * 1.7 + i * 1.3) / P), leap = !i && turn % 3 === 2, u = now * 0.17 + h.t - i * 2.3, r = 0.34, was = b.till; b.till = t;
      b.x = h.x + Math.cos(u) * r; b.z = h.z + Math.sin(u) * r; b.yaw = Math.atan2(-Math.cos(u), -Math.sin(u)); b.ph += dt * 2.1;
      const E = (a: number, z: number) => { const q = Math.max(0, Math.min(1, (t - a) / (z - a))); return q * q * (3 - 2 * q); };
      let y = -0.42 + 0.36 * E(0, 2.6) - 0.5 * E(9.4, 11.2), pitch = 0.32 * (E(0.2, 1.4) - E(1.4, 3)) - 0.85 * (E(8.6, 9.7) - E(10.6, 12)), roll = Math.sin(now * 0.5 + i) * 0.05;
      const at = (k: number) => was < k && t >= k, nose = (q: number): [number, number] => [b.x + Math.cos(b.yaw) * q * b.s, b.z - Math.sin(b.yaw) * q * b.s];
      if (leap && t > 4.4 && t < 6.4) { const q = (t - 4.4) / 2; y = -0.1 - 0.25 * Math.sin(Math.min(1, q * 4) * Math.PI) * (q < 0.25 ? 1 : 0) + Math.max(0, Math.sin((q - 0.2) * 1.25 * Math.PI)) * 0.42; pitch = 1.05 * Math.cos(Math.min(1, q * 1.08) * Math.PI * 0.95); roll = q * 1.3; }
      if (leap && at(4.8)) this.e.puff("splash", b.x, b.z, { k: 1.4, n: 30 });
      if (leap && at(6.3)) for (let k = 0; k < 4; k++) this.e.puff("splash", b.x + rnd(-0.25, 0.25), b.z + rnd(-0.2, 0.2), { k: 1.7, n: 22, delay: k * 0.04 });
      const [bx, bz] = nose(0.3);
      for (const k of leap ? [2.8] : [2.8, 5.6]) for (let j = 0; j < 5; j++) if (at(k + j * 0.09)) { this.e.puff("splash", bx, bz, { y: 0.07, k: 0.42, n: 9 }); this.e.puff("powder", bx, bz, { y: 0.14 + j * 0.05, k: 0.5, n: 3, dir: [0, 0] }); }
      if (at(9.6)) this.e.puff("splash", ...nose(-0.4), { k: 0.8, n: 14 });
      if (y > -0.16 && y < 0.1 && Math.random() < dt * 9) { const [wx, wz] = nose(rnd(-0.5, 0.35)); this.e.puff("wake", wx, wz, { k: 0.8, n: 1, y: 0.012 }); }
      if (y > -0.41) this.put(b.kind, level, false, b.x, y, b.z, b.yaw, pitch, roll, b.s, b.ph, 1, 0, 0);
    });
  }

  // ---------- in the air ----------
  /** Which birds suit the land around a point. Only ground the player knows is looked at. */
  private suited(x: number, z: number): string | null {
    const g = this.e.grid; if (z < 0 || z > g.H - 2) return null;
    const t = g.pick(((x % g.W) + g.W) % g.W, z), row = this.e.view().tiles[t], te = this.e.rs.src.terrain;
    if (!row || !this.e.seen(t)) return null;
    const T = te.terrain[row[0]], f = row[2] >= 0 ? te.feature[row[2]].id : "", q = Math.random();
    if (T.water) return T.deep ? (q < 0.25 ? "gull" : null) : "gull";
    if (f === "jungle") return "parrot";
    if (f === "marsh" || f === "floodplain" || f === "oasis") return "heron";
    if (row[1] === 2) return "eagle";
    if (T.id === "snow" || T.id === "tundra") return q < 0.5 ? "goose" : "eagle";
    if (f === "forest") return q < 0.6 ? "finch" : "eagle";
    if (T.id === "desert") return q < 0.4 ? "eagle" : null;
    return q < 0.34 ? "swallow" : q < 0.62 ? "finch" : q < 0.84 ? "goose" : "eagle";
  }
  private hatch(kind: string, x: number, z: number, cx: number, cz: number): Flock {
    const k = BIRDS[kind], n = Math.round(rnd(k.n[0], k.n[1])), a = k.style === "vee" ? Math.atan2(cz - z, cx - x) + rnd(-0.4, 0.4) : Math.random() * TAU, h = rnd(k.h[0], k.h[1]), y = this.e.terrain.rest(x, z) + h;
    return { kind, k, x, z, a, h, hx: x, hz: z, age: 0, life: k.style === "vee" ? 60 : rnd(26, 60), m: Array.from({ length: n }, (_, i): Bird => {
      const row = Math.ceil(i / 2), side = i % 2 ? 1 : -1, wide = { glide: 1.5, soar: 0.9, flutter: 0.4, dart: 0.9, swarm: 0.42, wade: 0.7, vee: 0 }[k.style];
      const o = k.style === "vee" ? [-row * 0.27 - rnd(0, 0.05), rnd(-0.03, 0.03), side * row * 0.25] : [rnd(-1, 1) * wide, rnd(-0.5, 0.5) * wide * 0.45, rnd(-1, 1) * wide];
      return { x: x + o[0], y: y + o[1], z: z + o[2], vx: Math.cos(a) * k.v, vy: 0, vz: Math.sin(a) * k.v, yaw: -a, roll: 0, ph: Math.random() * TAU, pace: 1, fold: 0, flap: Math.random() * 3, ox: o[0], oy: o[1], oz: o[2], seed: Math.random(), s: k.s * rnd(0.88, 1.1), dive: -rnd(4, 20) };
    }) };
  }
  private air(dt: number, now: number, cx: number, cz: number, d: number, level: Level) {
    const g = this.e.grid, R = Math.max(9, d * 0.85);
    this.flocks = this.flocks.filter((f) => f.age < f.life && Math.hypot(g.dx(cx, f.x), f.z - cz) < R * 1.7 + 4);
    const show = d > 7.5 && d < 38;
    if ((this.wait -= dt) < 0 && show && this.flocks.length < (d < 16 ? 1 : 2)) {
      // A flock now and then, with empty sky between them.
      this.wait = rnd(9, 22);
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * TAU, r = R * rnd(0.55, 1.15), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r * 0.85, kind = this.suited(x, z);
        if (kind && this.flocks.filter((f) => f.kind === kind).length < (kind === "goose" ? 1 : 2)) { this.flocks.push(this.hatch(kind, x, z, cx, cz)); break; }
      }
    }
    for (const f of this.flocks) this.fly(f, dt, now, show, level, Math.min(1, d / 11));
  }
  private fly(f: Flock, dt: number, now: number, show: boolean, level: Level, low: number) {
    const k = f.k, T = this.e.terrain, home = Math.hypot(f.x - f.hx, f.z - f.hz); f.age += dt;
    // The flock's own path: each kind has its manner.
    const wob = Math.sin(now * 0.7 + f.life) * 0.6 + Math.sin(now * 1.9 + f.life * 3) * 0.4;
    if (k.style === "soar") f.a += dt * 0.55; else if (k.style === "glide" || k.style === "wade") f.a += dt * (0.42 + wob * 0.35); else if (k.style === "vee") f.a += dt * wob * 0.05;
    else { f.a += dt * wob * k.turn * 0.55; if (home > 3.2) f.a += wrap(Math.atan2(f.hz - f.z, f.hx - f.x) - f.a) * dt * 0.9; }
    const v = k.v * (k.style === "dart" || k.style === "swarm" || k.style === "flutter" ? 0.72 : k.style === "vee" ? 1 : 0.6);
    f.x += Math.cos(f.a) * v * dt; f.z += Math.sin(f.a) * v * dt;
    const c = Math.cos(f.a), s = Math.sin(f.a), leaving = Math.max(0, f.age - f.life + 6);
    const base = T.rest(f.x, f.z);
    f.m.forEach((b, i) => {
      let ox = b.ox, oz = b.oz, oy = b.oy;
      const w = now * (0.5 + b.seed * 0.4) + b.seed * 30;
      if (k.style === "vee") { ox = b.ox * c - b.oz * s; oz = b.ox * s + b.oz * c; oy += Math.sin(now * 0.9 + i) * 0.03; }
      else if (k.style === "glide" || k.style === "soar" || k.style === "wade") { const r = 0.7 + b.seed * 0.9; ox = Math.cos(w * 1.3) * r; oz = Math.sin(w * 1.3) * r; oy += Math.sin(w * 0.9) * 0.25; }
      else { const q = k.style === "dart" ? 1.5 : 0.7; ox += Math.sin(w * 3.1) * 0.5 * q; oz += Math.cos(w * 2.7 + 1) * 0.5 * q; oy += Math.sin(w * 3.7) * (k.style === "dart" ? 0.4 : 0.14); }
      // A gull folds its wings and falls on a fish.
      b.dive += dt; let plunge = 0;
      if (k.style === "glide") { if (b.dive > 0 && b.dive < 1.6) plunge = Math.sin((b.dive / 1.6) * Math.PI); if (b.dive > 1.6) b.dive = -rnd(7, 24); if (b.dive > 0.8 && b.dive - dt <= 0.8) { if (T.at(b.x, b.z) < 0) this.e.puff("splash", b.x, b.z, { k: 0.5, n: 8 }); } }
      const tx = f.x + ox, tz = f.z + oz, ty = Math.max(T.rest(b.x, b.z) + 0.16, base + (f.h * low + oy) * (1 - plunge * 0.93) + 0.05) + leaving * 0.6;
      const ax = (tx - b.x) * 1.6, az = (tz - b.z) * 1.6, sp = Math.hypot(ax, az) || 1, want = Math.min(k.v * 1.5, Math.max(k.v * 0.7, sp)), dir = Math.atan2(az, ax), cur = Math.atan2(b.vz, b.vx), da = wrap(dir - cur), rate = Math.sign(da) * Math.min(Math.abs(da) * 2.5, k.turn * (plunge ? 1.5 : 1)), na = cur + rate * dt, now2 = Math.hypot(b.vx, b.vz), nv = now2 + (want - now2) * Math.min(1, dt * 2);
      b.vx = Math.cos(na) * nv; b.vz = Math.sin(na) * nv; b.vy += ((ty - b.y) * 2.4 - b.vy) * Math.min(1, dt * 3.5);
      b.x += b.vx * dt; b.z += b.vz * dt; b.y += b.vy * dt; b.yaw = -na; b.roll += (rate * 0.42 - b.roll) * Math.min(1, dt * 4);
      // Beat, then rest on the wing; climbing always takes work.
      b.flap -= dt; const G = { glide: [0.9, 3.6], soar: [0.7, 8], vee: [6, 0.5], flutter: [2, 0.12], dart: [0.45, 0.55], swarm: [0.35, 0.22], wade: [2.4, 1.6] }[k.style];
      if (b.flap < -G[1]) b.flap = G[0] * rnd(0.7, 1.3);
      const work = (b.flap > 0 || b.vy > 0.3) && !plunge ? 1 : 0; b.pace += (work - b.pace) * Math.min(1, dt * 7); b.ph += dt * k.beat * (0.75 + 0.25 * b.pace);
      const fold = plunge > 0.1 && b.vy < 0 ? 0.75 : (k.style === "swarm" || k.style === "dart") && !work ? 0.6 : 0; b.fold += (fold - b.fold) * Math.min(1, dt * 9);
      const born = Math.min(1, f.age * 1.5, (f.life - f.age) * 1.5);
      if (show && born > 0) this.put(f.kind, level, true, b.x, b.y, b.z, b.yaw, Math.max(-1.1, Math.min(0.7, Math.atan2(b.vy, nv))), b.roll, b.s * Math.max(0.01, born), b.ph, Math.max(0.05, b.pace), 0, b.fold);
    });
  }
}
