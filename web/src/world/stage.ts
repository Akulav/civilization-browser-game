// The actors on the map: how companies march, ride, sail and fly, and how they fight.
// A figure is an anchor travelling along a smooth road; everyone in it is steered on their own
// toward a place in the formation, and their stride follows the ground they really cover.
import * as THREE from "three";
import { BRIDGE, type GameEvent, type Ruleset, type UnitV, type View } from "../types";
import { BODIES, propMaterial, uniforms, unitMaterial, type Act } from "./shade.ts";
import { type Actor, Builder, type Level } from "./kit.ts";
import type { Figures } from "./figures.ts";
import type { BurstId } from "./fx.ts";
import type { Grid } from "./hex.ts";
import { berths } from "./crowd.ts";
import { hash } from "./noise.ts";
import type { MarkId, Stamp } from "./trail.ts";
import type { Terrain } from "./terrain.ts";
import type { Fx } from "./world.ts";

type P = [number, number];
export interface PuffAt { y?: number; k?: number; delay?: number; dir?: [number, number]; colors?: number[]; n?: number }
/** What the stage needs from the world around it. */
export interface Env {
  scene: THREE.Scene; grid: Grid; terrain: Terrain; figures: Figures; rs: Ruleset; shadow: boolean; reduced: boolean;
  view(): View; eye(): { x: number; z: number; d: number }; near(x: number): number; seen(t: number): boolean; color(p: number): number; wintry(): boolean;
  puff(id: BurstId, x: number, z: number, o?: PuffAt): void; sound(kind: Fx, tile: number | undefined, gain: number): void; jolt(tile: number | undefined, k: number): void;
  float(text: string, color: string, tile: number, t0: number, big?: boolean): void;
  /** Where feet stand: the ground, or the bridge over it. */ floor(x: number, z: number): number;
  /** Files people in where only a deck carries them. */ lane(x: number, z: number): [number, number];
  /** Leaves a mark if anyone is close enough to see it; how deep and how long depends on the ground. */ tread(id: MarkId, x: number, z: number, yaw: number, s: Stamp): void;
}
type Ride = "foot" | "horse" | "wheel" | "ship" | "air";
/** Top speed over open ground, seconds to reach it, and how fast each can turn (radians a second). */
const PACE: Record<Ride, { v: number; ramp: number; turn: number }> = { foot: { v: 1.25, ramp: 0.4, turn: 6 }, horse: { v: 2.3, ramp: 0.55, turn: 5 }, wheel: { v: 1.15, ramp: 0.6, turn: 2.8 }, ship: { v: 1.5, ramp: 1.1, turn: 1.9 }, air: { v: 3.9, ramp: 0.7, turn: 2.6 } };
const K = 1.12, TAU = Math.PI * 2, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** Curves through every point, measured, so distance along it is distance walked. */
class Road {
  private p: P[] = [];
  private at: number[] = [0];
  readonly len: number;
  constructor(pts: P[]) {
    const n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const b = pts[i], c = pts[i + 1], a = pts[i - 1] ?? [2 * b[0] - c[0], 2 * b[1] - c[1]], d = pts[i + 2] ?? [2 * c[0] - b[0], 2 * c[1] - b[1]];
      for (let k = i ? 1 : 0; k <= 12; k++) { const t = k / 12, f = (q: 0 | 1) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t); this.p.push([f(0), f(1)]); }
    }
    if (!this.p.length) this.p.push(pts[0], pts[0]);
    for (let i = 1; i < this.p.length; i++) this.at.push(this.at[i - 1] + Math.hypot(this.p[i][0] - this.p[i - 1][0], this.p[i][1] - this.p[i - 1][1]));
    this.len = this.at[this.at.length - 1];
  }
  point(s: number): P {
    const l = this.at; s = Math.max(0, Math.min(this.len, s));
    let a = 0, b = l.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; l[m] <= s ? (a = m) : (b = m); }
    const u = (s - l[a]) / (l[b] - l[a] || 1), p = this.p[a], q = this.p[b];
    return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
  }
  heading(s: number): number { const a = this.point(s - 0.06), b = this.point(s + 0.2); return Math.atan2(-(b[1] - a[1]), b[0] - a[0]); }
}
interface Leg { pts: P[]; t0: number; v: number; road?: Road; s0?: number; T?: number; charge?: boolean; pass?: (u: number) => void; done?: () => void }
interface Soul { hx: number; hz: number; kind: 0 | 1 | 2; x: number; z: number; vx: number; vz: number; yaw: number; ph: number; pace: number; fell: number; strikes: { t0: number; dur: number; kind?: number }[]; quick: number; hurt: number; hop: number; rise: number; goal: { x: number; z: number; till: number } | null }
export interface Fig {
  mesh: THREE.Mesh; act: Act; v: UnitV; key: string; ride: Ride; style: number; main: boolean;
  x: number; z: number; y: number; yaw: number; /** Which way the ranks are drawn up, and whether the rear rank now leads. */ form: number; flip: 1 | -1; home: P; legs: Leg[]; busy: number; face: { yaw: number; till: number } | null;
  souls: Soul[]; dist: number; roll: number; pitch: number; hit: number; strike: { t0: number; dur: number } | null; air: boolean; sea: boolean; hidden: boolean;
  /** Whether a land unit is on the water right now, which decides between boots and a boat. */ wet?: boolean;
  dieAt: number; rut: number; slain: boolean; wrecked: boolean; clash: [number, number]; step: number; orbit: number;
}
type Missile = "arrow" | "ball" | "rock" | "tracer" | "bomb";
interface Shot { kind: Missile; a: [number, number, number]; b: [number, number, number]; arc: number; t0: number; t1: number; stick: number; trail: number; land?: () => void }
interface Caravan { f: Fig; road: Road; key: string; /** How far along the road, which way, and how long it still loads. */ s: number; back: boolean; rest: number }

const SLOTS: P[] = [[0, 0], [-0.46, 0.3], [0.46, 0.3], [0, 0.55], [-0.46, -0.34], [0.46, -0.34]];

export class Stage {
  readonly figs = new Map<number, Fig>();
  private carts = new Map<number, Caravan>();
  private cues: { t: number; f: () => void }[] = [];
  private shots: Shot[] = [];
  private pool: Record<Missile, THREE.InstancedMesh>;
  private mat = propMaterial({ fog: false });
  private lamp = new THREE.PointLight(0xffc06a, 0, 7, 1.6);
  private now = 0;
  level: Level = 0;

