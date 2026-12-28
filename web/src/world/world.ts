// The living map. Takes a View (what the server lets us see) plus the events that led to it,
// and keeps the 3D scene in step. It never decides rules; it only reports clicks.
import { BREATH } from "./marvels.ts";
import * as THREE from "three";
import type { CityV, GameEvent, Ruleset, UnitV, View } from "../types";
import { SITE, VISIBLE } from "../types";
import { Figures } from "./figures.ts";
import { type BurstId, Clouds, Particles, Post, Weather } from "./fx.ts";
import { Grid, SQ3 } from "./hex.ts";
import { atlasTexture } from "./atlas.ts";
import { palette } from "./colors.ts";
import { clearOf, cutsOf, type Deck, deckLine, lights, lineDir, type Mega, megas, whole } from "./colossi.ts";
import { deckAt, hearth, Plan, railId, USE_TOWN, workOf } from "./works.ts";
import { type Site, Town, Works } from "./site.ts";
import { TownMaps } from "./textures.ts";
import { type MarkId, type Stamp, Trail } from "./trail.ts";
import { type Line, railways, Trains } from "./trains.ts";
import { Builder, hexColor, type Level, PLANT } from "./kit.ts";
import { FINE, Models } from "./models.ts";
import { type Badge, type Hit, Labels, css, inkOn, flagImage } from "./labels.ts";
import { hash } from "./noise.ts";
import { straight, tileProps } from "./props.ts";
import { groundMaterial, leafMaterial, marginMaterial, MARK, propMaterial, setSkins, uniforms, waterMaterial } from "./shade.ts";
import { type Fig, Stage } from "./stage.ts";
import { Storms } from "./storm.ts";
import { Wild } from "./wild.ts";
import { Terrain } from "./terrain.ts";
import { skyLight } from "./textures.ts";
import { Shore } from "./water.ts";

export type Quality = "low" | "medium" | "high" | "ultra";
/** `near`: how far the camera may be for full and for normal models; beyond that, simple ones. */
const PRESET = {
  low: { detail: 2, dpr: 1, shadow: 0, density: 0.45, grass: 0, near: [0, 0], fine: false, weather: 500, drops: 1500, marks: 0, bank: 0, aa: false, post: 0 },
  medium: { detail: 5, dpr: 1.35, shadow: 2048, density: 0.8, grass: 16, near: [0, 21], fine: true, weather: 1700, drops: 5000, marks: 1536, bank: 10, aa: true, post: 2 },
  high: { detail: 10, dpr: 1.75, shadow: 3072, density: 1, grass: 34, near: [9, 30], fine: true, weather: 3600, drops: 20000, marks: 3072, bank: 16, aa: true, post: 4 },
  ultra: { detail: 14, dpr: 2, shadow: 4096, density: 1.15, grass: 64, near: [11, 40], fine: true, weather: 3600, drops: 42000, marks: 4096, bank: 26, aa: true, post: 4 },
} as const;

export interface Pick { tile: number; unit?: number; city?: number; button: 0 | 2; shift: boolean }
/** Eight points round a unit; their squares add up to 1.21 on each axis. */
const COMPASS = Array.from({ length: 8 }, (_, i) => [Math.cos(i * 0.7854) * 0.55, Math.sin(i * 0.7854) * 0.55] as const);
export type Fx = "move" | "sail" | "melee" | "ranged" | "boom" | "death" | "found" | "capture" | "build" | "disaster" | "sparkle" | "chart" | "thunder" | "whistle" | "chuff" | "gallop" | "volley";
export interface Hooks {
  pick(p: Pick): void;
  hover(tile: number): void;
  fx(kind: Fx, gain: number, pan: number): void;
  /** What the place under the camera sounds like, a few times a minute. */ hear?(mix: { surf: number; rain: number; night: number; forest: number }, wind: number, frost: number): void;
}
interface Chunk { group: THREE.Group; x0: number; mid: number; c0: number; c1: number; r0: number; r1: number; k0: number; k1: number; j0: number; j1: number; land?: THREE.Mesh; water?: THREE.Mesh; props: (THREE.Mesh | null | undefined)[]; plants: { mesh: THREE.InstancedMesh; name: string }[]; level: Level; dirtyLand: boolean; dirtyProps: boolean }
interface Ring { mesh: THREE.Mesh; t0: number; dur: number; size: number; tile: number }
interface Floater { text: string; color: string; tile: number; t0: number; dx: number; big: boolean }

const CH = 8;
/** Late morning from the north-west: long shadows fall toward the viewer and water and leaves light up. */

