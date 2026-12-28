// Animals, modelled as smooth skins over a few rings and hung from real joints, so they can
// walk, graze, swim and fly. Everything faces +x and stands on y = 0.
import { type Builder, mix, type Ring } from "./kit.ts";
import { PART } from "./shade.ts";

const HOOF = 0x231b17, EYE = 0x0f0b09;
interface Frame { /** leg length, half length, barrel radius */ leg: number; long: number; fat: number; slim?: number; coat: number; belly?: number; sock?: number; hoof?: number; back?: number[] }

/** Trunk and four jointed legs shared by everything with hooves or paws. */
function frame(b: Builder, f: Frame) {
  const { leg: H, long: L, fat: F, coat: c } = f, belly = f.belly ?? mix(c, 0xffffff, 0.14), sock = f.sock ?? mix(c, 0x1a120d, 0.35), y = H + F * 0.72, s = f.slim ?? 1, h = f.back ?? [0, 0, 0, 0, 0];
  b.tube(c, [[-L, y + F * 0.18 + h[0], 0, F * 0.5, F * 0.5], [-L * 0.76, y + F * 0.1 + h[1], 0, F * 1.0, F * 0.9], [-L * 0.25, y + h[2], 0, F * 0.98, F * 0.95 * s], [L * 0.28, y - F * 0.02 + h[3], 0, F * 1.05, F * 0.95 * s], [L * 0.72, y + F * 0.12 + h[4], 0, F * 1.02, F * 0.82], [L * 0.95, y + F * 0.3 + h[4], 0, F * 0.6, F * 0.55]], { under: belly });
  for (const [i, [x, z]] of [[L * 0.66, 1], [L * 0.66, -1], [-L * 0.74, 1], [-L * 0.74, -1]].entries()) {
    const hind = x < 0, side = z * F * 0.52, r = F * 0.3, top = y - F * 0.1;
    b.joint(i === 0 || i === 3 ? PART.hoofA : PART.hoofB, x, top, side, () => {
      b.tube(c, hind
        ? [[x, top + F * 0.2, side, F * 0.62, F * 0.4], [x + F * 0.18, H * 0.86, side, r * 1.35, r * 1.1], [x - F * 0.12, H * 0.48, side, r * 0.72, r * 0.66, mix(c, sock, 0.5)], [x - F * 0.02, H * 0.22, side, r * 0.5, r * 0.5, sock], [x + F * 0.02, H * 0.08, side, r * 0.6, r * 0.58, sock]]
        : [[x, top + F * 0.15, side, F * 0.5, F * 0.34], [x, H * 0.84, side, r * 1.05, r * 0.95], [x + F * 0.04, H * 0.47, side, r * 0.74, r * 0.68, mix(c, sock, 0.5)], [x, H * 0.22, side, r * 0.5, r * 0.5, sock], [x + F * 0.03, H * 0.08, side, r * 0.6, r * 0.58, sock]], { ao: 0.9 });
      b.put("taper", f.hoof ?? HOOF, { x: x + F * 0.06, z: side, sx: r * 1.75, sy: H * 0.1, sz: r * 1.5 });
    });
  }
  return y;
}
const eyes = (b: Builder, x: number, y: number, z: number, r: number) => { for (const e of [-1, 1]) { b.put("ball", EYE, { x, y: y - r, z: e * z, s: r * 2, ao: 1 }); if (b.level) b.put("ball", 0xffffff, { x: x + r * 0.55, y: y + r * 0.1, z: e * (z + r * 0.55), s: r * 0.6, ao: 1, glow: 0.3 }); } };
const ears = (b: Builder, c: number, x: number, y: number, z: number, long: number, wide: number, out: number, inner = 0xc99a86) => { for (const e of [-1, 1]) { const tip: Ring = [x - long * 0.25, y + long * (1 - out), e * (z + long * out), wide * 0.25, wide * 0.12]; b.tube(c, [[x, y, e * z, wide * 0.5, wide * 0.35], [x - long * 0.1, y + long * 0.5 * (1 - out * 0.8), e * (z + long * 0.5 * out), wide * 0.9, wide * 0.3], tip], { under: inner }); } };

