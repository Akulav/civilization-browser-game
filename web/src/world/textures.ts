// Ground materials: photographed surfaces (CC0, see CREDITS.md) baked so that every layer averages
// to white and a tile's own colour tints it. Relief keeps two slopes and the height.
import * as THREE from "three";
import { SKINS } from "./skins.ts";

const NAMES = ["grass", "steppe", "rock", "sand", "snow", "cobble", "earth", "forest", "strata"] as const;
type Name = (typeof NAMES)[number];
export const LAYER = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<Name, number>;
let made: { size: number; color: THREE.DataArrayTexture; relief: THREE.DataArrayTexture } | null = null;

const image = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
/** The textures exist at once, plain grey, and fill in when the pictures arrive. */
export function groundTextures(size: number) {
  if (made?.size === size) return made;
  made?.color.dispose(); made?.relief.dispose();
  const S = size, N = S * S * 4;
  const tex = () => { const t = new THREE.DataArrayTexture(new Uint8Array(N * NAMES.length).fill(127), S, S, NAMES.length); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 12; t.needsUpdate = true; return t; };
  const own = (made = { size, color: tex(), relief: tex() });
  const pen = document.createElement("canvas"); pen.width = pen.height = S;
  const g = pen.getContext("2d", { willReadFrequently: true })!;
  const read = (i: HTMLImageElement) => { g.drawImage(i, 0, 0, S, S); return g.getImageData(0, 0, S, S).data; };
  void Promise.all(NAMES.map(async (n, l) => {
    const [c, r] = await Promise.all([image(`/ground/${n}_c.webp`), image(`/ground/${n}_n.webp`)]), a = read(c).slice(), b = read(r);
    for (let i = 3; i < N; i += 4) a[i] = b[i - 1];
    (own.color.image.data as Uint8Array).set(a, l * N); (own.relief.image.data as Uint8Array).set(b, l * N);
  })).then(() => { own.color.needsUpdate = own.relief.needsUpdate = true; }).catch((e) => console.warn("Ground pictures did not load", e));
  return own;
}

let worn: { size: number; tex: { color: THREE.DataArrayTexture; relief: THREE.DataArrayTexture } } | null = null;
/** The same for whatever people make: stone, boards, tiles, cloth. */
export function skinTextures(size: number) {
  if (worn?.size === size) return worn.tex;
  worn?.tex.color.dispose(); worn?.tex.relief.dispose();
  const S = size, N = S * S * 4, blank = (fill: number[]) => { const d = new Uint8Array(N * SKINS.length); for (let i = 0; i < d.length; i += 4) d.set(fill, i); const t = new THREE.DataArrayTexture(d, S, S, SKINS.length); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; };
  const tex = { color: blank([127, 127, 127, 255]), relief: blank([127, 127, 160, 255]) }; worn = { size, tex };
  const pen = document.createElement("canvas"); pen.width = pen.height = S;
  const g = pen.getContext("2d", { willReadFrequently: true })!, read = (i: HTMLImageElement) => { g.drawImage(i, 0, 0, S, S); return g.getImageData(0, 0, S, S).data; };
  void Promise.all(SKINS.map(async (n, l) => { const [c, r] = await Promise.all([image(`/skin/${n}_c.webp`), image(`/skin/${n}_n.webp`)]); (tex.color.image.data as Uint8Array).set(read(c), l * N); (tex.relief.image.data as Uint8Array).set(read(r), l * N); }))
    .then(() => { tex.color.needsUpdate = tex.relief.needsUpdate = true; }).catch((e) => console.warn("Pictures of materials did not load", e));
  return tex;
}

/** The sky that lights everything: a photographed one, with its sun taken out because the game has its own. */
export async function skyLight(r: THREE.WebGLRenderer): Promise<THREE.Texture> {
  const { HDRLoader } = await import("three/examples/jsm/loaders/HDRLoader.js");
  const t = await new HDRLoader().setDataType(THREE.FloatType).loadAsync("/sky.hdr"), d = t.image.data as unknown as Float32Array;
  for (let i = 0; i < d.length; i += 4) { const m = Math.max(d[i], d[i + 1], d[i + 2]); if (m > 1.6) { const k = 1.6 / m; d[i] *= k; d[i + 1] *= k; d[i + 2] *= k; } }
  t.mapping = THREE.EquirectangularReflectionMapping; t.needsUpdate = true;
  const p = new THREE.PMREMGenerator(r), out = p.fromEquirectangular(t).texture;
  p.dispose(); t.dispose();
  return out;
}

/** One picture per town (see Town.paint in site.ts): streets, edge, gardens and walls, seen from above. */
export class TownMaps {
  tex: THREE.DataArrayTexture;
  private slots = new Map<number, number>();
  private free: number[] = [];
  constructor(readonly size: number, private layers = 32) { this.tex = this.make(layers); for (let i = layers - 1; i >= 0; i--) this.free.push(i); }
  private make(n: number) { const S = this.size, t = new THREE.DataArrayTexture(new Uint8Array(S * S * 4 * n).fill(255), S, S, n); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; }
  /** The page kept for a tile; the book grows when it is full. */
  page(tile: number) {
    let p = this.slots.get(tile); if (p !== undefined) return p;
    if (!this.free.length && this.layers < 256) { const old = this.tex, was = old.image.data as Uint8Array, n = Math.min(256, this.layers * 2); this.tex = this.make(n); (this.tex.image.data as Uint8Array).set(was); old.dispose(); for (let i = n - 1; i >= this.layers; i--) this.free.push(i); this.layers = n; }
    p = this.free.pop() ?? 0; this.slots.set(tile, p); return p;
  }
  drop(tile: number) { const p = this.slots.get(tile); if (p !== undefined) { this.slots.delete(tile); this.free.push(p); } }
  put(tile: number, draw: (out: Uint8Array, from: number, n: number) => void) { draw(this.tex.image.data as Uint8Array, this.page(tile) * this.size * this.size * 4, this.size); this.tex.needsUpdate = true; }
  dispose() { this.tex.dispose(); }
}
