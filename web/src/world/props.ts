// Everything that stands on a tile: vegetation, resources, improvements, roads and cities.
// Models are chosen by content id with sensible fallbacks, so new data still shows up.
import { SKERRY } from "./wild.ts";
import { city, straight } from "./cities.ts";
import type { Town } from "./site.ts";
import type { CityV, Ruleset, TileRow } from "../types";
import { SITE } from "../types";
import { Builder, hexColor, mix, PLANT } from "./kit.ts";
import { colossus, type Mega } from "./colossi.ts";
import { FIXED } from "./crowd.ts";
import { BLADE, CORAL, FIR, LEAF, PALM, ROCK, tint } from "./models.ts";
import { lode, marvel, mire, saltPan, seep } from "./marvels.ts";
import { hash, stream, vnoise } from "./noise.ts";
import { bridge, deckAt, furnish, Plan, railEnds, station, track } from "./works.ts";

type Rand = () => number;
/** Ground height at an offset from the tile centre. */
type Ground = (x: number, z: number) => number;

// ---------- vegetation ----------
function conifer(b: Builder, r: Rand, x: number, y: number, z: number, s: number, snow: boolean) {
  const c = mix(0x2f6240, 0x5d9150, r()), k = r();
  b.plant(snow ? "firsnow" : k < 0.5 ? "fir1" : "fir2", x, y, z, r() * 6, s, snow ? [0.84 + k * 0.22, 0.86 + k * 0.2, 0.9 + k * 0.16] : tint(FIR, c), 0.92 + k * 0.3);
}
function broadleaf(b: Builder, r: Rand, x: number, y: number, z: number, s: number, hue = 0) {
  const c = hue || (k => k < 0.1 ? 0x9aa540 : mix(0x47792c, 0x8db348, k))(r()), k = r();
  b.plant(k < 0.36 ? "oak1" : k < 0.7 ? "oak2" : "oak3", x, y, z, r() * 6, s, tint(LEAF, c), 0.9 + r() * 0.25);
}
function palm(b: Builder, r: Rand, x: number, y: number, z: number, s: number) {
  b.plant(r() < 0.5 ? "palm1" : "palm2", x, y, z, r() * 6, s, tint(PALM, mix(0x3f8a50, 0x78b56a, r())));
}
function bush(b: Builder, x: number, y: number, z: number, s: number, c: number) {
  b.plant("bush", x, y, z, x * 37 + z * 19, s, tint(LEAF, c));
}
function rockPile(b: Builder, r: Rand, x: number, y: number, z: number, s: number, c: number, n = 3) {
  for (let i = 0; i < n; i++) b.plant(i % 2 ? "rock2" : "rock1", x + (r() - 0.5) * s, y, z + (r() - 0.5) * s, r() * 6, s * (0.4 + r() * 0.5), tint(ROCK, mix(c, 0x3b3633, r() * 0.35)), 0.7 + r() * 0.6);
  b.plant("pebbles", x, y, z, r() * 6, s * 1.5, tint(ROCK, c));
}

/** A clump of leaning blades. */
function tuft(b: Builder, r: Rand, x: number, y: number, z: number, k: number, color: number) {
  b.plant("reeds", x, y - 0.005, z, r() * 6, 0.13 * k, tint(BLADE, color), 0.85 + r() * 0.5);
}
/** Scatter `n` points that keep clear of the middle, where units stand. */
function scatter(r: Rand, n: number, inner: number, outer: number, f: (x: number, z: number, i: number) => void) {
  for (let i = 0; i < n; i++) {
    const a = ((i + r() * 0.8) / n) * Math.PI * 2, d = inner + (outer - inner) * Math.sqrt(r());
    f(Math.cos(a) * d, Math.sin(a) * d, i);
  }
}

