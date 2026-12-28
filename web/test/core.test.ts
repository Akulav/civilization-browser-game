import { test } from "node:test";
import assert from "node:assert/strict";
import { Grid } from "../src/world/hex.ts";
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { patch } = await import("../src/net.ts");

test("neighbours are symmetric and wrap in x", () => {
  const g = new Grid(10, 6);
  for (let t = 0; t < 60; t++) for (let d = 0; d < 6; d++) {
    const n = g.neighbor(t, d);
    if (n < 0) continue;
    assert.equal(g.neighbor(n, (d + 3) % 6), t);
    assert.equal(g.distance(t, n), 1);
  }
  assert.equal(g.neighbor(0, 3), 9);
});
test("picking a tile centre returns the tile, on any copy of the world", () => {
  const g = new Grid(10, 6);
  for (let t = 0; t < 60; t++) for (const k of [-1, 0, 2]) assert.equal(g.pick(g.x(t) + 0.2 + k * g.W, g.z(t) - 0.2), t);
});
test("deltas from the server apply in place", () => {
  const v: any = { a: 1, gone: 2, l: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], o: { x: 1 } };
  const out = patch(v, [1, { a: [0, 5], l: [2, { "1": [0, "b"] }, 3, ["t"]], o: [1, { y: [0, 2] }, ["x"]] }, ["gone"]]);
  assert.deepEqual(out, { a: 5, l: [0, "b", 2, "t"], o: { y: 2 } });
});
test("every technology, civic, unit and building has a picture of its own", async () => {
  const { readFileSync, readdirSync } = await import("node:fs"), { hasArt } = await import("../src/ui/art.ts");
  await import("../src/ui/pictures.ts");
  const dir = new URL("../../data/", import.meta.url), read = (f: string) => readFileSync(new URL(f, dir), "utf8");
  const files = ["tech_base.toml", "civics.toml", "units.toml", "buildings.toml", "projects.toml", ...readdirSync(new URL("civs/", dir)).map((f) => `civs/${f}`)], keys: Record<string, string> = { node: "t_", branch: "t_", replace: "t_", unit: "u_", building: "b_", work: "w_" };
  let seen = 0; const bare: string[] = [];
  for (const f of files) for (const part of read(f).split(/^(?=\[\[?)/m)) {
    const head = /^\[\[(\w+)\]\]/.exec(part)?.[1], id = /^id\s*=\s*"(\w+)"/m.exec(part)?.[1], base = /^replaces\s*=\s*"(\w+)"/m.exec(part)?.[1];
    if (!head || !id || !keys[head]) continue;
    seen++; if (!hasArt(keys[head] + id) && !(base && hasArt(keys[head] + base))) bare.push(`${f}: ${id}`);
  }
  assert.deepEqual(bare, []); assert.ok(seen > 280, `only ${seen} found`);
});
test("a school of fish never swims into itself, and crowded animals make room", async () => {
  const { lanes, swim, space, part, SHAPES } = await import("../src/world/crowd.ts");
  for (const [id, s] of [["fish", 1.05 * 1.1], ["tuna", 1.1 * 1.1]] as const) for (const wide of [true, false]) {
    const l = lanes(id);
    for (let t = 0; t < 400; t++) {
      const at = l.map((q, i) => { const [x, z, yaw] = swim({ r: q.r, lag: q.lag + 0.04 * Math.sin(t * 0.1 + i * 2) }, t * 0.09, 3, wide); return { kind: id, x, z, yaw, s }; });
      for (const a of at) { assert.ok(Math.hypot(a.x, a.z) < 0.8); for (const b of at) if (a !== b) assert.ok(space(a, b)[0] > 0, `${id} ${wide} ${t} ${space(a, b)[0]}`); }
    }
  }
  for (const kind of Object.keys(SHAPES)) {
    const herd = Array.from({ length: 5 }, (_, i) => ({ kind, x: Math.cos(i * 2) * 0.1, z: Math.sin(i * 3) * 0.1, yaw: i * 1.3, s: 1 }));
    part(herd, 60);
    for (const a of herd) for (const b of herd) if (a !== b) assert.ok(space(a, b)[0] > -0.004, `${kind} ${space(a, b)[0]}`);
  }
});
