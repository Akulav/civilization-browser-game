// The painted stage behind a crisis, a war or a law: layered silhouettes under a living sky, all in one
// shader. Every scene is a row in the table below: a palette, who stands there, and what falls from above.
import { useEffect, useRef } from "preact/hooks";

const FRAG = /* glsl */ `#version 300 es
precision highp float; uniform vec2 R, M; uniform float T, A;
uniform vec3 cTop, cMid, cSun, cFog, cInk; uniform vec2 sunAt; uniform float sunSize, clouds, stars;
uniform int town, folk, fall, act; uniform float townTall, walk, much, water, flame, shake, bolt, lit;
out vec4 o;
float h1(float n){ return fract(sin(n*127.1 + 3.7)*43758.5453); }
float h(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p, p + 34.345); return fract(p.x*p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i=0;i<5;i++){ s += a*n(p); p = mat2(.8,.6,-.6,.8)*p*2.03 + 7.1; a *= .5; } return s; }
float seg(vec2 p, vec2 a, vec2 b){ vec2 q = p - a, d = b - a; return length(q - d*clamp(dot(q,d)/dot(d,d), 0., 1.)); }
float box(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
float smin(float a, float b, float k){ float q = max(k - abs(a - b), 0.)/k; return min(a, b) - q*q*k*.25; }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

// ---- people. Feet at 0, a head taller than .9. kind: 1 traveller, 2 soldier, 3 torch bearer, 4 mourner, 5 worker, 6 runner, 7 hooded with lantern
float person(vec2 p, float r, float ph, int k, float mv){
  float bob = abs(sin(ph))*.025*mv, lean = (k == 1 || k == 7 ? .10 : k == 4 ? .06 : k == 6 ? .26 : .0) + (r - .5)*.05; vec2 q = p; q.y -= bob; q.x -= q.y*lean;
  float s = sin(ph)*.17*mv*(k == 6 ? 1.7 : 1.), d;
  d = min(seg(q, vec2(-.01,.40), vec2(s, max(0., cos(ph))*.06*mv)) - .042, seg(q, vec2(.01,.40), vec2(-s, max(0., -cos(ph))*.06*mv)) - .042);
  float robe = k == 2 || k == 5 || k == 6 ? 0. : 1., hem = mix(.36, .10, robe), y = clamp((q.y - hem)/(.80 - hem), 0., 1.), w = mix(mix(.12,.19,robe), .105, y) + .012*sin(q.y*21. + ph*2.)*robe;
  d = smin(d, robe > .5 ? max(abs(q.x + sin(ph + q.y*5.)*.012) - w, abs(q.y - (hem + .80)*.5) - (.80 - hem)*.5) - .012 : max(seg(q, vec2(-.01,.47), vec2(.015,.70)) - mix(.088, .125, smoothstep(.40,.76,q.y)), -9.), .06);
  vec2 hd = q - vec2(.025 + (k == 4 ? .04 : 0.), .895 - (k == 4 ? .03 : 0.)); d = smin(d, length(hd*vec2(1.08,.92)) - .078, .045);
  if (robe > .5) d = smin(d, max(length(hd + vec2(.03,.02)) - .105, -(hd.x + .12)) , .04);
  if (k == 1) { d = min(d, box(rot(.25)*(q - vec2(-.17,.62)), vec2(.085,.13)) - .03); if (r > .55) d = min(d, seg(q, vec2(.17,.56), vec2(.25,.0)) - .012); d = min(d, seg(q, vec2(.03,.74), vec2(.18,.55)) - .032); }
  if (k == 2) {
    d = min(d, seg(p, vec2(.17,.18 + bob), vec2(.155,1.62 + bob)) - .011); vec2 t = p - vec2(.154,1.68 + bob); d = min(d, max(abs(t.x)*2.6 + abs(t.y) - .085, -1.));
    d = min(d, max(length((q - vec2(-.09,.56))*vec2(1.,.82)) - .175, -.2)); d = min(d, seg(q, vec2(.02,.74), vec2(.165,.62)) - .036);
    d = min(d, max(length(q - vec2(.0,.965)) - .085, abs(q.x + .02) - .028)); d = min(d, max(length(q - vec2(.02,.92)) - .096, .905 - q.y));
  }
  if (k == 3) { d = min(d, seg(q, vec2(.04,.74), vec2(.17,.92 + .05*sin(ph*.7 + r*9.))) - .034); d = min(d, seg(q, vec2(.17,.86), vec2(.21,1.18)) - .014); if (r > .6) d = min(d, seg(q, vec2(-.05,.74), vec2(-.17,1.0 + .06*sin(ph + r*30.))) - .034); }
  if (k == 5) { float sw = sin(ph*1.3 + r*20.); d = min(d, seg(q, vec2(.02,.74), vec2(.22,.72 + .22*sw)) - .034); vec2 a = vec2(.22,.72 + .22*sw), b = a + .30*vec2(cos(sw*1.1 + .5), sin(sw*1.1 + .5)); d = min(d, min(seg(q, a, b) - .012, box(rot(-sw*1.1 - .5)*(q - b), vec2(.02,.06)))); }
  if (k == 6) d = min(d, min(seg(q, vec2(.03,.74), vec2(.21,.64 + .12*sin(ph))), seg(q, vec2(-.03,.74), vec2(-.17,.56 - .12*sin(ph)))) - .033);
  if (k == 7) d = min(d, min(seg(q, vec2(.04,.74), vec2(.21,.66)) - .032, box(q - vec2(.215,.53), vec2(.026,.04))));
  return d;
}
/** A rank of people, one to a cell. Returns distance; g gathers the light they carry. */
float rank(vec2 p, float size, float gap, float sp, int k, float seed, inout float g){
  vec2 q = p/size; float dir = sp < 0. ? -1. : 1.; q.x = q.x*dir - T*abs(sp); float c = floor(q.x/gap), d = 9.;
  for (float i=-1.;i<2.;i++){ float id = c + i, r = h1(id + seed), r2 = h1(id*1.7 + seed + 9.); if (r2 < .10) continue;
    vec2 l = q - vec2((id + .5 + (r - .5)*.45)*gap, (r2 - .5)*.05); float s = .88 + .22*r2, ph = T*(k == 6 ? 9. : abs(sp) > .01 ? 4.6 : 1.1)*(.9 + .2*r) + r*6.28;
    d = min(d, person(l/s, r, ph, k, abs(sp) > .01 ? 1. : .06)*s);
    if ((k == 3 && r > .25) || (k == 7 && r > .45)) { vec2 f = k == 3 ? vec2(.22,1.27) : vec2(.215,.53); float e = length((l/s - f)*vec2(1.,k == 3 ? .7 : 1.)), fl = .75 + .25*n(vec2(T*7., id*3.)); g += fl*(exp(-e*9.)*1.1 + exp(-e*2.4)*.16 + (k == 3 ? smoothstep(.09,.02,e + .05*n(l*18. - vec2(0.,T*6.)))*1.5 : smoothstep(.045,.02,e)*1.6)); }
    if (k == 2 && r > .86) { vec2 b = l - vec2(.155,1.42); b.y += sin(b.x*5. + T*4. + id)*.035*smoothstep(0.,.5,-b.x); d = min(d, max(box(b - vec2(-.31,.0), vec2(.30,.20)), -(b.x + .62 + .16 - abs(b.y)*.9)*.7)); d = min(d, seg(l, vec2(.155,.2), vec2(.155,1.75)) - .014); }
  }
  return d*size;
}

// ---- houses. kind: 1 village, 2 city, 3 walls, 4 ruins, 5 scaffold and cranes
float house(vec2 p, float w, float t, float r){
  float d = box(p - vec2(0., t*.5 - .5), vec2(w, t*.5 + .5)); vec2 q = p - vec2(0., t); float pitch = r > .35 ? 1.05 : 1.9;
  d = min(d, max(dot(vec2(abs(q.x), q.y), normalize(vec2(pitch, 1.))) - w*1.18*pitch*normalize(vec2(pitch,1.)).y, -q.y));
  if (r > .5) d = min(d, box(p - vec2(w*.45, t + w*.7), vec2(w*.13, w*.55)));
  return d;
}
vec2 skyline(vec2 p, float cell, float tall, int k, float seed){
  float c = floor(p.x/cell), d = 9., win = 0.;
  for (float i=-1.;i<2.;i++){ float id = c + i, r = h1(id + seed), r2 = h1(id*2.3 + seed + 4.), env = .55 + .75*exp(-pow((id + .5)*cell*1.35, 2.)); vec2 q = p - vec2((id + .5 + (r2 - .5)*.3)*cell, 0.);
    float w = cell*(.34 + .16*r2), t = tall*env*(.35 + .75*r);
    if (k == 4) { q = rot((r - .5)*.34)*q; float e = house(q, w, t, r2); e = max(e, q.y - t*(.45 + .5*r2) - .02*sin(q.x*90. + id) - q.x*(r - .5)*1.6); d = min(d, e); }
    else { bool spire = k == 2 && r > .80; if (spire) { w *= .5; t *= 1.55; } float e = house(q, w, t, spire ? .1 : r2); if (spire) e = min(e, seg(q, vec2(0., t), vec2(0., t + w*3.4)) - .0022); d = min(d, e); }
    vec2 g = vec2(q.x/w*1.5, q.y/(cell*.30)), gi = floor(g), gf = fract(g) - .5; float on = step(1. - lit, h(gi + id*7. + seed)); if (abs(q.x) < w*.86 && q.y < t*(k == 4 ? .5 : 1.) && q.y > .012) win = max(win, on*smoothstep(.27,.20,abs(gf.x)*1.25)*smoothstep(.33,.26,abs(gf.y))*(.8 + .2*sin(T*(1. + r*3.) + gi.x*9.)));
  }
  return vec2(d, win);
}
float rampart(vec2 p, float t){
  float m = step(.5, fract(p.x*17.))*.016, d = box(p - vec2(0., t*.5 - .5), vec2(3., t*.5 + .5 + m)); float c = floor(p.x/.46 + .5); vec2 q = p - vec2(c*.46, 0.); float tt = t*1.62, m2 = step(.5, fract(q.x*26. + .25))*.018;
  d = min(d, box(q - vec2(0., tt*.5 - .5), vec2(.062, tt*.5 + .5))); d = min(d, box(q - vec2(0., tt + .008), vec2(.076, .014 + m2)));
  vec2 g = p - vec2(.23, 0.); g.x -= .46*floor(g.x/.46*0. ); float gate = max(length(vec2(p.x - .23, max(0., p.y - .05))) - .042, -p.y); return max(d, -gate);
}
float yard(vec2 p, float t){
  float d = 9., c = floor(p.x/.42 + .5); vec2 q = p - vec2(c*.42, 0.); float r = h1(c + 2.), tt = t*(.8 + .5*r);
  for (float i=0.;i<5.;i++) d = min(d, box(q - vec2(-.10 + i*.05, tt*.5), vec2(.0025, tt*.5))); for (float i=1.;i<7.;i++) { float y = i*.052; if (y < tt) d = min(d, box(q - vec2(0., y), vec2(.115, .0022))); }
  d = min(d, box(q - vec2(-.02, tt*.36), vec2(.055 + .02*r, tt*.36)));
  float sw = sin(T*.22 + c*2.)*.5; vec2 k = q - vec2(.13, 0.); d = min(d, seg(k, vec2(0.), vec2(0., tt*1.35)) - .0045); vec2 tip = vec2(-.19*cos(sw), tt*1.35 + .055); d = min(d, seg(k, vec2(.07,tt*1.30), tip) - .0040); d = min(d, seg(k, vec2(0., tt*1.35 + .06), tip) - .0014); vec2 dn = tip + vec2(sin(T*.7 + c)*.006, -.09 - .05*sin(T*.31 + c)); d = min(d, seg(k, tip, dn) - .0012); d = min(d, box(k - dn, vec2(.016,.012)));
  return d;
}
float boat(vec2 p, float s, bool sail){
  p.y -= sin(T*.9)*.006; p = rot(sin(T*.8 + .6)*.035)*p; vec2 q = p/s; float d = max(max(length((q - vec2(0.,1.15))*vec2(.62,1.)) - 1.25, q.y - .10 - .16*q.x*q.x), -q.y - .22);
  if (sail) { d = min(d, seg(q, vec2(0.), vec2(0.,2.0)) - .025); float b = .16*sin(q.y*2.2 + .3); d = min(d, max(box(q - vec2(.10 + b, 1.18), vec2(.62 - .12*q.y*.5, .56)), -1.)); d = min(d, seg(q, vec2(.95,.25), vec2(0.,1.95)) - .010); d = min(d, seg(q, vec2(-.95,.25), vec2(0.,1.95)) - .010); vec2 f = q - vec2(-.16,2.04 + .03*sin(q.x*9. + T*5.)); d = min(d, box(f, vec2(.15,.06))); }
  return d*s;
}
float bare(vec2 p, float s, float r){ // a leafless tree
  vec2 q = p/s; float d = seg(q, vec2(0.,-.2), vec2(.03,.5)) - .035*(1.2 - q.y*.7); for (float i=0.;i<7.;i++){ float a = h1(i + r*31.), y = .28 + .11*i, sg = mod(i, 2.) < 1. ? 1. : -1.; vec2 b = vec2(.02, y), e = b + vec2(sg*(.42 - .035*i), .20 + .16*a)*(1. + .02*sin(T*.8 + i)); d = min(d, seg(q, b, e) - .013); vec2 m = mix(b, e, .55); d = min(d, min(seg(q, m, m + vec2(sg*.10,.20)), seg(q, m, m + vec2(sg*.22,.02))) - .007); } return min(d, seg(q, vec2(.03,.5), vec2(-.02,1.12)) - .012)*s;
}
float graves(vec2 p, float cell, float seed){ float c = floor(p.x/cell), d = 9.; for (float i=-1.;i<2.;i++){ float id = c + i, r = h1(id + seed); vec2 q = rot((r - .5)*.3)*(p - vec2((id + .5 + (r - .5)*.4)*cell, -.003)); float t = cell*(.55 + .35*r); d = min(d, r > .5 ? min(box(q - vec2(0.,t*.5), vec2(cell*.035,t*.5)), box(q - vec2(0.,t*.70), vec2(cell*.17,cell*.032))) : max(box(q - vec2(0.,t*.3), vec2(cell*.14,t*.3)), length(q - vec2(0.,t*.3)) - t*.42)); } return d; }
float flakes(vec2 p, float s, vec2 v, float size, float seed){ vec2 q = p*s - v*T; q.x += sin(q.y*1.3 + T*.6 + seed)*.35; vec2 g = floor(q), f = fract(q) - .5; float r = h(g + seed), k = step(.45, r); vec2 j = (vec2(h(g + 3. + seed), h(g + 7. + seed)) - .5)*.7; return k*smoothstep(size, size*.25, length(f - j))*(.4 + .6*r); }
float streaks(vec2 p, float s, float sl, float sp, float seed){ p.x += p.y*sl; vec2 q = vec2(p.x*s, p.y*s*.075 + T*sp); vec2 g = floor(q); q.y += h1(g.x + seed)*9.; g = floor(q); vec2 f = fract(q); return step(.62, h(g + seed))*smoothstep(.10,.0,abs(f.x - .5))*smoothstep(0.,.25,f.y)*smoothstep(1.,.55,f.y); }

vec3 sky(vec2 p){
  float y = p.y + .02; vec3 c = mix(cMid, cTop, smoothstep(-.02, .50, y)); vec2 s = p - sunAt; float r = length(s), cl = fbm(vec2(p.x*1.6 - T*.012, p.y*3.6 + .6) + fbm(p*2.2 + T*.01)*.6), k = smoothstep(.62 - clouds*.42, .92 - clouds*.24, cl);
  if (stars > 0.) { vec2 q = p*70., g = floor(q), f = fract(q) - .5; float a = h(g); c += stars*step(.93, a)*exp(-dot(f,f)*60.)*(.6 + .4*sin(T*(1. + a*4.) + a*50.))*vec3(.8,.9,1.)*smoothstep(-.02,.2,p.y); }
  c += cSun*(smoothstep(sunSize + .004, sunSize - .002, r)*2.2*(1. - k*.75) + exp(-r*5.)*.34 + exp(-r*16.)*.42)*(1. - k*.35);
  vec3 dark = mix(cFog*.55, cTop*.45, .5), edge = cSun*.55*exp(-r*2.6) + cMid*.85; c = mix(c, mix(dark, edge, smoothstep(.95,.35, fbm(vec2(p.x*1.6 - T*.012 + .05, p.y*3.6 + .52) + .1))), k*(.35 + .5*clouds));
  return c;
}
vec3 coat(vec3 c, float d, float back, vec3 base, float fog, float px){ // a silhouette, its lit edge, and the air in front of it
  float m = smoothstep(px, -px, d), rim = smoothstep(-.0010, .0026, back)*m; vec3 b = mix(base + cSun*rim*.50*(1. - fog*.6), cFog, fog); return mix(c, b, m);
}
/** Inside a great hall instead of out under the sky. */
vec3 hall(vec2 p, float px){
  vec3 c = mix(cInk*1.6, cFog*.62, smoothstep(.55,-.05,p.y))*(.55 + .5*exp(-abs(p.x)*1.4)); vec2 w = vec2(p.x, p.y - .20);
  // A tall window at the end of the hall, and the light it throws.
  float win = max(max(abs(w.x) - .088, w.y - .10), -w.y - .17); win = min(win, length(w - vec2(0.,.10)) - .088); float bars = min(min(abs(w.x), abs(abs(w.x) - .044)) - .0022, abs(fract(w.y*13.) - .5)/13. - .0016);
  c = mix(c, cSun*1.35*(.8 + .3*fbm(p*7. + T*.05)), smoothstep(px,-px,win)*smoothstep(-px,px,bars)); c += cSun*exp(-max(win,0.)*8.)*.20;
  for (float i=-1.;i<2.;i++){ vec2 q = p - vec2(i*.03, .24); float a = q.x/max(.04, .30 - q.y) - i*.34; c += cSun*.17*exp(-a*a*26.)*smoothstep(.30,-.30,q.y)*(.55 + .7*fbm(vec2(a*6., q.y*2.4 - T*.06)))*step(q.y,.30); }
  for (float l=0.;l<3.;l++){ float z = 1. + l*.72, x = abs(p.x + M.x*.012*z) , at = .215*z + .02*l, wd = .020*z, d = abs(x - at) - wd*(1. + .10*smoothstep(.0,.3,p.y)); d = min(d, box(vec2(x - at, p.y - .42), vec2(wd*1.5,.03*z))); d = min(d, box(vec2(x - at, p.y + .07 + .075*l), vec2(wd*1.42,.018*z))); d = max(d, -(p.y + .10 + .085*l)); float side = smoothstep(.0, -wd*2., (x - at)); c = coat(c, d, d + wd*.9*side, mix(cInk*1.2, cFog*.30, .55 - l*.24), .22 - l*.10, px);
    vec2 b = vec2(x - at + .0, p.y - .24 + .02*l); b.x += sin(b.y*9. + T*1.1 + l)*.004; float cl = max(abs(b.x - wd*2.2) - wd*1.0, abs(b.y) - .11*z*.8); cl = max(cl, -(b.y + .088*z + abs(b.x - wd*2.2)*1.2)); c = coat(c, cl, cl + .006, mix(vec3(.24,.035,.03), cInk, .35 + .1*l), .10, px); }
  float fl = smoothstep(-.085, -.10, p.y); vec3 fc = mix(cFog*.34, cInk, smoothstep(-.10,-.5,p.y)) + cSun*.24*exp(-p.x*p.x*(26. - 30.*(-.1 - p.y)))*smoothstep(-.62,-.10,p.y)*(.7 + .5*n(vec2(p.x*60./(.2 - p.y), 1./(.12 - p.y))*vec2(1.,3.))); c = mix(c, fc, fl);
  return c;
}
vec3 waves(vec2 p, vec3 c, float lvl, float px, float rough){
  for (float i=0.;i<5.;i++){ float z = 1. + i*.75, y = lvl - i*(.030 + .030*rough) - .012*i*i*rough, x = p.x/z*1.6 + i*3.7 + M.x*.01*z, w = (sin(x*9. + T*(1.1 + i*.13))*.5 + sin(x*17. - T*1.7 + i)*.28 + n(vec2(x*26. + T, i))*.5)*.016*z*rough + .002*sin(x*60. + T*2.), d = p.y - y - w; float m = smoothstep(px,-px,d); vec3 b = mix(mix(cFog*.8, cInk*1.5, .35 + i*.14), cSun, .10*exp(-abs(p.x - sunAt.x)*4.)); b += (cMid*.5 + cSun*.35*exp(-abs(p.x - sunAt.x)*(7. - i)))*smoothstep(-.020*z,.0,d)*(.4 + .6*n(vec2(x*40. + T*1.3, d*300.))); b += vec3(.5,.55,.6)*rough*smoothstep(-.006*z,.0,d)*smoothstep(.45,.8,n(vec2(x*34.,T*.6 + i)))*.8; c = mix(c, b, m); }
  return c;
}

void main(){
  vec2 p = (gl_FragCoord.xy - .5*R)/R.y; float px = 1.2/R.y, sh = shake*(.35 + .65*smoothstep(.55,.8,n(vec2(T*.35, 2.)))); p += (vec2(n(vec2(T*19., 1.)), n(vec2(T*23., 5.))) - .5)*.014*sh;
  p.y -= .035; p *= 1.05 - .075*smoothstep(0., 26., T); vec3 c; float g = 0., b, flash = 0.;
  if (bolt > 0.) { float k = floor(T*.42), f = fract(T*.42); flash = bolt*step(.45, h1(k))*(exp(-f*16.) + .7*exp(-abs(f - .13)*30.)); }
  if (town == 9) c = hall(p, px);
  else {
    c = sky(p + M*.002); c += vec3(.55,.62,.85)*flash*(.35 + .8*fbm(p*3.));
    if (flash > .02) { float k = floor(T*.42), x = (h1(k + 5.) - .5)*1.1, dx = p.x - x - (fbm(vec2(p.y*7., k)) - .5)*.24; c += vec3(1.4,1.5,1.9)*flash*smoothstep(.006,.0,abs(dx))*step(.02,p.y); }
    // Hills, then the town in two depths.
    for (float i=0.;i<2.;i++){ float y = .055 - i*.030 + (fbm(vec2(p.x*(1.5 + i) + i*5. + M.x*.004*(i + 1.), i*3.)) - .5)*(.17 - i*.05), d = p.y - y; c = coat(c, d, d + .008, mix(cInk, cFog, .72 - i*.24), .52 - i*.18, px); }
  }
  vec2 q = p + vec2(M.x*.010, 0.) ; float base = -.012;
  if (town == 1 || town == 2 || town == 4) for (float i=0.;i<2.;i++){ vec2 t = p - vec2(-M.x*.007*(i + 1.) + i*.11, base - i*.028); float cell = (town == 1 ? .15 : .085)*(1. + i*.45); t.y -= .010*sin(t.x*7. + i*2.); vec2 s = skyline(t, cell, townTall*(town == 1 ? .085 : .17)*(1. + i*.12), town, i*17. + 2.), s2 = skyline(t + (sunAt - p)*.022, cell, townTall*(town == 1 ? .085 : .17)*(1. + i*.12), town, i*17. + 2.);
    float fg = .40 - i*.26; c = coat(c, s.x, s2.x, mix(cInk, cFog, .22 - i*.16), fg, px); if (fall == 1) c = mix(c, mix(cFog*1.25, cMid*1.3, .4), smoothstep(px,-px,s.x)*smoothstep(-.007,-.001,s.x)*step(.004,t.y)*.75);
    c += vec3(1.25,.66,.22)*s.y*smoothstep(px,-px,s.x)*(1. - fg*.7)*1.15; }
  if (town == 3) { vec2 t = p - vec2(-M.x*.010 + .06, base - .01); float d = rampart(t, .085*townTall), e = rampart(t + (sunAt - p)*.02, .085*townTall); c = coat(c, d, e, mix(cInk, cFog, .14), .22, px); vec2 w = t - vec2(floor(t.x/.46 + .5)*.46, .098*townTall); float a = length(w*vec2(1.,.7)); c += vec3(1.3,.6,.18)*(smoothstep(.008,.004,a)*1.4 + exp(-a*40.)*.5)*(.7 + .3*n(vec2(T*6., floor(t.x/.46 + .5)))); }
  if (town == 5) { vec2 t = p - vec2(-M.x*.010, base - .02); float d = yard(t, .17*townTall); c = coat(c, d, -1., mix(cInk, cFog, .10), .14, px); }
  if (flame > 0.) { // The town is burning: tongues above the roofs, and everything beneath them lit.
    float y = (p.y - base + .01)/(.34*flame), x = p.x*4.2, f = fbm(vec2(x*1.3, y*1.7 - T*1.25) + fbm(vec2(x, y*2. - T*.8))*.9), e = f*(1.35 - y) - .30 - .28*abs(sin(p.x*2.3 + 1.)); float k = smoothstep(.0,.42,e)*step(0.,y + .2); c = mix(c, vec3(.05,.035,.035), smoothstep(.1,.5, fbm(vec2(p.x*2.6 + T*.05, p.y*2.4 - T*.16)))*smoothstep(-.02,.30,p.y)*.75*flame); c += (vec3(1.9,.48,.07)*k + vec3(1.2,.95,.35)*smoothstep(.30,.75,e))*smoothstep(1.4,.2,y) + vec3(.95,.27,.05)*exp(-abs(p.y - .03)*7.)*.42*flame*(.85 + .15*sin(T*11.) * n(vec2(T*3.,1.))); }
  if (act == 1) { // Shot arcs over the walls.
    for (float i=0.;i<5.;i++){ float t = T*.17 + i*.2 , k = floor(t), f = fract(t), r = h1(k*3.1 + i*7.), x0 = -.95 + .3*r, dx = 1.1 + .4*r; vec2 a = vec2(x0 + dx*f, -.02 + (.75 + .35*r)*f*(1. - f)*1.5), v = normalize(vec2(dx, (.75 + .35*r)*1.5*(1. - 2.*f))), d = p - a; float al = -dot(d, v), ac = length(d + v*max(al, 0.)); c += vec3(1.6,.62,.16)*(exp(-length(d)*150.)*2.4 + exp(-length(d)*28.)*.45 + step(0.,al)*exp(-ac*220.)*exp(-al*13.)*1.1); if (f > .94) c += vec3(1.5,.6,.2)*exp(-length(p - vec2(x0 + dx, .02))*12.)*(1. - (f - .94)/.06); } }
  if (act == 2) for (float i=0.;i<34.;i++){ float t = T*.30 + i*.0061 + floor(i/17.)*.43, k = floor(t), f = fract(t), r = h1(i + k*13.), dr = i < 17. ? 1. : -1.; vec2 a = vec2(dr*(-1.05 + .3*r + 1.8*f), .0 + (.95 + .22*r)*f*(1. - f)*1.35), v = normalize(vec2(dr*1.8, (.95 + .22*r)*1.35*(1. - 2.*f))); float d = seg(p, a, a - v*.040); c = mix(c, cInk, smoothstep(.0021,.0008,d)*.95); }
  if (act == 3) for (float i=0.;i<9.;i++){ float a = T*(.35 + .12*h1(i)) + i*2.1; vec2 q2 = p - vec2(.30*cos(a)*(1. + h1(i + 3.)) - .18, .26 + .05*sin(a*1.3 + i) + .08*h1(i + 6.)); float fw = sin(T*(6. + i*.4) + i)*.55; q2.x = abs(q2.x); float d = seg(q2, vec2(0.), vec2(.011,.0075*fw)) ; c = mix(c, cInk, smoothstep(.0022,.0008,d)); } // crows
  if (act == 4) for (float i=0.;i<11.;i++){ float r = h1(i + 2.), t = T*(.05 + .03*r) + r*3.; vec2 q2 = p - vec2(fract(t)*2.6 - 1.3, .12 + .30*r + .04*sin(t*9.)); q2.y -= .0; float fw = sin(T*(7. + r*3.) + i*3.), s = .7 + r*.7; q2 /= s; float bd = length(q2*vec2(.55,1.4)) - .005; q2.x = abs(q2.x + .002); bd = min(bd, seg(q2, vec2(0.,.001), vec2(.013,.012*fw)) - .0022*(1.3 - q2.x*70.)); c = mix(c, vec3(.95,.96,.98)*(.6 + cSun*.4), smoothstep(.0016,-.0006,bd)); } // doves
  if (act == 5) { vec2 t = p - vec2(-.34 - M.x*.02, -.055); float d = bare(t, .30, .3), e = bare(p - vec2(.52 - M.x*.02, -.05), .22, .8); c = coat(c, min(d,e), -1., cInk*.9, .04, px); }
  if (act == 6) { vec2 t = p - vec2(.42, -.03); float d = max(box(t - vec2(0.,.12), vec2(.020 - (t.y)*.030,.13)), -t.y - .02); d = min(d, box(t - vec2(0.,.262), vec2(.020,.004))); d = min(d, box(t - vec2(0.,.277), vec2(.011,.013))); d = min(d, max(abs(t.x) + (t.y - .29)*1.2 - .017, .29 - t.y)); c = coat(c, d, d + .006, cInk, .10, px); float a = T*.55; vec2 l = p - vec2(.42,.247); float be = atan(l.y, l.x), w = abs(sin((be - a)*.5)); c += vec3(1.,.86,.55)*(exp(-length(l)*60.)*1.6 + smoothstep(.12,.0,w)*exp(-length(l)*2.2)*.42); }
  // The ground everybody stands on.
  if (town != 9 && water < .5) { float y = base - .045 + (fbm(vec2(p.x*2.2 + M.x*.02, 4.)) - .5)*.05, d = p.y - y; vec3 b = mix(cInk, cFog, .10 + .16*exp(-abs(d)*9.)); if (fall == 1) b = mix(b, cFog*.95, .55*exp(-abs(d)*7.)); b += cSun*.10*exp(-abs(p.x - sunAt.x)*2.4)*exp(-abs(d)*22.); c = mix(c, b, smoothstep(px,-px,d)); }
  if (water > .5) { c = waves(p, c, base - .012, px, water - .5); if (act == 7) { float d = boat(p - vec2(-.10 + M.x*.02 - T*.0016, base - .040), .115, true); c = coat(c, d, d + .005, cInk*.9, .06, px); } if (act == 8) { vec2 bp = p - vec2(.10 + sin(T*.12)*.08, base - .030); float d = boat(bp, .085, false); float gg = 0.; d = min(d, person((bp - vec2(-.01,-.004))/.105, .5, T, 7, .05)*.105); vec2 l = bp - vec2(.0126,.052); g += (exp(-length(l)*60.)*1.3 + exp(-length(l)*14.)*.34)*(.85 + .15*sin(T*7.)); c = coat(c, d, d + .003, cInk*.85, .03, px); } vec3 k = c; c = waves(p + vec2(0., .055 + .05*(water - .5)), c, base - .02, px, water - .5); c = mix(k, c, step(p.y, base - .03)); }
  // Two or three ranks of people, nearer ones larger and darker.
  if (folk > 0) { float f0 = base - .048, dir = walk; int k = folk;
    for (float i=0.;i<4.;i++){ if (town == 9 && i > 1.5) break; if (folk == 4 && i > 1.5) break; if (i > 2.5 && folk != 2 && folk != 3) break; float s = (town == 9 ? .085 : .068)*(1. + i*i*.42 + i*.30), y = town == 9 ? -.128 - i*.055 : f0 - i*.030 - i*i*.020; if (i > 2.5) { s = .40; y = -.50; } vec2 t = p - vec2(-M.x*.012*(i + 1.), y); if (town != 9 && water < .5) t.y -= (fbm(vec2(p.x*2.2, 4. + i*2.)) - .5)*.03; if (town == 9 && abs(p.x) < .055 + .02*i) continue; float gg = 0., gap = folk == 2 ? .44 : folk == 3 ? .46 : folk == 1 || folk == 7 ? .92 : .72, sp = dir*(1. - .12*i), d = rank(t, s, gap, sp, k, i*31. + 5., gg), e = rank(t + (sunAt - p)*.007, s, gap, sp, k, i*31. + 5., b);
      if (i > .5 && i < 2.5 && town != 9) c = mix(c, mix(cInk, cFog, .10), smoothstep(px,-px,t.y + .002)); c = coat(c, d, e, cInk*max(.35, 1.05 - .3*i), town == 9 ? .10 : max(0., .17 - i*.075), px); c += vec3(1.35,.62,.18)*gg*(.55 + .12*i)*(k == 3 ? .34 : 1.); c += (1. - smoothstep(px,-px,d))*cFog*.030*(2. - i); }
    if (town == 9) { vec2 t = p - vec2(0., -.098); float d = min(box(t - vec2(0.,-.004), vec2(.085,.006)), box(t - vec2(0.,-.016), vec2(.115,.007))); d = min(d, max(abs(t.x) - .024, abs(t.y - .05) - .062)); d = min(d, max(abs(t.x) + (t.y - .112)*1.1 - .024, .112 - t.y)); float e = person(t/.082, .4, T*.4, 1, .0)*.082; c = coat(c, min(d, 9.), d + .004, cInk*.8, .05, px); c = coat(c, e, e + .004, cInk*1.7 + vec3(.04,.01,.0), .04, px); } }
  if (act == 9) for (float i=0.;i<2.;i++){ vec2 t = p - vec2(-M.x*.014*(i + 1.) + i*.05, base - .060 - i*.055); float d = graves(t, .10*(1. + i*.7), i*9. + 1.); c = coat(c, d, d + .004, cInk*(1. - .25*i), .14 - i*.09, px); }
  // What fills the air.
  float lay = fbm(vec2(p.x*1.7 - T*.05, p.y*4. + T*.012)); c = mix(c, cFog, smoothstep(.42,.90,lay)*exp(-abs(p.y + .05)*8.)*.40);
  if (fall == 1) { float s = 0.; for (float i=0.;i<6.;i++) s += flakes(p, 38. - i*6., vec2(-1.7 - .5*i, -1.9 - .25*i)*(.55 + much*.6)*vec2(1.,-1.)*vec2(1.,-1.), .10 + .015*i, i*7.)*(.45 + .11*i); c += (cFog*.8 + .35)*s*.62*much; c = mix(c, cFog*1.12, clamp(much - .75, 0., 1.)*smoothstep(.35,.8,fbm(vec2(p.x*1.3 - T*.55, p.y*3. + T*.10)))*.75); }
  if (fall == 2) { float s = streaks(p, 70., .16, 1.8, 1.) + streaks(p, 44., .16, 1.5, 7.)*1.2 + streaks(p, 26., .16, 1.25, 13.)*1.4; c += (cFog*.6 + .16 + flash*.5)*s*.22*much; }
  if (fall == 3) { float s = 0.; for (float i=0.;i<5.;i++) s += flakes(p, 26. - i*4., vec2(.7 + .2*i, 1.2 + .3*i), .055, i*5.)*(.6 + .4*sin(T*8. + i*3. + p.x*40.)); c += vec3(1.7,.62,.16)*s*much; }
  if (fall == 4) { float s = 0.; for (float i=0.;i<4.;i++) s += flakes(p, 24. - i*4., vec2(.35,-.45 - .1*i), .075, i*5.); c = mix(c, cFog*.7 + .05, s*.45*much); }
  if (fall == 5) { float s = 0.; for (float i=0.;i<4.;i++) s += flakes(p, 20. - i*3., vec2(1.3 + .3*i, -.5), .07, i*5.); c += cSun*s*.65*much; }
  if (fall == 6) { float s = smoothstep(.30,.85, fbm(vec2(p.x*2.1 - T*.09, p.y*2.6 + T*.03)))*smoothstep(.32,-.10,p.y); c = mix(c, cFog*1.05, s*.70*much); }
  c = max(c, 0.); c = (c*(2.51*c + .03))/(c*(2.43*c + .59) + .14); c = pow(clamp(c, 0., 1.), vec3(1./2.2)); float vg = smoothstep(1.25,.35,length(p*vec2(.82,1.25))); c = mix(c, c*c*(3. - 2.*c), .62); c *= .30 + .70*vg; c += (h(gl_FragCoord.xy + fract(T)*61.) - .5)*.022;
  // Under the scene lies the dark, where the words go.
  c = mix(c, vec3(.027,.034,.040), smoothstep(-.10,-.46,p.y)*.93); o = vec4(c*A, A);
}`;

