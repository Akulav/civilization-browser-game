// The 2D layer over the map: city banners, unit badges, paths and floating numbers.
// Drawn on one canvas at screen resolution so text stays crisp at any zoom.
import { hasArt, stamp } from "../ui/art.ts";
import { iconName, iconPath2D } from "../ui/icons.ts";

export interface Hit { x: number; y: number; w: number; h: number; unit?: number; city?: number }
export interface Banner { id: number; name: string; pop: number; color: string; ink: string; own: boolean; foe: boolean; capital: boolean; hp: number; walls: boolean; progress: number; growth: number; build: string | null; stale: boolean; warn: string | null; selected: boolean; flag?: HTMLImageElement | null }
export interface Badge { id: number; icon: string; color: string; ink: string; hp: number; idle: boolean; own: boolean; foe: boolean; order: string | null; stars: number; selected: boolean; stack: number }

const F = (px: number, w = 700) => `${w} ${px}px "Alegreya Sans", sans-serif`;
export const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
export function inkOn(c: number) {
  const r = c >> 16, g = (c >> 8) & 255, b = c & 255;
  return r * 0.3 + g * 0.59 + b * 0.11 > 150 ? "#17201f" : "#fbf6ea";
}

const flags = new Map<string, HTMLImageElement>();
/** A flag as a picture, once it has loaded. */
export function flagImage(svg?: string): HTMLImageElement | null {
  if (!svg) return null;
  let i = flags.get(svg);
  if (!i) { i = new Image(120, 80); i.src = `data:image/svg+xml,${encodeURIComponent(svg.replace("<svg ", "<svg width='120' height='80' preserveAspectRatio='none' "))}`; flags.set(svg, i); }
  return i.complete && i.naturalWidth ? i : null;
}

/** Rim and face of the plate under a resource. */
const PLATES: Record<string, [string, string]> = { luxury: ["#e07af0", "#4b2358"], strategic: ["#ff8a3a", "#4a2a18"], bonus: ["#9be05a", "#24452a"], site: ["#ffd95a", "#4d3d18"] };

export class Labels {
  hits: Hit[] = [];
  readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  constructor(readonly canvas: HTMLCanvasElement) { this.ctx = canvas.getContext("2d")!; }
  begin(w: number, h: number) {
    this.dpr = Math.min(2, devicePixelRatio || 1);
    const W = Math.round(w * this.dpr), H = Math.round(h * this.dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
    this.hits = [];
  }
  icon(id: string, x: number, y: number, size: number, color: string) {
    const c = this.ctx;
    c.save();
    c.translate(x - size / 2, y - size / 2);
    c.scale(size / 24, size / 24);
    c.fillStyle = color;
    c.fill(iconPath2D(id), "evenodd");
    c.restore();
  }
  /** The full-colour drawing where there is one, else the plain glyph in `color`. */
  art(id: string, x: number, y: number, size: number, color: string) {
    const n = iconName(id);
    if (!hasArt(n)) return this.icon(id, x, y, size, color);
    this.ctx.drawImage(stamp(n, size * this.dpr), x - size / 2, y - size / 2, size, size);
  }
  /** A tile's yields: a sign and its number for each, two to a row, on a dark plate that any ground shows up against. */
  worth(y: number[], x: number, yy: number, s: number) {
    const c = this.ctx, l = y.map((v, i) => [i, v]).filter(([, v]) => v > 0); if (!l.length) return;
    const per = l.length > 3 ? 2 : l.length, rows = Math.ceil(l.length / per), cw = s * 1.72, W = per * cw + s * 0.35, H = rows * s * 1.12 + s * 0.3;
    c.save(); this.round(x - W / 2, yy - H / 2, W, H, s * 0.42); c.fillStyle = "rgba(14,22,22,.74)"; c.fill();
    c.font = F(s * 0.98, 800); c.textAlign = "left"; c.textBaseline = "middle";
    l.forEach(([i, v], k) => {
      const r = Math.floor(k / per), X = x - (Math.min(per, l.length - r * per) * cw) / 2 + (k % per) * cw, Y = yy + (r - (rows - 1) / 2) * s * 1.12;
      this.art(["food", "production", "gold", "science", "culture", "influence"][i], X + s * 0.52, Y, s, "#fff"); c.fillStyle = "#fff"; c.fillText(String(v), X + s * 1.06, Y + s * 0.05);
    });
    c.restore();
  }
  private round(x: number, y: number, w: number, h: number, r: number) {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, r);
  }

