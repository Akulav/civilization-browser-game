// What passes leaves a mark: boots, hooves, wheels, shells and keels. Marks are little stamps kept on
// the graphics card; each frame the ones near the camera are drawn, from above, into a texture that
// the ground reads as dents and the sea as foam. They fade by themselves, so nothing piles up.
import * as THREE from "three";
import { uniforms } from "./shade.ts";

export const MARK = { foot: 0, hoof: 1, rut: 2, tread: 3, foam: 4, crater: 5 } as const;
export type MarkId = keyof typeof MARK;
export interface Stamp { len: number; wid: number; life: number; k?: number; vx?: number; vz?: number; grow?: number }

export class Trail {
  private rt: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private a: THREE.InstancedBufferAttribute[];
  private i = 0; private used = 0; private lo = Infinity; private hi = -1; private last = -99;
  constructor(size: number, private max: number) {
    this.rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, stencilBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const g = new THREE.InstancedBufferGeometry(), mk = () => new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = [mk(), mk(), mk()];
    g.setAttribute("spot", this.a[0]); g.setAttribute("form", this.a[1]); g.setAttribute("move", this.a[2]);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uTrailAt: uniforms.uTrailAt, uGrid: uniforms.uGrid },
      side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `
        attribute vec4 spot, form, move; uniform float uTime; uniform vec4 uTrailAt, uGrid; varying vec2 vQ; varying vec4 vK;
        void main(){
          float t = uTime - spot.w, u = t/max(form.z, .01); vQ = position.xy; vK = vec4(form.w, move.w*(1. - smoothstep(.45, 1., u))*(form.w > 3.5 && form.w < 4.5 ? smoothstep(0., .06, u) : 1.), spot.x*7.3 + spot.y*3.1, u);
          if (u < 0. || u >= 1.) { gl_Position = vec4(9., 9., 9., 1.); return; }
          vec2 q = position.xy*form.xy*(1. + move.z*sqrt(u)); float c = cos(spot.z), s = sin(spot.z);
          vec2 d = spot.xy + move.xy*t*(1. - .35*u) - uTrailAt.xy; d.x -= uGrid.z*floor(d.x/uGrid.z + .5);
          d += vec2(q.x*c + q.y*s, -q.x*s + q.y*c);
          gl_Position = vec4(d/uTrailAt.z*2., 0., 1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying vec4 vK;
        float blob(vec2 q, vec2 o, vec2 r, float soft){ return 1. - smoothstep(1. - soft, 1. + soft*.4, length((q - o)/r)); }
        void main(){
          vec2 q = vQ; float r = length(q), dent = 0., rim = 0., burn = 0., foam = 0.;
          if (vK.x < .5) { dent = max(blob(q, vec2(.32,0.), vec2(.46,.56), .35), blob(q, vec2(-.48,0.), vec2(.28,.42), .35)*.9); rim = blob(q, vec2(-.05,0.), vec2(.98,.92), .35)*(1. - dent)*.6; }
          else if (vK.x < 1.5) { float a = abs(atan(q.y, q.x)); dent = max((1. - smoothstep(.16,.30, abs(r - .52)))*(1. - smoothstep(2.3,2.7,a)), .45*(1. - smoothstep(.3,.6,r))); rim = (1. - smoothstep(.80,1.,r))*(1. - dent)*.55; }
          else if (vK.x < 2.5) { dent = 1. - smoothstep(.42,.62, abs(q.y)); rim = smoothstep(.45,.70,abs(q.y))*(1. - smoothstep(.72,1.,abs(q.y)))*.7; float e = 1. - smoothstep(.7,1.,abs(q.x)); dent *= e; rim *= e; }
          else if (vK.x < 3.5) { float bar = smoothstep(.25,.45, abs(fract(q.x*2. + .25*abs(q.y)) - .5)*2.); dent = (1. - smoothstep(.70,.84, abs(q.y)))*(.45 + .55*bar); rim = smoothstep(.72,.86,abs(q.y))*(1. - smoothstep(.88,1.,abs(q.y)))*.6; float e = 1. - smoothstep(.8,1.,abs(q.x)); dent *= e; rim *= e; }
          else if (vK.x < 4.5) foam = (1. - smoothstep(.15,1.,r));
          else { float a = atan(q.y, q.x), w = 1. + .14*sin(a*3. + vK.z) + .09*sin(a*7. - vK.z*2.) + .05*sin(a*13. + vK.z), e = r*w; dent = (1. - smoothstep(.10,.46,e)); rim = smoothstep(.30,.46,e)*(1. - smoothstep(.46,.66,e))*.8; burn = (1. - smoothstep(.30,1.,e*(1. + .10*sin(a*11. + vK.z*3.) + .05*sin(a*23.))))*.9; }
          gl_FragColor = vec4(dent, rim, burn, foam)*vK.y;
        }`,
    }));
    this.mesh.frustumCulled = false; this.scene.add(this.mesh);
    uniforms.uTrail.value = this.rt.texture;
  }
  stamp(id: MarkId, x: number, z: number, yaw: number, s: Stamp) {
    const j = this.i, now = uniforms.uTime.value;
    this.a[0].setXYZW(j, x, z, yaw, now); this.a[1].setXYZW(j, s.len, s.wid, s.life, MARK[id]); this.a[2].setXYZW(j, s.vx ?? 0, s.vz ?? 0, s.grow ?? 0, s.k ?? 1);
    this.lo = Math.min(this.lo, j); this.hi = Math.max(this.hi, j); this.i = (j + 1) % this.max; this.used = Math.max(this.used, j + 1); this.last = Math.max(this.last, now + s.life);
  }
  /** Draws the marks around the camera. From far away nobody could see them, so nothing is drawn. */
  render(r: THREE.WebGLRenderer, at: { x: number; z: number; d: number }) {
    const w = uniforms.uTrailAt.value, on = at.d < 30 && this.last > uniforms.uTime.value;
    if (!on) { w.w = 0; return; }
    const side = Math.max(13, Math.min(46, at.d * 1.75)), px = side / this.rt.width;
    w.set(Math.round(at.x / px) * px, Math.round((at.z - at.d * 0.12) / px) * px, side, 1);
    if (this.hi >= 0) { for (const a of this.a) { a.clearUpdateRanges(); a.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4); a.needsUpdate = true; } this.lo = Infinity; this.hi = -1; }
    this.mesh.geometry.instanceCount = this.used;
    const was = r.getRenderTarget(), c = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(), auto = r.autoClear;
    r.setRenderTarget(this.rt); r.setClearColor(0, 0); r.autoClear = true; r.render(this.scene, this.cam);
    r.setRenderTarget(was); r.setClearColor(c, alpha); r.autoClear = auto;
  }
  dispose() { this.rt.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); uniforms.uTrail.value = null; uniforms.uTrailAt.value.w = 0; }
}
