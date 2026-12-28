// Shared shading: every material on the map knows about fog of war, and the ground also
// draws borders, the hex grid and highlights, so they drape perfectly over hills.
import * as THREE from "three";
import { foliageAtlas } from "./foliage.ts";
import { LOOK, SKIN, SKINS } from "./skins.ts";
import { groundTextures, skinTextures } from "./textures.ts";
import { SEA_COLOR, SEA_LIGHT, SEA_NORMAL, SEA_VERT, SURF, seaTextures } from "./water.ts";

export const uniforms = {
  uTime: { value: 0 },
  uFog: { value: null as THREE.Texture | null },
  uAtlas: { value: null as THREE.Texture | null },
  uOwn: { value: null as THREE.Texture | null },
  uWork: { value: null as THREE.Texture | null },
  uTown: { value: null as THREE.Texture | null }, // a page per town: streets, edge, gardens, walls
  uMe: { value: -1 },
  uMark: { value: null as THREE.Texture | null },
  uGrid: { value: new THREE.Vector4(1, 1, 1, 1) }, // tiles w, h, world width, fog depth
  uHover: { value: new THREE.Vector2(-9, -9) },
  uSelect: { value: new THREE.Vector2(-9, -9) },
  uLines: { value: 0.1 },
  uFar: { value: 0 },
  uTint: { value: new THREE.Color(1, 1, 1) },
  uSnow: { value: 0 },
  uFall: { value: 0 },
  uShore: { value: null as THREE.Texture | null },
  uRipple: { value: null as THREE.Texture | null },
  uFroth: { value: null as THREE.Texture | null },
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSunPow: { value: 1 }, // what a flat white surface in full sun sends back
  uSwell: { value: 1 },
  uStorm: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, // x, z, radius, kind*2 + strength
  uStorms: { value: 0 },
  uFlash: { value: new THREE.Vector4() }, // where lightning struck, and how bright it still is
  uNight: { value: 0 },
  uDusk: { value: 0 }, // how red the horizon is
  uLamp: { value: Array.from({ length: 20 }, () => new THREE.Vector4()) }, // lamps after dark: x, z, reach, strength; a reach below 0 is a beam along w radians
  uLamps: { value: 0 },
  uDay: { value: new THREE.Color(1, 1, 1) }, // daylight compared with a clear morning
  uGale: { value: 0 },
  uHull: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) }, // boats near the camera: middle, cosine and sine of the heading
  uBeam: { value: Array.from({ length: 24 }, () => new THREE.Vector2(1, 1)) }, // half length and half width at the waterline
  uFrost: { value: 0 }, // how cruel the winter is, 0 to 1
  uTrail: { value: null as THREE.Texture | null }, // dent, raised rim, scorching, foam round the camera
  uTrailAt: { value: new THREE.Vector4(0, 0, 1, 0) }, // centre, side, whether it is on
};
/** What the air is doing over a spot. Needs vn(), uGrid and uTime. */
export const AIR = /* glsl */ `uniform vec4 uStorm[8], uFlash; uniform int uStorms; uniform float uFrost;
/** x: rain, y: driven snow, z: sand, w: fog. */
vec4 skyAt(vec2 p){
  vec4 s = vec4(0.);
  if (uFrost > .01) s.y = uFrost*.72*smoothstep(.50,.86, vn(p*.17 - uTime*vec2(.13,.035))*.75 + vn(p*.41 - uTime*vec2(.22,.05))*.25); // squalls that cross the land in a hard winter
  for (int i=0;i<uStorms;i++){ vec4 f = uStorm[i]; vec2 d = p - f.xy; d.x -= uGrid.z*floor(d.x/uGrid.z + .5); float r = length(d)/f.z; if (r > 1.2) continue;
    float k = floor(f.w*.5), a = (f.w - k*2.)*(1. - smoothstep(.55, 1.08, r + (vn(p*.55 + uTime*.03) - .5)*.35));
    if (k < .5) s.x = max(s.x, a*.55); else if (k < 1.5) s.x = max(s.x, a); else if (k < 2.5) s.y = max(s.y, a); else if (k < 3.5) s.z = max(s.z, a); else s.w = max(s.w, a); }
  return s;
}`;
/** Highlight codes stored in the mark texture. */
/** Moving parts of a figurine; the shader knows where each one hinges. */
export const PART = { body: 0, legA: 1, legB: 2, arm: 3, hoofA: 4, hoofB: 5, lance: 6, wheel: 7, barrel: 8, armL: 9, head: 10, throw: 12, neck: 14, tail: 15, oar: 16, wing: 18, propeller: 19, swim: 20, whale: 21, claw: 22, crableg: 23, trunk: 24, ear: 25 } as const;
export const MARK = { none: 0, reach: 1, attack: 2, path: 3, worked: 4, buy: 5, far: 6 } as const;

