// Weather you can point at: fronts that drift over the map with their own clouds, rain, snow, sand
// and lightning, and the rare signs in the sky that change the light for everyone.
import * as THREE from "three";
import type { View } from "../types";
import type { Grid } from "./hex.ts";
import { DAY, FORENOON, hourNow, lightAt, type Mood, sunAt } from "./daylight.ts";
import { AIR, uniforms } from "./shade.ts";

const KIND: Record<string, number> = { rain: 0, thunderstorm: 1, blizzard: 2, sandstorm: 3, fog: 4 };
export const FRONTS = 8;
interface F { kind: number; tile: number; until: number; r: number; x: number; z: number; tx: number; tz: number; a: number; goal: number; box: THREE.Mesh | null }

/** How the light falls under each sign; it overrules the hour. */
const MOODS: Record<string, Mood> = {
  eclipse: { sun: 0xffb27a, power: 0.13, fill: 0.34, night: 1, swell: 1.2, day: 0x6a6884, dusk: 0.5 },
  blood_moon: { sun: 0xff5a40, power: 0.24, fill: 0.34, night: 0.9, swell: 1.35, day: 0xa8505a, dusk: 0.6 },
  comet: { sun: 0xbfd4ff, power: 0.46, fill: 0.56, night: 0.6, swell: 1, day: 0x8c9cc4, dusk: 0 },
  star_rain: { sun: 0x9db8ff, power: 0.34, fill: 0.40, night: 0.9, swell: 0.8, day: 0x6c7cb0, dusk: 0 },
  aurora: { sun: 0xa9f0d6, power: 0.36, fill: 0.42, night: 0.85, swell: 0.9, day: 0x66a09c, dusk: 0 },
};

/** Lumpy noise that repeats, for looking through clouds. */
function lumps(): THREE.Data3DTexture {
  const S = 48, d = new Uint8Array(S * S * S), rnd = (x: number, y: number, z: number, n: number, k: number) => { const m = (v: number) => ((v % n) + n) % n, s = Math.sin(m(x) * 127.1 + m(y) * 311.7 + m(z) * 74.7 + k * 19.3) * 43758.5453; return s - Math.floor(s); };
  const soft = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, y: number, z: number, n: number) => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = soft(x - i), v = soft(y - j), w = soft(z - k); let s = 0; for (let c = 0; c < 8; c++) { const a = c & 1, b = (c >> 1) & 1, e = c >> 2; s += rnd(i + a, j + b, k + e, n, 1) * (a ? u : 1 - u) * (b ? v : 1 - v) * (e ? w : 1 - w); } return s; };
  const cells = (n: number, k: number) => { const p = new Float32Array(n * n * n * 3); for (let i = 0; i < n * n * n; i++) { const x = i % n, y = Math.floor(i / n) % n, z = Math.floor(i / n / n); p[i * 3] = rnd(x, y, z, n, k); p[i * 3 + 1] = rnd(x, y, z, n, k + 1); p[i * 3 + 2] = rnd(x, y, z, n, k + 2); } return (x: number, y: number, z: number) => { const i = Math.floor(x), j = Math.floor(y), l = Math.floor(z); let m = 9; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) { const X = i + a, Y = j + b, Z = l + c, o = ((((Z % n) + n) % n) * n * n + (((Y % n) + n) % n) * n + (((X % n) + n) % n)) * 3, dx = X + p[o] - x, dy = Y + p[o + 1] - y, dz = Z + p[o + 2] - z; m = Math.min(m, dx * dx + dy * dy + dz * dz); } return Math.max(0, 1 - Math.sqrt(m)); }; };
  const big = cells(4, 3), small = cells(9, 11);
  for (let z = 0, o = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++, o++) { const u = x / S, v = y / S, w = z / S; d[o] = 255 * Math.min(1, value(u * 4, v * 4, w * 4, 4) * 0.42 + big(u * 4, v * 4, w * 4) * 0.42 + small(u * 9, v * 9, w * 9) * 0.26); }
  const t = new THREE.Data3DTexture(d, S, S, S);
  t.format = THREE.RedFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
