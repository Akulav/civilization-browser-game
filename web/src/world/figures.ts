// Unit figurines: small regiments, ships, guns and machines, in the owner's colours.
// Chosen by class and era, so a new unit in the data gets a fitting model for free.
import { sentinel } from "./strange.ts";
import * as THREE from "three";
import type { Ruleset, UnitDef } from "../types";
import { Builder, type Level, mix, type Ring, lin } from "./kit.ts";
import { horse } from "./fauna.ts";
import { PART } from "./shade.ts";
import { LINES, sideOf } from "./shapes.ts";

const STEEL = 0xb9c2c8, WOOD = 0x7d5a3a, DARK = 0x2b2c30, LEATHER = 0x6b4a33;
type Weapon = "falx" | "axe" | "crossbow" | "sling" | "rocket" | "katana" | "sword" | "spear" | "bow" | "gun" | "staff" | "none" | "tool" | "banner";
interface Man { weapon: Weapon; shield?: boolean; helm?: number; cloak?: boolean; hat?: boolean; hood?: boolean; /** Carries the colours. */ flag?: boolean;
  /** Dress that belongs to one people. */
  kit?: "legion" | "samurai" | "janissary" | "hussar" | "dacian" | "scale" | "felt" | "hoplite" | "berserk" | "han" | "inca" | "winged" | "guard" }

const RIGHT: [number, number, number] = [0.05, 0.172, 0.08];
/** A person: smooth limbs hung from real joints, a face, and dress that reads at a glance.
 *  On foot each one is an actor of their own; a rider or passenger belongs to whatever carries them. */