const NOISE = /* glsl */ `float h21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
`;
const COMMON = /* glsl */ `
uniform float uTime, uLines, uFar, uSnow, uFall;
uniform sampler2D uFog, uOwn, uMark, uAtlas, uWork;
uniform float uMe;
uniform vec4 uGrid;
uniform vec2 uHover, uSelect;
uniform vec3 uTint, uDay;
uniform float uNight, uGale; uniform vec4 uLamp[20]; uniform int uLamps;
varying vec3 vW;
varying vec3 vN;
${NOISE}${AIR}
float fbm(vec2 p){ return vn(p)*.55 + vn(p*2.13+7.1)*.3 + vn(p*4.7+3.3)*.15; }
${SURF}
// The world repeats in x; noise must be sampled on the unwrapped plane but repeat too.
float wrapx(){ return mod(vW.x, uGrid.z); }
const vec2 DIR[6] = vec2[6](vec2(1.,0.), vec2(.5,-.8660254), vec2(-.5,-.8660254), vec2(-1.,0.), vec2(-.5,.8660254), vec2(.5,.8660254));
ivec2 hexAt(vec2 p, out vec2 local){
  float q = p.x*.57735027 - p.y/3., r = p.y*2./3., s = -q-r;
  float a = round(q), b = round(r), c = round(s);
  vec3 d = abs(vec3(a-q, b-r, c-s));
  if (d.x > d.y && d.x > d.z) a = -b-c; else if (d.y > d.z) b = -a-c;
  int row = int(b), odd = row & 1, col = int(a) + (row - odd)/2;
  local = p - vec2(1.7320508*(float(col) + float(odd)*.5), 1.5*b);
  return ivec2(col, row);
}
ivec2 nb(ivec2 c, int d){ int odd = c.y & 1;
  if (d==0) return c + ivec2(1,0); if (d==1) return c + ivec2(odd,-1); if (d==2) return c + ivec2(odd-1,-1);
  if (d==3) return c + ivec2(-1,0); if (d==4) return c + ivec2(odd-1,1); return c + ivec2(odd,1); }
vec4 cell(sampler2D t, ivec2 c){ int w = int(uGrid.x);
  if (c.y < 0 || c.y >= int(uGrid.y)) return vec4(0.); return texelFetch(t, ivec2(((c.x % w) + w) % w, c.y), 0); }
bool same(ivec2 c, vec2 t){ return c.y == int(t.y) && ((c.x - int(t.x)) % int(uGrid.x)) == 0; }

/** What a few metres of clear water do to whatever lies under them: red goes first, then the rest fades to blue. */
vec3 sea(vec3 c){
  float d = -vW.y; if (d <= 0.) return c;
  vec3 sh = shoreAt(vW.xz); float out_ = max(sh.x, 0.);
  float dd = max(0., d + (vn(vW.xz*1.1) - .5)*.08*smoothstep(.1,.4,d)); dd = mix(dd, dd*.45 + smoothstep(.5,2.9, out_ + (vn(vW.xz*.7+5.) - .5)*.7)*.62, smoothstep(.15,.5,d));
  vec3 s = mix(vec3(.055,.50,.47), vec3(.008,.265,.40), smoothstep(.10,.40,dd));
  s = mix(s, vec3(.0035,.070,.235), smoothstep(.38,.92,dd));
  s *= .88 + .24*vn(vW.xz*.45 + uTime*.02);
  float zz = (vW.z + 1.)/(uGrid.y*1.5 + .5), cold = 1. - smoothstep(.12,.27, min(zz, 1. - zz) + (vn(vW.xz*.4) - .5)*.05); s = mix(s, mix(vec3(.035,.255,.335), vec3(.004,.050,.115), smoothstep(.10,.75,dd)), cold*.90);
  s *= uDay;
  return mix(s, c*mix(vec3(1.), vec3(.60,.72,.86), cold*smoothstep(.0,.05,d))*exp(-dd*mix(vec3(4.6,.70,.72), vec3(4.2,1.7,.80), cold)), exp(-dd*mix(2.7, 5.2, cold)));
}
float quill(float x, float w){ float a = fwidth(x); return 1. - smoothstep(w, w + max(a, .004)*1.4, abs(x)); }
/** Old paper with everything the cartographers made up. dry: how much of the ink is left. */
vec3 chart(vec2 p, float dry){
  float age = fbm(p*.21), W = uGrid.z;
  vec3 c = mix(vec3(.46,.315,.155), vec3(.70,.54,.32), clamp(age*.95 + vn(p*2.6)*.22, 0., 1.));
  c *= .93 + .08*vn(p*vec2(7.,70.)) + .06*vn(p*31.);
  // Foxing and spilled drinks: warped twice over, so no stain has a straight side.
  vec2 fx = mat2(.8,.6,-.6,.8)*p + vec2(fbm(p*.9+4.), fbm(p*.9+19.))*1.9;
  float blot = fbm(fx*.42+31.), spot = fbm(mat2(.6,.8,-.8,.6)*fx*1.9+5.);
  c = mix(c, vec3(.34,.20,.085), .42*smoothstep(.60,.84, blot) + .12*smoothstep(.035,.0, abs(blot-.60)) + .30*smoothstep(.70,.86, spot));
  // Folded and unfolded for generations.
  vec2 fold = vec2(abs(fract(p.x/W*6. + .5) - .5)*W/6., abs(fract(p.y/13. + .3) - .5)*13.);
  float crease = min(fold.x, fold.y) + (vn(p*5.) - .5)*.05;
  c *= 1. - .30*exp(-crease*22.) - .10*exp(-crease*3.); c += vec3(.10,.085,.05)*exp(-abs(crease-.09)*26.);
  float line = 0., red = 0., per = W/5.;
  // Rhumb lines, as on a portolan.
  line += quill((fract(p.x/per) - .5)*per, .010) + quill((fract(p.y/per + .2) - .5)*per, .010);
  red += quill((fract((p.x + p.y)/per + .2) - .5)*per, .009) + quill((fract((p.x - p.y)/per - .2) - .5)*per, .009);
  vec2 lc; hexAt(p, lc); float e = 9.; for (int i=0;i<6;i++) e = min(e, .8660254 - dot(lc, DIR[i]));
  line = line*.34 + .20*quill(e, .008)*step(.45, vn(p*7.));
  // One drawing to a cell, shifted, sized and tilted by where it lies.
  float n = max(1., floor(W/5.2 + .5)), S = W/n; vec2 g = vec2(p.x, p.y + 2.)/S, id = floor(g); id.x = mod(id.x, n);
  float h1 = h21(id + .37), h2 = h21(id*1.7 + 9.1), h3 = h21(id*2.3 + 4.7), slot = floor(h1*18.); if (slot > 15.) slot = 10.;
  float size = .78 + .2*h2, turn = (h3 - .5)*.34; vec2 q = fract(g) - .5 - (vec2(h2, h3) - .5)*(1. - size)*.9;
  q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn))*q/size + .5;
  vec2 dx = dFdx(p)/S/size*.25, dy = dFdy(p)/S/size*.25;
  float art = (q.x > 0. && q.y > 0. && q.x < 1. && q.y < 1.) ? textureGrad(uAtlas, (vec2(mod(slot,4.), floor(slot/4.)) + q)*.25, dx, dy).a : 0.;
  // The pen skips where the paper is rough.
  // From far above the lines are thinner than a pixel: press harder there.
  float press = 1. + 1.3*uFar; art = min(1., art*press); line *= press; red *= press;
  float worn = (.74 + .26*vn(p*19.))*dry;
  c = mix(c, vec3(.36,.075,.035), clamp(red*.30, 0., 1.)*worn*(1.-art));
  c = mix(c, vec3(.105,.052,.026), clamp(line*(1.-art) + art*.9, 0., 1.)*worn);
  return c;
}
/** How far inside the north and south limits of the world; land sinks back into the page there. */
float rimOf(float z){ return min(z + 1., uGrid.w - z - 1.); }
vec4 fogAt(vec2 p){ vec4 f = texture2D(uFog, vec2(p.x/uGrid.z, (p.y + 1.)/uGrid.w)); f.r *= smoothstep(.0, .95, rimOf(p.y)); return f; }
float gKnown = 1.;
vec3 veil(vec3 lit){
  vec4 f = fogAt(vW.xz);
  float torn = (vn(vW.xz*2.1) - .5)*.20 + (vn(vW.xz*7.3) - .5)*.09 + (vn(vW.xz*21.) - .5)*.035, k = f.r + torn;
  float seen = smoothstep(.2, .8, f.g + torn*.6), known = smoothstep(.46, .475 + .06*uFar, k); gKnown = known;
  // What was seen once is remembered like a faded painting.
  float g = dot(lit, vec3(.3,.59,.11));
  vec3 c = mix(mix(vec3(g), lit, .42)*vec3(.55,.50,.42), lit, seen);
  bool bed = vW.y < -.02; if (bed) known = smoothstep(.435,.450,k); // under water the page lies on the surface; the seabed only shows it where there is no water yet
  if (known < 1.) {
    vec3 page = chart(vW.xz, 1. - smoothstep(.02,.36,f.r)*f.b);
    // The edge is scorched, and lifts a little.
    page *= mix(vec3(1.), vec3(.86,.70,.50), smoothstep(.10,.36,k)); if (!bed) page *= mix(vec3(1.), vec3(.09,.05,.03), smoothstep(.37,.46,k));
    c = mix(page, c, known);
  }
  c *= 1. - .5*known*(1. - smoothstep(.47,.70,k)); // its shadow on the land
  float ember = f.b*smoothstep(.055,.0, abs(k - .462))*(.55 + .9*vn(vW.xz*17. + uTime*3.));
  c += vec3(2.3,.74,.12)*ember + vec3(.55,.24,.07)*f.b*smoothstep(.22,.0, abs(k - .47))*.6;
  return c;
}

uniform sampler2D uTrail; uniform vec4 uTrailAt;
/** What has passed here: dent, raised rim, scorching, foam. */
vec4 trailAt(vec2 p){
  if (uTrailAt.w < .5) return vec4(0.);
  vec2 d = p - uTrailAt.xy; d.x -= uGrid.z*floor(d.x/uGrid.z + .5); d /= uTrailAt.z; float e = max(abs(d.x), abs(d.y));
  return e > .5 ? vec4(0.) : textureLod(uTrail, d + .5, 0.)*(1. - smoothstep(.44,.5,e));
}
vec2 pathTo(vec2 q, vec2 a, vec2 b){ vec2 d = b - a; float k = clamp(dot(q - a, d)/max(dot(d, d), 1e-5), 0., 1.); return vec2(length(q - a - d*k), k); }
/** Track runs through a tile as one curve between two ways, numbered from 1 as in works.ts. */
void railEnds(int id, out int a, out int b){ a = 0; b = 1; int n = 0; for (int i=0;i<5;i++) for (int j=i+1;j<6;j++) { n++; if (n == id) { a = i; b = j; } } }
float railAt(vec2 q, int id){
  int i, j; railEnds(id, i, j); vec2 e0 = DIR[i]*.8660254, e1 = DIR[j]*.8660254, a = e0; float best = 9.;
  for (int s=1;s<=8;s++) { float k = float(s)/8.; vec2 b = e0*(1.-k)*(1.-k) + e1*k*k; best = min(best, pathTo(q, a, b).x); a = b; }
  return best;
}
// What people made of the land. The layout matches Plan in works.ts number for number.
float roadAt(vec2 q, int mask){
  int n = 0; vec2 e0 = vec2(0.), e1 = vec2(0.); float best = 9.;
  for (int d=0;d<6;d++) if (((mask>>d)&1) == 1) { if (n == 0) e0 = DIR[d]*.8660254; else e1 = DIR[d]*.8660254; n++; }
  if (n == 2) { vec2 a = e0; for (int i=1;i<=8;i++) { float k = float(i)/8.; vec2 b = e0*(1.-k)*(1.-k) + e1*k*k; best = min(best, pathTo(q, a, b).x); a = b; } }
  else for (int d=0;d<6;d++) if (((mask>>d)&1) == 1) best = min(best, pathTo(q, vec2(0.), DIR[d]*.8660254).x);
  return best;
}
int tilled(int u){ return u > 0 && u < 4 ? 1 : u; }
/** Borders, grid and highlights as an overlay: rgb to add, a to keep of what lies below. */
vec4 drapes(){
  vec4 c = vec4(0.,0.,0.,1.);
  vec2 lc; ivec2 h = hexAt(vW.xz, lc);
  vec4 own = cell(uOwn, h), mk = cell(uMark, h);
  float edge = 9., rim = 9., inner = 9., gate = 9.; bool mine = abs(own.a*255. - uMe) < .5;
  int code = int(mk.r*255.+.5);
  for (int i=0;i<6;i++){
    float d = .8660254 - dot(lc, DIR[i]);
    edge = min(edge, d);
    float next = cell(uOwn, nb(h,i)).a;
    if (own.a > 0. && abs(next - own.a) > .001) rim = min(rim, d);
    if (!mine && abs(next*255. - uMe) < .5) gate = min(gate, d);
    if (code > 0 && int(cell(uMark, nb(h,i)).r*255.+.5) != code) inner = min(inner, d);
  }
  c *= 1. - .45*(1.-smoothstep(.0,.028,edge))*uLines;
  if (own.a > 0.) {
    // Your own border is a broad band with a bright edge, everyone else's a thin line: yours is found at a glance.
    float w = (mine ? 1.75 : .72)*mix(.085, .16, uFar);
    float line = smoothstep(.006,.022,rim) * (1.-smoothstep(w, w+.025, rim)), glow = 1.-smoothstep(.0, mine ? .80 : .42, rim);
    c = mix(c, vec4(own.rgb,0.), glow*glow*(mine ? .46 : .24) + uFar*(mine ? .20 : .13));
    c = mix(c, vec4(own.rgb*(mine ? 1.25 : 1.05) + .04,0.), line*(mine ? .96 : .85));
    if (mine) {
      float bright = smoothstep(.004,.016,rim)*(1. - smoothstep(w*.36, w*.36 + .014 + .02*uFar, rim)), seam = 1. - smoothstep(.0, .012 + .02*uFar, abs(rim - w - .008));
      c = mix(c, vec4(own.rgb*.12,0.), seam*.75);
      c = mix(c, vec4(mix(vec3(1.,.97,.86)*1.12, vec3(1.,.66,.16), smoothstep(.25,.45, min(own.r, min(own.g, own.b)))),0.), bright*.97); // gold where the colour itself is white
    } else c = mix(c, vec4(own.rgb*.16,0.), (1. - smoothstep(w*.12, w*.12 + .010 + .02*uFar, abs(rim - w*.2 - .01)))*.7);
  }
  // Beyond your border the ground falls into shade, so the line stands off from snow and sand alike.
  if (gate < 1.) { c *= 1. - .42*(1. - smoothstep(.0,.40,gate)); c *= 1. - .70*(1. - smoothstep(.022 + .02*uFar, .045 + .03*uFar, gate)); }
  if (code > 0) {
    vec3 m = code==2 ? vec3(1.,.16,.08) : code==3 ? vec3(1.,.86,.45) : code==4 ? vec3(.55,.95,.4) : code==5 ? vec3(1.,.72,.2) : code==6 ? vec3(.75,.7,.6) : vec3(.55,.85,1.);
    float line = 1.-smoothstep(.035,.07,inner);
    float pulse = code==2 ? .75+.25*sin(uTime*4.) : 1.;
    c = mix(c, vec4(m,0.), (code==3 ? .34 : .17)*pulse);
    c = mix(c, vec4(m*1.1,0.), line*.85*pulse);
  }
  if (same(h, uSelect)) c = mix(c, vec4(1.,.92,.68,0.), (1.-smoothstep(.05,.09,edge)) * (.75+.25*sin(uTime*3.)));
  if (same(h, uHover)) c = mix(c, vec4(1.,1.,1.,0.), (1.-smoothstep(.03,.07,edge))*.55 + .05);
  return c;
}
/** Slopes of the rings that raindrops leave. */
vec2 ringsAt(vec2 p){ vec2 o = vec2(0.); for (int k=0;k<3;k++){ vec2 q = p*(5.5 + float(k)*2.7) + float(k)*3.7, c = floor(q), f = fract(q) - .5; float h = h21(c + float(k)*17.), t = fract(uTime*(.9 + h*.7) + h*7.); vec2 d = f - (vec2(h21(c + 3.), h21(c + 5.)) - .5)*.45; float r = length(d), w = sin((r - t*.42)*44.)*exp(-abs(r - t*.42)*24.)*(1. - t); o += d/max(r, .001)*w; } return o; }
/** Lamplight after dark: how much warm light reaches this spot from towns, campfires and headlamps. */
vec3 lampAt(vec3 w, out float lit){ vec3 o = vec3(0.); lit = 0.;
  for (int i=0;i<uLamps;i++){ vec4 l = uLamp[i]; vec2 d = w.xz - l.xy; d.x -= uGrid.z*floor(d.x/uGrid.z + .5);
    if (l.z > 0.) { float r = dot(d,d)/(l.z*l.z); if (r > 1.) continue; float k = 1. - r; if (l.z > 1.) { vec2 g = w.xz*6.2, id = floor(g), f = fract(g) - .5 - (vec2(h21(id), h21(id + 7.)) - .5)*.6; lit += (1. - smoothstep(.60, mix(.80,1.05,uFar), length(d)))*step(.45, h21(id + 3.))*exp(-dot(f,f)*mix(70., 22., uFar))*l.w; } o += vec3(1.,.56,.22)*k*k*l.w*(.55 + .75*vn(w.xz*6.5 + l.xy)); }
    else { vec2 f = vec2(cos(l.w), sin(l.w)); float a = dot(d, f), s = abs(dot(d, vec2(-f.y, f.x))), R = -l.z; if (a < 0. || a > R) continue; o += vec3(1.,.80,.50)*smoothstep(.05 + a*.34, a*.10, s)*(1. - a/R)*smoothstep(0.,.12,a)*6.; } }
  return o*1.3/(1. + .38*o.r); } // however many lamps meet, eyes adjust

/** Cloud shadows, storm light, lightning, and whatever hangs in the air between us and the ground. */
vec3 air(vec3 c){
  vec4 s = skyAt(vW.xz); vec2 q = vW.xz*.115 + vec2(uTime*.021, uTime*.009); float cl = smoothstep(.50,.72, vn(q)*.62 + vn(q*2.3 + 4.)*.38);
  c *= 1. - .24*cl*(1. - uNight);
  if (uNight > .04) { float lit; vec3 la = lampAt(vW, lit); c += ((c*vec3(3.4,3.,2.4)/(1. + 2.2*max(c.r, c.g)) + vec3(.010,.006,.003))*la*.62 + vec3(1.,.62,.26)*lit*(.55 + 1.1*uFar))*uNight; }
  float storm = max(s.x*.62, max(s.y*.34, s.z*.30)); c *= mix(vec3(1.), vec3(.30,.37,.48), storm*1.15);
  float fl = uFlash.z*exp(-length(vec2(vW.x - uFlash.x - uGrid.z*floor((vW.x - uFlash.x)/uGrid.z + .5), vW.z - uFlash.y))*.24); c += (c*3.2 + vec3(.010,.013,.022))*vec3(.85,.95,1.25)*fl;
  if (s.y + s.z + s.w > .01) {
    float low = exp(-max(vW.y, 0.)*1.5), fine = vn(vW.xz*vec2(1.1,2.6) - vec2(uTime*2.6, uTime*.6)), wide = fbm(vW.xz*.55 - vec2(uTime*.16, uTime*.05)), day = 1. - uNight*.75;
    c = mix(c, vec3(.80,.86,.93)*day, clamp(s.y*(.20 + .55*fine*wide*2.)*low, 0., .78));
    c = mix(c, vec3(.74,.50,.25)*day, clamp(s.z*(.30 + .60*fine*wide*2.)*(low*.7 + .3), 0., .80));
    c = mix(c, vec3(.82,.87,.90)*day, clamp(s.w*smoothstep(.18,.80,wide + .10)*exp(-max(vW.y, 0.)*2.6)*.92, 0., .84));
  }
  return c;
}
vec3 drape(vec3 c){ vec4 d = drapes(); return c*d.a + d.rgb; }
`;
const RIM = /* glsl */ `float rimOf(float z){ return min(z + 1., uGrid.w - z - 1.); }
vec4 fogAt(vec2 p){ vec4 f = texture2D(uFog, vec2(p.x/uGrid.z, (p.y + 1.)/uGrid.w)); f.r *= smoothstep(.0, .95, rimOf(p.y)); return f; }
`;
const VERT_HEAD = `varying vec3 vW; varying vec3 vN; uniform sampler2D uFog; uniform vec4 uGrid;\n${RIM}`;
const VERT_POS = `#include <project_vertex>
  { vec4 wp = vec4(transformed, 1.); vec3 wn = objectNormal;
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp; wn = mat3(instanceMatrix) * (wn / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)));
  #endif
  #ifdef RISE
    { // Newly charted land swells up out of the page and settles.
      vec4 at = modelMatrix * wp; vec4 f = fogAt(at.xz);
      wp.y *= smoothstep(.24,.84,f.r) * (1. + .55*f.b*sin(3.14159*f.r));
      mvPosition = viewMatrix * modelMatrix * wp; gl_Position = projectionMatrix * mvPosition;
    }
  #endif
  vW = (modelMatrix * wp).xyz; vN = normalize(mat3(modelMatrix) * wn); }`;

