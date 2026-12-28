// Everything that flies, burns, falls or drifts. Particles live entirely on the graphics card:
// the game only says where a puff starts and how it is thrown, so thousands cost next to nothing.
import * as THREE from "three";
import { uniforms } from "./shade.ts";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

const now = { value: 0 }, scale = { value: 600 };

/** How a burst looks. `glow` 1 adds light like fire, 0 covers like smoke. */
export interface Burst { n: number; colors: number[]; size: [number, number]; life: [number, number]; speed: number; up: number; spread?: number; gravity?: number; drag?: number; grow?: number; glow?: number; delay?: number; dir?: [number, number]; alpha?: number }
const DUST = [0xb39a74, 0x9c8562, 0xcab48d], SMOKE = [0x4a4643, 0x6d6762, 0x2f2c2a], FIRE = [0xffd27a, 0xff8a2e, 0xff5a1c];
export const BURSTS = {
  dust: { n: 7, colors: DUST, size: [0.12, 0.24], life: [0.5, 1], speed: 0.35, up: 0.25, grow: 1.8, alpha: 0.5, drag: 2 },
  snowstep: { n: 6, colors: [0xf4f9ff, 0xdce9f5], size: [0.07, 0.15], life: [0.4, 0.8], speed: 0.35, up: 0.45, grow: 1.4, gravity: 0.8, alpha: 0.8 },
  wake: { n: 6, colors: [0xffffff, 0xdff1f5], size: [0.08, 0.17], life: [0.7, 1.4], speed: 0.22, up: 0.06, grow: 2.4, alpha: 0.5, drag: 1.5 },
  clash: { n: 16, colors: [0xfff3c4, 0xffc55a], size: [0.03, 0.06], life: [0.18, 0.45], speed: 1.9, up: 1.2, gravity: 4, glow: 1 },
  blast: { n: 26, colors: FIRE, size: [0.16, 0.42], life: [0.22, 0.55], speed: 1.5, up: 1.1, grow: 1.7, glow: 1, drag: 3 },
  debris: { n: 16, colors: [0x5b4a38, 0x7d6a52, 0x3a322b], size: [0.04, 0.1], life: [0.6, 1.1], speed: 1.7, up: 2.3, gravity: 6.5, alpha: 1 },
  smoke: { n: 14, colors: SMOKE, size: [0.22, 0.42], life: [1.2, 2.6], speed: 0.4, up: 0.85, grow: 2.6, alpha: 0.6, drag: 1.4 },
  muzzle: { n: 10, colors: [0xfff0b0, 0xffb347], size: [0.1, 0.24], life: [0.08, 0.2], speed: 1.8, up: 0.1, glow: 1, spread: 0.35 },
  powder: { n: 10, colors: [0xe3dfd6, 0xbdb8ae], size: [0.14, 0.26], life: [0.8, 1.7], speed: 0.9, up: 0.25, grow: 2.6, alpha: 0.6, drag: 2.6, spread: 0.6 },
  embers: { n: 22, colors: FIRE, size: [0.03, 0.07], life: [0.9, 2.4], speed: 0.5, up: 1.3, glow: 1, drag: 0.6 },
  gold: { n: 46, colors: [0xffe28a, 0xfff6cf, 0xffc13d], size: [0.03, 0.08], life: [0.9, 2.2], speed: 0.9, up: 1.9, gravity: 1.2, glow: 1, drag: 0.8 },
  chimney: { n: 1, colors: [0xcfcac2, 0xa9a49c], size: [0.08, 0.13], life: [2.4, 4], speed: 0.05, up: 0.32, grow: 3, alpha: 0.32 },
  plume: { n: 2, colors: [0xf6f6f4, 0xdedfe0, 0xb9b9ba], size: [0.07, 0.13], life: [1.3, 2.8], speed: 0.10, up: 0.62, grow: 4.2, alpha: 0.5, drag: 1.5, spread: 1.2 },
  steam: { n: 1, colors: [0xffffff, 0xeaf4f6], size: [0.1, 0.18], life: [1.6, 3], speed: 0.05, up: 0.24, grow: 2.6, alpha: 0.34 },
  aurora: { n: 1, colors: [0x2fff9a, 0x43f0d0, 0x8a6bff], size: [0.3, 0.55], life: [2.6, 4.5], speed: 0.05, up: 0.1, grow: 0.8, glow: 1, alpha: 0.085 },
  campfire: { n: 1, colors: FIRE, size: [0.07, 0.12], life: [0.25, 0.5], speed: 0.05, up: 0.35, glow: 1, grow: -0.6, alpha: 0.8 },
  fireflies: { n: 1, colors: [0xffd98a, 0xb8ffd8], size: [0.03, 0.05], life: [2, 4], speed: 0.16, up: 0.12, glow: 1, alpha: 0.9 },
  splash: { n: 18, colors: [0xffffff, 0xcfe8ee], size: [0.06, 0.14], life: [0.4, 0.9], speed: 0.8, up: 2.1, gravity: 5, alpha: 0.85 },
  leaves: { n: 10, colors: [0x7fae43, 0xa9c45a], size: [0.03, 0.06], life: [0.8, 1.5], speed: 0.7, up: 0.9, gravity: 1.6, alpha: 1 },
} satisfies Record<string, Burst>;
export type BurstId = keyof typeof BURSTS;