export function horse(b: Builder, coat = 0x7a4a2c, mane = 0x231611) {
  const y = frame(b, { leg: 0.2, long: 0.17, fat: 0.074, slim: 0.92, coat, sock: mix(coat, 0x1a120d, 0.6), back: [0.012, 0.008, 0, 0, 0.012] });
  const n = y + 0.05;
  b.joint(PART.neck, 0.12, n, 0, () => {
    b.tube(coat, [[0.1, n - 0.03, 0, 0.066, 0.046], [0.155, n + 0.045, 0, 0.05, 0.034], [0.2, n + 0.115, 0, 0.038, 0.027], [0.222, n + 0.15, 0, 0.034, 0.027]]);
    b.tube(coat, [[0.202, n + 0.15, 0, 0.034, 0.028], [0.245, n + 0.138, 0, 0.037, 0.029], [0.292, n + 0.1, 0, 0.025, 0.02], [0.322, n + 0.075, 0, 0.023, 0.02, mix(coat, 0x1a120d, 0.65)]]);
    if ((coat & 255) % 3 === 0 && b.level) b.tube(0xf2eadc, [[0.25, n + 0.172, 0, 0.003, 0.009], [0.3, n + 0.122, 0, 0.003, 0.007]]);
    eyes(b, 0.252, n + 0.15, 0.026, 0.0062);
    if (b.level) for (const e of [-1, 1]) b.put("ball", 0x120c0a, { x: 0.338, y: n + 0.076, z: e * 0.012, s: 0.007, ao: 1 });
    ears(b, coat, 0.208, n + 0.178, 0.014, 0.036, 0.012, 0.2);
    b.tube(mane, [[0.075, n + 0.035, 0, 0.02, 0.014], [0.125, n + 0.09, 0, 0.034, 0.014], [0.17, n + 0.155, 0, 0.034, 0.013], [0.212, n + 0.186, 0, 0.02, 0.012], [0.242, n + 0.17, 0, 0.01, 0.009]], { sway: 0.3, mottle: 0.5 });
  });
  b.joint(PART.tail, -0.172, n + 0.0, 0, () => b.tube(mane, [[-0.165, n, 0, 0.012, 0.012], [-0.2, n - 0.012, 0, 0.018, 0.016], [-0.222, n - 0.08, 0, 0.026, 0.022], [-0.218, n - 0.16, 0, 0.012, 0.012]], { mottle: 0.5, side: [0, 0, 1] }));
}
function cow(b: Builder, coat = 0xeee3d0, patch = 0x7a4a2e) {
  const y = frame(b, { leg: 0.125, long: 0.175, fat: 0.088, coat, belly: 0xf4e9dc, sock: mix(coat, 0x8a7a6a, 0.4), back: [0.01, 0.006, -0.002, 0, 0.004] }), n = y + 0.045;
  if (b.level) for (const [x, u, z, sx, sy] of [[-0.09, 0.02, 1, 0.11, 0.08], [0.03, 0.035, -1, 0.1, 0.09], [0.06, 0.01, 1, 0.08, 0.07], [-0.1, 0.03, -1, 0.09, 0.07]]) b.put("ball", patch, { x, y: y + u - sy / 2, z: z * 0.046, sx, sy, sz: 0.09, ao: 1 });
  b.put("ball", 0xe8b0a0, { x: -0.075, y: y - 0.108, sx: 0.06, sy: 0.045, sz: 0.055 });
  b.joint(PART.neck, 0.13, n - 0.01, 0, () => {
    b.tube(coat, [[0.11, n - 0.03, 0, 0.07, 0.05], [0.17, n + 0.0, 0, 0.055, 0.042], [0.2, n + 0.02, 0, 0.048, 0.042]], { under: mix(coat, 0x8a7a6a, 0.2) });
    b.tube(patch, [[0.185, n + 0.035, 0, 0.042, 0.043], [0.232, n + 0.018, 0, 0.042, 0.038], [0.275, n - 0.022, 0, 0.03, 0.029, 0xe0b4a4], [0.292, n - 0.034, 0, 0.026, 0.027, 0xe0b4a4]]);
    b.tube(0xf4ecdf, [[0.22, n + 0.062, 0, 0.003, 0.012], [0.268, n + 0.016, 0, 0.004, 0.015]]);
    eyes(b, 0.232, n + 0.034, 0.037, 0.0068); ears(b, patch, 0.19, n + 0.048, 0.034, 0.05, 0.016, 0.85);
    for (const e of [-1, 1]) b.tube(0xe9dcc2, [[0.196, n + 0.066, e * 0.026, 0.009, 0.009], [0.2, n + 0.088, e * 0.052, 0.007, 0.007], [0.21, n + 0.114, e * 0.056, 0.002, 0.002]]);
  });
  b.joint(PART.tail, -0.176, n, 0, () => { b.tube(coat, [[-0.17, n, 0, 0.009, 0.009], [-0.19, n - 0.03, 0, 0.007, 0.007], [-0.192, n - 0.12, 0, 0.005, 0.005]]); b.put("ball", patch, { x: -0.192, y: n - 0.155, sx: 0.022, sy: 0.045, sz: 0.022 }); });
}
function bison(b: Builder) {
  const c = 0x6b4527, wool = 0x3b2517, y = frame(b, { leg: 0.115, long: 0.19, fat: 0.094, slim: 0.85, coat: c, belly: 0x4a2f1c, sock: 0x2c1b12, back: [-0.008, -0.004, 0.006, 0.03, 0.03] }), n = y + 0.03;
  b.tube(wool, [[-0.03, y + 0.05, 0, 0.07, 0.07, c], [0.045, y + 0.055, 0, 0.115, 0.092], [0.12, y + 0.05, 0, 0.118, 0.094], [0.17, y + 0.02, 0, 0.09, 0.075]], { mottle: 0.6, shape: (a, u) => 1 + 0.05 * Math.sin(a * 11 + u * 17) + 0.03 * Math.sin(a * 23) });
  b.joint(PART.neck, 0.15, n, 0, () => {
    b.tube(wool, [[0.15, n, 0, 0.085, 0.068], [0.205, n - 0.012, 0, 0.07, 0.056], [0.25, n - 0.05, 0, 0.044, 0.04], [0.275, n - 0.078, 0, 0.03, 0.03, 0x1c120d]], { mottle: 0.5 });
    b.tube(wool, [[0.215, n - 0.05, 0, 0.032, 0.032], [0.222, n - 0.1, 0, 0.022, 0.022], [0.216, n - 0.14, 0, 0.006, 0.006]], { mottle: 0.6, sway: 0.3 });
    eyes(b, 0.232, n - 0.004, 0.045, 0.006);
    for (const e of [-1, 1]) b.tube(0x2a211c, [[0.195, n + 0.035, e * 0.045, 0.015, 0.015, 0x8a7a66], [0.2, n + 0.05, e * 0.082, 0.011, 0.011], [0.21, n + 0.092, e * 0.088, 0.002, 0.002]]);
  });
  b.joint(PART.tail, -0.19, n + 0.02, 0, () => b.tube(c, [[-0.185, n + 0.02, 0, 0.009, 0.009], [-0.207, n - 0.03, 0, 0.006, 0.006], [-0.207, n - 0.09, 0, 0.013, 0.013, wool]]));
}
function deer(b: Builder, stag: boolean) {
  const c = 0xb5743c, y = frame(b, { leg: 0.17, long: 0.135, fat: 0.056, slim: 0.9, coat: c, belly: 0xefe0c8, sock: 0x9a6236 }), n = y + 0.035;
  if (b.level) for (let k = 0; k < 14; k++) b.put("ball", 0xf6ead2, { x: -0.1 + (k % 7) * 0.028, y: y + 0.026 + ((k * 5) % 3) * 0.007, z: (k < 7 ? 1 : -1) * (0.034 - ((k * 5) % 3) * 0.004), sx: 0.011, sy: 0.009, sz: 0.011, ao: 1 });
  b.joint(PART.neck, 0.1, n, 0, () => {
    b.tube(c, [[0.09, n - 0.025, 0, 0.046, 0.033], [0.132, n + 0.045, 0, 0.032, 0.024], [0.16, n + 0.1, 0, 0.026, 0.022]], { under: 0xead6ba });
    b.tube(c, [[0.148, n + 0.112, 0, 0.026, 0.024], [0.18, n + 0.106, 0, 0.028, 0.023], [0.215, n + 0.085, 0, 0.016, 0.014], [0.232, n + 0.076, 0, 0.012, 0.011, 0x1c1310]], { under: 0xf0e2cc });
    eyes(b, 0.184, n + 0.116, 0.021, 0.0058); ears(b, c, 0.15, n + 0.13, 0.018, 0.05, 0.015, 0.7, 0xf0d8c4);
    if (stag) for (const e of [-1, 1]) {
      const at = (t: number): [number, number, number] => [0.158 - 0.05 * t + 0.07 * t * t, n + 0.136 + 0.13 * t, e * (0.012 + 0.075 * Math.sin(t * 2.1))];
      b.tube(0xcdb48a, [0, 0.3, 0.65, 1].map((t) => [...at(t), 0.0068 * (1.1 - t * 0.8), 0.0068 * (1.1 - t * 0.8)] as Ring));
      for (const t of [0.18, 0.45, 0.72]) { const p = at(t); b.tube(0xdcc69e, [[...p, 0.005, 0.005], [p[0] + 0.035, p[1] + 0.03, p[2] + e * 0.004, 0.0035, 0.0035], [p[0] + 0.045, p[1] + 0.055, p[2] + e * 0.01, 0.001, 0.001]]); }
    }
  });
  b.joint(PART.tail, -0.135, n, 0, () => b.tube(c, [[-0.13, n, 0, 0.013, 0.012], [-0.152, n - 0.01, 0, 0.015, 0.012, 0xf6ead8], [-0.162, n - 0.032, 0, 0.006, 0.006, 0xffffff]]));
}
function sheep(b: Builder, wool = 0xf5eedf) {
  const face = 0x33291f, leg = 0.075, y = leg + 0.075;
  for (const [i, [x, z]] of [[0.06, 1], [0.06, -1], [-0.065, 1], [-0.065, -1]].entries()) b.joint(i === 0 || i === 3 ? PART.hoofA : PART.hoofB, x, leg + 0.03, z * 0.035, () => b.tube(face, [[x, leg + 0.03, z * 0.035, 0.016, 0.016], [x, leg * 0.5, z * 0.035, 0.0095, 0.0095], [x + 0.002, 0.008, z * 0.035, 0.011, 0.01, HOOF]]));
  // A fleece: curls standing out of a round body.
  b.tube(wool, [[-0.115, y + 0.005, 0, 0.045, 0.045], [-0.07, y + 0.012, 0, 0.08, 0.075], [0.0, y + 0.01, 0, 0.082, 0.08], [0.065, y + 0.014, 0, 0.078, 0.072], [0.105, y + 0.02, 0, 0.045, 0.045]], { under: mix(wool, 0x8a7a66, 0.3), mottle: 0.35, seg: b.level ? 26 : 8, shape: (a, u) => 1 + 0.055 * Math.sin(a * 7 + u * 21) * Math.sin(u * 34 + a * 3) });
  b.joint(PART.neck, 0.09, y + 0.03, 0, () => {
    b.tube(face, [[0.095, y + 0.045, 0, 0.034, 0.03], [0.135, y + 0.05, 0, 0.034, 0.028], [0.17, y + 0.026, 0, 0.022, 0.02], [0.182, y + 0.018, 0, 0.017, 0.016]]);
    b.put("blob", wool, { x: 0.112, y: y + 0.058, sx: 0.062, sy: 0.05, sz: 0.06 }); eyes(b, 0.145, y + 0.056, 0.026, 0.0052); ears(b, face, 0.118, y + 0.058, 0.028, 0.036, 0.011, 1);
  });
  b.put("blob", wool, { x: -0.128, y: y - 0.01, sx: 0.045, sy: 0.055, sz: 0.045, sway: 0.4 });
}
function fox(b: Builder) {
  const c = 0xd4662a, y = frame(b, { leg: 0.09, long: 0.1, fat: 0.036, coat: c, belly: 0xf6ece0, sock: 0x2c1d18, hoof: 0x2c1d18 }), n = y + 0.02;
  b.joint(PART.neck, 0.08, n, 0, () => { b.tube(c, [[0.075, n - 0.012, 0, 0.034, 0.03], [0.112, n + 0.03, 0, 0.034, 0.034], [0.145, n + 0.028, 0, 0.024, 0.024], [0.18, n + 0.012, 0, 0.009, 0.009, 0x1c1310]], { under: 0xf8efe4 }); eyes(b, 0.148, n + 0.036, 0.018, 0.0048); ears(b, c, 0.108, n + 0.052, 0.02, 0.036, 0.013, 0.2, 0x2c1d18); });
  b.joint(PART.tail, -0.1, n, 0, () => b.tube(c, [[-0.095, n, 0, 0.012, 0.012], [-0.14, n - 0.008, 0, 0.026, 0.024], [-0.185, n - 0.028, 0, 0.028, 0.026], [-0.225, n - 0.042, 0, 0.008, 0.008, 0xffffff]], { mottle: 0.3 }));
}
function elephant(b: Builder) {
  const c = 0x8f877f, d = 0x756e68, H = 0.2, F = 0.125, y = H + 0.09;
  b.tube(c, [[-0.225, y + 0.01, 0, 0.06, 0.055], [-0.185, y + 0.025, 0, F * 0.98, F * 0.88], [-0.06, y + 0.04, 0, F * 1.1, F * 1.06], [0.075, y + 0.038, 0, F * 1.08, F], [0.17, y + 0.05, 0, F * 0.95, F * 0.78]], { under: d, mottle: 0.12, shape: (a, u) => 1 + 0.012 * Math.sin(u * 60) * Math.abs(Math.sin(a)) });
  for (const [i, [x, z]] of [[0.115, 1], [0.115, -1], [-0.15, 1], [-0.15, -1]].entries()) b.joint(i === 0 || i === 3 ? PART.hoofA : PART.hoofB, x, y, z * 0.066, () => {
    b.tube(c, [[x, y, z * 0.066, 0.068, 0.054], [x, H * 0.62, z * 0.066, 0.046, 0.042], [x + 0.004, H * 0.3, z * 0.066, 0.038, 0.037], [x + 0.006, 0.02, z * 0.066, 0.046, 0.045, d]], { mottle: 0.15 });
    for (const t of [-0.6, 0, 0.6]) b.put("ball", 0xe0d6c4, { x: x + 0.006 + Math.cos(t) * 0.043, y: 0.0, z: z * 0.066 + Math.sin(t) * 0.043, sx: 0.016, sy: 0.022, sz: 0.02, ao: 1 });
  });
  const n = y + 0.1;
  b.joint(PART.neck, 0.17, n - 0.02, 0, () => {
    b.tube(c, [[0.15, n - 0.01, 0, 0.09, 0.076], [0.215, n + 0.035, 0, 0.098, 0.082], [0.265, n + 0.01, 0, 0.078, 0.062], [0.295, n - 0.03, 0, 0.05, 0.044]], { under: d, mottle: 0.1 });
    eyes(b, 0.272, n + 0.022, 0.055, 0.0075);
    for (const e of [-1, 1]) b.tube(0xfaf0da, [[0.285, n - 0.055, e * 0.036, 0.015, 0.015], [0.325, n - 0.105, e * 0.05, 0.013, 0.013], [0.385, n - 0.11, e * 0.052, 0.009, 0.009], [0.43, n - 0.072, e * 0.044, 0.002, 0.002]], { ao: 0.95 });
  });
  // Ears like sails, and a trunk that never quite rests.
  for (const e of [-1, 1]) b.joint(PART.ear, 0.2, n + 0.02, e * 0.075, () => {
    b.tube(c, [[0.205, n + 0.085, e * 0.075, 0.03, 0.007], [0.165, n + 0.06, e * 0.125, 0.085, 0.008], [0.155, n - 0.01, e * 0.14, 0.095, 0.008], [0.175, n - 0.08, e * 0.12, 0.055, 0.007], [0.19, n - 0.115, e * 0.105, 0.012, 0.004]], { side: [0, 0.2, e], mottle: 0.1 });
  });
  b.joint(PART.trunk, 0.3, n - 0.03, 0, () => b.tube(c, [[0.285, n - 0.015, 0, 0.046, 0.04], [0.325, n - 0.06, 0, 0.034, 0.032], [0.34, n - 0.13, 0, 0.026, 0.025], [0.335, n - 0.2, 0, 0.02, 0.02], [0.35, n - 0.25, 0, 0.016, 0.017, d], [0.378, n - 0.262, 0, 0.012, 0.014, d]], { shape: (_a, u) => 1 + 0.05 * Math.sin(u * 95), seg: b.level ? 16 : 6 }));
  b.joint(PART.tail, -0.23, y + 0.05, 0, () => { b.tube(c, [[-0.222, y + 0.05, 0, 0.012, 0.012], [-0.246, y, 0, 0.008, 0.008], [-0.246, y - 0.09, 0, 0.005, 0.005]]); b.put("ball", 0x2c2622, { x: -0.246, y: y - 0.125, sx: 0.018, sy: 0.045, sz: 0.018 }); });
}