/** Photographed materials on everything that is built. Weak machines go without. (The number of the material is the same at every corner of a piece. It must not be a `flat` varying: on Windows that sends every triangle through an emulated geometry shader and doubles the time per frame.) */
let skinned = 0;
const skinUniforms = { uSkinC: { value: null as THREE.Texture | null }, uSkinN: { value: null as THREE.Texture | null }, uLook: { value: SKINS.map((n) => new THREE.Vector4(...LOOK[n])) } };
export function setSkins(size: number) { skinned = size; if (size) { const t = skinTextures(size); skinUniforms.uSkinC.value = t.color; skinUniforms.uSkinN.value = t.relief; } }
const WEAR = /* glsl */ `precision highp sampler2DArray; uniform sampler2DArray uSkinC, uSkinN; uniform vec4 uLook[${SKINS.length}]; varying vec4 vLoc;
float skinRough = -1., skinMetal = 0.; vec3 skinN = vec3(0.); vec2 skinDx = vec2(0.), skinDy = vec2(0.);
/** Lays the picture of a material on a piece, by its own shape rather than by where it stands. */
void wear(inout vec3 c, float outdoors){
  int id = int(vLoc.w + .5); bool turned = id >= 32; if (turned) id -= 32; if (id == 0) return;
  vec4 look = uLook[id - 1]; vec3 L = vLoc.xyz, lx = dFdx(L), ly = dFdy(L), n = cross(lx, ly); n = abs(n)/max(length(n), 1e-12); vec2 u, ux, uy; float S = look.x;
  bool roofing = id >= ${SKIN.tile} && id <= ${SKIN.thatch};
  if (turned && n.y < .92) { // round things: the picture is wrapped about them a whole number of times
    float r = max(length(L.xz), 1e-4), R = max(1., floor(6.2831853*exp2(floor(log2(r)*2. + .5)*.5)/S + .5))*S/6.2831853, lift = roofing ? 1./max(.35, sqrt(1. - n.y*n.y)) : 1.;
    u = vec2(atan(L.z, L.x)*R, L.y*lift); ux = vec2((L.x*lx.z - L.z*lx.x)/(r*r)*R, lx.y*lift); uy = vec2((L.x*ly.z - L.z*ly.x)/(r*r)*R, ly.y*lift);
  } else if (roofing && n.y < .97) { float lift = 1./max(.3, sqrt(1. - n.y*n.y)); if (n.x > n.z) { u = vec2(L.z, L.y*lift); ux = vec2(lx.z, lx.y*lift); uy = vec2(ly.z, ly.y*lift); } else { u = vec2(L.x, L.y*lift); ux = vec2(lx.x, lx.y*lift); uy = vec2(ly.x, ly.y*lift); } }
  else if (n.y > max(n.x, n.z)) { u = L.xz; ux = lx.xz; uy = ly.xz; } else if (n.x > n.z) { u = L.zy; ux = lx.zy; uy = ly.zy; } else { u = L.xy; ux = lx.xy; uy = ly.xy; }
  skinDx = ux; skinDy = uy; skinRough = look.z; skinMetal = look.w;
  vec2 f = vec2(1., -1.)/S; float wide = max(dot(ux, ux), dot(uy, uy))/(S*S); if (wide > .5) return; // smaller than a dot on the screen
  float near = 1. - smoothstep(.05, .5, wide); vec3 at = vec3(u*f, float(id - 1)); vec3 p = textureGrad(uSkinC, at, ux*f, uy*f).rgb*2., q = textureGrad(uSkinN, at, ux*f, uy*f).xyz;
  // A second look at a larger scale, so that long walls are stained and never repeat.
  vec3 w = textureGrad(uSkinC, vec3(u.yx*f*.23 + .37, float(id - 1)), ux.yx*f*.23, uy.yx*f*.23).rgb*2.;
  c *= mix(vec3(1.), p*mix(vec3(1.), w, .38)*mix(.80, 1.13, q.z), near); skinRough = clamp(look.z + (.5 - q.z)*.22 + (dot(p, vec3(.33)) - 1.)*-.10, .12, 1.); skinN = vec3((q.xy*2. - 1.)*look.y*near, 1.);
  if (outdoors > .5) {
    bool stone = id <= 2 || id == ${SKIN.carved} || id == ${SKIN.crag} || id == ${SKIN.brick} || id == ${SKIN.concrete};
    if (stone) { // rain runs down walls, and moss finds the joints and ledges
      float run = vn(vec2(vW.x*9. + vW.z*7., vW.y*1.3)), damp = vn(vW.xz*1.9 + vec2(vW.y*1.3, 7.)); c *= 1. - .20*smoothstep(.55, .85, run)*(1. - abs(vN.y));
      float moss = smoothstep(.62, .84, damp + (.5 - q.z)*.34 + max(vN.y, 0.)*.10)*near*(1. - uSnow); c = mix(c, vec3(.075,.105,.030)*(.6 + .9*p.g), moss*.55); skinRough = mix(skinRough, 1., moss); }
    float wet = skyAt(vW.xz).x; if (wet > .01) { c *= 1. - .30*wet*(1. - look.w); skinRough *= mix(1., .38, wet*(.55 + .45*clamp(vN.y, 0., 1.))); }
  }
}
/** The relief, turned into the frame of whatever it lies on. */
vec3 grain(vec3 n, vec3 eye){ if (skinN.z < .5) return n; vec3 q0 = dFdx(eye), q1 = dFdy(eye), a = cross(q1, n), b = cross(n, q0), T = a*skinDx.x + b*skinDy.x, B = a*skinDx.y + b*skinDy.y; float d = max(dot(T,T), dot(B,B)); if (d < 1e-20) return n; return normalize(n + (T*skinN.x + B*skinN.y)*inversesqrt(d)); }
`;

function weave(m: THREE.Material, key: string, edit: (s: { vertexShader: string; fragmentShader: string }) => void) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, skinUniforms);
    s.vertexShader = VERT_HEAD + s.vertexShader.replace("#include <project_vertex>", VERT_POS);
    s.fragmentShader = COMMON + s.fragmentShader;
    edit(s);
  };
  m.customProgramCacheKey = () => key + (skinned ? "+" : "");
}