function man(b: Builder, x: number, z: number, yaw: number, color: number, m: Man, y = 0, legs = true) {
  const who = legs ? b.actor(x, z, 1) || ((x * 91 + z * 57) | 0) + 9 : b.body + 3, near = b.level > 0, up = y - (legs ? 0 : 0.145);
  if (m.weapon !== "none" && m.weapon !== "banner" && m.weapon !== "staff") b.style = { spear: 1, bow: 2, sling: 2, gun: 3, crossbow: 3, rocket: 3 }[m.weapon as string] ?? 0;
  const pick = <T,>(l: T[], k: number) => l[(who * k + 1) % l.length], hair = pick([0x2a1c14, 0x5a3a22, 0x8a6236, 0x1a1614, 0x6e3b1e], 3), skin = pick([0xe2b28c, 0xc98f66, 0xa8714a, 0xd9a47a, 0x8a5a3c], 7);
  const cloth = mix(color, 0x6a5440, 0.1), dark = mix(color, 0x101418, 0.42), linen = pick([0xe4d8bd, 0xcdb994, 0xbfa27c], 5), metal = !!m.helm && m.helm !== 0x5b6350, modern = m.helm === 0x5b6350, trews = modern ? mix(color, 0x4a4e3a, 0.6) : m.weapon === "gun" ? 0xe4ddcd : pick([0x5b4a3c, 0x6d5a45, 0x4c4a4a], 3), boot = 0x2e221b;
  b.at(x, up, z, yaw, 0.97 + ((Math.abs(who) * 5) % 7) * 0.012, () => {
    for (const s of [-1, 1]) {
      const zz = s * 0.025;
      if (legs) b.joint(s < 0 ? PART.legA : PART.legB, 0, 0.152, zz, () => {
        b.tube(trews, [[0, 0.166, zz, 0.031, 0.026], [0.003, 0.12, s * 0.027, 0.0245, 0.022], [0.005, 0.083, s * 0.027, 0.0185, 0.018]]);
        b.tube(metal ? 0x8d959b : boot, [[0.005, 0.092, s * 0.027, 0.0195, 0.0195], [-0.002, 0.058, s * 0.027, 0.0185, 0.0175], [-0.004, 0.022, s * 0.027, 0.0135, 0.0135, boot]], { flat: true });
        b.tube(boot, [[-0.016, 0.012, s * 0.027, 0.0125, 0.0125], [0.01, 0.014, s * 0.027, 0.014, 0.0145], [0.034, 0.008, s * 0.028, 0.0085, 0.012]]);
      });
      else {
        b.tube(trews, [[-0.004, 0.158, s * 0.03, 0.03, 0.027], [0.05, 0.142, s * 0.07, 0.024, 0.022], [0.062, 0.112, s * 0.08, 0.018, 0.018]]);
        b.tube(boot, [[0.062, 0.114, s * 0.081, 0.019, 0.019], [0.044, 0.07, s * 0.086, 0.0165, 0.0165], [0.036, 0.034, s * 0.087, 0.0135, 0.0135]]); b.tube(boot, [[0.024, 0.026, s * 0.087, 0.012, 0.012], [0.07, 0.03, s * 0.09, 0.009, 0.011]]);
      }
    }
    // Body: hips, waist, chest, shoulders in one skin; the tunic flares below the belt.
    b.tube(cloth, [[-0.002, 0.146, 0, 0.036, 0.045], [0, 0.172, 0, 0.034, 0.041], [0.004, 0.206, 0, 0.042, 0.05], [0.002, 0.238, 0, 0.034, 0.05], [0, 0.254, 0, 0.018, 0.022]]);
    b.tube(m.kit === "felt" ? 0x4a4038 : mix(cloth, dark, 0.25), [[0, 0.186, 0, 0.036, 0.0435], [0, 0.152, 0, 0.0415, 0.05], [0.001, legs ? 0.108 : 0.13, 0, 0.051, 0.061]], { flat: true, shape: (a, u) => 1 + 0.05 * u * Math.sin(a * 9 + who) });
    if (near) { b.put("cyl", 0x4d3423, { y: 0.172, sx: 0.079, sy: 0.013, sz: 0.093 }); b.put("box", 0xe0b955, { x: 0.038, y: 0.171, sx: 0.006, sy: 0.015, sz: 0.018, ao: 1 }); }
    if (metal && !m.kit) b.tube(mix(STEEL, color, 0.1), [[0.002, 0.178, 0, 0.04, 0.0465], [0.007, 0.208, 0, 0.047, 0.0545], [0.003, 0.238, 0, 0.038, 0.05]], { flat: true });
    // Packs, quivers and scabbards ride on the back and hip.
    if (near) {
      if (m.weapon === "sword" || m.weapon === "katana") b.bone(0x4a3526, [0.012, 0.172, -0.052], [-0.06, 0.09, -0.066], 0.0072, {}, "box");
      if (m.weapon === "bow") { b.bone(0x6a452c, [-0.046, 0.165, -0.022], [-0.058, 0.248, 0.026], 0.015, {}, "cyl"); for (let k = 0; k < 5; k++) b.bone(k % 2 ? 0xf5ecd8 : color, [-0.058, 0.242, 0.018 + k * 0.005], [-0.063 + (k % 2) * 0.01, 0.272, 0.027 + k * 0.006], 0.0032, {}, "cyl"); }
      if (m.weapon === "gun" || m.weapon === "tool") { b.put("box", 0x7a6240, { x: -0.054, y: 0.182, sx: 0.036, sy: 0.052, sz: 0.062 }); b.put("cyl", mix(linen, 0x6a5a44, 0.4), { x: -0.054, y: 0.246, z: -0.035, sx: 0.026, sy: 0.07, sz: 0.026, rx: 1.571 }); }
      b.bone(0x5a3d29, [0.036, 0.178, -0.042], [0.026, 0.243, 0.034], 0.0052, {}, "box");
    }
    const sleeve = metal || m.kit === "legion" ? linen : cloth;
    b.joint(PART.armL, 0, 0.236, -0.056, () => {
      b.tube(sleeve, [[-0.002, 0.238, -0.052, 0.021, 0.021], [-0.005, 0.2, -0.071, 0.0165, 0.016], [0.004, 0.178, -0.076, 0.0135, 0.013]]); b.tube(skin, [[0.002, 0.18, -0.076, 0.0115, 0.0115], [0.026, 0.168, -0.073, 0.0105, 0.0105], [0.047, 0.164, -0.068, 0.0085, 0.0085]]); b.put("ball", skin, { x: 0.054, y: 0.152, z: -0.066, s: 0.023 });
      if (metal) b.put("ball", STEEL, { x: -0.002, y: 0.222, z: -0.058, sx: 0.046, sy: 0.034, sz: 0.044 });
      if (m.shield) {
        b.at(0.05, 0.168, -0.093, 0, 1, () => {
          b.put("cyl", 0x6b4a30, { y: 0, z: 0.006, sx: 0.142, sy: 0.01, sz: 0.142, rx: 1.571, ao: 1 }); b.put("ring", 0xc9a24a, { sx: 0.146, sy: 0.05, sz: 0.146, rx: 1.571, ao: 1 });
          for (let k = 0; k < (near ? 8 : 2); k++) { const a = (k / (near ? 8 : 2)) * Math.PI * 2; if (near && k % 2) b.bone(mix(color, 0xffffff, 0.8), [Math.cos(a) * 0.014, Math.sin(a) * 0.014, -0.004], [Math.cos(a) * 0.056, Math.sin(a) * 0.056, -0.004], 0.0085, { sz: 0.004, ao: 1 }, "box"); }
          b.put("cyl", color, { z: 0.004, sx: 0.126, sy: 0.009, sz: 0.126, rx: 1.571, ao: 1 }); b.put("ball", STEEL, { y: -0.018, z: -0.006, s: 0.036, ao: 1 });
        });
      }
    });
    b.joint(PART.head, 0, 0.25, 0, () => {
      b.tube(skin, [[0, 0.246, 0, 0.0165, 0.0165], [0.004, 0.266, 0, 0.0165, 0.0165]]);
      b.tube(skin, [[0.01, 0.268, 0, 0.018, 0.0165], [0.0075, 0.285, 0, 0.028, 0.0245], [0.003, 0.308, 0, 0.0305, 0.0265], [0, 0.323, 0, 0.022, 0.021]]);
      if (near) {
        b.tube(skin, [[0.034, 0.3, 0, 0.003, 0.003], [0.0385, 0.291, 0, 0.0052, 0.0052]]);
        for (const s of [-1, 1]) { b.put("ball", 0xf6f2ea, { x: 0.0305, y: 0.2955, z: s * 0.0115, sx: 0.006, sy: 0.007, sz: 0.0088, ao: 1 }); b.put("ball", 0x1b1411, { x: 0.0328, y: 0.2965, z: s * 0.0113, sx: 0.0045, sy: 0.0056, sz: 0.0052, ao: 1 }); b.put("slab", hair, { x: 0.0318, y: 0.3045, z: s * 0.0118, sx: 0.004, sy: 0.003, sz: 0.012, rx: s * 0.12, ao: 1 }); b.put("ball", skin, { x: 0.002, y: 0.29, z: s * 0.0275, sx: 0.011, sy: 0.016, sz: 0.007 }); }
        b.put("slab", mix(skin, 0x7a2f26, 0.5), { x: 0.0335, y: 0.2795, sx: 0.003, sy: 0.0025, sz: 0.012, ao: 1 });
        if (Math.abs(who) % 3 !== 1 || m.kit === "dacian") b.tube(hair, [[0.021, 0.284, 0, 0.012, 0.0215], [0.023, 0.27, 0, 0.0125, 0.0165], [0.02, m.kit === "dacian" ? 0.25 : 0.262, 0, 0.006, 0.008]]);
      }
      // Under a helmet or a hood only the nape shows.
      if (m.helm || m.hood || (m.kit && m.kit !== "inca" && m.kit !== "legion")) b.tube(hair, [[-0.013, 0.274, 0, 0.014, 0.021], [-0.0105, 0.292, 0, 0.02, 0.0235]]);
      else b.tube(hair, [[-0.015, 0.276, 0, 0.015, 0.0225], [-0.011, 0.302, 0, 0.0265, 0.0285], [-0.004, 0.322, 0, 0.0265, 0.0265]]);
      // Headgear is drawn in the old, larger head frame.
      b.at(0.001, 0.2635, 0, 0, 0.79, () => {
        const hy = 0;
        if (m.helm) {
          b.put("dome", m.helm, { y: hy + 0.042, sx: 0.092, sy: 0.06, sz: 0.09, ao: 0.9 }); b.put("cyl", mix(m.helm, 0x000000, 0.2), { y: hy + 0.039, sx: metal ? 0.098 : 0.116, sy: 0.008, sz: metal ? 0.096 : 0.112 });
          if (metal) { b.put("slab", m.helm, { x: 0.046, y: hy + 0.014, sx: 0.006, sy: 0.034, sz: 0.008 }); for (const s of [-1, 1]) b.put("box", m.helm, { x: 0.012, y: hy + 0.002, z: s * 0.041, sx: 0.034, sy: 0.042, sz: 0.006 }); if (!m.kit) b.tube(color, [[0.044, 0.094, 0, 0.012, 0.007], [0.012, 0.12, 0, 0.022, 0.009], [-0.03, 0.11, 0, 0.021, 0.009], [-0.058, 0.06, 0, 0.014, 0.007]], { sway: 0.15, mottle: 0.4 }); }
        }
        if (m.hat) { b.put("cyl", DARK, { y: hy + 0.05, sx: 0.132, sy: 0.007, sz: 0.122 }); b.put("flare", DARK, { y: hy + 0.052, sx: 0.084, sy: 0.056, sz: 0.082 }); b.put("cyl", color, { y: hy + 0.055, sx: 0.081, sy: 0.015, sz: 0.079 }); b.bone(0xf6f0e2, [-0.01, hy + 0.07, 0.036], [-0.034, hy + 0.13, 0.042], 0.008); }
        if (m.kit === "hoplite") { b.tube(0xc79a4c, [[-0.004, 0.0, 0, 0.044, 0.044], [-0.002, 0.045, 0, 0.0475, 0.0465], [-0.004, 0.085, 0, 0.034, 0.034], [-0.006, 0.1, 0, 0.01, 0.01]], { shape: (a, u) => (Math.cos(a) > 0.82 && u < 0.5 ? 0.66 : 1) }); for (const s of [-1, 1]) b.put("box", 0xc79a4c, { x: 0.036, y: -0.012, z: s * 0.022, sx: 0.022, sy: 0.05, sz: 0.012 }); for (let k = 0; k < 9; k++) { const a = -0.9 + k * 0.32; b.put("box", k % 3 === 1 ? 0xf6f0e2 : color, { x: Math.sin(-a) * 0.07 - 0.008, y: 0.06 + Math.cos(a) * 0.066, sx: 0.026, sy: 0.038, sz: 0.014, rz: a, sway: 0.1 }); } }
        if (m.kit === "berserk") { b.tube(0x4a3626, [[-0.008, -0.03, 0, 0.05, 0.056], [-0.008, 0.03, 0, 0.051, 0.052], [-0.004, 0.08, 0, 0.041, 0.041], [0.03, 0.09, 0, 0.024, 0.025], [0.066, 0.068, 0, 0.012, 0.014]], { mottle: 0.4, shape: (a, u) => (Math.cos(a) > 0.45 && u < 0.45 ? 0.7 : 1) }); for (const s of [-1, 1]) b.put("ball", 0x3a2a1e, { x: -0.012, y: 0.098, z: s * 0.032, sx: 0.014, sy: 0.028, sz: 0.024 }); b.put("ball", 0x17120e, { x: 0.074, y: 0.066, sx: 0.014, sy: 0.012, sz: 0.016 }); }
        if (m.kit === "han") { b.put("dome", 0x5b6066, { y: 0.034, sx: 0.094, sy: 0.066, sz: 0.092 }); b.put("spire", 0xb23a28, { y: 0.094, sx: 0.026, sy: 0.06, sz: 0.026, sway: 0.3 }); b.tube(0x5b6066, [[-0.012, -0.022, 0, 0.052, 0.058], [-0.008, 0.03, 0, 0.0475, 0.048]], { flat: true, shape: (a) => (Math.cos(a) > 0.35 ? 0.62 : 1) }); }
        if (m.kit === "inca") { b.tube(color, [[0, 0.044, 0, 0.045, 0.044], [0, 0.066, 0, 0.044, 0.043]], { flat: true }); b.tube(0x2a1a12, [[0, 0.06, 0, 0.041, 0.04], [0, 0.08, 0, 0.026, 0.026]]); b.put("cyl", 0xf0c65a, { x: 0.047, y: 0.055, sx: 0.024, sy: 0.005, sz: 0.024, rz: 1.571 }); for (const [z, h, c] of [[-0.012, 0.075, 0xc8402c], [0, 0.095, 0xf4c640], [0.012, 0.075, 0x2f8f5a]] as const) b.bone(c, [0.034, 0.07, z], [0.02, 0.07 + h, z * 2.2], 0.011, { sz: 0.004, sway: 0.3 }, "crystal"); for (const s of [-1, 1]) b.put("cyl", 0xf0c65a, { x: 0.004, y: 0.004, z: s * 0.042, sx: 0.018, sy: 0.005, sz: 0.018, rx: 1.571 }); }
        if (m.kit === "winged") b.tube(STEEL, [[-0.05, 0.0, 0, 0.012, 0.036], [-0.036, 0.034, 0, 0.018, 0.042]], { flat: true });
        if (m.kit === "guard") { b.tube(0x241c18, [[0, 0.03, 0, 0.044, 0.044], [0.002, 0.08, 0, 0.049, 0.048], [0.0, 0.135, 0, 0.044, 0.044], [0, 0.155, 0, 0.026, 0.026]], { mottle: 0.5 }); b.put("slab", 0xe2b64a, { x: 0.047, y: 0.062, sx: 0.005, sy: 0.044, sz: 0.042, ao: 1 }); b.bone(0xd23b33, [0, 0.13, -0.044], [0, 0.205, -0.05], 0.014, {}, "taper"); b.tube(0xf6f0e2, [[0.03, 0.12, 0.034, 0.003, 0.003], [0.05, 0.085, 0, 0.003, 0.003], [0.04, 0.07, -0.034, 0.003, 0.003]]); }
        if (m.hood) { b.tube(dark, [[-0.006, -0.018, 0, 0.044, 0.05], [-0.011, 0.028, 0, 0.0475, 0.049], [-0.014, 0.066, 0, 0.044, 0.042], [-0.036, 0.098, 0, 0.02, 0.018], [-0.066, 0.09, 0, 0.006, 0.006]], { shape: (a, u) => (Math.cos(a) < -0.45 && u < 0.62 ? 0.72 : 1) }); }
        if (m.kit === "legion") for (let k = 0; k < 11; k++) { const a = k * 0.25 - 1.25; b.put("ball", color, { x: -0.004, y: hy + 0.055 + Math.cos(a) * 0.056, z: Math.sin(a) * 0.056, sx: 0.02, sy: 0.04, sz: 0.016, rx: a }); }
        if (m.kit === "samurai") { b.put("dome", 0x26242a, { y: hy + 0.034, sx: 0.096, sy: 0.066, sz: 0.094 }); b.put("flare", 0x26242a, { x: -0.012, y: hy + 0.004, sx: 0.122, sy: 0.038, sz: 0.126 }); for (const s of [-1, 1]) b.tube(0xf0cc5c, [[0.048, 0.058, s * 0.006, 0.006, 0.006], [0.054, 0.092, s * 0.03, 0.006, 0.006], [0.056, 0.13, s * 0.038, 0.002, 0.002]]); b.put("ball", 0x7a2a22, { x: 0.022, y: hy + 0.0, sx: 0.036, sy: 0.034, sz: 0.052 }); }
        if (m.kit === "janissary") { b.tube(0xf7f1e4, [[0, 0.046, 0, 0.039, 0.038], [0, 0.09, 0, 0.038, 0.036], [-0.006, 0.138, 0, 0.036, 0.034], [-0.046, 0.13, 0, 0.012, 0.034], [-0.066, 0.06, 0, 0.008, 0.032]], { side: [0, 0, 1] }); b.put("cyl", 0xe8c258, { y: hy + 0.044, sx: 0.084, sy: 0.02, sz: 0.082 }); b.bone(hair, [0.036, hy + 0.02, -0.02], [0.036, hy + 0.02, 0.02], 0.006); }
        if (m.kit === "hussar") { b.put("cyl", 0x3a2a20, { y: hy + 0.046, sx: 0.09, sy: 0.062, sz: 0.088 }); b.tube(0xf6f0e2, [[0.012, 0.1, 0.03, 0.006, 0.006], [0.0, 0.15, 0.032, 0.01, 0.01], [-0.02, 0.18, 0.03, 0.004, 0.004]], { sway: 0.3 }); }
        if (m.kit === "dacian") b.tube(mix(color, 0xc9b48f, 0.35), [[0, 0.036, 0, 0.045, 0.0445], [0.0, 0.07, 0, 0.042, 0.041], [0.012, 0.102, 0, 0.026, 0.026], [0.042, 0.108, 0, 0.014, 0.014], [0.056, 0.092, 0, 0.007, 0.007]]);
        if (m.kit === "felt") b.tube(0x4a4038, [[-0.006, -0.02, 0, 0.046, 0.052], [-0.01, 0.03, 0, 0.05, 0.051], [-0.012, 0.075, 0, 0.036, 0.036]], { shape: (a, u) => (Math.cos(a) < -0.45 && u < 0.66 ? 0.72 : 1) });
      });
    });
    // Armour of one people or another, drawn to the old torso's measure.
    if (m.kit) b.at(0, 0.139, 0, 0, 0.84, () => {
      const o = 0;
      if (m.kit === "legion") for (let k = 0; k < 5; k++) b.put("cyl", mix(0xd3dade, 0x7a828a, (k % 2) * 0.4), { x: 0.002, y: o + 0.036 + k * 0.021, sx: 0.104 + k * 0.004, sy: 0.018, sz: 0.128 + k * 0.004, ao: 0.9 });
      if (m.kit === "samurai") { for (let k = 0; k < 6; k++) b.put("cyl", k % 2 ? color : 0x26242a, { y: o - 0.02 + k * 0.024, sx: 0.13 - k * 0.004, sy: 0.02, sz: 0.15 - k * 0.004, ao: 0.9 }); for (const s of [-1, 1]) for (let k = 0; k < 4; k++) b.put("box", k % 2 ? 0x26242a : color, { y: o + 0.05 + k * 0.02, z: s * (0.104 - k * 0.007), sx: 0.074, sy: 0.018, sz: 0.013, rx: s * -0.3 }); }
      if (m.kit === "janissary") b.tube(color, [[0, 0.02, 0, 0.05, 0.058], [0, -0.05, 0, 0.06, 0.07], [0, -0.115, 0, 0.066, 0.078]], { flat: true, shape: (a, u) => 1 + 0.06 * u * Math.sin(a * 8) });
      if (m.kit === "hussar") { if (near) for (let k = 0; k < 5; k++) b.put("slab", 0xf0d080, { x: 0.05, y: o + 0.036 + k * 0.018, sx: 0.006, sy: 0.006, sz: 0.066, ao: 1 }); b.tube(mix(color, 0x101418, 0.25), [[-0.034, 0.13, -0.05, 0.02, 0.034], [-0.05, 0.07, -0.056, 0.022, 0.04], [-0.056, 0.0, -0.058, 0.016, 0.036]], { sway: 0.3 }); }
      if (m.kit === "dacian") b.tube(0x9a8058, [[-0.03, 0.128, 0, 0.022, 0.052], [-0.052, 0.06, 0, 0.018, 0.064], [-0.066, -0.06, 0, 0.012, 0.074]], { flat: true, sway: 0.35, mottle: 0.3 });
      if (m.kit === "scale" && near) for (let k = 0; k < 7; k++) for (let q = 0; q < 14; q++) { const a = ((q + (k % 2) * 0.5) / 14) * Math.PI * 2; b.put("ball", mix(0xc9a55c, STEEL, (k + q) % 2), { x: Math.cos(a) * (0.047 + k * 0.001), y: o + 0.014 + k * 0.016, z: Math.sin(a) * (0.058 + k * 0.001), sx: 0.02, sy: 0.02, sz: 0.02, ao: 1 }); }
      else if (m.kit === "scale") b.put("torso", 0xb7a06c, { y: 0.02, sx: 0.104, sy: 0.12, sz: 0.128 });
      if (m.kit === "felt") b.tube(0x4a4038, [[0, 0.13, 0, 0.03, 0.045], [0, 0.07, 0, 0.056, 0.07], [0, -0.03, 0, 0.062, 0.076], [0, -0.1, 0, 0.066, 0.08]], { flat: true });
    });
    if (m.kit === "hoplite") b.at(0, 0.139, 0, 0, 0.84, () => { b.tube(0xc79a4c, [[0.002, 0.03, 0, 0.049, 0.058], [0.008, 0.08, 0, 0.055, 0.064], [0.002, 0.12, 0, 0.045, 0.06]], { flat: true }); if (near) for (let k = 0; k < 14; k++) { const a = k * 0.449; b.put("box", k % 2 ? 0xf0e6d0 : 0xd8c8a4, { x: Math.cos(a) * 0.052, y: -0.018, z: Math.sin(a) * 0.063, sx: 0.006, sy: 0.05, sz: 0.022, ry: -a, ao: 1 }); } });
    if (m.kit === "berserk") b.tube(0x4a3626, [[-0.02, 0.262, 0, 0.03, 0.058], [-0.042, 0.215, 0, 0.018, 0.066], [-0.054, 0.14, 0, 0.012, 0.07], [-0.066, 0.075, 0, 0.007, 0.05]], { flat: true, sway: 0.4, mottle: 0.5 });
    if (m.kit === "han" && near) for (let k = 0; k < 6; k++) for (let q = 0; q < 12; q++) { const a = ((q + (k % 2) * 0.5) / 12) * 6.283; b.put("box", mix(0x4a4e54, k % 2 ? 0x8a2a20 : 0x6a7078, 0.5), { x: Math.cos(a) * 0.043, y: 0.142 + k * 0.0165, z: Math.sin(a) * 0.052, sx: 0.006, sy: 0.018, sz: 0.022, ry: -a, ao: 1 }); }
    if (m.kit === "inca") { b.tube(color, [[0.002, 0.244, 0, 0.034, 0.056], [0.003, 0.205, 0, 0.047, 0.057], [0.003, 0.17, 0, 0.046, 0.057], [0.002, 0.108, 0, 0.054, 0.065]], { flat: true }); if (near) for (let k = 0; k < 3; k++) for (let q = 0; q < 16; q++) { const a = q * 0.3927; b.put("slab", (q + k) % 2 ? 0xf4efe2 : 0x8a2a24, { x: Math.cos(a) * 0.0535, y: 0.12 + k * 0.012, z: Math.sin(a) * 0.0645, sx: 0.004, sy: 0.011, sz: 0.017, ry: -a, ao: 1 }); } }
    if (m.kit === "guard") { b.tube(0x24365e, [[0.002, 0.236, 0, 0.037, 0.052], [0.004, 0.205, 0, 0.046, 0.054], [0, 0.17, 0, 0.038, 0.047], [-0.016, 0.115, 0, 0.034, 0.05]], { flat: true }); b.bone(0xf6f0e2, [0.045, 0.24, -0.03], [0.045, 0.172, 0.03], 0.011, { sz: 0.004 }, "box"); b.bone(0xf6f0e2, [0.046, 0.24, 0.03], [0.046, 0.172, -0.03], 0.011, { sz: 0.004 }, "box"); for (const s of [-1, 1]) { b.put("cyl", 0xd23b33, { x: -0.002, y: 0.238, z: s * 0.058, sx: 0.04, sy: 0.009, sz: 0.03 }); if (near) for (let k = 0; k < 5; k++) b.put("cyl", 0xf0c65a, { x: Math.cos(k * 0.8 - 1.6) * 0.017, y: 0.222, z: s * 0.066, sx: 0.005, sy: 0.017, sz: 0.005 }); } }
    if (m.kit === "winged") { b.tube(0xc99a5a, [[-0.014, 0.255, 0, 0.022, 0.05], [-0.04, 0.2, 0, 0.014, 0.062], [-0.058, 0.13, 0, 0.008, 0.06]], { flat: true, sway: 0.4, mottle: 0.4 }); for (const s of [-1, 1]) { const at = (u: number): [number, number, number] => [-0.055 - Math.sin(u * 2.2) * 0.035 + u * u * 0.1, 0.19 + u * 0.3, s * (0.035 + u * 0.028)]; const n = near ? 14 : 5; for (let k = 0; k < n; k++) { const u = k / (n - 1), p = at(u), q = at(Math.min(1, u + 1.02 / n)); b.bone(0x8a5a2a, p, q, 0.007, {}, "cyl"); const L = 0.075 - u * 0.022; b.bone(k % 2 ? 0xffffff : 0xe8e0d0, p, [p[0] - L * (0.9 - u * 0.3), p[1] + L * (0.25 + u * 0.75), p[2] + s * 0.008], near ? 0.022 : 0.05, { sz: 0.004, sway: 0.25, ao: 1 }, "crystal"); } } }
    if (m.cloak) b.tube(mix(dark, color, 0.35), [[-0.016, 0.252, 0, 0.018, 0.048], [-0.045, 0.21, 0, 0.012, 0.06], [-0.06, 0.13, 0, 0.0095, 0.069], [-0.076, 0.052, 0, 0.007, 0.078]], { flat: true, sway: 0.7, shape: (a) => 1 + 0.1 * Math.sin(a * 6) });
    if (m.cloak && near) b.put("ball", 0xe8c258, { x: 0.03, y: 0.236, z: 0.026, s: 0.013, ao: 1 });
    b.joint(legs ? PART.arm : PART.lance, 0, 0.236, 0.056, () => {
      b.tube(sleeve, [[-0.002, 0.238, 0.052, 0.021, 0.021], [-0.005, 0.203, 0.074, 0.0165, 0.016], [0.004, 0.183, 0.081, 0.0135, 0.013]]); b.tube(skin, [[0.002, 0.185, 0.081, 0.0115, 0.0115], [0.026, 0.176, 0.082, 0.0105, 0.0105], [0.044, 0.172, 0.08, 0.0085, 0.0085]]); b.put("ball", skin, { x: RIGHT[0], y: RIGHT[1] - 0.0115, z: RIGHT[2], s: 0.024 });
      if (metal) b.put("ball", STEEL, { x: -0.002, y: 0.222, z: 0.058, sx: 0.046, sy: 0.034, sz: 0.044 });
      const H = RIGHT, Z = H[2], rod = (c: number, a: number, l0: number, l1: number, r: number, shape: "cyl" | "box" | "taper" | "crystal" = "cyl", q = {}) => b.bone(c, [H[0] + Math.sin(a) * l0, H[1] + Math.cos(a) * l0, Z], [H[0] + Math.sin(a) * l1, H[1] + Math.cos(a) * l1, Z], r, q, shape), BLADE = 0xdfe7eb;
      switch (m.weapon) {
        case "falx": rod(WOOD, 0.35, -0.07, 0.11, 0.007); { let ax = H[0] + Math.sin(0.35) * 0.11, ay = H[1] + Math.cos(0.35) * 0.11; for (let k = 0; k < 6; k++) { const a = 0.3 + k * 0.34, nx = ax + Math.sin(a) * 0.036, ny = ay + Math.cos(a) * 0.036; b.bone(BLADE, [ax, ay, Z], [nx, ny, Z], 0.012 - k * 0.0014, { sz: 0.005, ao: 0.95 }, "box"); ax = nx; ay = ny; } } break;
        case "katana": rod(0x26242a, 0.55, -0.045, 0.02, 0.0065); rod(0xe8c258, 0.55, 0.02, 0.026, 0.014); rod(BLADE, 0.55, 0.026, 0.14, 0.0075, "box", { sz: 0.004, ao: 0.95 }); rod(0xffffff, 0.52, 0.138, 0.235, 0.0075, "crystal", { sz: 0.004, ao: 0.95 }); break;
        case "sword": rod(0x4a3526, 0.5, -0.026, 0.014, 0.0065); rod(0xe0b955, 0.5, 0.013, 0.02, 0.02, "box", { sz: 0.011 }); rod(BLADE, 0.5, 0.02, 0.172, 0.0092, "crystal", { sz: 0.005, ao: 1 }); b.put("ball", 0xe0b955, { x: H[0] - 0.016, y: H[1] - 0.034, z: Z, s: 0.015 }); break;
        case "spear": rod(WOOD, 0.1, -0.15, 0.27, 0.006); rod(BLADE, 0.1, 0.262, 0.345, 0.0145, "crystal", { sz: 0.008, ao: 1 }); rod(color, 0.1, 0.225, 0.262, 0.013, "taper"); break;
        case "bow": b.tube(0x7a5230, [[0.045, H[1] + 0.15, Z, 0.004, 0.004], [0.07, H[1] + 0.105, Z, 0.006, 0.006], [0.083, H[1] + 0.03, Z, 0.0065, 0.0065], [0.083, H[1] - 0.03, Z, 0.0065, 0.0065], [0.07, H[1] - 0.105, Z, 0.006, 0.006], [0.045, H[1] - 0.15, Z, 0.004, 0.004]]); b.bone(0xf3ead6, [0.046, H[1] + 0.149, Z], [0.03, H[1], Z], 0.0013, {}, "cyl"); b.bone(0xf3ead6, [0.046, H[1] - 0.149, Z], [0.03, H[1], Z], 0.0013, {}, "cyl"); b.bone(0xd8c49a, [0.03, H[1] + 0.003, Z], [0.15, H[1] + 0.006, Z], 0.0028, {}, "cyl"); b.bone(STEEL, [0.146, H[1] + 0.006, Z], [0.172, H[1] + 0.007, Z], 0.006, {}, "crystal"); break;
        case "gun": rod(0x5a3a24, 0.42, -0.085, -0.01, 0.017, "box", { sz: 0.013 }); rod(0x6b4830, 0.42, -0.02, 0.16, 0.0088, "box"); rod(0x2f3439, 0.42, 0.0, 0.235, 0.0052); if (!modern) rod(BLADE, 0.42, 0.235, 0.31, 0.0048, "crystal"); if (near) rod(0xc9a85c, 0.42, 0.1, 0.108, 0.0105); break;
        case "staff": rod(WOOD, 0.02, -0.16, 0.2, 0.0072); b.put("ring", 0xe8c258, { x: H[0] + 0.004, y: H[1] + 0.225, z: Z, s: 0.05, rx: 1.57 }); b.put("ball", 0xf3cc5c, { x: H[0] + 0.004, y: H[1] + 0.21, z: Z, s: 0.03, glow: 0.7 }); break;
        case "axe": rod(WOOD, 0.35, -0.08, 0.19, 0.0072); for (const s of [1, -0.55]) { const a = 0.35, x = H[0] + Math.sin(a) * 0.165, y = H[1] + Math.cos(a) * 0.165, c = Math.cos(a), q = Math.sin(a); for (let k = 0; k < 4; k++) { const w = 0.011 + k * 0.012; b.bone(k === 3 ? 0xf2f6f8 : BLADE, [x + c * s * (k * 0.013) - q * w, y - q * s * (k * 0.013) - c * w, Z], [x + c * s * (k * 0.013) + q * w, y - q * s * (k * 0.013) + c * w, Z], 0.015, { sz: 0.007 - k * 0.0014, ao: 1 }, "box"); } } break;
        case "crossbow": b.bone(0x5a3422, [H[0] - 0.07, H[1] - 0.012, Z], [H[0] + 0.13, H[1] + 0.02, Z], 0.015, { sz: 0.013 }, "box"); b.put("box", 0x7a4a2c, { x: H[0] + 0.035, y: H[1] + 0.012, z: Z, sx: 0.09, sy: 0.036, sz: 0.018, rz: 0.16 }); for (const s of [-1, 1]) b.tube(0x3a2a20, [[H[0] + 0.125, H[1] + 0.022, Z, 0.005, 0.005], [H[0] + 0.115, H[1] + 0.022, Z + s * 0.05, 0.0045, 0.0045], [H[0] + 0.08, H[1] + 0.02, Z + s * 0.09, 0.003, 0.003]]); for (const s of [-1, 1]) b.bone(0xf3ead6, [H[0] + 0.08, H[1] + 0.02, Z + s * 0.09], [H[0] + 0.02, H[1] + 0.012, Z], 0.0015, {}, "cyl"); b.bone(0xc9a85c, [H[0] + 0.02, H[1] + 0.04, Z], [H[0] - 0.035, H[1] + 0.085, Z], 0.006, {}, "cyl"); break;
        case "sling": for (const s of [-1, 1]) b.bone(0xc9b48a, [H[0], H[1], Z], [H[0] - 0.045 + s * 0.006, H[1] - 0.105, Z + s * 0.006], 0.0028, {}, "cyl"); b.put("ball", 0x6a4a32, { x: H[0] - 0.047, y: H[1] - 0.128, z: Z, sx: 0.036, sy: 0.026, sz: 0.026 }); b.put("ball", 0xb8b2a6, { x: H[0] - 0.047, y: H[1] - 0.119, z: Z, s: 0.02 }); if (near) { b.put("limb", 0x9a7a4c, { x: -0.02, y: 0.12, z: 0.056, sx: 0.045, sy: 0.055, sz: 0.036 }); } break;
        case "rocket": b.bone(0x4a5240, [H[0] - 0.13, H[1] + 0.075, Z - 0.008], [H[0] + 0.17, H[1] + 0.12, Z - 0.008], 0.017, {}, "cyl"); b.bone(0x7a5a3a, [H[0] + 0.17, H[1] + 0.12, Z - 0.008], [H[0] + 0.23, H[1] + 0.13, Z - 0.008], 0.02, {}, "crystal"); rod(DARK, 0.1, -0.02, 0.08, 0.008, "box"); break;
        case "tool": rod(WOOD, 0.4, -0.05, 0.15, 0.0068); rod(STEEL, 0.4, 0.135, 0.162, 0.036, "box", { sz: 0.024 }); break;
        case "banner": rod(WOOD, 0, -0.16, 0.4, 0.0075); rod(0xe8c258, 0, 0.4, 0.45, 0.012, "crystal"); colours(b, H[0] - 0.008, H[1] + 0.15, Z, 0.19, 0.15, near ? 12 : 4, [[mix(color, 0x000000, 0.12), 0, 0.16], [color, 0.16, 0.84], [mix(color, 0x000000, 0.12), 0.84, 1]], 1.2, 0.35); break;
      }
      if (m.kit === "felt") { b.put("limb", 0xb35a30, { x: 0.06, y: 0.14, z: Z, sx: 0.05, sy: 0.055, sz: 0.05 }); b.put("cone", 0xff8a2c, { x: 0.06, y: 0.19, z: Z, sx: 0.03, sy: 0.065, sz: 0.03, glow: 1.6, sway: 1, ao: 1 }); }
    });
    if (m.kit === "legion") b.joint(PART.armL, 0, 0.236, -0.056, () => { for (let k = 0; k < 9; k++) { const u = k / 8 - 0.5; b.put("box", k === 4 ? 0xf0c65a : color, { x: 0.084 - u * u * 0.09, y: 0.088, z: -0.082 + u * 0.112, sx: 0.011, sy: 0.17, sz: 0.0155, ry: u * 1.4, ao: 0.95 }); } b.put("ball", STEEL, { x: 0.09, y: 0.158, z: -0.082, s: 0.032 }); });
    if (m.flag) { b.put("cyl", WOOD, { x: -0.052, y: 0.13, sx: 0.013, sy: 0.5, sz: 0.013 }); b.put("ball", 0xf0c65a, { x: -0.052, y: 0.625, s: 0.028 }); colours(b, -0.06, 0.448, 0, 0.21, 0.138, near ? 12 : 4, [[color, 0, 0.39], [mix(color, 0xffffff, 0.8), 0.39, 0.61], [color, 0.61, 1]], 1.1); }
  });
}
/** Cloth on a pole: one unbroken skin with folds that deepen toward the free edge. `cut` notches a swallowtail. */
function colours(b: Builder, x: number, y: number, z: number, w: number, h: number, n: number, bands: [number, number, number][], sway: number, cut = 0) {
  for (const [c, from, to] of bands) {
    const q = lin(c), paint = [q.r, q.g, q.b];
    b.sheet(n, 4, (u, v) => {
      const k = Math.round(v * 4) % 4, up = k === 1 || k === 2 ? to : from, side = k < 2 ? 1 : -1, notch = 1 - cut * (1 - Math.abs(up - 0.5) * 2);
      return [x - u * w * notch, y + h * up - u * u * 0.012, z + Math.sin(u * 6.2) * 0.013 * u + side * 0.0016, paint, 0, u * sway];
    }, { loop: true, solid: true });
  }
}
function rider(b: Builder, x: number, z: number, color: number, m: Man, coat: number) {
  b.actor(x, z, 2);
  b.at(x, 0, z, 0, 0.98, () => {
    horse(b, coat, coat === 0xe9dfcf ? 0xf7f1e4 : 0x231611);
    b.tube(color, [[-0.075, 0.262, 0, 0.082, 0.084], [-0.01, 0.262, 0, 0.081, 0.083], [0.05, 0.262, 0, 0.082, 0.083]], { flat: true, shape: (a) => (Math.cos(a) < -0.55 ? 0.6 : 1) }); b.tube(0xe8c258, [[-0.082, 0.262, 0, 0.0825, 0.0845], [-0.075, 0.262, 0, 0.083, 0.085]], { flat: true, shape: (a) => (Math.cos(a) < -0.55 ? 0.6 : 1) });
    b.tube(LEATHER, [[-0.06, 0.348, 0, 0.014, 0.034], [-0.015, 0.338, 0, 0.012, 0.042], [0.036, 0.35, 0, 0.012, 0.024]]);
    if (b.level) for (const s of [-1, 1]) b.tube(LEATHER, [[0.045, 0.375, s * 0.04, 0.003, 0.003], [0.15, 0.375, s * 0.042, 0.003, 0.003], [0.28, 0.4, s * 0.026, 0.003, 0.003]]);
  });
  man(b, x - 0.012, z, 0, color, m, 0.345, false);
}
/** Something with wheels that turn. */
function wheel(b: Builder, x: number, z: number, r: number) {
  b.joint(PART.wheel, x, r, z, () => {
    if (!b.level) { b.put("cyl", WOOD, { x, y: r, z: z - 0.015, sx: r * 2, sy: 0.03, sz: r * 2, rx: 1.57, ao: 1 }); b.put("box", 0xd9c39a, { x, y: 0.02, z, sx: 0.02, sy: r * 1.8, sz: 0.036 }); return; }
    b.put("ring", WOOD, { x, y: r, z, sx: r * 2.05, sy: 0.12, sz: r * 2.05, rx: 1.57, ao: 0.9 }); b.put("ring", 0x55585c, { x, y: r, z, sx: r * 2.2, sy: 0.07, sz: r * 2.2, rx: 1.57, ao: 0.9 });
    for (let k = 0; k < 8; k++) { const a = k * 0.785; b.bone(mix(WOOD, 0xffffff, 0.1), [x, r, z], [x + Math.cos(a) * r * 0.88, r + Math.sin(a) * r * 0.88, z], 0.006, {}, "cyl"); }
    b.put("cyl", STEEL, { x, y: r, z: z - 0.02, sx: 0.034, sy: 0.04, sz: 0.034, rx: 1.57 });
  });
}
function cannon(b: Builder, color: number, len: number, steel: number, shield: boolean) {
  b.style = 3;
  for (const s of [-1, 1]) wheel(b, 0, s * 0.11, 0.1);
  b.put("cyl", 0x55585c, { y: 0.1, z: -0.11, sx: 0.018, sy: 0.22, sz: 0.018, rx: 1.571 });
  for (const s of [-1, 1]) b.bone(mix(color, WOOD, 0.4), [0.03, 0.11, s * 0.035], [-0.26, 0.022, s * 0.018], 0.017, {}, "box");
  b.joint(PART.barrel, 0, 0.14, 0, () => {
    const u = [Math.cos(0.22), Math.sin(0.22)], at = (t: number, r: number, c = steel): Ring => [-0.07 + u[0] * t, 0.125 + u[1] * t, 0, r, r, c];
    b.tube(steel, [at(-0.03, 0.02), at(0, 0.044), at(len * 0.35, 0.037), at(len * 0.9, 0.027), at(len * 0.97, 0.033), at(len, 0.03)], { flat: true, seg: b.level ? 20 : 8 });
    for (const t of [0.04, 0.4, 0.72]) b.tube(mix(steel, 0xe0b955, 0.6), [at(len * t, 0.046 - t * 0.014), at(len * t + 0.014, 0.046 - t * 0.014)], { flat: true, seg: b.level ? 20 : 8 });
    b.tube(0x101113, [at(len + 0.001, 0.02, 0x101113), at(len + 0.004, 0.019, 0x101113)], { flat: true });
  });
  if (shield) { b.put("box", color, { x: 0.045, y: 0.07, z: 0.08, sx: 0.014, sy: 0.18, sz: 0.09, rz: 0.12 }); b.put("box", color, { x: 0.045, y: 0.07, z: -0.08, sx: 0.014, sy: 0.18, sz: 0.09, rz: 0.12 }); b.put("box", mix(color, 0x000000, 0.2), { x: 0.045, y: 0.07, sx: 0.013, sy: 0.05, sz: 0.24, rz: 0.12 }); }
  if (b.level) for (let k = 0; k < 6; k++) b.put("ball", 0x2a2b2e, { x: -0.24 + (k % 3) * 0.036, y: k > 2 ? 0.026 : 0, z: -0.2 + (k > 2 ? 0.014 : 0), s: 0.036 });
}
function catapult(b: Builder, color: number) {
  b.style = 5;
  for (const x of [-0.15, 0.15]) for (const s of [-1, 1]) wheel(b, x, s * 0.13, 0.065);
  for (const s of [-1, 1]) { b.put("box", WOOD, { y: 0.075, z: s * 0.085, sx: 0.46, sy: 0.045, sz: 0.035 }); b.bone(mix(WOOD, 0xffffff, 0.12), [-0.06, 0.1, s * 0.085], [0.07, 0.33, s * 0.075], 0.017, {}, "box"); b.bone(mix(WOOD, 0xffffff, 0.12), [0.2, 0.1, s * 0.085], [0.07, 0.33, s * 0.075], 0.017, {}, "box"); }
  for (const x of [-0.2, -0.02, 0.2]) b.put("box", mix(WOOD, 0x000000, 0.15), { x, y: 0.08, sx: 0.035, sy: 0.035, sz: 0.2 });
  b.put("cyl", color, { x: 0.07, y: 0.33, z: -0.1, sx: 0.045, sy: 0.2, sz: 0.045, rx: 1.571, ao: 0.9 }); b.put("cyl", 0xd8c49a, { x: 0.05, y: 0.15, z: -0.09, sx: 0.06, sy: 0.18, sz: 0.06, rx: 1.571 });
  b.joint(PART.throw, 0.05, 0.15, 0, () => { b.bone(mix(WOOD, 0xffffff, 0.06), [0.05, 0.15, 0], [-0.29, 0.2, 0], 0.017, {}, "taper"); b.put("flare", LEATHER, { x: -0.3, y: 0.185, sx: 0.1, sy: 0.05, sz: 0.1 }); });
}
function tank(b: Builder, color: number) {
  const c = mix(color, 0x6b7050, 0.6);
  b.style = 3;
  for (const s of [-1, 1]) {
    b.tube(0x2f3032, [[-0.225, 0.062, s * 0.135, 0.045, 0.045], [-0.12, 0.06, s * 0.135, 0.056, 0.045], [0.12, 0.06, s * 0.135, 0.056, 0.045], [0.235, 0.07, s * 0.135, 0.042, 0.045]], { shape: (a) => 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.8 });
    if (b.level) for (let k = 0; k < 22; k++) b.put("box", 0x47484a, { x: -0.23 + k * 0.022, y: 0.11, z: s * 0.135, sx: 0.013, sy: 0.012, sz: 0.094 });
    for (let i = 0; i < 5; i++) wheel5(b, -0.18 + i * 0.09, 0.05, s * 0.182, 0.04);
    b.put("box", c, { y: 0.122, z: s * 0.135, sx: 0.52, sy: 0.01, sz: 0.11 });
  }
  b.tube(c, [[-0.25, 0.115, 0, 0.045, 0.1], [-0.1, 0.13, 0, 0.055, 0.1], [0.12, 0.13, 0, 0.052, 0.1], [0.26, 0.095, 0, 0.028, 0.095]], { flat: true, shape: (a) => 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.7 });
  b.tube(mix(c, 0xffffff, 0.08), [[-0.16, 0.215, 0, 0.034, 0.075], [-0.05, 0.225, 0, 0.05, 0.1], [0.06, 0.22, 0, 0.038, 0.075]], { shape: (a) => 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.6 });
  b.joint(PART.barrel, 0.05, 0.225, 0, () => { b.tube(0x3a3d3f, [[0.04, 0.225, 0, 0.022, 0.022], [0.1, 0.228, 0, 0.015, 0.015], [0.34, 0.236, 0, 0.0125, 0.0125], [0.35, 0.237, 0, 0.02, 0.02], [0.385, 0.238, 0, 0.02, 0.02]], { flat: true }); });
  b.put("cyl", mix(c, 0xffffff, 0.15), { x: -0.06, y: 0.27, z: 0.04, sx: 0.075, sy: 0.018, sz: 0.075 }); b.put("box", color, { x: -0.13, y: 0.23, sx: 0.075, sy: 0.05, sz: 0.13 }); for (const s of [-1, 1]) b.put("slab", mix(color, 0xffffff, 0.8), { x: -0.02, y: 0.2, z: s * 0.103, sx: 0.05, sy: 0.05, sz: 0.004, ao: 1 });
  if (b.level) { b.bone(DARK, [-0.12, 0.25, -0.07], [-0.17, 0.5, -0.08], 0.003, {}, "cyl"); b.put("box", color, { x: -0.21, y: 0.46, z: -0.08, sx: 0.08, sy: 0.04, sz: 0.004, sway: 1, ao: 1 }); for (let k = 0; k < 3; k++) b.put("box", 0x7a6240, { x: -0.21, y: 0.165, z: -0.07 + k * 0.07, sx: 0.06, sy: 0.05, sz: 0.055 }); }
}
const wheel5 = (b: Builder, x: number, y: number, z: number, r: number) => b.joint(PART.wheel, x, y, z, () => { b.put("cyl", 0x7a7d78, { x, y, z: z - 0.008, sx: r * 2, sy: 0.016, sz: r * 2, rx: 1.571, ao: 1 }); if (b.level) for (let k = 0; k < 5; k++) b.put("ball", 0x3a3b3d, { x: x + Math.cos(k * 1.257) * r * 0.55, y: y + Math.sin(k * 1.257) * r * 0.55 - 0.005, z: z + Math.sign(z) * 0.008, s: 0.01, ao: 1 }); });
/** A gun house with its barrels, facing +x or -x. */
function turret(b: Builder, x: number, y: number, w: number, guns: number, aft: boolean, c: number) {
  b.at(x, y, 0, aft ? Math.PI : 0, 1, () => {
    b.put("cyl", mix(c, 0x20262a, 0.35), { y: -0.012, sx: w * 1.05, sy: 0.02, sz: w * 1.05 });
    b.put("box", c, { sx: w * 1.1, sy: w * 0.42, sz: w }); b.put("box", mix(c, 0xffffff, 0.12), { x: w * 0.42, y: w * 0.03, sx: w * 0.5, sy: w * 0.3, sz: w * 0.82, rz: -0.3 });
    for (let k = 0; k < guns; k++) { const z = guns > 1 ? (k / (guns - 1) - 0.5) * w * 0.56 : 0; b.bone(0x4a5257, [w * 0.45, w * 0.24, z], [w * 1.75, w * 0.42, z], w * 0.055, {}, "taper"); }
  });
}
/** A steel bridge with a lit row of windows, a mast and its yards. */
function bridge(b: Builder, x: number, y: number, k: number, c: number, color: number) {
  b.at(x, y, 0, 0, k, () => {
    for (const [i, [w, h, d]] of ([[0.24, 0.05, 0.14], [0.17, 0.05, 0.12], [0.11, 0.055, 0.13], [0.07, 0.05, 0.08]] as const).entries()) { const yy = [0, 0.05, 0.1, 0.155][i]; b.put("box", mix(c, 0xffffff, 0.1 + i * 0.06), { x: i * 0.012, y: yy, sx: w, sy: h, sz: d }); if (b.level) { b.put("box", mix(c, 0x20262a, 0.3), { x: i * 0.012, y: yy + h - 0.003, sx: w + 0.014, sy: 0.005, sz: d + 0.014 }); if (i > 1) for (let q = 0; q < 6; q++) b.put("slab", 0xcfe9f2, { x: i * 0.012 + w / 2 + 0.001, y: yy + 0.026, z: (q / 5 - 0.5) * d * 0.8, sx: 0.004, sy: 0.013, sz: d * 0.11, glow: 0.35, ao: 1 }); } }
    b.put("taper", 0x59636a, { x: 0.015, y: 0.2, sx: 0.016, sy: 0.24, sz: 0.016 });
    if (b.level) { for (const [yy, w] of [[0.3, 0.12], [0.37, 0.08]]) b.put("cyl", 0x59636a, { x: 0.015, y: yy, z: -w / 2, sx: 0.006, sy: w, sz: 0.006, rx: 1.571 }); b.put("box", 0x3d464c, { x: 0.03, y: 0.33, sx: 0.012, sy: 0.026, sz: 0.07 }); for (const s of [-1, 1]) b.bone(0x59636a, [-0.06, 0.05, s * 0.05], [0.012, 0.3, 0], 0.003, {}, "cyl"); }
    b.put("box", color, { x: -0.042, y: 0.4, sx: 0.1, sy: 0.05, sz: 0.006, sway: 1, ao: 1 });
  });
}
const funnel = (b: Builder, x: number, y: number, h: number, w: number, c: number, color: number) => { b.put("cyl", c, { x, y, sx: w * 1.25, sy: h, sz: w, rz: 0.1 }); b.put("cyl", color, { x: x - h * 0.06, y: y + h * 0.62, sx: w * 1.29, sy: h * 0.16, sz: w * 1.04, rz: 0.1, ao: 1 }); b.put("cyl", 0x23272a, { x: x - h * 0.09, y: y + h * 0.93, sx: w * 1.3, sy: h * 0.12, sz: w * 1.05, rz: 0.1, ao: 1 }); };
/** The steel hull all modern ships share: red below, a thin rail in the owner's colour above. Returns the deck height at a length. */
function steelHull(b: Builder, L: number, high: number, wide: number, c: number, color: number, deck: number) {
  const q = { y: -0.05, sx: L, sy: high, sz: wide };
  b.put("steelhull", c, { ...q, ao: 0.8 }); b.put("boot", 0x8d3a30, q); b.put("steelrail", color, { ...q, ao: 1 }); b.put("steeldeck", deck, { ...q, ao: 1 });
  if (b.level) for (const s of [-1, 1]) { const [h, z] = sideOf(LINES.steel, 0.72, 0.72); b.bone(0x30363a, [0.36 * L, -0.05 + h * high, s * z * wide * 1.02], [0.35 * L, -0.05 + h * high - 0.028, s * z * wide * 1.03], 0.005, {}, "cyl"); }
  return (x: number) => -0.05 + high * sideOf(LINES.steel, (2 * x) / L, 1)[0];
}
function warship(b: Builder, color: number, d: UnitDef) {
  if (d.era === 4) {
    // Ironclad: a low black hull with a sloped, riveted casemate and one tall funnel.
    const c = 0x4b5154, deck = steelHull(b, 0.9, 0.125, 0.25, c, color, 0x9a7a54), y = deck(0);
    b.put("hip", 0x5d6468, { x: -0.02, y: y - 0.005, sx: 0.5, sy: 0.24, sz: 0.24 }); b.put("box", 0x6d7478, { x: -0.02, y: y + 0.085, sx: 0.27, sy: 0.02, sz: 0.125 });
    if (b.level) for (const s of [-1, 1]) for (let k = 0; k < 5; k++) { const x = -0.14 + k * 0.06; b.put("box", 0x1f2224, { x, y: y + 0.022, z: s * 0.103, sx: 0.028, sy: 0.026, sz: 0.012, rx: s * -0.45, ao: 1 }); b.bone(DARK, [x, y + 0.036, s * 0.09], [x, y + 0.04, s * 0.145], 0.0075, {}, "taper"); }
    funnel(b, -0.03, y + 0.1, 0.2, 0.062, 0x2f3437, color); b.put("cyl", 0x7a8286, { x: 0.075, y: y + 0.1, sx: 0.055, sy: 0.055, sz: 0.055 }); b.put("cone", 0x7a8286, { x: 0.075, y: y + 0.152, sx: 0.062, sy: 0.025, sz: 0.062 });
    turret(b, 0.31, deck(0.31), 0.075, 1, false, 0x6d7478);
    for (const [x, h] of [[0.2, 0.34], [-0.27, 0.36]]) { b.put("taper", WOOD, { x, y: deck(x), sx: 0.018, sy: h, sz: 0.018 }); if (b.level) for (const s of [-1, 1]) b.bone(0x3a2f26, [x - 0.06, deck(x), s * 0.08], [x, deck(x) + h * 0.9, 0], 0.0018, {}, "cyl"); }
    b.put("box", color, { x: -0.33, y: deck(-0.27) + 0.28, sx: 0.12, sy: 0.07, sz: 0.007, sway: 1, ao: 1 });
    return;
  }
  const c = 0x87929a, heavy = d.range > 1;
  if (heavy) {
    // Battleship: beam, two gun houses forward, one aft, a tower and a broad funnel.
    const deck = steelHull(b, 1.08, 0.15, 0.27, c, color, 0xb08d62), y = deck(0);
    turret(b, 0.31, deck(0.31), 0.1, 3, false, c); b.put("cyl", c, { x: 0.185, y, sx: 0.1, sy: 0.045, sz: 0.1 }); turret(b, 0.185, y + 0.05, 0.095, 3, false, c); turret(b, -0.34, y, 0.1, 3, true, c);
    b.put("box", c, { x: -0.06, y, sx: 0.34, sy: 0.04, sz: 0.17 }); bridge(b, 0.045, y + 0.035, 0.85, c, color); funnel(b, -0.1, y + 0.035, 0.15, 0.08, c, color); b.put("box", mix(c, 0xffffff, 0.12), { x: -0.2, y: y + 0.035, sx: 0.07, sy: 0.07, sz: 0.09 });
    if (b.level) for (const s of [-1, 1]) for (const x of [-0.18, -0.08, 0.02]) b.at(x, y + 0.02, s * 0.105, s * -1.2, 1, () => turret(b, 0, 0, 0.04, 2, false, mix(c, 0xffffff, 0.08)));
  } else {
    // Destroyer: narrow and quick, small guns, raked funnels, tubes amidships.
    const deck = steelHull(b, 0.94, 0.125, 0.17, c, color, 0x5e686e), y = deck(0);
    turret(b, 0.3, deck(0.3), 0.055, 1, false, c); turret(b, -0.36, y, 0.055, 1, true, c); b.put("box", c, { x: 0.0, y, sx: 0.36, sy: 0.022, sz: 0.1 });
    bridge(b, 0.15, y + 0.02, 0.62, c, color); for (const x of [0.02, -0.1]) funnel(b, x, y + 0.02, 0.1, 0.045, c, color);
    b.put("box", 0x59636a, { x: -0.21, y: y + 0.002, sx: 0.12, sy: 0.014, sz: 0.06 }); for (const z of [-0.018, 0, 0.018]) b.put("cyl", 0x3d464c, { x: -0.15, y: y + 0.024, z, sx: 0.014, sy: 0.12, sz: 0.014, rz: 1.571 });
  }
}
function ship(b: Builder, color: number, d: UnitDef, big: boolean) {
  const era = d.era;
  if (era >= 4) return warship(b, color, d);
  const L = big ? 0.9 : 0.72, H = 0.15 + era * 0.008, B = era >= 2 ? 0.26 : 0.21, base = -0.05, W = LINES.wood, q = { y: base, sx: L, sy: H, sz: B };
  const top = (x: number) => base + H * sideOf(W, (2 * x) / L, 1)[0], side = (x: number, y: number): [number, number] => { const [h, z] = sideOf(W, (2 * x) / L, y); return [base + h * H, z * B]; };
  b.put("hull", 0x7d5434, q); b.put("deck", 0xc39a68, { ...q, ao: 1 }); b.put("bulwark", color, { ...q, ao: 1 });
  if (era >= 2) b.put("streak", era >= 3 ? 0xe8d9b4 : 0xb98a4e, { ...q, ao: 1 });
  // Castles fore and aft on the later ships, an after deck with an awning on galleys.
  const aft = -L * 0.36, y1 = top(aft);
  if (era >= 2) {
    const h = 0.07 + 0.012 * era;
    b.put("box", 0x8f6240, { x: aft, y: y1 - 0.02, sx: L * 0.21, sy: h, sz: B * 0.84 }); b.put("box", color, { x: aft, y: y1 + h - 0.024, sx: L * 0.225, sy: 0.012, sz: B * 0.9 }); b.put("box", 0x8f6240, { x: L * 0.33, y: top(L * 0.33) - 0.02, sx: L * 0.12, sy: 0.045, sz: B * 0.52 });
    if (b.level) {
      for (let k = 0; k < 5; k++) { b.put("slab", 0xffdf9a, { x: aft - L * 0.106, y: y1 + h * 0.3, z: (k / 4 - 0.5) * B * 0.62, sx: 0.004, sy: h * 0.32, sz: B * 0.1, glow: 0.7, ao: 1 }); }
      for (const s of [-1, 1]) { for (let k = 0; k < 6; k++) b.put("cyl", 0xe6c98a, { x: aft - L * 0.1 + k * L * 0.04, y: y1 + h - 0.012, z: s * B * 0.42, sx: 0.006, sy: 0.026, sz: 0.006 }); b.put("box", 0xe6c98a, { x: aft, y: y1 + h + 0.013, z: s * B * 0.42, sx: L * 0.22, sy: 0.006, sz: 0.008 }); }
      b.put("ball", 0xffd27a, { x: aft - L * 0.11, y: y1 + h + 0.02, s: 0.024, glow: 0.8 });
      const n = era >= 3 ? 9 : 6;
      for (const s of [-1, 1]) for (let k = 0; k < n; k++) { const x = (k / (n - 1) - 0.5) * L * 0.6, [h2, z] = side(x, 0.72); b.put("box", 0x2a1c14, { x, y: h2 - 0.01, z: s * (z + 0.004), sx: 0.024, sy: 0.022, sz: 0.012, ao: 1 }); b.bone(0x26272a, [x, h2 + 0.001, s * z], [x, h2 + 0.003, s * (z + 0.034)], 0.0065, {}, "cyl"); }
    }
  } else {
    b.put("box", mix(color, 0xffffff, 0.12), { x: aft * 0.92, y: y1 + 0.085, sx: L * 0.17, sy: 0.012, sz: B * 0.7, sway: 0.2, ao: 1 }); for (const s of [-1, 1]) for (const e of [-1, 1]) b.put("cyl", WOOD, { x: aft * 0.92 + e * L * 0.07, y: y1 - 0.02, z: s * B * 0.28, sx: 0.009, sy: 0.11, sz: 0.009 });
    // Oars in a bank, a ram at the bow and a curling stern.
    if (d.look !== "galleass") for (const s of [-1, 1]) for (let k = 0; k < (b.level ? 10 : 4); k++) { const x = -L * 0.24 + (k / (b.level ? 9 : 3)) * L * 0.5, [h2, z] = side(x, 0.9); b.joint(PART.oar, x, h2, s * z * 0.9, () => { b.bone(0xb48a5c, [x, h2, s * z * 0.9], [x - 0.035, -0.035, s * (z + 0.13)], 0.0045, {}, "cyl"); if (b.level) b.put("box", 0xd9c39a, { x: x - 0.035, y: -0.045, z: s * (z + 0.13), sx: 0.012, sy: 0.03, sz: 0.022, rx: s * -0.9, ao: 1 }); }); }
    b.bone(0xc9a24a, [L * 0.44, 0.0, 0], [L * 0.62, 0.012, 0], 0.017, {}, "taper");
    b.bone(0x7d5434, [-L * 0.47, y1, 0], [-L * 0.56, y1 + 0.12, 0], 0.013, {}, "taper"); b.put("ball", 0xe8c258, { x: -L * 0.56, y: y1 + 0.105, s: 0.034 });
    if (b.level) for (const s of [-1, 1]) { const [h2, z] = side(L * 0.34, 0.86); b.put("ball", 0xf7f0de, { x: L * 0.34, y: h2 - 0.014, z: s * (z + 0.002), sx: 0.034, sy: 0.026, sz: 0.01, ao: 1 }); b.put("ball", 0x1c2430, { x: L * 0.345, y: h2 - 0.007, z: s * (z + 0.007), sx: 0.013, sy: 0.013, sz: 0.007, ao: 1 }); }
  }
  const bow = top(L * 0.46), tip: [number, number, number] = [L * 0.7, bow + 0.09, 0];
  if (era >= 2) { b.bone(WOOD, [L * 0.4, bow - 0.01, 0], tip, 0.0095, {}, "taper"); if (b.level) b.put("ball", 0xe8c258, { x: L * 0.505, y: bow - 0.035, sx: 0.04, sy: 0.05, sz: 0.03 }); }
  const masts = era >= 2 ? (big ? [-0.23, 0.0, 0.22] : [-0.12, 0.13]) : [0.03], main = masts.length > 1 ? masts.length - 2 : 0;
  for (const [i, x] of masts.entries()) {
    const y = top(x) - 0.01, h = (i === main ? 0.54 : 0.45) + (era === 3 ? 0.04 : 0), cream = 0xf6eedb, cloth = i === main ? mix(color, 0xffffff, 0.08) : cream, tiers = era >= 3 ? 3 : era === 2 ? 2 : 1, w0 = era >= 2 ? 0.33 : 0.36;
    b.put("taper", WOOD, { x, y, sx: 0.024, sy: h, sz: 0.024 });
    let v = y + (era >= 2 ? 0.1 : 0.13);
    for (let t = 0; t < tiers; t++) {
      const sh = (h - (v - y) - 0.02) * (tiers - t > 1 ? 1 / (tiers - t) + 0.05 : 0.94), w = (w0 - t * 0.062) * (i === main ? 1 : 0.9);
      b.put("sail", cloth, { x: x + 0.016, y: v, sx: 0.13 * (w / 0.33), sy: sh - 0.012, sz: w, sway: 0.18, ao: 0.93 });
      b.put("cyl", WOOD, { x: x + 0.014, y: v + sh - 0.008, z: -w * 0.5, sx: 0.012, sy: w, sz: 0.012, rx: 1.571 });
      v += sh + 0.004;
    }
    if (b.level) {
      b.put("flare", 0x8f6240, { x, y: y + h * (tiers > 1 ? 0.6 : 0.95), sx: 0.05, sy: 0.026, sz: 0.05 });
      for (const s of [-1, 1]) { const z = side(x, 1)[1]; for (const e of [-0.06, -0.03, 0]) b.bone(0x3a2f26, [x + e - 0.02, y + 0.02, s * z], [x, y + h * 0.9, 0], 0.0017, {}, "cyl"); for (let k = 1; k < 6; k++) { const f = k / 7; b.bone(0x3a2f26, [x - 0.08 * (1 - f), y + 0.02 + h * 0.88 * f, s * z * (1 - f)], [x - 0.02 * (1 - f), y + 0.02 + h * 0.88 * f, s * z * (1 - f)], 0.0012, {}, "cyl"); } }
    }
    b.put("box", mix(color, 0xffffff, i === main ? 0 : 0.2), { x: x - 0.055, y: y + h - 0.005, sx: 0.11, sy: 0.036, sz: 0.006, sway: 1, ao: 1 });
  }
  if (era >= 2) {
    // Headsails to the bowsprit, and a fore-and-aft sail on the last mast.
    const f = masts[masts.length - 1] + 0.05, fy = top(f) + 0.06, m = masts[0];
    b.put("jib", 0xf6eedb, { x: f, y: fy, z: -0.01, sx: tip[0] - f - 0.02, sy: 0.27, sz: 0.09, ao: 0.95, sway: 0.2 }); if (b.level) { b.put("jib", 0xe9dec4, { x: f, y: fy - 0.02, z: 0.02, sx: (tip[0] - f) * 0.62, sy: 0.2, sz: 0.08, ao: 0.95, sway: 0.2 }); b.bone(0x3a2f26, tip, [f - 0.05, fy + 0.31, 0], 0.0017, {}, "cyl"); }
    b.put("jib", 0xefe4cb, { x: m - 0.02, y: top(m) + 0.13, z: 0, sx: -0.17, sy: 0.2, sz: 0.07, ao: 0.95, sway: 0.2 });
  } else if (b.level) for (const e of [-1, 1]) b.bone(0x3a2f26, [e * L * 0.44, top(e * L * 0.44), 0], [masts[0], top(0) + 0.52, 0], 0.0017, {}, "cyl");
}
/** A counterweight engine: a long arm on a tall frame, a box of stones at the short end. */
function trebuchet(b: Builder, color: number) {
  b.style = 5; const L = mix(WOOD, 0xffffff, 0.12);
  for (const s of [-1, 1]) { b.put("box", WOOD, { y: 0.02, z: s * 0.1, sx: 0.56, sy: 0.035, sz: 0.035 }); for (const x of [-0.18, 0.2]) b.bone(L, [x, 0.04, s * 0.1], [0.05, 0.4, s * 0.06], 0.017, {}, "box"); b.bone(L, [0.05, 0.04, s * 0.1], [0.05, 0.42, s * 0.06], 0.02, {}, "box"); b.bone(L, [-0.09, 0.2, s * 0.085], [0.14, 0.2, s * 0.085], 0.012, {}, "box"); for (const x of [-0.2, 0.2]) wheel(b, x, s * 0.14, 0.055); }
  for (const x of [-0.22, 0, 0.22]) b.put("box", mix(WOOD, 0, 0.15), { x, y: 0.035, sx: 0.03, sy: 0.03, sz: 0.23 }); b.put("cyl", 0x55585c, { x: 0.05, y: 0.41, z: -0.085, sx: 0.026, sy: 0.17, sz: 0.026, rx: 1.571 }); b.put("cyl", 0xd8c49a, { x: -0.2, y: 0.09, z: -0.08, sx: 0.045, sy: 0.16, sz: 0.045, rx: 1.571 });
  b.joint(PART.throw, 0.05, 0.41, 0, () => { b.bone(L, [0.16, 0.45, 0], [-0.4, 0.23, 0], 0.02, {}, "taper"); b.bone(0x3a3532, [0.15, 0.45, 0], [0.15, 0.36, 0], 0.01); b.put("box", mix(color, WOOD, 0.45), { x: 0.155, y: 0.24, sx: 0.12, sy: 0.12, sz: 0.09 }); if (b.level) { for (let k = 0; k < 6; k++) b.put("ball", 0x8d8880, { x: 0.12 + (k % 3) * 0.035, y: 0.35, z: k > 2 ? 0.02 : -0.02, s: 0.045 }); for (const y of [0.262, 0.33]) b.put("box", 0x44474a, { x: 0.155, y, sx: 0.124, sy: 0.01, sz: 0.094 }); } b.bone(0xcdbb98, [-0.4, 0.23, 0], [-0.24, 0.06, 0], 0.005, {}, "cyl"); b.put("ball", 0x8a857c, { x: -0.23, y: 0.03, s: 0.06 }); });
}
/** A heavy gun on its tripod, with a gunner behind it and a man feeding the belt. */
function machineGun(b: Builder, color: number, n: number) {
  const nest = (x: number, z: number) => { b.style = 3; for (const [q, w] of [[0.05, 0.06], [-0.07, 0.05], [-0.07, -0.05]]) b.bone(0x3a3d3f, [x + 0.03, 0.105, z], [x + q, 0.004, z + w], 0.007); b.joint(PART.barrel, x, 0.11, z, () => { b.put("box", 0x33363a, { x: x - 0.01, y: 0.1, z, sx: 0.1, sy: 0.034, sz: 0.026 }); b.tube(0x4a4e52, [[x + 0.04, 0.12, z, 0.014, 0.014], [x + 0.17, 0.124, z, 0.014, 0.014]], { flat: true }); b.bone(0x25272a, [x + 0.17, 0.124, z], [x + 0.23, 0.126, z], 0.006); b.put("box", mix(color, 0x5b6350, 0.4), { x: x + 0.045, y: 0.075, z: z + 0.045, sx: 0.006, sy: 0.075, sz: 0.05 }); b.put("box", mix(color, 0x5b6350, 0.4), { x: x + 0.045, y: 0.075, z: z - 0.045, sx: 0.006, sy: 0.075, sz: 0.05 }); });
    b.put("box", 0x5b6350, { x, y: 0.0, z: z + 0.09, sx: 0.06, sy: 0.04, sz: 0.035 }); for (let k = 0; k < (b.level ? 6 : 1); k++) b.put("box", 0xd8b04a, { x, y: 0.045 + Math.sin(k * 0.6) * 0.05, z: z + 0.075 - k * 0.011, sx: 0.03, sy: 0.005, sz: 0.007 }); for (let k = 0; k < (b.level ? 9 : 3); k++) { const a = (k % 5) * 0.36 - 0.72, w = k > 4 ? 0.12 : 0; b.put("limb", mix(0xb09a6c, 0x8a7650, (k % 3) * 0.3), { x: x + 0.12 + Math.cos(a) * 0.04, y: k > 4 ? 0.026 : -0.006, z: z + Math.sin(a + w) * 0.17, sx: 0.04, sy: 0.038, sz: 0.075, ry: -a }); }
    man(b, x - 0.11, z, 0, color, { weapon: "none", helm: 0x5b6350 }); man(b, x - 0.06, z + 0.13, -0.6, color, { weapon: "none", helm: 0x5b6350 }); };
  nest(0.12, -0.15); if (n > 2) nest(0.02, 0.2); if (n > 4) { man(b, -0.2, -0.05, 0, color, { weapon: "gun", helm: 0x5b6350 }); man(b, -0.22, 0.28, 0, color, { weapon: "gun", helm: 0x5b6350, flag: true }); }
}
const boxy = (p: number) => (a: number) => 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** p;
/** A lorry with a rack of rockets that tips up to fire. */
function rockets(b: Builder, color: number) {
  const c = mix(color, 0x6b7050, 0.62); b.style = 3;
  for (const x of [-0.2, -0.09, 0.19]) for (const s of [-1, 1]) { b.put("cyl", 0x1f2022, { x, y: 0.055, z: s * 0.105 - 0.02, sx: 0.11, sy: 0.04, sz: 0.11, rx: 1.571 }); wheel5(b, x, 0.055, s * 0.128, 0.034); }
  b.put("box", 0x33363a, { x: -0.01, y: 0.075, sx: 0.54, sy: 0.03, sz: 0.13 }); b.tube(c, [[0.1, 0.17, 0, 0.075, 0.1], [0.19, 0.165, 0, 0.075, 0.1], [0.215, 0.13, 0, 0.045, 0.1], [0.29, 0.12, 0, 0.04, 0.09]], { flat: true, shape: boxy(0.7) }); b.put("slab", 0x2c4656, { x: 0.206, y: 0.165, sx: 0.006, sy: 0.05, sz: 0.15, rz: 0.35, ao: 1 }); for (const s of [-1, 1]) { b.put("slab", 0x2c4656, { x: 0.15, y: 0.175, z: s * 0.092, sx: 0.06, sy: 0.045, sz: 0.004, ao: 1 }); b.put("ball", 0xfff0c0, { x: 0.292, y: 0.115, z: s * 0.06, s: 0.024, glow: 0.8 }); }
  b.put("box", c, { x: -0.14, y: 0.105, sx: 0.28, sy: 0.02, sz: 0.2 });
  b.joint(PART.barrel, -0.2, 0.15, 0, () => { b.at(-0.2, 0.15, 0, 0, 1, () => { const up = 0.5, C = Math.cos(up), S = Math.sin(up); for (let r = 0; r < 3; r++) for (let k = 0; k < 5; k++) { const z = (k - 2) * 0.042, o = 0.02 + r * 0.04, p: [number, number, number] = [-S * o - 0.03 * C, C * o - 0.03 * S, z], q: [number, number, number] = [-S * o + 0.32 * C, C * o + 0.32 * S, z]; b.bone(mix(c, 0x20262a, 0.25), p, q, 0.018, {}, "cyl"); b.bone(0xd8d2c0, q, [q[0] + 0.035 * C, q[1] + 0.035 * S, z], 0.014, {}, "crystal"); } for (const t of [0.03, 0.26]) b.put("box", color, { x: C * t - S * 0.0, y: S * t, sx: 0.022, sy: 0.14, sz: 0.215, rz: up }); }); });
  man(b, -0.3, 0.2, 0, color, { weapon: "none", helm: 0x5b6350 });
}
/** Low, wedge-nosed and fast, with skirts over the tracks. */
function modernTank(b: Builder, color: number) {
  const c = mix(color, 0x74735c, 0.66), k = boxy(0.75); b.style = 3;
  for (const s of [-1, 1]) { b.tube(0x232426, [[-0.27, 0.06, s * 0.14, 0.04, 0.05], [-0.15, 0.052, s * 0.14, 0.05, 0.05], [0.15, 0.052, s * 0.14, 0.05, 0.05], [0.29, 0.07, s * 0.14, 0.036, 0.05]], { shape: k }); for (let i = 0; i < 6; i++) wheel5(b, -0.2 + i * 0.08, 0.044, s * 0.19, 0.035); for (let i = 0; i < 5; i++) b.put("box", mix(c, 0, (i % 2) * 0.12), { x: -0.2 + i * 0.1, y: 0.068, z: s * 0.196, sx: 0.096, sy: 0.05, sz: 0.012 }); }
  b.tube(c, [[-0.3, 0.115, 0, 0.034, 0.17], [-0.2, 0.12, 0, 0.044, 0.19], [0.12, 0.118, 0, 0.042, 0.19], [0.33, 0.085, 0, 0.012, 0.17]], { flat: true, shape: k });
  b.joint(PART.barrel, -0.02, 0.19, 0, () => { b.tube(mix(c, 0xffffff, 0.08), [[-0.22, 0.195, 0, 0.03, 0.09], [-0.1, 0.2, 0, 0.042, 0.13], [0.04, 0.195, 0, 0.036, 0.125], [0.16, 0.18, 0, 0.012, 0.05]], { flat: true, shape: k }); b.tube(0x3a3d3f, [[0.12, 0.2, 0, 0.02, 0.02], [0.18, 0.202, 0, 0.0145, 0.0145], [0.3, 0.206, 0, 0.0145, 0.0145], [0.31, 0.206, 0, 0.021, 0.021], [0.36, 0.208, 0, 0.021, 0.021], [0.37, 0.208, 0, 0.0135, 0.0135], [0.5, 0.213, 0, 0.0125, 0.0125]], { flat: true });
    b.put("cyl", mix(c, 0x20262a, 0.3), { x: -0.05, y: 0.238, z: 0.05, sx: 0.07, sy: 0.018, sz: 0.07 }); b.put("box", 0x25303a, { x: 0.0, y: 0.236, z: -0.055, sx: 0.04, sy: 0.035, sz: 0.04 }); b.put("slab", 0x7fd0e8, { x: 0.021, y: 0.243, z: -0.055, sx: 0.003, sy: 0.02, sz: 0.026, glow: 0.4, ao: 1 }); b.put("box", color, { x: -0.2, y: 0.2, sx: 0.06, sy: 0.045, sz: 0.2 }); for (const s of [-1, 1]) { b.put("slab", mix(color, 0xffffff, 0.8), { x: -0.05, y: 0.18, z: s * 0.127, sx: 0.06, sy: 0.04, sz: 0.004, ao: 1 }); for (let k2 = 0; k2 < 4; k2++) b.put("cyl", 0x2f3336, { x: 0.05 - k2 * 0.02, y: 0.215, z: s * 0.115, sx: 0.014, sy: 0.03, sz: 0.014, rx: s * 0.6 }); } });
  b.bone(DARK, [-0.2, 0.24, -0.08], [-0.24, 0.52, -0.09], 0.003, {}, "cyl"); b.put("box", color, { x: -0.28, y: 0.48, z: -0.09, sx: 0.08, sy: 0.04, sz: 0.004, sway: 1, ao: 1 });
}
/** A swept-wing jet with a flame behind it. */
function jet(b: Builder, color: number) {
  const g = 0xaab4ba; b.style = 3;
  b.at(0, 0.62, 0, 0, 1.1, () => {
    b.tube(g, [[-0.3, 0.004, 0, 0.026, 0.05], [-0.12, 0.004, 0, 0.034, 0.06], [0.06, 0.004, 0, 0.034, 0.045], [0.2, 0.0, 0, 0.022, 0.022], [0.34, -0.008, 0, 0.002, 0.002]], { under: 0xd8dfe2 }); b.tube(0xe8b85a, [[0.0, 0.03, 0, 0.012, 0.014], [0.075, 0.04, 0, 0.021, 0.02], [0.15, 0.022, 0, 0.006, 0.01]], { glow: 0.12 });
    for (const s of [-1, 1]) { const w: Ring[] = [[-0.04, 0.0, s * 0.045, 0.008, 0.15], [-0.13, 0.0, s * 0.17, 0.005, 0.075], [-0.19, 0.0, s * 0.27, 0.003, 0.03]], t: Ring[] = [[-0.27, 0.004, s * 0.04, 0.005, 0.055], [-0.33, 0.004, s * 0.14, 0.002, 0.026]]; b.tube(g, s < 0 ? w : w.reverse(), { side: [1, 0, 0], under: 0xd8dfe2 }); b.tube(g, s < 0 ? t : t.reverse(), { side: [1, 0, 0] }); b.tube(color, [[-0.22, 0.02, s * 0.036, 0.05, 0.004], [-0.27, 0.075, s * 0.05, 0.034, 0.0035], [-0.305, 0.115, s * 0.06, 0.016, 0.002]]); b.tube(0x33383c, [[-0.33, 0.002, s * 0.024, 0.02, 0.02], [-0.28, 0.002, s * 0.024, 0.024, 0.024]]); b.put("cone", 0xffa040, { x: -0.33, y: 0.002, z: s * 0.024, sx: 0.028, sy: 0.13, sz: 0.028, rz: 1.571, glow: 2, sway: 0.4, ao: 1 }); b.put("cone", 0x9fd8ff, { x: -0.33, y: 0.002, z: s * 0.024, sx: 0.016, sy: 0.07, sz: 0.016, rz: 1.571, glow: 2.4, ao: 1 }); b.tube(0xf2f4f4, [[-0.12, -0.016, s * 0.17, 0.007, 0.007], [0.0, -0.016, s * 0.17, 0.007, 0.007], [0.025, -0.016, s * 0.17, 0.001, 0.001]]); b.put("cyl", color, { x: -0.12, y: 0.004, z: s * 0.14, sx: 0.05, sy: 0.002, sz: 0.05, ao: 1 }); b.tube(0x4a5256, [[0.0, -0.004, s * 0.05, 0.022, 0.016], [0.075, -0.004, s * 0.05, 0.022, 0.014]]); }
  });
}
function missileShip(b: Builder, color: number) {
  const c = 0x8d989f, L = 1.06, deck = steelHull(b, L, 0.14, 0.21, c, color, 0x59636a), y = deck(0);
  turret(b, 0.37, deck(0.37), 0.055, 1, false, c); b.put("box", c, { x: 0.0, y: y - 0.01, sx: 0.5, sy: 0.045, sz: 0.17 });
  // Sloped, flat-faced upperworks with radar panels.
  b.tube(mix(c, 0xffffff, 0.12), [[0.0, y + 0.09, 0, 0.065, 0.075], [0.12, y + 0.09, 0, 0.065, 0.07], [0.17, y + 0.06, 0, 0.03, 0.055]], { flat: true, shape: boxy(0.8) }); b.put("slab", 0x25303a, { x: 0.13, y: y + 0.115, sx: 0.05, sy: 0.016, sz: 0.15, ao: 1 }); for (const s of [-1, 1]) b.put("cyl", 0x59656c, { x: 0.07, y: y + 0.075, z: s * 0.082, sx: 0.045, sy: 0.006, sz: 0.045, rx: 1.571, ao: 1 });
  b.put("taper", 0x6a757c, { x: 0.04, y: y + 0.15, sx: 0.05, sy: 0.2, sz: 0.05 }); b.put("ball", 0xe8ecec, { x: 0.04, y: y + 0.35, s: 0.045 }); b.put("box", 0x3d464c, { x: 0.055, y: y + 0.25, sx: 0.01, sy: 0.04, sz: 0.1 }); funnel(b, -0.1, y + 0.03, 0.1, 0.07, c, color); b.put("box", mix(c, 0xffffff, 0.08), { x: -0.2, y: y + 0.03, sx: 0.1, sy: 0.06, sz: 0.13 });
  for (const x of [0.25, -0.02]) if (x > 0) for (let k = 0; k < 8; k++) b.put("box", 0x4b555b, { x: x - 0.03 + (k % 4) * 0.022, y: deck(0.25), z: k > 3 ? 0.018 : -0.018, sx: 0.017, sy: 0.006, sz: 0.026 }); for (const s of [-1, 1]) for (let k = 0; k < 2; k++) b.bone(0x59636a, [-0.02 - k * 0.03, y + 0.05, s * 0.02], [-0.04 - k * 0.03, y + 0.09, s * 0.1], 0.013);
  const h = -0.38; b.put("slab", 0x4b545a, { x: h, y: deck(h) + 0.001, sx: 0.2, sy: 0.004, sz: 0.16 }); b.put("ring", 0xf0ead8, { x: h, y: deck(h) + 0.006, sx: 0.12, sy: 0.02, sz: 0.12 }); b.put("box", color, { x: -0.02, y: y + 0.38, sx: 0.1, sy: 0.05, sz: 0.006, sway: 1, ao: 1 });
}
function plane(b: Builder, color: number, big: boolean) {
  const k = big ? 1.4 : 1, skin = mix(color, 0xe3e8ea, 0.35);
  b.style = 3;
  b.at(0, 0.62, 0, 0, k, () => {
    b.tube(skin, [[-0.3, 0.012, 0, 0.012, 0.01], [-0.16, 0.006, 0, 0.03, 0.026], [0.04, 0, 0, 0.044, 0.04], [0.17, 0, 0, 0.044, 0.042], [0.235, 0, 0, 0.034, 0.034, color]], { under: 0xdfe5e6 });
    b.tube(0x9fdcf0, [[-0.02, 0.036, 0, 0.012, 0.014], [0.035, 0.046, 0, 0.02, 0.02], [0.09, 0.036, 0, 0.01, 0.014]], { glow: 0.12 });
    for (const s of [-1, 1]) {
      const wing: Ring[] = [[0.075, -0.006, s * 0.03, 0.011, 0.075], [0.07, 0.004, s * 0.2, 0.0085, 0.062], [0.055, 0.018, s * 0.36, 0.004, 0.03]], fin: Ring[] = [[-0.25, 0.018, s * 0.008, 0.006, 0.036], [-0.262, 0.02, s * 0.12, 0.003, 0.018]];
      b.tube(color, s < 0 ? wing : wing.reverse(), { side: [1, 0, 0], under: 0xdfe5e6 }); b.tube(color, s < 0 ? fin : fin.reverse(), { side: [1, 0, 0] });
      if (b.level) { b.put("cyl", 0xffffff, { x: 0.068, y: 0.0135, z: s * 0.24, sx: 0.07, sy: 0.002, sz: 0.07, ao: 1 }); b.put("cyl", color, { x: 0.068, y: 0.0145, z: s * 0.24, sx: 0.045, sy: 0.002, sz: 0.045, ao: 1 }); }
    }
    b.tube(color, [[-0.235, 0.02, 0, 0.034, 0.005], [-0.265, 0.075, 0, 0.026, 0.0045], [-0.29, 0.112, 0, 0.012, 0.003]]);
    const props = big ? [[0.17, -0.17], [0.17, 0.17]] : [[0.26, 0]];
    for (const [x, z] of props) {
      if (big) b.tube(DARK, [[-0.02, 0.0, z, 0.02, 0.018], [0.09, 0.0, z, 0.032, 0.03], [0.155, 0, z, 0.026, 0.025]]);
      b.joint(PART.propeller, x, 0, z, () => { b.tube(0x33363a, [[x - 0.02, 0, z, 0.018, 0.018], [x + 0.02, 0, z, 0.007, 0.007]]); for (let q = 0; q < 3; q++) { const a = q * 2.094; b.bone(0x2a2522, [x, 0, z], [x, Math.cos(a) * 0.095, z + Math.sin(a) * 0.095], 0.008, {}, "box"); } });
    }
  });
}
function cart(b: Builder, color: number, load: "cloth" | "crates") {
  for (const x of [-0.12, 0.12]) for (const s of [-1, 1]) wheel(b, x - 0.08, s * 0.11, 0.07);
  b.put("box", WOOD, { x: -0.08, y: 0.08, sx: 0.38, sy: 0.07, sz: 0.19 });
  if (load === "cloth") {
    // Canvas stretched over hoops: it sags between them and hangs straight down to the bed. A band of the owner's colour, dark mouths at both ends.
    const over = (a: number) => { const c = Math.cos(a); return c < 0 ? Math.min(1, 0.035 / (0.145 * -c + 0.001)) : 1; }, hoops = b.level ? 5 : 2, canvas: Ring[] = [], sheet = 0xeadfc6;
    for (let q = 0; q <= (hoops - 1) * 2; q++) { const f = q / ((hoops - 1) * 2), s = q % 2 ? 0.955 : 1, lean = 1 + 0.07 * Math.abs(f - 0.5) * 2; canvas.push([-0.255 + f * 0.35, 0.13, 0, 0.145 * s * lean, 0.112 * s * lean, b.level && Math.abs(f - 0.5) < 0.07 ? color : mix(sheet, 0x9a8a6c, q % 2 ? 0.2 : 0.04)]); }
    b.tube(sheet, canvas, { flat: true, shape: over, of: "linen", ao: 0.9 });
    for (const [x, s] of [[-0.262, -1], [0.102, 1]]) b.tube(0x2c2118, [[x, 0.13, 0, 0.128, 0.098], [x + s * 0.004, 0.13, 0, 0.126, 0.096]], { flat: true, shape: over });
    if (b.level) for (let k = 0; k < 5; k++) b.put(k % 2 ? "ball" : "box", [0x9a6a42, 0xc9a56a, 0x7a5a44][k % 3], { x: 0.05 - k * 0.055, y: 0.13, z: ((k % 3) - 1) * 0.05, sx: 0.07, sy: 0.075, sz: 0.06 });
  }
  else for (let i = 0; i < 4; i++) b.put("box", i % 2 ? color : 0xc29a62, { x: -0.18 + (i % 2) * 0.17, y: 0.14 + (i > 1 ? 0.1 : 0), z: 0, sx: 0.14, sy: 0.1, sz: 0.15, ry: i * 0.2 });
  b.bone(WOOD, [0.1, 0.11, 0.05], [0.36, 0.2, 0.06], 0.007, {}, "cyl"); b.bone(WOOD, [0.1, 0.11, -0.05], [0.36, 0.2, -0.06], 0.007, {}, "cyl");
  b.at(0.34, 0, 0, 0, 0.92, () => { horse(b, 0x8a5c38); b.tube(LEATHER, [[0.07, 0.262, 0, 0.09, 0.075], [0.095, 0.262, 0, 0.088, 0.072]], { flat: true }); });
}

