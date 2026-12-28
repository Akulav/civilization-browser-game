// The ink drawings on uncharted parts of the map: sea monsters, ships, mountains nobody has
// climbed. Which one goes where depends only on position, so they never hint at the truth.
import * as THREE from "three";
import { stream } from "./noise.ts";

type P = [number, number];
const SIZE = 512, TAU = Math.PI * 2;

export function atlasTexture(): THREE.Texture {
  const cv = document.createElement("canvas");
  cv.width = cv.height = SIZE * 4;
  const c = cv.getContext("2d")!, r = stream(77);
  c.lineCap = c.lineJoin = "round";
  // The alpha channel is the ink; paper shapes wipe out what lies behind them.
  const trace = (p: P[], close = false) => {
    c.beginPath();
    const q = p.map(([x, y]) => [x + (r() - 0.5) * 0.5, y + (r() - 0.5) * 0.5] as P);
    c.moveTo(...q[0]);
    for (let i = 1; i < q.length - 1; i++) c.quadraticCurveTo(q[i][0], q[i][1], (q[i][0] + q[i + 1][0]) / 2, (q[i][1] + q[i + 1][1]) / 2);
    c.lineTo(...q[q.length - 1]);
    if (close) c.closePath();
  };
  /** A quill line: drawn twice, never quite the same. */
  const ink = (p: P[], w = 0.9, a = 0.9) => { for (const k of [1, 0.55]) { trace(p); c.lineWidth = w * k; c.strokeStyle = `rgba(0,0,0,${a * k})`; c.stroke(); } };
  const shape = (p: P[], w = 0.9, fill = 0) => {
    trace(p, true); c.globalCompositeOperation = "destination-out"; c.fillStyle = "#000"; c.fill(); c.globalCompositeOperation = "source-over";
    if (fill) { c.fillStyle = `rgba(0,0,0,${fill})`; c.fill(); }
    c.lineWidth = w; c.strokeStyle = "rgba(0,0,0,.9)"; c.stroke();
  };
  const hatch = (x: number, y: number, dx: number, dy: number, n: number, lx: number, ly: number, a = 0.6) => { for (let i = 0; i < n; i++) { const t = i / Math.max(1, n - 1), k = 0.6 + r() * 0.5; ink([[x + dx * t, y + dy * t], [x + dx * t + lx * k * 0.5 + 0.3, y + dy * t + ly * k * 0.5], [x + dx * t + lx * k, y + dy * t + ly * k]], 0.45, a); } };
  const wave = (x: number, y: number, n: number, s = 3.2, a = 0.6) => { const p: P[] = []; for (let i = 0; i <= n * 4; i++) p.push([x + (i * s) / 2, y - Math.sin((i * Math.PI) / 2) * s * 0.35]); ink(p, 0.6, a); };
  const text = (s: string, x: number, y: number, px: number, bend = 0) => {
    c.fillStyle = "rgba(0,0,0,.86)"; c.font = `italic 700 ${px}px Alegreya, Georgia, serif`; c.textAlign = "center";
    const w = [...s].map((ch) => c.measureText(ch).width + px * 0.12), all = w.reduce((a, b) => a + b, 0);
    let at = -all / 2;
    [...s].forEach((ch, i) => { const m = at + w[i] / 2, u = m / (all / 2); c.save(); c.translate(x + m, y + bend * u * u); c.rotate((bend * u * 2) / (all / 2)); c.fillText(ch, 0, 0); c.restore(); at += w[i]; });
  };
  const peak = (x: number, y: number, w: number, h: number, snow = false) => {
    const top: P = [x + w * 0.04, y - h];
    shape([[x - w / 2, y], [x - w * 0.3, y - h * 0.4], [x - w * 0.12, y - h * 0.74], top, top, [x + w * 0.16, y - h * 0.66], [x + w * 0.27, y - h * 0.45], [x + w / 2, y]], 0.95);
    ink([top, [x + w * 0.0, y - h * 0.7], [x + w * 0.07, y - h * 0.45], [x + w * 0.02, y - h * 0.15]], 0.7);
    for (let i = 0; i < 8; i++) { const t = 0.16 + i * 0.1; ink([[x + w * (0.05 + t * 0.1), y - h * (1 - t)], [x + w * (0.05 + t * 0.44), y - h * (1 - t) + h * 0.13]], 0.5, 0.75); }
    if (snow) ink([[x - w * 0.13, y - h * 0.7], [x - w * 0.05, y - h * 0.76], [x, y - h * 0.66], [x + w * 0.08, y - h * 0.74], [x + w * 0.17, y - h * 0.64]], 0.6);
  };
  const tree = (x: number, y: number, s: number) => {
    ink([[x, y], [x + 0.2, y - s * 0.4]], 0.8);
    const p: P[] = []; for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; p.push([x + Math.cos(a) * s * (0.42 + 0.08 * (i % 2)), y - s * 0.75 + Math.sin(a) * s * 0.42]); }
    shape(p, 0.75); hatch(x + s * 0.05, y - s * 0.98, s * 0.1, s * 0.4, 4, s * 0.2, s * 0.06, 0.6);
  };
  const star = (x: number, y: number, R: number, n: number, k: number, turn = 0) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU - Math.PI / 2 + turn, b = Math.PI / n, tip: P = [x + Math.cos(a) * R, y + Math.sin(a) * R];
      for (const s of [-1, 1]) { c.beginPath(); c.moveTo(x, y); c.lineTo(...tip); c.lineTo(x + Math.cos(a + s * b) * R * k, y + Math.sin(a + s * b) * R * k); c.closePath(); c.lineWidth = 0.6; c.strokeStyle = "rgba(0,0,0,.9)"; if (s > 0) { c.fillStyle = "rgba(0,0,0,.78)"; c.fill(); } c.stroke(); }
    }
  };
  const loop = (x: number, y: number, w: number, h: number) => {
    // One hump of a serpent rising out of the sea.
    shape([[x - w, y], [x - w, y - h * 0.6], [x - w * 0.4, y - h], [x + w * 0.4, y - h], [x + w, y - h * 0.6], [x + w, y], [x + w * 0.55, y], [x + w * 0.5, y - h * 0.35], [x, y - h * 0.56], [x - w * 0.5, y - h * 0.35], [x - w * 0.55, y]], 0.95);
    for (let i = 0; i < 9; i++) { const a = Math.PI * (0.1 + i * 0.1); ink([[x - Math.cos(a) * w * 0.94, y - Math.sin(a) * h * 0.9], [x - Math.cos(a) * w * 0.68, y - Math.sin(a) * h * 0.68]], 0.45, 0.7); }
  };

  const art: (() => void)[] = [
    () => { // sea serpent
      loop(62, 66, 11, 22); loop(82, 66, 7, 13);
      ink([[91, 66], [94, 58], [92, 52], [97, 49]], 1.4); shape([[92, 53], [90, 47], [95, 49], [99, 45], [97, 52]], 0.8, 0.2);
      shape([[40, 66], [39, 50], [34, 40], [35, 30], [28, 27], [18, 31], [9, 33], [10, 37], [19, 37], [12, 41], [20, 42], [27, 40], [28, 50], [30, 66]], 1);
      ink([[35, 30], [40, 25], [39, 32], [44, 31], [40, 37], [45, 40], [40, 43], [45, 49], [40, 51]], 0.9);
      c.beginPath(); c.arc(25, 31.5, 1.2, 0, TAU); c.fillStyle = "#000"; c.fill();
      ink([[10, 35], [5, 33], [2, 35]], 0.6); ink([[5, 33], [2, 31]], 0.6); hatch(30, 44, 1, 18, 7, 6, 1);
      for (const [x, y, n] of [[14, 69, 3], [34, 71, 5], [66, 71, 4], [24, 76, 6], [60, 77, 5]]) wave(x, y, n);
    },
    () => { // galleon
      for (const [x, h] of [[34, 40], [52, 48], [69, 36]]) {
        ink([[x, 64], [x + 0.3, 64 - h]], 1);
        for (const [y, w, k] of [[64 - h * 0.12, 9.5, 0.36], [64 - h * 0.55, 7, 0.3]]) { const H = h * k; shape([[x - w, y], [x - w * 0.8, y - H], [x - w * 0.8, y - H], [x + w * 0.7, y - H], [x + w * 0.7, y - H], [x + w + 3, y - H * 0.45], [x + w, y], [x, y - H * 0.14]], 0.9); hatch(x + w * 0.25, y - H * 0.85, 1.5, H * 0.65, 6, w * 0.5, 0.6); }
        shape([[x, 64 - h], [x + 8, 62.5 - h], [x + 4, 65 - h], [x + 9, 67 - h], [x, 67.5 - h]], 0.6, 0.5);
      }
      shape([[16, 58], [22, 66], [30, 74], [50, 76], [72, 74], [81, 66], [84, 52], [76, 53], [74, 62], [60, 65], [36, 65], [26, 60]], 1.1);
      ink([[24, 67], [50, 71], [80, 66]], 0.7); ink([[27, 71], [50, 74], [77, 70]], 0.5); hatch(33, 67.5, 38, 1, 8, 0.2, 2.6, 0.9);
      ink([[18, 59], [8, 50]], 1); ink([[9, 51], [34, 26]], 0.4); ink([[52, 17], [82, 53]], 0.4);
      for (const [x, y, n] of [[6, 76, 4], [28, 80, 7], [64, 79, 5], [40, 86, 5]]) wave(x, y, n);
    },
    () => { // compass rose
      star(50, 52, 23, 8, 0.36, Math.PI / 8); star(50, 52, 33, 4, 0.26, Math.PI / 4); star(50, 52, 42, 4, 0.2);
      for (const R of [27, 28.6, 12]) { c.beginPath(); c.arc(50, 52, R, 0, TAU); c.lineWidth = 0.6; c.strokeStyle = "rgba(0,0,0,.8)"; c.stroke(); }
      for (let i = 0; i < 64; i++) { const a = (i / 64) * TAU; ink([[50 + Math.cos(a) * 27, 52 + Math.sin(a) * 27], [50 + Math.cos(a) * 28.6, 52 + Math.sin(a) * 28.6]], 0.5); }
      // A lily for north.
      shape([[50, 1], [53, 5], [51.5, 9], [48.5, 9], [47, 5]], 0.7, 0.5); ink([[48.5, 9], [44, 8], [43, 4], [46, 4]], 0.8); ink([[51.5, 9], [56, 8], [57, 4], [54, 4]], 0.8);
    },
    () => { for (const [x, y, w, h] of [[30, 40, 26, 24], [54, 36, 30, 32], [76, 42, 24, 22], [20, 60, 26, 26], [44, 62, 32, 36], [70, 62, 30, 28], [34, 80, 28, 24], [60, 82, 28, 26]]) peak(x, y, w, h, h > 27); },
    () => { const l: P[] = []; for (let i = 0; i < 26; i++) l.push([14 + r() * 72, 28 + r() * 58]); l.sort((a, b) => a[1] - b[1]).forEach(([x, y]) => tree(x, y, 11 + r() * 4)); },
    () => { // whale
      shape([[12, 56], [14, 44], [26, 36], [46, 34], [64, 42], [78, 50], [84, 46], [82, 38], [89, 42], [96, 38], [93, 48], [86, 54], [76, 62], [56, 67], [30, 67], [17, 64]], 1.1);
      ink([[12, 57], [24, 59], [32, 55]], 0.9); hatch(18, 60, 34, 5, 13, 2, 3.4); hatch(30, 38, 36, 9, 14, -1.4, 3.6, 0.55);
      c.beginPath(); c.arc(31, 50, 1.4, 0, TAU); c.fillStyle = "#000"; c.fill(); ink([[27, 47], [31, 45.5], [35, 47]], 0.7); shape([[42, 60], [46, 72], [54, 74], [51, 62]], 0.8);
      for (const s of [-1, 1]) { ink([[30, 35], [30 + s * 2, 22], [30 + s * 8, 17], [30 + s * 13, 24]], 0.9); ink([[30, 34], [30 + s, 20], [30 + s * 4, 13], [30 + s * 7, 16]], 0.7); }
      for (const [x, y, n] of [[4, 70, 5], [34, 73, 6], [66, 68, 5], [22, 79, 6]]) wave(x, y, n);
    },
    () => { text("Terra", 50, 42, 21, 3); text("Incognita", 50, 63, 19, 3); ink([[14, 74], [30, 70], [42, 77], [50, 72], [58, 77], [70, 70], [86, 74]], 0.9); ink([[24, 77], [38, 79], [50, 76], [62, 79], [76, 77]], 0.6); star(50, 82, 4, 6, 0.4); },
    () => { // kraken
      for (const [x, s, h] of [[18, -1, 26], [31, 1, 40], [68, -1, 42], [82, 1, 28]]) {
        const p = (o: number): P[] => [[x + o, 72], [x + o - s * 3, 72 - h * 0.4], [x + o * 0.8 + s * 2, 72 - h * 0.75], [x + o * 0.4 + s * 8, 72 - h], [x + s * 13, 72 - h * 0.86], [x + s * 10, 72 - h * 0.72]];
        shape([...p(-3), ...p(3).reverse()], 0.95); for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(x + 1.6 - s * Math.sin(i) * 1.2, 69 - i * h * 0.11, 0.8, 0, TAU); c.lineWidth = 0.5; c.stroke(); }
      }
      shape([[38, 74], [36, 56], [40, 42], [50, 34], [60, 42], [64, 56], [62, 74]], 1.1); hatch(56, 42, 3, 28, 11, 5, 1.5);
      for (const s of [-1, 1]) { c.beginPath(); c.ellipse(50 + s * 6, 60, 3, 3.8, 0, 0, TAU); c.lineWidth = 0.9; c.stroke(); c.beginPath(); c.arc(50 + s * 6, 60.6, 1.5, 0, TAU); c.fillStyle = "#000"; c.fill(); ink([[50 + s * 2, 55], [50 + s * 10, 53]], 1); }
      for (const [x, y, n] of [[8, 75, 5], [36, 77, 8], [70, 75, 5], [22, 83, 7], [60, 83, 5]]) wave(x, y, n);
    },
    () => { // palm island
      shape([[16, 68], [26, 60], [44, 56], [62, 58], [80, 64], [86, 70], [70, 74], [40, 75], [22, 73]], 1); hatch(26, 71, 52, 0, 16, 1.5, 3); hatch(12, 70, 6, 5, 5, -5, 1, 0.5); hatch(88, 67, -2, 7, 5, 6, 0.5, 0.5);
      for (const [x, y, l, h] of [[42, 60, -6, 28], [56, 61, 7, 22]]) { for (const o of [-0.8, 0.8]) ink([[x + o, y], [x + l * 0.3 + o, y - h * 0.5], [x + l + o * 0.6, y - h]], 0.8); for (let i = 0; i < 7; i++) { const a = -Math.PI * (0.02 + i * 0.16), L = 12; ink([[x + l, y - h], [x + l + Math.cos(a) * L * 0.6, y - h + Math.sin(a) * L * 0.7], [x + l + Math.cos(a) * L, y - h + Math.sin(a) * L * 0.4 + 3]], 1.2); hatch(x + l + Math.cos(a) * 4, y - h + Math.sin(a) * 4, Math.cos(a) * 6, Math.sin(a) * 2, 4, 0.2, 3, 0.7); } }
      ink([[66, 63], [70, 60]], 1.4); ink([[66, 60], [70, 63]], 1.4);
      for (const [x, y, n] of [[10, 80, 5], [44, 82, 7], [74, 79, 4]]) wave(x, y, n);
    },
    () => { // a city from hearsay
      const tower = (x: number, y: number, w: number, h: number, cap: boolean) => { shape([[x, y], [x, y], [x, y - h], [x, y - h], [x + w, y - h], [x + w, y - h], [x + w, y], [x + w, y]], 0.9); hatch(x + w * 0.62, y - h + 1.5, 0, h - 3, Math.round(h / 2.4), w * 0.34, 0.3); if (cap) { shape([[x - 1.5, y - h], [x - 1.5, y - h], [x + w / 2, y - h - w * 1.3], [x + w / 2, y - h - w * 1.3], [x + w + 1.5, y - h], [x + w + 1.5, y - h]], 0.9); hatch(x + w * 0.55, y - h - w * 1.05, w * 0.3, w * 0.9, 5, w * 0.16, 0.6); } else for (let i = 0; i < 3; i++) shape([[x + (i * w) / 2.6, y - h], [x + (i * w) / 2.6, y - h - 2.4], [x + (i * w) / 2.6 + w * 0.2, y - h - 2.4], [x + (i * w) / 2.6 + w * 0.2, y - h]], 0.7); ink([[x + w * 0.35, y - h * 0.6], [x + w * 0.35, y - h * 0.6 - 3]], 1.3); };
      tower(42, 60, 15, 34, true); tower(28, 62, 10, 24, true); tower(62, 62, 11, 27, true); tower(20, 70, 60, 14, false); tower(14, 73, 11, 22, false); tower(75, 73, 11, 22, false);
      shape([[45, 72], [45, 62], [50, 58], [55, 62], [55, 72]], 0.9, 0.7); ink([[8, 74], [30, 76], [60, 75], [92, 74]], 0.8); hatch(14, 77, 70, 1, 18, 2, 2.4, 0.5);
    },
    () => { for (let i = 0; i < 9; i++) wave(8 + ((i * 37) % 60), 18 + i * 8, 2 + (i % 3), 3.4, 0.5); },
    () => { // fish
      for (const [x, y, s] of [[34, 36, 1], [62, 52, -1], [36, 68, 1]]) { shape([[x - 12 * s, y], [x - 5 * s, y - 5.5], [x + 4 * s, y - 5], [x + 11 * s, y - 1], [x + 16 * s, y - 5], [x + 16 * s, y + 5], [x + 11 * s, y + 1], [x + 4 * s, y + 5], [x - 5 * s, y + 5.5]], 0.9); hatch(x - 3 * s, y - 3.4, 9 * s, 1, 5, 0.6 * s, 6); c.beginPath(); c.arc(x - 8 * s, y - 1, 0.9, 0, TAU); c.fillStyle = "#000"; c.fill(); }
      for (const [x, y, n] of [[12, 50, 4], [66, 34, 4], [58, 74, 5], [16, 82, 5]]) wave(x, y, n, 3.2, 0.5);
    },
    () => { // here be dragons
      shape([[20, 62], [30, 54], [44, 52], [54, 44], [56, 32], [50, 27], [41, 31], [36, 29], [44, 22], [54, 18], [62, 23], [66, 34], [64, 48], [70, 58], [82, 60], [91, 52], [93, 60], [84, 68], [68, 69], [44, 68], [30, 66]], 1.05);
      shape([[52, 50], [44, 38], [28, 28], [14, 27], [21, 33], [16, 38], [25, 40], [23, 46], [33, 47], [40, 53]], 0.95); ink([[52, 50], [38, 38], [21, 33]], 0.6); ink([[50, 50], [36, 43], [25, 40]], 0.6);
      c.beginPath(); c.arc(53, 23.6, 1.1, 0, TAU); c.fillStyle = "#000"; c.fill(); ink([[38, 30], [31, 31], [26, 36]], 0.8); ink([[38, 30], [32, 27], [27, 28]], 0.8); hatch(58, 30, 6, 28, 12, 5, 1.2); for (const x of [40, 62]) ink([[x, 67], [x - 2, 74], [x - 6, 75]], 1.3);
      text("Hic sunt dracones", 50, 89, 10.5, 2);
    },
    () => { peak(46, 74, 54, 46); shape([[38, 32], [46, 35], [55, 31], [51, 29], [43, 29]], 0.8, 0.5); for (const [x, y, s] of [[46, 24, 7], [54, 15, 9], [44, 8, 7]]) ink([[x - s, y + 3], [x - s, y - 3], [x, y - 5], [x + s, y - 2], [x + s * 0.7, y + 3], [x, y + 1], [x + 2, y - 2]], 0.8); tree(78, 80, 11); tree(16, 82, 12); peak(80, 66, 22, 18); },
    () => { text("Mare Ignotum", 50, 50, 14.5, -4); for (const [x, y, n] of [[14, 26, 5], [52, 30, 6], [20, 62, 7], [56, 66, 5], [30, 74, 5]]) wave(x, y, n, 3.6); },
    () => { // the north wind
      shape([[34, 24], [52, 20], [66, 30], [68, 42], [72, 48], [67, 52], [68, 58], [62, 64], [50, 70], [36, 64], [28, 50], [28, 34]], 1); ink([[56, 38], [60, 36], [64, 38]], 0.9); c.beginPath(); c.arc(60, 41, 1.3, 0, TAU); c.fillStyle = "#000"; c.fill(); ink([[50, 50], [56, 47], [60, 52], [55, 58], [49, 56]], 0.7);
      for (let i = 0; i < 8; i++) ink([[34 + i * 3, 25 - i * 0.5], [24 + i * 2, 18 + i * 1.5], [20 + i, 28 + i * 3], [27, 32 + i * 3.4]], 0.8); for (let i = 0; i < 5; i++) ink([[70, 54 + i * 0.8], [82, 50 + i * 4], [96, 46 + i * 8]], 0.7, 0.7);
    },
  ];
  art.forEach((f, i) => { c.save(); c.beginPath(); c.rect((i % 4) * SIZE, Math.floor(i / 4) * SIZE, SIZE, SIZE); c.clip(); c.translate((i % 4) * SIZE + SIZE * 0.05, Math.floor(i / 4) * SIZE + SIZE * 0.05); c.scale(SIZE / 111, SIZE / 111); f(); c.restore(); });
  const t = new THREE.CanvasTexture(cv);
  t.flipY = false; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
