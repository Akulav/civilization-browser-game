// Hex geometry shared by picking, rendering and the minimap. Tile id = row * w + col,
// pointy-top, odd rows shifted right, x wraps. Matches sim_core::hex.
export const SQ3 = Math.sqrt(3);
export class Grid {
  /** World width in units; hex size (centre to corner) is 1. */
  readonly W: number;
  readonly H: number;
  readonly w: number;
  readonly h: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.W = SQ3 * w;
    this.H = 1.5 * (h - 1) + 2;
  }
  col = (t: number) => t % this.w;
  row = (t: number) => Math.floor(t / this.w);
  x = (t: number) => SQ3 * (this.col(t) + (this.row(t) & 1) * 0.5);
  z = (t: number) => 1.5 * this.row(t);
  at(col: number, row: number) {
    if (row < 0 || row >= this.h) return -1;
    return row * this.w + (((col % this.w) + this.w) % this.w);
  }
  /** Directions: E, NE, NW, W, SW, SE. */
  neighbor(t: number, d: number) {
    const r = this.row(t), c = this.col(t), odd = r & 1;
    switch (d) {
      case 0: return this.at(c + 1, r);
      case 1: return this.at(c + odd, r - 1);
      case 2: return this.at(c + odd - 1, r - 1);
      case 3: return this.at(c - 1, r);
      case 4: return this.at(c + odd - 1, r + 1);
      default: return this.at(c + odd, r + 1);
    }
  }
  pick(x: number, z: number) {
    const r0 = Math.round(z / 1.5);
    let best = -1, bd = 9;
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      const c = Math.round(x / SQ3 - (r & 1) * 0.5);
      const t = this.at(c, r);
      if (t < 0) continue;
      const dx = x - SQ3 * (c + (r & 1) * 0.5), dz = z - 1.5 * r, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = t; }
    }
    return bd <= 1.05 ? best : -1;
  }
  /** Shortest signed x offset, across the seam if that is closer. */
  dx(from: number, to: number) {
    let d = (to - from) % this.W;
    if (d > this.W / 2) d -= this.W;
    if (d < -this.W / 2) d += this.W;
    return d;
  }
  distance(a: number, b: number) {
    const ax = (t: number) => { const r = this.row(t); return [this.col(t) - (r - (r & 1)) / 2, r]; };
    const [q1, r1] = ax(a), [q2, r2] = ax(b);
    let best = 1e9;
    for (const s of [-this.w, 0, this.w]) {
      const dq = q2 + s - q1, dr = r2 - r1;
      best = Math.min(best, (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2);
    }
    return best;
  }
}
/** Mid-edge angle for a direction, with z pointing down the screen. */
export const edgeAngle = (d: number) => (-Math.PI / 3) * d;
