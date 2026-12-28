// The unknown fortress and its guards: black stone, no seams a mason would leave, and a cold
// light from inside. Nothing here follows any other people's architecture on purpose.
import { type Builder, mix } from "./kit.ts";

const STONE = 0x23272f, EDGE = 0x3b424e, LIGHT = 0x66f2dc;

/** A leaning blade of stone with a lit seam down its outward face. */
function blade(b: Builder, h: number, w: number, lean: number, lit: number) {
  b.put("taper", STONE, { sx: w, sy: h, sz: w * 0.62, rz: lean, ao: 0.5 });
  b.at(0, 0, 0, 0, 1, () => {
    b.put("crystal", mix(STONE, EDGE, 0.6), { x: -Math.sin(lean) * h * 0.96, y: Math.cos(lean) * h * 0.96, sx: w * 0.62, sy: h * 0.2, sz: w * 0.4, rz: lean, ao: 1 });
    b.put("slab", LIGHT, { x: w * 0.4 - Math.sin(lean) * h * 0.5, y: Math.cos(lean) * h * 0.5, sx: 0.006, sy: h * 0.74, sz: w * 0.07, rz: lean, ao: 1, glow: lit });
  });
}

export function fortress(b: Builder, walls: boolean, colors: number | null) {
  // Three hexagonal steps, each turned a little against the last.
  for (const [k, w] of [1.62, 1.34, 1.02].entries()) {
    b.put("hex", mix(STONE, EDGE, 0.15 + k * 0.12), { y: k * 0.05 - 0.1, sx: w, sy: 0.15, sz: w, ry: k * 0.09, ao: 0.6 });
    if (b.level) for (let i = 0; i < 6; i++) { const a = i * 1.0472 + k * 0.09 + 0.5236, r = w * 0.433; b.put("slab", LIGHT, { x: Math.cos(a) * r, y: k * 0.05 + 0.02, z: Math.sin(a) * r, sx: 0.004, sy: 0.008, sz: w * 0.42, ry: -a, ao: 1, glow: 0.55 }); }
  }
  for (let i = 0; i < 6; i++) {
    const a = i * 1.0472;
    // Blades at the corners, tall and short by turns.
    b.at(Math.cos(a) * 0.68, 0.02, Math.sin(a) * 0.68, -a, 1, () => blade(b, i % 2 ? 0.5 : 0.68, 0.15, 0.13, 0.9));
    if (!walls) continue;
    // Curtain walls that lean inward, broken by slits and glyphs.
    const m = a + 0.5236;
    b.at(Math.cos(m) * 0.6, 0.02, Math.sin(m) * 0.6, -m, 1, () => {
      b.put("box", mix(STONE, EDGE, 0.3), { sx: 0.09, sy: 0.24, sz: 0.6, rz: 0.12, ao: 0.5 }); b.put("box", EDGE, { x: -0.03, y: 0.235, sx: 0.12, sy: 0.02, sz: 0.62, rz: 0.12, ao: 1 });
      const n = b.level ? 13 : 4;
      for (let k = 0; k < n; k++) {
        const z = ((k + 0.5) / n - 0.5) * 0.54, tall = 0.03 + ((k * 7 + i * 3) % 5) * 0.022;
        b.put("slab", LIGHT, { x: 0.031, y: 0.11 + ((k * 5 + i) % 3) * 0.02, z, sx: 0.006, sy: tall, sz: 0.008, rz: 0.12, ao: 1, glow: 0.8 });
        if (b.level > 1 && k % 3 === 0) b.put("ring", LIGHT, { x: 0.036, y: 0.055, z, s: 0.028, rz: 1.45, ao: 1, glow: 0.6 });
      }
    });
  }
  // The core: two slabs that never quite touch, light standing between them.
  for (const s of [-1, 1]) {
    b.put("taper", STONE, { x: s * 0.088, y: 0.1, sx: 0.15, sy: 0.92, sz: 0.26, rz: s * 0.035, ao: 0.6 });
    b.put("crystal", mix(STONE, EDGE, 0.5), { x: s * 0.056, y: 0.98, sx: 0.1, sy: 0.2, sz: 0.17, rz: s * 0.05, ao: 1 });
    if (b.level) for (let k = 0; k < 9; k++) b.put("slab", LIGHT, { x: s * (0.088 + 0.07 - k * 0.0035), y: 0.2 + k * 0.08, z: ((k * 5) % 7 - 3) * 0.018, sx: 0.012, sy: 0.034, sz: 0.01, ao: 1, glow: 0.75 });
  }
  b.put("box", 0xc8fff4, { y: 0.12, sx: 0.022, sy: 0.96, sz: 0.13, ao: 1, glow: 1.7 });
  // Rings and splinters hang around it with nothing holding them up.
  for (const [y, s, tilt] of [[0.52, 0.62, 0.16], [0.72, 0.5, -0.2], [0.9, 0.36, 0.1]]) { b.put("ring", EDGE, { y, sx: s, sy: s * 0.5, sz: s, rz: tilt, rx: tilt * 0.6, ao: 1 }); if (b.level) b.put("ring", LIGHT, { y: y + 0.004, sx: s * 1.012, sy: s * 0.09, sz: s * 1.012, rz: tilt, rx: tilt * 0.6, ao: 1, glow: 0.8 }); }
  for (let k = 0; k < (b.level ? 14 : 5); k++) { const a = k * 2.4, r = 0.24 + ((k * 7) % 5) * 0.045; b.put("crystal", k % 4 ? STONE : LIGHT, { x: Math.cos(a) * r, y: 0.42 + ((k * 11) % 13) * 0.052, z: Math.sin(a) * r, sx: 0.03, sy: 0.075 + (k % 3) * 0.02, sz: 0.022, rz: 0.3 * Math.sin(k * 3), ao: 1, glow: k % 4 ? 0 : 1.1 }); }
  if (colors !== null) for (const s of [-1, 1]) { b.put("cyl", 0x8c8f96, { x: s * 0.36, y: 0.04, z: 0.36, sx: 0.012, sy: 0.5, sz: 0.012 }); b.put("box", colors, { x: s * 0.36 + 0.075, y: 0.42, z: 0.36, sx: 0.14, sy: 0.09, sz: 0.006, sway: 1, ao: 1 }); }
}