type V3 = [number, number, number];
interface Scene { top: V3; mid: V3; sun: V3; fog: V3; ink: V3; at: [number, number]; size: number; clouds?: number; stars?: number; town?: number; tall?: number; folk?: number; walk?: number; fall?: number; much?: number; act?: number; water?: number; flame?: number; shake?: number; bolt?: number; lit?: number }
const INK: V3 = [0.012, 0.014, 0.02];
/** town: 1 village, 2 city, 3 walls, 4 ruins, 5 building yard, 9 throne room. folk: 1 travellers, 2 soldiers, 3 torches, 4 mourners, 5 workers, 6 runners, 7 lanterns. fall: 1 snow, 2 rain, 3 embers, 4 ash, 5 leaves and gold, 6 haze. */
export const SCENES: Record<string, Scene> = {
  snow: { top: [0.024, 0.04, 0.075], mid: [0.105, 0.15, 0.22], sun: [0.55, 0.68, 0.88], fog: [0.135, 0.18, 0.255], ink: [0.018, 0.024, 0.036], at: [-0.42, 0.24], size: 0.028, clouds: 0.8, town: 1, tall: 1, folk: 7, walk: -0.24, fall: 1, much: 1.15, lit: 0.22 },
  famine: { top: [0.055, 0.042, 0.045], mid: [0.32, 0.165, 0.065], sun: [1, 0.55, 0.2], fog: [0.165, 0.092, 0.052], ink: [0.022, 0.015, 0.012], at: [0.36, 0.1], size: 0.05, clouds: 0.35, town: 1, tall: 0.8, folk: 4, walk: 0.05, act: 5, fall: 4, much: 0.5, lit: 0.05 },
  siege: { top: [0.018, 0.02, 0.045], mid: [0.17, 0.085, 0.06], sun: [0.95, 0.42, 0.16], fog: [0.12, 0.07, 0.06], ink: INK, at: [0.1, 0.02], size: 0, clouds: 0.75, stars: 0.4, town: 3, tall: 1.5, folk: 2, walk: 0.1, act: 1, fall: 3, much: 1, lit: 0 },
  war: { top: [0.1, 0.028, 0.03], mid: [0.62, 0.17, 0.07], sun: [1.25, 0.42, 0.15], fog: [0.36, 0.115, 0.07], ink: [0.02, 0.008, 0.01], at: [0, 0.1], size: 0.125, clouds: 0.55, folk: 2, walk: 0.26, act: 2, fall: 3, much: 0.9 },
  plague: { top: [0.024, 0.034, 0.026], mid: [0.125, 0.155, 0.07], sun: [0.62, 0.72, 0.32], fog: [0.09, 0.112, 0.062], ink: [0.014, 0.018, 0.013], at: [0.3, 0.27], size: 0.03, clouds: 0.85, town: 2, tall: 0.95, folk: 7, walk: 0.13, fall: 6, much: 1, lit: 0.12, act: 3 },
  flood: { top: [0.022, 0.034, 0.052], mid: [0.105, 0.14, 0.17], sun: [0.45, 0.56, 0.66], fog: [0.082, 0.11, 0.135], ink: [0.014, 0.02, 0.026], at: [-0.3, 0.25], size: 0, clouds: 0.95, town: 1, tall: 1.15, water: 0.72, act: 8, fall: 2, much: 1, lit: 0.1 },
  quake: { top: [0.05, 0.04, 0.036], mid: [0.22, 0.135, 0.08], sun: [0.85, 0.5, 0.24], fog: [0.13, 0.088, 0.06], ink: [0.022, 0.017, 0.014], at: [0.25, 0.2], size: 0.03, clouds: 0.7, town: 4, tall: 1.35, folk: 7, walk: 0.0, fall: 4, much: 1, shake: 1, lit: 0.05 },
  storm: { top: [0.02, 0.026, 0.045], mid: [0.1, 0.13, 0.17], sun: [0.4, 0.5, 0.62], fog: [0.1, 0.13, 0.165], ink: [0.009, 0.013, 0.02], at: [-0.35, 0.3], size: 0, clouds: 1, water: 1.35, act: 6, fall: 2, much: 1.3, bolt: 1 },
  fire: { top: [0.028, 0.018, 0.022], mid: [0.3, 0.085, 0.03], sun: [1.3, 0.48, 0.13], fog: [0.22, 0.075, 0.035], ink: [0.014, 0.008, 0.008], at: [0.1, 0.02], size: 0, clouds: 0.6, town: 2, tall: 0.95, flame: 1, folk: 6, walk: -1.1, fall: 3, much: 1.6, lit: 0.6 },
  night: { top: [0.012, 0.018, 0.045], mid: [0.05, 0.075, 0.14], sun: [0.62, 0.72, 0.95], fog: [0.055, 0.075, 0.13], ink: [0.006, 0.008, 0.016], at: [0.34, 0.27], size: 0.052, clouds: 0.45, stars: 1, town: 2, tall: 1.15, folk: 7, walk: 0.11, fall: 6, much: 0.55, lit: 0.1 },
  court: { top: [0.05, 0.04, 0.04], mid: [0.2, 0.13, 0.08], sun: [1.15, 0.78, 0.4], fog: [0.115, 0.074, 0.052], ink: [0.024, 0.017, 0.016], at: [0, 0.22], size: 0, town: 9, folk: 1, walk: 0, fall: 5, much: 0.22 },
  crowd: { top: [0.035, 0.028, 0.06], mid: [0.3, 0.13, 0.1], sun: [0.95, 0.42, 0.2], fog: [0.18, 0.09, 0.08], ink: [0.014, 0.01, 0.015], at: [-0.35, 0.05], size: 0.03, clouds: 0.55, stars: 0.35, town: 2, tall: 1.05, folk: 3, walk: 0, fall: 3, much: 0.6, lit: 0.35 },
  works: { top: [0.05, 0.07, 0.12], mid: [0.48, 0.23, 0.09], sun: [1.25, 0.65, 0.24], fog: [0.2, 0.115, 0.075], ink: [0.022, 0.018, 0.018], at: [-0.3, 0.13], size: 0.055, clouds: 0.4, town: 5, tall: 1.2, folk: 5, walk: 0, fall: 5, much: 0.45 },
  street: { top: [0.05, 0.075, 0.115], mid: [0.33, 0.235, 0.155], sun: [1.05, 0.72, 0.38], fog: [0.16, 0.135, 0.115], ink: [0.026, 0.022, 0.022], at: [0.32, 0.2], size: 0.04, clouds: 0.5, town: 2, tall: 1.2, folk: 1, walk: 0.17, fall: 5, much: 0.3, lit: 0.12 },
  road: { top: [0.05, 0.045, 0.1], mid: [0.52, 0.2, 0.075], sun: [1.3, 0.6, 0.2], fog: [0.23, 0.105, 0.075], ink: [0.022, 0.015, 0.018], at: [0.3, 0.07], size: 0.07, clouds: 0.45, folk: 1, walk: 0.24, act: 5, fall: 5, much: 0.6 },
  sea: { top: [0.035, 0.055, 0.09], mid: [0.19, 0.22, 0.24], sun: [0.9, 0.74, 0.5], fog: [0.12, 0.155, 0.175], ink: [0.016, 0.022, 0.028], at: [0.32, 0.12], size: 0.04, clouds: 0.75, water: 0.95, act: 7, fall: 6, much: 0.6 },
  grave: { top: [0.03, 0.038, 0.06], mid: [0.15, 0.165, 0.21], sun: [0.68, 0.72, 0.85], fog: [0.115, 0.13, 0.17], ink: [0.017, 0.019, 0.025], at: [0.25, 0.2], size: 0.03, clouds: 0.85, folk: 4, walk: 0, act: 9, fall: 1, much: 0.6 },
  triumph: { top: [0.06, 0.11, 0.26], mid: [0.72, 0.36, 0.12], sun: [1.6, 0.95, 0.36], fog: [0.33, 0.19, 0.1], ink: [0.03, 0.022, 0.024], at: [0, 0.12], size: 0.095, clouds: 0.45, town: 2, tall: 1.35, folk: 3, walk: 0, fall: 5, much: 1.1, lit: 0.2, act: 4 },
  peace: { top: [0.075, 0.16, 0.33], mid: [0.6, 0.4, 0.3], sun: [1.35, 0.95, 0.62], fog: [0.27, 0.21, 0.2], ink: [0.036, 0.036, 0.042], at: [-0.25, 0.12], size: 0.07, clouds: 0.5, town: 1, tall: 1, folk: 1, walk: 0.13, fall: 5, much: 0.5, act: 4, lit: 0.25 },
};