function feature(b: Builder, id: string, r: Rand, g: Ground, cold: boolean, dry: boolean, density: number, clear: boolean, frost: boolean, at: [number, number, number]) {
  const inner = clear ? 0.55 : 0.16, turn = r() * 6.28, lobe = r() * 6.28, lean = (r() - 0.5) * 0.7;
  // A glade, not a ring: its edge wanders, and it opens toward the viewer so that what stands in it is seen.
  const glade = (x: number, z: number) => { const a = Math.atan2(z, x), d = Math.hypot(x, z), front = Math.max(0, Math.cos(a - Math.PI / 2 + lean)); return clear && d < 0.33 + 0.10 * Math.sin(a * 2 + turn) + 0.07 * Math.sin(a * 3 + lobe) + 0.6 * front ** 3; };
  // Trees fill the whole cell, corners too, so that woods join up across cells; thickets and thin spots follow the land, not the grid.
  const wood = (f: (x: number, z: number, i: number) => void) => {
    const n = Math.round((clear ? 74 : 62) * density), u0 = r(), v0 = r();
    for (let i = 0; i < n; i++) {
      const x = (((u0 + i * 0.7548777) % 1) - 0.5) * 1.74 + (r() - 0.5) * 0.09, z = (((v0 + i * 0.5698403) % 1) - 0.5) * 2 + (r() - 0.5) * 0.09;
      if (Math.abs(x) > 0.85 || Math.abs(x) * 0.5 + Math.abs(z) * 0.866 > 0.85 || glade(x, z) || (!clear && Math.hypot(x, z) < inner)) continue;
      if (vnoise((at[0] + x) * 1.9, (at[1] + z) * 1.9, 4096, 57) < 0.27 + 0.10 * r()) continue;
      f(x, z, i);
    }
  };
  switch (id) {
    case "forest":
      wood((x, z) => (cold || r() < 0.3 ? conifer(b, r, x, g(x, z), z, 0.5 + r() * 0.42, frost) : broadleaf(b, r, x, g(x, z), z, 0.52 + r() * 0.42, dry ? mix(0x5f9038, 0x88a345, r()) : 0)));
      break;
    case "jungle":
      wood((x, z, i) => (i % 3 ? broadleaf(b, r, x, g(x, z), z, 0.68 + r() * 0.5, mix(0x2d6a3c, 0x5a9a5a, r())) : palm(b, r, x, g(x, z), z, 1 + r() * 0.4)));
      break;
    case "marsh":
      scatter(r, 6, 0.1, 0.7, (x, z) => mire(b, r, x, z, g));
      scatter(r, Math.round(22 * density), 0.15, 0.82, (x, z) => tuft(b, r, x, g(x, z), z, 1.35, mix(0x6f8a45, 0x9a9a55, r())));
      break;
    case "floodplain":
      scatter(r, Math.round(16 * density), 0.3, 0.85, (x, z) => tuft(b, r, x, g(x, z), z, 1, mix(0x7fae48, 0xb9b45c, r())));
      break;
    case "reef":
      scatter(r, 26, 0.05, 0.85, (x, z, i) => b.plant(["coral", "brain", "weed", "rock1", "coral"][i % 5], x, Math.max(-0.3, g(x, z)), z, r() * 6, 0.13 + r() * 0.15, i % 5 === 2 ? [1, 1, 1] : tint(i % 5 === 3 ? ROCK : CORAL, [0xe08a6a, 0xd9b26a, 0xb8708a, 0xc75f8f, 0xf0c9a8][Math.floor(r() * 5)])));
      break;
    case "kelp":
      scatter(r, Math.round(16 * density) + 4, 0.12, 0.8, (x, z) => { b.plant("weed", x, Math.max(-0.3, g(x, z)), z, r() * 6, 0.24 + r() * 0.14, tint(0x3f7a3c, mix(0x3f6b3a, 0x7a8a3a, r())), 1.15); });
      break;
    case "ice": floes(b, r, at); break;
    case "scrubland":
      scatter(r, Math.round(15 * density), inner * 0.7, 0.85, (x, z, i) => (i % 4 ? tuft(b, r, x, g(x, z), z, 1.1, mix(0xa8a050, 0xc7a75c, r())) : bush(b, x, g(x, z), z, 0.12 + r() * 0.07, mix(0x8a9148, 0xa9994f, r()))));
      break;
    default:
      if (!marvel(b, id, r, g)) scatter(r, 6, 0.3, 0.8, (x, z) => bush(b, x, g(x, z), z, 0.14, 0x6f8f4a));
  }
}