export class World {
  readonly grid: Grid;
  readonly quality: Quality;
  private q: (typeof PRESET)[Quality];
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(32, 1, 0.5, 220);
  private sun = new THREE.DirectionalLight(0xffe6bd, 3.3);
  private sky = new THREE.HemisphereLight(0xcfe2f6, 0x9a8560, 1.3);
  private terrain: Terrain;
  private fill = 1.3;
  private shore: Shore;
  private chunks: Chunk[] = [];
  private stage: Stage;
  private wild: Wild;
  private figures: Figures;
  private models = new Models();
  /** Whose architecture a founder's cities follow. */
  private manner(founder: number) {
    if (this.view?.players[founder]?.kind === "ancient") return { style: "unknown", roof: 0 };
    const id = this.view?.players[founder]?.civ || "", c = this.rs.src.civs[id];
    return { style: c?.style || id, roof: c?.roof ? hexColor(c.roof) : 0 };
  }
  private detail = 2;
  private margin = marginMaterial();
  private sheets: THREE.Mesh[] = [];
  private mats: { land: THREE.Material; water: THREE.Material; prop: THREE.Material; leaf: THREE.Material };
  private labels: Labels;
  private view!: View;
  private rows: (string | null)[] = [];
  private cityKey = new Map<number, string>();
  /** Walls as last seen: a city that slips out of sight keeps the ones we remember. */
  private walled = new Map<number, boolean>();
  private colors: number[] = [];
  private wore = new Map<number, number>();
  private seat: number | null = -2;
  private stone = false;
  private trains: Trains; private trail: Trail | null = null; private lines: Line[] = []; private railed = new Map<number, number>(); private railKey = "";
  private scan = 0;
  private breaths: [number, (typeof BREATH)[string][number]][] = [];
  /** Coloured rings on the ground under every company; red ones around enemies. */
  private halos!: THREE.InstancedMesh;
  private spikes!: THREE.InstancedMesh;
  private hearths: THREE.InstancedMesh | null = null;
  /** Gunfire and explosions, which light up the dark: x, z, when, how strong. */
  private bangs: [number, number, number, number][] = [];
  /** Everyone the viewer is at war with. */
  private foes = new Set<number>();
  private own: THREE.DataTexture;
  /** What people have made of each tile; the ground shader paints it. */
  private work: THREE.DataTexture;
  private mark: THREE.DataTexture;
  private fog: { tex: THREE.DataTexture; map: Int32Array; goal: Float32Array; now: Float32Array; w: number; h: number; left: number; wait: Float32Array; heat: Float32Array };
  private parts = new Particles();
  private storms!: Storms;
  private sky2: { weather: Weather; clouds: Clouds } | null = null;
  private post: Post | null = null;
  private snow = { goal: 0, now: 0 };
  private fall = { goal: 0, now: 0 };
  /** How cruel this winter is, from the harvest it leaves. */
  private frost = { goal: 0, now: 0 };
  private shake = 0;
  private chimney = 0;
  private hint: { tile: number; ring: THREE.Mesh; beam: THREE.Mesh } | null = null;
  /** Set by the HUD: tints the picture while you are at war. */
  war = false;
  private rings: Ring[] = [];
  private floats: Floater[] = [];
  private ringGeo = new THREE.RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2);
  // Camera: where it is and where it is heading.
  private at = { x: 0, z: 0, d: 17 };
  private to = { x: 0, z: 0, d: 17 };
  private held = new Set<string>();
  private pointer = { x: -1, y: -1, inside: false };
  private raf = 0;
  private last = 0;
  private clock = 0;
  private scale = 1;
  private slow = 0;
  /** How slow it was before the last drop in resolution, the time since, and whether dropping was no use. */
  private before = 0;
  private judged = 0;
  private settled = false;
  private dead = false;
  private hoverTile = -1;
  /** Where the selected unit is already headed. */
  private routeLine: { steps: number[]; turns: number } | null = null;
  private pathLine: { steps: number[]; turns: number; hostile: boolean } | null = null;
  selected: { unit: number | null; city: number | null } = { unit: null, city: null };
  showResources = true;
  edgePan = false;
  /** Holds the light at one hour of the day (0 to 1). */
  set hour(h: number) { this.storms.hour = h; this.storms.sync(this.view, true); }
  /** Whether all the land in view is built. */
  private standing() { return this.chunks.every((c) => (!c.dirtyLand && !c.dirtyProps && c.props[c.level] !== undefined) || Math.hypot(this.grid.dx(this.at.x, c.mid), (c.r0 + 4) * 1.5 - this.at.z) > this.at.d * 1.3 + 8); }
  /** Calls back once the land in view is complete, or after a few seconds on a slow machine. */
  whenWhole(f: () => void) {
    let t0 = 0; const look = () => { if (this.dead) return; if (this.primed !== 2) { setTimeout(look, 60); return; } t0 ||= performance.now(); this.standing() || performance.now() - t0 > 6000 ? f() : setTimeout(look, 60); };
    setTimeout(look, 60);
  }
  /** Whether day turns to night. */
  set days(on: boolean) { this.storms.days = on; }
  reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private off: (() => void)[] = [];

  constructor(private el: HTMLElement, private rs: Ruleset, view: View, quality: Quality, private hooks: Hooks) {
    this.quality = quality;
    this.q = PRESET[quality];
    this.grid = new Grid(view.w, view.h);
    const g = this.grid, canvas = document.createElement("canvas"), over = document.createElement("canvas");
    canvas.className = "map-gl"; over.className = "map-2d";
    el.append(canvas, over);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.q.aa && !this.q.post, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.shadowMap.enabled = this.q.shadow > 0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.labels = new Labels(over);
    this.scene.background = new THREE.Color().setRGB(0.055, 0.033, 0.017);
    this.scene.add(this.sky, this.sun, this.sun.target);
    if (this.q.shadow) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(this.q.shadow, this.q.shadow);
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.03;
      this.sun.shadow.radius = 2.4;
    }
    // The photographed sky fills the shadows; until it has loaded the plain one does.
    void skyLight(this.renderer).finally(() => { this.lit = true; }).then((t) => { if (this.dead) return t.dispose(); this.scene.environment = t; this.scene.environmentIntensity = 0.62; this.scene.environmentRotation.y = 0.9; this.fill = 0.5; }).catch(() => undefined);
    this.detail = Math.max(2, Math.min(this.q.detail, Math.floor(Math.sqrt(1.7e6 / (3 * g.w * g.h)))));
    this.terrain = new Terrain(g, rs.src, this.detail);
    this.shore = new Shore(g.W, g.H, Math.min(10, Math.sqrt(1.6e6 / (g.W * g.H))) * (quality === "low" ? 0.6 : 1));
    uniforms.uShore.value = this.shore.tex;
    this.figures = new Figures(rs);
    setSkins(this.q.fine ? (quality === "medium" ? 512 : 1024) : 0);
    this.mats = { land: groundMaterial(this.q.fine), water: waterMaterial(), prop: propMaterial({ fog: true }), leaf: leafMaterial() };
    this.scene.add(this.parts.points);
    this.wild = new Wild({ scene: this.scene, grid: g, terrain: this.terrain, rs, shadow: this.q.shadow > 0, view: () => this.view, near: this.near, seen: (t) => this.seen(t), puff: (id, x, z, o) => this.puff(id, x, z, o), tread: (id, x, z, yaw, s) => this.tread(id, x, z, yaw, s) });
    this.stage = new Stage({
      scene: this.scene, grid: g, terrain: this.terrain, figures: this.figures, rs, shadow: this.q.shadow > 0, reduced: this.reduced,
      view: () => this.view, eye: () => this.at, near: this.near, seen: (t) => this.seen(t), color: (p) => this.color(p), wintry: () => this.wintry(),
      puff: (id, x, z, o) => this.puff(id, x, z, o), sound: (k, t, v) => this.sound(k, t, v), jolt: (t, k) => this.jolt(t, k), floor: this.floor, lane: this.lane, tread: (id, x, z, yaw, s) => this.tread(id, x, z, yaw, s),
      float: (text, color, tile, t0, big) => this.floats.push({ text, color, tile, t0, dx: 0, big: !!big }),
    });
    this.trains = new Trains({ scene: this.scene, grid: g, shadow: this.q.shadow > 0, floor: this.floor, near: this.near, seen: (t) => this.seen(t), color: (p) => this.color(p), era: (p) => this.view.players[p]?.era ?? 4, eye: () => this.at, puff: (id, x, z, o) => this.puff(id, x, z, o), sound: (k, t, v) => this.sound(k, t, v) }, this.q.near[0] ? 2 : 1);
    if (this.q.marks) this.trail = new Trail(this.q.marks, this.q.marks > 3000 ? 14000 : 7000);
    if (!this.reduced) { this.sky2 = { weather: new Weather(this.q.weather), clouds: new Clouds() }; this.scene.add(this.sky2.weather.points); if (quality !== "low") this.scene.add(this.sky2.clouds.mesh); }
    this.storms = new Storms({ scene: this.scene, grid: g, near: this.near, drops: this.q.drops, steps: this.q.bank, calm: this.reduced, thunder: (t, k, delay) => setTimeout(() => { if (!this.dead) this.hooks.fx("thunder", k, Math.max(-0.7, Math.min(0.7, this.grid.dx(this.at.x, this.grid.x(t)) / this.at.d))); }, delay * 1000) });
    if (this.q.post) this.post = new Post(this.renderer, this.scene, this.cam, this.q.post, quality === "ultra" ? 22 : quality === "high" ? 14 : 8);
    const tex = (w: number, h: number, linear: boolean) => {
      const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h);
      t.wrapS = THREE.RepeatWrapping;
      t.magFilter = t.minFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
      return t;
    };
    this.own = tex(g.w, g.h, false);
    this.work = tex(g.w, g.h, false);
    this.mark = tex(g.w, g.h, false);
    const fw = g.w * 4, fh = g.h * 4, map = new Int32Array(fw * fh);
    for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) map[j * fw + i] = g.pick(((i + 0.5) / fw) * g.W, ((j + 0.5) / fh) * g.H - 1);
    this.fog = { tex: tex(fw, fh, true), map, goal: new Float32Array(fw * fh * 2), now: new Float32Array(fw * fh * 2), w: fw, h: fh, left: 0, wait: new Float32Array(fw * fh), heat: new Float32Array(fw * fh) };
    uniforms.uAtlas.value = atlasTexture();
    uniforms.uFog.value = this.fog.tex;
    uniforms.uOwn.value = this.own;
    uniforms.uWork.value = this.work;
    uniforms.uMark.value = this.mark;
    uniforms.uGrid.value.set(g.w, g.h, g.W, g.H);
    // The sheet the world is drawn on goes on past its first and last rows.
    for (const [z0, z1] of [[-70, -0.7], [g.H - 1.3, g.H + 70]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(320, z1 - z0).rotateX(-Math.PI / 2), this.margin); m.position.set(0, -0.004, (z0 + z1) / 2); m.frustumCulled = false; this.scene.add(m); this.sheets.push(m); }
    uniforms.uHover.value.set(-9, -9);
    uniforms.uSelect.value.set(-9, -9);
    const n = this.detail;
    for (let r0 = 0; r0 < g.h; r0 += CH) for (let c0 = 0; c0 < g.w; c0 += CH) {
      const c1 = Math.min(g.w, c0 + CH), r1 = Math.min(g.h, r0 + CH), group = new THREE.Group();
      this.scene.add(group);
      this.chunks.push({ group, c0, c1, r0, r1, x0: g.x(c0), mid: (g.x(c0) + g.x(c1 - 1)) / 2, k0: 2 * n * c0, k1: 2 * n * c1, j0: r0 * 1.5 * n, j1: r1 >= g.h ? this.terrain.nj - 1 : r1 * 1.5 * n, props: [], plants: [], level: 0, dirtyLand: true, dirtyProps: true });
    }
        this.listen(canvas);
    this.update(view, [], true);
    this.frame = this.frame.bind(this);
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.off.forEach((f) => f());
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose(); });
    this.figures.dispose();
    this.models.dispose();
    this.chunks.forEach((c) => c.plants.forEach((p) => p.mesh.dispose()));
    this.stage.dispose(); this.trains.dispose(); this.trail?.dispose();
    this.storms.dispose();
    this.wild.dispose();
    this.parts.dispose();
    if (this.sky2) { this.sky2.weather.dispose(); this.sky2.clouds.dispose(); }
    this.post?.dispose();
    Object.values(this.mats).forEach((m) => m.dispose());
    this.margin.dispose(); this.sheets.forEach((m) => m.geometry.dispose());
    [this.towns, this.shore, this.own, this.work, this.mark, this.fog.tex, uniforms.uAtlas.value!].forEach((t) => t.dispose());
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.el.replaceChildren();
  }

  // ---------- state ----------
  /** Player colours, shifted when two seats play the same civilization. */
  color = (p: number) => this.colors[p] ?? 0x888888;

  update(v: View, events: GameEvent[], snap = false) {
    const g = this.grid, first = !this.view;
    this.view = v;
    if (this.seat !== v.pov) { this.seat = v.pov; this.wore.clear(); }
    this.foes = new Set(v.relations.filter((r) => r.war && (r.a === v.pov || r.b === v.pov)).map((r) => (r.a === v.pov ? r.b : r.a)));
    const colors = palette(this.rs, v, this.wore), recolor = colors.join() !== this.colors.join();
    this.colors = colors;
    // Tiles: what changed shape, what changed dressing, what changed sight.
    const shape: number[] = [], dress: number[] = [];
    let fogged = false;
    v.tiles.forEach((row, t) => {
      const key = row ? row.join() : null, was = this.rows[t] ?? null;
      if (key === was) return;
      this.rows[t] = key;
      const old = was ? was.split(",") : null;
      if (!row || !old || old[0] !== `${row[0]}` || old[1] !== `${row[1]}` || old[2] !== `${row[2]}` || old[7] !== `${row[7]}`) shape.push(t);
      else if (old[3] !== `${row[3]}` || old[4] !== `${row[4]}` || old[6] !== `${row[6]}` || ((Number(old[5]) ^ row[5]) & ~VISIBLE)) dress.push(t);
      fogged = true;
    });
    // Mega projects: what each tile carries, and what they dug out of the ground.
    {
      const kinds = new Map(this.rs.src.projects?.work.map((w) => [w.id, w.site])), now = megas(v, g, (k) => kinds.get(k), (p) => this.colors[p] ?? 0x888888), sign = (l?: Mega[]) => (l ? JSON.stringify(l) : "");
      this.terrain.cuts = cutsOf(now, g); this.spans = []; this.ends.clear();
      for (const t of new Set([...now.keys(), ...this.mega.keys()])) if (sign(now.get(t)) !== sign(this.mega.get(t))) { const digs = [...(now.get(t) ?? []), ...(this.mega.get(t) ?? [])].some((m) => /range|isthmus|peak/.test(m.site)); if (digs) { shape.push(t); for (let d = 0; d < 6; d++) { const n = g.neighbor(t, d); if (n >= 0) shape.push(n); } } else dress.push(t); }
      this.mega = now;
      for (const [t, l] of now) for (const m of l) if (whole(m) && (m.site === "strait" || m.site === "range")) {
        const [nx, nz] = lineDir(m.dir), x = g.x(t), z = g.z(t);
        if (m.lead) this.spans.push({ x: x - m.i * SQ3 * nx, z: z - m.i * SQ3 * nz, nx, nz, n: m.n, site: m.site, deck: null });
        for (const [i, d] of [[0, (m.dir + 3) % 6], [m.n - 1, m.dir]]) if (m.i === i) { const n = g.neighbor(t, d); if (n >= 0) this.ends.set(n, (this.ends.get(n) ?? 0) | (1 << ((d + 3) % 6))); }
      }
    }
    // Knowing how to span a river turns every timber crossing into a stone bridge.
    const stone = v.pov === null || !!v.players[v.pov]?.caps?.includes("builds_bridges");
    if (stone !== this.stone) { this.stone = stone; if (!first) v.tiles.forEach((row, t) => { if (row && row[6] && row[7]) dress.push(t); }); }
    // Where roads of people who know steel join two towns, a railway runs.
    const towns = new Map(Object.values(v.cities).map((c) => [c.tile, c.owner])); let rk = v.players.map((_, i) => (this.steel(i) ? 1 : 0)).join("");
    if (rk.includes("1")) { v.tiles.forEach((row, t) => { if (row && row[6]) rk += `${t}.${row[6]}.${row[8]},`; }); rk += [...towns].join("|"); }
    if (rk !== this.railKey) {
      this.railKey = rk; const can = (t: number) => { const row = v.tiles[t]; return !!row && row[6] === 1 && !towns.has(t) && this.steel(row[8]); };
      this.lines = rk.includes("1") ? railways(g, towns, (t) => { if (!can(t)) return 0; let m = 0; for (let d = 0; d < 6; d++) { const n = g.neighbor(t, d); if (n >= 0 && (towns.has(n) || can(n))) m |= 1 << d; } return m; }) : [];
      const now = new Map<number, number>(); for (const { path } of this.lines) for (let i = 1; i + 1 < path.length; i++) { const way = (n: number) => [0, 1, 2, 3, 4, 5].find((d) => g.neighbor(path[i], d) === n)!; now.set(path[i], railId(way(path[i - 1]), way(path[i + 1]))); }
      if (!first) for (const t of new Set([...now.keys(), ...this.railed.keys()])) if (now.get(t) !== this.railed.get(t)) dress.push(t);
      this.railed = now;
    }
    // Cities redraw when their silhouette would change.
    const cities = new Map<number, string>();
    for (const c of Object.values(v.cities)) {
      if (c.walls !== undefined) this.walled.set(c.id, c.walls > 0);
      const k = `${c.tile}|${c.owner}|${Math.floor(c.pop / 2)}|${this.walled.get(c.id) ?? false}|${c.capital}|${c.loyalty < 40}|${this.colors[c.owner]}|${c.id === v.players[c.owner]?.capital}`;
      cities.set(c.id, k);
      if (this.cityKey.get(c.id) !== k) dress.push(c.tile);
    }
    for (const [id, k] of this.cityKey) if (!cities.has(id)) { const t = Number(k.split("|")[0]); this.towns.drop(t); dress.push(t); }
    this.cityKey = cities;
    if (dress.length || shape.length || first) this.paintWork();
    if (first || shape.length > g.w * g.h * 0.3) { this.terrain.sculpt(v, null); this.settle(null); this.shore.update((x, z) => this.terrain.at(x, z), 0, g.W, -1, g.H - 1); this.chunks.forEach((c) => (c.dirtyLand = c.dirtyProps = true)); }
    else if (shape.length) {
      this.terrain.sculpt(v, shape);
      this.settle([...shape, ...dress]);
      this.coast(shape);
      for (const t of shape) { this.touch(t, true); for (let d = 0; d < 6; d++) this.touch(g.neighbor(t, d), true); }
    } else if (dress.length) for (const t of this.settle(dress)) { this.touch(t, true); if (this.damp(t)) this.coast([t]); }
    for (const t of dress) { this.touch(t, false); for (let d = 0; d < 6; d++) this.touch(g.neighbor(t, d), false); }
    if (fogged || recolor || first) this.paintOwners();
    if (fogged || first) this.paintFog(first || snap);
    this.season(v, first || snap);
    this.storms.sync(v, first || snap);
    this.syncUnits(events, first || snap);
    this.stage.syncRoutes(v); this.trains.sync(this.lines);
    { const towns = new Set(Object.values(v.cities).map((c) => c.tile)); this.wild.sync((t) => towns.has(t)); }
    if (first) {
      const me = v.pov ?? 0, cap = v.players[me]?.capital, home = (cap && v.cities[cap]?.tile) ?? Object.values(v.cities).find((c) => c.owner === me)?.tile ?? Object.values(v.units).find((u) => u.owner === me)?.tile ?? Math.floor(v.tiles.length / 2);
      this.lookAt(home, true);
    }
  }
  /** Plans anew what people did to the ground on these tiles and their neighbours (everywhere when null), and digs it. Returns the tiles that changed. */
  private settle(tiles: number[] | null): number[] {
    const g = this.grid, v = this.view, T = this.terrain, all = new Set<number>(), done: number[] = [];
    if (tiles) for (const t of tiles) { all.add(t); for (let d = 0; d < 6; d++) { const n = g.neighbor(t, d); if (n >= 0) all.add(n); } } else for (let t = 0; t < v.tiles.length; t++) all.add(t);
    const cities = new Map(Object.values(v.cities).map((c) => [c.tile, c])), wonders = new Map<number, number>();
    for (const o of Object.values(v.wonders)) if (o !== null) wonders.set(o, (wonders.get(o) ?? 0) + 1);
    for (const t of all) {
      const row = v.tiles[t], had = T.sites.get(t), city = cities.get(t), cx = g.x(t), cz = g.z(t), nature = (x: number, z: number) => T.natural(cx + x, cz + z); let site: Site | null = null;
      if (row) {
        const work = this.workAt(t), over = work[1] & 64 ? 0 : this.crossings(t) & work[1], bridged = [0, 1, 2, 3, 4, 5].filter((d) => over & (1 << d));
        if (city) { const town = new Town({ seed: city.founder * 977 + t, pop: Math.floor(city.pop / 2) * 2, capital: city.capital, grid: straight(this.manner(city.founder).style), roads: work[1] & 63, bridged, hill: row[1] === 1, wonders: city.capital ? wonders.get(city.owner) ?? 0 : 0, walls: this.walled.get(city.id) ?? false }, nature); this.towns.put(t, (o, from, n) => town.paint(o, from, n)); site = town; }
        else if (!this.rs.src.terrain.terrain[row[0]].water && (work[0] || work[1] & 63)) { const w = new Works(new Plan(work, this.around(t)), nature, bridged); if (!w.empty) site = w; }
      }
      if (site) T.sites.set(t, site); else T.sites.delete(t);
      if (site || had) done.push(t);
    }
    uniforms.uTown.value = this.towns.tex;
    T.grade(tiles ? all : done);
    return done;
  }
  private towns = new TownMaps(96);
  private around(t: number) { return [0, 1, 2, 3, 4, 5].map((d) => { const n = this.grid.neighbor(t, d); return n < 0 ? 0 : (this.work.image.data as Uint8Array)[n * 4]; }); }
  /** Whether water touches this tile. */
  private damp(t: number) { const te = this.rs.src.terrain.terrain; return this.crossings(t) > 0 || [0, 1, 2, 3, 4, 5].some((d) => { const n = this.grid.neighbor(t, d), row = n >= 0 ? this.view.tiles[n] : null; return !!row && te[row[0]].water; }); }
  /** Redraws the shoreline map around tiles whose ground changed, wrapping round the world if need be. */
  private coast(tiles: number[]) {
    const g = this.grid, x0 = g.x(tiles[0]), xs = tiles.map((t) => x0 + g.dx(x0, g.x(t))), zs = tiles.map((t) => g.z(t));
    this.shore.update((x, z) => this.terrain.at(x, z), Math.min(...xs) - 1.8, Math.max(...xs) + 1.8, Math.min(...zs) - 1.8, Math.max(...zs) + 1.8);
  }
  private touch(t: number, land: boolean) {
    if (t < 0) return;
    const per = Math.ceil(this.grid.w / CH), c = this.chunks[Math.floor(this.grid.row(t) / CH) * per + Math.floor(this.grid.col(t) / CH)];
    c.dirtyProps = true;
    if (land) c.dirtyLand = true;
  }
  /** Ways out of a tile that cross a river: three it knows itself, three its neighbours know. */
  private crossings(t: number) { let m = this.view.tiles[t]?.[7] ?? 0; m &= 7; for (let d = 3; d < 6; d++) { const n = this.grid.neighbor(t, d), row = n >= 0 ? this.view.tiles[n] : null; if (row && (row[7] >> (d - 3)) & 1) m |= 1 << d; } return m; }
  private workAt(t: number): [number, number, number, number] { const d = this.work.image.data as Uint8Array; return [d[t * 4], d[t * 4 + 1], d[t * 4 + 2], d[t * 4 + 3]]; }
  /** Whether somebody's roads are railways by now. What rivals know is only guessed from their age. */
  private soundscape() {
    if (!this.hooks.hear) return;
    const g = this.grid, te = this.rs.src.terrain, close = Math.max(0, Math.min(1, (34 - this.at.d) / 22)), n = { sea: 0, wood: 0, all: 0 };
    for (let i = 0; i < 37; i++) { const a = i * 2.4, r = Math.sqrt(i / 37) * this.at.d * 0.45, x = this.at.x + Math.cos(a) * r, z = this.at.z + Math.sin(a) * r * 0.7, row = this.view.tiles[g.pick(((x % g.W) + g.W) % g.W, z)]; if (!row) continue; n.all++; if (te.terrain[row[0]].water) n.sea++; else if (row[2] >= 0 && /forest|jungle|rainforest/.test(te.feature[row[2]].id)) n.wood++; }
    const sea = n.sea / Math.max(1, n.all), wood = n.wood / Math.max(1, n.all), dark = uniforms.uNight.value, land = 1 - sea, rain = this.storms.rainAt(this.near(this.at.x), this.at.z);
    this.hooks.hear({ surf: close * Math.min(1, sea * 2.2) * 0.55, rain: Math.max(0.25, close) * rain * 0.9, night: close * land * dark * 0.6, forest: close * Math.min(1, wood * 3) * (1 - dark) * (1 - this.snow.now * 0.8) * 0.55 }, (0.35 + 0.65 * close) * Math.max(this.storms.gale * 0.8, this.snow.now * (0.22 + 0.78 * this.frost.now)), this.frost.now);
  }
  private steel = (o: number) => { const v = this.view, p = v.players[o >= 0 ? o : v.pov ?? -1]; return !!p && (p.caps ? p.caps.includes(this.rs.src.rules.movement.rail_cap) : p.era >= 5); };
  private decks = new Map<number, [number, boolean][]>();
  private mega = new Map<number, Mega[]>();
  /** Finished great bridges and tunnels, and the ways into them by tile. */
  private spans: { x: number; z: number; nx: number; nz: number; n: number; site: string; deck: Deck | null }[] = [];
  private ends = new Map<number, number>();
  /** Which great bridge or tunnel runs over or under a point: how far along it, how far to the side. */
  private onSpan(x: number, z: number): { s: World["spans"][0]; deck: Deck; u: number; v: number } | null {
    for (const s of this.spans) {
      const p = this.grid.dx(s.x, x), q = z - s.z, u = p * s.nx + q * s.nz, v = q * s.nx - p * s.nz; if (Math.abs(v) > 0.8 || u < -1.7 || u > SQ3 * (s.n - 1) + 1.7) continue;
      s.deck ??= deckLine(s.site, s.n, (a, b) => this.terrain.at(s.x + a * s.nx - b * s.nz, s.z + a * s.nz + b * s.nx));
      if (u >= s.deck.a && u <= s.deck.b) return { s, deck: s.deck, u, v };
    }
    return null;
  }
  /** Draws a point in to the deck where there is only a deck to stand on. */
  private lane = (x: number, z: number): [number, number] => {
    const o = this.spans.length ? this.onSpan(x, z) : null; if (!o || o.u < -0.95 || o.u > SQ3 * (o.s.n - 1) + 0.95) return [x, z];
    const v = Math.max(-1, Math.min(1, o.v / 0.55)) * (o.deck.half - 0.05), d = v - o.v; return [x - d * o.s.nz, z + d * o.s.nx];
  };
  /** Where feet and wheels stand: the ground, or the deck of a bridge above it. */
  private floor = (x: number, z: number) => {
    const g = this.grid, T = this.terrain, y = T.rest(x, z), o = this.spans.length ? this.onSpan(x, z) : null;
    if (o && Math.abs(o.v) < o.deck.half + 0.03) return o.s.site === "range" && Math.abs(o.u - (SQ3 * (o.s.n - 1)) / 2) > (SQ3 * (o.s.n - 1)) / 2 + 0.7 ? y : o.deck.y(o.u);
    if (!this.decks.size) return y;
    const X = ((x % g.W) + g.W) % g.W, t = g.pick(X, z), l = this.decks.get(t); if (!l) return y;
    const cx = g.x(t), cz = g.z(t), lx = g.dx(cx, X), lz = z - cz; let best = y;
    for (const [d, stone] of l) { const q = deckAt((a, b) => T.at(cx + a, cz + b), d, stone, lx, lz); if (q !== null && q > best) best = q; }
    return best;
  };
  private soft: { sand: Set<number>; cold: Set<number> } | null = null;
  /** Marks on the ground: long and deep in snow, shorter in sand, soon gone in grass. */
  private tread(id: MarkId, x: number, z: number, yaw: number, s: Stamp) {
    if (!this.trail || this.at.d > 30 || Math.hypot(this.near(x) - this.at.x, z - this.at.z) > this.at.d * 1.3 + 3) return;
    if (id !== "foam") {
      if (this.terrain.at(x, z) < 0) return;
      const te = this.rs.src.terrain.terrain; this.soft ??= { sand: new Set(te.flatMap((t, i) => (t.id === "desert" ? [i] : []))), cold: new Set(te.flatMap((t, i) => (t.id === "snow" ? [i] : []))) };
      const row = this.view.tiles[this.grid.pick(((x % this.grid.W) + this.grid.W) % this.grid.W, z)]; if (!row) return;
      const snow = this.wintry() || this.soft.cold.has(row[0]), sand = this.soft.sand.has(row[0]), hole = id === "crater";
      s = { ...s, life: hole ? 100 : snow ? 110 - this.fall.now * 40 : sand ? 55 : 22, k: hole ? 1 : snow ? 1 : sand ? 0.85 : 0.6 };
    }
    this.trail.stamp(id, x, z, yaw, s);
  }
  private paintWork() {
    const d = this.work.image.data as Uint8Array, te = this.rs.src.terrain, imp = te.improvement.map((x) => x.id), res = te.resource.map((x) => x.id), towns = new Set(Object.values(this.view.cities).map((c) => c.tile));
    for (let t = 0; t < this.view.tiles.length; t++) d.set(workOf(this.view, this.grid, t, imp, res, towns, this.railed.get(t), this.ends.get(t)), t * 4);
    // A town is painted from a picture of its own; how it paves its streets depends on its size.
    for (const c of Object.values(this.view.cities)) { d[c.tile * 4] = USE_TOWN; d[c.tile * 4 + 2] = this.towns.page(c.tile); d[c.tile * 4 + 3] = c.pop < 4 ? 0 : c.pop < 11 ? 1 : 2; }
    this.work.needsUpdate = true; this.decks.clear();
    for (let t = 0; t < this.view.tiles.length; t++) { const m = d[t * 4 + 1]; if (!(m & 63) || m & 64) continue; const over = this.crossings(t) & m; if (over) this.decks.set(t, [0, 1, 2, 3, 4, 5].filter((q) => over & (1 << q)).map((q) => [q, this.stone])); }
  }
  private paintOwners() {
    uniforms.uMe.value = this.view.pov === null ? -1 : this.view.pov + 1;
    const d = this.own.image.data as Uint8Array, c = new THREE.Color();
    this.view.tiles.forEach((row, t) => {
      const o = row ? row[8] : -1;
      if (o < 0) { d[t * 4 + 3] = 0; return; }
      c.setHex(this.color(o)); // linear, as the shader expects
      d[t * 4] = c.r * 255; d[t * 4 + 1] = c.g * 255; d[t * 4 + 2] = c.b * 255; d[t * 4 + 3] = o + 1;
    });
    this.own.needsUpdate = true;
  }
  private paintFog(snap: boolean) {
    const f = this.fog, raw = new Float32Array(f.goal.length);
    for (let i = 0; i < f.map.length; i++) {
      const row = f.map[i] >= 0 ? this.view.tiles[f.map[i]] : null;
      raw[i * 2] = row ? 1 : 0;
      raw[i * 2 + 1] = row && row[5] & VISIBLE ? 1 : 0;
    }
    // A small blur turns hex steps into a soft shoreline of knowledge.
    for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w; i++) for (let c = 0; c < 2; c++) {
      let s = 0;
      for (const [a, b, w] of [[0, 0, 4], [1, 0, 2], [-1, 0, 2], [0, 1, 2], [0, -1, 2], [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1]]) {
        const y = Math.min(f.h - 1, Math.max(0, j + b));
        s += w * raw[(y * f.w + ((i + a + f.w) % f.w)) * 2 + c];
      }
      f.goal[(j * f.w + i) * 2 + c] = s / 16;
    }
    if (snap) f.now.set(f.goal);
    f.left = snap ? 0.001 : 0.9;
    if (snap) { f.heat.fill(0); (f.tex.image.data as Uint8Array).fill(0); return; }
    // New land: the fire starts nearest to whoever is looking and runs outward.
    const me = this.view.pov ?? 0, eyes = [...Object.values(this.view.units).filter((u) => u.owner === me).map((u) => u.tile), ...Object.values(this.view.cities).filter((c) => c.owner === me).map((c) => c.tile)], seen = new Map<number, number>();
    let fresh = 0, sx = 0, sz = 0;
    for (let i = 0; i < f.map.length; i++) {
      if (f.goal[i * 2] < f.now[i * 2] + 0.04) continue;
      const t = Math.max(0, f.map[i]), g = this.grid;
      let w = seen.get(t);
      if (w === undefined) {
        w = Math.min(9, ...eyes.map((e) => Math.hypot(g.dx(g.x(e), g.x(t)), g.z(e) - g.z(t))));
        seen.set(t, w);
        if (f.map[i] >= 0 && raw[i * 2]) { fresh++; sx = g.x(t); sz = g.z(t); if (fresh < 30) for (const [id, at, n] of [["embers", 0.25, 5], ["smoke", 0.55, 1]] as const) this.puff(id, g.x(t) + (Math.random() - 0.5), g.z(t) + (Math.random() - 0.5), { delay: Math.max(0, w - 1.5) * 0.17 + at, y: 0.1, n, k: id === "smoke" ? 0.45 : 0.8 }); }
      }
      f.wait[i] = Math.max(0, w - 1.5) * 0.17 + hash(i, 3, 3) * 0.16;
      f.left = Math.max(f.left, f.wait[i] + 2.1);
    }
    if (fresh && !this.reduced) { const dx = this.grid.dx(this.at.x, sx); if (Math.hypot(dx, sz - this.at.z) < this.at.d * 1.4) this.hooks.fx("chart", Math.min(1, 0.45 + fresh * 0.06), Math.max(-0.7, Math.min(0.7, dx / this.at.d))); }
  }
  private season(v: View, snap: boolean) {
    const id = v.season, len = v.season_length ?? 8, gone = len - v.season_left;
    const s = this.rs.src.environment.season.find((x) => x.id === id), tint = new THREE.Color(s?.tint ?? "#ffffff");
    const m = Math.max(tint.r, tint.g, tint.b, 0.01);
    uniforms.uTint.value.setRGB(0.68 + (0.42 * tint.r) / m, 0.68 + (0.42 * tint.g) / m, 0.68 + (0.42 * tint.b) / m);
    // Snow builds up over the first turns of winter and melts away through early spring.
    this.snow.goal = id === "winter" ? Math.min(1, 0.45 + gone * 0.2) : id === "spring" && v.turn > len ? Math.max(0, 0.55 - gone * 0.2) : id === "autumn" && v.season_left <= 1 ? 0.18 : 0;
    this.fall.goal = id === "autumn" ? Math.min(1, 0.4 + gone * 0.25) : id === "winter" ? 0.7 : 0;
    const hard = s?.hardship?.find((h) => h.id === v.hardship);
    this.frost.goal = id === "winter" ? (hard ? Math.max(0, Math.min(1, (82 - (hard.food_pct ?? 82)) / 40)) : 0.15) * Math.min(1, 0.4 + gone * 0.2) : 0;
    if (snap) { this.snow.now = this.snow.goal; this.fall.now = this.fall.goal; this.frost.now = this.frost.goal; }
    this.sky2?.weather.set(id);
  }
  private wintry = () => this.snow.now > 0.4;
  /** A burst of something at a world position, if anyone could see it. */
  private puff(id: BurstId, x: number, z: number, o: { y?: number; k?: number; delay?: number; dir?: [number, number]; colors?: number[]; n?: number } = {}) {
    if (this.reduced) return;
    const wx = this.near(x);
    if (Math.abs(wx - this.at.x) > this.at.d * 1.8 + 6 || this.at.d > 48) return;
    if ((id === "blast" || id === "muzzle") && uniforms.uNight.value > 0.1 && this.bangs.length < 12 && !this.bangs.some((b) => Math.hypot(b[0] - x, b[1] - z) < 0.5 && Math.abs(b[2] - this.clock) < 0.08)) this.bangs.push([x, z, this.clock + Math.max(0, o.delay ?? 0), id === "blast" ? 1.7 * Math.sqrt(o.k ?? 1) : 1]);
    this.parts.emit(id, wx, this.terrain.rest(x, z) + (o.y ?? 0.08), z, { ...o, delay: Math.max(0, o.delay ?? 0) });
  }
  private puffTile(id: BurstId, t: number | undefined, o: Parameters<World["puff"]>[3] = {}) { if (t !== undefined && this.seen(t)) this.puff(id, this.grid.x(t), this.grid.z(t), o); }
  /** Rockets of gold over a place worth celebrating. */
  celebrate(t: number, colors?: number[]) {
    for (let i = 0; i < 6; i++) { const a = i * 2.4; this.puff("gold", this.grid.x(t) + Math.cos(a) * 0.5, this.grid.z(t) + Math.sin(a) * 0.5, { y: 0.5 + (i % 3) * 0.55, delay: i * 0.32, k: 1.1, colors }); }
  }
  /** The advisor's golden ring. */
  setHint(tile: number | null) {
    if (this.hint?.tile === tile || (!this.hint && tile === null)) return;
    if (this.hint) { for (const m of [this.hint.ring, this.hint.beam]) { this.scene.remove(m); (m.material as THREE.Material).dispose(); } this.hint.beam.geometry.dispose(); this.hint = null; }
    if (tile === null) return;
    const mat = (o: number) => new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(this.ringGeo, mat(0.9)), geo = new THREE.CylinderGeometry(0.5, 0.62, 2.4, 24, 1, true).translate(0, 1.2, 0), n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.fill(Math.max(0, 1 - geo.attributes.position.getY(i) / 2.4), i * 3, i * 3 + 3);
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const beam = new THREE.Mesh(geo, mat(0.4));
    (beam.material as THREE.MeshBasicMaterial).vertexColors = true;
    ring.renderOrder = beam.renderOrder = 5;
    this.scene.add(ring, beam);
    this.hint = { tile, ring, beam };
  }

  private build(c: Chunk) {
    const swap = (old: THREE.Mesh | undefined, geo: THREE.BufferGeometry | null, mat: THREE.Material, order: number): THREE.Mesh | undefined => {
      if (old) { c.group.remove(old); old.geometry.dispose(); }
      if (!geo) return undefined;
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = order;
      m.receiveShadow = this.q.shadow > 0;
      m.castShadow = this.q.shadow > 0 && order !== 1;
      c.group.add(m);
      return m;
    };
    if (c.dirtyLand) {
      const p = this.terrain.patch(c.k0, c.k1, c.j0, c.j1);
      c.land = swap(c.land, p.land, this.mats.land, 0);
      c.water = swap(c.water, p.water, this.mats.water, 1);
      c.dirtyLand = false;
    }
    if (c.dirtyProps || c.props[c.level] === undefined) {
      const b = new Builder(c.level), v = this.view, g = this.grid, at = new Map(Object.values(v.cities).map((x) => [x.tile, x]));
      const wonders = new Map<number, number>();
      // The server names only the owner of a wonder; show them at the capital.
      for (const o of Object.values(v.wonders)) if (o !== null) wonders.set(o, (wonders.get(o) ?? 0) + 1);
      for (let r = c.r0; r < c.r1; r++) for (let col = c.c0; col < c.c1; col++) {
        const t = r * g.w + col, row = v.tiles[t];
        if (!row) continue;
        const cx = g.x(t), cz = g.z(t), city = at.get(t);
        const mega = this.mega.get(t) ?? [], may = mega.length ? clearOf(mega) : null; b.grows = may && ((x, z) => may(x - cx + c.x0, z - cz));
        b.at(cx - c.x0, 0, cz, 0, 1, () => tileProps(b, this.rs, { t, mega, polar: Math.abs((g.row(t) + 0.5) / g.h - 0.5) > 0.3, at: [cx, cz, g.W], row, stone: this.stone, over: this.crossings(t), towns: [0, 1, 2, 3, 4, 5].filter((d) => { const n = g.neighbor(t, d); return n >= 0 && at.has(n); }), flag: this.color(row[8] >= 0 ? row[8] : this.view.pov ?? 0), work: this.workAt(t), near: this.around(t), city: city ? { c: city.stale ? { ...city, walls: this.walled.get(city.id) ? 1 : 0 } : city, ...this.manner(city.founder), site: this.terrain.sites.get(t) as Town, color: this.color(city.owner), wonders: city.capital ? (wonders.get(city.owner) ?? 0) : 0 } : null }, (x, z) => this.terrain.at(cx + x, cz + z), this.q.density, this.q.grass));
      }
      // Keep the simple model around for when the camera pulls back; the rest is made afresh.
      for (const l of [0, 1, 2] as Level[]) if (l !== c.level && (c.dirtyProps || l > 0)) { swap(c.props[l] ?? undefined, null, this.mats.prop, 0); c.props[l] = undefined; }
      c.props[c.level] = swap(c.props[c.level] ?? undefined, b.empty ? null : b.build(), this.mats.prop, 0) ?? null;
      if (c.dirtyProps) this.replant(c, b.plants);
      c.dirtyProps = false;
    }
  }

  /** Trees, grass, boulders: one draw call per model and chunk, however many there are. */
  private replant(c: Chunk, plants: Map<string, number[]>) {
    for (const p of c.plants) { c.group.remove(p.mesh); p.mesh.dispose(); }
    c.plants = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), k = new THREE.Vector3(), col = new THREE.Color();
    for (const [name, l] of plants) {
      const n = l.length / PLANT, geo = this.models.get(name, c.level), mesh = new THREE.InstancedMesh(geo, geo.attributes.uv ? this.mats.leaf : this.mats.prop, n);
      for (let i = 0; i < n; i++) {
        const o = i * PLANT;
        mesh.setMatrixAt(i, m.compose(at.set(l[o], l[o + 1], l[o + 2]), q.setFromAxisAngle(up, l[o + 3]), k.set(l[o + 4], l[o + 5], l[o + 4])));
        mesh.setColorAt(i, col.setRGB(l[o + 6], l[o + 7], l[o + 8]));
      }
      mesh.receiveShadow = this.q.shadow > 0;
      // Blades of grass are too thin to throw a shadow worth its cost.
      mesh.castShadow = this.q.shadow > 0 && !FINE.has(name) && (name !== "crop" || c.level > 1);
      mesh.visible = c.level > 0 || !FINE.has(name);
      c.group.add(mesh);
      c.plants.push({ mesh, name });
    }
  }
  /** Close country gets the detailed models, the horizon the simple ones. */
  private focus() {
    const g = this.grid, [a, b] = this.q.near, d = this.at.d;
    for (const c of this.chunks) {
      const w = Math.max(0, Math.hypot(g.dx(this.at.x, c.mid), (c.r0 + 4) * 1.5 - this.at.z) - 10) * 0.7 + d, slack = 1.12;
      const want: Level = w < a * (c.level === 2 ? slack : 1) ? 2 : w < b * (c.level >= 1 ? slack : 1) ? 1 : 0;
      if (want === c.level) continue;
      c.level = want;
      for (const p of c.plants) { p.mesh.geometry = this.models.get(p.name, want); p.mesh.visible = want > 0 || !FINE.has(p.name); }
    }
    const l: Level = d < a * 0.8 ? 2 : d < b ? 1 : 0;
    if (l !== this.stage.level) this.stage.relevel(l);
    // Show the best version that exists; the wanted one follows as soon as it is built.
    for (const c of this.chunks) { const show = c.props[c.level] !== undefined ? c.level : ([2, 1, 0] as Level[]).find((l) => c.props[l] !== undefined); c.props.forEach((m, l) => { if (m) m.visible = l === show; }); }
  }

  // ---------- units ----------
  private syncUnits(events: GameEvent[], snap: boolean) {
    const now = this.clock, g = this.grid;
    if (!snap) for (const e of events) {
      if (e.kind === "founded" || e.kind === "wonder" || e.kind === "built") { this.ring(e.tile, e.kind === "wonder" ? 0xffd86a : 0xfff0c0, now, e.kind === "built" ? 0.8 : 1.6); if (e.tile !== undefined && this.seen(e.tile)) { if (e.kind === "wonder") this.celebrate(e.tile); else if (e.kind === "founded") { for (let i = 0; i < 8; i++) this.puff("dust", g.x(e.tile) + Math.cos(i * 0.785) * 0.55, g.z(e.tile) + Math.sin(i * 0.785) * 0.55, { k: 1.4 }); this.puffTile("gold", e.tile, { y: 0.7, delay: 0.25 }); } else this.puffTile("dust", e.tile, { k: 1.4 }); } this.sound(e.kind === "founded" ? "found" : "build", e.tile, 0.8); }
      else if (e.kind === "city_captured") { const c = e.tile; this.ring(c, 0xff7a4c, now + 0.4, 2.2); this.sound("capture", c, 1); for (let i = 0; i < 6; i++) { this.puffTile("smoke", c, { delay: 0.3 + i * 0.35, k: 1.6, y: 0.3 }); this.puffTile("embers", c, { delay: 0.2 + i * 0.4, k: 1.3, y: 0.3 }); } this.jolt(c, 0.5); }
      else if (e.kind === "disaster") { this.ring(e.tile, 0xff5a3c, now, 1.5 + (e.data?.radius ?? 1)); this.sound("disaster", e.tile, 1); this.jolt(e.tile, 0.8); const wet = /flood|storm|tsunami|hurricane/.test(e.data?.disaster ?? ""), rad = e.data?.radius ?? 1; for (let i = 0; i < 10; i++) if (e.tile !== undefined && this.seen(e.tile)) this.puff(wet ? "splash" : i % 2 ? "smoke" : "debris", g.x(e.tile) + Math.cos(i * 2.4) * rad * 1.2 * Math.random(), g.z(e.tile) + Math.sin(i * 2.4) * rad * 1.2 * Math.random(), { delay: i * 0.14, k: 1.5 }); }
      else if (e.kind === "promoted" || e.kind === "upgraded" || e.kind === "site") { this.ring(e.tile, 0xffe28a, now, 0.9); this.puffTile("gold", e.tile, { y: 0.4, k: 0.8, n: 26 }); this.sound("sparkle", e.tile, 0.7); }
      else if (e.kind === "pillage") { this.ring(e.tile, 0xff8a3c, now, 0.8); this.sound("boom", e.tile, 0.5); this.puffTile("blast", e.tile, { k: 0.8 }); for (let i = 0; i < 4; i++) this.puffTile("smoke", e.tile, { delay: 0.15 + i * 0.3 }); }
      else if (e.kind.startsWith("mega_") && e.kind !== "mega_offer") this.heave(e, now);
      else if (e.kind === "improved" || e.kind === "road") {
        this.puffTile("dust", e.tile, { k: 1.2, n: 10 }); this.stage.toil(e.tile, now);
        const what = e.kind === "road" ? (e.data?.bridge ? "Bridge built" : "Road built") : e.text.replace(/\.$/, "");
        if (e.tile !== undefined) this.floats.push({ text: what, color: "#ffe9a8", tile: e.tile, t0: now + 0.3, dx: 0, big: false });
      }
    }
    this.stage.sync(events, snap, now, (u) => this.rank(u));
  }
  /** A mega project moves: earth and water fly along the whole of it, and the last stone is a feast. */
  private heave(e: GameEvent, now: number) {
    const g = this.grid, w = Object.values(this.view.works ?? []).find((x) => x.kind === e.data?.work && x.tiles.includes(e.tile ?? -1)), tiles = (w?.tiles ?? [e.tile]).filter((t): t is number => t !== null && t !== undefined);
    const done = e.kind === "mega_done", bad = e.kind === "mega_accident" || e.kind === "mega_drop" || e.kind === "mega_halt", gap = done ? 0.32 : 0.2;
    tiles.forEach((t, i) => {
      if (!this.seen(t)) return;
      const at = i * gap, wet = this.rs.src.terrain.terrain[this.view.tiles[t]?.[0] ?? 0]?.water;
      for (let k = 0; k < (done ? 7 : 5); k++) { const a = k * 2.4 + i, r = 0.25 + (k % 3) * 0.22; this.puff(bad ? "smoke" : wet ? "splash" : k % 2 ? "debris" : "dust", g.x(t) + Math.cos(a) * r, g.z(t) + Math.sin(a) * r, { delay: at + k * 0.09, k: done ? 1.6 : 1.25 }); }
      if (done) { this.ring(t, 0xffd86a, now + at + 0.25, 1.3); for (let k = 0; k < 3; k++) this.puffTile("gold", t, { y: 0.5 + k * 0.25, delay: at + 0.35 + k * 0.35, k: 1.25 }); }
      else if (e.kind === "mega_accident") this.puffTile("blast", t, { delay: at, k: 0.8 });
    });
    this.sound(bad ? "boom" : "build", e.tile, done ? 1 : 0.8); this.jolt(e.tile, done ? 0.7 : 0.35);
    if (done && e.tile !== undefined && this.seen(e.tile)) this.celebrate(e.tile);
    else if (!bad && e.actor === this.view.pov && e.tile !== undefined) this.floats.push({ text: e.kind === "mega_start" ? "Ground is broken" : "The work rises", color: "#ffe9a8", tile: e.tile, t0: now + 0.3, dx: 0, big: false });
  }
  private rank(u: UnitV) {
    const c = this.rs.src.units.class.find((x) => x.id === this.figures.def(u.kind)?.class);
    return c?.layer === "military" || c?.layer === "combat" ? 0 : c?.layer === "civilian" ? 2 : 1;
  }
  /** The ground trembles when something heavy lands nearby. */
  private jolt(tile: number | undefined, k: number, delay = 0) {
    if (tile === undefined || this.reduced || !this.seen(tile)) return;
    const near = 1 - Math.hypot(this.grid.dx(this.at.x, this.grid.x(tile)), this.grid.z(tile) - this.at.z) / (this.at.d * 1.2);
    if (near > 0) setTimeout(() => { this.shake = Math.max(this.shake, k * near); }, delay * 1000);
  }
  private ring(tile: number | undefined, color: number, t0: number, size: number, dur = 1.1) {
    if (tile === undefined || !this.seen(tile)) return;
    const mesh = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, depthTest: false }));
    mesh.renderOrder = 5;
    mesh.visible = false;
    this.scene.add(mesh);
    this.rings.push({ mesh, t0, dur, size, tile });
  }
  private seen = (t: number) => !!((this.view.tiles[t]?.[5] ?? 0) & VISIBLE);
  /** Sounds fade and pan with distance from what the player is looking at. */
  private sound(kind: Fx, tile: number | undefined, gain: number) {
    if (tile === undefined || !this.seen(tile)) return;
    const dx = this.grid.dx(this.at.x, this.grid.x(tile)), dz = this.grid.z(tile) - this.at.z, k = 1 - Math.hypot(dx, dz) / (this.at.d * 1.1);
    if (k > 0.05) this.hooks.fx(kind, gain * Math.min(1, k + 0.25), Math.max(-0.8, Math.min(0.8, dx / this.at.d)));
  }

  // ---------- what the HUD asks for ----------
  setMarks(m: { reach?: number[]; attack?: number[]; worked?: number[]; buy?: number[]; far?: number[] }) {
    const d = this.mark.image.data as Uint8Array;
    d.fill(0);
    const put = (l: number[] | undefined, code: number) => l?.forEach((t) => (d[t * 4] = code));
    put(m.far, MARK.far); put(m.reach, MARK.reach); put(m.worked, MARK.worked); put(m.buy, MARK.buy); put(m.attack, MARK.attack);
    this.mark.needsUpdate = true;
  }
  /** What tiles yield, drawn over the land while somebody is choosing among them. */
  yields: Map<number, number[]> | null = null;
  setRoute(steps: number[] | null, turns = 1) { this.routeLine = steps && steps.length > 1 ? { steps, turns } : null; }
  setPath(steps: number[] | null, turns = 1, hostile = false) { this.pathLine = steps && steps.length ? { steps, turns, hostile } : null; }
  select(s: { unit?: number | null; city?: number | null }) {
    this.selected = { unit: s.unit ?? null, city: s.city ?? null };
    this.trackSelection();
  }
  private trackSelection() {
    const { unit, city } = this.selected, t = unit !== null ? this.view.units[unit]?.tile : city !== null ? this.view.cities[city]?.tile : undefined;
    t === undefined ? uniforms.uSelect.value.set(-9, -9) : uniforms.uSelect.value.set(this.grid.col(t), this.grid.row(t));
  }
  lookAt(tile: number, snap = false, dist?: number) {
    this.to.x = this.at.x + this.grid.dx(this.at.x, this.grid.x(tile));
    this.to.z = this.grid.z(tile);
    if (dist) this.to.d = dist;
    if (snap || this.reduced) Object.assign(this.at, this.to);
  }
  zoom(f: number) { this.to.d = Math.min(this.maxDist, Math.max(7, this.to.d * f)); }
  setLines(on: boolean) { uniforms.uLines.value = on ? 0.55 : 0.1; }
  get center() { return this.grid.pick(this.at.x, Math.max(0, Math.min(this.grid.H - 2, this.at.z))); }
  /** Half extents of the ground in view, for the minimap frame. */
  get span() { const h = this.at.d * Math.tan((16 * Math.PI) / 180); return { x: this.at.x, z: this.at.z, hw: h * this.cam.aspect, hh: h * 1.15 }; }
  focusXZ(x: number, z: number) { this.to.x = this.at.x + this.grid.dx(this.at.x, x); this.to.z = z; }
  private get maxDist() { return Math.min(62, this.grid.W / Math.max(1, 0.86 * this.cam.aspect)); }

  // ---------- input ----------
  private listen(canvas: HTMLCanvasElement) {
    const on = <K extends keyof HTMLElementEventMap>(t: HTMLElement | Window, k: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(k, f as EventListener, o);
      this.off.push(() => t.removeEventListener(k, f as EventListener, o));
    };
    const touches = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number; moved: boolean; button: number } | null = null, pinch = 0;
    on(canvas, "contextmenu", (e) => e.preventDefault());
    on(canvas, "pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      (document.activeElement as HTMLElement | null)?.blur?.();
      touches.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      start = { x: e.offsetX, y: e.offsetY, moved: false, button: e.button };
      pinch = 0;
    });
    on(canvas, "pointermove", (e) => {
      this.pointer = { x: e.offsetX, y: e.offsetY, inside: true };
      const was = touches.get(e.pointerId);
      if (!was || !start) return;
      const now = { x: e.offsetX, y: e.offsetY };
      if (touches.size === 2) {
        const other = [...touches].find(([k]) => k !== e.pointerId)![1], d = Math.hypot(now.x - other.x, now.y - other.y);
        if (pinch) this.zoom(pinch / d);
        pinch = d;
        start.moved = true;
      } else if (start.moved || Math.hypot(now.x - start.x, now.y - start.y) > 5) {
        start.moved = true;
        const k = (2 * this.at.d * Math.tan((16 * Math.PI) / 180)) / canvas.clientHeight;
        this.to.x -= (now.x - was.x) * k; this.at.x -= (now.x - was.x) * k;
        this.to.z -= (now.y - was.y) * k * 1.25; this.at.z -= (now.y - was.y) * k * 1.25;
      }
      touches.set(e.pointerId, now);
    });
    const end = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (start && !start.moved && e.type === "pointerup" && (start.button === 0 || start.button === 2)) this.click(e.offsetX, e.offsetY, start.button, e.shiftKey);
      if (!touches.size) start = null;
    };
    on(canvas, "pointerup", end);
    on(canvas, "pointercancel", end);
    on(canvas, "pointerleave", () => { this.pointer.inside = false; });
    on(canvas, "wheel", (e) => {
      e.preventDefault();
      const before = this.ground(e.offsetX, e.offsetY), d0 = this.to.d;
      this.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0032));
      // Zoom toward the cursor.
      if (before) { const k = 1 - this.to.d / d0; this.to.x += (before.x - this.at.x) * k; this.to.z += (before.z - this.at.z) * k; }
    }, { passive: false });
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "");
    on(window, "keydown", (e) => { if (!typing() && !e.ctrlKey && !e.metaKey && !e.altKey) this.held.add(e.code); });
    on(window, "keyup", (e) => this.held.delete(e.code));
    on(window, "blur", () => this.held.clear());
  }
  private hit(x: number, y: number): Hit | undefined { return this.labels.hits.findLast((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h); }
  private ray = new THREE.Raycaster();
  private ground(px: number, py: number): THREE.Vector3 | null {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    this.ray.setFromCamera(new THREE.Vector2((px / w) * 2 - 1, 1 - (py / h) * 2), this.cam);
    const { origin: o, direction: d } = this.ray.ray, p = new THREE.Vector3();
    if (d.y > -0.05) return null;
    // Walk down through the height range until we are below the land.
    for (let y = 1.9; y >= 0; y -= 0.04) {
      p.copy(o).addScaledVector(d, (y - o.y) / d.y);
      if (p.z > -1 && p.z < this.grid.H - 1 && this.terrain.rest(p.x, p.z) >= y) return p;
    }
    return p;
  }
  private click(x: number, y: number, button: number, shift: boolean) {
    const h = this.hit(x, y), p = this.ground(x, y);
    const tile = h?.unit !== undefined ? this.view.units[h.unit]?.tile : h?.city !== undefined ? this.view.cities[h.city]?.tile : p ? this.grid.pick(p.x, p.z) : -1;
    if (tile === undefined || tile < 0) return;
    this.hooks.pick({ tile, unit: h?.unit, city: h?.city, button: button as 0 | 2, shift });
  }

  /** Whether the sky has come (or failed to). */
  private lit = false;
  /** 0: gathering what there is to draw, 1: shaders are being built, 2: drawing. */
  private primed = 0;
  private born = performance.now();
  /** Before the first picture: once the land in view stands, all shaders are built side by side while the page stays alive. */
  private prime() {
    const age = performance.now() - this.born;
    // Without the light of the sky every shader would be built a second time once it arrives, and the page would freeze for that.
    if (this.primed || (!this.lit && age < 15000) || (!this.standing() && age < 4000)) return;
    this.primed = 1;
    const go = () => { this.primed = 2; }, r = this.renderer;
    (this.post ? this.post.view.prime(r) : r.compileAsync(this.scene, this.cam)).then(go, go); setTimeout(go, 25000);
  }

  // ---------- each frame ----------
  private frame(ms: number) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0.001, (ms - this.last) / 1000 || 0.016));
    this.last = ms;
    this.clock += dt;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.adapt(dt);
    const dpr = Math.min(this.q.dpr, devicePixelRatio || 1) * this.scale, size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h || Math.abs(this.renderer.getPixelRatio() - dpr) > 0.01) { this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h, false); this.post?.size(w, h, dpr); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); }
    uniforms.uTime.value = this.reduced ? 0 : this.clock;
    this.moveCamera(dt, w, h);
    // Nearest unbuilt chunks first, within a small time slice.
    this.focus();
    const todo = this.chunks.filter((c) => c.dirtyLand || c.dirtyProps || c.props[c.level] === undefined);
    if (todo.length && (this.primed || !this.standing())) { // land out of view waits for the first picture
      const g = this.grid, d = (c: Chunk) => Math.hypot(g.dx(this.at.x, c.mid), (c.r0 + 4) * 1.5 - this.at.z);
      todo.sort((a, b) => d(a) - d(b));
      const t0 = performance.now();
      for (const c of todo) { this.build(c); if (performance.now() - t0 > (this.primed ? 14 : 70)) break; }
    }
    const W = this.grid.W;
    for (const c of this.chunks) c.group.position.x = c.x0 + W * Math.round((this.at.x - c.mid) / W);
    for (const m of this.sheets) m.position.x = this.at.x;
    if (this.fog.left > 0) this.stepFog(dt);
    this.animate(dt);
    if (this.primed < 2) { this.prime(); return; }
    if (this.post) { this.post.mood(this.snow.now * (1 + 0.45 * this.frost.now), this.war ? 1 : 0); this.post.render(); } else this.renderer.render(this.scene, this.cam);
    this.drawLabels(w, h);
  }
  /**
   * Quietly lowers the render resolution when the machine cannot keep up. When that makes nothing faster, the screen
   * itself is slow (30 Hz, a remote desktop, power saving), and the sharp picture comes back for good.
   */
  private adapt(dt: number) {
    if (this.clock < 3 || document.hidden || this.settled) return;
    this.slow = this.slow * 0.97 + dt * 0.03; this.judged += dt;
    if (this.before && this.judged > 4) { if (this.slow > this.before * 0.93) { this.scale += 0.1; this.settled = true; } this.before = 0; }
    if (!this.before && this.slow > 0.034 && this.scale > 0.55) { this.before = this.slow; this.judged = 0; this.scale -= 0.1; }
  }
  private moveCamera(dt: number, w: number, h: number) {
    const s = this.to.d * 0.85 * dt, k = this.held, { x, y, inside } = this.pointer, e = this.edgePan && inside;
    if (k.has("ArrowLeft") || k.has("KeyA") || (e && x < 6)) this.to.x -= s;
    if (k.has("ArrowRight") || k.has("KeyD") || (e && x > w - 6)) this.to.x += s;
    if (k.has("ArrowUp") || k.has("KeyW") || (e && y < 6)) this.to.z -= s;
    if (k.has("ArrowDown") || k.has("KeyS") || (e && y > h - 6)) this.to.z += s;
    this.to.z = Math.max(0, Math.min(this.grid.H - 2, this.to.z));
    this.to.d = Math.min(this.maxDist, this.to.d);
    const f = 1 - Math.exp(-dt * 11);
    this.at.x += (this.to.x - this.at.x) * f; this.at.z += (this.to.z - this.at.z) * f; this.at.d += (this.to.d - this.at.d) * f;
    // Closer means lower: a portrait of the land up close, a map from afar.
    const u = Math.min(1, Math.max(0, this.at.d - 7) / 40), pitch = (44 + 22 * Math.sqrt(u)) * (Math.PI / 180);
    this.cam.position.set(this.at.x, Math.sin(pitch) * this.at.d, this.at.z + Math.cos(pitch) * this.at.d);
    this.cam.lookAt(this.at.x, 0.2, this.at.z);
    if (this.shake > 0.005) { const q = this.shake * this.at.d * 0.012; this.cam.position.x += Math.sin(this.clock * 61) * q; this.cam.position.y += Math.sin(this.clock * 47) * q; this.shake *= Math.exp(-dt * 5); }
    this.cam.updateMatrixWorld();
    uniforms.uFar.value = Math.min(1, Math.max(0, (this.at.d - 18) / 26));
    const r = Math.min(34, this.at.d * 0.95), sh = this.sun.shadow.camera;
    this.sun.target.position.set(this.at.x, 0, this.at.z - this.at.d * 0.08);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.storms.dir, 48);
    if (this.q.shadow && Math.abs(sh.right - r) > 0.5) { sh.left = -r; sh.right = r; sh.top = r; sh.bottom = -r; sh.near = 1; sh.far = 90; sh.updateProjectionMatrix(); }
    if (inside) {
      const p = this.hit(x, y) ? null : this.ground(x, y), t = p ? this.grid.pick(p.x, p.z) : -1;
      if (t !== this.hoverTile) { this.hoverTile = t; t < 0 ? uniforms.uHover.value.set(-9, -9) : uniforms.uHover.value.set(this.grid.col(t), this.grid.row(t)); this.hooks.hover(t); }
    }
  }
  private stepFog(dt: number) {
    const f = this.fog, k = 1 - Math.exp(-dt * 5), d = f.tex.image.data as Uint8Array;
    f.left -= dt;
    const done = f.left <= 0;
    for (let i = 0; i < f.map.length; i++) {
      for (let c = 0; c < 2; c++) {
        const j = i * 2 + c;
        // The page burns away at a steady pace, once the ripple has reached this spot.
        if (!done && !c && f.goal[j] > f.now[j]) { if ((f.wait[i] -= dt) > 0) continue; f.now[j] = Math.min(f.goal[j], f.now[j] + dt * 0.95); f.heat[i] = 1; }
        else f.now[j] = done ? f.goal[j] : f.now[j] + (f.goal[j] - f.now[j]) * k;
        d[i * 4 + c] = f.now[j] * 255;
      }
      if (f.heat[i] > 0) { f.heat[i] = done ? 0 : Math.max(0, f.heat[i] - dt * 1.15); d[i * 4 + 2] = f.heat[i] * 255; }
    }
    f.tex.needsUpdate = true;
  }
  /** The copy of world x closest to the camera. */
  private near = (x: number) => this.at.x + this.grid.dx(this.at.x, x);

  /** After dark: towns throw light on the land around them, sentries sit by a fire, trains carry headlamps, and fireflies come out of the woods. */
  private lamps(dt: number) {
    const night = uniforms.uNight.value, g = this.grid, fires: [number, number][] = [], out: [number, number, number, number, number][] = [];
    if (night > 0.04) {
      const reach = this.at.d * 1.15 + 3, far = (x: number, z: number) => Math.hypot(x - this.at.x, z - this.at.z);
      for (const c of Object.values(this.view.cities)) { const x = this.near(g.x(c.tile)), z = g.z(c.tile), d = far(x, z); if (d < reach) out.push([d, x, z, 1.25 + Math.min(0.75, c.pop * 0.035), 0.55 + Math.min(0.5, c.pop * 0.02) + (this.view.players[c.owner]?.era ?? 0) * 0.05]); }
      for (const [t, l] of this.mega) for (const m of l) for (const [lx, lz, r, k] of lights(m)) { const x = this.near(g.x(t) + lx), z = g.z(t) + lz, d = far(x, z); if (d < reach) out.push([d + 0.5, x, z, r, k]); }
      this.bangs = this.bangs.filter((b) => this.clock - b[2] < 0.45);
      for (const [x, z, t, k] of this.bangs) if (this.clock >= t) out.push([-1, this.near(x), z, Math.min(0.99, 0.8 * k), 2.6 * k * (1 - (this.clock - t) / 0.45) ** 2]);
      for (const [x, z, a] of this.trains.beams) { const d = far(x, z); if (d < reach) out.push([d * 0.5, x, z, -2.1, a]); }
      if (this.at.d < 30) for (const u of Object.values(this.view.units)) if (u.fortified && !u.embarked && this.seen(u.tile)) {
        const x = g.x(u.tile) + 0.3, z = g.z(u.tile) + 0.34, X = this.near(x), d = far(X, z); if (d > reach) continue;
        fires.push([x, z]); out.push([d + 1, X, z, 0.95, 1.9 + 0.25 * Math.sin(this.clock * 9 + u.id) + 0.15 * Math.sin(this.clock * 23 + u.id * 3)]);
        if (night > 0.4 && Math.random() < dt * 9) { this.puff("campfire", x, z, { y: 0.03 }); if (Math.random() < 0.2) this.puff("embers", x, z, { y: 0.06, k: 0.35, n: 1 }); }
      }
      if (night > 0.5 && this.at.d < 26 && this.snow.now < 0.15 && !this.reduced && Math.random() < dt * 16) {
        const t = g.pick((((this.at.x + (Math.random() - 0.5) * this.at.d * 1.3) % g.W) + g.W) % g.W, this.at.z + (Math.random() - 0.6) * this.at.d), f = t >= 0 && this.view.tiles[t] ? this.rs.src.terrain.feature[this.view.tiles[t]![2]]?.id : "";
        if (f && /forest|jungle|marsh|oasis/.test(f) && this.seen(t)) this.puff("fireflies", g.x(t) + (Math.random() - 0.5) * 1.5, g.z(t) + (Math.random() - 0.5) * 1.5, { y: 0.1 + Math.random() * 0.4 });
      }
      out.sort((a, b) => a[0] - b[0]);
    }
    if (fires.length && !this.hearths) { const b = new Builder(2); hearth(b); this.hearths = new THREE.InstancedMesh(b.build(), this.mats.prop, 64); this.hearths.frustumCulled = false; this.scene.add(this.hearths); }
    if (this.hearths) {
      const k = Math.min(1, night * 2.5), m = new THREE.Matrix4(); this.hearths.count = Math.min(64, fires.length);
      for (let i = 0; i < this.hearths.count; i++) this.hearths.setMatrixAt(i, m.makeScale(k, k, k).setPosition(this.near(fires[i][0]), this.terrain.rest(fires[i][0], fires[i][1]), fires[i][1]));
      if (this.hearths.count) this.hearths.instanceMatrix.needsUpdate = true;
    }
    const l = uniforms.uLamp.value as THREE.Vector4[]; uniforms.uLamps.value = Math.min(l.length, out.length);
    for (let i = 0; i < uniforms.uLamps.value; i++) l[i].set(out[i][1], out[i][2], out[i][3], out[i][4]);
  }

  private animate(dt: number) {
    const now = this.clock, g = this.grid, T = this.terrain;
    this.trackSelection();
    this.snow.now += (this.snow.goal - this.snow.now) * Math.min(1, dt * 0.7);
    uniforms.uSnow.value = this.snow.now; uniforms.uFrost.value = this.frost.now += (this.frost.goal - this.frost.now) * Math.min(1, dt * 0.5);
    uniforms.uFall.value = this.fall.now += (this.fall.goal - this.fall.now) * Math.min(1, dt * 0.7);
    this.storms.tick(dt, now, this.at, this.cam);
    const mood = this.storms.light;
    this.sun.color.copy(this.storms.sun);
    this.sun.intensity = (4.1 - this.snow.now * 1.15 - this.frost.now * 0.75) * mood.power;
    this.scene.environmentIntensity = 0.62 * mood.fill;
    uniforms.uSun.value.copy(this.storms.dir); uniforms.uSunPow.value = (this.sun.color.g * this.sun.intensity * this.storms.dir.y) / Math.PI;
    this.sky.color.setHex(0xcfe2f6).multiply(uniforms.uDay.value); this.lamps(dt);
    this.sky.intensity = this.fill * (1 + this.snow.now * 0.2) * mood.fill;
    this.parts.tick(now, (this.el.clientHeight * this.renderer.getPixelRatio()) / (2 * Math.tan((16 * Math.PI) / 180)));
    if (this.sky2) { this.sky2.weather.tick(dt, now, this.at.x, this.at.z, this.at.d); this.sky2.clouds.tick(this.at.x, this.at.z, this.at.d); }
    this.wild.tick(this.reduced ? 0 : dt, now, this.at.x, this.at.z, this.at.d);
    // Springs steam, the volcano smokes, light dances over the ice.
    if ((this.scan -= dt) < 0) {
      this.scan = 1.5; this.breaths = []; this.soundscape();
      const feats = this.rs.src.terrain.feature;
      this.view.tiles.forEach((row, t) => { const l = row && row[2] >= 0 ? BREATH[feats[row[2]].id] : undefined; if (l && this.seen(t) && Math.hypot(this.near(g.x(t)) - this.at.x, g.z(t) - this.at.z) < this.at.d * 1.1 + 4) for (const e of l) this.breaths.push([t, e]); });
    }
    if (this.at.d < 40) for (const [t, e] of this.breaths) if (Math.random() < dt / e.every) { const [x, y, z] = e.at[Math.floor(Math.random() * e.at.length)]; this.puff(e.id, g.x(t) + x + (Math.random() - 0.5) * 0.12, g.z(t) + z + (Math.random() - 0.5) * 0.1, { y, k: e.k ?? 1, ...(e.n ? { n: e.n } : {}) }); }
    // Hearths: every city in sight breathes a little smoke.
    if ((this.chimney -= dt) < 0 && this.at.d < 34) {
      this.chimney = 0.35;
      for (const c of Object.values(this.view.cities)) if (this.seen(c.tile)) { const q = Math.random() * 6.28, m = 0.2 + Math.random() * 0.35; this.puff("chimney", g.x(c.tile) + Math.cos(q) * m, g.z(c.tile) + Math.sin(q) * m, { y: 0.28 }); if (c.loyalty < 40 || c.hp < c.hp_max * 0.6) this.puff("smoke", g.x(c.tile) + Math.cos(q) * m, g.z(c.tile) + Math.sin(q) * m, { y: 0.2, n: 2, k: 0.9 }); }
    }
    if (this.hint) { const h = this.hint, x = this.near(g.x(h.tile)), z = g.z(h.tile), y = T.rest(g.x(h.tile), z) + 0.1; h.ring.position.set(x, y, z); h.beam.position.set(x, y, z); h.ring.scale.setScalar(0.78 + 0.09 * Math.sin(now * 3)); (h.beam.material as THREE.MeshBasicMaterial).opacity = 0.32 + 0.12 * Math.sin(now * 3); }
    this.stage.tick(dt, now); this.trains.tick(this.reduced ? 0 : dt, now); this.ringUnits();
    this.trail?.render(this.renderer, this.at);
    this.rings = this.rings.filter((r) => {
      const u = (now - r.t0) / r.dur;
      if (u >= 1) { this.scene.remove(r.mesh); (r.mesh.material as THREE.Material).dispose(); return false; }
      r.mesh.visible = u >= 0;
      if (u >= 0) { r.mesh.position.set(this.near(g.x(r.tile)), T.rest(g.x(r.tile), g.z(r.tile)) + 0.12, g.z(r.tile)); r.mesh.scale.setScalar(0.2 + r.size * (1 - (1 - u) ** 3)); (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.9; }
      return true;
    });
  }

  // ---------- 2D layer ----------
  private v3 = new THREE.Vector3();
  private project(x: number, y: number, z: number, w: number, h: number) {
    this.v3.set(this.near(x), y, z).project(this.cam);
    return this.v3.z > 1 ? null : { x: (this.v3.x * 0.5 + 0.5) * w, y: (0.5 - this.v3.y * 0.5) * h };
  }
  private ringUnits() {
    if (!this.halos) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -60 });
      this.halos = new THREE.InstancedMesh(new THREE.RingGeometry(0.94, 1, 56).rotateX(-Math.PI / 2), mat, 900);
      this.halos.frustumCulled = false; this.halos.renderOrder = 3; this.scene.add(this.halos);
      // Enemies stand inside a ring of blades: a shape, so no colour can be mistaken for it.
      const pt: number[] = [], N = 12, at = (a: number, r: number) => pt.push(Math.cos(a) * r, 0, Math.sin(a) * r);
      for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, w = 0.15; at(a + w, 1); at(a - w, 1); at(a, 0.8); at(a - w, 1); at(a + w, 1); at(a, 1.07); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pt, 3));
      const red = mat.clone(); red.color.set(0xff2010); red.side = THREE.DoubleSide; red.opacity = 0.95;
      this.spikes = new THREE.InstancedMesh(geo, red, 450); this.spikes.frustumCulled = false; this.spikes.renderOrder = 4; this.scene.add(this.spikes);
    }
    const m = new THREE.Matrix4(), lean = new THREE.Matrix4(), c = new THREE.Color(), H = this.halos;
    let n = 0, k = 0;
    for (const f of this.stage.figs.values()) {
      if (n > 896 || !f.mesh.visible || f.air || f.dieAt < Infinity || this.clock < f.clash[1]) continue; // nobody needs a ring in the thick of it
      const x = this.near(f.x), foe = this.foes.has(f.v.owner), put = (r: number, col: number) => { H.setMatrixAt(n, m.makeScale(r, 1, r).premultiply(lean)); H.setColorAt(n++, c.set(col)); };
      // The ring lies along the slope, just clear of the highest ground it crosses.
      let ax = 0, az = 0, y = 0.03;
      if (!f.sea) {
        const h = COMPASS.map(([dx, dz]) => this.terrain.rest(f.x + dx, f.z + dz));
        COMPASS.forEach(([dx, dz], i) => { ax += dx * h[i]; az += dz * h[i]; }); ax /= 1.21; az /= 1.21;
        y = this.terrain.rest(f.x, f.z); COMPASS.forEach(([dx, dz], i) => { y = Math.max(y, h[i] - ax * dx - az * dz); }); y += 0.03;
      }
      lean.set(1, 0, 0, x, ax, 1, az, y, 0, 0, 1, f.z, 0, 0, 0, 1);
      put(0.52, this.color(f.v.owner));
      if (foe && k < 450) this.spikes.setMatrixAt(k++, m.makeRotationY(this.clock * 0.25).scale(this.v3.set(0.74, 1, 0.74)).premultiply(lean));
    }
    this.spikes.count = k; this.spikes.instanceMatrix.needsUpdate = true;
    H.count = n; H.instanceMatrix.needsUpdate = true; if (H.instanceColor) H.instanceColor.needsUpdate = true;
  }
  private drawLabels(w: number, h: number) {
    const L = this.labels, v = this.view, g = this.grid, T = this.terrain, d = this.at.d, me = v.pov;
    L.begin(w, h);
    const onScreen = (p: { x: number; y: number } | null) => p && p.x > -90 && p.x < w + 90 && p.y > -40 && p.y < h + 60;
    const tilePt = (t: number, up = 0) => this.project(g.x(t), T.rest(g.x(t), g.z(t)) + up, g.z(t), w, h);
    if (this.showResources && d < 36) {
      // Fields and herds are plain to see; their signs only come out for those who look for land to use.
      const hand = this.selected.unit !== null ? this.figures.def(v.units[this.selected.unit]?.kind ?? "")?.class : "", survey = this.selected.city !== null || hand === "settler" || hand === "builder" || hand === "engineer";
      const { hw, hh } = this.span, r = d < 14 ? 15 : d < 24 ? 12.5 : 9.5;
      for (let row = Math.max(0, Math.floor((this.at.z - hh * 1.6) / 1.5)); row <= Math.min(g.h - 1, (this.at.z + hh * 1.3) / 1.5); row++)
        for (let c = Math.floor((this.at.x - hw * 1.4) / 1.732); c <= (this.at.x + hw * 1.4) / 1.732; c++) {
          const t = g.at(c, row), ti = t >= 0 ? v.tiles[t] : null;
          if (!ti || (ti[3] < 0 && !(ti[5] & SITE))) continue;
          const res = this.rs.src.terrain.resource[ti[3]]; if (res?.kind === "bonus" && !survey) continue;
          const p = this.project(g.x(t) + 0.55, T.rest(g.x(t), g.z(t)), g.z(t) + 0.38, w, h);
          if (!p || !onScreen(p)) continue;
          L.ctx.globalAlpha = ti[5] & VISIBLE ? 1 : 0.6;
          res ? L.pin(res.icon, res.kind, p.x, p.y, res.kind === "bonus" ? r * 0.7 : r * 0.9) : L.pin("relic", "site", p.x, p.y, r);
          L.ctx.globalAlpha = 1;
        }
    }
    if (this.yields && d < 34) {
      const s = d < 13 ? 17 : d < 22 ? 14 : 11, towns = new Set(Object.values(v.cities).map((c) => c.tile));
      for (const [t, y] of this.yields) {
        if (towns.has(t)) continue;
        const p = this.project(g.x(t), T.rest(g.x(t), g.z(t)), g.z(t) + 0.12, w, h);
        if (p && onScreen(p)) L.worth(y, p.x, p.y, s);
      }
    }
    if (this.routeLine) L.path(this.routeLine.steps.map((t) => tilePt(t, 0.1)), this.routeLine.turns, false, true);
    if (this.pathLine) {
      const pts = this.pathLine.steps.map((t) => tilePt(t, 0.1));
      L.path(pts, this.pathLine.turns, this.pathLine.hostile);
    }
    const inCity = new Map<number, UnitV[]>();
    const cityAt = new Map<number, CityV>();
    for (const c of Object.values(v.cities)) cityAt.set(c.tile, c);
    const badge = (f: Fig, x: number, y: number, r: number, stack: number) => {
      const u = f.v, own = u.owner === me, def = this.figures.def(u.kind), cls = this.rs.src.units.class.find((c) => c.id === def?.class);
      const b: Badge = {
        id: u.id, icon: cls?.icon ?? "star", color: css(this.color(u.owner)), ink: inkOn(this.color(u.owner)), hp: u.hp, own, foe: this.foes.has(u.owner) || v.players[u.owner]?.kind === "free", idle: own && (u.moves ?? 1) <= 0,
        order: u.order ? ({ goto: "arrow", sleep: "sleep", fortify: "shield", heal: "heart", explore: "compass", automate: "gear", road: "road" } as Record<string, string>)[u.order.t] : u.fortified ? "shield" : null,
        stars: u.formation, selected: this.selected.unit === u.id, stack,
      };
      L.badge(b, x, y, r);
    };
    const R = d < 14 ? 15 : d < 26 ? 12.5 : 9.5;
    for (const f of this.stage.figs.values()) {
      if (f.dieAt < Infinity) continue;
      if (f.hidden && !f.legs.length) { const l = inCity.get(f.v.tile); l ? l.push(f.v) : inCity.set(f.v.tile, [f.v]); continue; }
      const p = this.project(f.x, f.y + (f.air ? 1.12 : f.ride === "ship" ? 0.86 : f.ride === "horse" ? 0.9 : 0.76), f.z, w, h);
      if (p && onScreen(p) && (d < 44 || this.rank(f.v) === 0)) badge(f, p.x, p.y, R, 1);
    }
    for (const c of Object.values(v.cities)) {
      const p = this.project(g.x(c.tile), T.rest(g.x(c.tile), g.z(c.tile)) + 1.02, g.z(c.tile), w, h);
      if (!p || !onScreen(p)) continue;
      const col = this.color(c.owner), k = d < 24 ? 1 : d < 40 ? 0.88 : 0.76, cur = c.current;
      L.banner({
        id: c.id, name: c.name, pop: c.pop, color: css(col), ink: inkOn(col), own: c.owner === me, foe: this.foes.has(c.owner), capital: c.capital, hp: (100 * c.hp) / c.hp_max, walls: c.walls > 0,
        growth: c.growth_need ? Math.max(0, Math.min(100, (100 * (c.food ?? 0)) / c.growth_need)) : 0,
        progress: cur ? Math.min(100, cur.progress / Math.max(1, cur.cost)) : 0, build: c.owner === me && c.queue ? (cur ? (cur.item.t === "unit" ? "helmet" : "hammer") : "question") : null,
        stale: !!c.stale, warn: c.blockaded ? "ship" : c.loyalty < 40 ? "flame" : null, selected: this.selected.city === c.id, flag: flagImage(this.rs.src.civs[v.players[c.owner]?.civ]?.flag),
      }, p.x, p.y, k);
      const inside = inCity.get(c.tile);
      if (inside) inside.slice(0, 5).forEach((u, i) => badge(this.stage.figs.get(u.id)!, p.x + (i - (Math.min(5, inside.length) - 1) / 2) * (R * 2 + 4), p.y + R * 1.45, R * 0.86, 1));
    }
    this.floats = this.floats.filter((f) => {
      const age = (this.clock - f.t0) / (f.big ? 1.7 : 1.4);
      if (age >= 1) return false;
      const p = age >= 0 ? tilePt(f.tile, 0.8) : null;
      if (p) L.float(f.text, f.color, p.x + f.dx, p.y, age, f.big);
      return true;
    });
  }
}