/** A flat fin or fluke from a root to a tip, swept back. `chord` is its length along the body. */
const fin = (b: Builder, c: number, from: [number, number, number], to: [number, number, number], chord: number, thick: number, tip = 0.25) => {
  const m = [0, 1, 2].map((k) => (from[k] + to[k]) / 2) as [number, number, number], upright = Math.abs(to[1] - from[1]) > Math.abs(to[2] - from[2]);
  b.tube(c, [[...from, thick, chord * 0.5], [m[0] + chord * 0.08, m[1], m[2], thick * 0.8, chord * 0.42], [...to, thick * 0.4, chord * 0.5 * tip]], { side: [1, 0, 0], ao: 1, ...(upright ? {} : {}) });
};
function fish(b: Builder, back: number, belly: number, finc: number, L: number, H: number, W: number) {
  b.joint(PART.swim, L * 0.25, 0, 0, () => {
    b.tube(back, [[-L * 0.42, 0, 0, H * 0.18, W * 0.2], [-L * 0.2, 0.0, 0, H * 0.62, W * 0.72], [L * 0.1, 0, 0, H, W], [L * 0.33, -H * 0.04, 0, H * 0.72, W * 0.82], [L * 0.47, -H * 0.1, 0, H * 0.28, W * 0.4]], { under: belly, mottle: 0.12, ao: 0.95 });
    fin(b, finc, [-L * 0.42, H * 0.05, 0], [-L * 0.62, H * 0.95, 0], L * 0.14, W * 0.1); fin(b, finc, [-L * 0.42, -H * 0.05, 0], [-L * 0.62, -H * 0.95, 0], L * 0.14, W * 0.1);
    fin(b, finc, [L * 0.06, H * 0.8, 0], [-L * 0.1, H * 1.6, 0], L * 0.26, W * 0.1); fin(b, finc, [-L * 0.06, -H * 0.7, 0], [-L * 0.18, -H * 1.35, 0], L * 0.14, W * 0.1);
    for (const e of [-1, 1]) fin(b, finc, [L * 0.18, -H * 0.3, e * W * 0.8], [L * 0.02, -H * 0.55, e * W * 2.3], L * 0.13, W * 0.08);
    for (const e of [-1, 1]) { b.put("ball", 0xf4efe0, { x: L * 0.36, y: H * 0.0, z: e * W * 0.66, sx: H * 0.36, sy: H * 0.36, sz: W * 0.24, ao: 1 }); b.put("ball", EYE, { x: L * 0.365, y: H * 0.08, z: e * W * 0.76, sx: H * 0.2, sy: H * 0.2, sz: W * 0.14, ao: 1 }); }
  });
}
function whale(b: Builder) {
  const c = 0x33475a, pale = 0xd9e2e4;
  b.joint(PART.whale, 0.25, 0, 0, () => {
    // Throat pleats run from the chin to the belly.
    b.tube(c, [[-0.62, 0.0, 0, 0.018, 0.026], [-0.45, -0.01, 0, 0.045, 0.045], [-0.22, -0.02, 0, 0.1, 0.1], [0.05, -0.02, 0, 0.142, 0.148], [0.27, -0.022, 0, 0.13, 0.142], [0.44, -0.028, 0, 0.082, 0.1], [0.56, -0.034, 0, 0.034, 0.05]], { under: pale, seg: b.level ? 40 : 12, shape: (a, u) => 1 + (Math.cos(a) < -0.25 && u > 0.45 ? 0.022 * Math.sin(a * 34) : 0) });
    b.tube(0x24333f, [[0.18, -0.06, 0.137, 0.004, 0.006], [0.4, -0.05, 0.103, 0.005, 0.007], [0.55, -0.032, 0.046, 0.004, 0.006]]); b.tube(0x24333f, [[0.18, -0.06, -0.137, 0.004, 0.006], [0.4, -0.05, -0.103, 0.005, 0.007], [0.55, -0.032, -0.046, 0.004, 0.006]]);
    for (const e of [-1, 1]) {
      b.tube(c, [[-0.6, 0.0, e * 0.012, 0.012, 0.045], [-0.66, 0.004, e * 0.1, 0.009, 0.06], [-0.735, 0.012, e * 0.19, 0.004, 0.022]], { side: [1, 0, 0], under: pale });
      b.tube(c, [[0.2, -0.08, e * 0.12, 0.014, 0.045], [0.13, -0.12, e * 0.23, 0.011, 0.042], [0.02, -0.14, e * 0.34, 0.004, 0.018]], { side: [1, 0, 0], under: pale });
      b.put("ball", 0x0d0f12, { x: 0.25, y: -0.055, z: e * 0.136, sx: 0.018, sy: 0.015, sz: 0.01, ao: 1 });
    }
    b.tube(c, [[-0.16, 0.075, 0, 0.012, 0.012], [-0.2, 0.108, 0, 0.022, 0.009], [-0.245, 0.112, 0, 0.004, 0.003]]);
    b.put("ball", 0x202c36, { x: 0.3, y: 0.098, sx: 0.05, sy: 0.016, sz: 0.024 });
    if (b.level) for (let k = 0; k < 26; k++) { const x = 0.32 + ((k * 7) % 11) * 0.02, z = (((k * 5) % 9) / 8 - 0.5) * 0.14; b.put("ball", 0x8d9ba3, { x, y: 0.105 - (x - 0.3) * 0.32 - z * z * 4.5 - 0.012, z, sx: 0.013, sy: 0.008, sz: 0.013, ao: 1 }); }
  });
}
function dolphin(b: Builder) {
  const c = 0x5b7488;
  b.joint(PART.whale, 0.12, 0, 0, () => {
    b.tube(c, [[-0.24, 0, 0, 0.012, 0.012], [-0.14, 0, 0, 0.032, 0.028], [0.02, 0, 0, 0.055, 0.05], [0.13, 0, 0, 0.046, 0.043], [0.185, -0.008, 0, 0.026, 0.026], [0.205, -0.018, 0, 0.012, 0.015], [0.245, -0.022, 0, 0.008, 0.011]], { under: 0xe9eef0 });
    for (const e of [-1, 1]) { b.tube(c, [[-0.235, 0, e * 0.005, 0.006, 0.018], [-0.28, 0, e * 0.065, 0.002, 0.007]], { side: [1, 0, 0] }); b.tube(c, [[0.08, -0.03, e * 0.04, 0.006, 0.02], [0.03, -0.055, e * 0.09, 0.002, 0.006]], { side: [1, 0, 0] }); b.put("ball", EYE, { x: 0.165, y: 0.0, z: e * 0.029, s: 0.007, ao: 1 }); }
    b.tube(c, [[0.01, 0.045, 0, 0.012, 0.007], [-0.03, 0.078, 0, 0.016, 0.005], [-0.062, 0.088, 0, 0.003, 0.002]]);
  });
}
function crab(b: Builder) {
  const c = 0xe2572b, d = 0xb23a1c, pale = 0xf6cfa4;
  b.tube(c, [[-0.055, 0.045, 0, 0.012, 0.04], [-0.02, 0.053, 0, 0.032, 0.078], [0.022, 0.053, 0, 0.032, 0.086], [0.055, 0.046, 0, 0.014, 0.05]], { under: pale, shape: (a, u) => 1 + 0.03 * Math.sin(a * 9 + u * 8), mottle: 0.25 });
  if (b.level) for (let k = 0; k < 7; k++) b.put("ball", 0xf2885a, { x: -0.02 + (k % 3) * 0.024, y: 0.078, z: ((k * 3) % 7 - 3) * 0.018, sx: 0.014, sy: 0.008, sz: 0.014, ao: 1 });
  for (const e of [-1, 1]) {
    b.bone(d, [0.05, 0.06, e * 0.022], [0.062, 0.092, e * 0.026], 0.004); b.put("ball", EYE, { x: 0.063, y: 0.086, z: e * 0.027, s: 0.015, ao: 1 });
    b.joint(PART.claw, 0.035, 0.05, e * 0.07, () => {
      b.tube(c, [[0.035, 0.05, e * 0.07, 0.013, 0.013], [0.06, 0.056, e * 0.115, 0.012, 0.012], [0.1, 0.058, e * 0.108, 0.013, 0.013]]);
      b.tube(c, [[0.098, 0.058, e * 0.106, 0.018, 0.016], [0.128, 0.064, e * 0.09, 0.024, 0.018], [0.165, 0.074, e * 0.066, 0.006, 0.006, 0x3a201a]]); b.tube(c, [[0.125, 0.05, e * 0.09, 0.012, 0.01], [0.158, 0.05, e * 0.066, 0.004, 0.004, 0x3a201a]]);
    });
    for (let k = 0; k < 4; k++) { const x = 0.024 - k * 0.026, f = -0.03 + k * 0.012 - 0.01; b.joint(PART.crableg, x, 0.045, e * 0.066, () => b.tube(d, [[x, 0.045, e * 0.066, 0.008, 0.008], [x + f * 0.4 + 0.004, 0.082, e * 0.115, 0.007, 0.007], [x + f, 0.034, e * 0.152, 0.005, 0.005], [x + f * 1.2, 0.0, e * 0.165, 0.0015, 0.0015, 0x3a201a]])); }
  }
}
function turtle(b: Builder) {
  const c = 0x7d8f56;
  b.tube(0x6a5a34, [[-0.1, 0, 0, 0.01, 0.03], [-0.05, 0.008, 0, 0.034, 0.072], [0.03, 0.01, 0, 0.038, 0.08], [0.09, 0.0, 0, 0.012, 0.04]], { under: 0xe8d8a4, mottle: 0.7 });
  b.tube(c, [[0.085, 0, 0, 0.016, 0.016], [0.125, 0.004, 0, 0.021, 0.02], [0.15, 0, 0, 0.01, 0.011]]); eyes(b, 0.135, 0.01, 0.016, 0.004);
  for (const e of [-1, 1]) { b.joint(PART.oar, 0.06, 0, e * 0.06, () => b.tube(c, [[0.06, 0, e * 0.055, 0.007, 0.025], [0.03, -0.004, e * 0.13, 0.005, 0.024], [-0.03, -0.006, e * 0.185, 0.002, 0.008]], { side: [1, 0, 0], mottle: 0.5 })); b.tube(c, [[-0.07, 0, e * 0.045, 0.006, 0.018], [-0.11, 0, e * 0.075, 0.002, 0.009]], { side: [1, 0, 0] }); }
}

