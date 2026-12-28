// Room to move: what keeps animals from walking or swimming through one another.
export interface Body { x: number; z: number; yaw: number; s: number }
/** How far a body reaches behind and before its middle, and half its width, at scale 1. */
export type Shape = readonly [back: number, front: number, half: number];
const HORSE: Shape = [-0.13, 0.24, 0.068], COW: Shape = [-0.11, 0.21, 0.09], SHEEP: Shape = [-0.055, 0.105, 0.085], DEER: Shape = [-0.1, 0.17, 0.062];
export const SHAPES: Record<string, Shape> = {
  bay: HORSE, dun: HORSE, black: HORSE, grey: HORSE, cow: COW, ox: COW, bison: [-0.11, 0.18, 0.11], stag: DEER, doe: DEER, sheep: SHEEP, ram: SHEEP, elephant: [-0.12, 0.29, 0.14], fox: [-0.18, 0.14, 0.04],
  // Legs and claws all round: near enough a disc.
  crab: [0.02, 0.02, 0.155], fish: [-0.08, 0.055, 0.025], snapper: [-0.08, 0.055, 0.025], tuna: [-0.14, 0.1, 0.046],
};

const near = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
  const ux = bx - ax, uz = bz - az, l = ux * ux + uz * uz, t = l > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * ux + (pz - az) * uz) / l)) : 0;
  return [px - ax - ux * t, pz - az - uz * t];
};
/** The free space between two bodies (below zero when they overlap) and the way from `b` to `a`. */
export function space(a: Body, b: Body): [gap: number, nx: number, nz: number] {
  const A = SHAPES[(a as any).kind] ?? SHEEP, B = SHAPES[(b as any).kind] ?? SHEEP, ends = (o: Body, S: Shape) => { const c = Math.cos(o.yaw) * o.s, s = -Math.sin(o.yaw) * o.s; return [o.x + c * S[0], o.z + s * S[0], o.x + c * S[1], o.z + s * S[1]]; };
  const [ax, az, cx, cz] = ends(a, A), [bx, bz, dx, dz] = ends(b, B), room = A[2] * a.s + B[2] * b.s;
  const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const crossed = side(ax, az, cx, cz, bx, bz) * side(ax, az, cx, cz, dx, dz) < 0 && side(bx, bz, dx, dz, ax, az) * side(bx, bz, dx, dz, cx, cz) < 0;
  let vx = 0, vz = 0, best = Infinity;
  for (const [x, z, k] of [[...near(ax, az, bx, bz, dx, dz), 1], [...near(cx, cz, bx, bz, dx, dz), 1], [...near(bx, bz, ax, az, cx, cz), -1], [...near(dx, dz, ax, az, cx, cz), -1]]) { const q = Math.hypot(x, z); if (q < best) { best = q; vx = x * k; vz = z * k; } }
  // Bodies that cross are pushed apart along the shortest way out, or from middle to middle if there is none.
  if (crossed) { best = -best; vx = -vx; vz = -vz; }
  const l = Math.hypot(vx, vz);
  if (l < 1e-6) { vx = a.x - b.x || 1e-3; vz = a.z - b.z; const m = Math.hypot(vx, vz); return [best - room, vx / m, vz / m]; }
  return [best - room, vx / l, vz / l];
}
/** What stands on worked land (barns, tents, boats), by tile: middle and half width. Filled in while the land is furnished. */
/** Fishing boats round a tile: angle from its middle, distance, size. */
export const berths = (crabs: boolean): [q: number, d: number, s: number][] => (crabs ? [[1.3, 0.8, 1], [3.4, 0.74, 0.85], [5.15, 0.8, 0.75]] : [[0.5, 0.74, 1], [2.5, 0.74, 0.85], [4.4, 0.73, 0.75]]);
export const FIXED = new Map<number, [x: number, z: number, r: number][]>();
/** Whether the way from one place to another runs through something solid. */
export const barred = (list: [number, number, number][] | undefined, ax: number, az: number, bx: number, bz: number, m = 0.06) => !!list?.some(([x, z, r]) => Math.hypot(...(near(x, z, ax, az, bx, bz) as [number, number])) < r + m);
/** Moves overlapping bodies apart. */
export function part(list: Body[], rounds = 3) {
  for (let n = 0; n < rounds; n++) {
    let calm = true;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j], [gap, nx, nz] = space(a, b); if (gap >= 0) continue;
      const k = -gap * 0.51; a.x += nx * k; a.z += nz * k; b.x -= nx * k; b.z -= nz * k; calm = false;
    }
    if (calm) return;
  }
}

/** A school swims in lanes round a wandering middle. Everybody keeps their lane and their place in it, so nobody meets. */
export interface Lane { r: number; lag: number }
const SCHOOL: Record<string, { lanes: [r: number, n: number][]; long: number }> = { fish: { lanes: [[0.2, 2], [0.31, 3], [0.42, 4], [0.53, 4]], long: 0.3 }, tuna: { lanes: [[0.38, 3], [0.57, 4]], long: 0.5 } };
export const lanes = (id: string): Lane[] => SCHOOL[id].lanes.flatMap(([r, n], l) => Array.from({ length: n }, (_, i) => ({ r, lag: ((i - (n - 1) / 2) * SCHOOL[id].long) / r + (l % 2 ? 0.2 : -0.15) })));
/** Where one fish is at a moment. `wide`: open water, where the school may roam further than between fishing boats. */
export function swim(l: Lane, u: number, turn: number, wide: boolean): [x: number, z: number, yaw: number] {
  const k = wide ? 0.11 : 0.04, far = wide ? 0.1 : 0.03, at = (a: number): [number, number] => { const r = l.r * (1 + k * Math.sin(2 * a + turn)); return [Math.cos(a) * r, Math.sin(a) * r]; };
  const a = u - l.lag, [x, z] = at(a), [x1, z1] = at(a + 0.02);
  return [x + Math.sin(u * 0.37 + turn) * far, z + Math.cos(u * 0.53 + turn) * far, Math.atan2(z - z1, x1 - x)];
}
