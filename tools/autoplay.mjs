// Plays a seat with very simple choices, through the same API and socket a browser uses.
// node tools/autoplay.mjs <match id | new | new:rome> <turns> [http://127.0.0.1:8080]
// "new" opens a quick solo match against relaxed bots first.
// Signs in with a throwaway account (tools/account.mjs). Handy for reaching the late game and for smoke-testing a server.
import { patch } from "../web/src/net.patch.ts";
import { signIn } from "./account.mjs";
let [match, turns = "50", base = "http://127.0.0.1:8080"] = process.argv.slice(2);
const token = await signIn(base);
if (match.startsWith("new")) {
  const call = async (path, body) => { const r = await (await fetch(`${base}/api${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json(); if (r.error) throw new Error(r.error); return r; };
  const { lobby } = await call("/lobbies", { settings: { name: "Autoplay", map_size: "small", speed: "quick", public: false }, bots: 3 }), id = lobby.id ?? lobby;
  if (match.includes(":")) await call(`/lobbies/${id}`, { type: "civ", civ: match.split(":")[1] });
  for (const slot of [1, 2, 3]) await call(`/lobbies/${id}`, { type: "slot", slot, kind: "bot", difficulty: "settler" });
  match = (await call(`/lobbies/${id}`, { type: "start" })).match;
  console.log("match", match);
}
const ws = new WebSocket(base.replace("http", "ws") + "/ws"), waits = new Map(), errors = new Map();
let view, seat, key = 0, wake = () => {};
const send = (o) => ws.send(JSON.stringify(o));
const cmd = (command) => new Promise((r) => { const k = `auto-${Date.now()}-${key++}`; waits.set(k, r); send({ t: "cmd", match, key: k, command }); });
const ask = (q) => new Promise((r) => { const id = ++key; waits.set(id, r); send({ t: "query", match, id, q }); });
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.t === "hello") send({ t: "join", match });
  else if (m.t === "state") { view = m.view; seat = m.seat; wake(); }
  else if (m.t === "update") { view = patch(view, m.d); wake(); }
  else if (m.t === "ack") { if (!m.ok) errors.set(m.error, (errors.get(m.error) ?? 0) + 1); waits.get(m.key)?.(m.ok); waits.delete(m.key); }
  else if (m.t === "answer") { waits.get(m.id)?.(m.ok ? m.data : null); waits.delete(m.id); }
  else if (m.t === "join_failed") { console.error(m.error); process.exit(1); }
};
await new Promise((r) => { ws.onopen = () => { send({ t: "auth", token }); r(); }; });
while (!view) await new Promise((r) => { wake = r; });
const { src, trees } = await (await fetch(`${base}/api/ruleset/${view.ruleset_hash}`)).json();
const defs = [src.units.unit, ...Object.values(src.civs).map((c) => c.unit)].flat(), cls = (u) => defs.find((d) => d.id === u.kind)?.class;
const stop = view.turn + +turns;
const mine = (o) => Object.values(o).filter((x) => x.owner === seat), dist = (a, b) => { const x = Math.abs((a % view.w) - (b % view.w)); return Math.max(Math.min(x, view.w - x), Math.abs(Math.floor(a / view.w) - Math.floor(b / view.w))); };
while (view.turn < stop && !view.outcome) {
  const me = view.players[seat], turn = view.turn;
  if (!me.alive) break;
  if (!me.ready) {
    for (const t of ["tech", "civic"]) if (!me[t].current) { const n = trees[me.civ][t].filter((n) => !me[t].known.includes(n.id)).sort((a, b) => a.cost - b.cost)[0]; if (n) await cmd({ type: "research", tree: t, node: n.id }); }
    for (const d of view.deals.filter((d) => d.to === seat && !d.accepted)) await cmd({ type: "respond", deal: d.id, accept: d.give.length >= d.take.length });
    if (view.congress.session && !view.congress.session.voted.includes(seat)) await cmd({ type: "vote", support: false, target: null, votes: 0 });
    for (const c of mine(view.cities)) {
      if (c.owner !== seat || !c.queue || c.queue.length) continue; // it may fall while we are busy
      const i = await ask({ type: "city", city: c.id }), opts = i?.options.filter((o) => o.turns < 40) ?? [], have = (k) => mine(view.units).filter((u) => cls(u) === k).length, n = mine(view.cities).length;
      const unit = (k) => opts.filter((o) => o.item.t === "unit" && defs.find((d) => d.id === o.item.id)?.class === k).pop();
      const pick = (have("vanguard") < n && unit("vanguard")) || (n < 7 && !have("settler") && c.pop > 1 && unit("settler")) || (have("builder") < n && unit("builder")) || (have("ranged") < n / 2 && unit("ranged")) || (have("trader") < 2 && unit("trader")) || (have("spy") < 2 && unit("spy")) || opts.filter((o) => o.item.t === "building").sort((a, b) => a.turns - b.turns)[0] || opts[0];
      if (pick) await cmd({ type: "queue", city: c.id, items: [pick.item] });
    }
    for (const u of mine(view.units)) {
      if (u.choices?.length) await cmd({ type: "promote", unit: u.id, promotion: u.choices[0] });
      if ((u.moves ?? 0) <= 0 || u.order) continue;
      const k = cls(u), r = await ask({ type: "reach", unit: u.id });
      if (!r) continue;
      if (r.targets.length) { const p = await ask({ type: "preview", unit: u.id, target: r.targets[0] }); if (p && p.deals.avg >= p.takes.avg * 0.8) { await cmd({ type: "attack", unit: u.id, target: r.targets[0] }); continue; } }
      if (k === "settler") { const near = Math.min(99, ...Object.values(view.cities).map((c) => dist(c.tile, u.tile))); if (r.settle === null && (near > 3 || !mine(view.cities).length)) { await cmd({ type: "found", unit: u.id }); continue; } }
      if (k === "builder" && r.improve.length && view.tiles[u.tile][4] < 0) { await cmd({ type: "improve", unit: u.id, improvement: r.improve[0] }); continue; }
      if (k === "trader") { const q = await ask({ type: "routes", unit: u.id }); if (q?.routes.length) { await cmd({ type: "trade_route", unit: u.id, city: q.routes.at(-1).city }); continue; } }
      if (k === "spy") continue;
      if (k === "recon") { await cmd({ type: "explore", unit: u.id }); continue; }
      if (["settler", "builder"].includes(k) && r.tiles.length) { const t = r.tiles[Math.floor(Math.random() * r.tiles.length)]; if (k === "settler" || view.tiles[t][8] === seat) await cmd({ type: "move", unit: u.id, to: t }); continue; }
      await cmd({ type: "fortify", unit: u.id });
    }
    await cmd({ type: "end_turn" });
  }
  const t0 = Date.now();
  while (view.turn === turn && !view.outcome && Date.now() - t0 < 60000) await new Promise((r) => { wake = r; setTimeout(r, 400); });
  if (view.turn === turn && !view.outcome) { console.error(`turn ${turn} did not advance`); break; }
}
const me = view.players[seat];
console.log(`turn ${view.turn}, ${mine(view.cities).length} cities, ${mine(view.units).length} units, score ${me.score}, met ${view.players.filter((p) => p.met && p.id !== seat).map((p) => p.name).join(", ")}`, view.outcome ?? "");
console.log("refused orders:", Object.fromEntries(errors));
ws.close();
process.exit(0);