/** Where each kind's cloud hangs, its colours in light and shade, thickness, and how fast it churns. */
const BANK: Record<number, { y: [number, number]; lit: number; dark: number; dense: number; most: number; churn: number } | undefined> = {
  0: { y: [2.6, 4.2], lit: 0xe9eef3, dark: 0x55616f, dense: 3.2, most: 0.86, churn: 0.05 },
  1: { y: [2.6, 4.7], lit: 0xaab4c4, dark: 0x181e29, dense: 5.5, most: 0.97, churn: 0.09 },
  2: { y: [1.5, 3.3], lit: 0xf4f8ff, dark: 0x9fb0c4, dense: 2.2, most: 0.62, churn: 0.3 },
  3: { y: [0.7, 2.7], lit: 0xe0ac64, dark: 0x6f4119, dense: 2.6, most: 0.80, churn: 0.42 },
};
const BOX_VERT = `varying vec3 vP; void main(){ vec4 w = modelMatrix*vec4(position, 1.); vP = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;

export class Storms {
  private list: F[] = [];
  private omen = "";
  private mood: Mood = { ...DAY };
  private tone = new THREE.Color(DAY.sun);
  /** Whether days pass; otherwise it is always forenoon. */
  days = false;
  /** Holds the clock at an hour, for pictures. */
  hour: number | null = null;
  readonly dir = sunAt(FORENOON, new THREE.Vector3());
  private want = new THREE.Vector3();
  private noise: THREE.Data3DTexture | null = null;
  private box = new THREE.BoxGeometry(1, 1, 1);
  private rain: THREE.Mesh | null = null;
  private bolt: THREE.Mesh;
  private next = 2;
  private flash = 0;
  private struck = -9;
  private veils: THREE.Group | null = null;
  private stars: THREE.Mesh | null = null;
  private lit = { stars: 0, aurora: 0 };
  /** How rough it is where the player is looking, 0 to 1. */
  gale = 0;
  constructor(private o: { scene: THREE.Scene; grid: Grid; near: (x: number) => number; drops: number; steps: number; calm: boolean; thunder: (tile: number, power: number, delay: number) => void }) {
    this.bolt = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 5.6, 8), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.bolt.visible = false; this.bolt.frustumCulled = false; this.bolt.renderOrder = 9;
    o.scene.add(this.bolt);
  }
  get sun() { return this.tone; }
  get light() { return this.mood; }
  /** How hard it rains over a spot, 0 to 1. */
  rainAt(x: number, z: number) { let k = 0; for (const f of this.list) if (f.kind <= 1) { const d = Math.hypot(this.o.grid.dx(f.x, x), f.z - z) / f.r; k = Math.max(k, f.a * (f.kind ? 1 : 0.6) * Math.max(0, Math.min(1, (1.25 - d) * 2.2))); } return k; }

  sync(v: View, snap: boolean) {
    const g = this.o.grid, left = new Set(this.list.filter((f) => f.goal > 0));
    for (const s of v.sky ?? []) {
      const kind = KIND[s.kind];
      if (kind === undefined) continue;
      const x = g.x(s.tile), z = g.z(s.tile);
      const f = [...left].filter((q) => q.kind === kind && q.until === s.until).sort((a, b) => Math.hypot(g.dx(a.tx, x), a.tz - z) - Math.hypot(g.dx(b.tx, x), b.tz - z))[0];
      if (f) { left.delete(f); f.tx = f.x + g.dx(f.x, x); f.tz = z; f.r = s.radius; f.tile = s.tile; continue; }
      if (this.list.length < FRONTS) this.list.push({ kind, tile: s.tile, until: s.until, r: s.radius, x, z, tx: x, tz: z, a: snap ? 1 : 0, goal: 1, box: null });
    }
    for (const f of left) f.goal = 0;
    this.omen = v.omen && v.omen[1] > v.turn ? v.omen[0] : "";
    if (snap) { const m = MOODS[this.omen] ?? lightAt(this.time); sunAt(this.time, this.dir); this.mood = { ...m }; this.tone.setHex(m.sun); uniforms.uDay.value.setHex(m.day); }
  }

  private get time() { return this.hour ?? (this.days ? hourNow() : FORENOON); }

  tick(dt: number, now: number, at: { x: number; z: number; d: number }, cam: THREE.Camera) {
    const u = uniforms, k = 1 - Math.exp(-dt * 0.8), m = MOODS[this.omen] ?? lightAt(this.time), M = this.mood;
    this.dir.lerp(sunAt(this.time, this.want), k).normalize();
    M.power += (m.power - M.power) * k; M.fill += (m.fill - M.fill) * k; M.night += (m.night - M.night) * k; M.swell += (m.swell - M.swell) * k; M.dusk += (m.dusk - M.dusk) * k;
    this.tone.lerp(new THREE.Color(m.sun), k); u.uDay.value.lerp(new THREE.Color(m.day), k);
    u.uNight.value = M.night; u.uDusk.value = M.dusk;
    let n = 0; this.gale = 0;
    for (const f of this.list) {
      f.a += (f.goal - f.a) * (1 - Math.exp(-dt * 0.9));
      f.x += (f.tx - f.x) * (1 - Math.exp(-dt * 0.35)); f.z += (f.tz - f.z) * (1 - Math.exp(-dt * 0.35));
      const R = (f.r + 0.6) * 1.62, X = this.o.near(f.x);
      (u.uStorm.value[n++] as THREE.Vector4).set(f.x, f.z, R, f.kind * 2 + Math.min(0.99, f.a));
      const d = Math.hypot(X - at.x, f.z - at.z);
      if (f.kind !== 4) this.gale = Math.max(this.gale, f.a * Math.max(0, 1 - Math.max(0, d - R * 0.7) / 5) * [0.35, 0.8, 1, 0.9][f.kind]);
      this.bank(f, X, R, at, d);
    }
    u.uStorms.value = n; u.uGale.value += (Math.max(this.gale, u.uFrost.value * 0.6) - u.uGale.value) * Math.min(1, dt * 1.5);
    u.uSwell.value = (M.swell + u.uGale.value * 0.9) * (1 - 0.35 * u.uFrost.value);
    for (const f of this.list.filter((q) => q.goal === 0 && q.a < 0.02)) if (f.box) { this.o.scene.remove(f.box); (f.box.material as THREE.Material).dispose(); }
    this.list = this.list.filter((q) => q.goal > 0 || q.a >= 0.02);
    this.fall(at, uniforms.uFrost.value > 0.03 || this.list.some((f) => f.kind !== 4));
    this.lightning(dt, now, at, cam);
    this.signs(dt, now, at);
  }

  private bank(f: F, x: number, R: number, at: { x: number; z: number; d: number }, dist: number) {
    const b = BANK[f.kind];
    if (!b || !this.o.steps) return;
    if (!f.box) {
      this.noise ??= lumps();
      f.box = new THREE.Mesh(this.box, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uTime: uniforms.uTime, uSun: uniforms.uSun, uFlash: uniforms.uFlash, uNight: uniforms.uNight, tN: { value: this.noise }, uAt: { value: new THREE.Vector4() }, uY: { value: new THREE.Vector2(...b.y) }, uLit: { value: new THREE.Color(b.lit) }, uDark: { value: new THREE.Color(b.dark) }, uK: { value: new THREE.Vector4(b.dense, b.most, b.churn, 0) }, uLook: { value: new THREE.Vector3() } },
        vertexShader: BOX_VERT,
        fragmentShader: /* glsl */ `precision highp sampler3D;
          uniform sampler3D tN; uniform float uTime, uNight; uniform vec3 uSun, uLit, uDark, uLook; uniform vec4 uAt, uK, uFlash; uniform vec2 uY; varying vec3 vP;
          // uAt: centre x, z, radius, amount. uK: density, most cover, churn.
          float dens(vec3 p, bool fine){
            vec2 q = p.xz - uAt.xy; float r = length(q)/uAt.z, h = (p.y - uY.x)/(uY.y - uY.x);
            float body = (1. - smoothstep(.35, 1.02, r))*smoothstep(0., .16, h)*(1. - smoothstep(.45, 1., h + r*.25)); if (body <= 0.) return 0.;
            vec3 s = p*vec3(.115,.17,.115) + vec3(uTime*uK.z*.16, -uTime*uK.z*.02, uTime*uK.z*.05); float n = texture(tN, s).r;
            if (fine) n = n*.72 + texture(tN, s*3.1 + vec3(uTime*uK.z*.12, 0., 0.)).r*.28;
            return smoothstep(0., .34, n - .53 + body*.24)*body;
          }
          void main(){
            vec3 o = cameraPosition, d = normalize(vP - o), lo = vec3(uAt.x - uAt.z, uY.x, uAt.y - uAt.z), hi = vec3(uAt.x + uAt.z, uY.y, uAt.y + uAt.z);
            vec3 a = (lo - o)/d, b = (hi - o)/d, mn = min(a, b), mx = max(a, b); float t0 = max(0., max(mn.x, max(mn.y, mn.z))), t1 = min(mx.x, min(mx.y, mx.z)); if (t1 <= t0) discard;
            float st = (t1 - t0)/float(STEPS), jig = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715)))), T = 1.; vec3 c = vec3(0.);
            for (int i=0;i<STEPS;i++){
              vec3 p = o + d*(t0 + (float(i) + jig)*st); float q = dens(p, true); if (q < .01) continue;
              float sh = exp(-(dens(p + uSun*.22, false) + dens(p + uSun*.60, false)*1.4)*1.25), al = 1. - exp(-q*uK.x*st);
              vec3 l = mix(uDark, uLit, sh)*(1. - uNight*.72) + uFlash.rgb*0.;
              float fl = uFlash.z*exp(-length(p.xz - uFlash.xy)*.32); l += vec3(1.5,1.7,2.4)*fl*(1.2 - sh*.6);
              c += T*al*l; T *= 1. - al; if (T < .03) break;
            }
            // What the player is looking at stays clear; the storm gathers round it.
            float see = smoothstep(.30, 1.05, length((vP.xz - uLook.xy)/uLook.z)), k = uAt.w*uK.y*mix(uK.w, 1., see);
            gl_FragColor = vec4(c*k, (1. - T)*k); if (gl_FragColor.a < .004) discard;
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        defines: { STEPS: this.o.steps },
      }));
      f.box.renderOrder = 8; f.box.frustumCulled = false; this.o.scene.add(f.box);
    }
    const u = (f.box.material as THREE.ShaderMaterial).uniforms;
    f.box.visible = f.a > 0.01 && dist < at.d * 2.4 + R;
    f.box.position.set(x, (b.y[0] + b.y[1]) / 2, f.z); f.box.scale.set(R * 2, b.y[1] - b.y[0], R * 2);
    u.uAt.value.set(x, f.z, R, f.a); u.uLook.value.set(at.x, at.z, at.d * 0.62); u.uK.value.w = Math.min(0.62, Math.max(0.14, (at.d - 12) / 40));
  }

  /** Rain, driven snow and sand share one set of streaks; each looks up the weather where it falls. */
  private fall(at: { x: number; z: number; d: number }, on: boolean) {
    if (!on || this.o.calm) { if (this.rain) this.rain.visible = false; return; }
    if (!this.rain) {
      const n = this.o.drops, g = new THREE.InstancedBufferGeometry(), s = new Float32Array(n * 4);
      for (let i = 0; i < s.length; i++) s[i] = Math.random();
      g.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
      g.setAttribute("seed", new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = n;
      this.rain = new THREE.Mesh(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { uTime: uniforms.uTime, uGrid: uniforms.uGrid, uStorm: uniforms.uStorm, uStorms: uniforms.uStorms, uFrost: uniforms.uFrost, uFlash: uniforms.uFlash, uNight: uniforms.uNight, uAt: { value: new THREE.Vector4() } },
        vertexShader: /* glsl */ `attribute vec4 seed; uniform float uTime, uNight; uniform vec4 uGrid, uAt; varying vec4 vC; varying vec2 vQ;
          float vn(vec2 p){ return .5 + .25*sin(p.x*2.1 + sin(p.y*1.7)) + .25*sin(p.y*2.3 + 1.3*sin(p.x)); }
          ${AIR}
          void main(){
            vec2 B = uAt.w*vec2(2.1, 1.7), b = seed.xz*B; b = uAt.xy + mod(b - uAt.xy, B) - B*.5;
            vec4 s = skyAt(b); vec3 v, col; float L, len, wid, a, al, u;
            if (s.x >= s.y && s.x >= s.z) { a = s.x; v = normalize(vec3(.16,-1.,.07)); L = 5.2; len = .20 + .22*seed.w; wid = .0032; col = vec3(.74,.82,.92); al = .42; u = fract(seed.y + uTime*(2.3 + seed.w*.5)); }
            else if (s.y >= s.z) { a = s.y; v = normalize(vec3(1.,-.40,.28)); L = 4.6; len = .03 + .06*seed.w; wid = .009 + .009*seed.y; col = vec3(1.); al = .95; u = fract(seed.y + uTime*(.85 + seed.w*.5)); }
            else { a = s.z; v = normalize(vec3(1.,.05,.14)); L = 5.; len = .30 + .5*seed.w; wid = .009; col = vec3(.96,.74,.44); al = .55; u = fract(seed.y + uTime*(.95 + seed.w*.6)); }
            if (a < .02 || fract(seed.w*57.3 + seed.x*31.7) > a) { gl_Position = vec4(9.); return; }
            vec3 p = vec3(b.x, .12, b.y) - v*(1. - u)*L;
            if (s.z > s.x && s.z > s.y) p.y = .10 + seed.y*seed.y*2.1 + .12*sin(u*9. + seed.x*30.);
            if (s.y > s.x && s.y > s.z) p += vec3(0., .16, .22)*sin(u*11. + seed.x*40.);
            float dist = length(cameraPosition - p), w = max(wid, dist*.00042); al *= wid/w*.6 + .4;
            vec3 side = normalize(cross(v, cameraPosition - p)); p += v*(position.y*len) + side*position.x*w;
            gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.);
            vec2 e = abs(b - uAt.xy)/(B*.5); al *= (1. - smoothstep(.82, 1., max(e.x, e.y)))*smoothstep(0., .06, u)*(1. - smoothstep(.94, 1., u))*smoothstep(1.2, 3., dist);
            float fl = uFlash.z*exp(-length(p.xz - uFlash.xy)*.2);
            vC = vec4(col*(1. - uNight*.55)*(1. + fl*2.), al); vQ = vec2(position.x, position.y*2. - 1.);
          }`,
        fragmentShader: `varying vec4 vC; varying vec2 vQ; void main(){ float a = vC.a*max(0., 1. - dot(vQ,vQ)); if (a < .01) discard; gl_FragColor = vec4(vC.rgb, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      }));
      this.rain.frustumCulled = false; this.rain.renderOrder = 7; this.o.scene.add(this.rain);
    }
    this.rain.visible = true;
    (this.rain.material as THREE.ShaderMaterial).uniforms.uAt.value.set(at.x, at.z + at.d * 0.06, 0, Math.max(14, at.d));
  }

  private lightning(dt: number, now: number, at: { x: number; z: number; d: number }, cam: THREE.Camera) {
    const F = uniforms.uFlash.value, age = now - this.struck;
    // Two quick returns, then dark again.
    this.flash = age < 0.5 ? Math.max(0, (1 - age / 0.5) * (age < 0.07 || (age > 0.13 && age < 0.24) ? 1 : 0.45)) : 0;
    F.z = this.flash * 0.9; this.bolt.visible = age < 0.26;
    (this.bolt.material as THREE.MeshBasicMaterial).opacity = this.flash;
    if (this.o.calm || (this.next -= dt) > 0) return;
    this.next = 1.6 + Math.random() * 4.5;
    const near = this.list.filter((f) => f.kind === 1 && f.a > 0.5 && Math.hypot(this.o.near(f.x) - at.x, f.z - at.z) < at.d * 1.5 + 6);
    if (!near.length) return;
    const f = near[Math.floor(Math.random() * near.length)], a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * f.r * 1.2, x = this.o.near(f.x) + Math.cos(a) * r, z = f.z + Math.sin(a) * r;
    this.struck = now; F.set(x, z, 1, 0);
    const pos: number[] = [], eye = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld), side = new THREE.Vector3();
    const limb = (p: THREE.Vector3, q: THREE.Vector3, w: number, depth: number) => {
      const n = depth ? 6 : 15; let was = p.clone();
      for (let i = 1; i <= n; i++) {
        const u = i / n, to = p.clone().lerp(q, u), j = (1 - u * 0.6) * (depth ? 0.16 : 0.26); if (i < n) { to.x += (Math.random() - 0.5) * j * 2; to.z += (Math.random() - 0.5) * j * 2; to.y += (Math.random() - 0.5) * j * 0.5; }
        side.subVectors(to, was).cross(eye.clone().sub(to)).normalize().multiplyScalar(w * (1 - u * 0.55));
        for (const [v, s] of [[was, -1], [was, 1], [to, 1], [was, -1], [to, 1], [to, -1]] as const) pos.push(v.x + side.x * s, v.y + side.y * s, v.z + side.z * s);
        if (depth < 2 && i > 1 && i < n - 2 && Math.random() < (depth ? 0.25 : 0.42)) limb(to, to.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.2, -0.5 - Math.random() * 1.1, (Math.random() - 0.5) * 2.2)), w * 0.42, depth + 1);
        was = to;
      }
    };
    limb(new THREE.Vector3(x + (Math.random() - 0.5) * 1.6, 3.9, z + (Math.random() - 0.5) * 1.2), new THREE.Vector3(x, 0.1, z), 0.021 * Math.max(1, at.d / 17), 0);
    this.bolt.geometry.dispose(); this.bolt.geometry = new THREE.BufferGeometry(); this.bolt.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const far = Math.hypot(x - at.x, z - at.z);
    this.o.thunder(this.o.grid.pick(x, z), Math.max(0.2, 1 - far / (at.d * 1.6 + 6)), 0.12 + far * 0.05);
  }

  /** Northern lights above the far edge of the view, and stars that fall. */
  private signs(dt: number, now: number, at: { x: number; z: number; d: number }) {
    const L = this.lit, k = 1 - Math.exp(-dt * 0.7);
    L.aurora += ((this.omen === "aurora" ? 1 : 0) - L.aurora) * k; L.stars += ((this.omen === "star_rain" ? 1 : this.omen === "comet" ? 0.12 : 0) - L.stars) * k;
    if (L.aurora > 0.01 && !this.veils) {
      this.veils = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 160, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: uniforms.uTime, uA: { value: 0 }, uI: { value: i } },
          vertexShader: `uniform float uTime, uI; varying vec2 vU; varying float vF; void main(){ vU = uv; vec3 p = position; float x = p.x*9. + uI*4.; float w = sin(x + uTime*.21 + uI)*.5 + sin(x*2.3 - uTime*.33)*.25 + sin(x*5.1 + uTime*.5)*.08; p.z += w*.30; p.y += .05*sin(x*1.3 + uTime*.3); vF = w; gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
          fragmentShader: /* glsl */ `uniform float uTime, uA, uI; varying vec2 vU; varying float vF;
            float h(float x){ return fract(sin(x*91.7)*4375.5); } float n(float x){ float i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(h(i), h(i+1.), f); }
            void main(){ float x = vU.x*60. + uI*13. + vF*4., rays = .35 + .65*n(x*1.7 + uTime*.5)*n(x*.43 - uTime*.21)*2., y = vU.y, foot = smoothstep(0., .07, y), top = pow(1. - y, 1.7 + n(x*.6)*1.4);
              vec3 c = mix(vec3(.10,1.,.42), vec3(.45,.20,1.), smoothstep(.15,.85,y + n(x*.3)*.2)); c = mix(vec3(1.,.25,.55), c, smoothstep(0.,.10,y));
              float a = foot*top*rays*(1. - pow(abs(vU.x*2. - 1.), 4.))*uA; gl_FragColor = vec4(c*a*.85, 1.);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }` }));
        m.renderOrder = 9; m.frustumCulled = false; this.veils.add(m);
      }
      this.o.scene.add(this.veils);
    }
    if (this.veils) { this.veils.visible = L.aurora > 0.01; this.veils.children.forEach((m, i) => { m.position.set(at.x + (i - 1) * at.d * 0.16, 2.6 + at.d * 0.05 + i * 0.5, at.z - at.d * (0.12 + i * 0.16)); m.scale.set(at.d * (1.7 - i * 0.2), at.d * 0.26, at.d * 0.35); ((m as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uA.value = L.aurora * (1 - i * 0.22); }); }
    if (L.stars > 0.01 && !this.stars) {
      const n = 170, g = new THREE.InstancedBufferGeometry(), s = new Float32Array(n * 4); for (let i = 0; i < s.length; i++) s[i] = Math.random();
      g.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute("seed", new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = n;
      this.stars = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: uniforms.uTime, uAt: { value: new THREE.Vector4() } },
        vertexShader: `attribute vec4 seed; uniform float uTime; uniform vec4 uAt; varying vec3 vC; void main(){ float c = uTime*(.16 + seed.w*.12) + seed.y*9., i = floor(c), u = fract(c)*3.2; vec2 r = fract(vec2(sin(i*12.9 + seed.x*78.2), sin(i*39.3 + seed.z*11.1))*43758.5); if (u > 1. || fract(seed.w*77.7) > uAt.w) { gl_Position = vec4(9.); return; }
          vec3 v = normalize(vec3(-.86,-.20,.46)), p = vec3(uAt.x + (r.x - .25)*uAt.z*2.2, 3.2 + seed.x*2.4, uAt.y + (r.y - .62)*uAt.z*1.7) + v*u*uAt.z*.75; float len = uAt.z*.20*sin(u*3.14159); vec3 s = normalize(cross(v, cameraPosition - p)); p -= v*(1. - position.y)*len; p += s*position.x*uAt.z*.0016*(.25 + position.y);
          vC = vec3(position.x, position.y, sin(u*3.14159)*(.5 + seed.w)); gl_Position = projectionMatrix*viewMatrix*vec4(p,1.); }`,
        fragmentShader: `varying vec3 vC; void main(){ float a = pow(vC.y, 2.6)*(1. - smoothstep(.975,1.,vC.y))*(1. - vC.x*vC.x)*vC.z; gl_FragColor = vec4(mix(vec3(.35,.55,1.), vec3(1.6,1.5,1.3), pow(vC.y, 7.))*a*1.7, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
      this.stars.frustumCulled = false; this.stars.renderOrder = 9; this.o.scene.add(this.stars);
    }
    if (this.stars) { this.stars.visible = L.stars > 0.01 && !this.o.calm; (this.stars.material as THREE.ShaderMaterial).uniforms.uAt.value.set(at.x, at.z, at.d, L.stars); }
    void now;
  }
  dispose() {
    for (const f of this.list) if (f.box) (f.box.material as THREE.Material).dispose();
    this.box.dispose(); this.noise?.dispose(); this.bolt.geometry.dispose(); (this.bolt.material as THREE.Material).dispose();
    for (const m of [this.rain, this.stars, ...((this.veils?.children ?? []) as THREE.Mesh[])]) if (m) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    uniforms.uStorms.value = 0; uniforms.uNight.value = 0; uniforms.uDusk.value = 0; uniforms.uLamps.value = 0; uniforms.uGale.value = 0; uniforms.uSwell.value = 1; uniforms.uDay.value.setHex(0xffffff); uniforms.uFlash.value.set(0, 0, 0, 0);
  }
}
