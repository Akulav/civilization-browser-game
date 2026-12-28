// The sea. A map of how far every point lies from the shore drives everything: swell on the open
// water, breakers that rise, topple and run up the beach, foam that tears into lace behind them.
// The ground shader uses the same functions, so wet sand and refraction always agree with the waves.
import * as THREE from "three";
import { stream } from "./noise.ts";

const S = 512;
/** Tiling patterns: ripple slopes and height, and foam lace, bubbles and caustics. */
let made: { ripple: THREE.DataTexture; froth: THREE.DataTexture } | null = null;
export function seaTextures() {
  if (made) return made;
  const N = S * S, tau = Math.PI * 2, r = stream(77), h = new Float32Array(N);
  // Wind waves: many crossing sines with whole numbers of periods, crests sharpened.
  const waves = Array.from({ length: 46 }, (_, i) => { const f = 3 + (i / 46) ** 1.5 * 34, a = 0.5 + (r() - 0.5) * 2.5; return [Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), r() * tau, 1 / f ** 1.05] as const; });
  const sin = Float32Array.from({ length: 4096 }, (_, i) => Math.sin((i / 4096) * tau));
  for (const [fx, fy, p, a] of waves) { const o = (p / tau) * 4096; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const s = sin[((((fx * x + fy * y) * 4096) / S + o) | 0) & 4095]; h[y * S + x] += a * (1 - Math.abs(s) * 1.25 + s * 0.35); } }
  let lo = 1e9, hi = -1e9; for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const rip = new Uint8Array(N * 4), at = (x: number, y: number) => (h[((y + S) % S) * S + ((x + S) % S)] - lo) / (hi - lo);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4, dx = (at(x + 1, y) - at(x - 1, y)) * 9, dy = (at(x, y + 1) - at(x, y - 1)) * 9;
    rip[i] = Math.max(0, Math.min(255, 127.5 - dx * 127)); rip[i + 1] = Math.max(0, Math.min(255, 127.5 - dy * 127)); rip[i + 2] = at(x, y) * 255; rip[i + 3] = 255;
  }
  // Lace: the walls between cells of three sizes. Caustics: bent light, the classic sum of folded waves.
  const cells = (f: number, seed: number) => { const q = stream(seed), P = Float32Array.from({ length: f * f * 2 }, q); return (x: number, y: number) => { const u = (x / S) * f, v = (y / S) * f, i = Math.floor(u), j = Math.floor(v); let a = 9, b = 9; for (let m = -1; m <= 1; m++) for (let n = -1; n <= 1; n++) { const k = (((j + m + f) % f) * f + ((i + n + f) % f)) * 2, d = Math.hypot(i + n + P[k] - u, j + m + P[k + 1] - v); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return b - a; }; };
  const big = cells(9, 5), mid = cells(23, 6), fine = cells(61, 7), fro = new Uint8Array(N * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4, w = at(x, y) * 26, u = (x + w + S) % S, v = (y + at(y, x) * 26 + S) % S;
    const lace = 1 - Math.min(1, big(u, v) * 1.7), l2 = 1 - Math.min(1, mid(u, v) * 1.8), l3 = 1 - Math.min(1, fine(x, y) * 1.7);
    fro[i] = Math.min(255, (lace ** 1.6 * 0.5 + l2 ** 1.5 * 0.34 + l3 * 0.2) * 255);
    fro[i + 1] = Math.min(255, (l3 * 0.6 + l2 * 0.4) * 255);
    let c = 1; const px = (x / S) * tau * 2 - 250, py = (y / S) * tau * 2 - 250; let ix = px, iy = py;
    for (let n = 0; n < 5; n++) { const t = 4.1 * (1 - 3.5 / (n + 1)), nx = px + Math.cos(t - ix) + Math.sin(t + iy), ny = py + Math.sin(t - iy) + Math.cos(t + ix); ix = nx; iy = ny; c += 1 / Math.hypot(px / (Math.sin(ix + t) / 0.005), py / (Math.cos(iy + t) / 0.005)); }
    fro[i + 2] = Math.max(0, Math.min(1, Math.abs(1.17 - (c / 5) ** 1.4) ** 8)) * 255; fro[i + 3] = 255;
  }
  const tex = (d: Uint8Array) => { const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; };
  return (made = { ripple: tex(rip), froth: tex(fro) });
}