export function groundMaterial(fine: boolean) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }), maps = groundTextures(fine ? 1024 : 512);
  m.defines = { ...m.defines, RISE: 1 };
  weave(m, `ground${fine}`, (s) => {
    Object.assign((s as unknown as { uniforms: Record<string, unknown> }).uniforms, { uPaint: { value: maps.color }, uRelief: { value: maps.relief } });
    s.vertexShader = "attribute vec4 mat; varying vec4 vMat;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vMat = mat;");
    s.fragmentShader = /* glsl */ `precision highp sampler2DArray;
      uniform sampler2DArray uPaint, uRelief, uTown; varying vec4 vMat;
      float snowy = 0., wetness = 0.; vec3 lean = vec3(0.);
      struct Mat { vec3 c; float h; vec3 n; };
      // One material on one plane, looked up at two scales so the repeat never shows.
      Mat paint(int l, vec2 q, vec2 dx, vec2 dy, float size, vec3 U, vec3 V){
        vec2 a = q/size; mat2 R = mat2(.79,.61,-.61,.79); vec2 b = R*a*.37 + .31;
        vec4 p = textureGrad(uPaint, vec3(a, float(l)), dx/size, dy/size), w = textureGrad(uPaint, vec3(b, float(l)), R*dx/size*.37, R*dy/size*.37);
        vec2 r = textureGrad(uRelief, vec3(a, float(l)), dx/size, dy/size).xy*2. - 1.;
        return Mat(p.rgb*2.*mix(vec3(1.), w.rgb*2., .55), p.a, U*r.x + V*r.y);
      }
      // The higher material shows through first, so grass grows between stones and sand fills cracks.
      Mat lay(Mat a, Mat b, float t){ float k = smoothstep(0., 1., clamp((t*1.5 - .25) + (b.h - a.h)*.9*(1. - abs(t*2.-1.)), 0., 1.)); return Mat(mix(a.c, b.c, k), mix(a.h, b.h, k), mix(a.n, b.n, k)); }
      vec3 calm(vec3 c, float k){ return mix(vec3(dot(c, vec3(.32,.55,.13))), c, k); }\n` + s.fragmentShader
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
      {
        vec2 p = vW.xz; vec3 shr = shoreAt(p); float y = vW.y;
        // Seen through moving water the bottom swims: shift what we read by the slope of the surface.
        if (y < 0.) p += rippleAt(p).xy*min(.10, -y*.35);
        float slope = 1. - clamp(vN.y, 0., 1.), n = fbm(p*2.6), broad = fbm(p*.31 + 11.);
        vec3 tile = diffuseColor.rgb, X = vec3(1.,0.,0.), Z = vec3(0.,0.,1.), Y = vec3(0.,1.,0.), dpx = dFdx(vW), dpy = dFdy(vW);
        vec2 dx = dpx.xz, dy = dpy.xz;
        float green = smoothstep(.0, .12, tile.g - max(tile.r*.86, tile.b));
        tile = mix(tile, tile*uTint, green*.75);
        tile = calm(tile, .84) * mix(vec3(.80,.88,.80), vec3(1.20,1.16,.98), broad);
        tile = mix(tile, vec3(dot(tile, vec3(.34,.56,.1)))*vec3(.92,1.12,.42), green*.62); // meadow, not neon
        // Damp hollows are greener, dry rises paler.
        tile *= mix(vec3(1.), vec3(1.10,1.02,.80), green*smoothstep(.45,.75, vn(p*.7+4.))*.6);
        Mat g; float mottle = fbm(p*.95 + 31.); float dry = clamp(vMat.x + (n-.5)*.9*step(.01,vMat.x) + (mottle-.62)*1.5*smoothstep(.3,.8,vMat.x)*(1.-vMat.y), 0., 1.);
        // Green shows through where the steppe holds water.
        tile = mix(tile, vec3(.30,.36,.13), (1.-dry)*smoothstep(.3,.8,vMat.x)*.75);
        if (dry < .99) { g = paint(0, p, dx, dy, 1.7, X, Z); g.c *= tile;
          float wood = smoothstep(.42,.70, vn(p*1.15 + 21.)*.7 + n*.45); if (wood > .01) { Mat f = paint(7, p, dx, dy, 2.2, X, Z); f.c *= tile*vec3(.98,.92,.80); g = lay(g, f, wood); }
          // Tussocks: the turf stands in soft cushions.
          float tus = vn(p*6.3)*.6 + vn(p*13.7)*.4; g.c *= .72 + .56*tus;
          // Wind rolls through the grass in long bright bands.
          float gustAt = vn(p*vec2(.55,1.25) - uTime*vec2(.62,.20)*(1. + uGale)); g.c *= 1. + (smoothstep(.55,.80,gustAt)*.17 - smoothstep(.45,.20,gustAt)*.06)*(.6 + uGale)*(.6 + .8*tus)*(1. - uSnow); g.h = mix(g.h, tus, .45); }
        if (dry > .01) { Mat d = paint(1, p, dx, dy, 1.9, X, Z); float tus = vn(p*5.1 + 3.)*.6 + vn(p*11.3)*.4; d.c *= tile*(.78 + .44*tus); d.h = mix(d.h, tus, .35); if (dry < .99) g = lay(g, d, dry); else g = d; }
        float polar = smoothstep(.10,.34, vMat.w), sandy = max(vMat.y*(1. - polar), (1. - smoothstep(.06,.150, y + (n-.5)*.07))*(1. - polar));
        if (sandy > .01) {
          Mat d = paint(3, p, dx, dy, 2.1, X, Z);
          float shore = 1. - smoothstep(.06,.2,y); vec2 wash = swash(p, shr.y); float reach = wash.y + .003;
          vec3 sand = mix(calm(tile, 1.1)*vec3(1.05,1.,.93), vec3(.80,.62,.39), shore);
          d.c *= sand * mix(1., mix(.52, 1., smoothstep(reach-.004, reach+.012, y)), shore);
          d.n *= mix(1., smoothstep(reach-.02, reach+.04, y)*.75 + .25, shore); wetness = shore*(1. - smoothstep(reach-.004, reach+.006, y))*step(-.01, y);
          g = lay(g, d, sandy);
        }
        // ---- fields, yards and tracks ----
        float trod = 0.;
        { vec2 lc; ivec2 hx = hexAt(p, lc); ivec4 wk = ivec4(cell(uWork, hx)*255. + .5);
        int use = wk.r, V = wk.b, mask = wk.g & 63; bool ruin = (wk.a & 8) == 8; float px = length(dx) + length(dy);
        if ((use > 0 || mask > 0 || (wk.a >> 4) > 0) && y > -.03) {
          vec2 bend = (vec2(vn(p*1.7), vn(p*1.7 + 9.)) - .5)*.15; float rough = vn(p*13.) - .5, rough2 = vn(p*4.3 + 5.) - .5;
          int line = wk.a >> 4; float steel = 9.; if (line > 0) { int ra, rb; railEnds(line, ra, rb); mask &= ~((1<<ra)|(1<<rb)); steel = railAt(lc, line); } float rd = mask > 0 ? roadAt(lc + bend, mask) : 9., m = 9.;
          if (mask > 0 && (mask & (mask - 1)) == 0 && line == 0 && use != 10) { int w = 0; for (int d=0;d<6;d++) if (mask == (1<<d)) w = d; rd += .09*(1. - smoothstep(-.06,.34, dot(lc, DIR[w]) + rough2*.2)); } // a road to nowhere peters out
          if (use > 0) for (int d=0;d<6;d++) { bool join = tilled(int(cell(uWork, nb(hx, d)).r*255. + .5)) == tilled(use); m = min(m, .8660254 - dot(lc, DIR[d]) - (join ? .022 : .10)); }
          m += rough*.022 + rough2*.05; if (use < 3) m = min(min(m, min((y - .135)*1.4, (.15 - slope)*.7) + rough2*.03), rd - .118); // a verge along roads, grass on the banks
          float an = radians(float(V%3)*60. + 30.); vec2 U = vec2(cos(an), sin(an)), Q = vec2(-U.y, U.x); float u = dot(lc, U), v = dot(lc, Q);
          float s0 = (float((V>>2)&7)/7. - .5)*.36, s1 = (float((V>>3)&7)/7. - .5)*.5, s2 = (float((V>>5)&7)/7. - .5)*.5, su = v > s0 ? s1 : s2;
          float yard = length(vec2(u - .5, v - s0)) - .21 + rough*.03 + rough2*.06, wet = .8 + .35*vn(p*1.9);
          Mat e = paint(6, p, dx, dy, .95, X, Z); float clod = vn(p*34.)*.6 + vn(p*71.)*.4;
          if (use == 10) {
            vec4 tn = texture(uTown, vec3(lc/1.9 + .5, float(V))); int paved = wk.a & 3;
            float fine_ = 1. - smoothstep(.012,.04,px), st = (tn.r - .5)*.2 + rough*.007*fine_, edge = (tn.g - .5)*.5 + rough2*.10 + rough*.03, wall = tn.a*.08, town = 1. - smoothstep(-.03,.07,edge);
            // Yards: earth trodden bare by the doors, grass where nobody walks.
            float tread = clamp(town*(.42 + .62*vn(p*7.3)) + smoothstep(.05,.012,wall)*.75 + smoothstep(.05,.0,st)*.45, 0., 1.);
            Mat d; d.c = mix(vec3(.21,.150,.090), vec3(.40,.305,.195), clamp(clod*.45 + e.h*.6, 0., 1.))*(.8 + .3*vn(p*2.7)); d.h = .35 + e.h*.45; d.n = e.n;
            g = lay(g, d, tread*smoothstep(.13,-.02,edge)); trod = max(trod, town);
            // Kitchen gardens in their rows.
            if (tn.b > .02) { Mat k; k.c = mix(vec3(.10,.056,.030), mix(vec3(.16,.30,.05), vec3(.30,.42,.09), vn(p*31.)), smoothstep(.62,.95,tn.b)*.85)*(.7 + .7*e.h); k.h = .4 + .3*tn.b; k.n = e.n*.8; g = lay(g, k, smoothstep(.08,.42,tn.b)); }
            // Streets: dirt in a village, cobbles in a town, dressed setts with a gutter in a city; outside they turn into the road.
            float in_ = smoothstep(.10,-.04,edge)*(paved == 0 ? smoothstep(.45,.2, length(lc))*.8 : 1.), k = smoothstep(.007,-.007,st);
            if (k > .01) {
              Mat r = d; r.c *= 1.10; r.h = .5; if (in_ > .01) { float S = paved == 2 ? .30 : .36; Mat c = paint(5, p, dx, dy, S, X, Z); c.c *= paved == 2 ? vec3(.36,.335,.29) : vec3(.335,.275,.205); c.c *= .84 + .32*vn(p*3.3); c.h = .45 + c.h*.4; r = lay(r, c, in_); }
              float rut = smoothstep(.014,.003, abs(st + .040))*(1. - in_)*fine_; r.c *= 1. - .3*rut;
              r.c *= 1. - .26*smoothstep(-.016,-.004,st)*fine_*in_; // the gutter
              g = lay(g, r, k); }
            if (paved > 0) { float kerb = smoothstep(.0045,.002, abs(st - .002))*fine_*in_; g.c = mix(g.c, vec3(.50,.46,.39)*(.7 + .5*h21(floor(p*38.))), kerb*.8); }
            // Walls keep the light off the ground beside them, and rain splashes mud up against them.
            g.c *= mix(1., mix(.50, 1., smoothstep(-.006,.046,wall)), 1. - .3*uFar); rd = 9.; use = 0;
          }
          if (use == 1) {
            int id = (v > s0 ? 2 : 0) + (u > su ? 1 : 0), crop = (wk.a & 7) < 7 ? (wk.a & 7) : (V*7 + id*5 + (V>>4)) % 6;
            float lane = min(abs(v - s0), abs(u - su)) + rough*.012;
            float per = crop == 0 ? .09 : crop == 3 ? .1125 : crop == 5 ? .0675 : crop == 1 ? .0675 : crop == 6 ? .09 : .045;
            float w = (v + 1. + (vn(p*5.) - .5)*.006)/per, rw = cos(w*6.2831853), vis = 1. - smoothstep(.22, .75, px/per);
            vec3 soil = mix(vec3(.105,.058,.030), vec3(.21,.125,.066), clod)*wet, c = soil; float cover = 0., tall = 1.;
            if (crop == 0) { c = mix(vec3(.50,.32,.075), vec3(.74,.53,.17), vn(p*vec2(41.)) ); cover = .62 + .38*smoothstep(-.7, .4, rw); }
            else if (crop == 1) { c = mix(vec3(.11,.27,.035), vec3(.24,.42,.075), vn(p*37.)); cover = smoothstep(-.35, .45, rw); }
            else if (crop == 3) { c = (V&1) == 1 ? vec3(.12,.30,.12) : vec3(.20,.10,.17); cover = smoothstep(.1, .8, rw)*smoothstep(-.6, .3, cos(u/.09*6.2831853)); }
            else if (crop == 4) { c = mix(vec3(.45,.33,.12), vec3(.62,.49,.22), vn(p*39.)); cover = .5 + .5*smoothstep(-.5, .5, rw); }
            else if (crop == 5) { c = (V&2) == 2 ? mix(vec3(.17,.09,.40), vec3(.34,.20,.62), vn(p*43.)) : mix(vec3(.55,.42,.02), vec3(.86,.70,.06), vn(p*43.)); c = mix(vec3(.12,.24,.04), c, smoothstep(.2,.7, vn(p*29.))); cover = smoothstep(-.4, .4, rw); }
            else if (crop == 6) { c = mix(vec3(.10,.17,.17), vec3(.30,.44,.47), smoothstep(.3,.7, vn(p*2.2 + uTime*.03))); cover = .85; soil = vec3(.08,.10,.06); }
            if (ruin) { cover *= .25*step(.55, vn(p*6.)); soil *= .35; }
            float mean = crop == 0 ? .85 : crop == 3 ? .28 : crop == 4 ? .75 : crop == 2 ? 0. : crop == 6 ? .85 : .5;
            Mat d; d.c = mix(soil*(.7 + .7*e.h), c*(.75 + .5*e.h), mix(mean, cover, vis)); d.h = .45 + .3*rw*vis; d.n = e.n*.7 + vec3(Q.x, 0., Q.y)*sin(w*6.2831853)*vis*(crop == 2 ? .85 : crop == 6 ? .05 : .5);
            g = lay(g, d, smoothstep(.0, .045, min(min(m, lane - .018), yard)));
            // The headland: short grass, worn by feet.
            float path = smoothstep(.034, .012, lane)*smoothstep(.0,.05,m); g.c = mix(g.c, vec3(.27,.23,.10)*(.6+.8*g.h), path*.45);
          } else if (use == 2) {
            float per = .15, rw = cos((v - s0)/per*6.2831853), vis = 1. - smoothstep(.25,.8,px/per);
            Mat d; vec3 soil = mix(vec3(.17,.085,.045), vec3(.30,.165,.09), clod)*wet; if (ruin) soil *= .35;
            d.c = soil*(.7 + .7*e.h); d.h = .5; d.n = e.n + vec3(Q.x,0.,Q.y)*sin((v - s0)/per*6.2831853)*.45*vis;
            g = lay(g, d, smoothstep(.0,.05,min(m, yard))*mix(.55, smoothstep(-.55,.35,rw), vis));
          } else if (use == 3) {
            float in_ = smoothstep(-.02,.06,m); g.c = mix(g.c, g.c*vec3(1.18,1.14,.72) + vec3(.012,.012,.0), in_*.75); g.h = mix(g.h, .5, in_*.4);
            Mat d; d.c = mix(vec3(.13,.080,.045), vec3(.25,.165,.095), clod)*wet*(.7+.7*e.h); d.h = e.h; d.n = e.n*1.2;
            float mud = max(smoothstep(.62,.80, fbm(p*2.3 + 17.) + .16*exp(-m*9.)), smoothstep(.14,-.02, length(vec2(u - .3, v - s0 - .3)) - .06 + rough*.05)); g = lay(g, d, in_*mud*.85);
          }
          if (use > 0 && use != 3) { // trodden earth round the buildings, or over the whole of a working site
            float site = use < 3 ? smoothstep(.03,-.05, yard)*smoothstep(.0,.05,m) : smoothstep(.72,.52, length(lc) + rough2*.24 + rough*.08)*smoothstep(-.06,.05,m);
            vec3 a = vec3(.24,.165,.095), b = vec3(.40,.29,.175);
            if (use == 4) { a = vec3(.13,.105,.085); b = vec3(.27,.215,.17); } else if (use == 5) { a = vec3(.42,.37,.28); b = vec3(.66,.60,.48); } else if (use == 7) { a = vec3(.27,.17,.08); b = vec3(.50,.35,.17); } else if (use == 9) { a = vec3(.055,.045,.040); b = vec3(.24,.19,.14); }
            if (ruin) { a = vec3(.022,.018,.016); b = vec3(.075,.06,.05); }
            float n2 = fbm(p*6.); Mat d; d.c = mix(a, b, clamp(n2*1.15 + (clod - .5)*.5, 0., 1.))*(.62 + .8*e.h); d.h = e.h; d.n = e.n*1.25;
            if (use > 3) site *= mix(.72, 1., smoothstep(.25,.6, vn(p*3.1 + 40.)));
            g = lay(g, d, site); trod = max(trod, site);
          }
          if (rd < .3) { // a beaten track: two ruts, a grassy crown, stones along the edge
            float rs = rd + rough*.020 + (vn(p*31.) - .5)*.012, k = smoothstep(.088, .062, rs), seen_ = 1. - smoothstep(.02,.07,px);
            if ((wk.g & 64) == 64) k *= smoothstep(.42,.60, vn(p*5.5 + 3.));
            Mat d; d.c = mix(vec3(.26,.175,.095), vec3(.52,.385,.235), clamp(clod*.55 + e.h*.55, 0., 1.))*(.85 + .25*vn(p*2.7)); d.h = .35 + e.h*.4; d.n = e.n*1.1;
            float rut = smoothstep(.016,.004, abs(rs - .034)); d.c *= 1. - .34*rut*seen_; d.h -= .25*rut;
            float crown = smoothstep(.016,.004, rs)*smoothstep(.35,.6, vn(p*7.))*seen_; d.c = mix(d.c, g.c, crown*.75);
            // Pebbles kicked to the side.
            vec2 cl = floor(p*46.); float peb = step(.80, h21(cl))*smoothstep(.40,.18, length(fract(p*46.) - .5))*smoothstep(.040,.055,rs)*seen_; d.c = mix(d.c, vec3(.42,.38,.33)*(.6+.6*h21(cl+3.)), peb);
            float soft = smoothstep(.17,.07, rs)*.5*(1.-k); g.c = mix(g.c, g.c*vec3(1.05,.92,.66), soft);
            g = lay(g, d, k); trod = max(trod, k);
          }
          if (steel < .3) { // the railway bed: sharp grey stone, rusty and oily between the rails
            float edge = steel + rough*.022 + (vn(p*37.) - .5)*.016, k = smoothstep(.128, .100, edge), fine_ = 1. - smoothstep(.02,.06,px);
            vec2 gq = p*52., gi = floor(gq), gf = fract(gq) - .5; float far_ = 9.; vec2 at_ = vec2(0.); for (int a=-1;a<=1;a++) for (int b=-1;b<=1;b++) { vec2 o = vec2(float(a), float(b)), c = o + (vec2(h21(gi + o), h21(gi + o + 7.)) - .5)*.8, v2 = gf - c; if (dot(v2,v2) < far_) { far_ = dot(v2,v2); at_ = v2; } }
            float lump = 1. - smoothstep(.05,.42, sqrt(far_)); float tone_ = h21(gi + floor(gf - at_ + .5));
            Mat d; d.c = mix(vec3(.235,.225,.215), vec3(.44,.425,.405), tone_)*(.55 + .75*mix(.6, lump, fine_)); d.c = mix(d.c, vec3(.17,.105,.065), smoothstep(.055,.0,steel)*.55); d.h = .4 + .6*lump; d.n = vec3(at_.x, 0., at_.y)*1.9*fine_;
            if ((wk.g & 64) == 64) d.c *= .55;
            g.c *= 1. - .30*smoothstep(.20,.10,steel); g = lay(g, d, k); trod = max(trod, smoothstep(.2,.1,steel));
          }
        } }
        // Bare rock on anything steep or high, projected from the side so it never smears.
        float crag = clamp(smoothstep(.17,.34, slope + (n-.5)*.10)*smoothstep(.16,.34,y) + smoothstep(.62,.95,y)*.9, 0., 1.)*(1. - .85*trod);
        if (crag > .01) {
          bool ew = abs(vN.x) > abs(vN.z);
          vec2 sq = ew ? vW.zy : vW.xy, sx = ew ? dpx.zy : dpx.xy, sy = ew ? dpy.zy : dpy.xy; vec3 su = ew ? Z : X;
          Mat a = paint(8, sq, sx, sy, 1.7, su, Y), b = paint(2, p, dx, dy, 1.8, X, Z);
          Mat d = lay(b, a, smoothstep(.18,.5,slope));
          float band = vn(vec2(p.x*.5+p.y*.35, y*9.));
          d.c *= mix(vec3(.205,.185,.170), vec3(.40,.355,.305), broad*.6 + band*.4); d.n *= 1.35;
          // Moss and scree collect on ledges.
          d.c = mix(d.c, tile*.62*(.6+.8*d.h), smoothstep(.5,.85, vN.y)*(1.-smoothstep(.55,.95,y))*.55);
          g = lay(g, d, crag);
        }
        if (y < .0) {
          float d = -y;
          g.c += g.c*vec3(1.,1.06,.92)*causticAt(p)*5.*smoothstep(.01,.09,d)*(1.-smoothstep(.40,1.,d));
        }
        // High snow lies in the gullies and on the ledges; rock ribs stand out of it.
        float cap = smoothstep(.88,1.02, y + (n-.5)*.55 - slope*.62 + (.5 - g.h)*.30 + uSnow*.55);
        // Snow settles in drifts first, then everywhere the ground is not too steep.
        float drift = fbm(p*.9+2.)*.75 + (1.-g.h)*.16;
        float inland = uSnow > 0. ? 1. - smoothstep(.02,.25, shoreAt(p).y) : 0.; // the sea keeps its beach bare, a river does not
        float frost = smoothstep(1.02 - uSnow*.98, 1.22 - uSnow*.9, drift + .28) * smoothstep(.03 - .055*inland, .12 - .105*inland, y) * (1.-smoothstep(.34 + .22*inland, .62 + .28*inland, slope));
        frost *= smoothstep(.0,.12,uSnow) * (1. - .85*vMat.y);
        snowy = max(max(cap, frost*.95), max(vMat.w*(1.-crag*.7)*smoothstep(.03,.1,y), polar*(1. - crag*.55)*smoothstep(-.10,.02,y)));
        if (snowy > .01) { Mat d = paint(4, p, dx, dy, 3.1, X, Z); d.c *= mix(vec3(.57,.63,.71), vec3(.75,.765,.785), smoothstep(.3,.75,n)); g = lay(g, d, snowy);
          // Wind-polished ice between the drifts, cracked and blue; blue walls where it breaks off into the sea.
          float glaze = polar*(1. - crag)*smoothstep(.56,.70, fbm(p*.62 + 41.) + (.5 - g.h)*.12), wall = polar*smoothstep(.20,.55,slope)*smoothstep(.34,.10,y);
          if (glaze + wall > .01) { vec2 q = p*2.1 + (vec2(vn(p*3.), vn(p*3. + 7.)) - .5)*.7; float c1 = abs(vn(q) - .5), c2 = abs(vn(q*2.7 + 9.) - .5), crack = smoothstep(.030,.0,c1) + .6*smoothstep(.036,.0,c2), deep = vn(p*1.4 + 3.);
            vec3 ice = mix(vec3(.33,.62,.80), vec3(.10,.36,.60), deep*.8)*(.85 + .3*vn(p*17.)); ice = mix(ice, vec3(.80,.90,.96), clamp(crack, 0., 1.)*.85); ice = mix(ice, vec3(.16,.50,.74)*(.7 + .6*vn(vec2(p.x*5. + p.y*5., y*34.))), wall);
            float t = clamp(max(glaze, wall), 0., 1.); g.c = mix(g.c, ice, t*.86); g.n *= 1. - t*.75; snowy *= 1. - t*.7; wetness = max(wetness, t*.8); } }
        // Boots, hooves, wheels and shells leave their marks: deep and blue in snow, damp and dark in sand and soil.
        { vec4 tr = trailAt(p); if (tr.x + tr.y + tr.z > .004 && y > -.05) {
          float e = uTrailAt.z/2600., soft = mix(.62, 1., snowy)*(1. - .7*smoothstep(.30,.42,slope)); vec4 a = trailAt(p + vec2(e,0.)), b = trailAt(p - vec2(e,0.)), c = trailAt(p + vec2(0.,e)), d = trailAt(p - vec2(0.,e));
          g.n += vec3((a.x - a.y*.8) - (b.x - b.y*.8), 0., (c.x - c.y*.8) - (d.x - d.y*.8))*.95*soft;
          g.c *= mix(vec3(1.), mix(vec3(.60,.55,.50), vec3(.52,.66,.86), snowy), tr.x*soft); g.c *= 1. + tr.y*(1. - tr.x)*mix(.10,.14,snowy);
          float burnt = smoothstep(.02,.75, tr.z + (g.h - .5)*.3*tr.z); g.c = mix(g.c, vec3(.040,.034,.030)*(.6 + .8*vn(p*23.)), burnt*.88); snowy *= 1. - burnt; } }
        // Creases stay dark; cloud shadows drift over.
        diffuseColor.rgb = g.c * mix(mix(.70, .93, snowy), mix(1.16, 1.07, snowy), smoothstep(.05,.7,g.h)); { float wet_ = skyAt(p).x*(1. - snowy); wetness = max(wetness, wet_*(.30 + .70*smoothstep(.52,.72, vn(p*1.3))*smoothstep(.30,.10,slope))); diffuseColor.rgb *= 1. - .30*wet_; }
        lean = g.n;
      }`)
      .replace("#include <normal_fragment_maps>", /* glsl */ `#include <normal_fragment_maps>
      normal = normalize(normal + (viewMatrix*vec4(lean*(1.05 - uFar*.45), 0.)).xyz);`)
      .replace("#include <opaque_fragment>", `
      outgoingLight += snowy * pow(vn(vW.xz*61.)*vn(vW.xz*47.+3.), 14.) * 5. * (1.-uFar);
      if (wetness > .01) { // a film of water holds the sky and the sun for a moment
        vec3 V = normalize(cameraPosition - vW), n = normalize(vec3(vN.x,1.,vN.z)*vec3(.4,1.,.4) + vec3(rippleAt(vW.xz).x,0.,rippleAt(vW.xz).y)*.02 + vec3(ringsAt(vW.xz),0.).xzy*.16*skyAt(vW.xz).x), R = reflect(-V, n), H = normalize(uSun + V); float fr = .03 + .97*pow(1. - clamp(dot(n,V),0.,1.), 5.);
        outgoingLight += uDay*wetness*(mix(vec3(.72,.80,.84), vec3(.17,.40,.72), clamp(R.y,0.,1.))*fr*1.6 + vec3(1.,.9,.72)*pow(max(dot(n,H),0.),180.)*2.);
      }
      outgoingLight = air(sea(outgoingLight));
      if (vW.y > -.012) outgoingLight = drape(outgoingLight);
      outgoingLight = veil(outgoingLight);\n#include <opaque_fragment>`);
  });
  return m;
}

