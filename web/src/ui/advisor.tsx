// The advisor: one short tip at a time, the moment it matters, pointing at the thing to press.
// Suggestions come from the same judgement the strongest bots use, on what this seat can see.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { play } from "../audio/audio";
import { aim, atWarWith, game, panel, prefs, query, selCity, selUnit, type Live } from "../state";
import type { Item } from "../types";
import { Btn, Icon } from "./bits";
import { reach, world } from "./hud";
import { stage, turnCard } from "./moments";
import { book } from "./words";

export interface Advice { tech: string | null; civic: string | null; builds: Record<string, Item>; sites: Record<string, number> }
export const advice = signal<Advice | null>(null);

interface Tip { id: string; title: string; text: (g: Live) => string; at?: string; when: (g: Live) => boolean }
const mineUnits = (g: Live) => Object.values(g.view.units).filter((u) => u.owner === g.seat);
const mineCities = (g: Live) => Object.values(g.view.cities).filter((c) => c.owner === g.seat);
const cls = (g: Live, kind: string) => book(g.rs).units.get(kind)?.class;
const sel = (g: Live) => (selUnit.value !== null ? g.view.units[selUnit.value] : undefined);
const cap = (g: Live, c: string) => !!g.view.players[g.seat].caps?.includes(c);
const picked = (g: Live, c: string) => { const u = sel(g); return !!u && u.owner === g.seat && cls(g, u.kind) === c; };