/** Regiment slots: x forward, z sideways. */
const RANKS: [number, number][] = [[0.02, 0.0], [0.17, -0.15], [0.17, 0.16], [-0.15, -0.14], [-0.15, 0.15], [0.03, -0.31], [0.03, 0.31], [-0.17, -0.42], [-0.17, 0.42]];

function model(b: Builder, rs: Ruleset, d: UnitDef, color: number, n: number) {
  const era = d.era, foot = (m: Man, k = n) => {
    // Every company marches under its colours; the bearer is the last to fall.
    RANKS.slice(0, Math.max(1, k)).forEach(([x, z], i) => man(b, x + Math.sin(i * 3.7) * 0.018, z + Math.cos(i * 5.1) * 0.018, 0, color, i || k < 3 || d.strength <= 0 ? m : { ...m, flag: true }));
  };
  const mounted = (m: Man) => [[0.12, 0], [-0.1, -0.24], [-0.12, 0.25]].slice(0, Math.max(1, Math.ceil(n * 0.6))).forEach(([x, z], i) => rider(b, x, z, color, m, [0x8a4f2a, 0x3a2a24, 0xcfae7c][i]));
  switch (d.look) {
    case "sentinel": RANKS.slice(0, Math.min(3, Math.max(1, n))).forEach(([x, z]) => sentinel(b, x, z)); return;
    case "falx": return foot({ weapon: "falx", kit: "dacian" });
    case "legion": return foot({ weapon: "sword", kit: "legion", helm: STEEL });
    case "janissary": return foot({ weapon: "gun", kit: "janissary" });
    case "longbow": return foot({ weapon: "bow", hood: true, helm: 0 });
    case "samurai": return foot({ weapon: "katana", kit: "samurai" });
    case "naphtha": foot({ weapon: "none", kit: "felt" }, Math.min(3, n)); b.put("limb", 0xa9552f, { x: -0.02, z: 0.02, sx: 0.09, sy: 0.12, sz: 0.09 }); b.put("limb", 0x8a4a2c, { x: 0.05, z: -0.06, sx: 0.07, sy: 0.09, sz: 0.07 }); return;
    case "horse_archer": return mounted({ weapon: "bow", kit: "dacian" });
    case "cataphract": return mounted({ weapon: "spear", kit: "scale", helm: STEEL });
    case "hussar": return mounted({ weapon: "sword", kit: "hussar" });
    case "hoplite": return foot({ weapon: "spear", shield: true, kit: "hoplite", cloak: true });
    case "berserker": return foot({ weapon: "axe", kit: "berserk" });
    case "repeater": return foot({ weapon: "crossbow", kit: "han" });
    case "slinger": return foot({ weapon: "sling", kit: "inca" });
    case "winged": return mounted({ weapon: "spear", kit: "winged", helm: STEEL });
    case "guard": return foot({ weapon: "gun", kit: "guard" });
    case "sling": return foot({ weapon: "sling" });
    case "trebuchet": trebuchet(b, color); man(b, -0.26, 0.24, 0, color, { weapon: "tool" }); man(b, 0.18, -0.24, 0, color, { weapon: "none", hood: true }); return;
    case "machine_gun": return machineGun(b, color, n);
    case "rockets": return rockets(b, color);
    case "modern_tank": return modernTank(b, color);
    case "jet": return jet(b, color);
    case "missile_ship": return missileShip(b, color);
    case "chariot":
      for (const s of [-1, 1]) wheel(b, -0.14, s * 0.13, 0.085); b.put("box", WOOD, { x: -0.13, y: 0.09, sx: 0.17, sy: 0.02, sz: 0.2 }); for (let k = 0; k < 7; k++) { const a = (k / 6 - 0.5) * 2.6; b.put("box", k % 2 ? color : 0xe6bf6a, { x: -0.14 + Math.cos(a) * 0.09, y: 0.1, z: Math.sin(a) * 0.1, sx: 0.012, sy: 0.12, sz: 0.045, ry: -a }); }
      b.bone(WOOD, [-0.05, 0.1, 0], [0.34, 0.2, 0], 0.008); for (const s of [-1, 1]) b.at(0.26, 0, s * 0.1, 0, 0.9, () => horse(b, s < 0 ? 0xe4d8c4 : 0x7a4a2c)); man(b, -0.15, -0.045, 0, color, { weapon: "bow" }, 0.1, false); man(b, -0.11, 0.06, 0, color, { weapon: "none" }, 0.1, false); return;
    case "galleass": ship(b, color, d, true); for (const s of [-1, 1]) for (let k = 0; k < 12; k++) b.joint(PART.oar, -0.28 + k * 0.05, 0.05, s * 0.1, () => b.bone(mix(WOOD, 0xffffff, 0.12), [-0.28 + k * 0.05, 0.05, s * 0.1], [-0.31 + k * 0.05, -0.05, s * 0.31], 0.0045, {}, "cyl")); b.put("box", 0x9b6b42, { x: 0.3, y: 0.05, sx: 0.14, sy: 0.09, sz: 0.17 }); for (const z of [-0.05, 0, 0.05]) b.bone(DARK, [0.34, 0.12, z], [0.43, 0.125, z], 0.012, {}, "cyl"); return;
  }
  switch (d.class) {
    case "vanguard": return foot(era >= 5 ? { weapon: "gun", helm: 0x5b6350 } : era >= 3 ? { weapon: "gun", hat: true } : { weapon: "sword", shield: true, helm: era >= 1 ? STEEL : 0 });
    case "pike": if (era >= 5) { cannon(b, color, 0.3, DARK, true); man(b, -0.2, 0.17, 0, color, { weapon: "none", helm: 0x5b6350 }); man(b, -0.2, -0.17, 0, color, { weapon: "gun", helm: 0x5b6350 }); return; }
      return foot({ weapon: "spear", helm: era >= 2 ? STEEL : 0xb98a4a, shield: era < 2 });
    case "ranged": if (era >= 4) { cannon(b, color, 0.3, STEEL, true); man(b, -0.2, 0.18, 0, color, { weapon: "none", hat: true }); man(b, -0.2, -0.18, 0, color, { weapon: "none", hat: true }); return; }
      return foot({ weapon: "bow", hood: era < 2, helm: era >= 2 ? STEEL : 0 });
    case "siege": era < 3 ? catapult(b, color) : cannon(b, color, era >= 4 ? 0.44 : 0.32, era >= 4 ? DARK : 0x5a5148, era >= 4);
      man(b, -0.24, 0.2, 0, color, { weapon: era < 3 ? "tool" : "none", hat: era >= 3 }); man(b, -0.24, -0.2, 0, color, { weapon: "none", hat: era >= 3 }); return;
    case "recon": return foot(era >= 3 ? { weapon: "gun", hood: true } : { weapon: "spear", hood: true, cloak: true }, Math.min(2, n));
    case "cavalry": if (era >= 5) { tank(b, color); return; }
      return [[0.12, 0], [-0.1, -0.24], [-0.12, 0.25]].slice(0, Math.max(1, Math.ceil(n * 0.6))).forEach(([x, z], i) => rider(b, x, z, color, { weapon: era >= 4 ? "sword" : "spear", helm: STEEL, cloak: era >= 2 }, [0x8a4f2a, 0x3a2a24, 0xcfae7c][i]));
    case "raider": return ship(b, color, d, false);
    case "line_ship": return ship(b, color, d, true);
    case "submarine": {
      const c = 0x47525a;
      b.put("cyl", c, { x: 0.27, y: 0.0, sx: 0.13, sy: 0.54, sz: 0.15, rz: 1.571 }); for (const x of [-0.27, 0.27]) b.put("ball", c, { x, y: -0.065, sx: x > 0 ? 0.2 : 0.34, sy: 0.13, sz: 0.15 });
      b.put("box", 0x343d43, { y: 0.055, sx: 0.62, sy: 0.018, sz: 0.06 }); b.put("box", c, { x: 0.03, y: 0.06, sx: 0.16, sy: 0.1, sz: 0.055 }); b.put("box", color, { x: 0.03, y: 0.125, sx: 0.163, sy: 0.016, sz: 0.058, ao: 1 });
      for (const [x, h] of [[0.06, 0.1], [0.02, 0.07]]) b.put("cyl", DARK, { x, y: 0.155, sx: 0.01, sy: h, sz: 0.01 }); b.put("box", 0x343d43, { x: 0.04, y: 0.12, sx: 0.05, sy: 0.006, sz: 0.16 });
      b.put("box", c, { x: -0.4, y: -0.06, sx: 0.06, sy: 0.13, sz: 0.01 }); b.put("box", color, { x: -0.02, y: 0.19, sx: 0.08, sy: 0.04, sz: 0.005, sway: 1, ao: 1 }); return;
    }
    case "carrier": {
      const c = 0x7d8890, y = steelHull(b, 1.16, 0.15, 0.26, c, color, 0x59636a)(0);
      b.put("box", mix(c, 0x20262a, 0.25), { x: -0.02, y: y - 0.01, sx: 0.98, sy: 0.045, sz: 0.24 }); b.put("box", 0x4b545a, { x: -0.01, y: y + 0.034, sx: 1.08, sy: 0.016, sz: 0.34 });
      for (let k = 0; k < 9; k++) b.put("slab", 0xf0ead8, { x: -0.46 + k * 0.11, y: y + 0.0505, z: -0.02, sx: 0.06, sy: 0.001, sz: 0.008, ao: 1 }); for (const z of [-0.13, 0.085]) b.put("slab", 0xe6c04a, { x: -0.04, y: y + 0.0505, z, sx: 0.96, sy: 0.001, sz: 0.005, ao: 1 });
      b.at(0.08, 0, 0.13, 0, 1, () => { bridge(b, 0.0, y + 0.05, 0.72, c, color); funnel(b, -0.13, y + 0.05, 0.1, 0.05, c, color); });
      for (const [x, z] of [[-0.42, 0.03], [-0.42, -0.08], [-0.3, 0.05], [-0.18, -0.09], [0.36, -0.03]]) b.at(x, y + 0.062, z, x > 0 ? 0 : 0.35, 0.26, () => { const was = b.still; b.still = true; b.at(0, -0.62, 0, 0, 1, () => plane(b, color, false)); b.still = was; });
      return;
    }
    case "fighter": return plane(b, color, false);
    case "bomber": return plane(b, color, true);
    case "anti_air": cannon(b, color, 0.42, DARK, false); man(b, -0.2, 0.15, 0, color, { weapon: "none", helm: 0x5b6350 }); return;
    case "commander": rider(b, 0.06, 0, color, { weapon: "banner", helm: 0xf0c65a, cloak: true }, 0xe9dfcf); man(b, -0.14, -0.2, 0, color, { weapon: "spear", helm: STEEL }); man(b, -0.14, 0.2, 0, color, { weapon: "spear", helm: STEEL }); return;
    case "logistics": return cart(b, color, "crates");
    case "settler": cart(b, color, "cloth"); man(b, 0.06, 0.24, 0, color, { weapon: "staff" }); man(b, -0.12, -0.24, 0, mix(color, 0xffffff, 0.3), { weapon: "none", hood: true }); return;
    case "trader": b.at(0.05, 0, 0.1, 0, 1.0, () => horse(b, 0xb98a58, 0x4a3524)); b.put("box", color, { x: 0.03, y: 0.315, z: 0.1, sx: 0.17, sy: 0.03, sz: 0.2 }); for (const s of [-1, 1]) { b.put("limb", 0xb58a58, { x: 0.075, y: 0.2, z: 0.1 + s * 0.105, sx: 0.09, sy: 0.12, sz: 0.075 }); b.put("box", 0x9a6a42, { x: -0.02, y: 0.2, z: 0.1 + s * 0.105, sx: 0.085, sy: 0.1, sz: 0.07 }); } for (let k = 0; k < 3; k++) b.put("cyl", [0xc9493a, 0xe6bf6a, 0x3f7f9a][k], { x: -0.03 + k * 0.05, y: 0.365, z: 0.02, sx: 0.045, sy: 0.16, sz: 0.045, rx: 1.571 }); man(b, 0.12, -0.14, 0, color, { weapon: "staff", hood: true }); return;
    case "engineer": case "builder": man(b, 0.08, -0.12, 0.3, color, { weapon: "tool", helm: d.class === "engineer" ? 0xe8b23c : 0 }); man(b, -0.08, 0.14, -0.3, color, { weapon: "tool", hat: true }); return;
    case "medic": man(b, 0.05, -0.11, 0, 0xf2ece0, { weapon: "staff", hood: true }); man(b, -0.05, 0.13, 0, color, { weapon: "none" }); b.put("box", 0xf2ece0, { x: 0.16, y: 0.0, z: 0.12, s: 0.1 }); b.put("box", 0xd23b33, { x: 0.16, y: 0.1, z: 0.12, sx: 0.07, sy: 0.006, sz: 0.025, ao: 1 }); return;
    case "spy": return man(b, 0, 0, 0, mix(color, 0x15171c, 0.6), { weapon: "sword", hood: true, cloak: true });
    case "envoy": man(b, 0.05, 0, 0, color, { weapon: "banner", cloak: true }); man(b, -0.12, 0.17, 0, mix(color, 0xffffff, 0.4), { weapon: "none" }); return;
    case "great_person": b.at(0, 0, 0, 0, 1.3, () => man(b, 0, 0, 0, color, { weapon: "staff", cloak: true, helm: 0xf0c65a })); b.put("ring", 0xf6cf5a, { y: 0.012, sx: 0.44, sy: 0.12, sz: 0.44, glow: 0.35 }); return;
    default: return foot({ weapon: "none" });
  }
}