/** Distance to the nearest shoreline for every point of the world, kept current as land is found. */
export class Shore {
  static readonly REACH = 3;
  readonly w: number; readonly h: number;
  readonly tex: THREE.DataTexture;
  private data: Uint16Array;
  constructor(private W: number, private H: number, readonly res: number) {
    this.w = Math.round(W * res); this.h = Math.round(H * res);
    this.data = new Uint16Array(this.w * this.h * 4);
    this.tex = new THREE.DataTexture(this.data, this.w, this.h, THREE.RGBAFormat, THREE.HalfFloatType);
    this.tex.wrapS = THREE.RepeatWrapping; this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter;
  }
  /** Recomputes the box x0..x1, z0..z1 (world units); everything when it spans the world. */
  update(at: (x: number, z: number) => number, x0: number, x1: number, z0: number, z1: number) {
    const R = Shore.REACH * this.res, all = x1 - x0 + 2 * Shore.REACH >= this.W, sx = this.W / this.w, sz = this.H / this.h;
    const i0 = all ? -R : Math.floor(x0 / sx - 2 * R), i1 = all ? this.w + R : Math.ceil(x1 / sx + 2 * R), j0 = Math.max(0, Math.floor((z0 + 1) / sz - 2 * R)), j1 = Math.min(this.h, Math.ceil((z1 + 1) / sz + 2 * R));
    const n = i1 - i0, m = j1 - j0; if (n <= 0 || m <= 0) return;
    const y = new Float32Array(n * m), px = new Float32Array(n * m).fill(1e4), pz = new Float32Array(n * m).fill(1e4);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) y[j * n + i] = at((i + i0 + 0.5) * sx, (j + j0 + 0.5) * sz - 1);
    // Seeds sit exactly where the ground crosses the water line, so the field stays smooth.
    const near = (a: number, i: number, j: number, x: number, z: number) => { if ((x - i) ** 2 + (z - j) ** 2 < (px[a] - i) ** 2 + (pz[a] - j) ** 2) { px[a] = x; pz[a] = z; } };
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const a = j * n + i;
      if (i + 1 < n && y[a] > 0 !== y[a + 1] > 0) { const x = i + y[a] / (y[a] - y[a + 1]); near(a, i, j, x, j); near(a + 1, i + 1, j, x, j); }
      if (j + 1 < m && y[a] > 0 !== y[a + n] > 0) { const z = j + y[a] / (y[a] - y[a + n]); near(a, i, j, i, z); near(a + n, i, j + 1, i, z); }
    }
    const from = (a: number, b: number, i: number, j: number) => { if (px[b] < 9e3) near(a, i, j, px[b], pz[b]); };
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) { const a = j * n + i; if (i) from(a, a - 1, i, j); if (j) { from(a, a - n, i, j); if (i) from(a, a - n - 1, i, j); if (i + 1 < n) from(a, a - n + 1, i, j); } }
      for (let i = n - 2; i >= 0; i--) from(j * n + i, j * n + i + 1, i, j);
    }
    for (let j = m - 1; j >= 0; j--) {
      for (let i = n - 1; i >= 0; i--) { const a = j * n + i; if (i + 1 < n) from(a, a + 1, i, j); if (j + 1 < m) { from(a, a + n, i, j); if (i) from(a, a + n - 1, i, j); if (i + 1 < n) from(a, a + n + 1, i, j); } }
      for (let i = 1; i < n; i++) from(j * n + i, j * n + i - 1, i, j);
    }
    const d = new Float32Array(n * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const a = j * n + i; d[a] = Math.min(Shore.REACH, Math.hypot(px[a] - i, pz[a] - j) * sx) * (y[a] > 0 ? -1 : 1); }
    // Open water nearby? Rivers and ponds stay calm. Coarse blocks: widest point first, then a soft spread.
    const B = Math.max(1, Math.round(this.res * 0.5)), bn = Math.ceil(n / B), bm = Math.ceil(m / B); let o = new Float32Array(bn * bm);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const a = ((j / B) | 0) * bn + ((i / B) | 0); o[a] = Math.max(o[a], d[j * n + i]); }
    const pass = (f: (v: number[]) => number, times: number) => { for (let t = 0; t < times; t++) { const q = new Float32Array(o.length); for (let j = 0; j < bm; j++) for (let i = 0; i < bn; i++) { const v: number[] = []; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) v.push(o[Math.min(bm - 1, Math.max(0, j + b)) * bn + Math.min(bn - 1, Math.max(0, i + a))]); q[j * bn + i] = f(v); } o = q; } };
    pass((v) => Math.max(...v), 2); o = o.map((v) => Math.max(0, Math.min(1, (v - 0.42) / 0.6))); pass((v) => v.reduce((a, b) => a + b, 0) / 9, 2);
    const open = (i: number, j: number) => { const u = Math.max(0, Math.min(bn - 1.001, (i + 0.5) / B - 0.5)), v = Math.max(0, Math.min(bm - 1.001, (j + 0.5) / B - 0.5)), a = u | 0, b = v | 0, p = u - a, q = v - b, at2 = (k: number, l: number) => o[Math.min(bm - 1, l) * bn + Math.min(bn - 1, k)]; return (at2(a, b) * (1 - p) + at2(a + 1, b) * p) * (1 - q) + (at2(a, b + 1) * (1 - p) + at2(a + 1, b + 1) * p) * q; };
    // Half way between two shores the distance has a crease; waves must fade before they reach it.
    const G = Math.max(1, Math.round(this.res * 0.16)), slope = new Float32Array(n * m), sure = new Float32Array(n * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const g = (a: number, b: number) => d[Math.min(m - 1, Math.max(0, j + b)) * n + Math.min(n - 1, Math.max(0, i + a))]; slope[j * n + i] = d[j * n + i] >= Shore.REACH ? 1 : Math.hypot(g(G, 0) - g(-G, 0), g(0, G) - g(0, -G)) / (2 * G * sx); }
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const x = i + a * G, y2 = j + b * G; if (x >= 0 && y2 >= 0 && x < n && y2 < m) { s += slope[y2 * n + x]; c++; } } sure[j * n + i] = Math.max(0, Math.min(1, (s / c - 0.62) / 0.28)); }
    const e = all ? R : 0, F = THREE.DataUtils.toHalfFloat, trim = all ? 0 : R;
    for (let j = trim && j0 > 0 ? trim : 0; j < (trim && j1 < this.h ? m - trim : m); j++) for (let i = e || trim; i < n - (e || trim); i++) {
      const a = j * n + i, k = (((i + i0) % this.w) + this.w) % this.w, l = i ? a - 1 : a, r = i + 1 < n ? a + 1 : a, u = j ? a - n : a, v = j + 1 < m ? a + n : a, q = ((j + j0) * this.w + k) * 4;
      this.data[q] = F((d[a] * 2 + d[l] + d[r] + d[u] + d[v]) / 6); this.data[q + 1] = F(open(i, j)); this.data[q + 2] = F(sure[a]);
    }
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); }
}

