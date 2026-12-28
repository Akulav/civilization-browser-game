// Bits of masonry shared by houses, cities and forts.
import { type Builder, mix } from "./kit.ts";

/** Doors and windows on all four sides of a block. */
export function facade(b: Builder, w: number, h: number, d: number, trim: number, pane: number, lit: number, door = true, y0 = 0) {
  if (!b.level) return;
  const rows = Math.max(1, Math.floor((h - 0.03) / 0.075));
  for (const [ax, span, off] of [[0, w, d / 2], [0, w, -d / 2], [1, d, w / 2], [1, d, -w / 2]]) {
    const n = Math.max(1, Math.floor(span / 0.066));
    for (let r = 0; r < rows; r++) for (let k = 0; k < n; k++) {
      const u = ((k + 0.5) / n - 0.5) * span * 0.94, y = y0 + 0.045 + r * 0.075, front = !ax && off > 0;
      if (y + 0.045 > y0 + h) continue;
      if (door && front && !r && k === n >> 1) {
        b.put("box", trim, { x: u, y: y0, z: off, sx: 0.05, sy: 0.082, sz: 0.012 }); b.put("slab", 0x3f2a1c, { x: u, y: y0, z: off + 0.004, sx: 0.036, sy: 0.072, sz: 0.01 }); b.put("box", 0x9a9186, { x: u, y: y0 - 0.004, z: off + 0.014, sx: 0.06, sy: 0.012, sz: 0.026 });
        continue;
      }
      const glow = (r * 7 + k * 3 + (off > 0 ? 1 : 0) + ax * 2) % 5 < 2, p = (e: number) => (ax ? { x: off + Math.sign(off) * e, z: u } : { x: u, z: off + Math.sign(off) * e }), q = (a: number, t: number) => (ax ? { sx: t, sz: a } : { sx: a, sz: t });
      b.put("slab", trim, { ...p(0), y, sy: 0.046, ...q(0.034, 0.011) });
      b.put("slab", glow ? lit : pane, { ...p(0.003), y: y + 0.005, sy: 0.036, ...q(0.024, 0.009), glow: glow ? 0.9 : 0, ao: 1 });
      if (b.level > 1) { b.put("slab", trim, { ...p(0.005), y: y + 0.005, sy: 0.036, ...q(0.003, 0.009) }); b.put("box", trim, { ...p(0.006), y: y - 0.006, sy: 0.008, ...q(0.044, 0.018) }); }
    }
  }
}
export function chimney(b: Builder, x: number, y: number, z: number, h: number, c: number) {
  if (!b.level) return;
  b.put("box", c, { x, y, z, sx: 0.034, sy: h, sz: 0.034 }); b.put("box", mix(c, 0x000000, 0.2), { x, y: y + h - 0.012, z, sx: 0.044, sy: 0.012, sz: 0.044 });
}
/** A round tower with battlements. */
export function tower(b: Builder, x: number, y: number, z: number, r: number, h: number, stone: number, cap: number | null) {
  b.put("cyl", stone, { x, y, z, sx: r * 2, sy: h, sz: r * 2, ao: 0.6 });
  if (b.level) {
    b.put("taper", mix(stone, 0x4a4238, 0.25), { x, y, z, sx: r * 2.5, sy: h * 0.22, sz: r * 2.5 });
    b.put("flare", stone, { x, y: y + h - 0.02, z, sx: r * 2.5, sy: 0.04, sz: r * 2.5 });
    const n = 9; for (let k = 0; k < n; k++) { const a = (k / n) * 6.283; b.put("box", mix(stone, 0xffffff, 0.08), { x: x + Math.cos(a) * r * 1.12, y: y + h + 0.015, z: z + Math.sin(a) * r * 1.12, sx: r * 0.26, sy: 0.034, sz: r * 0.44, ry: -a }); }
    for (let k = 0; k < 4; k++) { const a = k * 1.571 + 0.5; b.put("slab", 0x1f1a18, { x: x + Math.cos(a) * r * 0.985, y: y + h * (0.5 + 0.12 * (k % 2)), z: z + Math.sin(a) * r * 0.985, sx: 0.006, sy: 0.042, sz: 0.011, ry: -a, ao: 1 }); }
  }
  if (cap !== null) b.put("spire", cap, { x, y: y + h + 0.01, z, sx: r * 2.1, sy: r * 2.2, sz: r * 2.1 });
}