/** Taller than a man, thin where a man is wide, and lit from inside. */
export function sentinel(b: Builder, x: number, z: number) {
  b.actor(x, z, 1);
  b.style = 1;
  b.at(x, 0, z, 0, 1.25, () => {
    for (const s of [-1, 1]) {
      b.bone(STONE, [0, 0.17, s * 0.026], [0.012, 0.085, s * 0.034], 0.017); b.bone(EDGE, [0.012, 0.09, s * 0.034], [-0.006, 0, s * 0.036], 0.012, {}, "taper");
      b.put("crystal", mix(STONE, EDGE, 0.5), { x: 0, y: 0.285, z: s * 0.074, sx: 0.055, sy: 0.07, sz: 0.04, rx: s * 0.5, ao: 1 });
      b.bone(STONE, [0, 0.3, s * 0.07], [0.03, 0.2, s * 0.088], 0.013); b.bone(EDGE, [0.03, 0.205, s * 0.088], [0.075, 0.15, s * 0.07], 0.01);
    }
    b.put("torso", STONE, { y: 0.16, sx: 0.075, sy: 0.165, sz: 0.115, ao: 0.8 }); b.put("slab", LIGHT, { x: 0.036, y: 0.225, sx: 0.006, sy: 0.075, sz: 0.012, ao: 1, glow: 1.4 });
    b.put("crystal", mix(STONE, EDGE, 0.35), { y: 0.33, sx: 0.055, sy: 0.11, sz: 0.05, ao: 1 }); b.put("slab", LIGHT, { x: 0.026, y: 0.375, sx: 0.006, sy: 0.007, sz: 0.034, ao: 1, glow: 1.8 });
    b.put("cyl", EDGE, { x: 0.075, z: 0.07, sx: 0.011, sy: 0.4, sz: 0.011, ao: 1 }); b.put("crystal", LIGHT, { x: 0.075, y: 0.39, z: 0.07, sx: 0.028, sy: 0.12, sz: 0.012, ao: 1, glow: 1.3 });
  });
}