const MAX = 4200;
export class Particles {
  readonly points: THREE.Points;
  private at = 0;
  private a: Record<"position" | "vel" | "look" | "born" | "tint", THREE.BufferAttribute>;
  private dirty: [number, number] | null = null;
  constructor() {
    const g = new THREE.BufferGeometry(), mk = (n: number) => new THREE.BufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    // vel: velocity + gravity. look: size, growth, glow, alpha. born: birth, life, drag, spin.
    this.a = { position: mk(3), vel: mk(4), look: mk(4), born: mk(4), tint: mk(3) };
    for (const [k, v] of Object.entries(this.a)) g.setAttribute(k, v);
    const m = new THREE.ShaderMaterial({
      uniforms: { uNow: now, uScale: scale, uDay: uniforms.uDay, uNight: uniforms.uNight }, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */ `
        attribute vec4 vel, look, born; attribute vec3 tint; uniform float uNow, uScale; varying vec4 vC; varying vec2 vS;
        void main(){
          float t = uNow - born.x, u = t / max(born.y, .001);
          if (t < 0. || u >= 1.) { gl_Position = vec4(9., 9., 9., 1.); gl_PointSize = 0.; return; }
          float k = born.z > .01 ? (1. - exp(-born.z*t)) / born.z : t;
          vec3 p = position + vel.xyz*k; p.y -= .5*vel.w*t*t;
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = max(1.5, look.x * (1. + look.y*u) * uScale / -mv.z);
          vC = vec4(tint, look.w * smoothstep(0., .08, u) * (1. - u*u)); vS = vec2(look.z, born.w);
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vC; varying vec2 vS; uniform vec3 uDay; uniform float uNight;
        void main(){
          vec2 q = gl_PointCoord*2. - 1.; float r = length(q), a = atan(q.y, q.x);
          float edge = vS.x > .5 ? 1. - smoothstep(.0, 1., r) : 1. - smoothstep(.18, 1., r*(1.06 + .1*sin(a*3. + vS.y) + .06*sin(a*7. - vS.y*2.)));
          float al = edge * vC.a; if (al < .004) discard;
          // Smoke and dust keep a soft lit top; fire adds light without covering anything.
          vec3 c = vS.x > .5 ? vC.rgb*2.6 : vC.rgb*(.72 - q.y*.3)*uDay*(1. - uNight*.45);
          gl_FragColor = vec4(c*al, al*(vS.x > .5 ? .0 : 1.));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }
  emit(id: BurstId, x: number, y: number, z: number, o: { k?: number; delay?: number; dir?: [number, number]; colors?: number[]; n?: number } = {}) {
    const b: Burst = BURSTS[id], k = o.k ?? 1, n = Math.max(1, Math.round((o.n ?? b.n) * Math.min(1.6, k))), dir = o.dir ?? b.dir, R = Math.random, pal = o.colors ?? b.colors, c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const j = this.at, a = dir ? Math.atan2(dir[1], dir[0]) + (R() - 0.5) * 2 * (b.spread ?? 0.5) : R() * 6.283, s = b.speed * (0.35 + R() * 0.75) * k;
      this.a.position.setXYZ(j, x + (R() - 0.5) * 0.16 * k, y + R() * 0.06, z + (R() - 0.5) * 0.16 * k);
      this.a.vel.setXYZW(j, Math.cos(a) * s, b.up * (0.4 + R() * 0.7) * Math.sqrt(k), Math.sin(a) * s, b.gravity ?? 0);
      this.a.look.setXYZW(j, (b.size[0] + (b.size[1] - b.size[0]) * R()) * Math.sqrt(k), b.grow ?? 0, b.glow ?? 0, b.alpha ?? 1);
      this.a.born.setXYZW(j, now.value + (o.delay ?? 0) + R() * 0.05, b.life[0] + (b.life[1] - b.life[0]) * R(), b.drag ?? 0, R() * 6);
      c.setHex(pal[Math.floor(R() * pal.length)]);
      this.a.tint.setXYZ(j, c.r, c.g, c.b);
      this.dirty = this.dirty ? [Math.min(this.dirty[0], j), Math.max(this.dirty[1], j)] : [j, j];
      this.at = (this.at + 1) % MAX;
    }
  }
  tick(t: number, pxScale: number) {
    now.value = t; scale.value = pxScale;
    if (!this.dirty) return;
    const [a, b] = this.dirty;
    for (const v of Object.values(this.a)) { v.clearUpdateRanges(); v.addUpdateRange(a * v.itemSize, (b - a + 1) * v.itemSize); v.needsUpdate = true; }
    this.dirty = null;
  }
  dispose() { this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
}

/** Snow, leaves or blossom filling a box that travels with the camera, wrapped so it never jumps. */
export class Weather {
  readonly points: THREE.Points;
  private u = { uNow: now, uScale: scale, uAt: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(30, 12, 26) }, uFall: { value: 1 }, uWind: { value: 0.6 }, uColor: { value: new THREE.Color() }, uSize: { value: 0.08 }, uAmount: { value: 0 }, uFlat: { value: 0 } };
  amount = 0;
  private goal = 0;
  constructor(n: number) {
    const p = new Float32Array(n * 3), g = new THREE.BufferGeometry();
    for (let i = 0; i < n * 3; i++) p[i] = Math.random();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uNow, uScale, uFall, uWind, uSize, uAmount; uniform vec3 uAt, uBox; varying float vA;
        void main(){
          vec3 s = position, p; float w = .6 + s.x*.8;
          p.y = fract(s.y - uNow*uFall*w/uBox.y)*uBox.y;
          p.x = s.x*uBox.x + uNow*uWind*(.7 + s.z*.7) + sin(uNow*(1. + s.z) + s.x*40.)*.35;
          p.z = s.z*uBox.z + uNow*uWind*.35 + cos(uNow*(.8 + s.x) + s.z*40.)*.3;
          p.xz = uAt.xz + mod(p.xz - uAt.xz, uBox.xz) - uBox.xz*.5;
          vec4 mv = viewMatrix * vec4(p, 1.);
          gl_Position = projectionMatrix*mv;
          gl_PointSize = clamp(uSize*(.55 + s.z*.9)*uScale / -mv.z, 1.2, 26.);
          vec2 e = abs(p.xz - uAt.xz)/(uBox.xz*.5);
          vA = step(fract(s.x*91.7 + s.y*37.3), uAmount) * (1. - smoothstep(.8, 1., max(e.x, e.y))) * smoothstep(0., .4, p.y);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uFlat, uNow; varying float vA;
        void main(){ vec2 q = gl_PointCoord*2.-1.; float a = uFlat*uNow; q = mat2(cos(a),-sin(a),sin(a),cos(a))*q; q.y *= 1. + uFlat;
          float al = (1.-smoothstep(.25,1.,length(q)))*vA*.9; if (al < .01) discard; gl_FragColor = vec4(uColor, al);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
    this.points.visible = false;
  }
  set(season: string) {
    const s = ({ winter: [0xffffff, 0.085, 1.5, 1.1, 1, 0], autumn: [0xe08a3c, 0.1, 0.75, 1.2, 0.09, 1], spring: [0xffd3e2, 0.075, 0.5, 0.7, 0.07, 1] } as Record<string, number[]>)[season];
    this.goal = s ? s[4] : 0;
    if (!s) return;
    this.u.uColor.value.setHex(s[0]); this.u.uSize.value = s[1]; this.u.uFall.value = s[2]; this.u.uWind.value = s[3]; this.u.uFlat.value = s[5];
  }
  tick(dt: number, t: number, x: number, z: number, d: number) {
    // Snow comes in squalls rather than one even curtain.
    const gust = 0.62 + 0.38 * Math.sin(t * 0.13) * Math.sin(t * 0.047 + 2);
    this.amount += (this.goal - this.amount) * Math.min(1, dt * 0.8);
    this.u.uAmount.value = this.amount * gust;
    const k = Math.max(1, d / 17);
    this.u.uBox.value.set(30 * k, 9 * Math.sqrt(k), 26 * k);
    this.u.uAt.value.set(x, 0, z + d * 0.12);
    this.points.visible = this.amount > 0.01;
  }
  dispose() { this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
}

/** Soft cloud banks that slide over the land when you rise above it. */
export class Clouds {
  readonly mesh: THREE.Mesh;
  private u = { uNow: now, uA: { value: 0 }, uDay: uniforms.uDay, uNight: uniforms.uNight };
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { ...this.u, uFog: uniforms.uFog, uGrid: uniforms.uGrid }, transparent: true, depthWrite: false,
      vertexShader: `varying vec2 vP; void main(){ vec4 w = modelMatrix*vec4(position,1.); vP = w.xz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */ `
        uniform float uNow, uA, uNight; uniform vec3 uDay; uniform sampler2D uFog; uniform vec4 uGrid; varying vec2 vP;
        float h(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p,p+34.345); return fract(p.x*p.y); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        float F(vec2 p){ return n(p)*.5+n(p*2.1+3.)*.27+n(p*4.3+7.)*.15+n(p*9.1)*.08; }
        void main(){ vec2 p = vP*.085 + vec2(uNow*.018,uNow*.007); float d = F(p), a = smoothstep(.56,.78,d);
          float lit = clamp((F(p+vec2(.10,-.08))-d)*-3.2+.55,0.,1.);
          gl_FragColor = vec4(mix(vec3(.62,.70,.80),vec3(1.),lit)*uDay*(1. - uNight*.55), a*uA*mix(.12, 1., smoothstep(.3,.8, texture2D(uFog, vec2(vP.x/uGrid.z, (vP.y + 1.)/uGrid.w)).r))); if (gl_FragColor.a < .004) discard;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.renderOrder = 8;
    this.mesh.frustumCulled = false;
    this.mesh.position.y = 4.2;
  }
  tick(x: number, z: number, d: number) {
    const a = Math.min(1, Math.max(0, (d - 24) / 22)) * 0.45;
    this.u.uA.value = a;
    this.mesh.visible = a > 0.01;
    this.mesh.position.x = x; this.mesh.position.z = z;
    this.mesh.scale.set(d * 5, 1, d * 4);
  }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Light that spills from fires and gold, a gentle vignette and a warmer, richer grade. */
/** Draws the scene, then darkens creases and the ground under things: contact shadows read from depth. */
class ScenePass extends Pass {
  /** Builds every shader the scene needs, side by side, as the pass will use them. */
  prime(r: THREE.WebGLRenderer) { const was = r.getRenderTarget(); r.setRenderTarget(this.rt); const done = r.compileAsync(this.scene, this.cam); r.setRenderTarget(was); return done; }
  private rt: THREE.WebGLRenderTarget;
  private half = new THREE.WebGLRenderTarget(4, 4);
  private ao: THREE.ShaderMaterial;
  private mixer: THREE.ShaderMaterial;
  private quad = new FullScreenQuad();
  constructor(private scene: THREE.Scene, private cam: THREE.PerspectiveCamera, samples: number, taps: number) {
    super();
    this.needsSwap = false;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    const vertexShader = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
    const depth = /* glsl */ `uniform sampler2D tDepth; uniform vec4 uCam; varying vec2 vUv;
      float eye(vec2 u){ float d = texture2D(tDepth, u).r; return uCam.x*uCam.y/(uCam.y - d*(uCam.y - uCam.x)); }`;
    const uCam = { value: new THREE.Vector4() }, tDepth = { value: this.rt.depthTexture };
    this.ao = new THREE.ShaderMaterial({
      uniforms: { tDepth, uCam, uPx: { value: new THREE.Vector2() }, uSunV: { value: new THREE.Vector3(0, 1, 0) } }, vertexShader, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */ `${depth} uniform vec2 uPx; uniform vec3 uSunV;
        vec3 at(vec2 u){ return vec3((u*2.-1.)*uCam.zw, -1.)*eye(u); }
        void main(){
          vec3 p = at(vUv), r = at(vUv+vec2(uPx.x,0.)) - p, l = p - at(vUv-vec2(uPx.x,0.)), t = at(vUv+vec2(0.,uPx.y)) - p, b = p - at(vUv-vec2(0.,uPx.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(t.z) < abs(b.z) ? t : b));
          float spin = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))*6.2831853, tight = 0., wide = 0.;
          for (int i=0;i<${taps};i++){
            float f = (float(i)+.5)/float(${taps}), a = spin + float(i)*2.3999632; bool big = (i & 1) == 1;
            float R = big ? 1.1 : .32;
            vec2 o = vec2(cos(a), sin(a))*sqrt(f)*R/(-p.z)/uCam.zw*.5;
            vec3 v = at(vUv + o) - p; float dd = dot(v,v), k = max(0., dot(v,n) - .012 - .0012*-p.z)*max(0., 1. - dd/(R*R*1.6))/sqrt(dd + .0004);
            if (big) wide += k; else tight += k;
          }
          float s = 2./float(${taps});
          // Fine shadows the shadow map is too coarse for: a short walk toward the sun, blade by blade and stone by stone.
          float far_ = -p.z, reach = .012*far_ + .03, dark = 0.; vec3 o = p + n*(.0016*far_), step_ = uSunV*reach/${taps > 14 ? "12." : "8."}; o += step_*fract(spin*3.7);
          for (int i=0;i<${taps > 14 ? 12 : 8};i++){ o += step_; vec2 u = o.xy/-o.z/uCam.zw*.5 + .5; float gap = -o.z - eye(u); if (gap > .0011*far_ && gap < reach*1.1) { dark = 1. - float(i)/${taps > 14 ? "14." : "10."}; break; } }
          dark *= smoothstep(-.05, .25, dot(n, uSunV))*(1. - smoothstep(26., 44., far_));
          gl_FragColor = vec4(clamp(1. - tight*s*1.9, 0., 1.), clamp(1. - wide*s*1.5, 0., 1.), 1. - dark, 1.);
        }`,
    });
    this.mixer = new THREE.ShaderMaterial({
      uniforms: { tDepth, uCam, tColor: { value: this.rt.texture }, tAo: { value: this.half.texture }, uPx: { value: new THREE.Vector2() }, uWorld: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uTime: uniforms.uTime, uRipple: uniforms.uRipple, uFog: uniforms.uFog, uGrid: uniforms.uGrid }, vertexShader, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */ `${depth} uniform sampler2D tColor, tAo, uRipple, uFog; uniform vec2 uPx; uniform mat4 uWorld, uView; uniform float uTime; uniform vec4 uGrid;
        /** What stands beside water shows in it: a walk along the mirrored ray through the depth of the picture. */
        vec4 mirror(){
          vec3 ray = vec3((vUv*2.-1.)*uCam.zw, -1.), eyeAt = uWorld[3].xyz, bed = (uWorld*vec4(ray*eye(vUv), 1.)).xyz; if (bed.y > -.004) return vec4(0.);
          vec3 d = normalize(bed - eyeAt), P = eyeAt - d*(eyeAt.y/d.y); vec2 fogUv = vec2(P.x/uGrid.z, (P.z + 1.)/uGrid.w); if (texture2D(uFog, fogUv).r < .55) return vec4(0.);
          vec2 r = (texture2D(uRipple, P.xz*.36 + uTime*vec2(.012,.007)).xy - .5)*2. + (texture2D(uRipple, P.zx*.83 - uTime*vec2(.011,.016)).yx - .5)*1.5;
          vec3 n = normalize(vec3(r.x*.055, 1., r.y*.055)), R = reflect(d, n); vec3 o = (uView*vec4(P, 1.)).xyz, v = mat3(uView)*R; float t = .02, dist = length(P - eyeAt), grow = .026*dist/10. + .012;
          t += grow*.5*fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715)))); float back = t;
          for (int i=0;i<26;i++){ vec3 q = o + v*t; vec2 u = q.xy/-q.z/uCam.zw*.5 + .5; if (u.x < 0. || u.y < 0. || u.x > 1. || u.y > 1.) break; float gap = -q.z - eye(u);
            if (gap > 0. && gap < grow*2.5 + .06) { float lo = back, hi = t; for (int j=0;j<5;j++){ float m = (lo + hi)*.5; vec3 w = o + v*m; vec2 x = w.xy/-w.z/uCam.zw*.5 + .5; if (-w.z > eye(x)) { hi = m; u = x; } else lo = m; } vec2 e = smoothstep(vec2(0.), vec2(.08), u)*smoothstep(vec2(0.), vec2(.08), 1. - u); float nv = clamp(-dot(d, n), 0., 1.); return vec4(texture2D(tColor, u).rgb, (.34 + .66*pow(1. - nv, 4.))*e.x*e.y*(1. - float(i)/30.)); }
            back = t; t += grow; grow *= 1.13; }
          return vec4(0.); }
        void main(){
          float z = eye(vUv), w = 0.; vec3 a = vec3(0.);
          for (int i=-1;i<=2;i++) for (int j=-1;j<=2;j++){ vec2 u = vUv + (vec2(i,j)-.5)*uPx; float k = 1./(.02 + abs(eye(u)-z)); a += texture2D(tAo, u).rgb*k; w += k; }
          a /= w; vec3 c = texture2D(tColor, vUv).rgb; float o = a.x*a.y; vec4 m = mirror(); if (m.a > 0.) c = mix(c, min(m.rgb, vec3(1.6))*vec3(.80,.93,.97), m.a*(1. - smoothstep(.55, 1., dot(c, vec3(.33)))));
          // Shade is never grey: it keeps some of the colour around it. Light sources stay bright.
          float keep = smoothstep(1., 2., max(c.r, max(c.g, c.b)));
          gl_FragColor = vec4(c*mix(mix(vec3(.20,.20,.27), vec3(1.), o), vec3(1.), keep)*mix(vec3(.60,.63,.74), vec3(1.), max(a.z, keep)), 1.);
        }`,
    });
  }
  setSize(w: number, h: number) {
    const x = Math.max(1, w >> 1), y = Math.max(1, h >> 1);
    this.rt.setSize(w, h); this.half.setSize(x, y);
    this.ao.uniforms.uPx.value.set(1 / w, 1 / h); this.mixer.uniforms.uPx.value.set(1 / x, 1 / y);
  }
  render(r: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const c = this.cam, t = Math.tan((c.fov * Math.PI) / 360);
    r.setRenderTarget(this.rt); r.clear(); r.render(this.scene, c);
    this.triangles = r.info.render.triangles; this.calls = r.info.render.calls;
    this.ao.uniforms.uCam.value.set(c.near, c.far, t * c.aspect, t);
    this.ao.uniforms.uSunV.value.copy(uniforms.uSun.value).transformDirection(c.matrixWorldInverse); this.mixer.uniforms.uWorld.value.copy(c.matrixWorld); this.mixer.uniforms.uView.value.copy(c.matrixWorldInverse);
    this.quad.material = this.ao; r.setRenderTarget(this.half); this.quad.render(r);
    this.quad.material = this.mixer; r.setRenderTarget(read); this.quad.render(r);
  }
  triangles = 0;
  calls = 0;
  dispose() { this.rt.depthTexture?.dispose(); this.rt.dispose(); this.half.dispose(); this.ao.dispose(); this.mixer.dispose(); this.quad.dispose(); }
}
export class Post {
  private c: EffectComposer;
  readonly view: ScenePass;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  constructor(private r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, samples: number, taps: number) {
    this.c = new EffectComposer(r, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }));
    this.c.addPass((this.view = new ScenePass(scene, cam, samples, taps)));
    this.c.addPass((this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.42, 0.55, 1.0)));
    this.c.addPass(new OutputPass());
    this.c.addPass((this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uDot: { value: new THREE.Vector2() }, uCold: { value: 0 }, uWar: { value: 0 }, uNight: uniforms.uNight },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse; uniform vec2 uDot; uniform float uCold, uWar, uNight; varying vec2 vUv;
        void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb;
          { // Crisper where detail is faint, untouched where edges are already hard.
            vec3 a = texture2D(tDiffuse, vUv + vec2(uDot.x,0.)).rgb, b = texture2D(tDiffuse, vUv - vec2(uDot.x,0.)).rgb, d = texture2D(tDiffuse, vUv + vec2(0.,uDot.y)).rgb, e = texture2D(tDiffuse, vUv - vec2(0.,uDot.y)).rgb;
            vec3 lo = min(c, min(min(a,b),min(d,e))), hi = max(c, max(max(a,b),max(d,e))), k = sqrt(clamp(min(lo, 1. - hi)/max(hi, vec3(.001)), 0., 1.))*-.13; c = clamp((c + (a+b+d+e)*k)/(1. + 4.*k), 0., 1.); }
          float l = dot(c, vec3(.3,.59,.11));
          c = mix(vec3(l), c, .95 - .24*uNight*(1. - smoothstep(.0,.25, c.r - c.b))); c = mix(c, c*c*(3.-2.*c), .2);
          c *= mix(vec3(1.02,1.,.975), vec3(.95,1.,1.07), uCold);
          c = mix(c, c*vec3(1.08,.95,.88), uWar*.5);
          vec2 q = vUv - .5; float v = dot(q,q); c *= 1. - smoothstep(.16,.62,v)*(.20+.16*uWar);
          gl_FragColor = vec4(c, 1.); }`,
    })));
  }
  size(w: number, h: number, dpr: number) { this.c.setPixelRatio(dpr); this.c.setSize(w, h); this.grade.uniforms.uDot.value.set(1 / (w * dpr), 1 / (h * dpr)); this.bloom.resolution.set((w * dpr) / 2, (h * dpr) / 2); }
  mood(cold: number, war: number) { this.grade.uniforms.uCold.value = cold; this.grade.uniforms.uWar.value += (war - this.grade.uniforms.uWar.value) * 0.02; }
  render() { this.r.info.autoReset = true; this.c.render(); }
  dispose() { this.view.dispose(); this.bloom.dispose(); this.c.dispose(); }
}
