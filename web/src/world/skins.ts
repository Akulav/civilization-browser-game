// What things are made of. Every piece a Builder puts down gets one of fifteen photographed materials
// (CC0, see CREDITS.md), chosen from its shape, size and colour; its own colour then tints it.
import type { Shape } from "./shapes.ts";

export const SKINS = ["ashlar", "rubble", "plaster", "planks", "tile", "slate", "thatch", "metal", "brick", "carved", "linen", "bark", "leather", "crag", "concrete"] as const;
export type Skin = (typeof SKINS)[number] | "none";
/** Number in the vertex data: 0 is bare paint, the rest count from 1. */
export const SKIN = Object.fromEntries([["none", 0], ...SKINS.map((n, i) => [n, i + 1])]) as Record<Skin, number>;
/** For each material: how wide one picture lies in the world, how deep its relief is, how rough it is, how much of a metal. */
export const LOOK: Record<(typeof SKINS)[number], [size: number, depth: number, rough: number, metal: number]> = {
  ashlar: [0.36, 1.0, 0.86, 0], rubble: [0.34, 1.1, 0.9, 0], plaster: [0.55, 0.7, 0.93, 0], planks: [0.2, 0.9, 0.8, 0], tile: [0.3, 1.2, 0.72, 0],
  slate: [0.28, 1.1, 0.62, 0], thatch: [0.26, 1.3, 1, 0], metal: [0.3, 0.4, 0.38, 0.85], brick: [0.26, 1.0, 0.88, 0], carved: [0.5, 0.55, 0.84, 0],
  linen: [0.07, 0.6, 0.95, 0], bark: [0.2, 1.5, 1, 0], leather: [0.08, 0.7, 0.58, 0], crag: [0.5, 1.2, 0.92, 0], concrete: [0.6, 0.6, 0.9, 0],
};
/** Sizes on soldiers and beasts are doll sized, so their cloth and iron are woven finer. */
export const GREEN = new Set<Shape>(["leaves", "skirt", "frond", "grass", "reeds", "crop", "blob", "crystal"]);
const ROOF = new Set<Shape>(["roof", "hip", "spire", "gable"]), CLOTH = new Set<Shape>(["sail", "jib"]), HULL = new Set<Shape>(["hull", "bulwark", "deck", "streak"]), STEEL = new Set<Shape>(["steelhull", "steelrail", "boot", "steeldeck"]);
const ROUND = new Set<Shape>(["cyl", "taper", "flare", "cone", "spire", "limb", "trunk", "torso", "dome", "ball"]);
export const isRound = (s: Shape) => ROUND.has(s);

const memo = new Map<number, number>();
/** Judges a colour: 0 paint, 1 wood, 2 stone, 3 near white, 4 metal, 5 brick red, 6 straw, 7 plant, 8 grey roof, 9 warm roof. The first digit is for walls and things, the second for roofs. */
function judge(c: number): number {
  let r = memo.get(c); if (r !== undefined) return r;
  const R = (c >> 16) / 255, G = ((c >> 8) & 255) / 255, B = (c & 255) / 255, v = Math.max(R, G, B), d = v - Math.min(R, G, B), s = v ? d / v : 0;
  let h = 0; if (d) h = v === R ? ((G - B) / d + 6) % 6 : v === G ? (B - R) / d + 2 : (R - G) / d + 4; h *= 60;
  const thing = h > 65 && h < 170 && s > 0.25 ? 7 : h > 36 && h < 54 && s > 0.6 && v > 0.78 ? 4 : s < 0.24 && v < 0.42 ? 4 : h > 180 && h < 260 && s < 0.28 && v < 0.8 ? 4
    : h > 14 && h < 46 && s > 0.36 && v < 0.8 ? 1 : (h < 14 || h > 350) && s > 0.42 && s < 0.82 && v < 0.78 ? 5 : s < 0.2 && v > 0.86 ? 3 : s < 0.4 && v > 0.28 ? 2 : 0;
  const roof = h > 34 && h < 62 && s > 0.3 && v > 0.5 ? 6 : s < 0.26 ? 8 : 9;
  memo.set(c, (r = thing * 10 + roof)); return r;
}
/** Which material a piece is made of. `mid` is its middle size in the world; `doll` is for figures and animals. */
export function skinOf(shape: Shape, color: number, mid: number, sway: number, glow: number, doll: boolean): number {
  if (glow > 0.3 || GREEN.has(shape)) return 0;
  if (CLOTH.has(shape) || (sway > 0 && !doll)) return SKIN.linen;
  if (HULL.has(shape)) return SKIN.planks; if (STEEL.has(shape)) return SKIN.metal; if (shape === "trunk") return SKIN.bark;
  if (shape === "rock" || shape === "rock2" || shape === "mount") return mid > 0.12 ? SKIN.crag : SKIN.carved;
  const j = judge(color), k = Math.floor(j / 10);
  if (doll) return k === 4 ? SKIN.metal : k === 1 ? (shape === "box" || shape === "slab" ? SKIN.planks : SKIN.leather) : 0;
  if (ROOF.has(shape)) { const f = j % 10; return f === 6 ? SKIN.thatch : f === 8 ? SKIN.slate : SKIN.tile; }
  switch (k) {
    case 1: return SKIN.planks;
    case 2: return mid > 0.13 ? SKIN.ashlar : SKIN.carved;
    case 3: return mid > 0.05 ? SKIN.plaster : SKIN.carved;
    case 4: return SKIN.metal;
    case 5: return mid > 0.05 ? SKIN.brick : SKIN.planks;
    default: return 0;
  }
}