const NAMES = ["R", "M", "T", "A", "cTop", "cMid", "cSun", "cFog", "cInk", "sunAt", "sunSize", "clouds", "stars", "town", "folk", "fall", "act", "townTall", "walk", "much", "water", "flame", "shake", "bolt", "lit"] as const;
/** Plays a scene on a canvas until the returned function is called. */
export function perform(cv: HTMLCanvasElement, scene: string, at?: number): () => void {
  const gl = cv.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "high-performance" }), s = SCENES[scene] ?? SCENES.night;
  if (!gl) return () => {};
  const sh = (t: number, src: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error("Theatre:", gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, "#version 300 es\nvoid main(){ gl_Position = vec4(vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.), 0., 1.); }")); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p); gl.useProgram(p);
  const u = Object.fromEntries(NAMES.map((n) => [n, gl.getUniformLocation(p, n)])) as Record<(typeof NAMES)[number], WebGLUniformLocation>;
  gl.uniform3fv(u.cTop, s.top); gl.uniform3fv(u.cMid, s.mid); gl.uniform3fv(u.cSun, s.sun); gl.uniform3fv(u.cFog, s.fog); gl.uniform3fv(u.cInk, s.ink); gl.uniform2fv(u.sunAt, s.at); gl.uniform1f(u.sunSize, s.size);
  for (const [k, v] of [["clouds", s.clouds], ["stars", s.stars], ["townTall", s.tall], ["walk", s.walk], ["much", s.much], ["water", s.water], ["flame", s.flame], ["shake", s.shake], ["bolt", s.bolt], ["lit", s.lit]] as const) gl.uniform1f(u[k], v ?? 0);
  for (const [k, v] of [["town", s.town], ["folk", s.folk], ["fall", s.fall], ["act", s.act]] as const) gl.uniform1i(u[k], v ?? 0);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, t0 = performance.now(); let raf = 0, mx = 0, my = 0, x = 0, y = 0, scale = Math.min(1.5, devicePixelRatio || 1), last = t0, slow = 0;
  const move = (e: PointerEvent) => { mx = (e.clientX / innerWidth) * 2 - 1; my = 1 - (e.clientY / innerHeight) * 2; };
  addEventListener("pointermove", move);
  const draw = (now: number) => {
    // A machine that cannot keep up gets fewer pixels, not fewer frames.
    if (now - last > 40) slow++; else slow = Math.max(0, slow - 0.25); if (slow > 8 && scale > 0.5) { scale *= 0.75; slow = 0; } last = now;
    const w = Math.max(2, Math.round(cv.clientWidth * scale)), h = Math.max(2, Math.round(cv.clientHeight * scale)), t = at ?? (still ? 6 : (now - t0) / 1000);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    x += (mx - x) * 0.05; y += (my - y) * 0.05;
    gl.uniform2f(u.R, w, h); gl.uniform2f(u.M, x, y); gl.uniform1f(u.T, t + 3); gl.uniform1f(u.A, still || at !== undefined ? 1 : Math.min(1, t / 0.9)); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!still && at === undefined) raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  return () => { cancelAnimationFrame(raf); removeEventListener("pointermove", move); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
}
export function Theatre({ scene }: { scene: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? perform(ref.current, scene) : undefined), [scene]);
  return <canvas class="theatre" key={scene} ref={ref} aria-hidden="true" />;
}