/** Shared by the sea's own shaders and by the ground under it. Needs uTime, uGrid, vn(). */
export const SURF = /* glsl */ `
uniform sampler2D uShore, uRipple, uFroth;
uniform vec3 uSun; uniform float uSunPow, uSwell, uDusk;
/** x: distance to the shoreline, negative on land. y: how open the water is. z: whether one shore is clearly the nearest. */
vec3 shoreAt(vec2 p){ return texture2D(uShore, vec2(p.x/uGrid.z, (p.y + 1.)/uGrid.w)).rgb; }
float phaseAt(vec2 p, float d){ return d*1.55 + (vn(p*.42 + 3.) - .5)*1.5 + uTime*.20; }
/** One train of breakers. x: height, y: fresh foam, z: old lace, w: where the crest is (0..1). */
vec4 breakers(vec2 p, vec3 s){
  if (s.y < .01 || s.x < -.3 || s.x > 2.2) return vec4(0.);
  float ph = phaseAt(p, s.x), i = floor(ph), f = ph - i, a = smoothstep(.34,.66, vn(p*.55 + i*5.7))*s.y*mix(1., s.z, smoothstep(.10,.35,s.x));
  float near = smoothstep(1.55,.42,s.x), alive = smoothstep(2.1,1.0,s.x)*smoothstep(-.03,.20,s.x);
  float face = smoothstep(.32,.50,f), back = 1. - smoothstep(.5,1.,f), crest = face*back*back;
  // Where along the crest it has already toppled.
  float broke = smoothstep(.02,.30, .74 - s.x + (vn(p*1.6 + i*3.) - .5)*.85);
  float fresh = smoothstep(.40,.47,f)*(1. - smoothstep(.485,.60,f))*broke*a*smoothstep(-.02,.10,s.x);
  float lace = smoothstep(.45,.52,f)*pow(1. - smoothstep(.5,1.,f), 1.7)*broke*a*.95 + .20*smoothstep(.50,.10,s.x)*s.y;
  return vec4(crest*alive*a*mix(.016,.080,near), fresh, lace*smoothstep(-.12,.03,s.x), crest*alive*a);
}
/** How far the last wave has run up the beach. x: level now, y: level the sand is still wet to. */
vec2 swash(vec2 p, float open){
  float ph = phaseAt(p, 0.) - .52, i = floor(ph), u = ph - i, a = .30 + .70*smoothstep(.25,.62, vn(p*.62 + (i + 1.)*5.7)), b = .30 + .70*smoothstep(.25,.62, vn(p*.62 + i*5.7));
  float A = (.008 + .040*open), run = smoothstep(0.,.24,u)*(1. - smoothstep(.24,1.,u)), wet = max(smoothstep(0.,.24,u)*(1. - .40*max(0., u - .24)), 0.);
  float old = (1. - .40*(u + .76))*b;
  return vec2(run*a*A, max(wet*a, max(old, .22))*A);
}
/** Long swell from the open sea, crests a little sharper than troughs. */
float swell(vec2 p, vec3 s){
  float t = uTime, k = smoothstep(.10,1.5,s.x)*s.y*uSwell; if (k < .005) return 0.;
  float w = (vn(p*.23 + t*.03) - .5)*5., h = 0.;
  h += .030*(1. - abs(sin(dot(p, vec2(.62,.38))*1.9 + t*.62 + w))*1.6);
  h += .020*(1. - abs(sin(dot(p, vec2(.25,.81))*3.1 + t*.83 + w*1.3 + 1.7))*1.6);
  h += .012*sin(dot(p, vec2(-.71,.52))*5.3 + t*1.25 + w*.7);
  h += .010*(1. - abs(sin(dot(p, vec2(.88,-.12))*6.7 + t*1.5 + w*1.9))*1.6)*vn(p*.8 + t*.1);
  h += .007*(1. - abs(sin(dot(p, vec2(.41,.93))*10.3 + t*1.9 + w*2.3))*1.6)*vn(p*1.1 - t*.13 + 5.);
  return h*k*(.65 + .7*vn(p*.17 - t*.02));
}
float levelAt(vec2 p, vec3 s, out vec4 br){ br = breakers(p, s); vec2 sw = swash(p, s.y); return swell(p, s) + br.x + mix(-.006, sw.x, smoothstep(.55,.0,s.x)); }
vec3 rippleAt(vec2 p){ // slopes of the small wind waves, two sheets sliding over each other
  vec3 a = texture2D(uRipple, p*.36 + uTime*vec2(.012,.007)).xyz, b = texture2D(uRipple, p.yx*.83 - uTime*vec2(.011,.016)).xyz;
  return vec3((a.xy - .5)*2. + (b.yx - .5)*1.5, (a.z + b.z)*.5);
}
/** Broken ice. x: how far inside its floe, y: a number for the floe. */
vec2 floeAt(vec2 p){ vec2 i = floor(p), f = p - i; float a = 9., b = 9., id = 0.;
  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) { vec2 c = vec2(x,y), k = i + c, o = c + .5 + (vec2(h21(k), h21(k + 17.3)) - .5)*.82 - f; float d = dot(o,o); if (d < a) { b = a; a = d; id = h21(k + 5.1); } else if (d < b) b = d; }
  return vec2(sqrt(b) - sqrt(a), id); }
float causticAt(vec2 p){ return min(texture2D(uFroth, p*.42 + uTime*vec2(.017,.011)).b, texture2D(uFroth, p*.47*mat2(.8,.6,-.6,.8) - uTime*vec2(.013,.018)).b); }
`;
export const SEA_VERT = /* glsl */ `
  #include <begin_vertex>
  vD = depth;
  { vec2 p = (modelMatrix*vec4(position,1.)).xz; vec3 s = shoreAt(p); vec4 br; float y = levelAt(p, s, br);
    // The crest leans toward the beach before it falls.
    float e = .12; vec2 g = vec2(shoreAt(p+vec2(e,0.)).x - shoreAt(p-vec2(e,0.)).x, shoreAt(p+vec2(0.,e)).x - shoreAt(p-vec2(0.,e)).x)/(2.*e);
    transformed.y += y; transformed.xz -= g*br.w*.10*smoothstep(1.2,.5,s.x); }`;
