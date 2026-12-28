// What just happened, told at the size it deserves: full-screen moments for turning points,
// ribbons for world news, and alarms that will not let an attack slip by unseen.
import { nodePic } from "./pictures.ts";
import { computed, effect, signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { anthem, atmosphere, play, type Sound } from "../audio/audio";
import { game, log, order, panel, prefs, type Live } from "../state";
import type { GameEvent, HardshipDef, Music, Opening } from "../types";
import { Btn, Flag, Icon } from "./bits";
import { colorOf, eraName, openCity, openDiplomacy, pname, world } from "./hud";
import { crisisDef, lawDef, sceneOf, standingOf } from "./statecraft";
import { Theatre } from "./theatre";
import { gives, looked, openingKey, proposals, Proposal, workDef, workPic } from "./mega";
import { SkyShow } from "./sky";
import { Badge, status, turnsText, UnlockList } from "./tree";
import { book, modText, yieldText } from "./words";

type Tone = "works" | "war" | "peace" | "triumph" | "science" | "culture" | "doom" | "nature" | "faith";
export interface Moment { id: string; tone: Tone; eyebrow: string; title: string; text?: string; icon: string; sides?: [number, number]; tile?: number; sound: Sound; rank: number; hold?: boolean; quote?: { by: number; text: string }; music?: Music | null; /** A mega project to decide on. */ work?: Opening; node?: { kind: "tech" | "civic"; id: string }; go?: { label: string; run: () => void }; /** Keep the picture clear: the sky is the show. */ veil?: string; /** Played on the painted stage. */ scene?: string; /** What it costs or brings, one line each. */ facts?: string[] }
export const stage = signal<Moment[]>([]);
export interface Ribbon { id: string; icon: string; text: string; tone: Tone; tile?: number; color?: string }
export const ribbons = signal<Ribbon[]>([]);
/** Things that went wrong and still want a look. */
export interface Alert { id: string; icon: string; text: string; tile?: number; run?: () => void; hits: number }
export const alerts = signal<Alert[]>([]);
export const turnCard = signal<{ turn: number; season: string; left: number; lines: string[] } | null>(null);
/** A flash at the edge of the screen when someone draws your blood. */
export const flash = signal(0);
export const busyStage = computed(() => stage.value.length > 0);

const look = (tile?: number, dist = 13) => { if (tile !== undefined && tile !== null) world.value?.lookAt(tile, false, dist); };
export function seeAlert(a: Alert) { alerts.value = alerts.value.filter((x) => x.id !== a.id); play("click"); if (a.run) a.run(); else look(a.tile); }

const pick = (l: string[], n: number) => l[n % l.length];
const WAR_LINES = ["The time for letters is over.", "Every forge now works for one purpose.", "Old maps are being redrawn in red ink.", "The drums will not stop until someone yields."];

/** What a war means on its first day. */
function warFacts(g: Live, e: GameEvent, foe: number): string[] {
  const cb = g.rs.src.diplomacy.casus_belli.find((x) => x.id === e.data?.casus_belli || x.id === g.view.relations.find((r) => (r.a === foe && r.b === g.seat) || (r.b === foe && r.a === g.seat))?.war?.casus_belli), a = g.view.players[g.seat].might ?? 0, b = g.view.players[foe]?.might ?? 0;
  return [cb && `The reason given: ${cb.name.toLowerCase()}`, a > 0 && b > 0 && (a > b * 1.25 ? "Your armies are the stronger ones" : b > a * 1.25 ? "Their armies are stronger than yours" : "The armies are evenly matched"), "Trade between you has stopped"].filter((x): x is string => !!x);
}
/** The price of a hard season in figures. */
export const hardFacts = (h: HardshipDef) => [h.food_pct !== undefined && h.food_pct < 100 && `Harvests fall to ${h.food_pct}%`, h.production_pct !== undefined && h.production_pct < 100 && `Workshops slow to ${h.production_pct}%`, h.happiness && `${h.happiness < 0 ? "−" : "+"}${Math.abs(h.happiness)} happiness in cities without warm buildings`, h.unit_damage && `Armies outside your borders lose ${h.unit_damage} health every turn`].filter((x): x is string => !!x);
/** The answer to a crisis names the same people as the question did: they are read back out of the event. */
function named(g: Live, e: GameEvent, t?: string) {
  if (!t?.includes("{")) return t;
  const parts = t.split(/\{city\}|\{foe\}/), last = e.text.indexOf(parts.reduce((a, b) => (b.length > a.length ? b : a), ""));
  if (last < 0) return t.replaceAll("{city}", "the city").replaceAll("{foe}", "the enemy");
  const c = crisisDef(g, e.data?.crisis), name = c?.choice[e.data?.choice ?? -1]?.name ?? "", at = e.text.indexOf(`${name}. `);
  return at >= 0 ? e.text.slice(at + name.length + 2) : e.text;
}

function read(g: Live, e: GameEvent): Moment | Ribbon | null {
  const me = g.seat, v = g.view, mine = e.actor === me, onMe = e.target === me, team = (p?: number) => p !== undefined && p !== me && v.players[p]?.team != null && v.players[p]?.team === v.players[me]?.team, id = `${e.turn}.${e.seq}`, who = (p?: number) => (p === undefined ? "Someone" : pname(g, p)), at = e.to ?? e.tile ?? undefined;
  const M = (m: Omit<Moment, "id">): Moment => ({ id, ...m }), R = (icon: string, tone: Tone): Ribbon => ({ id, icon, tone, text: e.text, tile: at, color: e.actor !== undefined ? colorOf(e.actor) : undefined });
  const says = (p: number | undefined, key: string) => { const t = p === undefined ? undefined : g.rs.src.civs[v.players[p]?.civ]?.voice?.[key]; return t ? { by: p!, text: t } : undefined; };
  const major = (p?: number) => p !== undefined && v.players[p]?.kind === "major";
  switch (e.kind) {
    case "war": {
      if (e.data?.joined && !onMe && !mine) return null;
      const ours = mine || onMe, friend = team(e.actor) || team(e.target);
      if (!ours && !friend) return major(e.actor) && major(e.target) ? R("sword", "war") : null;
      const foe = mine ? e.target! : onMe ? e.actor! : team(e.actor) ? e.target! : e.actor!;
      if (!major(foe) && mine) return R("sword", "war");
      return M({ tone: "war", eyebrow: mine ? "You have declared war" : onMe ? "War is upon you" : "Your ally is at war", title: `${mine || onMe ? "You" : who(mine ? e.actor : team(e.actor) ? e.actor : e.target)} against ${who(foe)}`, text: onMe ? `${e.text} ${pick(WAR_LINES, e.turn)}` : pick(WAR_LINES, e.turn), icon: "sword", sides: [me, foe], sound: "war", rank: 0, hold: true, scene: "war", facts: warFacts(g, e, foe), quote: onMe || !mine ? says(foe, "war") : undefined, go: { label: "Look at their lands", run: () => { const c = Object.values(v.cities).find((x) => x.owner === foe); look(c?.tile, 18); } } });
    }
    case "stronghold_found": return M({ tone: "nature", eyebrow: "???", title: "Something is standing out there", text: `${g.rs.src.rules.stronghold?.desc ?? ""} It does not greet you, and it does not attack. Leave it alone, or come back with a great deal of steel.`, icon: "question", tile: at, sound: "congress", rank: 0, hold: true, go: { label: "Look at it", run: () => look(at, 9) } });
    case "stronghold_wakes": return mine ? M({ tone: "war", eyebrow: "???", title: "It has noticed you", text: "Every light on the walls turns the same way. Anything of yours within two tiles will be struck, every turn.", icon: "question", tile: at, sound: "alarm", rank: 0, go: { label: "Look at it", run: () => look(at, 9) } }) : R("question", "war");
    case "stronghold_sleeps": return R("question", "peace");
    case "stronghold_taken": {
      const b = book(g.rs).buildings.get(e.data?.building);
      return M({ tone: mine ? "triumph" : "nature", eyebrow: mine ? "The unknown fortress is yours" : "The unknown fortress has fallen", title: g.rs.src.rules.stronghold?.true_name ?? "", text: mine ? `${b?.name}. ${b?.desc} ${b ? book(g.rs).buildingStats(b) : ""}` : e.text, icon: "crown", tile: at, sound: mine ? "wonder" : "doom", rank: 0, hold: mine, go: { label: "Go there", run: () => look(at, 9) } });
    }
    case "peace": return mine || onMe ? M({ tone: "peace", eyebrow: "The fighting stops", title: `Peace with ${who(mine ? e.target : e.actor)}`, text: "Soldiers walk home by roads they had forgotten.", icon: "dove", sides: [me, (mine ? e.target : e.actor)!], sound: "peace", rank: 1, scene: "peace", quote: says(mine ? e.target : e.actor, "peace") }) : major(e.actor) && major(e.target) ? R("dove", "peace") : null;
    case "city_captured": {
      if (mine) return M({ tone: "triumph", eyebrow: e.data?.capital ? "A capital falls" : "Victory", title: e.text.replace(/^.* captures /, "").replace(/!$/, " is yours"), text: `Your banners go up over what ${who(e.target)} built.`, scene: "triumph", icon: "crown", tile: at, quote: e.data?.capital ? says(e.target, "fall") : undefined, sound: "capture", rank: 0, go: { label: "Go there", run: () => { const c = Object.values(v.cities).find((x) => x.tile === at); c ? openCity(c.id) : look(at); } } });
      if (onMe) return M({ tone: "doom", eyebrow: e.data?.capital ? "Your capital has fallen" : "A city is lost", title: e.text.replace(/!$/, ""), text: "The gates are open and the streets are quiet. It can be taken back.", scene: "fire", icon: "flame", tile: at, quote: says(e.actor, "triumph"), sound: "doom", rank: 0, hold: true, go: { label: "Show me", run: () => look(at) } });
      return R("sword", "war");
    }
    case "liberated": return mine || onMe ? M({ tone: "triumph", eyebrow: "Freedom", title: e.text.replace(/\.$/, ""), icon: "dove", tile: at, sound: "triumph", rank: 1 }) : R("dove", "peace");
    case "flip": { const c = Object.values(v.cities).find((x) => x.tile === at), lost = !mine && Object.values(g.view.cities).every((x) => x.tile !== at || x.owner !== me); return mine ? M({ tone: "culture", eyebrow: "They chose you", title: `${c?.name ?? "A city"} joins your people`, text: "No army marched. They simply came to prefer your songs.", icon: "loyalty", tile: at, sound: "triumph", rank: 1 }) : lost ? R("loyalty", "doom") : R("loyalty", "culture"); }
    case "revolt": return mine ? M({ tone: "doom", eyebrow: "Rebellion", title: e.text.replace(/!$/, ""), text: "Loyalty ran out. Garrisons, monuments and nearby cities keep people close.", scene: "crowd", icon: "flame", tile: at, sound: "doom", rank: 0, hold: true, go: { label: "Show me", run: () => look(at) } }) : R("flame", "doom");
    case "era": return mine ? M({ tone: "triumph", eyebrow: "A new age begins", title: eraName(g, e.data?.era ?? v.players[me].era), text: "Your people wake to a world their grandparents would not recognise.", scene: "triumph", icon: "crown", sound: "era", rank: 1 }) : R("crown", "triumph");
    case "wonder": { const b = book(g.rs).buildings.get(e.data?.item); return mine ? M({ tone: "triumph", eyebrow: "A wonder is finished", title: b?.name ?? e.text, text: [b?.desc, b && book(g.rs).buildingStats(b)].filter(Boolean).join(" "), icon: "wonder", tile: at, sound: "wonder", rank: 1, go: { label: "See it", run: () => look(at, 9) } }) : R("wonder", "triumph"); }
    case "natural_wonder": { const f = g.rs.src.terrain.feature.find((x) => x.id === e.data?.feature), w = f?.natural_wonder; return M({ tone: "nature", eyebrow: e.data?.first ? "You are the first to see it" : "A natural wonder", title: f?.name ?? e.text, text: `${w?.desc ?? ""} ${yieldText(w?.aura) ? `Every tile beside it gives ${yieldText(w!.aura)}.` : ""}${e.data?.first && yieldText(w?.first) ? ` Being first earns you ${yieldText(w!.first)}.` : ""}`, icon: "star4", tile: at, sound: "wonder", rank: 2, go: { label: "See it", run: () => look(at, 9) } }); }
    case "great_person": return mine ? M({ tone: "triumph", eyebrow: "A great mind", title: e.text.replace(/!$/, ""), text: "One life, spent well, can move a century. Select them on the map to use their gift.", icon: "star4", tile: at, sound: "triumph", rank: 2, go: { label: "Meet them", run: () => look(at, 9) } }) : null;
    case "religion": return mine ? M({ tone: "faith", eyebrow: "A faith is born", title: e.text.replace(/^.* founds the /, "The ").replace(/ in .*$/, ""), text: "It will travel along your roads and settle in your cities, and in some of theirs.", scene: "court", icon: "faith", tile: at, sound: "faith", rank: 1 }) : R("faith", "faith");
    case "ideology": return mine ? M({ tone: "culture", eyebrow: "Your people have decided", title: e.text.replace(/^.* embraces /, "").replace(/\.$/, ""), text: "Those who chose otherwise will not ignore it.", icon: "scroll", sound: "triumph", rank: 1 }) : R("scroll", "culture");
    case "eliminated": return mine ? null : M({ tone: "doom", eyebrow: "A civilization ends", title: e.text.replace(/\.$/, ""), text: "What remains is pottery and a few place names.", scene: "grave", quote: says(e.target ?? e.actor, "fall"), icon: "skull", sides: undefined, sound: "doom", rank: 1 });
    case "victory_soon": return M({ tone: mine ? "triumph" : "doom", eyebrow: mine ? "Victory is close" : "Someone is about to win", title: e.text.replace(/[.!]$/, ""), text: mine ? "Hold on to what you have for a few more turns." : `Stop them. Open the victory screen to see what ${who(e.actor)} is close to.`, icon: "laurel", sound: mine ? "triumph" : "alarm", rank: 0, hold: !mine, go: { label: "Victory screen", run: () => { panel.value = "victory"; } } });
    case "congress": return e.data?.passed === undefined ? M({ tone: "culture", eyebrow: "The world is meeting", title: e.text.replace(/^The World Congress convenes: /, "").replace(/\.$/, ""), text: "Your vote is waiting.", icon: "globe", sound: "congress", scene: "court", rank: 2, go: { label: "Cast your vote", run: () => { panel.value = "congress"; } } }) : R("globe", "culture");
    case "vassal": return mine || onMe ? M({ tone: mine ? "triumph" : "doom", eyebrow: "A knee is bent", title: e.text.replace(/\.$/, ""), icon: "crown", sound: mine ? "triumph" : "doom", rank: 1 }) : R("crown", "culture");
    case "contact": {
      const them = mine ? e.target : e.actor, c = them === undefined ? undefined : g.rs.src.civs[v.players[them]?.civ];
      if (!major(them) || !c || !(mine || onMe)) return R("people", "peace");
      return M({ tone: "peace", eyebrow: "You meet a new people", title: v.players[them!].name, text: c.temper ? `${c.name}. ${c.temper}` : c.name, icon: "people", sides: [me, them!], quote: says(them, "hello"), sound: "peace", rank: 1, music: c.music, go: { label: "Open diplomacy", run: () => openDiplomacy(them!) } });
    }
    case "disaster": return onMe || mine || Object.values(v.cities).some((c) => c.owner === me && at !== undefined && world.peek()!.grid.distance(c.tile, at) <= 2) ? M({ tone: "doom", eyebrow: "Disaster", title: e.text.replace(/[.!]$/, ""), scene: ({ flood: "flood", earthquake: "quake", storm: "storm", plague: "plague" } as Record<string, string>)[e.data?.disaster] ?? "storm", icon: "flame", tile: at, sound: "disaster", rank: 1, go: { label: "Show me", run: () => look(at) } }) : R("flame", "doom");
    case "forecast": { const h = g.rs.src.environment.season.flatMap((s) => s.hardship ?? []).find((x) => x.id === e.data?.hardship); return h ? M({ tone: "doom", eyebrow: "The signs are clear", title: h.name, text: `${h.desc} It is ${v.forecast?.[1] ?? "a few"} turns away. Granaries, warm houses and a full larder are what will count.`, scene: "snow", facts: hardFacts(h), icon: "winter", sound: "freeze", rank: 1, hold: true }) : null; }
    case "insight": return R("lightbulb", "science");
    case "spy_caught": return R("mask", "triumph");
    case "torn_down": return R("hammer", "works");
    case "weather": return R(e.data?.weather ?? "winter", "nature");
    case "omen": { const o = g.rs.src.environment.omen?.find((x) => x.id === e.data?.omen); return M({ tone: e.data?.omen === "blood_moon" || e.data?.omen === "eclipse" ? "doom" : "nature", eyebrow: "A sign in the sky", title: o?.name ?? e.text, text: `${o?.desc ?? ""} For ${e.data?.turns} turns: ${(o?.modifiers ?? []).map(modText).join(", ")}.`, icon: e.data?.omen ?? "star4", sound: "faith", rank: 1, veil: e.data?.omen }); }
    case "law": { const l = lawDef(g, e.data?.law), c = g.rs.src.decisions?.charter.find((x) => x.id === e.data?.charter); return mine ? M({ tone: l?.grim ? "doom" : "culture", eyebrow: c?.name ?? "It is law", title: l?.name ?? e.text, text: `${l?.desc ?? ""} There is no way back.`, scene: "court", icon: c?.icon ?? "scales", sound: l?.grim ? "doom" : "civic", rank: 1 }) : null; }
    case "decided": { const c = crisisDef(g, e.data?.crisis), h = c?.choice[e.data?.choice ?? -1]; return M({ tone: h?.grim ? "doom" : "culture", eyebrow: e.text.startsWith("Nobody") ? "Decided without you" : c?.name ?? "It is decided", title: h?.name ?? e.text, text: named(g, e, h?.result), scene: sceneOf(g, e.data?.crisis), icon: c?.icon ?? "scales", sound: h?.grim ? "doom" : "faith", rank: 0 }); }
    case "vow": return M({ tone: e.data?.kept ? "triumph" : "doom", eyebrow: e.data?.kept ? "You kept your word" : "You broke your word", title: e.text.replace(/^A promise \w+: /, "").replace(/\.$/, ""), text: e.data?.kept ? "They did not expect you to. They will not forget it." : "Nobody shouts. They only stop looking up when you pass.", scene: e.data?.kept ? "peace" : "crowd", icon: "quill", sound: e.data?.kept ? "triumph" : "doom", rank: 1 });
    case "standing": { const s = g.rs.src.diplomacy.standing?.find((x) => x.id === e.data?.standing); return mine && e.data?.worse ? M({ tone: "doom", eyebrow: "The world has made up its mind", title: `You are ${(s ?? standingOf(g, 0))?.name.toLowerCase() ?? "remembered"}`, text: `${s?.desc ?? ""} Keep the peace and it fades with time.`, icon: "scales", scene: "court", sound: "doom", rank: 1 }) : R("scales", e.data?.worse ? "doom" : "peace"); }
    case "mega_offer": { const d = workDef(g, e.data?.work), o = proposals(g).find((x) => x.kind === e.data?.work); if (!mine || !d || !o) return null; looked.value = [...looked.value, openingKey(o)]; return M({ tone: "works", eyebrow: "Your engineers have a plan", title: d.name, text: d.desc, icon: workPic(d.id), tile: o.tiles[Math.floor(o.tiles.length / 2)], sound: "congress", rank: 2, hold: true, work: o }); }
    case "mega_start": return mine ? null : R(workPic(e.data?.work), "works");
    case "mega_stage": return R(workPic(e.data?.work), "works");
    case "mega_halt": case "mega_accident": return R(workPic(e.data?.work), "doom");
    case "mega_done": { const d = workDef(g, e.data?.work), w = Object.values(v.works ?? []).find((x) => x.owner === e.actor && x.kind === e.data?.work && x.look === 4 && x.tiles.includes(at ?? -1)); return mine && d ? M({ tone: "works", eyebrow: "A work for the ages", title: d.name, text: `It stands. ${gives(d, w?.tiles.length ?? 1).join(". ")}.`, icon: workPic(d.id), tile: at, sound: "wonder", rank: 0, hold: true, go: { label: "Go and see it", run: () => look(at, 9) } }) : R(workPic(e.data?.work), "works"); }
    case "suzerain": case "denounce": case "razed": return R(e.kind === "suzerain" ? "influence" : "flame", e.kind === "suzerain" ? "peace" : "doom");
    case "tech": case "civic": {
      if (!mine) return null;
      const n = g.rs.trees[v.players[me].civ][e.kind].find((x) => x.id === e.data?.node);
      return n ? M({ tone: e.kind === "tech" ? "science" : "culture", eyebrow: e.kind === "tech" ? "Breakthrough" : "Your society changes", title: n.name, text: n.desc, icon: nodePic(n), sound: e.kind, rank: 3, node: { kind: e.kind, id: n.id } }) : null;
    }
  }
  return null;
}

function alarm(g: Live, e: GameEvent): Omit<Alert, "id" | "hits"> | null {
  const me = g.seat, v = g.view, at = e.to ?? e.tile ?? undefined, city = Object.values(v.cities).find((c) => c.tile === at && c.owner === me);
  if (e.kind === "combat" && e.target === me) return { icon: "sword", text: city ? `${city.name} is under attack` : `${pname(g, e.actor ?? -1)} attacked your troops`, tile: at };
  if (e.kind === "unit_lost" && (e.target === me || (e.actor === me && e.target === undefined))) return { icon: "skull", text: e.text.replace(/^[^']+'s /, "Your ").replace(/\.$/, ""), tile: at };
  if (e.kind === "capture" && e.target === me) return { icon: "skull", text: e.text.replace(/\.$/, ""), tile: at };
  if (e.kind === "pillage" && e.target === me) return { icon: "flame", text: e.text.replace(/ \(.*$/, ""), tile: at };
  if (e.actor === me && e.kind === "starve") return { icon: "food", text: e.text.replace(/\.$/, ""), tile: at, run: city ? () => openCity(city.id) : undefined };
  if (e.actor === me && ["bankrupt", "blockade", "spy_hit", "spy_exposed"].includes(e.kind)) return { icon: e.kind === "bankrupt" ? "gold" : e.kind === "blockade" ? "ship" : "mask", text: e.text.replace(/\.$/, ""), tile: at };
  return null;
}

/** Turns fresh events into moments, ribbons and alarms. */
function tell(g: Live) {
  const big: Moment[] = [], small: Ribbon[] = [], found = new Map<string, Alert>(alerts.value.map((a) => [a.id, a]));
  let hurt = false, dawn: GameEvent | null = null;
  for (const e of g.events) {
    if (e.kind === "turn") { dawn = e; continue; }
    const a = alarm(g, e);
    if (a) { const id = `${a.text}`, was = found.get(id); found.set(id, { id, ...a, hits: (was?.hits ?? 0) + 1 }); hurt = true; }
    const m = read(g, e);
    if (!m) continue;
    if ("rank" in m) { if (prefs.value.moments) big.push(m); else if (m.node === undefined || m.rank < 3) small.push({ id: m.id, icon: m.icon, text: `${m.eyebrow}: ${m.title}`, tone: m.tone, tile: m.tile }); else small.push({ id: m.id, icon: m.icon, text: `${m.title} complete`, tone: m.tone }); if (!prefs.value.moments) play(m.sound); } else small.push(m);
  }
  if (dawn) {
    // The first morning of a hard winter is not a line in the news.
    const h = g.rs.src.environment.season.flatMap((x) => x.hardship ?? []).find((x) => x.id === g.view.hardship);
    if (h && g.view.season_length !== undefined && g.view.season_left === g.view.season_length && prefs.value.moments) big.push({ id: `cold.${g.view.turn}`, tone: "doom", eyebrow: "Winter is here", title: h.name, text: `${g.view.season_left} turns until the thaw.`, facts: hardFacts(h), icon: "winter", scene: "snow", sound: "freeze", rank: 0, hold: true });
    // Yesterday's alarms are yesterday's news, unless they happened in this very update.
    const keep = new Set([...g.events].map((e) => alarm(g, e)?.text));
    for (const k of found.keys()) if (!keep.has(k)) found.delete(k);
    const s = g.rs.src.environment.season.find((x) => x.id === g.view.season), fresh = g.view.season_length !== undefined && g.view.season_left === g.view.season_length;
    turnCard.value = { turn: g.view.turn, season: s?.name ?? "", left: g.view.season_left, lines: fresh ? [({ winter: "Winter closes in. Rough ground slows armies, sight shortens and harvests thin.", spring: "The thaw. Rivers run high; watch for floods.", summer: "Long days and full granaries.", autumn: "Harvest time. Food comes easily for a while." } as Record<string, string>)[g.view.season] ?? ""] : [] };
  }
  if (hurt) { flash.value++; play("alarm"); }
  if (found.size !== alerts.value.length || hurt) alerts.value = [...found.values()].slice(-6);
  if (small.length) ribbons.value = [...ribbons.value, ...small].slice(-5);
  if (big.length) stage.value = [...stage.value, ...big.sort((a, b) => a.rank - b.rank)].slice(0, 8);
}
export function watchMoments() {
  let last = game.peek()?.n ?? -1;
  const stop = effect(() => { const g = game.value; if (!g || g.n === last) return; last = g.n; if (!g.snap && g.events.length) tell(g); });
  return () => { stop(); stage.value = []; ribbons.value = []; alerts.value = []; turnCard.value = null; };
}
export const closeMoment = () => { stage.value = stage.value.slice(1); };

// ---------- drawing ----------
const SPARK: Record<Tone, { c: string[]; up: number; n: number; size: number }> = {
  works: { c: ["#ffd27a", "#ffffff", "#ff9d3c"], up: -120, n: 80, size: 1.7 },
  war: { c: ["#ff7a35", "#ffb35a", "#d63a1e"], up: 60, n: 90, size: 2.2 }, doom: { c: ["#8d8a86", "#5d5a58", "#ff7a35"], up: -26, n: 70, size: 2.6 }, triumph: { c: ["#ffe08a", "#fff3c8", "#f0b13c"], up: 34, n: 90, size: 2.1 }, peace: { c: ["#fdf3f0", "#f6c9d3", "#d9eec9"], up: -30, n: 60, size: 3 },
  science: { c: ["#8fd0ff", "#dff2ff", "#4f9fe8"], up: 24, n: 80, size: 1.8 }, culture: { c: ["#e2b8ff", "#f8e8ff", "#a868e0"], up: 24, n: 80, size: 1.9 }, nature: { c: ["#c9f2a8", "#fff6c8", "#7fd8a0"], up: 16, n: 70, size: 2 }, faith: { c: ["#fff3c0", "#ffd870", "#ffffff"], up: 40, n: 80, size: 1.9 },
};
function Sparks({ tone }: { tone: Tone }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current, c = cv?.getContext("2d");
    if (!cv || !c || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const w = (cv.width = innerWidth), h = (cv.height = innerHeight), s = SPARK[tone], P = Array.from({ length: s.n }, () => ({ x: Math.random() * w, y: Math.random() * h, v: 0.5 + Math.random(), a: Math.random() * 6, r: s.size * (0.5 + Math.random()), c: s.c[Math.floor(Math.random() * s.c.length)] }));
    let raf = 0, last = performance.now();
    const draw = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      c.clearRect(0, 0, w, h); c.globalCompositeOperation = tone === "doom" || tone === "peace" ? "source-over" : "lighter";
      for (const p of P) { p.y -= s.up * p.v * dt; p.x += Math.sin(t / 900 + p.a) * 14 * dt; if (p.y < -10) p.y = h + 10; if (p.y > h + 10) p.y = -10; c.globalAlpha = 0.35 + 0.4 * Math.sin(t / 300 + p.a * 3) ** 2; c.fillStyle = p.c; c.beginPath(); c.ellipse(p.x, p.y, p.r, tone === "peace" ? p.r * 0.55 : p.r, p.a + t / 1500, 0, 7); c.fill(); }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [tone]);
  return <canvas class="sparks" ref={ref} />;
}
function Side({ g, p, right }: { g: Live; p: number; right?: boolean }) {
  const x = g.view.players[p], c = g.rs.src.civs[x?.civ];
  return <div class={`mside${right ? " r" : ""}`} style={{ "--c": colorOf(p) }}>{c?.flag ? <Flag civ={c} big /> : <span class="bigcrest">{c?.name[0] ?? "?"}</span>}<b>{p === g.seat ? "You" : x?.name}</b><small>{c?.name}</small></div>;
}
function NextPick({ g, kind }: { g: Live; kind: "tech" | "civic" }) {
  const me = g.view.players[g.seat], r = me[kind]!, k = book(g.rs), done = new Set(r.known);
  if (r.current) { const s = status(g, kind, r.current); return <div class="nextline"><Icon id={nodePic(s.n)} size={28} /><span>Next up: <b>{s.n.name}</b>, {turnsText(s.turns)}</span><Btn small onClick={() => { closeMoment(); panel.value = kind; }}>Change</Btn></div>; }
  const open = g.rs.trees[me.civ][kind].filter((n) => !done.has(n.id) && n.prereqs.every((p) => done.has(p))).map((n) => status(g, kind, n.id)).sort((a, b) => a.cost - a.have - (b.cost - b.have)).slice(0, 4);
  if (!open.length) return null;
  return <><h3>What next?</h3><div class="picks">{open.map((s) => <button type="button" key={s.n.id} onClick={() => { void order({ type: "research", tree: kind, node: s.n.id }, "select"); closeMoment(); }}><Badge kind={kind} n={s.n} size={42} /><b>{s.n.name}</b><small class="num">{turnsText(s.turns)}</small><span>{k.sentence(s.n, me.civ)}</span></button>)}</div></>;
}
function Epic({ m, g }: { m: Moment; g: Live }) {
  const ref = useRef<HTMLElement>(null), node = m.node ? g.rs.trees[g.view.players[g.seat].civ][m.node.kind].find((n) => n.id === m.node!.id) : null;
  useEffect(() => {
    play(m.sound); if (m.music) anthem(m.music); ref.current?.focus();
    const hush = m.scene ? atmosphere(m.scene) : () => {};
    if (m.tile !== undefined) look(m.tile, 11);
    if (m.hold || m.node) return hush;
    const t = setTimeout(closeMoment, m.veil || m.scene ? 14000 : 9000);
    return () => { hush(); clearTimeout(t); };
  }, [m.id]);
  const more = stage.value.length - 1;
  return <section class={`epic ${m.tone}${node ? " study" : ""}${m.work ? " plan" : ""}${m.veil ? " open" : ""}${m.scene ? ` staged${m.sides ? " duel" : ""}` : ""}`} role="alertdialog" aria-label={`${m.eyebrow}: ${m.title}`} tabIndex={-1} ref={ref} onKeyDown={(e) => { if (["Escape", "Enter", " "].includes(e.key) && (e.target === ref.current || e.key === "Escape")) { e.preventDefault(); e.stopPropagation(); closeMoment(); } }} onClick={(e) => { if (e.target === e.currentTarget && !m.node && !m.work) closeMoment(); }}>
    {m.scene ? <Theatre scene={m.scene} /> : m.veil ? <SkyShow kind={m.veil} /> : <Sparks tone={m.tone} />}{m.tone === "war" && m.scene && <i class="slash" />}<i class="lbx t" /><i class="lbx b" />
    <div class="epic-in">
      {m.sides ? <div class="versus"><Side g={g} p={m.sides[0]} /><span class="clash"><Icon id={m.icon} size={64} /></span><Side g={g} p={m.sides[1]} right /></div> : <div class="emblem"><i class="rays" /><Icon id={m.icon} size={node ? 74 : 76} /></div>}
      <small class="eyebrow">{m.eyebrow}</small><h1>{m.title}</h1>{m.text && <p class="lead-text">{m.text}</p>}
      {!!m.facts?.length && <ul class="facts">{m.facts.map((f, i) => <li key={f} style={{ "--i": i }}>{f}</li>)}</ul>}
      {m.quote && <blockquote class="says">{m.quote.text}<cite>{g.view.players[m.quote.by]?.name}</cite></blockquote>}
      {node && <div class="studybody"><div><h3>You can now</h3><UnlockList big list={book(g.rs).gives(node, g.view.players[g.seat].civ)} /></div><div><NextPick g={g} kind={m.node!.kind} /></div></div>}
      {m.work && <Proposal big g={g} o={m.work} onDone={closeMoment} />}
      {!m.work && <div class="row epic-act">{m.go && <Btn onClick={() => { const f = m.go!.run; closeMoment(); f(); }}>{m.go.label}</Btn>}<Btn kind="main" onClick={closeMoment}>{more > 0 ? `Continue, ${more} more` : "Continue"}</Btn></div>}
    </div></section>;
}
function TurnCard() {
  const t = turnCard.value;
  useEffect(() => { if (!t) return; const x = setTimeout(() => { turnCard.value = null; }, t.lines.length ? 5200 : 2300); return () => clearTimeout(x); }, [t]);
  if (!t || stage.value.length) return null;
  return <div class="turncard" key={t.turn}><b>Turn {t.turn}</b><span>{t.season}, {t.left} {t.left === 1 ? "turn" : "turns"} left</span>{t.lines.map((l) => <p key={l}>{l}</p>)}</div>;
}
function Ribbons() {
  const r = ribbons.value[0];
  useEffect(() => { if (!r) return; const x = setTimeout(() => { ribbons.value = ribbons.value.slice(1); }, ribbons.value.length > 2 ? 2200 : 3800); return () => clearTimeout(x); }, [r?.id]);
  if (!r || stage.value.length || turnCard.value) return null;
  return <button type="button" class={`ribbon ${r.tone}`} key={r.id} style={{ "--c": r.color ?? "var(--accent)" }} onClick={() => { look(r.tile); ribbons.value = ribbons.value.slice(1); }}><Icon id={r.icon} size={22} /><span>{r.text}</span></button>;
}
export function Moments() {
  const g = game.value, m = stage.value[0], n = flash.value;
  useEffect(() => { const k = (e: KeyboardEvent) => { if (stage.value.length && (e.key === "Enter" || e.key === "Escape") && !(e.target as HTMLElement).closest?.(".epic")) { e.preventDefault(); e.stopImmediatePropagation(); closeMoment(); } }; addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true); }, []);
  if (!g) return null;
  return <>{n > 0 && <i class="blood" key={n} />}{m ? <Epic key={m.id} m={m} g={g} /> : <><TurnCard /><Ribbons /></>}</>;
}
export function Alerts() {
  const l = alerts.value;
  return l.length ? <div class="alerts" role="alert">{l.map((a) => <button type="button" key={a.id} onClick={() => seeAlert(a)}><Icon id={a.icon} size={20} /><span><b>{a.text}</b><small>{a.hits > 1 ? `${a.hits} times. ` : ""}Click to look</small></span></button>)}</div> : null;
}

// ---------- news ----------
const GOOD = new Set(["built", "trained", "wonder", "founded", "promoted", "quest_done", "route_done", "site", "great_person", "spy_success", "liberated", "deal_accepted", "natural_wonder", "tech", "civic", "era"]);
const BAD = new Set(["unit_lost", "city_captured", "starve", "revolt", "bankrupt", "pillage", "blockade", "spy_hit", "spy_captured", "disaster", "capture"]);
export const newsTone = (g: Live, e: GameEvent) => (e.kind === "combat" ? (e.target === g.seat ? "bad" : "") : e.kind === "war" || (BAD.has(e.kind) && (e.actor !== g.seat || ["starve", "revolt", "bankrupt", "blockade", "spy_hit", "unit_lost"].includes(e.kind)) && (e.target === g.seat || e.actor === g.seat)) ? "bad" : GOOD.has(e.kind) && e.actor === g.seat ? "good" : "");
export const recentNews = (g: Live) => log.value.filter((e) => e.turn >= g.view.turn - 1);