interface Bird { body: number; belly: number; wing: number; tip: number; head: number; beak: number; span: number; size: number; chord?: number; neck?: number; tail?: number; tailc?: number; hook?: boolean }
function bird(b: Builder, o: Bird) {
  const k = o.size, w = o.span / 2, ch = (o.chord ?? 0.3) * o.span * 0.5, nk = (o.neck ?? 0) * k, t = o.tail ?? 1;
  b.tube(o.body, [[-0.85 * k, 0.02 * k, 0, 0.08 * k, 0.12 * k], [-0.4 * k, 0, 0, 0.24 * k, 0.24 * k], [0.15 * k, -0.02 * k, 0, 0.29 * k, 0.27 * k], [0.55 * k, 0.04 * k, 0, 0.18 * k, 0.17 * k]], { under: o.belly });
  b.tube(o.head, [[0.5 * k, 0.05 * k, 0, 0.16 * k, 0.15 * k], [0.62 * k + nk * 0.6, 0.12 * k, 0, nk ? 0.1 * k : 0.17 * k, nk ? 0.1 * k : 0.16 * k], [0.85 * k + nk, 0.16 * k, 0, 0.17 * k, 0.15 * k], [1.0 * k + nk, 0.13 * k, 0, 0.1 * k, 0.09 * k]]);
  b.tube(o.beak, [[1.0 * k + nk, 0.12 * k, 0, 0.065 * k, 0.05 * k], [1.2 * k + nk, 0.09 * k, 0, 0.045 * k, 0.03 * k], [(o.hook ? 1.22 : 1.36) * k + nk, (o.hook ? -0.04 : 0.06) * k, 0, 0.008 * k, 0.008 * k]]);
  if (b.level) for (const e of [-1, 1]) b.put("ball", EYE, { x: 0.9 * k + nk, y: 0.18 * k, z: e * 0.13 * k, s: 0.055 * k, ao: 1 });
  // Tail: a small fan of feathers.
  for (let f = -1; f <= 1; f++) b.tube(o.tailc ?? o.wing, [[-0.7 * k, 0.03 * k, f * 0.05 * k, 0.03 * k, 0.09 * k], [-(0.95 + 0.35 * t) * k, 0.03 * k, f * 0.16 * k, 0.015 * k, 0.11 * k], [-(1.05 + 0.5 * t) * k, 0.03 * k, f * 0.22 * k, 0.006 * k, 0.05 * k]], { ao: 1 });
  for (const e of [-1, 1]) b.joint(PART.wing, 0.1 * k, 0.12 * k, e * 0.16 * k, () => {
    const x = 0.12 * k, z = 0.16 * k;
    b.tube(o.wing, [[x, 0.12 * k, e * z, 0.05 * k, ch * 0.5], [x + ch * 0.16, 0.12 * k, e * (z + w * 0.32), 0.035 * k, ch * 0.48], [x + ch * 0.02, 0.12 * k, e * (z + w * 0.68), 0.022 * k, ch * 0.36, mix(o.wing, o.tip, 0.5)], [x - ch * 0.4, 0.12 * k, e * (z + w), 0.008 * k, ch * 0.1, o.tip]], { side: [1, 0, 0], under: mix(o.belly, o.wing, 0.35), ao: 1 });
    // Fingers at the tip of broad wings.
    if (b.level && (o.chord ?? 0) > 0.35) for (let q = 0; q < 4; q++) b.tube(o.tip, [[x - ch * (0.02 + q * 0.13), 0.12 * k, e * (z + w * (0.8 - q * 0.03)), 0.01 * k, ch * 0.07], [x - ch * (0.12 + q * 0.2), 0.12 * k, e * (z + w * (1.12 - q * 0.07)), 0.004 * k, ch * 0.035]], { side: [1, 0, 0], ao: 1 });
  });
}
const GULL: Bird = { body: 0xf7f7f3, belly: 0xffffff, wing: 0xb9c3cb, tip: 0x24282c, head: 0xffffff, beak: 0xf0b030, span: 0.34, size: 0.055, chord: 0.24, tailc: 0xffffff };