export const SEA_COLOR = /* glsl */ `
  vec2 P = vW.xz; vec3 shr = shoreAt(P); vec4 br; float lvl = levelAt(P, shr, br), dp = lvl + vD;
  if (dp < .0005) discard;
  // No water inside a boat, however high the wave that passes under it.
  // (Found once, without a discard inside the loop: that took the Windows compiler twenty seconds.)
  float inBoat = 9.; for (int i=0;i<24;i++){ vec2 d = P - uHull[i].xy; d.x -= uGrid.z*floor(d.x/uGrid.z + .5); vec2 l = abs(vec2(d.x*uHull[i].z - d.y*uHull[i].w, d.x*uHull[i].w + d.y*uHull[i].z)/uBeam[i]); inBoat = min(inBoat, l.x*l.x*l.x + l.y*l.y); }
  if (inBoat < 1.) discard;
  diffuseColor = vec4(1.);`;
export const SEA_NORMAL = /* glsl */ `
  #include <normal_fragment_maps>
  normal = normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);`;
export const SEA_LIGHT = /* glsl */ `
  {
    float pour = skyAt(P).x; vec3 rp = rippleAt(P); rp.xy = rp.xy*(1. + pour*.8) + ringsAt(P)*3.4*pour; vec4 q0, q1; float e = .035, far = uFar;
    float hx = levelAt(P + vec2(e,0.), shoreAt(P + vec2(e,0.)), q0), hz = levelAt(P + vec2(0.,e), shoreAt(P + vec2(0.,e)), q1);
    float calm = smoothstep(.0,.10,dp), rough = mix(.115,.20, smoothstep(.8,2.4,shr.x)), px = length(fwidth(P));
    vec3 n = normalize(vec3((lvl - hx)/e*1.1 + rp.x*rough*calm, 1., (lvl - hz)/e*1.1 + rp.y*rough*calm)), V = normalize(cameraPosition - vW), R = reflect(-V, n);
    float shade = clamp(reflectedLight.directDiffuse.g/max(uSunPow, .001), 0., 1.), nv = clamp(dot(n, V), 0., 1.), fr = .025 + .975*pow(1. - nv, 5.);
    // What the surface mirrors: a pale horizon, blue overhead, slow clouds.
    vec2 cp = R.xz/(R.y + .35); float cl = smoothstep(.45,.80, vn(cp*1.4 + uTime*.015)*.6 + vn(cp*3.3 - uTime*.01)*.4);
    vec3 sky = mix(mix(vec3(.72,.80,.84), vec3(.17,.40,.72), pow(clamp(R.y,0.,1.), .55)), vec3(1.05,1.0,.95), cl*.55); sky *= uDay;
    sky = mix(sky, vec3(1.45,.56,.24), uDusk*(1. - .55*clamp(R.y,0.,1.))*(.22 + .60*smoothstep(-.2,.9, dot(normalize(R.xz + 1e-4), normalize(uSun.xz))))); sky += uNight*vec3(.9,.95,1.1)*pow(vn(cp*90.), 22.)*1.6;
    // Light passing through the thin top of a wave.
    float thin = smoothstep(.012,.075, br.x + max(0., lvl)*.5); vec3 glow = vec3(.05,.55,.46)*thin*(.25 + .75*pow(clamp(dot(V, -uSun)*.5 + .5, 0., 1.), 2.))*(.35 + .65*shade)*1.1*uDay;
    // ---- foam ----
    vec2 drift = P + (vec2(vn(P*1.3 + uTime*.08), vn(P*1.3 + 7. - uTime*.07)) - .5)*.35; vec4 fa = texture2D(uFroth, drift*.42), fb = texture2D(uFroth, drift*1.27 + .3);
    float lacy = fa.r*.62 + fb.r*.38, bub = texture2D(uFroth, P*3.1 + .1).g;
    float edge = smoothstep(.016,.002, dp)*smoothstep(.0005,.002,dp)*(shr.x < .30 ? 1. : 0.)*(.35 + .65*shr.y); // the lip of the wash
    float film = smoothstep(.10,.0,dp)*smoothstep(.30,.0,shr.x)*shr.y*.62;
    float churn = trailAt(P).w; float old = clamp(max(br.z + film, churn*(.50 + .34*fa.b)), 0., 1.), fresh = clamp(max(br.y*1.25, smoothstep(.70,1.05,churn)*.9), 0., 1.);
    vec2 cq = P*mat2(.85,.52,-.52,.85) - uTime*vec2(.05,.03); float caps = smoothstep(.030,.066, lvl)*smoothstep(.9,2.2,shr.x)*smoothstep(.52,.80, vn(cq*vec2(.9,2.6)))*(.10 + .90*uGale);
    // Old foam thins from a sheet into a net; fresh foam is torn at its edges and full of bubbles.
    float net = smoothstep(.92 - old*.80, 1.12 - old*.62, lacy + .16*bub)*smoothstep(.02,.12,old);
    float roll = smoothstep(.10,.62, fresh*1.25 - (1. - lacy)*.72 - (1. - bub)*.22);
    float foam = max(net*.86, roll); foam = max(foam, edge*smoothstep(.15,.6,lacy + bub*.3)*.95); foam = max(foam, caps*smoothstep(.46,.68,lacy)*.8);
    // Deep winter: a skin of ice along the shore.
    float ice = smoothstep(.55,1.,uSnow)*(1. - smoothstep(.16,.40, shr.x + (vn(P*3.1) - .5)*.25)); float river = 1. - smoothstep(.02,.25,shr.y); foam = max(foam, ice*(.70 + .25*fb.g)*(1. - river));
    foam = clamp(foam, 0., 1.);
    // ---- light ----
    float slant = smoothstep(.25,.72, abs(uSun.x)); vec3 H = normalize(vec3(uSun.x, uSun.y, -abs(uSun.z) - .22) + V); // the glitter path always lies toward the viewer
     vec2 mz = texture2D(uRipple, P*2.7 + uTime*vec2(.03,-.02)).xy - .5; vec3 m = normalize(n + vec3(mz.x, 0., mz.y)*.16*(1. - far*.6));
    float gl = pow(max(dot(m, H), 0.), mix(1400., 500., far))*mix(5.5, .9, far) + pow(max(dot(n, H), 0.), 120.)*.06;
    vec3 lit = reflectedLight.directDiffuse*(.72 + .55*clamp(dot(n, uSun), 0., 1.)) + reflectedLight.indirectDiffuse;
    float body = smoothstep(.0,.05,dp)*mix(.05,.16, smoothstep(.1,.8,dp));
    vec3 c = sky*fr*(.55 + .45*shade) + glow + mix(vec3(1.,.90,.72), uDay*.7, uNight)*(.10 + .90*slant)*gl*shade*(1. - foam) + uDay*vec3(.03,.24,.30)*body*(.4 + .6*shade)*max(0., 1. + dot(n.xz, uSun.xz)*3.2);
    c += uDay*vec3(.012,.10,.16)*max(0., -dot(n.xz, normalize(V.xz + 1e-4)))*smoothstep(.2,.8,dp)*(.3 + .7*shade)*1.6; // faces turned from us are deeper, faces toward us carry the light
    float al = clamp(fr + body + thin*.35, 0., 1.);
    c = mix(c, lit*mix(vec3(.62,.80,.83), vec3(.93,.95,.95), smoothstep(.35,.95,foam))*(.66 + .36*bub*lacy + .16*lacy), foam*.96); al = mix(al, 1., foam*.96);
    // A frozen river: clear blue ice, white cracks and a dusting of snow, so that it still reads as a river.
    float glass = ice*river; if (glass > .01) { vec2 iq = P*2.6 + (vec2(vn(P*3.), vn(P*3. + 7.)) - .5)*.8; float crack = smoothstep(.035,.0,abs(vn(iq) - .5)) + .6*smoothstep(.03,.0,abs(vn(iq*2.6 + 9.) - .5)), dust = smoothstep(.50,.72, vn(P*1.9 + 4.)*.7 + fb.g*.3);
      vec3 icy = lit*mix(mix(vec3(.10,.30,.46), vec3(.22,.50,.66), vn(P*1.3)), vec3(.80,.88,.94), clamp(crack*.7 + dust*.55, 0., 1.)) + sky*fr*.5 + gl*shade*.4; c = mix(c, icy, glass*.92); al = mix(al, 1., glass*.92); }
    // A hard winter closes the coast: pack ice that breaks into floes further out.
    if (uFrost > .02 && uSnow > .4) { float reach = 1.75*uFrost*smoothstep(.4,1.,uSnow), out_ = shr.x + (vn(P*.8) - .5)*.55 + (vn(P*2.7) - .5)*.16, pack = 1. - smoothstep(reach - .10, reach + .05, out_);
      if (pack > .01) { vec2 dr2 = P + vec2(sin(uTime*.11 + P.y), cos(uTime*.09 + P.x))*.018*smoothstep(.1,1.,out_); vec2 big = floeAt(dr2*1.9 + (vn(P*4.) - .5)*.25), small = floeAt(dr2*5.3 + 3.); float loose = smoothstep(.05, 1., out_/max(reach,.1)), gap = mix(.03,.30,loose);
        float plate = smoothstep(gap, gap + .07, big.x), brash = smoothstep(gap*.9, gap*.9 + .12, small.x)*step(.25 + .5*loose, small.y)*.8, cov = max(plate*step(loose*.55, big.y + .1), brash)*pack*(1. - river);
        float rim = smoothstep(gap + .22, gap + .07, big.x)*plate, snowy = smoothstep(.30,.62, vn(P*mat2(.8,.6,-.6,.8)*2.3 + vec2(vn(P*5.), vn(P*5. + 9.))*.9 + big.y*9.)*.45 + fb.g*.25 + texture2D(uFroth, P*1.7 + big.y).r*.35);
        vec3 slab = lit*mix(vec3(.42,.64,.78), vec3(.90,.94,.99), clamp(snowy*.85 + rim*.5, 0., 1.))*(.88 + .16*big.y) + sky*fr*.25 + gl*shade*.12*(1. - snowy);
        c = mix(c*mix(1., .55, pack), slab, cov*.97); al = mix(al, 1., max(cov, pack*.35)*.97); } }
    float thinly = smoothstep(.0005,.005,dp); c *= thinly; al *= thinly;
    vec4 dr = drapes(); c = c*dr.a + dr.rgb; al = 1. - (1. - al)*dr.a;
    c = air(c); al = clamp(al + skyAt(P).w*.5, 0., 1.); c = veil(c); al = 1. - (1. - al)*gKnown;
    outgoingLight = c; diffuseColor.a = al;
  }
  #include <opaque_fragment>`;