/** Order matters: the first one that applies and has not been dismissed is shown. */
const TIPS: Tip[] = [
  { id: "settle", title: "Found your first city", at: "found", when: (g) => g.view.turn < 12 && !mineCities(g).length && picked(g, "settler"), text: (g) => { const u = sel(g)!, s = advice.value?.sites[u.id]; return s === u.tile ? "This is a fine spot. Press Found city." : s !== undefined ? "The golden ring on the map marks the best spot I can see: fresh water and good land. Click it to walk there, or settle right here." : "Settle by a river or the coast, with resources close by. Then press Found city."; } },
  { id: "camera", title: "Look around", when: (g) => g.view.turn <= 2, text: () => "Drag the map or use W A S D to move, and scroll to zoom. H always brings you home." },
  { id: "research", title: "Choose what to learn", at: "tech", when: (g) => !!mineCities(g).length && !g.view.players[g.seat].tech?.current, text: () => "Science unlocks units, buildings and land. Open Technology: hover a card to read exactly what it gives. My pick carries a star." },
  { id: "civic", title: "Shape your society", at: "civic", when: (g) => !!mineCities(g).length && !!g.view.players[g.seat].tech?.current && !g.view.players[g.seat].civic?.current, text: () => "Culture works like Science, on its own track: treaties, bonuses and new ways to govern." },
  { id: "city", title: "Put the city to work", at: "next", when: (g) => mineCities(g).some((c) => c.queue && !c.queue.length), text: () => "Every city builds one thing at a time. The big button always takes you to the next decision. A scout and a builder make a good start." },
  { id: "scout", title: "Scouts can run themselves", at: "explore", when: (g) => picked(g, "recon") && !sel(g)?.order, text: () => "Press Explore and the scout keeps walking into the unknown on its own, finding ruins, wonders and neighbours." },
  { id: "builder", title: "Let builders think for themselves", at: "automate", when: (g) => picked(g, "builder") && !sel(g)?.order, text: () => "Press Automate and this builder picks the most useful job nearby every turn. You can take back control whenever you like." },
  { id: "endturn", title: "End your turn", at: "next", when: (g) => g.view.turn <= 3 && !!mineCities(g).length && !!g.view.players[g.seat].tech?.current && !mineUnits(g).some((u) => (u.moves ?? 0) > 0 && !u.order), text: () => "Nothing is waiting for you. End the turn, or press Enter." },
  { id: "fight", title: "Read the odds first", at: "odds", when: () => !!aim.value, text: () => "Both sides, every bonus, and the chance to win or lose, before anything happens. Hills, rivers and friends beside you often matter more than raw strength." },
  { id: "attacked", title: "You are under attack", at: "alerts", when: (g) => g.view.relations.some((r) => r.war && (r.a === g.seat || r.b === g.seat)) && !!document.querySelector(".alerts"), text: () => "Click the alarm to jump there. Put a strong unit in the city, fortify on hills, and build walls or spearmen if horses are coming." },
  { id: "hurt", title: "Let the wounded rest", at: "fortify", when: (g) => { const u = sel(g); return !!u && u.owner === g.seat && u.hp < 55 && !u.order && (book(g.rs).units.get(u.kind)?.strength ?? 0) > 0; }, text: () => "Fortify a damaged unit and it heals each turn, faster in your own land, while holding its ground better." },
  { id: "promote", title: "A promotion is waiting", at: "promote", when: (g) => !!sel(g)?.choices?.length, text: () => "Veterans choose a path: hitting harder, holding firmer or moving faster. The choice stays even when the unit is upgraded." },
  { id: "met", title: "You have a neighbour", at: "diplomacy", when: (g) => g.view.players.some((p) => p.id !== g.seat && p.met && p.kind === "major" && p.team !== (g.view.players[g.seat].team ?? -1)), text: () => "Open Diplomacy to trade, agree on borders and see who is stronger. Nobody can surprise you if you check on them." },
  { id: "minor", title: "A city-state", at: "diplomacy", when: (g) => g.view.players.some((p) => p.met && p.kind === "minor"), text: () => "City-states never expand, but they reward friends. Send envoys and finish their quests to become their protector." },
  { id: "second", title: "Time to expand", when: (g) => g.view.turn >= 12 && g.view.turn < 60 && mineCities(g).length === 1 && !mineUnits(g).some((u) => cls(g, u.kind) === "settler"), text: () => "One city will not carry you. Train a settler and claim good land before someone else does." },
  { id: "trade", title: "Trade routes are open", at: "trade", when: (g) => cap(g, "unlocks_trade_routes"), text: () => "Train a Trader and link two cities. Routes to richer or wiser neighbours bring the most, and help you catch up." },
  { id: "unhappy", title: "People are unhappy", when: (g) => mineCities(g).some((c) => (c.happiness ?? 0) < 0), text: () => "Unhappy cities work slower. New luxury resources, temples and arenas help. Growing too fast makes it worse." },
  { id: "loyal", title: "A city is wavering", when: (g) => mineCities(g).some((c) => c.loyalty < 50 && (c.loyalty_delta ?? 0) < 0), text: () => "Its loyalty is falling, and at zero it leaves you. Station a unit inside, build a monument, or grow your cities nearby." },
  { id: "broke", title: "Watch the treasury", at: "gold", when: (g) => { const p = g.view.players[g.seat]; return (p.income?.[2] ?? 0) - (p.upkeep ?? 0) < 0 && (p.gold ?? 0) < 8000; }, text: () => "You spend more than you earn. When Gold runs out, units desert. Build markets, open trade routes or disband what you do not need." },
  { id: "rich", title: "Gold is for spending", when: (g) => (g.view.players[g.seat].gold ?? 0) > 40000 && mineCities(g).length > 0, text: () => "Open a city and press the Gold button to finish what it is building at once, or buy land and upgrade old units." },
  { id: "spies", title: "Espionage has begun", at: "spies", when: (g) => cap(g, "unlocks_spy_network"), text: () => "Train a Spy in any city, then send it abroad from this panel. Every mission shows its odds and the risk of being caught." },
  { id: "faith", title: "A faith of your own", at: "faith", when: (g) => cap(g, "unlocks_religion") && !g.view.players[g.seat].religion && g.view.religions.length < g.view.religion_slots, text: () => "There is room for only a few religions in the world. Found one here before the places are gone." },
  { id: "congress", title: "The World Congress", at: "congress", when: (g) => !!g.view.congress.session, text: () => "Everyone votes, and the result binds everyone. Influence buys extra votes." },
  { id: "winter", title: "Winter is here", when: (g) => g.view.season === "winter", text: () => "Hills and forests are slower to cross, you see less far, and harvests are thinner until the thaw. A good season to hold and heal." },
  { id: "war", title: "How war turns work", when: (g) => g.view.war_groups.some((w) => w.members.includes(g.seat) && w.members.length > 1), text: () => "People at war with each other move one after another, in the order shown above the big button. Everyone else keeps playing at once." },
  { id: "victory", title: "How do you want to win?", at: "victory", when: (g) => g.view.turn >= 40, text: () => "Open Victory to see every road and how far along everyone is. Pick one and lean into it, and keep an eye on whoever leads." },
  { id: "peace", title: "Tired of fighting?", at: "diplomacy", when: (g) => atWarWith(g.view, g.seat).some((p) => { const r = g.view.relations.find((x) => x.war && ((x.a === p && x.b === g.seat) || (x.b === p && x.a === g.seat))); return !!r?.war && g.view.turn - r.war.since > 15 && g.view.players[p].kind === "major"; }), text: () => "Offer peace in Diplomacy. Add a little Gold if you are losing, or ask for some if you are not." },
];