/** Pack ice. One crack pattern runs through the whole world, so plates fit each other across tiles. */
function floes(b: Builder, r: Rand, [X, Z, W]: [number, number, number]) {
  const n = Math.round(W / 0.66), S = W / n, H = S * 0.87, seed = (i: number, j: number): [number, number] => { const k = ((i % n) + n) % n; return [(i + (j & 1) * 0.5 + (hash(k * 3 + 1, j) - 0.5) * 0.75) * S, (j + (hash(k * 5 + 2, j + 90) - 0.5) * 0.75) * H]; };
  const i0 = Math.round(X / S), j0 = Math.round(Z / H);
  for (let i = i0 - 3; i <= i0 + 3; i++) for (let j = j0 - 3; j <= j0 + 3; j++) {
    const [px, pz] = seed(i, j), x = px - X, z = pz - Z;
    if (Math.abs(x) > 0.866 || Math.abs(x) * 0.5 + Math.abs(z) * 0.866 > 0.866) continue;
    const k = ((i % n) + n) % n, q = hash(k + 7, j * 3), cuts: [number, number][] = [];
    for (let a = -2; a <= 2; a++) for (let c = -2; c <= 2; c++) { if (!a && !c) continue; const [ox, oz] = seed(i + a, j + c), dx = ox - px, dz = oz - pz, l = Math.hypot(dx, dz); cuts.push([Math.atan2(dz, dx), l / 2]); }
    const gap = 0.012 + hash(k, j + 5) * 0.03, reach = (th: number, inset: number) => { let m = 0.7; for (const [t, d] of cuts) { const c = Math.cos(th - t); if (c > 0.05) m = Math.min(m, (d - inset) / c); } return m; };
    const plate = (inset: number, thick: number, cx = 0, cz = 0, part = 1) => {
      // Angle 0 of the skin points along z; walk round the polygon the crack pattern leaves.
      const seg = b.level ? 40 : 14, shape = (a: number) => reach(Math.PI / 2 - a, inset) * (1 + 0.025 * Math.sin(a * 9 + q * 20) + 0.018 * Math.sin(a * 17 + q * 50)), X0 = x + cx, Z0 = z + cz, t = (o: number) => part - o;
      b.tube(0xffffff, [[X0, -0.11, Z0, t(0.02), t(0.02), 0x1f8ba3], [X0, -0.025, Z0, t(-0.05), t(-0.05), 0x6fd0de], [X0, 0.0, Z0, t(0), t(0), 0xb4e6f1], [X0, thick * 0.8, Z0, t(0.012), t(0.012), 0xe2f5fb], [X0, thick, Z0, t(0.05), t(0.05), 0xf6fbff]], { side: [1, 0, 0], flat: true, seg, shape, ao: 0.95 });
    };
    if (q < 0.16) { // ground to pieces
      for (let c = 0; c < 7; c++) { const a = c * 0.9 + q * 30, d = c ? reach(a, 0.05) * 0.62 : 0, R = 0.055 + r() * 0.05, e = r() * 6; b.tube(0xffffff, [[x + Math.cos(a) * d, -0.05, z + Math.sin(a) * d, R, R, 0x5fc5d6], [x + Math.cos(a) * d, 0.02, z + Math.sin(a) * d, R * 0.98, R * 0.98, 0xd5f0f8], [x + Math.cos(a) * d, 0.028, z + Math.sin(a) * d, R * 0.85, R * 0.85, 0xf6fbff]], { side: [0, 0, 1], flat: true, seg: 7, shape: (u) => 1 + 0.18 * Math.sin(u * 2 + e) + 0.12 * Math.sin(u * 3 - e) }); }
      continue;
    }
    const thick = 0.022 + q * 0.035;
    plate(gap, thick);
    if (b.level) {
      // Pressure ridge along one crack: broken blocks shoved up on edge.
      const [t, d] = cuts[Math.floor(q * 97) % cuts.length];
      if (d < 0.42 && q > 0.45) for (let c = 0; c < 9; c++) { const u = (c / 8 - 0.5) * 0.42, e = d - gap - 0.05, bx = x + Math.cos(t) * e - Math.sin(t) * u, bz = z + Math.sin(t) * e + Math.cos(t) * u; if (reach(Math.atan2(bz - z, bx - x), gap) < Math.hypot(bx - x, bz - z)) continue; b.put("box", mix(0xe9f7fc, 0x9fdcea, r() * 0.7), { x: bx, y: thick - 0.015, z: bz, sx: 0.05 + r() * 0.04, sy: 0.03 + r() * 0.05, sz: 0.025 + r() * 0.03, ry: -t + (r() - 0.5) * 0.9, rz: (r() - 0.5) * 0.9, ao: 0.95 }); }
      // Hairline cracks that show the blue beneath.
      for (let e = 0; e < 2; e++) { let a = r() * 6, px2 = x, pz2 = z; for (let c = 0; c < 5; c++) { const nx = px2 + Math.cos(a) * 0.055, nz = pz2 + Math.sin(a) * 0.055; if (Math.hypot(nx - x, nz - z) > reach(Math.atan2(nz - z, nx - x), gap + 0.06)) break; b.bone(0xa6dceb, [px2, thick + 0.0005, pz2], [nx, thick + 0.0005, nz], 0.0035, { sz: 0.004, ao: 1 }, "box"); px2 = nx; pz2 = nz; a += (r() - 0.5) * 1.3; } }
    }
    if (q > 0.93) { // a berg frozen in
      const p = r() * 6;
      for (let c = 0; c < 4; c++) {
        const a = p + c * 1.7, d = c ? 0.11 : 0, h = (c ? 0.14 + r() * 0.2 : 0.4 + r() * 0.22), R = c ? 0.1 + r() * 0.04 : 0.15, bx = x + Math.cos(a) * d, bz = z + Math.sin(a) * d, lean = (r() - 0.5) * 0.1, e = r() * 6, n = 5 + (c % 2);
        // Faceted walls: the outline is a true polygon, a little narrower at every ledge.
        b.tube(0xffffff, [[bx, 0, bz, R * 1.1, R * 1.05, 0x8fd6e6], [bx, h * 0.35, bz, R, R * 0.95, 0xc9ecf6], [bx + lean * 0.5, h * 0.7, bz, R * 0.8, R * 0.74, 0xeaf8fd], [bx + lean, h * 0.95, bz + lean * 0.4, R * 0.5, R * 0.42], [bx + lean, h, bz + lean * 0.4, R * 0.36, R * 0.3]], { side: [0, 0, 1], flat: true, seg: b.level ? 30 : 8, ao: 0.95, shape: (q) => Math.cos(Math.PI / n) / Math.cos(((((q + e) % (6.2832 / n)) + 6.2832 / n) % (6.2832 / n)) - Math.PI / n) });
      }
    }
  }
}