export function waterMaterial() {
  const t = seaTextures(); uniforms.uRipple.value = t.ripple; uniforms.uFroth.value = t.froth;
  // Colours leave the shader already multiplied by coverage, so glints stay bright on clear water.
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  weave(m, "water", (s) => {
    s.vertexShader = s.vertexShader.replace(VERT_HEAD, `${VERT_HEAD}uniform float uTime;\nattribute float depth; varying float vD;\n${NOISE}${SURF}`).replace("#include <begin_vertex>", SEA_VERT);
    s.fragmentShader = "varying float vD; uniform vec4 uHull[24]; uniform vec2 uBeam[24];\n" + s.fragmentShader.replace("#include <color_fragment>", SEA_COLOR).replace("#include <normal_fragment_maps>", SEA_NORMAL).replace("#include <opaque_fragment>", SEA_LIGHT);
  });
  return m;
}

/** Beyond the last row the chart has its margin: ruled border, bare paper, a torn edge, and the desk it lies on. */
export function marginMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
  weave(m, "margin", (s) => {
    s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vec3 objectNormal = vec3(0.,1.,0.);");
    s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", /* glsl */ `
      {
        vec2 p = vW.xz; float e = -rimOf(p.y), side = p.y < 0. ? 0. : 40.;
        vec3 page = chart(p, 1. - smoothstep(-.05,.3,e));
        // Ruled by a patient hand: thin line, graduated bars, thick line, thin line.
        float px = p.x + (vn(vec2(p.x*.9, side)) - .5)*.02, ey = e + (vn(vec2(p.x*1.7, side + 9.)) - .5)*.022, n = floor(uGrid.x/2.)*2., u = px/uGrid.z*n, bar = mod(floor(u), 2.), f = fract(u);
        float ink = quill(ey - .34, .010) + quill(ey - .42, .006) + quill(ey - .74, .007) + quill(ey - .90, .030) + quill(ey - 1.02, .007), in_ = smoothstep(.42,.43,ey)*(1. - smoothstep(.73,.74,ey));
        float tick = quill((f - .5)/n*uGrid.z, .006)*smoothstep(.55,.56,ey) + quill((min(f, 1. - f))/n*uGrid.z, .008); ink += in_*tick;
        float worn = .62 + .38*vn(p*17.)*1.2;
        page = mix(page, vec3(.40,.085,.04), in_*bar*.72*worn); page = mix(page, vec3(.62,.44,.16), in_*(1. - bar)*.30*worn);
        // Little suns between the bars, every sixth part.
        float w6 = uGrid.z/n*6.; vec2 q = vec2((fract(px/w6) - .5)*w6, ey - 1.62); float r = length(q), a = atan(q.y, q.x);
        ink += quill(r - .15, .008) + quill(r - .19, .005) + smoothstep(.02,.0, r - .055 - .0) + (1. - smoothstep(.0,.02, r - (.21 + .16*pow(abs(cos(a*4.)), 7.))))*step(.2, r)*.85 + quill(q.y, .007)*step(.42, abs(q.x))*step(abs(q.x), w6*.5 - .3);
        page = mix(page, vec3(.105,.052,.026), clamp(ink, 0., 1.)*.86*worn);
        // Where the sheet ends.
        float tear = 3.4 + (fbm(vec2(p.x*.55, side)) - .5)*1.5 + (vn(vec2(p.x*4.1, side)) - .5)*.22 + (vn(p*17.) - .5)*.07, out_ = e - tear;
        page *= mix(vec3(1.), vec3(.72,.52,.33), smoothstep(-1.1,.0,out_)*.8); page = mix(page, vec3(.80,.66,.43), smoothstep(-.05,-.015,out_)*.6);
        // Oiled walnut boards, darker toward the corners of the room.
        float plank = p.y/2.3 + 40., id = floor(plank), pf = fract(plank); vec2 g = vec2(p.x*.55 + h21(vec2(id, 3.))*30., p.y*7.);
        float rings = fbm(vec2(g.x*.7, g.y*.55 + vn(g*.35)*3.)), grain = vn(vec2(g.x*2.2, g.y*9.));
        vec3 wood = mix(vec3(.050,.026,.014), vec3(.155,.080,.038), rings*.95 + grain*.16) * (.78 + .44*h21(vec2(id, 7.)));
        wood *= mix(.25, 1., smoothstep(.0,.022, min(pf, 1. - pf)));
        wood *= 1. - .82*exp(-max(out_, 0.)*2.1); wood *= mix(1., .35, smoothstep(4.,26.,e));
        outgoingLight = mix(page, wood, smoothstep(-.012,.012,out_));
      }
      #include <opaque_fragment>`);
  });
  return m;
}
/** Trees, buildings and everything that stands still. */
export function propMaterial(opts: { fog: boolean }) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  if (opts.fog) m.defines = { ...m.defines, RISE: 1 };
  weave(m, `prop${opts.fog}`, (s) => dressing(s, opts.fog, ""));
  return m;
}
/** Leaves: sprays from the atlas, cut out softly, lit from both sides by the light on the whole crown. */
export function leafMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, map: foliageAtlas(), alphaTest: 0.42, side: THREE.DoubleSide });
  m.alphaToCoverage = true; m.defines = { ...m.defines, RISE: 1 };
  weave(m, "leaf", (s) => {
    dressing(s, true, "", true);
    s.fragmentShader = s.fragmentShader
      // Small in the distance means blurred alpha: lift it by the mip level, or far woods would thin out.
      .replace("#include <map_fragment>", `vec4 tex = texture2D(map, vMapUv); { vec2 q = vMapUv*vec2(2048.,1024.); float lod = max(0., .5*log2(max(dot(dFdx(q),dFdx(q)), dot(dFdy(q),dFdy(q))))); tex.a *= 1. + .28*lod; } diffuseColor *= vec4(tex.rgb*1.18, min(1., tex.a));`)
      .replace("#include <normal_fragment_begin>", "float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;");
  });
  return m;
}
/** How joints move. `o` is the hinge, `A` the gait phase, pace (0 stands, 1 walks, 2 runs), action (0..1) and a second pose. */
const MOTION = /* glsl */ `
const float TAU = 6.2831853;
vec2 rot(vec2 r, float a){ float c = cos(a), s = sin(a); return vec2(c*r.x - s*r.y, s*r.x + c*r.y); }
float bump01(float a, float b, float c, float d, float x){ return smoothstep(a, b, x)*(1. - smoothstep(c, d, x)); }
/** A strike carries which of three blows it is in its whole part, how far it got in the rest. */
float blow(float z){ return fract(z); }
/** Where the hips are (forward, up) compared with standing still: the walk rises over the planted foot, the run flies between them. */
vec2 hips(vec4 A, float style){
  float go = min(A.y, 1.), run = clamp(A.y - 1., 0., 1.), st = blow(A.z), v = floor(A.z);
  vec2 o = vec2(.012*go*run, go*mix(-.0115 + .0055*cos(2.*(A.x - 1.95)), -.012 - .017*cos(2.*(A.x - 1.19)), run));
  if (style < 1.5) { float wind = bump01(0., .3, .36, .47, st), hit = bump01(.38, .5, .62, .95, st); o += vec2(-.020*wind + mix(.050, .034, v*.5)*hit, -.012*wind - .020*hit); }
  else o += vec2(-.010*bump01(.50, .54, .58, .85, st), -.006*bump01(0., .3, .8, 1., st));
  if (A.w > 0.) { float t = A.w; o.y -= .070*smoothstep(0., .34, t)*(1. - smoothstep(.45, .8, t)); }
  if (A.w < 0.) o += vec2(.030, .010)*A.w;
  return o;
}
/** The path of a sole through one step: flat and still on the ground, then up, over and down heel first. p counts whole strides. */
vec3 tread(float p, float s, float a, float lift){
  p = fract(p); if (p < s) { float u = p/s; return vec3(mix(a, -a, u), 0., .22*(1. - smoothstep(0., .16, u)) - .55*smoothstep(.68, 1., u)); }
  float u = (p - s)/(1. - s), e = u*u*(3. - 2.*u); return vec3(mix(-a, a, e), lift*sin(3.14159*pow(u, .8)), mix(-.75, .32, smoothstep(.0, .85, u)));
}
/** Two bones of equal length from the hip to an ankle; bend is +1 for a knee, -1 for a hock. Returns the hip and lower-bone angles. */
vec2 reach(vec2 t, float L, float bend){ float d = clamp(length(t)/(2.*L), .2, .999), a = atan(t.x, -t.y), b = acos(d)*bend; return vec2(a + b, a - b); }
vec3 leg(vec3 r, float H, vec3 step_, vec2 off, float bend){
  float ank = H*.9, L = ank*.5; vec2 t = vec2(step_.x, -ank + step_.y) - off, w = reach(t, L, bend), v = r.xy;
  vec2 thigh = rot(v, w.x), knee = rot(vec2(0., -L), w.x), shin = knee + rot(v + vec2(0., L), w.y), heel = t + rot(v + vec2(0., ank), step_.z);
  vec2 p = mix(thigh, shin, smoothstep(-L*.80, -L*1.20, v.y)); p = mix(p, heel, smoothstep(-ank*.90, -ank*1.0, v.y));
  return vec3(p + off, r.z);
}
/** Animals: the neck swings down to graze and round to look. F: how the spine bends, where the head turns, how far the body has sunk to the ground. */
vec3 nod(vec3 r, vec4 A, vec4 F, float id){
  float go = min(A.y, 1.), run = clamp(A.y - 1., 0., 1.), tug = A.w*max(0., sin(uTime*.55 + id*3.))*sin(uTime*5.2 + id)*.05;
  r.xy = rot(r.xy, -A.w*1.15 + tug + sin(A.x*2. + .6)*.075*go*(1. - run) + (.16*sin(A.x + .4) - .16)*run + sin(uTime*.7 + id)*.03);
  r.xz = rot(r.xz, -F.y*(1. - .5*A.w)); return r;
}
/** The trunk of a living thing is never stiff: it bends into a turn, rolls over the hips, heaves at a gallop and breathes. */
vec3 supple(vec3 p, int part, vec4 A, vec4 F, float id){
  float go = min(A.y, 1.), run = clamp(A.y - 1., 0., 1.); bool foot = part == 4 || part == 5;
  if (part == 0) { float b = 1. + (.012 + .022*F.z)*sin(uTime*(1.5 + run*3.) + id*2.); p.z *= b; }
  if (!foot) { p.z += sin(A.x + p.x*7.)*.0085*go*(1. - run); p.y += sin(A.x*2. + p.x*5.)*.0045*go*(1. - run) + sin(uTime*.45 + id*4.)*.002*(1. - go); }
  float heave = run*.085*sin(A.x - 1.1); p.xy = rot(p.xy - vec2(0., .12), heave) + vec2(0., .12 + run*.022*(1. + sin(A.x + .5)));
  if (!foot) p.y += run*.35*p.x*p.x*sin(A.x + 1.9);
  float k = F.x; p.x *= 1. + k*p.z; p.z -= .5*k*p.x*p.x; p.y -= F.z; return p;
}
vec3 limb(vec3 q, vec3 o, int part, vec4 A, vec4 F, float style, float id){
  vec3 r = q - o; float ph = A.x, go = min(A.y, 1.), run = clamp(A.y - 1., 0., 1.), st = blow(A.z), kind = floor(A.z), hurt = max(0., -A.w), fall = max(0., A.w), span = max(.3, go)*smoothstep(0., .25, go);
  if (part == 1 || part == 2) {
    // Feet are planted: while a sole is down it travels back exactly as fast as the body goes forward.
    float s = mix(.62, .37, run), side = part == 2 ? -1. : 1.; vec3 f = tread(ph/TAU + (part == 2 ? .5 : 0.), s, (.241 + .241*run)*.5*s*span, mix(.024, .066, run)*go);
    if (style < 1.5) { float g = bump01(.0, .22, .85, 1., st), hit = bump01(.36, .48, .66, .98, st); f.x += side*.034*g*(1. - go) + (part == 1 ? .030 : -.012)*hit*(1. - go); f.y += part == 1 ? .030*bump01(.34, .41, .42, .49, st)*(1. - go) : 0.; }
    else f.x += side*.030*bump01(0., .2, .85, 1., st)*(1. - go);
    f.x -= hurt*(part == 2 ? .035 : 0.);
    r = leg(r, o.y, f, hips(vec4(A.xyz, A.w), style), 1.);
  } else if (part == 4 || part == 5) {
    // Four feet: one after the other at a walk, gathered and flung at a gallop. Hocks bend the other way from knees.
    bool front = o.x > 0., left = o.z < 0.; float w = (left ? .5 : 0.) + (front ? .25 : 0.), g = (front ? .45 : 0.) + (left ? .11 : 0.) + (front && left ? 0. : 0.);
    float s = mix(.64, .30, run), a = min((.357 + .536*run)*.5*s*span, o.y*.62); vec3 f = tread(ph/TAU + mix(w, g, smoothstep(.15,.7,run)), s, a, o.y*mix(.13, .30, run)*go);
    f.y += F.z; f.x += F.z*(front ? .35 : .55); r = leg(r, o.y, vec3(f.xy, f.z*.8), vec2(0., -o.y*.035*go), front ? 1. : -.75);
  } else if (part == 3 || part == 6) {
    float a = cos(ph)*mix(.18, .5, run)*go*(part == 6 ? .2 : 1.);
    if (style < .5) { // over the head, across the body, or straight in
      float wind = bump01(0., .32, .39, .48, st), hit = bump01(.40, .49, .60, 1., st);
      if (kind < .5) a += 2.35*wind - 1.00*hit; else if (kind < 1.5) { a += 1.35*wind + .25*hit; r.xz = rot(r.xz, 0.); } else { a += .55*wind + .10*hit; r.x += -.055*wind + .085*hit; }
    } else if (style < 1.5) a -= 1.2*bump01(0., .22, .75, 1., st) - .25*bump01(.40, .5, .56, .8, st)*(kind - 1.);
    else if (style < 2.5) a += .32*bump01(0., .3, .72, 1., st) + .10*bump01(.52, .55, .56, .75, st);
    else if (style < 3.5) a -= 1.12*bump01(0., .28, .8, 1., st) - .20*bump01(.52, .55, .56, .75, st);
    a += fall*(1.1 + .7*sin(id*5.)) + hurt*.5;
    r.xy = rot(r.xy, a);
    if (style > .5 && style < 1.5) r.x += -.05*bump01(.1, .3, .36, .44, st) + .13*bump01(.40, .5, .56, .85, st);
    if (style > 2.5) r.x -= .035*bump01(.52, .55, .56, .8, st);
  } else if (part == 9) {
    float a = -cos(ph)*mix(.28, .75, run)*go + fall*(1.3 - .8*sin(id*3.)) + hurt*.9;
    if (style > 1.5 && style < 3.5) a += .5*bump01(0., .3, .75, 1., st); else a += .75*bump01(.02, .22, .34, .46, st) - .55*bump01(.40, .5, .62, .95, st);
    r.xy = rot(r.xy, a);
  } else if (part == 7) r.xy = rot(r.xy, -ph);
  else if (part == 8) r.x -= .09*pow(max(0., 1. - max(0., st - .5)*2.), 3.)*step(.5, st);
  else if (part == 12) r.xy = rot(r.xy, .12*bump01(.0, .3, .36, .42, st) - 1.55*bump01(.40, .50, .68, 1., st));
  else if (part == 10) { float a = sin(uTime*.41 + id*2.1)*sin(uTime*.23 + id)*.8*(1. - go); r.xz = rot(r.xz, a); }
  else if (part == 14) r = nod(r, A, F, id);
  else if (part == 15) { float flick = pow(max(0., sin(uTime*.6 + id*5.)), 6.); r.z += (sin(uTime*2.1 + id*3.)*.35 + sin(uTime*9. + id)*.9*flick + sin(ph)*.4*go)*r.y; r.xy = rot(r.xy, -run*(.85 + .12*sin(ph)) - go*.12); }
  else if (part == 16) { r.xz = rot(r.xz, .5*sin(ph)*go*sign(r.z)); r.y += max(0., cos(ph))*.32*abs(r.z)*go; }
  else if (part == 18) {
    // Wings beat from the shoulder and the tips follow late; at rest they are held a little raised, or folded.
    float d = abs(r.z), beat = sin(ph - d*style); r.y += d*(beat*.95*go + (1. - go)*(.22 - d*.7)); r.z *= 1. - .16*abs(beat)*go; r.x -= d*(.15 + .25*max(0., beat)*go);
    r.z *= 1. - A.w*.86; r.x -= d*A.w*.62; r.y = mix(r.y, r.y*.2, A.w);
  } else if (part == 19) r.yz = rot(r.yz, uTime*38.);
  else if (part == 20) { float t = max(0., o.x - q.x); r.z += sin(ph - t*13.)*t*.30*(.35 + go); }
  else if (part == 21) { float t = max(0., o.x - q.x); r.y += sin(ph - t*2.6)*t*t*.42; }
  else if (part == 22) { float w = max(0., sin(uTime*1.3 + id*2. + sign(o.z))); r.y += w*w*.5*length(r.xz); }
  else if (part == 23) { float p = ph + o.x*70. + (o.z > 0. ? 0. : 2.6), d = length(r.xz); r.x += sin(p)*.35*d*go; r.y += max(0., cos(p))*.25*d*go; }
  else if (part == 24) { float d = -min(r.y, 0.); r.x += (sin(uTime*.9 + id)*.5 + .15 + A.w*.8 + .5*sin(ph)*go)*d*d*3.; r.z += sin(uTime*.67 + id*2.)*d*d*2.2; vec3 h = o - vec3(.17,.37,0.); r = nod(r + h, vec4(A.xyz, A.w*.35), F, id) - h; }
  else if (part == 25) { r.xz = rot(r.xz, sign(o.z)*(.12 + .3*pow(.5 + .5*sin(uTime*1.4 + id), 3.))); vec3 h = o - vec3(.17,.37,0.); r = nod(r + h, vec4(A.xyz, A.w*.35), F, id) - h; }
  return o + r;
}`;