export const FAUNA: Record<string, (b: Builder) => void> = {
  bay: (b) => horse(b, 0x8a4f2a), dun: (b) => horse(b, 0xcfae7c, 0x4a3524), black: (b) => horse(b, 0x352722, 0x120d0b), grey: (b) => horse(b, 0xd9d5cd, 0x8f8a84),
  cow: (b) => cow(b), ox: (b) => cow(b, 0x9a5e36, 0x7a4526), bison, stag: (b) => deer(b, true), doe: (b) => deer(b, false), sheep: (b) => sheep(b), ram: (b) => sheep(b, 0x5a463a), fox, elephant,
  fish: (b) => fish(b, 0x5f8ea6, 0xeef4f2, 0x86aebc, 0.17, 0.03, 0.017), snapper: (b) => fish(b, 0xe2643c, 0xf9d6b8, 0xf2a13c, 0.17, 0.037, 0.018), tuna: (b) => fish(b, 0x24486e, 0xdfe8ec, 0xf4cc3c, 0.3, 0.045, 0.034),
  whale, dolphin, crab, turtle,
  gull: (b) => bird(b, GULL), eagle: (b) => bird(b, { body: 0x4a3222, belly: 0x5a3f2c, wing: 0x3f2a1d, tip: 0x1c1410, head: 0xf6f1e4, beak: 0xf2b52c, span: 0.62, size: 0.095, chord: 0.4, tailc: 0xf6f1e4, hook: true }),
  goose: (b) => bird(b, { body: 0x8a7a66, belly: 0xe9e0d0, wing: 0x6f6252, tip: 0x2a2520, head: 0x201c1a, beak: 0x35302c, span: 0.42, size: 0.075, chord: 0.28, neck: 1.0, tail: 0.6 }),
  parrot: (b) => bird(b, { body: 0xd92b2b, belly: 0xe8452f, wing: 0xf2bf2a, tip: 0x1f62d0, head: 0xd92b2b, beak: 0xf3ead8, span: 0.27, size: 0.05, chord: 0.34, tail: 3.4, tailc: 0xc0262a, hook: true }),
  swallow: (b) => bird(b, { body: 0x23406e, belly: 0xf4e6d2, wing: 0x1f3357, tip: 0x121c30, head: 0x23406e, beak: 0x1c1c1c, span: 0.19, size: 0.03, chord: 0.26, tail: 2.2 }),
  finch: (b) => bird(b, { body: 0xe6c23c, belly: 0xf7e79a, wing: 0x4f5a2c, tip: 0x22281a, head: 0xd9a92a, beak: 0xd98a4a, span: 0.15, size: 0.028, chord: 0.34 }),
  heron: (b) => bird(b, { body: 0xf4c4c0, belly: 0xffe2dc, wing: 0xf08c8c, tip: 0x2a1c1e, head: 0xf7cfca, beak: 0x2c2422, span: 0.46, size: 0.07, chord: 0.3, neck: 1.6, tail: 0.4 }),
};