// ---------- resources ----------
// Animals are alive and live in wild.ts; here is only what stays put.
function resource(b: Builder, id: string, r: Rand, g: Ground) {
  const ring = (n: number, f: (x: number, y: number, z: number, i: number) => void, i0 = 0.42, i1 = 0.68) => scatter(r, n, i0, i1, (x, z, i) => f(x, g(x, z), z, i));
  const ore = (rock: number, vein: number, glow: number) => lode(b, r, g, rock, vein, glow);
  switch (id) {
    case "wheat": ring(15, (x, y, z) => b.plant("crop", x, y, z, r() * 6, 0.2, tint(BLADE, mix(0xe3bf55, 0xc99a3a, r())))); break;
    case "rice": ring(5, (x, y, z) => { b.put("cyl", 0x5f9fa8, { x, y: y - 0.008, z, sx: 0.3, sy: 0.02, sz: 0.24, ao: 1 }); for (let k = 0; k < 4; k++) b.plant("crop", x + (r() - 0.5) * 0.18, y, z + (r() - 0.5) * 0.14, r() * 6, 0.12, tint(BLADE, 0x8fc455)); }); break;
    case "sugar": ring(16, (x, y, z) => b.plant("reeds", x, y, z, r() * 6, 0.17, tint(BLADE, mix(0x9ac24f, 0xc9d27a, r())), 2)); break;
    case "sheep": case "bison": case "ivory": case "cattle": case "deer": case "horses": case "furs": case "fish": case "tuna": case "whales": break;
    case "crabs": for (const [x, z, s] of SKERRY) {
      b.tube(0xe2cc98, [[x, -0.1, z, s * 1.5, s * 1.7, 0x9c9a78], [x, -0.03, z, s * 1.22, s * 1.35, 0xcdb987], [x, 0.018, z, s * 0.86, s * 0.95], [x, 0.04, z, s * 0.4, s * 0.45]], { side: [0, 0, 1], shape: (a) => 1 + 0.13 * Math.sin(a * 3 + x * 9) + 0.06 * Math.sin(a * 5 + z * 7), seg: b.level ? 26 : 10, mottle: 0.25 });
      for (let k = 0; k < 4; k++) { const a = k * 1.7 + x * 5; b.put("rock", mix(0x7d7568, 0xa39a88, r()), { x: x + Math.cos(a) * s * 1.05, y: -0.045, z: z + Math.sin(a) * s * 1.1, s: 0.07 + r() * 0.07, ry: r() * 6 }); }
    } break;
    case "coral": ring(9, (x, _y, z, i) => { const c = [0xff6f61, 0xff9d6b, 0xe85d9b][i % 3]; b.plant(i % 3 === 2 ? "brain" : "coral", x, Math.max(-0.2, g(x, z)), z, r() * 6, 0.2 + r() * 0.1, tint(CORAL, c)); }, 0.15, 0.58); break;
    case "pearls": ring(4, (x, _y, z, i) => b.at(x, 0, z, r() * 6, 1.25, () => {
      // Open shells on a wet rock, each with its pearl.
      b.put("rock", 0x6f6a66, { y: -0.07, sx: 0.26, sy: 0.1, sz: 0.22 });
      const fan = (tilt: number, inner: number) => { for (let k = -3; k <= 3; k++) { const a = k * 0.3, L = 0.085 - Math.abs(k) * 0.004; b.tube(0x9a7f8e, [[-0.03, 0.028, 0, 0.006, 0.008], [-0.03 + Math.cos(a) * L * 0.5, 0.028 + tilt * L * 0.45, Math.sin(a) * L * 0.55, 0.009, 0.014], [-0.03 + Math.cos(a) * L, 0.028 + tilt * L, Math.sin(a) * L, 0.006, 0.013]], { under: inner }); } };
      fan(0.15, 0x7a6470); fan(1.05, 0xf7e6ec); b.put("ball", 0xfff8f0, { x: 0.004, y: 0.03, s: 0.036 + (i % 2) * 0.006, glow: 0.16, ao: 1 });
    }), 0.15, 0.5); break;
    case "stone": ore(0x9a948a, 0xc3bcae, 0); break;
    case "marble": ore(0xf0ebe3, 0x9aa0a8, 0); break;
    case "iron": ore(0x7a4a3a, 0xb06a4a, 0); break;
    case "copper": ore(0x7d6a58, 0x37b08d, 0.1); break;
    case "gold_ore": ore(0x8a8074, 0xffcf3f, 0.55); break;
    case "silver": ore(0x6f7278, 0xf1f5fa, 0.4); break;
    case "aluminum": ore(0xa66a50, 0xdfe6ea, 0.15); break;
    case "uranium": ore(0x4c5048, 0x8cff4a, 1.3); break;
    case "niter": ore(0xb9ae98, 0xfbf7ea, 0.1); break;
    case "amber": ore(0x7b6a50, 0xffa32e, 0.9); break;
    case "salt": saltPan(b, r, g); break;
    case "coal": ore(0x2b292d, 0x6f7480, 0); break;
    case "gems": lode(b, r, g, 0x8a8078, 0x9a8fb0, 0.05, id); break;
    case "oil": seep(b, r, g); break;
    case "bananas": ring(6, (x, y, z) => { palm(b, r, x, y, z, 0.85); for (let k = 0; k < 3; k++) b.put("ball", 0xf6d33c, { x: x + (r() - 0.5) * 0.08, y: y + 0.29 + r() * 0.05, z: z + 0.03, sx: 0.035, sy: 0.075, sz: 0.035, ao: 1 }); }); break;
    case "dyes": { // three beds of one colour each: indigo, madder and weld
      const hue = [0x5a4fe0, 0xd8337f, 0xf0b428], spin = r() * 6.28;
      scatter(r, 30, 0, 0.27, (x, z, i) => { const a = spin + (i % 3) * 2.09, cx = x * 0.8 + Math.cos(a) * 0.3, cz = z * 0.8 + Math.sin(a) * 0.3; b.plant("flowers", cx, g(cx, cz), cz, r() * 6, 0.15 + r() * 0.05, tint(0xffffff, hue[i % 3])); });
      break;
    }
    case "wine": case "silk": case "spices": case "incense": case "coffee": case "cotton": {
      const [leaf, fruit] = ({ wine: [0x5c8a3a, 0x7a2f63], silk: [0x7aa04a, 0xf2ead8], spices: [0x6f9a3e, 0xd9622e], incense: [0x8a9468, 0xe5d08a], coffee: [0x3f7a3a, 0xc0392b], cotton: [0x7f9a55, 0xffffff] } as Record<string, number[]>)[id];
      ring(8, (x, y, z) => { bush(b, x, y, z, 0.15, leaf); for (let k = 0; k < 3; k++) b.put("ball", fruit, { x: x + (r() - 0.5) * 0.1, y: y + 0.05 + r() * 0.04, z: z + (r() - 0.5) * 0.1, s: 0.04 }); });
      break;
    }
    default: rockPile(b, r, 0.45, g(0.45, -0.3), -0.3, 0.25, 0xb9a06a, 3);
  }
}