/** Everyone in a figure: where they are now (x, y, z from the figure, yaw) and what they do (gait phase, pace, strike, fall). */
export const BODIES = 20;
export interface Act { uWhere: { value: THREE.Vector4[] }; uDo: { value: THREE.Vector4[] }; uHome: { value: THREE.Vector4[] }; uStyle: { value: number }; uHit: { value: number }; uPivot: { value: number }; /** 1 for whatever floats: it rides the waves. */ uFloat: { value: number }; uSeaGrid: { value: THREE.Vector4 } }
const UNIT_HEAD = /* glsl */ `attribute vec3 pin; uniform vec4 uWhere[${BODIES}], uDo[${BODIES}], uHome[${BODIES}]; uniform float uStyle, uPivot, uFloat; uniform vec4 uSeaGrid;\n${NOISE}${SURF.replaceAll("uGrid", "uSeaGrid")}
/** Height of the sea round a boat and how it slopes, the same sums as the sea itself. */
vec3 rideOn(vec2 p){ const float e = .24; vec4 b; vec3 s = shoreAt(p); float a = levelAt(p + vec2(e,0.), s, b), c = levelAt(p - vec2(.5*e,.866*e), s, b), d = levelAt(p - vec2(.5*e,-.866*e), s, b); return vec3((a + c + d)/3., vec2((a - (c + d)*.5)/(1.5*e), (d - c)/(1.732*e))*.75); }
${MOTION}`;
const UNIT_BODY = /* glsl */ `
      {
        int part = int(aux.w*255. + .5); vec4 W = uWhere[bodyNo], A = uDo[bodyNo], H = uHome[bodyNo]; float id = float(bodyNo)*1.7 + H.w;
        vec3 stand = H.y > .5 ? vec3(H.x, 0., H.z) : vec3(0.), q = transformed - stand, o = pin - stand;
        float go = min(A.y, 1.), run = clamp(A.y - 1., 0., 1.), st = blow(A.z), kind = floor(A.z), hurt = max(0., -A.w); bool legs = part == 1 || part == 2, foot = H.y > .5 && H.y < 1.5;
        if (part > 0) q = limb(q, o, part, foot ? A : vec4(A.xyz, 0.), vec4(0.), uStyle, id);
        if (foot) { // on foot: the trunk turns against the hips, leans into the run and into the blow, reels when hit
          if (!legs) {
            const float hip = .150; float up = smoothstep(.01, .10, q.y - hip), wind = bump01(0., .32, .39, .48, st), hit = bump01(.40, .49, .62, 1., st), melee = step(uStyle, 1.5);
            float turn = -.17*cos(A.x)*go*(1. + .5*run) + melee*(kind < .5 ? .35*wind - .40*hit : kind < 1.5 ? 1.05*wind - 1.05*hit : .65*wind - .70*hit) + hurt*.5*sin(id*9.);
            float bend = .04*go + .19*run + melee*(-.17*wind + (kind < .5 ? .40 : .22)*hit) - hurt*.42 + .015*sin(uTime*1.7 + id)*(1. - go);
            q.xz = rot(q.xz, turn*up); q.y -= hip; q.zy = rot(q.zy, (.035*sin(A.x)*go + .022*sin(uTime*.37 + id*2.)*(1. - go))); q.xy = rot(q.xy, -bend); q.y += hip; q.xy += hips(A, uStyle);
          }
          q.y += sin(uTime*1.7 + id)*.0022*step(.12, q.y);
        } else if (H.y > 1.5) { // mounted: the whole pair rocks
          q.xy = rot(q.xy - vec2(-.10, .25), sin(A.x + .9)*(.015*go + .080*run) + .34*bump01(.02, .26, .34, .50, st) - .08*bump01(.44, .54, .6, .9, st) + hurt*.12) + vec2(-.10, .25); q.y += (.5 + .5*sin(A.x*1. - .6))*.045*run + abs(sin(A.x))*.006*go;
        }
        else { // hulls, wings and wheels tip as one piece: H holds pitch and roll
          q.y -= uPivot; q.zy = rot(q.zy, H.z); q.xy = rot(q.xy, H.x); q.y += uPivot;
        }
        if (A.w > 0.) { // falling: over like a felled tree, with a small bounce
          float t = min(1., A.w), d = t < .62 ? pow(t/.62, 2.4) : 1. - .10*sin((t - .62)/.38*3.14159), way = fract(id*.37) > .5 ? 1. : -1., head = fract(id*.61)*TAU;
          if (H.y > 1.5) q.zy = rot(q.zy, way*d*1.45); else { q.xz = rot(q.xz, head); q.xy = rot(q.xy, d*1.5); q.xz = rot(q.xz, -head + way*d*.6); }
          q.y = max(q.y, .012);
        }
        transformed = vec3(W.x + q.x*bodyC + q.z*bodyS, W.y + q.y, W.z - q.x*bodyS + q.z*bodyC);
        if (uFloat > .5) { vec3 sea = rideOn(modelMatrix[3].xz); transformed.y += sea.x/length(modelMatrix[1].xyz) + dot(sea.yz, transformed.xz); }
      }`;