export function useAdvice() {
  const g = game.value;
  const key = g && !g.view.outcome ? `${g.id}.${g.view.turn}.${g.view.players[g.seat].tech?.known.length}.${g.view.players[g.seat].civic?.known.length}.${mineCities(g).map((c) => c.queue?.length).join("")}.${mineUnits(g).length}` : "";
  useEffect(() => { if (!key || !prefs.value.tips) { advice.value = null; return; } let live = true; const t = setTimeout(() => query<Advice>({ type: "advice" }).then((a) => { if (live) advice.value = a; }, () => {}), 350); return () => { live = false; clearTimeout(t); }; }, [key, prefs.value.tips]);
  // The golden ring for settlers.
  const u = g && selUnit.value !== null ? g.view.units[selUnit.value] : null, site = u && u.owner === g!.seat && cls(g!, u.kind) === "settler" ? advice.value?.sites[u.id] : undefined;
  useEffect(() => { world.value?.setHint(site ?? null); }, [site, world.value]);
}

export function Advisor() {
  useAdvice();
  const g = game.value, [box, place] = useState<{ x: number; y: number; side: "tl" | "tr" | "td" | "none" } | null>(null), el = useRef<HTMLElement>(null);
  const seen = new Set(prefs.value.tipsSeen);
  const tip = g && prefs.value.tips && !g.view.outcome && g.view.players[g.seat].alive && !panel.value && !stage.value.length && !turnCard.value ? TIPS.find((t) => !seen.has(t.id) && (void reach.value, void selCity.value, t.when(g))) : undefined;
  useEffect(() => {
    if (!tip) { place(null); return; }
    const put = () => {
      document.querySelectorAll(".pointed").forEach((x) => x.classList.remove("pointed"));
      const t = tip.at ? document.querySelector<HTMLElement>(`[data-tip="${tip.at}"]`) : null, w = 330, h = el.current?.offsetHeight ?? 150;
      if (!t) { place({ x: innerWidth / 2 - w / 2, y: 78, side: "none" }); return; }
      t.classList.add("pointed");
      const r = t.getBoundingClientRect(), box = (t.closest(".solid") ?? t).getBoundingClientRect();
      // Things along the bottom get the tip above their panel, so it never hides what it explains.
      if (box.top > innerHeight * 0.45) { place({ x: Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - 40)), y: Math.max(64, box.top - h - 16), side: "td" }); return; }
      const right = r.left + r.width / 2 < innerWidth / 2, x = right ? box.right + 18 : box.left - w - 18;
      place({ x: Math.max(8, Math.min(innerWidth - w - 8, x)), y: Math.max(64, Math.min(innerHeight - h - 12, r.top + r.height / 2 - h / 2)), side: right ? "tl" : "tr" });
    };
    put();
    const t = setInterval(put, 400);
    return () => { clearInterval(t); document.querySelectorAll(".pointed").forEach((x) => x.classList.remove("pointed")); };
  }, [tip?.id]);
  if (!tip || !g || !box) return null;
  const done = () => { play("click"); prefs.value = { ...prefs.value, tipsSeen: [...prefs.value.tipsSeen, tip.id] }; };
  return <aside class={`tip ${box.side}`} ref={el} key={tip.id} style={{ left: `${box.x}px`, top: `${box.y}px` }} aria-label="Advisor"><span class="face"><Icon id="quill" size={22} /></span><div><b>{tip.title}</b><p>{tip.text(g)}</p><div class="row"><Btn small kind="main" sound={null} onClick={done}>Got it</Btn><Btn small kind="ghost" onClick={() => { prefs.value = { ...prefs.value, tips: false }; }}>No more tips</Btn></div></div></aside>;
}
export const Star = () => <span class="advised" title="Your advisor's pick"><Icon id="star" size={12} /> Advised</span>;