function ruins(b: Builder, r: Rand, g: Ground) {
  scatter(r, 5, 0.28, 0.5, (x, z, i) => {
    b.put("cyl", 0xcfc4ae, { x, y: g(x, z) - 0.02, z, sx: 0.09, sy: i % 2 ? 0.36 : 0.17, sz: 0.09, rz: i === 3 ? 0.35 : 0 });
    if (i % 2) b.put("box", 0xdcd2bd, { x, y: g(x, z) + 0.33, z, sx: 0.14, sy: 0.04, sz: 0.14 });
  });
  b.put("rock", 0xffd98a, { y: g(0, 0) + 0.06, sx: 0.12, sy: 0.16, sz: 0.12, glow: 1.1, ao: 1 });
}

// ---------- one tile ----------
export interface TileInfo { t: number; /** Mega projects on this tile. */ mega: Mega[]; /** Near the poles, where the sea is too cold for coral. */ polar: boolean; /** Ways that cross a river which the neighbour knows about. */ over: number; /** Where the tile is, and how wide the world. */ at: [number, number, number]; row: TileRow; /** Whether bridges are stone yet. */ stone: boolean; /** What the ground shader knows about it, and the use of its six neighbours. */ work: [number, number, number, number]; near: number[]; /** Neighbours with a town in them, and whose colour flies there. */ towns: number[]; flag: number; city: { c: CityV; style: string; roof: number; color: number; wonders: number; site: Town } | null }