/** Shadows must follow the same motion as the figures. */
function shadowOf(key: string, head: string, before: string, body: string, u: object) {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, u);
    s.vertexShader = `attribute vec4 aux; uniform float uTime;\n${head}\n` + s.vertexShader.replace("#include <begin_vertex>", `${before}\n#include <begin_vertex>\n${body}`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}
const TURN = "int bodyNo = int(aux.z*255. + .5); float bodyC = cos(uWhere[bodyNo].w), bodyS = sin(uWhere[bodyNo].w);";
/** Figurines: every soldier has a place, a heading and a gait of their own; the graphics card only bends the joints. */
export function unitMaterial(): { mat: THREE.MeshStandardMaterial; depth: THREE.Material; act: Act } {
  const v4 = () => ({ value: Array.from({ length: BODIES }, () => new THREE.Vector4()) });
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.05 }), act: Act = { uWhere: v4(), uDo: v4(), uHome: v4(), uStyle: { value: 0 }, uHit: { value: 0 }, uPivot: { value: 0 }, uFloat: { value: 0 }, uSeaGrid: uniforms.uGrid };
  weave(m, "unit", (s) => {
    Object.assign((s as unknown as { uniforms: Record<string, unknown> }).uniforms, act);
    s.vertexShader = s.vertexShader.replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${TURN}\nobjectNormal = vec3(objectNormal.x*bodyC + objectNormal.z*bodyS, objectNormal.y, -objectNormal.x*bodyS + objectNormal.z*bodyC);`);
    dressing(s, false, UNIT_BODY);
    s.vertexShader = s.vertexShader.replace("uniform float uTime, uGale;\n", `uniform float uTime, uGale;\n${UNIT_HEAD}\n`);
    s.fragmentShader = "uniform float uHit;\n" + s.fragmentShader.replace("#include <opaque_fragment>", "outgoingLight = mix(outgoingLight, vec3(1.3,.85,.55), uHit*.12);\n#include <opaque_fragment>");
  });
  return { mat: m, depth: shadowOf("unitshadow", UNIT_HEAD, TURN, UNIT_BODY, act), act };
}

/** Animals and birds: drawn as instances, each with its own `pose` (gait phase, pace, action, second pose). */
export function critterMaterial(kind: "beast" | "bird"): { mat: THREE.MeshStandardMaterial; depth: THREE.Material } {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }), flex = kind === "bird" ? "7." : "0.";
  const head = `attribute vec3 pin; attribute vec4 pose, flex;\n${MOTION}`;
  const body = `{ int part = int(aux.w*255. + .5); float who = flex.w; if (part > 0) transformed = limb(transformed, pin, part, pose, flex, ${flex}, who); ${kind === "beast" ? "transformed = supple(transformed, part, pose, flex, who);" : ""} }`;
  weave(m, `critter${kind}`, (s) => { dressing(s, true, body); s.vertexShader = s.vertexShader.replace("uniform float uTime, uGale;\n", `uniform float uTime, uGale;\n${head}\n`); });
  return { mat: m, depth: shadowOf(`critter${kind}`, head, "", body, {}) };
}
function dressing(s: { vertexShader: string; fragmentShader: string }, fog: boolean, motion: string, bare = false) {
  if (skinned && !bare) {
    s.vertexShader = "attribute vec4 loc; varying vec4 vLoc;\n" + s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      vLoc = vec4(loc.xyz/4096., loc.w);
  #ifdef USE_INSTANCING
      vLoc.xyz *= length(instanceMatrix[1].xyz);
  #endif`);
    s.fragmentShader = s.fragmentShader.replace(COMMON, COMMON + WEAR).replace("#include <color_fragment>", `#include <color_fragment>\n wear(diffuseColor.rgb, ${fog && !motion ? "1." : "0."});`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n if (skinRough > 0.) roughnessFactor = skinRough;")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\n metalnessFactor = max(metalnessFactor, skinMetal);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n normal = grain(normal, -vViewPosition);");
  }
  s.vertexShader = "attribute vec4 aux; varying float vGlow; uniform float uSnow; uniform float uTime, uGale;\n" + s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      vGlow = aux.y*2.; float sway = aux.x*2.;
  #ifdef USE_INSTANCING
      if (aux.y > .002 && aux.y < .03 && instanceMatrix[3].y > .015) transformed *= 1. - smoothstep(.25,.85,uSnow); // grass and flowers vanish under the snow
      ${motion ? "" : "else if (length(instanceMatrix[1].xyz) < .17 && instanceMatrix[3].y > .015) transformed *= 1. - .92*smoothstep(.35,.9,uSnow); // and so do small bushes and pebbles"}
  #endif
      { vec2 rp = position.xz; float reach = 1.;
  #ifdef USE_INSTANCING
        rp = rp*.3 + instanceMatrix[3].xz; reach = .55;
  #endif
        // Gusts roll across the land; everything also trembles a little on its own.
        float gust = sin(uTime*.9 + rp.x*.8 + rp.y*.5)*.6 + .4*sin(uTime*2.3 + rp.x*2.1 - rp.y*1.7), a = uTime*3.1 + (rp.x + rp.y)*9.; gust = gust*(1. + uGale*1.4) + uGale*1.7 + uGale*.5*sin(uTime*7. + rp.x*3.);
        transformed.x += (gust + .25*sin(a))*sway*.034*reach; transformed.z += (.5*gust + .3*cos(a*.8))*sway*.03*reach; }${motion}`);
  s.fragmentShader = "varying float vGlow;\n" + s.fragmentShader
    .replace("#include <color_fragment>", `#include <color_fragment>
      { float up = smoothstep(.45,1.02,vN.y); float green = smoothstep(.0,.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*uTint, green*.85);
        // Broad leaves turn, each tree in its own time; grass (marked by the faintest glow) only fades; conifers, palms and rainforest keep more blue in their green and stay as they are.
        ${fog ? "float turn = green*smoothstep(.78,.85,(diffuseColor.g - diffuseColor.b)/max(diffuseColor.g,.01))*uFall*(1.-.86*step(.004, vGlow))*smoothstep(.16,.42, vn(vW.xz*2.3+9.)+.12); float hue = vn(vW.xz*1.7 + 3.); vec3 leaf = mix(mix(vec3(.52,.10,.03), vec3(.74,.26,.04), smoothstep(.2,.5,hue)), vec3(.80,.47,.07), smoothstep(.5,.8,hue)); diffuseColor.rgb = mix(diffuseColor.rgb, leaf*(.42 + diffuseColor.g*1.3), turn*.9);" : ""}
        ${fog ? "diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.9,.94,.99), up*uSnow*" + (motion ? ".2" : ".76") + "*(1.-clamp(vGlow,0.,1.)));" : ""} }`)
    .replace("#include <opaque_fragment>", `
      { float leafy = smoothstep(.0,.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b)), r = pow(1.-clamp(dot(normalize(vViewPosition), normal),0.,1.), 3.);
        // Leaves glow when the sun is behind them; everything else only gets a hint of sky on its edge.
        float thru = pow(clamp(dot(vN, -uSun)*.5 + .5, 0., 1.), 2.);
        // Ice lets light in and gives it back blue, most of all on its broken sides; its top glitters.
        float ice = smoothstep(.015,.07, diffuseColor.b - diffuseColor.r)*smoothstep(.30,.60, diffuseColor.b)*(1. - leafy);
        if (ice > .01) { float side = 1. - smoothstep(.2,.95,vN.y); outgoingLight = mix(outgoingLight, outgoingLight*vec3(.62,.93,1.08) + vec3(.02,.20,.27)*(.35 + thru), ice*side*.8);
          outgoingLight += ice*(1. - side)*(vec3(.02,.03,.05)*vn(vW.xz*5.) + pow(vn(vW.xz*63.)*vn(vW.xz*49. + 3.), 13.)*5.); outgoingLight *= 1. - ice*(1. - side)*.22*smoothstep(.35,.7, vn(vW.xz*2.1)*.6 + vn(vW.xz*7.)*.4); }
        outgoingLight += diffuseColor.rgb*vec3(1.15,1.2,.45)*thru*leafy*.55 + diffuseColor.rgb*r*mix(.22,.06,leafy); }
      outgoingLight += diffuseColor.rgb*vGlow*${fog ? "(1.6 + .35*sin(uTime*7. + vW.x*9.))*(1. + uNight*2.2)" : "1.6*(1. + uNight*1.6)"};
      ${fog ? "outgoingLight = veil(air(sea(outgoingLight)));" : "outgoingLight = air(outgoingLight);"}
      #include <opaque_fragment>`);
}
