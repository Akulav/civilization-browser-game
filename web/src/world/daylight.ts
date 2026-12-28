// The slow turn of day into night. Everyone who plays together looks at the same clock, so they
// share one sky. Nights are short and moonlit: the map has to stay easy to read.
import * as THREE from "three";

/** How the light falls: sun colour and strength, sky fill, how dark it is, how wild the sea, and how much evening red hangs over the horizon. */
export interface Mood { sun: number; power: number; fill: number; night: number; swell: number; day: number; dusk: number }
export const DAY: Mood = { sun: 0xffe6bd, power: 1, fill: 1, night: 0, swell: 1, day: 0xffffff, dusk: 0 };
/** Seconds from one sunrise to the next. */
export const LENGTH = 960;
/** The hour the menus and still pictures show. */
export const FORENOON = 0.24;
const SET = 0.775, RISE = 0.97;
const HOURS: [number, Partial<Mood>][] = [
  [0, { sun: 0xffb890, power: 0.86, fill: 0.66, night: 0.16, day: 0xe6cccc, dusk: 0.8 }],
  [0.07, { sun: 0xffd6a4, power: 1.05, fill: 0.9, day: 0xfbeee6, dusk: 0.3 }],
  [0.16, {}],
  [0.54, {}],
  [0.65, { sun: 0xffc07a, power: 1.22, fill: 0.84, day: 0xffe6cc, dusk: 0.45 }],
  [0.73, { sun: 0xff9a5e, power: 1.02, fill: 0.62, night: 0.16, day: 0xf0c0ae, dusk: 1 }],
  [SET, { sun: 0xb58cc0, power: 0.1, fill: 0.5, night: 0.6, swell: 0.95, day: 0x9088b8, dusk: 0.6 }],
  [0.825, { sun: 0xb4ccff, power: 0.40, fill: 0.42, night: 0.92, swell: 0.9, day: 0x7890b8 }],
  [0.925, { sun: 0xb4ccff, power: 0.40, fill: 0.42, night: 0.92, swell: 0.9, day: 0x7890b8 }],
  [RISE, { sun: 0xc0a4c8, power: 0.1, fill: 0.5, night: 0.6, swell: 0.95, day: 0x9890b8, dusk: 0.35 }],
];
const A = new THREE.Color(), B = new THREE.Color();
const blend = (a: number, b: number, k: number) => A.setHex(a).lerp(B.setHex(b), k).getHex();

/** What time it is, 0 to 1 from sunrise to sunrise. */
export const hourNow = () => (Date.now() / 1000 / LENGTH) % 1;
/** The light at an hour. */
export function lightAt(h: number): Mood {
  const i = HOURS.findLastIndex(([t]) => t <= h), [t0, m0] = HOURS[i], [t1, m1] = HOURS[i + 1] ?? [1, HOURS[0][1]], a = { ...DAY, ...m0 }, b = { ...DAY, ...m1 }, u = (h - t0) / (t1 - t0), k = u * u * (3 - 2 * u), n = (p: "power" | "fill" | "night" | "swell" | "dusk") => a[p] + (b[p] - a[p]) * k;
  return { sun: blend(a.sun, b.sun, k), day: blend(a.day, b.day, k), power: n("power"), fill: n("fill"), night: n("night"), swell: n("swell"), dusk: n("dusk") };
}
/** Where the sun stands, or the moon while the sun is away. Both cross from left to right, high enough that valleys never drown in shadow. */
export function sunAt(h: number, out: THREE.Vector3): THREE.Vector3 {
  const moon = h >= SET && h < RISE, u = moon ? (h - SET) / (RISE - SET) : ((h + 1 - RISE) % 1) / (SET + 1 - RISE), a = Math.PI * u, up = ((moon ? 34 : 21) + (moon ? 14 : 36) * Math.sin(a)) * (Math.PI / 180);
  const x = -Math.cos(a), z = 0.22 + 0.2 * Math.sin(a), l = Math.hypot(x, z);
  return out.set((x / l) * Math.cos(up), Math.sin(up), (z / l) * Math.cos(up));
}