  banner(b: Banner, x: number, y: number, k: number) {
    const c = this.ctx, size = Math.round(14 * k);
    c.globalAlpha = b.stale ? 0.62 : 1;
    c.font = F(size, 800);
    const tw = c.measureText(b.name).width, h = size + 9 * k, fw = b.flag ? h * 1.42 : 0, side = h, star = b.capital ? size : 0, right = b.build ? side : 8 * k;
    const w = side + star + tw + 10 * k + right, X = Math.round(x - w / 2), Y = Math.round(y - h);
    c.shadowColor = "rgba(0,0,0,.45)"; c.shadowBlur = 6; c.shadowOffsetY = 2;
    this.round(X, Y, w, h, h * 0.28);
    c.fillStyle = b.color; c.fill();
    c.shadowColor = "transparent";
    if (b.foe) { c.lineWidth = 6; c.strokeStyle = "#2a0705"; c.stroke(); c.lineWidth = 3.4; c.strokeStyle = "#ff3b2a"; c.stroke(); c.fill(); }
    else { c.lineWidth = b.selected ? 2.5 : b.own ? 2 : 1.2; c.strokeStyle = b.selected ? "#ffe9a8" : b.own ? "#fff" : "rgba(10,14,14,.7)"; c.stroke(); }
    // Population, with growth filling from below.
    this.round(X + 2, Y + 2, side - 4, h - 4, h * 0.2);
    c.fillStyle = "rgba(8,14,14,.55)"; c.fill();
    if (b.growth > 0) { c.save(); c.clip(); c.fillStyle = "#6fb045"; c.fillRect(X, Y + h - (h * b.growth) / 100, side, h); c.restore(); }
    c.fillStyle = "#fff"; c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(String(b.pop), X + side / 2, Y + h / 2 + 1);
    if (b.capital) this.icon("star", X + side + star / 2 + 2 * k, Y + h / 2, size * 0.85, b.ink);
    c.fillStyle = b.ink; c.textAlign = "left";
    c.fillText(b.name, X + side + star + 5 * k, Y + h / 2 + 1);
    if (b.flag) { c.save(); this.round(X - fw - 3, Y + 1, fw, h - 2, 3); c.shadowColor = "rgba(0,0,0,.45)"; c.shadowBlur = 5; c.fillStyle = "#111"; c.fill(); c.shadowColor = "transparent"; c.clip(); c.drawImage(b.flag, X - fw - 3, Y + 1, fw, h - 2); c.restore(); }
    if (b.build) {
      const cx = X + w - side / 2, cy = Y + h / 2, r = h / 2 - 3;
      c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = "rgba(8,14,14,.55)"; c.fill();
      c.beginPath(); c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * b.progress) / 100); c.lineWidth = 2.4; c.strokeStyle = "#f0a254"; c.stroke();
      this.art(b.build, cx, cy, r * 1.5, "#fff");
    }
    if (b.hp < 100) {
      c.fillStyle = "rgba(8,14,14,.7)"; c.fillRect(X + 3, Y - 6, w - 6, 4);
      c.fillStyle = b.hp > 60 ? "#7fd06a" : b.hp > 30 ? "#f0c64a" : "#ea5a44"; c.fillRect(X + 3, Y - 6, ((w - 6) * b.hp) / 100, 4);
    }
    if (b.walls) this.art("shield", X - fw - (fw ? 13 : 9) * k, Y + h / 2, size * 1.3, "#e8e2d2");
    if (b.warn) this.art(b.warn, X + w + 11 * k, Y + h / 2, size * 1.35, "#ff9d5c");
    c.globalAlpha = 1;
    this.hits.push({ x: X, y: Y, w, h, city: b.id });
  }

  badge(b: Badge, x: number, y: number, r: number) {
    const c = this.ctx;
    c.globalAlpha = b.idle ? 0.72 : 1;
    // Colour says who, the icon says what, and the outline says whose side: yours is a shield with a white rim,
    // others a disc, and anyone at war with you a red-rimmed, pointed one.
    c.beginPath();
    if (b.foe) { for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 - Math.PI / 2, q = r * (i % 2 ? 1.02 : 1.36); c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } }
    else if (!b.own) c.arc(x, y, r * 1.1, 0, 7);
    else {
      c.moveTo(x - r, y - r * 0.85); c.quadraticCurveTo(x, y - r * 1.15, x + r, y - r * 0.85);
      c.lineTo(x + r, y + r * 0.15); c.quadraticCurveTo(x + r * 0.8, y + r * 0.9, x, y + r * 1.25); c.quadraticCurveTo(x - r * 0.8, y + r * 0.9, x - r, y + r * 0.15);
    }
    c.closePath();
    c.shadowColor = "rgba(0,0,0,.5)"; c.shadowBlur = 5; c.shadowOffsetY = 1.5;
    c.fillStyle = b.color; c.fill();
    c.shadowColor = "transparent"; c.shadowOffsetY = 0; c.lineJoin = "round";
    if (b.foe) { c.fillStyle = "#e8261a"; c.fill(); c.lineWidth = 1.4; c.strokeStyle = "#2a0705"; c.stroke(); c.beginPath(); c.arc(x, y, r * 0.95, 0, 7); c.fillStyle = b.color; c.fill(); c.lineWidth = 1; c.stroke(); }
    else { c.lineWidth = b.selected ? 3 : b.own ? 2 : 1.6; c.strokeStyle = b.selected ? "#ffd84a" : b.own ? "#fff" : "rgba(12,16,16,.85)"; c.stroke(); }
    this.art(b.icon, x, y, r * 1.6, b.ink);
    if (b.hp < 100) {
      const w = r * 2.1;
      c.fillStyle = "rgba(8,14,14,.75)"; c.fillRect(x - w / 2, y + r * 1.35, w, 4);
      c.fillStyle = b.hp > 60 ? "#7fd06a" : b.hp > 30 ? "#f0c64a" : "#ea5a44"; c.fillRect(x - w / 2, y + r * 1.35, (w * b.hp) / 100, 4);
    }
    if (b.order) { c.beginPath(); c.arc(x + r, y + r * 0.6, r * 0.52, 0, 7); c.fillStyle = "#14201f"; c.fill(); this.art(b.order, x + r, y + r * 0.6, r * 0.85, "#ece7d8"); }
    for (let i = 0; i < b.stars; i++) this.icon("star", x - (b.stars - 1) * 4 + i * 8, y - r * 1.35, 9, "#ffd86a");
    if (b.stack > 1) { c.font = F(11, 800); c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#14201f"; c.beginPath(); c.arc(x - r, y + r * 0.6, 7, 0, 7); c.fill(); c.fillStyle = "#ece7d8"; c.fillText(String(b.stack), x - r, y + r * 0.6 + 0.5); }
    c.globalAlpha = 1;
    this.hits.push({ x: x - r - 2, y: y - r * 1.2, w: r * 2 + 4, h: r * 2.5, unit: b.id });
  }

  /** A resource: the plate's shape and colour say which kind it is, the picture says what it is. */
  pin(icon: string, kind: string, x: number, y: number, r: number) {
    const c = this.ctx, [rim, face] = PLATES[kind] ?? PLATES.bonus;
    c.beginPath();
    if (kind === "luxury") { for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; c.lineTo(x + Math.sin(a) * r * 1.34, y - Math.cos(a) * r * 1.34); } }
    else if (kind === "strategic") { for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; c.lineTo(x + Math.sin(a) * r * 1.14, y - Math.cos(a) * r * 1.14); } }
    else if (kind === "site") c.roundRect(x - r * 0.92, y - r * 0.92, r * 1.84, r * 1.84, r * 0.4);
    else c.arc(x, y, r, 0, 7);
    c.closePath(); c.lineJoin = "round";
    c.shadowColor = "rgba(0,0,0,.5)"; c.shadowBlur = 5; c.shadowOffsetY = 1.5;
    c.lineWidth = r * 0.42; c.strokeStyle = "#1a120d"; c.stroke();
    c.shadowColor = "transparent"; c.shadowOffsetY = 0;
    c.lineWidth = r * 0.24; c.strokeStyle = rim; c.stroke();
    c.fillStyle = face; c.fill();
    this.art(icon, x, y, r * 1.62, rim);
  }
  path(pts: ({ x: number; y: number } | null)[], turns: number, hostile: boolean, standing = false) {
    const c = this.ctx, col = hostile ? "#ff7a5c" : standing ? "#9fe0d2" : "#ffe9a8";
    c.lineWidth = 3.5; c.lineCap = "round"; c.setLineDash([1, 9]); c.strokeStyle = col;
    c.beginPath();
    let on = false;
    for (const p of pts) { if (!p) { on = false; continue; } on ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y); on = true; }
    c.stroke(); c.setLineDash([]);
    const e = pts[pts.length - 1];
    if (!e) return;
    c.beginPath(); c.arc(e.x, e.y, 13, 0, 7); c.fillStyle = "rgba(13,22,22,.88)"; c.fill(); c.lineWidth = 2; c.strokeStyle = col; c.stroke();
    if (hostile) return this.icon("sword", e.x, e.y, 15, col);
    c.font = F(15, 800); c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = col; c.fillText(String(Math.max(1, turns)), e.x, e.y + 1);
  }
  float(text: string, color: string, x: number, y: number, age: number, big = false) {
    const c = this.ctx;
    c.globalAlpha = Math.min(1, (1 - age) * 2.2);
    c.font = F((big ? 27 : 19) * (1 + 0.55 * Math.max(0, 1 - age * 7)), 800); c.textAlign = "center"; c.textBaseline = "middle";
    c.lineWidth = big ? 6 : 4; c.lineJoin = "round"; c.strokeStyle = "rgba(8,12,12,.85)"; c.strokeText(text, x, y - age * 42);
    c.fillStyle = color; c.fillText(text, x, y - age * 42);
    c.globalAlpha = 1;
  }
}