const HERD = /^(sheep|bison|ivory|cattle|deer|horses|furs)$/;
let after: (() => void) | null = null;
export function tileProps(b: Builder, rs: Ruleset, i: TileInfo, g: Ground, density: number, grass: number) { after = null; dressTile(b, rs, i, g, density, grass); (after as (() => void) | null)?.(); }
function dressTile(b: Builder, rs: Ruleset, i: TileInfo, g: Ground, density: number, grass: number) {
  const te = rs.src.terrain, [ter, elev, feat, res, imp, flags] = i.row;
  const r = stream(i.t * 7919 + 13), T = te.terrain[ter].id, water = te.terrain[ter].water;
  const cold = T === "tundra" || T === "snow", dry = T === "plains" || T === "desert";
  const plan = new Plan(i.work, i.near);
  // A bridge wherever the road crosses a river; the tile on the near side builds it.
  if (!water && !plan.broken) for (let d = 0; d < 3; d++) if (plan.mask & (1 << d) && (i.row[7] >> d) & 1) bridge(b, g, d, i.stone);
  for (const m of i.mega) { const was = b.grows; b.grows = null; colossus(b, m, g, (x, z) => plan.road(x, z)); b.grows = was; }
  if (i.city) return city(b, i.city, g);
  if (plan.line && !water) {
    const spans = [0, 1, 2, 3, 4, 5].filter((d) => plan.mask & (1 << d) && (d < 3 ? (i.row[7] >> d) & 1 : i.over & (1 << d))), bed: Ground = (x, z) => { let y = g(x, z); for (const d of spans) { const q = deckAt(g, d, i.stone, x, z); if (q !== null) y = Math.max(y, q); } return y; };
    track(b, plan.line, bed);
    for (const d of i.towns) if (railEnds(plan.line).includes(d) && !spans.includes(d)) station(b, g, d, i.flag);
  }
  const busy = imp >= 0 || plan.mask > 0, worked = plan.use > 0, off = (x: number, z: number, m = 0.09) => plan.road(x, z) > m && (!worked || (plan.use < 4 && plan.use !== 3 ? plan.inside(x, z) < -0.02 : plan.use === 3 ? plan.inside(x, z) < 0.35 && Math.hypot(x, z) > 0.3 : Math.hypot(x, z) > 0.72));
  if (feat >= 0 && te.feature[feat].natural_wonder) { feature(b, te.feature[feat].id, r, g, cold, dry, 1, false, false, i.at); return; }
  if (feat >= 0) feature(b, te.feature[feat].id, r, g, cold, dry, density, busy || res >= 0, T === "snow", i.at);
  // Crops, orchards and pits stand in for the wild plants and outcrops that were there.
  if (res >= 0 && !(plan.use === 1 || plan.use === 2 || plan.use === 5) || (res >= 0 && plan.ruined)) resource(b, te.resource[res].id, r, g);
  FIXED.set(i.t, []);
  // Animals walk round what grows and lies here as well.
  if (HERD.test(te.resource[res]?.id ?? "")) { const [ox, oz] = b.origin, from = new Map([...b.plants].map(([k, l]) => [k, l.length])); after = () => { for (const [name, l] of b.plants) if (/^(oak|palm|fir|cypress|bush|rock|cactus)/.test(name)) for (let q = from.get(name) ?? 0; q < l.length; q += PLANT) FIXED.get(i.t)!.push([l[q] - ox, l[q + 2] - oz, /bush|rock/.test(name) ? l[q + 4] * 0.42 : 0.03 + l[q + 4] * 0.05]); }; }
  if (imp >= 0) furnish(b, te.improvement[imp].id, te.resource[res]?.id ?? "", r, g, plan, water, density, (x, y, z, s) => broadleaf(b, r, x, y, z, s), (x, z, q) => FIXED.get(i.t)!.push([x, z, q]));
  if (flags & SITE) ruins(b, r, g);
  if (water) {
    // Life on the seabed, where the light still reaches it.
    if (!te.terrain[ter].deep) scatter(r, Math.round(30 * density), 0.05, 0.95, (x, z) => {
      const y = g(x, z), c = r(); let k = r(); if (i.polar && k > 0.5 && k < 0.9 && !(k > 0.7 && k < 0.78)) k = k < 0.62 ? 0.75 : k < 0.7 ? 0.95 : 0.3;
      if (y > -0.09) { if (y < 0.03 && y > -0.05) b.plant("pebbles", x, y, z, r() * 6, 0.12, tint(ROCK, 0xb9a384)); return; }
      // Reefs and meadows: life gathers in patches and leaves the sand between them bare.
      const wx = i.at[0] + x, wz = i.at[1] + z, patch = vnoise(wx * 1.4, wz * 1.4, 4096, 71); if (patch < 0.47 && k > 0.12) return;
      const s = Math.min(0.2, -y * 0.75);
      if (k < 0.5) b.plant("weed", x, y, z, r() * 6, s, tint(0x3f7a3c, mix(0x2f6a3a, 0x6f7a30, c)), 0.9 + c * 0.5);
      else if (k < 0.62) b.plant("coral", x, y, z, r() * 6, s, tint(CORAL, [0xd07a68, 0xb86a80, 0xd8b070][Math.floor(c * 3)]));
      else if (k < 0.7) b.plant("brain", x, y, z, r() * 6, s * 0.4, tint(CORAL, mix(0x8f6a4c, 0xa89a62, c)));
      else if (k < 0.78) b.plant("rock1", x, y, z, r() * 6, s * 0.7, tint(ROCK, 0x8d8468));
      else if (k < 0.9) b.plant("coral", x, y, z, r() * 6, s * 1.1, tint(CORAL, [0xff8a5c, 0xe85d8b, 0xf2c14e, 0x9a6fd0][Math.floor(c * 4)]));
      else b.plant("pebbles", x, y, z, r() * 6, 0.2, tint(ROCK, 0xa89878));
    });
    return;
  }
  // Grass, thick in the meadows and thin on the steppe.
  const lush = T === "grassland" ? 1 : T === "plains" ? 0.75 : T === "tundra" ? 0.35 : 0, own = stream(i.t * 131 + 7);
  const spring = feat >= 0 && te.feature[feat].id === "geothermal";
  if (lush && elev < 2) for (let k = Math.round(grass * lush); k > 0; k--) {
    const x = (own() - 0.5) * 1.72, z = (own() - 0.5) * 1.8, y = g(x, z);
    if (y < 0.13 || Math.abs(x) * 0.5 + Math.abs(z) * 0.866 > 0.88 || (busy && !off(x, z, 0.075)) || (spring && Math.hypot(x, z) < 0.74)) continue;
    const c = T === "grassland" ? mix(0x6f8f3c, 0x9aae50, own()) : T === "plains" ? mix(0xa39a50, 0xc4b468, own()) : mix(0x7f8c5c, 0xa6a678, own());
    b.plant(T === "grassland" && own() < 0.12 ? "fern" : "grass", x, y - 0.004, z, own() * 6, 0.11 + own() * 0.09, tint(BLADE, c), 0.55 + own() * 0.4);
  }
  scatter(own, Math.round(5 * density), 0.2, 0.9, (x, z) => { const y = g(x, z); if (y > 0.05 && T !== "snow" && (!worked || plan.use > 3)) b.plant("pebbles", x, y, z, own() * 6, 0.09 + own() * 0.1, tint(ROCK, T === "desert" ? 0xc09a68 : 0x9a9284)); });
  // Flowers come in drifts, each drift of one colour.
  if ((T === "grassland" || T === "plains") && elev < 2 && !worked && feat < 0) { const X = i.at[0], Z = i.at[1], drift = vnoise(X * 0.5, Z * 0.5, 4096, 91), hue = [0xf4f0e0, 0xf0d060, 0xe07ab0, 0x9a8ae0, 0xe8604a][Math.floor(hash(Math.round(X / 5), Math.round(Z / 5), 17) * 5)]; if (drift > 0.55) scatter(own, Math.round(7 * density), 0.05, 0.86, (x, z) => { const y = g(x, z); if (y > 0.1 && off(x, z, 0.1)) b.plant("flowers", x, y, z, own() * 6, 0.075 + own() * 0.045, tint(0xffffff, hue)); }); }
  // A little life on otherwise empty ground.
  const extra = Math.round((elev === 2 ? 5 : 4) * density);
  // Where a herd grazes, the middle stays open.
  const grazed = res >= 0 && /sheep|bison|ivory|cattle|deer|horses|furs/.test(te.resource[res].id);
  scatter(r, extra, grazed ? 0.78 : 0.5, 0.9, (x, z) => {
    const y = g(x, z), k = r();
    if (y < 0.08 || (busy && !off(x, z, 0.14))) return;
    if (elev === 2) { if (y < 0.62 && y > 0.2 && k < 0.5) conifer(b, r, x, y, z, 0.4 + 0.25 * k, T === "snow"); }
    else if (T === "desert") k < 0.3 ? b.plant("cactus", x, y, z, r() * 6, 0.2) : k < 0.55 && rockPile(b, r, x, y, z, 0.1, 0xb8905e, 2);
    else if (cold) {
      // Trees keep each other company up here: small stands, and wide empty snow between them.
      const stand = vnoise((i.at[0] + x) * 0.55, (i.at[1] + z) * 0.55, 4096, 83); if (T === "snow" ? stand > 0.66 : stand > 0.5) { conifer(b, r, x, y, z, 0.42 + 0.3 * k, T === "snow"); if (k < 0.7) conifer(b, r, x + 0.13, g(x + 0.13, z + 0.08), z + 0.08, 0.34 + 0.2 * k, T === "snow"); }
      else if (T !== "snow" && k < 0.4) rockPile(b, r, x, y, z, 0.1, 0x8b8a88, 2);
      else if (T === "snow" && k < 0.07) { const s = 0.1 + r() * 0.1; for (let q = 0; q < 4; q++) b.put("rock", mix(0xd6ecf6, 0x8fc4de, r()), { x: x + (r() - 0.5) * s * 1.6, y: y - 0.03, z: z + (r() - 0.5) * s * 1.6, sx: s * (0.5 + r() * 0.6), sy: s * (0.8 + r() * 1.4), sz: s * (0.5 + r() * 0.6), ry: r() * 6, rz: (r() - 0.5) * 0.7 }); }
    }
    else if (k < 0.2) broadleaf(b, r, x, y, z, 0.6, dry ? 0x9a9a45 : 0);
    else if (k < 0.6) bush(b, x, y, z, 0.09 + r() * 0.05, dry ? 0xa3a04c : 0x6d9a44);
    else if (k < 0.8) b.plant("flowers", x, y, z, r() * 6, 0.16, tint(0xffffff, [0xf4f0e0, 0xf0d060, 0xd880b0, 0x9a8ae0][Math.floor(r() * 4)]));
  });
}
export { straight };
export const civColor = (rs: Ruleset, civ: string) => hexColor(rs.src.civs[civ]?.color ?? "#9a9284");
