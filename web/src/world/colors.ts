// Who wears which colour. The viewer always keeps their own civ's colour; anyone who would look too much
// like someone already on the map moves to another one. "Too much alike" is measured the way eyes see it.
import type { Ruleset, View } from "../types.ts";
import { hexColor, mix } from "./kit.ts";

type Lab = [number, number, number];
const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export function lab(c: number): Lab {
  const r = lin(c >> 16), g = lin((c >> 8) & 255), b = lin(c & 255);
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
}
/** Hue counts for more than brightness, since light and shade already change brightness on the map. */
export function gap(a: number, b: number) { const x = lab(a), y = lab(b); return Math.hypot((x[0] - y[0]) * 0.7, (x[1] - y[1]) * 2, (x[2] - y[2]) * 2); }
export const FAR = 0.25;
/** Strong, clearly different colours for when a civ's own two are taken. */
const SPARE = [0x2458e8, 0xffd21f, 0x8f2fd0, 0xff7a12, 0x18c5e8, 0xff4fb0, 0xf2f2ee, 0x23262e, 0xa6ec2c, 0x7a4320, 0x3f9c2f, 0x0f8f7f, 0xe02c2c];

/** `held` remembers what everyone wore before, so nobody changes colour in the middle of a match. */
export function palette(rs: Ruleset, v: View, held: Map<number, number>): number[] {
  const me = v.pov === null ? undefined : v.players[v.pov], out = v.players.map((p) => {
    if (p.kind === "free") return 0x6e6a63;
    if (p.kind === "ancient") return 0x2f5f63;
    if (p.kind === "minor") return p.minor ? mix(hexColor(rs.src.minors.kind.find((k) => k.id === p.minor!.kind)?.color ?? "#a8a294"), 0xd8d2c4, 0.35) : 0xa8a294;
    return 0x8d8d8d;
  });
  const major = v.players.filter((p) => p.kind === "major" && p.met && p.civ), used: number[] = [];
  if (me && major.includes(me)) {
    const own = hexColor(rs.src.civs[me.civ].color);
    out[me.id] = own; used.push(own); held.set(me.id, own); }
  for (const p of major) if (p !== me && held.has(p.id)) { out[p.id] = held.get(p.id)!; used.push(out[p.id]); }
  for (const p of major) {
    if (held.has(p.id)) continue;
    const c = rs.src.civs[p.civ], room = (x: number) => used.reduce((n, u) => Math.min(n, gap(x, u)), 9);
    const tries = [hexColor(c.color), hexColor(c.color2), ...SPARE];
    let best = tries.find((x) => room(x) >= FAR);
    best ??= tries.reduce((a, b) => (room(b) > room(a) ? b : a));
    out[p.id] = best; used.push(best); held.set(p.id, best);
  }
  return out;
}
/** The same colour, bright enough to be seen on a dark panel. */
export function onDark(c: number): number { for (let k = 0; k < 8 && lab(c)[0] < 0.5; k++) c = mix(c, 0xdfe6ee, 0.14); return c; }