export class Figures {
  private cache = new Map<string, THREE.BufferGeometry>();
  private defs = new Map<string, UnitDef>();
  private rs: Ruleset;
  constructor(rs: Ruleset) {
    this.rs = rs;
    for (const u of rs.src.units.unit) this.defs.set(u.id, u);
    for (const c of Object.values(rs.src.civs)) for (const u of c.unit) this.defs.set(u.id, u);
  }
  def = (id: string) => this.defs.get(id);
  geometry(kind: string, color: number, men: number, afloat: boolean, level: Level = 0) {
    const key = `${kind}|${color}|${men}|${afloat}|${level}`;
    let g = this.cache.get(key);
    if (!g) {
      const b = new Builder(level), d = this.defs.get(kind); b.doll = true;
      if (afloat) {
        const q = { y: -0.05, sx: 0.8, sy: 0.12, sz: 0.4 };
        b.put("hull", 0x8a5e3a, q); b.put("deck", 0xc39a68, { ...q, ao: 1 }); b.put("bulwark", color, { ...q, ao: 1 });
        b.put("taper", WOOD, { x: -0.22, y: 0.05, sx: 0.024, sy: 0.6, sz: 0.024 }); b.put("cyl", WOOD, { x: -0.21, y: 0.59, z: -0.17, sx: 0.013, sy: 0.34, sz: 0.013, rx: 1.571 });
        b.put("sail", mix(color, 0xffffff, 0.08), { x: -0.2, y: 0.27, sx: 0.13, sy: 0.31, sz: 0.34, sway: 0.18, ao: 0.93 });
        b.still = true;
        if (d) b.at(0.06, 0.072, 0, 0, 0.62, () => model(b, this.rs, d, color, Math.min(men, 3)));
      } else if (d) model(b, this.rs, d, color, men);
      this.cache.set(key, (g = b.build()));
      // Everyone walks on their own, so the model alone says little about where it is drawn.
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.7, 0), 2.4);
      const a = g.attributes.aux.array as Uint8Array; let main = false; for (let i = 2; i < a.length && !main; i += 4) main = a[i] === 0;
      g.userData.main = main;
    }
    return g;
  }
  dispose() { for (const g of this.cache.values()) g.dispose(); }
}
