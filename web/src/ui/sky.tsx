// The signs themselves, painted behind their announcement: one shader, five skies.
import { useEffect, useRef } from "preact/hooks";

const FRAG = /* glsl */ `#version 300 es
precision highp float; uniform vec2 R; uniform float T, A; uniform int K; out vec4 o;
float h(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p, p + 34.345); return fract(p.x*p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i=0;i<6;i++){ s += a*n(p); p = mat2(.8,.6,-.6,.8)*p*2.03 + 7.1; a *= .5; } return s; }
vec3 stars(vec2 p, float k){ vec3 c = vec3(0.); for (int i=0;i<3;i++){ float s = 34. + float(i)*41.; vec2 q = p*s + float(i)*9., g = floor(q), f = fract(q) - .5; float r = h(g), b = step(.86, r); vec2 j = (vec2(h(g + 3.), h(g + 7.)) - .5)*.7; float d = length(f - j), tw = .65 + .35*sin(T*(2. + r*5.) + r*40.); c += b*tw*tw*mix(vec3(1.,.82,.62), vec3(.70,.84,1.), h(g + 11.))*exp(-d*d*mix(160., 420., h(g + 5.)))*(.10 + 1.5*pow(h(g + 1.), 5.)); } return c*k; }
vec3 milky(vec2 p){ float b = exp(-pow((p.y*.9 + p.x*.42 - .10)*3.1, 2.)), d = fbm(p*2.6 + 3.), l = fbm(p*7. + 9.); return .42*b*(vec3(.16,.17,.27)*smoothstep(.25,.75,d) + vec3(.25,.15,.13)*smoothstep(.5,.8,l)*d)*(1. - .85*smoothstep(.48,.66, fbm(p*4.1 + 20.))*b); }
vec3 eclipse(vec2 p){
  float t = clamp(T*.16, 0., 1.), s = 1. - pow(1. - t, 3.); vec2 m = p - mix(vec2(.52,.20), vec2(0.), s); float r = length(p), rm = length(m), a = atan(p.y, p.x), tot = smoothstep(.86, 1., s), R0 = .20; p.y -= .05; m.y -= .05; r = length(p); rm = length(m); a = atan(p.y, p.x);
  float ray = .55*n(vec2(a*3.2, T*.05 + 4.)) + .3*n(vec2(a*8. + 9., T*.08)) + .15*n(vec2(a*23., T*.1)), wisp = fbm(vec2(a*5., r*3. - T*.05));
  float cor = pow(R0/max(r, R0), 5.2 - ray*2.9)*(.30 + ray*1.0)*(.65 + wisp*.7);
  vec3 c = stars(p, .7*tot) + vec3(.96,.93,1.)*cor*step(R0*.98, r)*tot*1.25 + vec3(.20,.30,.62)*exp(-(r - R0)*3.4)*.10*tot;
  // Red flames on the limb, and the last bead of sun.
  float limb = exp(-abs(r - R0 - .004)*190.); c += vec3(1.5,.26,.18)*limb*smoothstep(.62,.90, n(vec2(a*7., T*.12)))*tot*1.8;
  float disc = smoothstep(R0 + .002, R0 - .002, r), moon = smoothstep(R0*1.02 + .002, R0*1.02 - .002, rm);
  vec3 sun = vec3(1.7,1.38,.92)*(disc + .55*exp(-max(r - R0, 0.)*7.)); c += sun*(1. - moon)*(1. - tot*.985);
  float bead = exp(-length(p - vec2(-.187,-.142)*1.02)*26.)*smoothstep(.70,.92,s)*(1. - smoothstep(.96,1.,s)*.55); c += vec3(2.2,2.,1.7)*bead + vec3(1.,.9,.75)*bead*2.*exp(-abs(dot(p - vec2(-.19,-.145), vec2(.6,-.8)))*60.);
  return mix(c, vec3(.0), moon*max(tot, .92));
}
vec3 blood(vec2 p){
  float r = length(p), R0 = .27; vec3 c = stars(p, .55)*smoothstep(R0,.7,r) + vec3(.55,.10,.05)*exp(-max(r - R0, 0.)*5.2)*.22;
  float cl = fbm(vec2(p.x*1.5 - T*.02, p.y*4.2)); 
  if (r < R0){ float z = sqrt(1. - r*r/R0/R0); vec2 q = p/R0; vec2 s = q/(.55 + .45*z)*1.7 + 4.; float seas = smoothstep(.40,.62, fbm(s*1.05)), rough = fbm(s*5.), cr = 0.;
    for (int i=0;i<3;i++){ float k = 3. + float(i)*3.1; vec2 g = s*k, id = floor(g), f = fract(g) - .5 - (vec2(h(id), h(id + 4.)) - .5)*.5; float d = length(f)/(.12 + .26*h(id + 8.)); cr += step(.55, h(id + 2.))*(smoothstep(.6,.95,d)*smoothstep(1.35,1.,d)*.35 - smoothstep(1.,.2,d)*.18); }
    float shade = mix(.55,1.15, smoothstep(-.9,.9, dot(q, normalize(vec2(-.5,.8)))))*(.35 + .65*z); c = mix(vec3(.62,.16,.065), vec3(.20,.030,.018), seas)*(.62 + rough*.65 + cr)*shade*1.25; }
  return mix(c, vec3(.045,.008,.007)*(1. + exp(-r*5.)*4.), smoothstep(.50,.78,cl)*.72);
}
vec3 comet(vec2 p){
  vec3 c = milky(p) + stars(p, 1.); vec2 h0 = vec2(-.36,-.15) + vec2(T*.004, -T*.0014), d = p - h0, ax = normalize(vec2(.88,.47)); float u = dot(d, ax), v = dot(d, vec2(-ax.y, ax.x));
  float bend = v - u*u*.20, w = .012 + u*.17, dust = u > 0. ? exp(-pow(bend/w, 2.))*exp(-u*1.5)*(.65 + .5*fbm(vec2(u*3. - T*.15, bend/w*2.6))) : 0., ion = u > 0. ? exp(-pow((v + u*.03)/(.006 + u*.040), 2.))*exp(-u*1.2)*(.4 + .9*fbm(vec2(u*9. - T*.6, v*40.))) : 0.;
  float r = length(d); return c + vec3(1.15,.95,.66)*dust*.95 + vec3(.30,.62,1.3)*ion*1.1 + vec3(.75,1.,.9)*(exp(-r*46.)*2.4 + exp(-r*11.)*.40);
}
vec3 rain(vec2 p){
  vec3 c = milky(p) + stars(p, 1.1); vec2 org = vec2(.18,.62);
  for (int i=0;i<26;i++){ float f = float(i), s = T*(.20 + .16*h(vec2(f,2.))) + h(vec2(f,9.))*7., k = floor(s), u = fract(s)*2.1; if (u > 1.) continue;
    float a = 6.2832*h(vec2(f, k)) , r0 = .10 + .55*h(vec2(f + 5., k)); vec2 dir = vec2(cos(a), sin(a)); dir.y = -abs(dir.y)*.8 + dir.y*.2; dir = normalize(dir); vec2 q = p - (org + dir*(r0 + u*.75)); float L = .30*sin(u*3.1416), al = -dot(q, dir), ac = length(q + dir*al), tl = clamp(al/max(L,.001), 0., 1.);
    if (al > -.01 && al < L) c += mix(vec3(1.7,1.6,1.3), vec3(.25,.60,1.2), smoothstep(0.,.45,tl))*pow(1. - tl, 1.8)*exp(-ac*ac*mix(240000., 60000., tl))*sin(u*3.1416)*1.6; c += vec3(1.3,1.25,1.1)*exp(-dot(q,q)*26000.)*sin(u*3.1416); }
  return c;
}
vec3 aurora(vec2 p){
  vec3 c = stars(p, .9) + milky(p)*.6, s = vec3(0.); 
  for (int i=0;i<42;i++){ float f = (float(i) + h(gl_FragCoord.xy))/42., y = .55 + f*1.15, q = 1./(p.y + .62 + .02); vec2 g = vec2(p.x*q*y*.8, q*y*1.3); if (p.y < -.55) break;
    vec2 w = g*1.1 + vec2(T*.045, -T*.03); w += (vec2(fbm(w*.8 + T*.03), fbm(w*.8 + 9. - T*.025)) - .5)*2.2; float b = pow(max(0., 1. - abs(fbm(w) - .5)*7.5), 3.);
    s += b*mix(mix(vec3(.9,.25,.45), vec3(.08,1.,.45), smoothstep(0.,.10,f)), vec3(.42,.16,.95), smoothstep(.25,.95,f))*pow(1. - f, 1.35)*(.6 + .6*n(vec2(g.x*22., T*.9)))/42.; }
  return c + s*2.7*smoothstep(-.50,-.12,p.y);
}
void main(){
  vec2 p = (gl_FragCoord.xy - .5*R)/R.y; p.y -= .10; vec3 c = K == 0 ? eclipse(p) : K == 1 ? comet(p) : K == 2 ? blood(p) : K == 3 ? rain(p) : aurora(p);
  c += K == 2 ? vec3(.004,.001,.001) : vec3(.001,.002,.006); c = (c*(2.51*c + .03))/(c*(2.43*c + .59) + .14); c = pow(clamp(c, 0., 1.), vec3(1./2.2)); c += (h(gl_FragCoord.xy + T) - .5)/255.*1.5;
  // The sky gives way to the map along the bottom.
  float v = smoothstep(-.58, -.20, p.y); o = vec4(c*v, v)*A;
}`;
const KINDS = ["eclipse", "comet", "blood_moon", "star_rain", "aurora"];
export function SkyShow({ kind }: { kind: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current, gl = cv?.getContext("webgl2", { alpha: true, premultipliedAlpha: true }), k = KINDS.indexOf(kind);
    if (!cv || !gl || k < 0) return;
    const sh = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error("Sky:", gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, "#version 300 es\nvoid main(){ gl_Position = vec4(vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.), 0., 1.); }")); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p); gl.useProgram(p);
    const u = (n: string) => gl.getUniformLocation(p, n), R = u("R"), T = u("T"), A = u("A"), still = matchMedia("(prefers-reduced-motion: reduce)").matches, t0 = performance.now(); gl.uniform1i(u("K"), k);
    let raf = 0;
    const draw = (now: number) => {
      const s = Math.min(1.5, devicePixelRatio || 1) * 0.8, w = Math.round(cv.clientWidth * s), h = Math.round(cv.clientHeight * s), t = still ? 9 : (now - t0) / 1000;
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
      gl.uniform2f(R, w, h); gl.uniform1f(T, t); gl.uniform1f(A, still ? 1 : Math.min(1, t / 1.2)); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
  }, [kind]);
  return <canvas class="skyshow" ref={ref} />;
}