  constructor(private e: Env) {
    const make = (f: (b: Builder) => void, n: number, mat: THREE.Material = this.mat) => { const b = new Builder(1); f(b); const m = new THREE.InstancedMesh(b.build(), mat, n); m.count = 0; m.frustumCulled = false; m.castShadow = e.shadow && mat === this.mat; e.scene.add(m); return m; };
    const glow = new THREE.MeshBasicMaterial({ color: 0xffd58a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    this.pool = {
      arrow: make((b) => { b.bone(0xc9a878, [-0.13, 0, 0], [0.1, 0, 0], 0.0052, {}, "cyl"); b.bone(0x59636a, [0.09, 0, 0], [0.135, 0, 0], 0.0115, {}, "crystal"); for (let k = 0; k < 3; k++) b.put("box", 0xfaf4e6, { x: -0.105, y: 0, sx: 0.05, sy: 0.02, sz: 0.003, rx: k * 2.094 }); }, 260),
      ball: make((b) => b.put("ball", 0x26272a, { y: -0.032, s: 0.064, ao: 1 }), 40),
      rock: make((b) => { b.put("rock", 0x8a8074, { y: -0.06, s: 0.13 }); b.put("ball", 0xff8a2c, { y: -0.055, s: 0.1, glow: 1.3, ao: 1 }); }, 20),
      tracer: make((b) => b.put("ball", 0xffffff, { x: 0, y: -0.006, sx: 0.3, sy: 0.012, sz: 0.012 }), 160, glow),
      bomb: make((b) => { b.bone(0x3a3f35, [-0.04, 0, 0], [0.045, 0, 0], 0.02, {}, "limb"); b.put("box", 0x8a8f7a, { x: -0.055, y: -0.02, sx: 0.03, sy: 0.04, sz: 0.004 }); }, 20),
    };
    this.lamp.position.y = 1; e.scene.add(this.lamp);
  }
  dispose() {
    for (const f of this.figs.values()) this.free(f);
    for (const c of this.carts.values()) this.free(c.f);
    for (const m of Object.values(this.pool)) { m.dispose(); (m.material as THREE.Material).dispose(); }
    this.mat.dispose();
  }
  private free(f: Fig) { this.e.scene.remove(f.mesh); (f.mesh.material as THREE.Material).dispose(); f.mesh.customDepthMaterial?.dispose(); }
  private cue(t: number, f: () => void) { this.cues.push({ t, f }); }
  private tileOf = (x: number, z: number) => { const g = this.e.grid; return g.pick(((x % g.W) + g.W) % g.W, z); };

  // ---------- who is on stage ----------
  private make(u: UnitV, tile: number, now: number): Fig {
    const { mat, depth, act } = unitMaterial(), mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat), g = this.e.grid;
    mesh.castShadow = mesh.receiveShadow = this.e.shadow; mesh.customDepthMaterial = depth; mesh.scale.setScalar(K);
    this.e.scene.add(mesh);
    const cls = this.e.rs.src.units.class.find((c) => c.id === this.e.figures.def(u.kind)?.class);
    return { mesh, act, v: u, key: "", ride: "foot", style: 4, main: false, x: g.x(tile), z: g.z(tile), y: 0, yaw: hash(u.id, 3) * 1.2 - 0.6, form: 0, flip: 1, home: [g.x(tile), g.z(tile)], legs: [], busy: now, face: null, souls: [], dist: 0, roll: 0, pitch: 0, hit: 0, strike: null, air: cls?.domain === "air", sea: cls?.domain === "sea", hidden: false, dieAt: Infinity, rut: 0, slain: false, wrecked: false, clash: [0, 0], step: 0, orbit: hash(u.id, 5) * 6 };
  }
  /** Fits a figure with the right model; people already standing keep their places. */
  dress(f: Fig) {
    const u = f.v, afloat = f.wet ?? u.embarked, men = Math.min(9, 4 + u.formation * 2), c = this.e.color(u.owner), key = `${u.kind}|${u.owner}|${men}|${afloat}|${c}|${this.level}`;
    if (key === f.key) return;
    f.key = key;
    const geo = this.e.figures.geometry(u.kind, c, men, afloat, this.level), cast = geo.userData.actors as Actor[];
    f.mesh.geometry = geo; f.main = geo.userData.main; f.style = geo.userData.style; f.act.uStyle.value = f.style > 3 ? 0 : f.style;
    f.ride = f.air ? "air" : f.sea || afloat ? "ship" : f.main ? "wheel" : cast.some((a) => a.kind === 2) ? "horse" : "foot";
    f.act.uPivot.value = f.air ? 0.62 : 0; f.act.uFloat.value = f.ride === "ship" ? 1 : 0;
    if (!f.souls.length) f.form = f.yaw;
    const c0 = Math.cos(f.form), s0 = Math.sin(f.form);
    f.souls = cast.slice(1, BODIES).map((a, i) => {
      const old = f.souls[i], hx = a.x * K, hz = a.z * K;
      if (old && old.kind === a.kind) { old.hx = hx; old.hz = hz; return old; }
      return { hx, hz, kind: a.kind, x: f.x + (hx * c0 + hz * s0) * f.flip, z: f.z + (hz * c0 - hx * s0) * f.flip, vx: 0, vz: 0, yaw: f.yaw, ph: Math.random() * TAU, pace: 0, fell: Infinity, strikes: [], quick: rnd(0.9, 1.12), hurt: 0, hop: 0, rise: 0, goal: null };
    });
    cast.forEach((a, i) => { if (i < BODIES) f.act.uHome.value[i].set(i ? a.x : 0, a.kind, i ? a.z : 0, (u.id * 3.7) % 50); });
  }
  private strength(f: Fig) { const n = f.souls.length; return n ? Math.max(1, Math.ceil(n * Math.min(1, f.v.hp / 100 + 0.12))) : 0; }
  /** Losses fall during the fight that caused them, not all at once afterwards. */
  private muster(f: Fig, snap: boolean) {
    if (f.main) return;
    const want = this.strength(f), now = this.now, [c0, c1] = f.clash;
    f.souls.forEach((s, i) => {
      if (i >= want && s.fell === Infinity) s.fell = snap ? -99 : c1 > now ? rnd(Math.max(now, c0), c1) : now + Math.random() * 0.5;
      else if (i < want && s.fell < Infinity) { s.fell = Infinity; s.x = f.x - Math.cos(f.yaw) * 0.5 + s.hz * 0.3; s.z = f.z + Math.sin(f.yaw) * 0.5; }
    });
  }
  relevel(l: Level) { this.level = l; for (const f of this.figs.values()) this.dress(f); }

  // ---------- what happened ----------
  sync(events: GameEvent[], snap: boolean, now: number, rank: (u: UnitV) => number) {
    const v = this.e.view(), g = this.e.grid, cities = new Set(Object.values(v.cities).map((c) => c.tile));
    this.now = now;
    for (const u of Object.values(v.units)) if (!this.figs.has(u.id)) {
      const mv = events.find((e) => e.kind === "move" && e.data?.unit === u.id), path = mv?.data?.path as number[] | undefined, f = this.make(u, path?.[0] ?? u.tile, now);
      this.figs.set(u.id, f); this.dress(f);
    }
    if (!snap) for (const e of events) {
      if (e.kind === "move" && e.data?.unit !== undefined) {
        const f = this.figs.get(e.data.unit), path: number[] = e.data.path ?? [e.tile, e.to].filter((t) => t !== undefined);
        if (f && path.length > 1) this.march(f, path.slice(1), now);
      } else if (e.kind === "combat") this.fight(e, now);
    }
    // Whoever is gone leaves the stage once their scene is over.
    for (const [id, f] of this.figs) if (!v.units[id] && f.dieAt === Infinity) { if (snap) this.drop(id); else f.dieAt = Math.max(now, f.busy - 0.5); }
    const byTile = new Map<number, UnitV[]>();
    for (const u of Object.values(v.units)) { const l = byTile.get(u.tile); l ? l.push(u) : byTile.set(u.tile, [u]); }
    for (const [tile, list] of byTile) {
      list.sort((a, b) => rank(a) - rank(b) || a.id - b.id);
      list.forEach((u, i) => {
        const f = this.figs.get(u.id)!, s = SLOTS[i % SLOTS.length], x = g.x(tile) + s[0], z = g.z(tile) + s[1], go = f.legs.findLast((l) => !l.charge);
        f.v = u; f.hidden = cities.has(tile); f.home = f.sea || u.embarked || f.air ? [x, z] : this.e.lane(x, z);
        this.dress(f); this.muster(f, snap);
        if (go && !go.road) go.pts[go.pts.length - 1] = [x, z];
        if (snap) { f.legs = []; f.x = x; f.z = z; f.busy = now; f.clash = [0, 0]; this.settle(f); }
      });
    }
  }
  /** Boats are for water and boots for land: whoever crosses the shore changes there, not at the end of the journey. */
  private shore(f: Fig) {
    if (f.air || f.sea) return;
    const row = this.e.view().tiles[this.tileOf(f.x, f.z)]; if (!row) return;
    const wet = this.e.rs.src.terrain.terrain[row[0]].water && ((row[10] ?? 0) & 7) !== BRIDGE;
    if (f.wet === wet) return;
    const first = f.wet === undefined; f.wet = wet; this.dress(f);
    if (!first) { this.settle(f); for (let i = 0; i < 3; i++) this.e.puff("splash", f.x + rnd(-0.15, 0.15), f.z + rnd(-0.15, 0.15), { n: 5, k: 0.5, y: 0.02 }); }
  }
  /** Everyone straight to their places. */
  private settle(f: Fig) { const c = Math.cos(f.form) * f.flip, s = Math.sin(f.form) * f.flip; for (const m of f.souls) { m.x = f.x + m.hx * c + m.hz * s; m.z = f.z + m.hz * c - m.hx * s; m.vx = m.vz = 0; m.yaw = f.yaw; m.strikes = []; m.goal = null; } }
  /** Hurry when a scene is off screen or much is waiting. */
  private haste(f: Fig, now: number) { const e = this.e.eye(), off = Math.hypot(this.e.grid.dx(e.x, f.x), f.z - e.z) > e.d * 1.5 + 4; return (off ? 2.5 : 1) * (1 + Math.max(0, f.busy - now - 2) / 4); }
  private march(f: Fig, tiles: number[], now: number) {
    const g = this.e.grid, pts = tiles.map((t): P => [g.x(t), g.z(t)]), p = PACE[f.ride], far = pts.length * 1.73, v = p.v * this.haste(f, now) * Math.min(1.7, Math.max(1, far / 5.5)), t0 = Math.max(now, f.busy);
    f.legs.push({ pts, t0, v });
    f.busy = t0 + far / v + p.ramp;
    this.e.sound(f.ride === "ship" ? "sail" : f.ride === "horse" ? "gallop" : "move", tiles[tiles.length - 1], 0.5);
  }
  private drop(id: number) { const f = this.figs.get(id)!; this.free(f); this.figs.delete(id); }

  // ---------- battle ----------
  private flash(x: number, y: number, z: number, k: number, color = 0xffc06a) { k *= 0.16; this.lamp.position.set(this.e.near(x), y + 0.45, z); this.lamp.color.setHex(color); this.lamp.intensity = Math.max(this.lamp.intensity, k); }
  private shoot(kind: Missile, a: [number, number, number], b: [number, number, number], arc: number, t0: number, v: number, land?: () => void) {
    const t1 = t0 + Math.hypot(b[0] - a[0], b[2] - a[2]) / v + 0.05;
    this.shots.push({ kind, a, b, arc, t0, t1, stick: kind === "arrow" ? rnd(1.2, 2.4) : 0, trail: 0, land });
    return t1;
  }
  /** Something heavy lands. */
  private burst(x: number, z: number, k: number) {
    const e = this.e, wet = e.terrain.at(x, z) < 0, y = e.terrain.rest(x, z);
    if (wet) { e.puff("splash", x, z, { k: 1.4 * k }); e.puff("splash", x, z, { k: 0.8 * k, delay: 0.08 }); }
    else { e.puff("blast", x, z, { k }); e.puff("debris", x, z, { k: 1.1 * k }); e.puff("dust", x, z, { k: 1.8 * k, n: 14 }); e.puff("smoke", x, z, { k, delay: 0.05 }); e.puff("embers", x, z, { k: 0.8 * k, n: 12 }); e.tread("crater", x, z, Math.random() * 6, { len: 0.27 * k, wid: 0.27 * k, life: 1 }); }
    this.flash(x, y + 0.5, z, 26 * k); e.jolt(this.tileOf(x, z), 0.42 * k);
  }
  /** Knocks people back from a blow. */
  private shove(f: Fig | undefined, dx: number, dz: number, k: number, x?: number, z?: number) {
    if (!f) return;
    f.hit = Math.max(f.hit, Math.min(1, k));
    for (const s of f.souls) { const near = x === undefined ? 1 : Math.max(0, 1 - Math.hypot(s.x - x, s.z - z!) / 0.6), q = k * near * rnd(0.6, 1.3); s.vx += dx * q * 1.7 + rnd(-0.3, 0.3) * q; s.vz += dz * q * 1.7 + rnd(-0.3, 0.3) * q; s.hurt = Math.max(s.hurt, Math.min(1, q * 1.5)); if (x !== undefined && q > 0.45) { s.rise = Math.max(s.rise, q * rnd(1.0, 1.7)); s.vx += (s.x - x) * q * 3; s.vz += (s.z - z!) * q * 3; } }
    if (f.main) f.roll += (Math.random() < 0.5 ? -1 : 1) * 0.16 * k;
  }
  /** Workers put their backs into it: a few swings each, dust under every blow. */
  toil(tile: number | undefined, now: number) {
    if (tile === undefined || !this.e.seen(tile)) return;
    for (const f of this.figs.values()) {
      const cls = this.e.figures.def(f.v.kind)?.class;
      if (f.v.tile !== tile || (cls !== "builder" && cls !== "engineer")) continue;
      const t0 = Math.max(now, f.busy) + 0.1;
      f.souls.forEach((s, i) => { for (let k = 0; k < 5; k++) { const t = t0 + i * 0.27 + k * 0.62; s.strikes.push({ t0: t, dur: 0.56 }); this.cue(t + 0.3, () => { const x = s.x + Math.cos(s.yaw) * 0.13, z = s.z - Math.sin(s.yaw) * 0.13; this.e.puff(this.e.wintry() ? "snowstep" : "dust", x, z, { k: 0.5, n: 3 }); this.e.puff("debris", x, z, { k: 0.3, n: 2 }); if (k % 2 === 0) this.e.sound("found", tile, 0.25); }); } });
      f.busy = t0 + 3.3;
    }
  }
  private fight(ev: GameEvent, now: number) {
    const e = this.e, g = e.grid, T = e.terrain, a = ev.data?.unit !== undefined ? this.figs.get(ev.data.unit) : undefined, b = ev.data?.victim !== undefined ? this.figs.get(ev.data.victim) : undefined, from = ev.tile, to = ev.to, dealt = ev.data?.dealt ?? 0, taken = ev.data?.taken ?? 0, onCity = !!ev.data?.city;
    let t0 = Math.max(now, a?.busy ?? 0, b?.busy ?? 0), end = t0 + 1;
    if (a) a.slain = true; if (b) b.slain = true; // if they vanish now, it was in battle
    if (from === undefined || to === undefined || !(e.seen(from) || e.seen(to))) { if (a) a.busy = end; if (b) b.busy = end; return; }
    // Everything in one unwrapped frame around the attacker.
    const ax = a ? a.x : g.x(from), az = a ? a.home[1] : g.z(from), dx = g.dx(ax, b ? b.home[0] : g.x(to)), dz = (b ? b.home[1] : g.z(to)) - az, len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len, bx = ax + dx, bz = az + dz, yaw = Math.atan2(-uz, ux);
    const def = a ? e.figures.def(a.v.kind) : undefined, era = a ? (def?.era ?? 0) : (e.view().players[ev.actor ?? -1]?.era ?? 1), ranged = !!ev.data?.ranged, bang = era >= 3 || a?.style === 3;
    const hurt = (t: number) => {
      e.float(`−${dealt}`, "#ff5a3c", to, t, true);
      if (taken > 0) e.float(`−${taken}`, "#ffc08a", from, t + 0.35);
    };
    const swing = (s: Soul, t: number, dur: number) => s.strikes.push({ t0: t, dur, kind: Math.floor(Math.random() * 3) }), face = (f: Fig | undefined, y: number) => { if (f) f.face = { yaw: y, till: end + 0.3 }; };
    const ground = (x: number, z: number) => T.rest(x, z);

    if (a?.air) {
      // A pass over the target: guns or bombs away, then a wide turn for home.
      const side = Math.random() < 0.5 ? 1 : -1, R: P = [-uz * side, ux * side], pts: P[] = [[bx - ux * 0.4, bz - uz * 0.4], [bx + ux * 1.1, bz + uz * 1.1], [bx + ux * 1.4 + R[0] * 1.3, bz + uz * 1.4 + R[1] * 1.3], [ax + dx * 0.4 + R[0] * 1.6, az + dz * 0.4 + R[1] * 1.6], [a.home[0], a.home[1]]];
      const v = PACE.air.v, over = t0 + len / v + 0.2, bomber = def?.class === "bomber";
      a.legs.push({ pts, t0, v, charge: true }); end = t0 + (2 * len + 5.4) / v + 0.5;
      if (bomber) for (let i = 0; i < 5; i++) this.cue(over - 0.5 + i * 0.11, () => { const x = a.x, z = a.z, tx = bx + ux * (i - 2) * 0.22 + rnd(-0.1, 0.1), tz = bz + uz * (i - 2) * 0.22 + rnd(-0.1, 0.1); this.shoot("bomb", [x, a.y + 0.6, z], [tx, ground(tx, tz), tz], 0, this.now, 3.3, () => { this.burst(tx, tz, 1.1); this.shove(b, ux, uz, 0.9, tx, tz); if (i === 1) e.sound("boom", to, 1); }); });
      else for (let i = 0; i < 16; i++) this.cue(over - 0.62 + i * 0.045, () => { const w = (i % 2 ? 1 : -1) * 0.2, x = a.x + uz * w, z = a.z - ux * w, tx = bx + ux * (i / 16 - 0.6) * 0.9 + rnd(-0.2, 0.2), tz = bz + uz * (i / 16 - 0.6) * 0.9 + rnd(-0.2, 0.2); this.shoot("tracer", [x, a.y + 0.66, z], [tx, ground(tx, tz) + 0.05, tz], 0, this.now, 9, () => { e.puff("dust", tx, tz, { k: 0.8, n: 3 }); this.shove(b, ux, uz, 0.25, tx, tz); }); if (i % 3 === 0) { this.flash(x, a.y + 0.6, z, 5); if (i % 6 === 0) e.sound("volley", to, 0.6); } });
      hurt(over + 0.35); this.cue(over, () => { if (b) face(b, yaw + Math.PI); });
      a.busy = end; if (b) { b.busy = over + 1; b.clash = [over, over + 0.8]; }
      return;
    }
    if (ranged && def?.look !== "naphtha") {
      const ship = a?.ride === "ship", stone = def?.class === "siege" && !bang, turn = ship ? yaw + (wrap(yaw + Math.PI / 2 - (a?.yaw ?? 0)) > Math.PI / 2 || wrap(yaw + Math.PI / 2 - (a?.yaw ?? 0)) < -Math.PI / 2 ? -Math.PI / 2 : Math.PI / 2) : yaw, aim = ship ? 0.9 : 0.35;
      face(a, turn); if (b) face(b, yaw + Math.PI);
      if (stone && a) { // the arm winds back, then the frame bucks
        a.strike = { t0: t0 + aim, dur: 1.5 }; const go = t0 + aim + 0.72, tx = bx + rnd(-0.12, 0.12), tz = bz + rnd(-0.12, 0.12);
        this.cue(go, () => { a.pitch -= 0.12; e.puff("dust", a.x, a.z, { k: 1.3, n: 8 }); e.sound("ranged", from, 1); });
        end = this.shoot("rock", [ax + ux * 0.1, ground(ax, az) + 0.45, az + uz * 0.1], [tx, ground(tx, tz) + (onCity ? 0.2 : 0), tz], 1.35, go, 2.3, () => { this.burst(tx, tz, 1); this.shove(b, ux, uz, 1, tx, tz); e.sound("boom", to, 0.9); });
        hurt(end); end += 0.9;
      } else if (bang && (!a || a.main || ship)) {
        // Guns: a ripple of flashes down the side, or single great shots.
        const n = ship ? (era >= 4 ? 5 : 7) : a ? 3 : 5, gap = ship ? 0.13 : 0.42, sx = Math.cos(turn), sz = -Math.sin(turn); let last = 0;
        for (let i = 0; i < n; i++) {
          const t = t0 + aim + 0.35 + i * gap + rnd(0, 0.05), off = ship ? (i / (n - 1) - 0.5) * 0.6 : a ? 0 : (i / (n - 1) - 0.5) * 0.7, ox = ax + (ship ? sx * off : -uz * off) + ux * (ship ? 0.16 : 0.42), oz = az + (ship ? sz * off : ux * off) + uz * (ship ? 0.16 : 0.42), oy = ground(ox, oz) + (ship ? 0.12 : a ? 0.22 : 0.4), tx = bx + rnd(-0.28, 0.28), tz = bz + rnd(-0.28, 0.28);
          if (a && !ship) this.cue(t - 0.45, () => { a.strike = { t0: this.now, dur: 0.9 }; });
          this.cue(t, () => { e.puff("muzzle", ox, oz, { dir: [ux, uz], y: oy - ground(ox, oz), k: 1.2 }); e.puff("powder", ox, oz, { dir: [ux, uz], y: oy - ground(ox, oz), k: 1.25, n: 14 }); this.flash(ox, oy + 0.1, oz, 17); if (a) { ship ? (a.roll += 0.035) : (a.pitch += 0.05); } if (!ship || i % 2 === 0) e.sound("boom", from, ship ? 0.7 : 0.9); e.jolt(from, 0.16); });
          last = this.shoot("ball", [ox, oy, oz], [tx, ground(tx, tz) + 0.05, tz], era >= 4 ? 0.12 : 0.4, t, 5.2, () => { this.burst(tx, tz, ship ? 0.75 : 0.95); this.shove(b, ux, uz, 0.8, tx, tz); });
          if (!i) hurt(last);
        }
        end = last + 0.8;
      } else {
        // Bows and muskets: every man looses for himself, in volleys.
        const men = a ? a.souls.filter((s) => s.fell === Infinity) : Array.from({ length: 10 }, (_, i): Soul => ({ hx: 0, hz: 0, kind: 1, x: ax + ux * 0.4 - uz * (i / 9 - 0.5) * 0.8, z: az + uz * 0.4 + ux * (i / 9 - 0.5) * 0.8, vx: 0, vz: 0, yaw, ph: 0, pace: 0, fell: Infinity, strikes: [], quick: 1, hurt: 0, hop: 0, rise: 0, goal: null }));
        const rounds = 3, dur = bang ? 0.85 : 1.0; let last = 0;
        for (let r = 0; r < rounds; r++) men.forEach((s, i) => {
          const t = t0 + aim + r * (dur + 0.12) + (bang ? i * 0.045 : rnd(0, 0.22)), go = t + dur * 0.53;
          swing(s, t, dur);
          const arrows = bang ? 1 : a && s.kind === 1 ? 2 : 2, foe = b?.souls.length ? b.souls[(i + r * 3) % b.souls.length] : null;
          for (let q = 0; q < arrows; q++) this.cue(go + q * 0.03, () => {
            const x = s.x, z = s.z, h = ground(x, z) + (a ? (s.kind === 2 ? 0.6 : 0.25) : 0.55), stray = bang ? 0.1 : 0.17, tx = (foe && b!.dieAt === Infinity ? foe.x : bx) + rnd(-stray, stray), tz = (foe && b!.dieAt === Infinity ? foe.z : bz) + rnd(-stray, stray);
            if (bang) { const mx = x + ux * 0.27, mz = z + uz * 0.27; e.puff("muzzle", mx, mz, { dir: [ux, uz], y: 0.27, k: 0.55, n: 6 }); e.puff("powder", mx, mz, { dir: [ux, uz], y: 0.27, k: 0.7, n: 6 }); if (i % 2 === 0) this.flash(mx, h, mz, 7); if (i === 0) e.sound("volley", from, 0.9); }
            else if (i === 0 && !q) e.sound("ranged", from, 0.9);
            this.shoot(bang ? "tracer" : "arrow", [x, h, z], [tx, ground(tx, tz) + (foe && bang ? 0.15 : 0.03), tz], bang ? 0 : 0.35 + len * 0.16 + rnd(0, 0.15), this.now, bang ? 11 : 3.6, () => { e.puff(e.wintry() ? "snowstep" : "dust", tx, tz, { k: 0.6, n: 2 }); this.shove(b, ux, uz, 0.32, tx, tz); if (bang && Math.random() < 0.4) e.puff("clash", tx, tz, { y: 0.15, k: 0.5, n: 5 }); });
          });
          last = Math.max(last, go + len / (bang ? 11 : 3.6));
        });
        hurt(t0 + aim + dur + len / 3.6); end = last + 0.45;
      }
      if (a) { a.busy = end; a.face = { yaw: turn, till: end + 0.3 }; if (taken > 0) a.clash = [t0 + 0.6, end]; }
      if (b) { b.busy = end; b.clash = [t0 + aim + 0.9, end - 0.1]; b.face = { yaw: yaw + Math.PI, till: end + 0.3 }; }
      if (onCity) this.cue(end - 0.8, () => { e.puff("debris", bx - ux * 0.4, bz - uz * 0.4, { y: 0.25, k: 1.4 }); e.puff("smoke", bx, bz, { y: 0.25, k: 1.4 }); });
      return;
    }
    // Men with guns give a volley before the bayonets, and get one back.
    const salvo = (f: Fig | undefined, foe: Fig | undefined, qx: number, qz: number, tx: number, tz: number, at: number) => {
      if (!f || f.style !== 3 || f.ride !== "foot" || f.main) return 0;
      f.souls.filter((s) => s.fell === Infinity).forEach((s, i) => {
        const t = at + i * 0.06, go = t + 0.45; swing(s, t, 0.85);
        this.cue(go, () => {
          const x = s.x + qx * 0.27, z = s.z + qz * 0.27, h = ground(x, z), mark = foe?.souls.length ? foe.souls[i % foe.souls.length] : null, px = (mark?.x ?? tx) + rnd(-0.1, 0.1), pz = (mark?.z ?? tz) + rnd(-0.1, 0.1);
          e.puff("muzzle", x, z, { dir: [qx, qz], y: 0.27, k: 0.55, n: 6 }); e.puff("powder", x, z, { dir: [qx, qz], y: 0.27, k: 0.85, n: 8 }); if (i % 2 === 0) this.flash(x, h + 0.25, z, 7); if (!i) e.sound("volley", from, 0.9);
          this.shoot("tracer", [x, h + 0.25, z], [px, ground(px, pz) + 0.15, pz], 0, this.now, 11, () => { e.puff(e.wintry() ? "snowstep" : "dust", px, pz, { k: 0.6, n: 2 }); this.shove(foe, qx, qz, 0.35, px, pz); });
        });
      });
      return 1.15;
    };
    { const shot = salvo(a, b, ux, uz, bx, bz, t0 + 0.3), back = shot && !onCity ? salvo(b, a, -ux, -uz, ax, az, t0 + 0.75) : 0; if (shot) { face(a, yaw); face(b, yaw + Math.PI); if (a) a.face!.till = t0 + 9; if (b) b.face!.till = t0 + 9; t0 += Math.max(shot, back + 0.3); } }
    // Hand to hand: a charge, a crash, blows traded man to man, and back into line.
    const gap = onCity ? 0.98 : a?.ride === "ship" || b?.ride === "ship" ? 0.62 : a?.main ? 0.62 : a?.ride === "horse" ? 0.4 : 0.36, run = Math.max(0.05, len - gap), v = a ? { foot: 1.9, horse: 3.1, wheel: 1.7, ship: 2.1, air: 4 }[a.ride] : 2, meet = t0 + 0.22 + run / v + PACE[a?.ride ?? "foot"].ramp * 0.6, dur = 2.1;
    end = meet + dur;
    face(a, yaw); face(b, yaw + Math.PI);
    if (a) a.legs.push({ pts: [[bx - ux * gap, bz - uz * gap]], t0: t0 + 0.22, v, charge: true });
    const mx = bx - ux * gap * 0.5, mz = bz - uz * gap * 0.5, steel = (k: number) => { const x = mx - uz * rnd(-0.4, 0.4), z = mz + ux * rnd(-0.4, 0.4); e.puff("clash", x, z, { y: 0.24, k }); };
    this.cue(meet - 0.35, () => { for (let i = 0; i < 4; i++) e.puff(e.wintry() ? "snowstep" : "dust", mx - ux * 0.3 + rnd(-0.3, 0.3), mz - uz * 0.3 + rnd(-0.3, 0.3), { k: 1.2 }); });
    this.cue(meet, () => { e.sound("melee", to, 1); e.jolt(to, a?.ride === "horse" ? 0.4 : 0.28); for (let i = 0; i < 4; i++) steel(0.55); for (let i = 0; i < 6; i++) e.puff(e.wintry() ? "snowstep" : "dust", mx - uz * rnd(-0.45, 0.45), mz + ux * rnd(-0.45, 0.45), { k: 1.6 }); this.flash(mx, ground(mx, mz) + 0.4, mz, 8, 0xffe6b0); this.shove(b, ux, uz, a?.ride === "horse" ? 1 : 0.6); if (onCity) e.puff("debris", bx - ux * 0.7, bz - uz * 0.7, { y: 0.2, k: 1.2 }); });
    // Pair everybody off; whoever is left over presses in where there is room.
    const A = a && !a.main ? a.souls.filter((s) => s.fell === Infinity) : [], B = b && !b.main ? b.souls.filter((s) => s.fell === Infinity) : [], side = (s: Soul, f: Fig, y: number) => { const c = Math.cos(y), q = Math.sin(y); void f; return s.hz * c - s.hx * q * 0; };
    A.sort((p, q) => side(p, a!, 0) - side(q, a!, 0)); B.sort((p, q) => side(q, b!, 0) - side(p, b!, 0));
    const wide = Math.max(A.length, B.length, 1), reach = a?.ride === "horse" || b?.ride === "horse" ? 0.3 : 0.2, line = (l: Soul[], sgn: number) => l.forEach((s, i) => { const w = ((i + 0.5) / l.length - 0.5) * Math.min(1.05, wide * 0.2), deep = (i % 2) * 0.1; const go = (t: number) => { s.goal = { x: mx - uz * w + rnd(-0.03, 0.03) - ux * sgn * (reach * 0.5 + deep), z: mz + ux * w + rnd(-0.03, 0.03) - uz * sgn * (reach * 0.5 + deep), till: t }; }; this.cue(meet - (sgn > 0 ? 0.25 : 0.45), () => go(end)); this.cue(meet + 0.75, () => go(end)); this.cue(meet + 1.4, () => go(end)); });
    line(A, 1); line(B, -1);
    for (const [l, f, late] of [[A, a, 0], [B, b, 0.25]] as const) l.forEach((s) => { let t = meet - 0.28 + late * Math.random(); while (t < end - 0.45) { const d = rnd(0.55, 0.75), hit = t + d * 0.47; swing(s, t, d); if (f && f.style <= 1) this.cue(hit, () => { if (s.fell < this.now) return; const q = f === a ? 1 : -1; if (Math.random() < 0.75) e.puff("clash", s.x + ux * q * 0.16, s.z + uz * q * 0.16, { y: 0.24, k: 0.55, n: 8 }); if (Math.random() < 0.3) e.puff("dust", s.x, s.z, { k: 0.8, n: 3 }); }); t += d + rnd(0.02, 0.22); } });
    for (const t of [0.6, 1.2]) this.cue(meet + t, () => { e.sound("melee", to, 0.6); this.shove(b, ux, uz, 0.3); this.shove(a, -ux, -uz, 0.2); });
    if (a?.main || b?.main || onCity || a?.ride === "ship") for (let i = 0; i < 5; i++) this.cue(meet + 0.15 + i * 0.33, () => {
      const gun = era >= 3 && !!a?.main;
      if (gun) { const x = a!.x + ux * 0.4, z = a!.z + uz * 0.4; a!.strike = { t0: this.now - 0.4, dur: 0.8 }; e.puff("muzzle", x, z, { dir: [ux, uz], y: 0.24 }); e.puff("powder", x, z, { dir: [ux, uz], y: 0.24 }); this.burst(bx + rnd(-0.2, 0.2), bz + rnd(-0.2, 0.2), 0.7); e.sound("boom", to, 0.8); }
      else { steel(0.8); e.puff("debris", mx, mz, { y: 0.15, k: 0.7 }); }
      this.shove(b, ux, uz, 0.5);
    });
    hurt(meet + 0.5);
    if (a) { a.busy = end; a.clash = [meet + 0.2, end - 0.2]; a.face!.till = end; } if (b) { b.busy = end; b.clash = [meet + 0.1, end - 0.2]; b.face!.till = end + 0.4; }
  }

  // ---------- each frame ----------
  /** Slow frames are played in several short steps, so steering never overshoots. */
  tick(dt: number, now: number) { const n = Math.max(1, Math.min(12, Math.ceil(dt / 0.034))); for (let i = 1; i <= n; i++) this.step(dt / n, now - (dt * (n - i)) / n); this.fly(); this.hulls(); }
  /** How long and wide a boat is where it meets the water, from its model. */
  private beam(geo: THREE.BufferGeometry): [number, number] {
    if (geo.userData.beam) return geo.userData.beam;
    const p = geo.attributes.position, a = geo.attributes.aux; let x = 0, z = 0;
    for (let i = 0; i < p.count; i++) if (a.getZ(i) < 0.002 && a.getW(i) < 0.002) { const y = p.getY(i); if (y > -0.01 && y < 0.05) { x = Math.max(x, Math.abs(p.getX(i))); z = Math.max(z, Math.abs(p.getZ(i))); } }
    const beam: [number, number] = [x * 0.97, z * 0.97]; geo.userData.beam = beam; return beam;
  }
  /** Tells the sea where the boats are, nearest first, so that it stays out of them. */
  private hulls() {
    const e = this.e, eye = e.eye(), reach = eye.d * 1.1 + 3, H = uniforms.uHull.value, B = uniforms.uBeam.value, g = e.grid, all: { d: number; x: number; z: number; yaw: number; a: number; b: number }[] = [];
    if (eye.d < 40) {
      const add = (x: number, z: number, yaw: number, a: number, b: number) => { const d = Math.hypot(g.dx(eye.x, x), z - eye.z); if (d < reach) all.push({ d, x, z, yaw, a, b }); };
      const fig = (f: Fig) => { if (f.ride !== "ship" || !f.mesh.visible) return; const [a, b] = this.beam(f.mesh.geometry), k = f.mesh.scale.x; add(f.x, f.z, f.yaw, a * k, b * k); };
      for (const f of this.figs.values()) fig(f); for (const c of this.carts.values()) fig(c.f);
      for (const [x, z, yaw, s] of this.moored) add(x, z, yaw, 0.17 * s, 0.062 * s);
      all.sort((p, q) => p.d - q.d);
    }
    const n = Math.min(H.length, all.length); for (let i = n; i < H.length; i++) H[i].set(0, -999, 1, 0);
    for (let i = 0; i < n; i++) { const o = all[i]; H[i].set(o.x, o.z, Math.cos(o.yaw), Math.sin(o.yaw)); B[i].set(Math.max(0.01, o.a), Math.max(0.01, o.b)); }
  }
  private moored: [number, number, number, number][] = [];
  /** Fishing boats at work, which lie where works.ts puts them. */
  private moor(v: View) {
    const te = this.e.rs.src.terrain, g = this.e.grid, id = te.improvement.findIndex((i) => i.id === "fishing_boats"); this.moored = [];
    v.tiles.forEach((row, t) => { if (row && row[4] === id) for (const [q, d, s] of berths(te.resource[row[3]]?.id === "crabs")) this.moored.push([g.x(t) + Math.cos(q) * d, g.z(t) + Math.sin(q) * d, Math.atan2(-Math.cos(q), -Math.sin(q)), s]); });
  }
  private step(dt: number, now: number) {
    this.now = now;
    if (this.cues.length) { const due = this.cues.filter((c) => c.t <= now).sort((a, b) => a.t - b.t); if (due.length) { this.cues = this.cues.filter((c) => c.t > now); due.forEach((c) => c.f()); } }
    this.lamp.intensity *= Math.exp(-dt * 13); if (this.lamp.intensity < 0.05) this.lamp.intensity = 0;
    for (const [id, f] of this.figs) if (!this.advance(f, dt)) this.drop(id);
    this.caravans(dt);
  }
  private advance(f: Fig, dt: number): boolean {
    const now = this.now, e = this.e, p = PACE[f.ride]; let moved = 0, want = f.face && now < f.face.till ? f.face.yaw : null;
    if (f.face && now >= f.face.till) f.face = null;
    const l = f.legs[0], x0 = f.x, z0 = f.z;
    if (l && now >= l.t0) {
      if (!l.road) {
        // Unwrap the way across the seam, starting from where they really are.
        const pts: P[] = [[f.x, f.z]]; for (const q of l.pts) { const a = pts[pts.length - 1], x = a[0] + e.grid.dx(a[0], q[0]); if (Math.hypot(x - a[0], q[1] - a[1]) > 0.02) pts.push([x, q[1]]); }
        l.road = new Road(pts); l.s0 = now; l.T = l.road.len / l.v + Math.min(p.ramp, l.road.len / l.v);
      }
      const L = l.road.len, T = l.T!, r = Math.max(1e-3, Math.min(p.ramp, L / l.v)), t = Math.min(T, now - l.s0!), s = t < r ? (l.v * t * t) / (2 * r) : t < T - r ? l.v * (t - r / 2) : L - (l.v * (T - t) ** 2) / (2 * r);
      [f.x, f.z] = l.road.point(s);
      if (L > 0.12) want = l.charge && !f.air && T - t < 0.3 ? want : l.road.heading(Math.min(L - 0.05, s));
      if (now - l.s0! >= T) { l.done?.(); f.legs.shift(); }
    } else if (!l && now >= f.busy && f.dieAt === Infinity) {
      const dx = e.grid.dx(f.x, f.home[0]), dz = f.home[1] - f.z, d = Math.hypot(dx, dz);
      if (f.air) { // nobody parks in mid-air: circle over the tile
        const R = 0.42, a = Math.atan2(-dz, -dx) + dt * 1.5, q = d + (R - d) * Math.min(1, dt * 1.6), cx = f.x + dx, cz = f.z + dz;
        f.x = cx + Math.cos(a) * q; f.z = cz + Math.sin(a) * q; want = Math.atan2(-Math.cos(a), -Math.sin(a));
      } else if (d > 0.03) f.legs.push({ pts: [[f.x + dx, f.z + dz]], t0: now, v: Math.min(p.v, 0.5 + d * 0.8) });
    }
    moved = Math.hypot(f.x - x0, f.z - z0);
    if (moved > 0 || f.wet === undefined) this.shore(f);
    // Turning: a hull leans into it, a wing banks hard.
    let turn = 0;
    if (want !== null) { const d = wrap(want - f.yaw); turn = Math.sign(d) * Math.min(Math.abs(d), p.turn * dt * Math.min(1, 0.25 + Math.abs(d) * 1.6)); f.yaw += turn; }
    const rate = dt > 0 ? turn / dt : 0, speed = dt > 0 ? moved / dt : 0; f.dist += moved;
    this.pose(f, dt, speed, rate);
    if (f.dieAt < Infinity && now > f.dieAt) return this.exit(f, dt);
    f.mesh.visible = !f.hidden || f.legs.length > 0 || now < f.busy;
    return true;
  }
  /** The last scene: soldiers fall one by one, ships go down, machines burn; travellers simply leave. */
  private exit(f: Fig, dt: number): boolean {
    const e = this.e, u = this.now - f.dieAt, tile = this.tileOf(f.x, f.z), W = f.act.uWhere.value[0];
    void dt;
    if (!f.slain) { f.mesh.scale.setScalar(K * Math.max(0.01, 1 - u / 0.6)); return u < 0.6; }
    if (!f.wrecked) {
      f.wrecked = true; e.sound("death", tile, 0.7);
      for (const s of f.souls) if (s.fell === Infinity) s.fell = this.now + Math.random() * 0.7;
      if (f.main) { e.sound("boom", tile, 0.8); this.burst(f.x, f.z, f.ride === "wheel" ? 1.1 : 1.2); for (let i = 0; i < 6; i++) this.cue(this.now + 0.25 + i * 0.35, () => { e.puff("smoke", f.x, f.z, { y: 0.15, k: 1.2, n: 7 }); e.puff(f.ride === "ship" ? "wake" : "embers", f.x + rnd(-0.25, 0.25), f.z + rnd(-0.2, 0.2), { n: 10 }); }); }
    }
    if (f.ride === "ship") { const q = Math.min(1, u / 3.4); f.roll = q * q * 0.9; f.pitch = q * 0.45; W.y -= (q * q * 0.75) / K; return u < 3.5; }
    if (f.air) { W.y -= (u * u * 0.6) / K; f.pitch = -Math.min(0.9, u); f.roll = u * 2.6; if (Math.random() < 0.4) e.puff("smoke", f.x, f.z, { y: 0.6 - u * u * 0.5, n: 2, k: 0.8 }); if (u > 1.05 && u - dt <= 1.05) this.burst(f.x, f.z, 1.2); return u < 1.1; }
    if (f.main) W.y -= Math.max(0, u - 1.6) * 0.25;
    return u < 3.6;
  }
  /** Places everyone and tells the graphics card. */
  private pose(f: Fig, dt: number, speed: number, rate: number) {
    const e = this.e, now = this.now, T = e.terrain, ship = f.ride === "ship", c = Math.cos(f.yaw), s = Math.sin(f.yaw), W = f.act.uWhere.value, D = f.act.uDo.value, H = f.act.uHome.value;
    f.y = ship ? 0 : f.air ? T.rest(f.x, f.z) : e.floor(f.x, f.z);
    if (f.hit > 0) f.hit = Math.max(0, f.hit - dt * 4.5);
    f.act.uHit.value = f.hit;
    if (f.main || ship || f.air) {
      let pitch = 0, roll = 0;
      if (ship) { pitch = Math.sin(now * 1.1 + f.v.id) * 0.028 + Math.min(0.09, speed * 0.05); roll = Math.sin(now * 0.83 + f.v.id * 2) * 0.045 + rate * 0.13; }
      else if (f.air) { roll = -rate * 0.42; pitch = Math.sin(now * 1.3 + f.v.id) * 0.02; }
      else { const q = 0.2, h = e.floor; pitch = Math.atan2(h(f.x + c * q, f.z - s * q) - h(f.x - c * q, f.z + s * q), 2 * q); roll = Math.atan2(h(f.x + s * 0.12, f.z + c * 0.12) - h(f.x - s * 0.12, f.z - c * 0.12), 0.24); pitch += Math.sin(f.dist * 31) * 0.012 * Math.min(1, speed); }
      const k = Math.min(1, dt * (ship ? 2.4 : 7)); if (f.dieAt > now) { f.roll += (roll - f.roll) * k; f.pitch += (pitch - f.pitch) * k; }
      if (f.strike && now > f.strike.t0 + f.strike.dur) f.strike = null;
      W[0].set(0, (f.y + (ship ? Math.sin(now * 1.4 + f.v.id) * 0.004 : f.air ? Math.sin(now * 1.7 + f.v.id) * 0.03 : 0)) / K, 0, f.yaw);
      D[0].set(f.dist * (ship ? 5.5 : 6.6), Math.min(1, speed * 1.2), f.strike && now > f.strike.t0 ? (now - f.strike.t0) / f.strike.dur : 0, 0); H[0].x = f.pitch; H[0].z = f.roll;
    }
    f.mesh.position.set(e.near(f.x), 0, f.z);
    const walkers = !f.souls.length ? 0 : 1;
    // Men about-face where they stand; only on the march do the ranks wheel, and never through each other.
    if (f.main || ship) { f.form = f.yaw; f.flip = 1; }
    else if (speed > 0.15) { let d = wrap(f.yaw - f.form); if (Math.abs(d) > 1.75) { f.form = wrap(f.form + Math.PI); f.flip = f.flip > 0 ? -1 : 1; d = wrap(f.yaw - f.form); } f.form += Math.sign(d) * Math.min(Math.abs(d), dt * 2.2); }
    const fc = Math.cos(f.form) * f.flip, fs = Math.sin(f.form) * f.flip;
    f.souls.forEach((m, i) => {
      if (i + 1 >= BODIES) return;
      const dead = now >= m.fell, w = W[i + 1], d = D[i + 1];
      if (dead && now - m.fell > 4) { w.set(0, -60, 0, 0); return; }
      const horse = m.kind === 2, g = m.goal && now < m.goal.till ? m.goal : null; if (m.goal && !g) m.goal = null;
      let sp = Math.hypot(m.vx, m.vz);
      if (m.kind === 0) { [m.x, m.z] = ship ? [f.x + m.hx * fc + m.hz * fs, f.z + m.hz * fc - m.hx * fs] : e.lane(f.x + m.hx * fc + m.hz * fs, f.z + m.hz * fc - m.hx * fs); m.yaw = f.yaw; }
      else {
        // Steer: head for the place in line, a little ahead of it when the company is moving.
        const lead = speed * 0.16 * m.quick, [tx, tz] = e.lane(g ? g.x : f.x + lead * c + m.hx * fc + m.hz * fs, g ? g.z : f.z - lead * s + m.hz * fc - m.hx * fs), dx = tx - m.x, dz = tz - m.z, far = Math.hypot(dx, dz), top = dead ? 0 : Math.max(horse ? 1.3 : 0.75, speed * 1.55, far * 1.6) * m.quick, go = far < 0.012 ? 0 : Math.min(top, far * 5.5), q = 1 - Math.exp(-dt * (dead ? 5 : horse ? 6 : 9));
        if (far > 4) { m.x = tx; m.z = tz; m.vx = m.vz = 0; }
        m.vx += ((far ? (dx / far) * go : 0) - m.vx) * q; m.vz += ((far ? (dz / far) * go : 0) - m.vz) * q; m.x += m.vx * dt; m.z += m.vz * dt;
        sp = Math.hypot(m.vx, m.vz);
        const fighting = m.strikes.length > 0 && now > m.strikes[0].t0 - 0.1, aim = dead ? m.yaw : sp > 0.22 && !fighting ? Math.atan2(-m.vz, m.vx) : f.yaw + (fighting ? 0 : Math.sin(now * 0.23 + i * 2.3) * 0.16), dy = wrap(aim - m.yaw); m.yaw += Math.sign(dy) * Math.min(Math.abs(dy), dt * (horse ? 6 : 9) * Math.min(1, 0.2 + Math.abs(dy)));
        const backwards = Math.cos(m.yaw) * m.vx - Math.sin(m.yaw) * m.vz < 0, walk = horse ? 0.85 : 0.62, pace = sp < 0.05 ? 0 : sp < walk ? Math.min(1, sp / (walk * 0.55)) : 1 + Math.min(1, (sp - walk) / (horse ? 1.1 : 0.8)), run = Math.max(0, m.pace - 1), stride = (horse ? 0.4 + run * 0.6 : 0.27 + run * 0.27) * Math.max(0.3, Math.min(1, m.pace));
        m.pace += (pace - m.pace) * Math.min(1, dt * 8); const was = m.ph; m.ph += ((sp * dt) / stride) * TAU * (backwards ? -1 : 1);
        if (sp > 0.06 && !dead && !m.hop) this.prints(m, was, horse, run, stride);
      }
      while (m.strikes.length && now > m.strikes[0].t0 + m.strikes[0].dur) m.strikes.shift();
      const k = m.strikes[0], st = k && now > k.t0 && !dead ? Math.min(0.999, (now - k.t0) / k.dur) + (m.kind ? k.kind ?? 0 : 0) : 0, u = dead ? now - m.fell : 0;
      if (m.rise || m.hop > 0) { m.hop += m.rise * dt; m.rise -= 7.5 * dt; if (m.hop <= 0) { m.hop = 0; m.rise = 0; e.puff(e.wintry() ? "snowstep" : "dust", m.x, m.z, { k: 0.8 }); } }
      m.hurt = Math.max(0, m.hurt - dt * 2.6);
      const y = Math.max(e.floor(m.x, m.z), ship ? 0 : -1) + m.hop;
      w.set((m.x - f.x) / K, (y - Math.max(0, u - 2.6) * 0.16) / K, (m.z - f.z) / K, m.yaw); d.set(m.ph, e.reduced ? 0 : m.pace, st, dead ? Math.min(1, u / 0.85) : m.hurt > 0.02 ? -m.hurt : 0);
      if (dead && u - dt <= 0.5 && u > 0.5) e.puff(e.wintry() ? "snowstep" : "dust", m.x, m.z, { k: horse ? 1.5 : 0.9 });
    });
    this.wheels(f, speed, c, s);
    // Dust, snow or foam where feet, wheels and keels go.
    if (speed > 0.25 && (f.step -= dt * (0.5 + speed)) < 0) {
      f.step = ship ? 0.09 : 0.16;
      if (ship) { const back = 0.36; if (Math.random() < 0.5) e.puff("wake", f.x - c * back, f.z + s * back, { n: 1, k: 0.45, y: 0.012 }); const [L, B] = this.beam(f.mesh.geometry), up = L * f.mesh.scale.x * 0.72, out = B * f.mesh.scale.x * 0.8 + 0.03; for (const q of [-1, 1]) e.puff("splash", f.x + c * up + s * q * out, f.z - s * up + c * q * out, { n: 2, k: 0.24 + 0.12 * Math.min(1, speed), y: 0.02, dir: [s * q + c * 0.3, c * q - s * 0.3] }); }
      else if (!f.air) { const m = walkers ? f.souls[Math.floor(Math.random() * f.souls.length)] : f; e.puff(e.wintry() ? "snowstep" : "dust", m.x, m.z, { k: f.ride === "horse" ? 1.05 : f.ride === "wheel" ? 0.9 : 0.6, n: f.ride === "horse" ? 4 : 2, y: 0.01 }); }
    }
  }

  /** One print for every foot that comes down. */
  private prints(m: Soul, was: number, horse: boolean, run: number, stride: number) {
    const e = this.e, c = Math.cos(m.yaw), s = Math.sin(m.yaw);
    for (const [at, side, ahead] of horse ? [[0, 1, -0.17], [0.25, 1, 0.14], [0.5, -1, -0.17], [0.75, -1, 0.14]] : [[0, -1, 0], [0.5, 1, 0]]) {
      if (Math.floor(was / TAU + at) === Math.floor(m.ph / TAU + at)) continue;
      const x = ahead + stride * (horse ? 0.3 : 0.31 - 0.12 * run), z = side * (horse ? 0.045 : 0.03);
      e.tread(horse ? "hoof" : "foot", m.x + x * c + z * s, m.z - x * s + z * c, m.yaw + side * -0.12, horse ? { len: 0.03, wid: 0.028, life: 1 } : { len: 0.036 + run * 0.006, wid: 0.021, life: 1 });
    }
  }
  /** Ruts behind wheels and tracks; behind a keel, churned water that spreads into a vee. */
  private wheels(f: Fig, speed: number, c: number, s: number) {
    if (speed < 0.05 || f.air || (!f.main && f.ride !== "ship")) return;
    const e = this.e, ship = f.ride === "ship", gap = ship ? 0.055 : 0.05; let n = 0;
    while (f.dist - f.rut > gap && n++ < 6) {
      f.rut += gap; const b = f.dist - f.rut;
      if (ship) {
        const k = Math.min(1, speed * 1.1), X = (q: number, w: number): [number, number] => [f.x + c * (q - b) + s * w, f.z - s * (q - b) + c * w];
        e.tread("foam", ...X(-0.36, 0), f.yaw, { len: 0.085, wid: 0.05, life: 6, k: 1.0 * k, grow: 2.8 });
        for (const q of [-1, 1]) e.tread("foam", ...X(0.22, q * 0.075), f.yaw + q * 0.5, { len: 0.09, wid: 0.032, life: 4.2, k: 0.8 * k, grow: 1.4, vx: s * q * 0.17 * k, vz: c * q * 0.17 * k });
      } else { const tank = (this.e.figures.def(f.v.kind)?.era ?? 0) >= 5; for (const q of [-1, 1]) { const w = q * (tank ? 0.13 : 0.105); e.tread(tank ? "tread" : "rut", f.x - c * b + s * w, f.z + s * b + c * w, f.yaw, { len: 0.045, wid: tank ? 0.045 : 0.026, life: 1 }); } }
    }
    if (f.dist - f.rut > 1) f.rut = f.dist;
  }

  /** Arrows, shells and bombs in the air; arrows stay in the ground a moment. */
  private m4 = new THREE.Matrix4(); private qt = new THREE.Quaternion(); private dir = new THREE.Vector3(); private one = new THREE.Vector3(1, 1, 1); private at = new THREE.Vector3(); private X = new THREE.Vector3(1, 0, 0);
  private fly() {
    const now = this.now, n: Record<Missile, number> = { arrow: 0, ball: 0, rock: 0, tracer: 0, bomb: 0 };
    this.shots = this.shots.filter((s) => {
      const u = (now - s.t0) / (s.t1 - s.t0);
      if (u < 0) return true;
      if (u >= 1 && s.land) { s.land(); s.land = undefined; }
      if (u >= 1 && now > s.t1 + s.stick) return false;
      const t = Math.min(1, u), [ax, ay, az] = s.a, [bx, by, bz] = s.b, drop = s.kind === "bomb" ? t * t : t, y = ay + (by - ay) * drop + s.arc * 4 * t * (1 - t), x = ax + (bx - ax) * t, z = az + (bz - az) * t, i = n[s.kind]++, m = this.pool[s.kind];
      if (i >= m.instanceMatrix.count) return true;
      this.dir.set(bx - ax, (by - ay) * (s.kind === "bomb" ? 2 * t : 1) + s.arc * 4 * (1 - 2 * t), bz - az).normalize();
      m.setMatrixAt(i, this.m4.compose(this.at.set(this.e.near(x), y, z), this.qt.setFromUnitVectors(this.X, this.dir), this.one));
      if ((s.kind === "ball" || s.kind === "rock") && u < 1 && now - s.trail > 0.035) { s.trail = now; const h = y - this.e.terrain.rest(x, z); this.e.puff(s.kind === "rock" ? "embers" : "powder", x, z, { y: h, n: s.kind === "rock" ? 3 : 1, k: s.kind === "rock" ? 0.7 : 0.35 }); if (s.kind === "rock") this.e.puff("smoke", x, z, { y: h, n: 1, k: 0.35 }); }
      return true;
    });
    for (const k of Object.keys(n) as Missile[]) { const m = this.pool[k]; m.count = Math.min(n[k], m.instanceMatrix.count); m.instanceMatrix.needsUpdate = true; }
  }

  // ---------- trade ----------
  syncRoutes(v: View) {
    this.moor(v);
    const g = this.e.grid, live = new Set<number>();
    for (const r of v.routes) {
      if (r.path.length < 2) continue;
      live.add(r.id);
      const key = r.path.join(), old = this.carts.get(r.id);
      if (old?.key === key) continue;
      const pts: P[] = [];
      for (const t of r.path) { const a = pts[pts.length - 1]; pts.push([a ? a[0] + g.dx(a[0], g.x(t)) : g.x(t), g.z(t)]); }
      const f = old?.f ?? this.make({ id: 90000 + r.id, owner: r.owner, kind: "trader", tile: r.path[0], hp: 100, formation: 0, embarked: false, fortified: false } as UnitV, r.path[0], this.now);
      this.dress(f);
      const road = new Road(pts); this.carts.set(r.id, { f, road, key, s: old ? Math.min(old.s, road.len) : hash(r.id, 7) * road.len, back: old?.back ?? hash(r.id, 8) > 0.5, rest: 0 });
    }
    for (const [id, c] of this.carts) if (!live.has(id)) { this.free(c.f); this.carts.delete(id); }
  }
  private caravans(dt: number) {
    for (const c of this.carts.values()) {
      // Out and back, with a pause at each end to load. It walks on from where it is: worked out from the clock, a trader
      // jumped at every shore, because a ship is faster than a cart, and flickered between the two.
      const L = c.road.len, f = c.f, x0 = f.x, z0 = f.z;
      if (c.rest > 0) { c.rest -= dt; if (c.rest <= 0) c.back = !c.back; }
      else { c.s += (f.ride === "ship" ? 0.62 : 0.5) * dt * (c.back ? -1 : 1); if (c.back ? c.s <= 0 : c.s >= L) c.rest = 2.4; }
      const s = (c.s = Math.max(0, Math.min(L, c.s))), back = c.back; [f.x, f.z] = c.road.point(s);
      const moving = c.rest <= 0, want = c.road.heading(s) + (back ? Math.PI : 0), d = wrap(want - f.yaw), turn = moving ? Math.sign(d) * Math.min(Math.abs(d), dt * 2.4) : 0; f.yaw += turn;
      const m = Math.hypot(f.x - x0, f.z - z0), speed = m > 1 ? 0 : m / Math.max(dt, 1e-3); f.dist += m > 1 ? 0 : m;
      this.shore(f);
      if (m > 1) this.settle(f);
      this.pose(f, dt, speed, turn / Math.max(dt, 1e-3));
      const row = this.e.view().tiles[this.tileOf(f.x, f.z)];
      f.mesh.visible = !!row; f.mesh.scale.setScalar(K * 0.8);
    }
  }
}
