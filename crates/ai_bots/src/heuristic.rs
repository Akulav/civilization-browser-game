//! Utility-scoring bot: personality weights from the civ file, tactics from exact previews.

use crate::{BotCtx, BotPolicy, Stance};
use sim_core::automate::Job;
use sim_core::path::Entry;
use sim_core::ruleset::*;
use sim_core::state::*;
use sim_core::{Command, Game};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub struct HeuristicPolicy;

/// What a people is after in the second half of a match: the kind of victory that suits its character
/// and that it is nearest to. Every player reads the same figures in the leaders panel.
fn ambition(g: &Game, me: PlayerId) -> Option<&'static str> {
    if g.s.turn * 100 < g.speed().turn_limit * if shrewd(g, me) { 25 } else { 45 } {
        return None;
    }
    let w = &g.civ(me)?.personality;
    let near = |id: &str| g.victory_percent(me, id).map(|v| v as i32 / 5 * 5);
    let mut all = vec![];
    if near("science").is_some() {
        all.push((w.science + near("science")?, "science"));
    }
    if let Some(v) = near("culture") {
        all.push((w.culture + v - 58, "culture"));
    }
    if let Some(v) = near("economic") {
        all.push((w.gold + v - 58, "gold"));
    }
    all.into_iter().max().map(|x| x.1)
}
fn persona(g: &Game, me: PlayerId) -> Personality {
    let mut w = g.civ(me).map(|c| c.personality.clone()).expect("majors have a civ");
    match ambition(g, me) {
        Some("science") => w.science += 40,
        Some("culture") => w.culture += 40,
        Some("gold") => w.gold += 40,
        _ => {}
    }
    w
}

/// Military weight of a player, from the figure every player can read in the leaders panel.
fn power(g: &Game, p: PlayerId) -> i64 {
    g.s.player(p).might + 20
}
/// How far ahead this bot thinks. The only thing difficulty buys, besides fewer slips.
fn foresight(g: &Game, me: PlayerId) -> u32 {
    g.difficulty(me).foresight
}
/// Whether a war goes so well that ending it now would waste it: far stronger, not worn out, and a town of theirs in reach.
fn pressing(g: &Game, me: PlayerId, them: PlayerId) -> bool {
    let weary = 25 + g.civ(me).map_or(0, |c| c.personality.aggression) / 3;
    foresight(g, me) > 0
        && g.s.at_war(me, them)
        && power(g, me) * 100 > power(g, them) * if shrewd(g, me) { 140 } else { 175 }
        && g.s.player(me).weariness < weary
        && g.s.cities_of(them).any(|x| g.knows_city(me, x) && g.s.cities_of(me).any(|y| g.s.grid.distance(x.tile, y.tile) <= 13))
}
/// Weighs how every city lives and how many soldiers are enough: the two hardest kinds of bot.
fn careful(g: &Game, me: PlayerId) -> bool {
    foresight(g, me) >= 3
}
/// Plans as a whole instead of step by step, see `shrewd` in rules.toml.
fn shrewd(g: &Game, me: PlayerId) -> bool {
    g.difficulty(me).shrewd
}
/// Wars of a team with a person on it are that person's to start and to end.
fn led_by_human(g: &Game, me: PlayerId) -> bool {
    g.s.majors().any(|o| g.s.allied(o.id, me) && !g.s.player(o.id).bot_controlled)
}

impl BotPolicy for HeuristicPolicy {
    fn name(&self) -> &'static str {
        "heuristic-v2"
    }

    fn play(&mut self, c: &mut BotCtx) {
        research(c);
        diplomacy(c);
        if c.stance == Stance::Full {
            statecraft(c);
            grand_works(c);
            espionage(c);
            doctrine(c);
        }
        units(c);
        cities(c);
        if c.stance == Stance::Full {
            spend(c);
        }
    }

    fn answer_deal(&self, g: &Game, me: PlayerId, d: &Deal) -> bool {
        if led_by_human(g, me) && d.give.iter().chain(&d.take).any(|i| matches!(i, DealItem::Peace)) {
            return false;
        }
        let (gain, cost) = deal_worth(g, me, d);
        // Friends on the same team lend a hand even at a loss.
        if g.s.allied(me, d.from) { gain * 2 + 60 >= cost } else { gain >= cost }
    }
}

/// What the receiver of `d` stands to gain and to pay, in gold.
pub fn deal_worth(g: &Game, me: PlayerId, d: &Deal) -> (i64, i64) {
    let them = if d.from == me { d.to } else { d.from };
    (d.give.iter().map(|i| item_value(g, me, them, i, true)).sum(), d.take.iter().map(|i| item_value(g, me, them, i, false)).sum())
}

/// Value to `me` of receiving (`get`) or handing over one item, in gold.
fn item_value(g: &Game, me: PlayerId, them: PlayerId, i: &DealItem, get: bool) -> i64 {
    let grudge = g.s.grievance(me, them) as i64;
    match i {
        DealItem::Gold { amount } => *amount,
        DealItem::GoldPerTurn { amount } => amount * if get { 14 } else { 18 },
        DealItem::Resource { id, amount } => {
            let lux = g.rs.resource_index(id).is_some_and(|r| g.rs.resource(r).kind == ResourceKind::Luxury);
            let (have, used) = g.resource_ledger(me, id);
            let base = if lux { 90 } else { 60 };
            // The first copy matters; spares are nearly free to give away.
            if get { if have > used && lux { 5 } else { base * amount } } else if have - used > *amount { 40 * amount } else { base * 3 * amount }
        }
        DealItem::City { id } => g.s.cities.get(id).map_or(0, |c| 250 + c.pop as i64 * 90) * if get { 1 } else { 6 },
        DealItem::Peace => {
            // Symmetric in the item list, so judge it once: winners want tribute, losers pay.
            let (mine, theirs) = (power(g, me), power(g, them));
            let edge = (mine - theirs) * 100 / (mine + theirs);
            let tired = g.s.player(me).weariness as i64;
            let v = 60 - edge * 5 + tired * 3 - if pressing(g, me, them) { 400 } else { 0 };
            if get { v } else { -v }
        }
        DealItem::Agreement { id } => {
            let Some(a) = g.rs.agreement(id) else { return if get { 0 } else { 100_000 } };
            let has = |t: &str| a.tags.iter().any(|x| x == t);
            let aggression = persona(g, me).aggression as i64;
            let v = if has("vassal") {
                // `give` means they become our vassal; `take` means we become theirs.
                return if get { 400 } else if power(g, me) * 5 < power(g, them) { 100 } else { 100_000 };
            } else if has("defensive") {
                60 - grudge * 4 - aggression / 2
            } else if has("research") {
                50 - grudge * 2
            } else {
                25 - grudge * 2
            };
            if get { v } else { -v }
        }
    }
}

// ---------- empire ----------

fn research(c: &mut BotCtx) {
    let w = persona(c.game, c.me);
    for k in [TreeKind::Tech, TreeKind::Civic] {
        if c.game.s.player(c.me).research[k as usize].current.is_some() {
            continue;
        }
        let g = &c.game;
        let me = c.me;
        let civ = &g.s.player(me).civ;
        let at_war = g.s.majors().any(|o| g.s.at_war(c.me, o.id));
        let coastal = g.s.cities_of(c.me).any(|x| g.is_coastal(x.tile));
        let tree = g.rs.tree(civ, k);
        let worth = |n: &NodeDef| -> i64 {
            let mut v = 40i64;
            for cap in &n.grants {
                v += match cap.as_str() {
                    x if x.starts_with("builds_farm") || x.starts_with("builds_mine") => 60,
                    x if x.starts_with("asks_") => 45,
                    x if ["farm_", "mine_", "boats_", "lumber_", "pasture_", "camp_", "plantation_", "quarry_"].iter().any(|p| x.starts_with(p)) => 32,
                    x if x.contains("librar") || x.contains("school") || x.contains("print_house") || x.contains("data_cent") || x.contains("univers") || x.contains("observ") || x.contains("research") => 30 + w.science as i64 / 2,
                    x if x.contains("monument") || x.contains("theatre") || x.contains("museum") || x.contains("broadcast") => 10 + w.culture as i64 / 2,
                    x if x.contains("trade") || x.contains("market") || x.contains("bank") => 25 + w.gold as i64 / 2,
                    x if x.contains("spy") => w.espionage as i64 / 2,
                    x if x.contains("galley") || x.contains("raider") || x.contains("frigate") || x.contains("harbor") || x.contains("ocean") => {
                        if coastal { w.naval as i64 / 2 } else { 2 }
                    }
                    x if x.starts_with("trains_") => (w.military as i64 / 3) * if at_war { 2 } else { 1 },
                    x if x.starts_with("reveals_") => 20,
                    x if x.contains("orbital") || x.contains("launch") => 120,
                    x if x.contains("factor") || x.contains("workshop") || x.contains("power_plant") || x.contains("irrigation") => 45,
                    x if x.starts_with("builds_") => 28,
                    _ => 12,
                };
            }
            v += n.modifiers.len() as i64 * 15 + if n.unique { 25 } else { 0 };
            v
        };
        // Judge whole paths, not single steps: a dull tech that opens a great one is a good
        // tech. The further a bot can see, the longer the paths it weighs.
        let known = &g.s.player(me).research[k as usize].known;
        let mut opts: Vec<(i64, Id)> = vec![];
        // Whoever wants to leave the cradle studies for it, however long the road.
        let stars: BTreeSet<&Id> = if ambition(g, me) == Some("science") { g.rs.buildings.values().filter(|b| b.tags.iter().any(|t| t == "space_step")).flat_map(|b| &b.requires).collect() } else { Default::default() };
        for goal in tree.nodes.values().filter(|n| !known.contains(&n.id)) {
            let mut need: BTreeSet<&Id> = [&goal.id].into();
            let mut stack = vec![&goal.id];
            while let Some(n) = stack.pop() {
                for p in tree.nodes[n].prereqs.iter().filter(|p| !known.contains(*p)) {
                    if need.insert(p) {
                        stack.push(p);
                    }
                }
            }
            let dream = goal.grants.iter().any(|c| stars.contains(c));
            if need.len() as u32 > 1 + foresight(g, me) && !dream {
                continue;
            }
            let Some(first) = need.iter().filter(|n| g.can_research(me, k, n)).min_by_key(|n| (g.research_cost(me, k, n), **n)) else { continue };
            let cost: i64 = need.iter().map(|n| g.research_cost(me, k, n)).sum();
            let value: i64 = need.iter().map(|n| worth(&tree.nodes[*n])).sum();
            opts.push((value * if dream { 4000 } else { 1000 } / cost.max(1), (*first).clone()));
        }
        opts.sort_by_key(|x| (Reverse(x.0), x.1.clone()));
        let slip = c.rng.percent(c.game.difficulty(me).mistake_pct) && !opts.is_empty();
        let pick = if slip { c.rng.below(opts.len() as u32) as usize } else { 0 };
        if let Some((v, id)) = opts.get(pick).cloned() {
            c.act(Command::Research { tree: k, node: id }, format!("best value per cost ({v})"));
        }
    }
}

/// What a strong player would do next, for the in-game advisor. Works on a copy, from exactly
/// what `me` can see, and never touches the match.
#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Advice {
    pub tech: Option<Id>,
    pub civic: Option<Id>,
    /// Best thing to build next, per city.
    pub builds: BTreeMap<CityId, Item>,
    /// Best place to settle, per settler.
    pub sites: BTreeMap<UnitId, u32>,
}
pub fn advise(game: &Game, me: PlayerId) -> Advice {
    let mut g = game.clone();
    g.events.clear();
    let Some(best) = g.rs.rules().ai.difficulty.iter().max_by_key(|d| d.foresight).map(|d| d.id.clone()) else { return Advice::default() };
    let pl = g.s.player_mut(me);
    pl.difficulty = best;
    pl.ready = false;
    for k in 0..2 {
        pl.research[k].current = None;
        pl.research[k].queue.clear();
    }
    let sites = g.s.units_of(me).filter(|u| g.udef(u).class == "settler").filter_map(|u| Some((u.id, settle_site(&g, me, u.tile, 6)?))).collect();
    let mut c = BotCtx::new(&mut g, me, Stance::Full);
    research(&mut c);
    let builds = c.game.city_ids(me).into_iter().filter_map(|id| Some((id, best_item(&mut c, id)?.1))).collect();
    let r = &c.game.s.player(me).research;
    Advice { tech: r[0].current.clone(), civic: r[1].current.clone(), builds, sites }
}

/// How well a choice suits this temperament: the data says which traits it appeals to.
fn suits(w: &Personality, appeal: &BTreeMap<String, i32>) -> i64 {
    appeal
        .iter()
        .map(|(k, v)| {
            let trait_ = match k.as_str() {
                "expansion" => w.expansion,
                "military" => w.military,
                "science" => w.science,
                "culture" => w.culture,
                "gold" => w.gold,
                "espionage" => w.espionage,
                "naval" => w.naval,
                "aggression" => w.aggression,
                "loyalty" => w.loyalty,
                _ => 50,
            };
            (trait_ * v) as i64
        })
        .sum::<i64>()
        / appeal.len().max(1) as i64
}

/// Laws, crises and promises: answered by temper, and never with money that is not there.
fn statecraft(c: &mut BotCtx) {
    let me = c.me;
    let w = persona(c.game, me);
    if let Some(crisis) = c.game.s.player(me).crisis.clone() {
        let g = &c.game;
        let Some(def) = g.rs.crisis(&crisis.id).cloned() else { return };
        let fighting = g.s.majors().any(|o| g.s.at_war(me, o.id));
        let purse = g.spendable(me).max(1);
        let best = (0..def.choice.len())
            .filter(|&i| g.choice_blocked(me, &def.choice[i]).is_none())
            .max_by_key(|&i| {
                let h = &def.choice[i];
                let mut v = suits(&w, &h.appeal) - h.gold * 160 / purse;
                // Do not promise what is already out of reach.
                if h.vow.as_ref().is_some_and(|x| x.test == VowTest::Peace) && fighting && g.s.player(me).weariness < 35 {
                    v -= 120;
                }
                (v, Reverse(i))
            });
        if let Some(i) = best {
            c.act(Command::Decide { choice: i }, format!("{}: {}", def.name, def.choice[i].name));
        }
    }
    if c.game.s.turn < c.game.next_law(me) {
        return;
    }
    let Some(charter) = c.game.open_charters(me).first().map(|x| (*x).clone()) else { return };
    let at_war = c.game.s.majors().any(|o| c.game.s.at_war(me, o.id));
    let sad = c.game.s.cities_of(me).map(|x| x.happiness).min().unwrap_or(0) < 1;
    let best = charter.law.iter().max_by_key(|l| {
        let mut v = suits(&w, &l.appeal);
        for m in &l.modifiers {
            v += match m.stat {
                sim_core::modifiers::Stat::Happiness => m.add as i64 * if sad { 60 } else { 15 },
                sim_core::modifiers::Stat::Combat | sim_core::modifiers::Stat::UnitCost if at_war => 30,
                _ => 0,
            };
        }
        (v, Reverse(&l.id))
    });
    if let Some(l) = best.map(|l| l.id.clone()) {
        c.act(Command::Enact { charter: charter.id, law: l }, "suits our people");
    }
}

/// Mega projects: one at a time, when there is peace to build it in and time left to enjoy it.
fn grand_works(c: &mut BotCtx) {
    let me = c.me;
    let g = &c.game;
    let w = persona(g, me);
    let war = g.s.majors().any(|o| g.s.at_war(me, o.id));
    let power: i64 = g.s.cities_of(me).filter(|x| x.occupied == 0).map(|x| x.yields.production).sum::<i64>() / SCALE;
    let calm = 18 + ((w.expansion + w.culture + w.gold) / 20).min(14) as i64;
    let under_way: Vec<Work> = g.active_works(me).cloned().collect();
    let mut set = vec![];
    for x in &under_way {
        let near_done = x.progress * 100 / (x.cost * SCALE).max(1) >= 65;
        let shield = g.work_def(&x.kind).is_some_and(|d| d.site == WorkSite::Ring);
        let want = if war && !shield { 8 } else if near_done { calm + 12 } else { calm } / if under_way.len() > 1 { 2 } else { 1 };
        // Give a new share only when the situation has really changed.
        if (x.effort as i64 - want).abs() >= 5 {
            set.push((x.id, want as u8));
        }
    }
    for (work, effort) in set {
        c.act(Command::SetWork { work, effort, driven: false }, "sharing out the work");
    }
    let g = &c.game;
    if war || !under_way.is_empty() || g.s.cities_of(me).count() < 2 || (g.s.turn + me as u32) % 3 != 1 {
        return;
    }
    let left = g.speed().turn_limit.saturating_sub(g.s.turn) as i64;
    let best = g
        .s
        .player(me)
        .openings
        .iter()
        .filter_map(|o| {
            let d = g.work_def(&o.kind)?;
            let turns = o.cost * 100 / (power * calm).max(1);
            if turns > 40 || turns + 35 > left {
                return None;
            }
            let y = |y: &Yields| y.array().iter().sum::<i64>();
            let gain = y(&d.city_yields) + y(&d.tile_yields) * o.tiles.len() as i64 + (d.city.len() + d.empire.len()) as i64 * 3 + if d.site == WorkSite::Strait || d.site == WorkSite::Range { 3 } else { 0 };
            Some(((gain * 10 + suits(&w, &d.appeal) / 4) * 100 / (turns + 12), Reverse(o.tiles[0]), o.kind.clone(), o.tiles[0]))
        })
        .max();
    if let Some((v, _, kind, tile)) = best {
        c.act(Command::StartWork { kind, tile, effort: calm as u8 }, format!("a work for the ages ({v})"));
    }
}

fn diplomacy(c: &mut BotCtx) {
    let me = c.me;
    // Answer the inbox first.
    let offers: Vec<Deal> = c.game.s.deals.values().filter(|d| d.to == me && !d.accepted).cloned().collect();
    if c.stance == Stance::Full {
        for d in offers {
            let yes = HeuristicPolicy.answer_deal(c.game, me, &d);
            if !c.act(Command::Respond { deal: d.id, accept: yes }, if yes { "worth it" } else { "not worth it" }) && yes {
                c.act(Command::Respond { deal: d.id, accept: false }, "could not honour it");
            }
        }
    }
    if c.stance == Stance::Caretaker {
        return;
    }
    let w = persona(c.game, me);
    let turn = c.game.s.turn;
    let rivals: Vec<PlayerId> = c.game.s.majors().filter(|o| o.id != me && !c.game.s.allied(me, o.id) && c.game.s.player(me).met.contains(&o.id)).map(|o| o.id).collect();
    let follows = led_by_human(c.game, me);
    let wars = rivals.iter().filter(|&&r| c.game.s.at_war(me, r)).count();
    // Sides fight as one, so count them as one.
    let host = |g: &Game, p: PlayerId| g.s.side(p).into_iter().map(|x| power(g, x)).sum::<i64>();
    let mine = host(c.game, me);
    let d = c.game.difficulty(me);
    let (war_edge, piles_on) = (d.war_edge, d.piles_on);
    let war_from = d.war_from * c.game.speed().turn_limit / 320;
    for r in rivals {
        let theirs = host(c.game, r);
        if c.game.s.at_war(me, r) {
            // Sue for peace when tired, losing, or stalemated.
            let since = c.game.s.relation(me, r).and_then(|x| x.war.as_ref()).map_or(turn, |x| x.since);
            let tired = c.game.s.player(me).weariness > 45 + w.aggression / 2;
            if !follows && turn > since + 8 && (tired || mine * 3 < theirs * 2 || (turn > since + 35 && !pressing(c.game, me, r))) && turn % 3 == u32::from(me) % 3 {
                let mut give = vec![DealItem::Peace];
                let gold = c.game.spendable(me) / 2;
                if mine * 2 < theirs && gold > 20 {
                    give.push(DealItem::Gold { amount: gold });
                }
                c.act(Command::Propose { to: r, give, take: vec![] }, "suing for peace");
            }
            continue;
        }
        // Friendly business every few turns, staggered so inboxes do not flood.
        if turn % 9 == (u32::from(me) * 2 + u32::from(r)) % 9 {
            for id in ["embassy", "open_borders", "research_agreement", "defensive_pact", "alliance"] {
                // Nobody signs papers with a warmonger, or with somebody they have just denounced.
                let calm = c.game.s.grievance(me, r) < 10 && c.game.s.player(r).infamy < 60 && c.game.s.accused(me, r).is_none_or(|t| t + 25 < turn);
                let close = !["defensive_pact", "alliance"].contains(&id) || (calm && c.rng.percent(100 - w.aggression));
                if calm && close && c.act(Command::Propose { to: r, give: vec![DealItem::Agreement { id: id.into() }], take: vec![] }, format!("proposing {id}")) {
                    break;
                }
            }
        }
        // War: a clear edge, a neighbour in reach, and the temperament for it.
        let near = c.game.s.cities_of(r).filter(|x| c.game.knows_city(me, x)).any(|x| c.game.s.cities_of(me).any(|y| c.game.s.grid.distance(x.tile, y.tile) <= 13));
        let ready = c.game.s.units_of(me).filter(|u| c.game.is_military(u)).count() >= 4 + c.game.s.cities_of(me).count() / 2;
        let edge = mine * 100 / theirs.max(1);
        let busy = c.game.s.majors().any(|o| c.game.s.at_war(o.id, r));
        let shame = c.game.s.player(r).infamy as i64;
        let own_shame = c.game.s.player(me).infamy;
        let need = 210 + war_edge - w.aggression as i64 - c.game.s.grievance(me, r) as i64 / 2 - shame / 2;
        // Say it out loud first: to an outlaw because it is right, to a target because it is lawful.
        let quarrel = c.game.s.grievance(me, r) >= 15 || (w.aggression >= 55 && near && edge > need + 20 && turn > war_from && !busy);
        if !follows && wars == 0 && own_shame < 25 && c.game.s.accused(me, r).is_none_or(|t| t + 40 < turn) && (shame >= 60 || quarrel) && c.rng.percent(if shame >= 60 { 25 } else { 6 }) {
            c.act(Command::Denounce { target: r }, if shame >= 60 { "the world must say it" } else { "a warning" });
        }
        if !follows && wars == 0 && near && ready && turn > war_from && (piles_on || !busy) && edge > need && c.game.s.player(me).weariness < 20 && c.rng.percent(3 + w.aggression / 12) {
            // A war needs a reason the world can live with. Without one, there is no war.
            let limit = 12 + w.aggression / 2 - own_shame;
            let mut cbs: Vec<(i32, Id)> = c
                .game
                .rs
                .src
                .diplomacy
                .casus_belli
                .iter()
                .filter(|cb| cb.infamy <= limit && cb.test != CbTest::Always && c.game.casus_belli_ok(me, r, cb))
                .map(|cb| (cb.infamy * 4 + cb.grievance_pct, cb.id.clone()))
                .collect();
            cbs.sort();
            if let Some((_, cb)) = cbs.first().cloned() {
                if c.act(Command::DeclareWar { target: r, casus_belli: cb }, format!("strength edge {edge}%")) {
                    return;
                }
            }
        }
    }
    // Courting city-states: finish fights we can win.
    let cost = c.game.rs.src.minors.envoy_cost * SCALE;
    for _ in 0..3 {
        let reserve = if c.game.has_cap(me, "unlocks_religion") && c.game.s.player(me).religion.is_none() && c.game.s.religions_founded.len() < c.game.religion_slots() {
            c.game.rs.rules().doctrine.found_cost * SCALE
        } else {
            0
        };
        if c.game.s.player(me).influence < cost + reserve {
            break;
        }
        let best = c
            .game
            .s
            .players
            .iter()
            .filter(|p| p.alive && c.game.s.player(me).met.contains(&p.id) && !c.game.s.at_war(me, p.id))
            .filter_map(|p| p.minor.as_ref().map(|m| (p.id, m)))
            .filter(|(_, m)| m.suzerain != Some(me) || m.influence.get(&me).copied().unwrap_or(0) < 80)
            .max_by_key(|(id, m)| (m.influence.get(&me).copied().unwrap_or(0) - m.influence.values().max().copied().unwrap_or(0) / 2, Reverse(*id)))
            .map(|x| x.0);
        let Some(m) = best else { break };
        if !c.act(Command::Envoy { minor: m }, "seeking suzerainty") {
            break;
        }
    }
    if let Some(s) = c.game.s.congress.session.clone() {
        if !s.votes.contains_key(&me) {
            let def = c.game.rs.src.diplomacy.resolution.iter().find(|r| r.id == s.resolution).unwrap().clone();
            let mut spare = 0;
            while spare < 5 && c.game.vote_price(spare + 1) * SCALE * 2 <= c.game.s.player(me).influence {
                spare += 1;
            }
            let (support, target) = match def.effect {
                ResolutionEffect::DiplomaticPoints => (true, Some(me)),
                ResolutionEffect::Sanction => {
                    let foe = s.target_options.iter().copied().filter(|&t| t != me).max_by_key(|&t| (c.game.s.grievance(me, t) as i64 * 5 + c.game.s.player(t).score, Reverse(t)));
                    (foe.is_some(), foe)
                }
                ResolutionEffect::CatchUp => {
                    let lead = c.game.s.majors().filter(|o| c.game.tech_count(o.id, TreeKind::Tech) > c.game.tech_count(me, TreeKind::Tech)).count();
                    (lead * 2 >= s.target_options.len(), None)
                }
                ResolutionEffect::Modifiers => (def.id != "arms_limitation" || w.military < 50, None),
            };
            c.act(Command::Vote { support, target, votes: spare }, "congress vote");
        }
    }
}

fn doctrine(c: &mut BotCtx) {
    let me = c.me;
    if c.game.s.player(me).religion.is_none() && c.game.has_cap(me, "unlocks_religion") {
        let g = &c.game;
        let taken: Vec<Id> = g.s.players.iter().flat_map(|p| p.tenets.clone()).collect();
        let mut tenets: Vec<Id> = g.rs.src.doctrines.tenet.iter().map(|t| t.id.clone()).filter(|t| !taken.contains(t)).collect();
        let mut faiths: Vec<Id> = g
            .rs
            .src
            .doctrines
            .doctrine
            .iter()
            .filter(|d| d.kind == DoctrineKind::Religion && !g.s.religions_founded.contains(&d.id))
            .map(|d| d.id.clone())
            .collect();
        let n = g.rs.src.doctrines.tenets_per_religion;
        c.rng.shuffle(&mut tenets);
        c.rng.shuffle(&mut faiths);
        tenets.truncate(n);
        if let Some(d) = faiths.first() {
            c.act(Command::FoundReligion { doctrine: d.clone(), tenets }, "founding a faith");
        }
    }
    if c.game.s.player(me).ideology.is_none() && c.game.has_cap(me, "unlocks_ideology") {
        let w = persona(c.game, me);
        let pick = if w.aggression >= 50 { "supremacy" } else if w.science + w.gold > w.loyalty * 2 - 10 { "liberty" } else { "solidarity" };
        c.act(Command::AdoptIdeology { doctrine: pick.into() }, "fits our temperament");
    }
}

fn espionage(c: &mut BotCtx) {
    let me = c.me;
    let spies: Vec<Spy> = c.game.s.spies.values().filter(|s| s.owner == me).cloned().collect();
    for (i, s) in spies.into_iter().enumerate() {
        if s.captured_by.is_some() {
            if c.game.spendable(me) > 300 {
                c.act(Command::SpyRansom { spy: s.id }, "bringing our agent home");
            }
            continue;
        }
        if s.travelling || s.mission.is_some() || s.cooldown_until > c.game.s.turn {
            continue;
        }
        let Some(city) = s.city.and_then(|x| c.game.s.cities.get(&x)) else { continue };
        if city.owner == me {
            // Keep every third agent at home, send the rest to the richest rival city we know.
            let target = c
                .game
                .s
                .cities
                .values()
                .filter(|t| t.owner != me && !c.game.s.allied(t.owner, me) && c.game.s.player(t.owner).kind == PlayerKind::Major && c.game.knows_city(me, t))
                .filter(|t| !c.game.s.player(t.owner).spy_offences.get(&me).is_some_and(|&u| u > c.game.s.turn))
                .max_by_key(|t| (c.game.s.grievance(me, t.owner) as i64 + t.pop as i64 * 5 + c.game.tech_count(t.owner, TreeKind::Tech) as i64 * 2, Reverse(t.id)))
                .map(|t| t.id);
            match target {
                Some(t) if i % 3 != 2 => {
                    c.act(Command::SpyMove { spy: s.id, city: t }, "infiltrating a rival");
                }
                _ => {
                    c.act(Command::SpyMission { spy: s.id, mission: "counter_intel".into() }, "guarding the realm");
                }
            }
            continue;
        }
        let owner = city.owner;
        let hostile = c.game.s.grievance(me, owner) > 25 || c.game.s.at_war(me, owner);
        let behind = c.game.tech_count(owner, TreeKind::Tech) > c.game.tech_count(me, TreeKind::Tech);
        let mut best: Option<(i32, Id)> = None;
        for m in &c.game.rs.src.espionage.mission {
            let Ok(o) = c.game.preview_mission(me, s.id, &m.id) else { continue };
            let worth = match m.id.as_str() {
                "steal_tech" => if behind { 95 } else { 0 },
                "siphon_funds" => 55,
                "sabotage_production" | "sabotage_district" => if hostile { 60 } else { 5 },
                "incite_unrest" => if hostile { 70 } else { 5 },
                _ => 12,
            };
            let v = worth * o.success / 100 - (100 - o.success) * o.capture / 100 / 2 - o.detect / 5;
            if best.as_ref().is_none_or(|b| v > b.0) {
                best = Some((v, m.id.clone()));
            }
        }
        if let Some((v, m)) = best {
            c.act(Command::SpyMission { spy: s.id, mission: m }, format!("expected value {v}"));
        }
    }
}

// ---------- cities ----------

fn military_need(c: &BotCtx) -> i64 {
    let g = &c.game;
    let w = persona(g, c.me);
    let cities = g.s.cities_of(c.me).count() as i64;
    let war = g.s.majors().any(|o| g.s.at_war(c.me, o.id));
    let have = g.s.units_of(c.me).filter(|u| g.is_military(u) && g.uclass(u).id != "recon").count() as i64;
    let mut want = 1 + cities + cities * w.military as i64 / 90;
    if careful(g, c.me) {
        // It fights with fewer soldiers, better used, and lives off what they would have cost.
        want = want * 60 / 100;
        // But weakness invites war: it keeps up with the strongest neighbour, whose might everybody can read.
        let near = |o: PlayerId| g.s.cities_of(o).filter(|x| g.knows_city(c.me, x)).any(|x| g.s.cities_of(c.me).any(|y| g.s.grid.distance(x.tile, y.tile) <= 13));
        let top = g.s.majors().filter(|o| o.id != c.me && !g.s.allied(c.me, o.id) && near(o.id)).map(|o| power(g, o.id)).max().unwrap_or(0);
        if power(g, c.me) * 100 < top * 75 {
            want = want.max(have + 2);
        }
    }
    if war {
        want = want * 7 / 4 + 1;
    }
    want - have
}

fn cities(c: &mut BotCtx) {
    let me = c.me;
    for id in c.game.city_ids(me) {
        // Shoot first: the preview is free and the strike costs nothing.
        let city = &c.game.s.cities[&id];
        if c.game.city_can_strike(city) {
            let near = c.game.s.grid.range(city.tile, c.game.rs.rules().city.strike_range);
            if let Some(t) = near.into_iter().find(|&t| c.game.hostile_at(me, t)) {
                c.act(Command::CityStrike { city: id, target: t }, "defending the walls");
            }
        }
        let city = &c.game.s.cities[&id];
        let mut focus = if city.pop < 4 { Focus::Food } else if city.happiness < -1 { Focus::Gold } else { Focus::Balanced };
        if careful(c.game, me) && city.occupied == 0 {
            // Try every way of living and keep the best one, once in a while.
            if (c.game.s.turn + id) % 4 != 0 {
                focus = city.focus;
            } else {
                let w = persona(c.game, me);
                let eats = city.pop as i64 * c.game.rs.rules().city.food_per_pop * SCALE;
                let hungry = city.happiness >= -1;
                focus = [Focus::Balanced, Focus::Food, Focus::Production, Focus::Gold, Focus::Science, Focus::Culture]
                    .into_iter()
                    .max_by_key(|&f| {
                        let y = c.game.try_focus(id, f).unwrap_or_default();
                        let spare = y.food - eats;
                        spare.min(900) * if hungry { 9 } else { 2 } + spare.min(0) * 30 + y.production * 14 + y.gold * (5 + w.gold as i64 / 25) + y.science * (11 + w.science as i64 / 20) + y.culture * (8 + w.culture as i64 / 20)
                    })
                    .unwrap();
            }
        }
        if city.focus != focus {
            c.act(Command::Focus { city: id, focus }, "tuning citizens");
        }
        if c.game.s.cities[&id].queue.is_empty() {
            match best_item(c, id) {
                Some((v, item)) => {
                    c.act(Command::Queue { city: id, items: vec![item] }, format!("utility {v}"));
                }
                None => purpose(c, id),
            }
        }
    }
}

/// Nothing worth building: give the city something to live for.
fn purpose(c: &mut BotCtx, id: CityId) {
    let me = c.me;
    let g = &c.game;
    let w = persona(g, me);
    let city = &g.s.cities[&id];
    let working = g.active_works(me).any(|x| !x.halted);
    let lean = g.food_surplus(city) < 0;
    let sad = city.happiness < 0;
    let best = g
        .rs
        .rules()
        .purpose
        .iter()
        .filter(|p| p.requires.as_ref().is_none_or(|x| g.has_cap(me, x)))
        .max_by_key(|p| {
            let y = &p.give;
            let mut v = suits(&w, &p.appeal);
            v += if p.works && working { 500 } else { 0 };
            v += y.food * if lean { 12 } else { 0 };
            v += y.gold * if g.s.player(me).income.gold < 0 { 14 } else { 1 };
            v += p.modifiers.iter().filter(|m| m.stat == sim_core::modifiers::Stat::Happiness).map(|m| m.add as i64).sum::<i64>() * if sad { 300 } else { 0 };
            v += p.modifiers.iter().filter(|m| m.stat == sim_core::modifiers::Stat::Loyalty).map(|m| m.add as i64).sum::<i64>() * if city.loyalty < 50 { 150 } else { 0 };
            (v, Reverse(&p.id))
        })
        .map(|p| p.id.clone());
    if best.is_some() && best != city.purpose {
        c.act(Command::Purpose { city: id, purpose: best }, "a city with nothing left to build");
    }
}

/// How well a class of soldier does against the soldiers this bot can see its enemies field.
fn answers(g: &Game, me: PlayerId, class: &str) -> i64 {
    let foes: Vec<&str> = g.s.units.values().filter(|u| g.s.at_war(me, u.owner) && g.is_military(u) && g.unit_visible_to(me, u)).map(|u| g.udef(u).class.as_str()).collect();
    if foes.is_empty() {
        return 0;
    }
    let against = |a: &str, b: &str| -> i64 {
        g.rs.classes[a].modifiers.iter().filter(|m| m.when.iter().any(|w| matches!(w, sim_core::modifiers::Cond::Vs(v) if v == b))).map(|m| m.add as i64).sum()
    };
    foes.iter().map(|f| against(class, f) - against(f, class)).sum::<i64>() * 10 / foes.len() as i64
}

fn best_item(c: &mut BotCtx, id: CityId) -> Option<(i64, Item)> {
    let w = persona(c.game, c.me);
    let need = military_need(c);
    let mistake = c.game.difficulty(c.me).mistake_pct;
    let g = &c.game;
    let me = c.me;
    let city = &g.s.cities[&id];
    let n_cities = g.s.cities_of(me).count() as i64;
    let class_count = |cl: &str| -> i64 {
        let units = g.s.units_of(me).filter(|u| g.udef(u).class == cl).count();
        let queued = g.s.cities_of(me).filter(|x| matches!(x.queue.first(), Some(Item::Unit(u)) if g.rs.unit(u).class == cl)).count();
        (units + queued) as i64
    };
    let threatened = c.maps().threat.contains_key(&city.tile);
    let prod = (city.yields.production / SCALE).max(1);
    let income = g.s.player(me).income.gold / SCALE;
    let open = settle_site(g, me, city.tile, 9).is_some();
    let late = g.s.turn * 100 / g.speed().turn_limit;
    let sight = foresight(g, me) as i64;
    let mut scored: Vec<(i64, Item)> = vec![];
    let room = (g.city_room(city) as i64, g.lots_taken(city).len() as i64);
    for item in g.build_options(city) {
        let cost = g.item_cost(city, &item);
        let value = || Some(match &item {
            Item::Unit(u) => {
                let d = g.rs.unit(u);
                let cl = g.rs.class_of(u);
                match d.class.as_str() {
                    "settler" => {
                        let room = open;
                        // Empty land is worth taking for as long as there is any.
                        let max = 2 + w.expansion as i64 / 14 + sight.min(3) * 2 + late as i64 / 16;
                        if !room || n_cities + class_count("settler") >= max || threatened || class_count("settler") >= 1 + sight.min(2) || city.happiness < 0 { 0 } else { 380 + w.expansion as i64 * 3 }
                    }
                    "builder" => if class_count("builder") * (4 - sight.min(3) / 3) < n_cities * 2 + 1 { if shrewd(g, me) { 400 } else { 240 } } else { 0 },
                    "trader" => (if shrewd(g, me) { 360 } else { 200 }) + w.gold as i64 * 2,
                    "spy" => 60 + w.espionage as i64 * 2,
                    "envoy" => if class_count("envoy") < 1 { 60 } else { 0 },
                    "commander" => if class_count("commander") < 1 && need < 2 && n_cities > 3 { 110 } else { 0 },
                    "medic" | "logistics" | "engineer" | "anti_air" => if class_count(&d.class) < 1 && n_cities > 4 { 45 } else { 0 },
                    "recon" => if class_count("recon") < 1 && g.s.turn < 60 { 90 } else { 0 },
                    _ if income < -3 && !threatened => 0,
                    _ => {
                        let naval = cl.domain == Domain::Sea;
                        if naval && (class_count(&d.class) >= 1 + w.naval as i64 / 40 || w.naval < 30) {
                            0
                        } else if cl.layer == Layer::Air && class_count(&d.class) >= 2 {
                            0
                        } else {
                            // Quality per cost, with variety so one counter cannot beat the army.
                            let q = d.strength.max(d.ranged) as i64;
                            let dup = class_count(&d.class) * 12;
                            let urgency = if threatened { 300 } else if need > 0 { (90 - sight * 17).max(20) + need * 35 } else if g.rs.rules().purpose.is_empty() { 8 } else { return None };
                            let keen = if g.difficulty(me).shrewd { answers(g, me, &d.class) } else { 0 };
                            (urgency + keen + w.military as i64 + w.army.get(&d.class).map_or(0, |x| *x as i64)) * q / 50 - dup
                        }
                    }
                }
            }
            Item::Building(b) => {
                let d = g.rs.building(b);
                let y = &d.yields;
                let grow = if shrewd(g, me) { 180 } else { 100 };
                let mut v = y.food * 26 * grow / 100 + y.production * 34 + y.gold * (12 + w.gold as i64 / 8) + y.science * (16 + w.science as i64 / 5) + y.culture * (14 + w.culture as i64 / 5) + y.influence * 22;
                for m in d.modifiers.iter().chain(&d.empire) {
                    let pct = m.pct as i64;
                    let base = |i: usize| city.yields.array()[i] / SCALE;
                    v += match m.stat {
                        sim_core::modifiers::Stat::Science => pct * base(3) / 4,
                        sim_core::modifiers::Stat::Gold => pct * base(2) / 6,
                        sim_core::modifiers::Stat::Production => pct * base(1) / 3,
                        sim_core::modifiers::Stat::Culture => pct * base(4) / 4,
                        sim_core::modifiers::Stat::Happiness => m.add as i64 * if city.happiness < 2 { 60 } else { 15 },
                        sim_core::modifiers::Stat::Loyalty => m.add as i64 * if city.loyalty < 60 { 50 } else { 8 },
                        sim_core::modifiers::Stat::TradeCapacity => m.add as i64 * 70,
                        sim_core::modifiers::Stat::Growth => pct * 2,
                        _ => 12,
                    };
                }
                v += d.walls as i64 * if threatened { 4 } else { 1 } / 3;
                v -= d.upkeep * if income < 3 { 40 } else { 10 };
                if d.kind == BuildingKind::Wonder {
                    v = v * 3 / 2 + w.culture as i64;
                    if cost / prod > 25 { v = 0 }
                }
                if d.kind == BuildingKind::Project {
                    v = if d.tags.iter().any(|t| t == "space_step") { 5000 } else { 25 + late as i64 / 5 };
                }
                // The last lots go to what is worth most here, not to what is quickest.
                if room.0 > 0 && room.0 - room.1 <= 2 && g.lot(b).is_some_and(|l| !g.lots_taken(city).contains(l)) {
                    v = v * 3 / 4 - 20;
                }
                v
            }
        });
        let v: i64 = value().unwrap_or(0);
        if v > 0 {
            // Prefer quick wins: value over time, softened so big things still happen.
            let turns = (cost / prod).max(1);
            scored.push((v * 100 / (turns + 8), item));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    if scored.len() > 1 && c.rng.percent(mistake) {
        // A slip is a plausible choice that is not the right one.
        let n = c.rng.below(scored.len().min(5) as u32) as usize;
        return scored.into_iter().nth(n);
    }
    scored.into_iter().next()
}

fn spend(c: &mut BotCtx) {
    let me = c.me;
    // A people of merchants whose fortune is made stops spending: a full treasury wins the match.
    let saving = persona(c.game, me).gold >= 60
        && c.game.active_victories().find(|v| v.kind == "economy").is_some_and(|v| {
            let pl = c.game.s.player(me);
            let need = |k: &str| v.params[k] * c.game.speed().cost_pct / 100;
            let routes = c.game.s.routes.values().filter(|r| r.owner == me).count() as i64;
            pl.lifetime.gold / SCALE >= need("lifetime_gold") && routes >= v.params["routes"]
        });
    // Upgrades first, then emergencies, then a tile or a building.
    let ups: Vec<(i64, UnitId)> = c.game.s.units_of(me).filter_map(|u| Some((c.game.upgrade_price(u, c.game.upgrade_target(u)?), u.id))).collect();
    for (price, u) in ups {
        if !saving && c.game.spendable(me) > price + 60 {
            c.act(Command::Upgrade { unit: u }, "modernising");
        }
    }
    for id in c.game.city_ids(me) {
        let gold = c.game.spendable(me);
        let city = &c.game.s.cities[&id];
        let danger = c.maps().threat.contains_key(&city.tile);
        let Some(item) = city.queue.first().cloned() else { continue };
        if saving && !danger {
            continue;
        }
        let price = c.game.rush_price(city, &item);
        let settler = matches!(&item, Item::Unit(u) if c.game.rs.unit(u).class == "settler");
        let keep = if danger { 0 } else if settler { 30 } else if let Some(k) = c.game.difficulty(me).keep_gold { k } else { [420, 220, 120, 60][foresight(c.game, me).min(3) as usize] };
        if gold > price + keep {
            c.act(Command::Rush { city: id, item }, if danger { "under threat" } else { "surplus gold" });
        } else if gold > 260 {
            if let Some(t) = c.game.next_border_tile(&c.game.s.cities[&id]) {
                if c.game.seen_resource(me, t).is_some() {
                    c.act(Command::BuyTile { city: id, tile: t }, "claiming a resource");
                }
            }
        }
    }
}

// ---------- units ----------

/// Best legal city site near `from`, scored by surroundings and distance.
/// The founding rules, judged only by what `me` has seen.
fn open_land(g: &Game, me: PlayerId, t: u32, towns: &[(u32, PlayerId)]) -> bool {
    let ti = g.tile_known(me, t);
    !g.is_water(t) && ti.elev != Elevation::Mountain && g.natural_wonder(t).is_none() && ti.owner.is_none_or(|o| o == me) && towns.iter().all(|&(x, _)| g.s.grid.distance(x, t) >= g.rs.rules().city.min_distance)
}

fn settle_site(g: &Game, me: PlayerId, from: u32, radius: i32) -> Option<u32> {
    let pl = g.s.player(me);
    let towns: Vec<(u32, PlayerId)> = g.s.cities.values().filter_map(|c| Some((c.tile, g.city_known(me, c.tile)?))).collect();
    g.s.grid
        .range(from, radius)
        .into_iter()
        .filter(|&t| pl.explored.get(t) && open_land(g, me, t, &towns))
        .map(|t| {
            let mut v = 0i64;
            for n in g.s.grid.range(t, 2) {
                if !pl.explored.get(n) {
                    continue;
                }
                let tile = g.tile_known(me, n);
                if tile.owner.is_none_or(|o| o == me) {
                    let y = g.yields_of(me, n, &tile);
                    v += y.food * 3 + y.production * 3 + y.gold * 2 + y.science + y.culture;
                    if g.seen_resource(me, n).is_some() {
                        v += 6;
                    }
                }
            }
            if g.has_fresh_water(t) {
                v += 14;
            } else if g.is_coastal(t) {
                v += 8;
            }
            // Foreign pressure makes a poor cradle.
            let near_foe = towns.iter().any(|&(x, owner)| owner != me && g.s.grid.distance(x, t) <= 5);
            (v - g.s.grid.distance(from, t) as i64 * 4 - if near_foe { 30 } else { 0 }, Reverse(t))
        })
        .max()
        .filter(|x| x.0 > 25)
        .map(|x| x.1 .0)
}

/// Every shot that is already in reach, weighed together: targets that fall if all who can strike them
/// do come first, and nobody spends an attack on a wall while a wounded soldier stands beside it.
fn volley(c: &mut BotCtx) {
    let me = c.me;
    if c.game.s.enemies_of(me).next().is_none() {
        return;
    }
    let mine: Vec<UnitId> = c.game.s.units_of(me).filter(|u| c.game.is_military(u)).map(|u| u.id).collect();
    for id in &mine {
        let g = &c.game;
        let u = &g.s.units[id];
        if u.moves > 0 && !u.embarked && g.unit_has(u, "setup") && !g.unit_has(u, "no_setup") && !u.setup && u.attacks == 0 {
            let reach = g.unit_range(u);
            if g.s.grid.range(u.tile, reach).into_iter().any(|t| g.target_at(u, t).is_some()) {
                c.act(Command::Setup { unit: *id }, "deploying");
            }
        }
    }
    for _ in 0..40 {
        let g = &c.game;
        let mut shots: Vec<(UnitId, u32, i32, i32, i32, bool)> = vec![];
        let mut sum: BTreeMap<u32, i32> = BTreeMap::new();
        for id in &mine {
            let Some(u) = g.s.units.get(id).filter(|u| u.moves > 0 && !u.embarked) else { continue };
            for t in g.s.grid.range(u.tile, g.unit_range(u)) {
                if g.can_attack(u, t).is_err() {
                    continue;
                }
                let Ok(p) = g.preview_attack(me, *id, t) else { continue };
                let mut v = p.deals.avg - p.takes.avg * 9 / 10 + p.kill_chance / 2 - p.death_chance;
                if p.vs_city {
                    v += if p.captures && p.kill_chance > 0 { 200 } else { p.wall_damage / 3 };
                }
                if !p.ranged && g.s.city_at(u.tile).is_some() {
                    v -= 14;
                }
                *sum.entry(t).or_default() += p.deals.avg;
                shots.push((*id, t, v, p.deals.avg, p.takes.avg, p.ranged));
            }
        }
        let left = |t: u32| g.s.units_at(t).filter(|u| g.s.at_war(me, u.owner)).map(|u| u.hp).max().or_else(|| g.s.city_at(t).map(|x| x.hp + x.walls)).unwrap_or(100);
        let best = shots
            .into_iter()
            .map(|(id, t, v, deals, takes, ranged)| {
                let falls = sum[&t] >= left(t);
                // The free shots go first, the charge finishes what they began.
                (v + if falls { 40 } else { 0 } + if ranged { 12 } else { -takes / 4 } + if deals >= left(t) { 25 } else { 0 }, Reverse(id), t)
            })
            .max();
        match best {
            Some((v, Reverse(id), t)) if v > 0 => {
                if !c.act(Command::Attack { unit: id, target: t }, format!("a concerted blow ({v})")) {
                    return;
                }
            }
            _ => return,
        }
    }
}

fn units(c: &mut BotCtx) {
    let me = c.me;
    if shrewd(c.game, me) && c.stance == Stance::Full {
        volley(c);
    }
    let mut ids: Vec<(i32, UnitId)> = c
        .game
        .s
        .units_of(me)
        .map(|u| {
            let d = c.game.udef(u);
            // Shooters soften targets before the charge; civilians move last, behind the line.
            let rank = if d.ranged > 0 { 0 } else if c.game.is_military(u) { 1 } else { 2 };
            (rank, u.id)
        })
        .collect();
    ids.sort_unstable();
    for (_, id) in ids {
        promote(c, id);
        let Some(u) = c.game.s.units.get(&id) else { continue };
        if u.owner != me {
            continue;
        }
        match c.game.uclass(u).id.as_str() {
            "settler" => settler(c, id),
            "builder" | "engineer" => builder(c, id),
            "trader" => trader(c, id),
            "great_person" | "envoy" => expend(c, id),
            "commander" | "medic" | "logistics" | "anti_air" => follow_army(c, id),
            _ if c.game.is_military(u) => fighter(c, id),
            _ => {}
        }
        if c.game.s.outcome.is_some() {
            return;
        }
    }
}

fn promote(c: &mut BotCtx, id: UnitId) {
    for _ in 0..8 {
        let Some(u) = c.game.s.units.get(&id) else { return };
        // Finish a branch before starting another.
        let pick = c
            .game
            .promotion_choices(u)
            .into_iter()
            .max_by_key(|p| (p.elite, p.tier, u.promotions.iter().any(|q| c.game.rs.promotions[q].branch == p.branch), Reverse(p.id.clone())))
            .map(|p| p.id.clone());
        match pick {
            Some(p) => {
                if !c.act(Command::Promote { unit: id, promotion: p }, "veterancy") {
                    return;
                }
            }
            None => return,
        }
    }
}

/// Moves toward a tile using the search budget, or one greedy step when it is spent.
fn go(c: &mut BotCtx, id: UnitId, to: u32, why: &str) -> bool {
    let Some(u) = c.game.s.units.get(&id).cloned() else { return false };
    if u.tile == to || u.moves <= 0 {
        return false;
    }
    if !c.exhausted() {
        let mut budget = c.budget.clone();
        let path = {
            let maps = c.maps();
            c.game.find_path(&u, to, &maps.occ, &mut budget, true)
        };
        c.budget = budget;
        if let Some(p) = path {
            if let Some(&end) = p.steps.last() {
                return c.act(Command::Move { unit: id, to: end }, why);
            }
        }
    }
    let step = {
        let maps = c.maps();
        let m = c.game.mover(&u);
        let g = &c.game.s.grid;
        g.neighbors(u.tile)
            .filter(|&n| g.distance(n, to) < g.distance(u.tile, to) && c.game.entry(&m, n, &maps.occ) == Entry::Stop)
            .min_by_key(|&n| (g.distance(n, to), c.game.step_cost(&m, u.tile, n), n))
    };
    match step {
        Some(n) => c.act(Command::Move { unit: id, to: n }, format!("{why} (local step)")),
        None => false,
    }
}

fn settler(c: &mut BotCtx, id: UnitId) {
    let me = c.me;
    let here = c.game.s.units[&id].tile;
    let first = c.game.s.player(me).capital.is_none();
    let site = settle_site(c.game, me, here, if first { 2 } else { 10 });
    let settle_now = c.game.can_settle(me, here).is_ok() && (site.is_none_or(|s| s == here) || (first && c.game.s.turn > 2));
    if settle_now && c.act(Command::Found { unit: id }, "a good site") {
        return;
    }
    if let Some(s) = site {
        if go(c, id, s, "heading to a city site") && c.game.s.units.get(&id).is_some_and(|u| u.tile == s && u.moves > 0) {
            c.act(Command::Found { unit: id }, "a good site");
        }
    } else if let Some(home) = c.game.s.player(me).capital.map(|x| c.game.s.cities[&x].tile) {
        go(c, id, home, "nowhere to settle");
    }
}

fn builder(c: &mut BotCtx, id: UnitId) {
    let me = c.me;
    if c.game.s.units[&id].moves <= 0 {
        return;
    }
    let mut budget = c.budget.clone();
    let job = {
        let maps = c.maps();
        c.game.best_job(id, &maps.occ, &mut budget, &|t| maps.threat.contains_key(&t))
    };
    c.budget = budget;
    let here = c.game.s.units[&id].tile;
    let Some((t, job)) = job else {
        // Out of work or out of safe ground: wait behind walls.
        let home = c.game.s.cities_of(me).min_by_key(|x| (c.game.s.grid.distance(x.tile, here), x.id)).map(|x| x.tile);
        if !home.is_some_and(|h| h != here && go(c, id, h, "waiting for work")) {
            c.act(Command::Sleep { unit: id }, "nothing to build");
        }
        return;
    };
    if t != here && !go(c, id, t, "to the worksite") {
        return;
    }
    if c.game.s.units.get(&id).is_some_and(|x| x.tile == t && x.moves > 0) {
        match job {
            Job::Improve(i) => c.act(Command::Improve { unit: id, improvement: i }, "improving the land"),
            Job::Repair => c.act(Command::Repair { unit: id }, "repairs"),
            Job::Road => c.act(Command::Road { unit: id }, "joining our cities by road"),
        };
    }
}

fn trader(c: &mut BotCtx, id: UnitId) {
    let me = c.me;
    let u = c.game.s.units[&id].clone();
    let w = persona(c.game, me);
    if let Some(home) = c.game.s.city_at(u.tile).filter(|x| x.owner == me).map(|x| x.id) {
        let mut opts: Vec<(i64, CityId)> = vec![];
        for t in c.game.s.cities.values() {
            // Cheap filters first; the path search only runs for plausible partners.
            if t.id == home || c.game.s.grid.distance(t.tile, u.tile) > 20 || !c.game.knows_city(me, t) || c.game.s.at_war(me, t.owner) {
                continue;
            }
            let (y, _) = c.game.route_yields(me, home, t.id, c.game.s.grid.distance(t.tile, u.tile) as i64);
            let young = c.game.s.cities[&home].pop < 5;
            let quest = c.game.s.player(t.owner).minor.as_ref().is_some_and(|m| m.quests.iter().any(|q| q.player == me && q.quest == "trade_with_us"));
            let v = y.food * if young { 5 } else { 3 } + y.production * 4 + y.gold * (2 + w.gold as i64 / 40) + y.science * 4 + y.culture * 4 + if quest { 2500 } else { 0 };
            opts.push((v, t.id));
        }
        opts.sort_by_key(|x| (Reverse(x.0), x.1));
        for (v, t) in opts.into_iter().take(4) {
            if c.act(Command::TradeRoute { unit: id, city: t }, format!("route value {}", v / SCALE)) {
                return;
            }
        }
    } else if let Some(t) = c.game.s.cities_of(me).min_by_key(|x| (c.game.s.grid.distance(x.tile, u.tile), x.id)).map(|x| x.tile) {
        go(c, id, t, "back to market");
    }
}

fn expend(c: &mut BotCtx, id: UnitId) {
    if c.stance == Stance::Caretaker {
        return;
    }
    let u = c.game.s.units[&id].clone();
    let Some(a) = c.game.udef(&u).abilities.first().cloned() else { return };
    if a.in_own_city && !c.game.s.city_at(u.tile).is_some_and(|x| x.owner == c.me) {
        if let Some(t) = c.game.s.player(c.me).capital.map(|x| c.game.s.cities[&x].tile) {
            go(c, id, t, "needed in the capital");
        }
        return;
    }
    c.act(Command::Ability { unit: id, ability: a.id }, "great deeds");
}

fn follow_army(c: &mut BotCtx, id: UnitId) {
    let me = c.me;
    let u = c.game.s.units[&id].clone();
    let g = &c.game;
    let target = g
        .s
        .units_of(me)
        .filter(|x| g.is_military(x) && g.uclass(x).domain == Domain::Land)
        .filter(|x| x.tile == u.tile || g.layer_free(x.tile, Layer::Support, id))
        .max_by_key(|x| (g.s.units_of(me).filter(|y| g.is_military(y) && g.s.grid.distance(x.tile, y.tile) <= 2).count(), Reverse(x.id)))
        .map(|x| x.tile);
    if let Some(t) = target.filter(|&t| t != u.tile) {
        go(c, id, t, "with the army");
    }
}

fn fighter(c: &mut BotCtx, id: UnitId) {
    let me = c.me;
    let caretaker = c.stance == Stance::Caretaker;
    for _ in 0..2 {
        let Some(u) = c.game.s.units.get(&id).cloned() else { return };
        if u.moves <= 0 || u.embarked {
            break;
        }
        let g = &c.game;
        let reach = g.unit_range(&u);
        // Siege engines deploy as soon as something is in range.
        if g.unit_has(&u, "setup") && !g.unit_has(&u, "no_setup") && !u.setup && u.attacks == 0 {
            let any = g.s.grid.range(u.tile, reach).into_iter().any(|t| g.target_at(&u, t).is_some());
            if any && !c.act(Command::Setup { unit: id }, "deploying") {
                break;
            }
        }
        let g = &c.game;
        let u = g.s.units[&id].clone();
        let mut best: Option<(i32, u32)> = None;
        for t in g.s.grid.range(u.tile, reach) {
            if g.can_attack(&u, t).is_err() {
                continue;
            }
            let Ok(p) = g.preview_attack(me, id, t) else { continue };
            let mut v = p.deals.avg - p.takes.avg * 4 / 5 + p.kill_chance * 2 / 5 - p.death_chance * 9 / 10;
            if p.vs_city {
                v += if p.captures && p.kill_chance > 0 { 150 } else { p.wall_damage / 4 - 3 };
            }
            if !p.ranged && g.s.city_at(u.tile).is_some() {
                // Leaving a city open is how capitals are lost.
                v -= 12;
            }
            if best.is_none_or(|b| v > b.0) {
                best = Some((v, t));
            }
        }
        let bar = if caretaker { 15 } else { 2 - persona(c.game, me).aggression / 20 };
        match best {
            Some((v, t)) if v >= bar => {
                if !c.act(Command::Attack { unit: id, target: t }, format!("odds favour us ({v})")) {
                    break;
                }
            }
            _ => break,
        }
    }
    let Some(u) = c.game.s.units.get(&id).cloned() else { return };
    if u.moves <= 0 {
        return;
    }
    let g = &c.game;
    let domain = g.uclass(&u).domain;
    if domain == Domain::Air {
        return;
    }
    let threat_here = c.maps().threat.get(&u.tile).copied().unwrap_or(0);
    // Pull badly hurt units back to the nearest city.
    if u.hp < if shrewd(g, me) { 60 } else { 45 } && threat_here > 0 {
        let t = g.s.cities_of(me).min_by_key(|x| (g.s.grid.distance(x.tile, u.tile), x.id)).map(|x| x.tile);
        if t.is_some_and(|t| go(c, id, t, "falling back to heal")) {
            return;
        }
    }
    if u.hp < 70 && threat_here == 0 {
        c.act(Command::Fortify { unit: id }, "recovering");
        return;
    }
    let g = &c.game;
    // Hold any own city that would otherwise stand empty.
    if g.s.city_at(u.tile).is_some_and(|x| x.owner == me) && domain == Domain::Land && g.uclass(&u).id != "recon" {
        let war = g.s.enemies_of(me).next().is_some();
        if threat_here > 0 || war || c.stance == Stance::Caretaker || g.s.turn < 15 {
            c.act(Command::Fortify { unit: id }, "garrison");
            return;
        }
    }
    if g.uclass(&u).id == "recon" && !caretaker && threat_here == 0 && u.order != Some(Order::Explore) && c.act(Command::Explore { unit: id }, "scouting") {
        return;
    }
    if u.order == Some(Order::Explore) {
        return;
    }
    let g = &c.game;
    if (g.unit_has(&u, "pillages") || g.unit_has(&u, "raids")) && !caretaker && g.s.tile(u.tile).owner.is_some_and(|o| g.s.at_war(me, o)) && c.act(Command::Pillage { unit: id }, "living off the land") {
        return;
    }
    // Pick an objective: threats at home, then enemy cities, then ungarrisoned towns, then ruins.
    let g = &c.game;
    let grid = &g.s.grid;
    let limit = g.rs.rules().ai.candidate_targets;
    let mut goals: Vec<(i64, u32, &str)> = vec![];
    let mut rally = false;
    for e in g.s.units.values() {
        if g.s.at_war(me, e.owner) && g.unit_visible_to(me, e) && (g.is_water(e.tile) == (domain == Domain::Sea)) {
            let home = g.s.cities_of(me).map(|x| grid.distance(x.tile, e.tile)).min().unwrap_or(99);
            if home <= 5 || !caretaker {
                let d = grid.distance(u.tile, e.tile) as i64;
                goals.push((90 - d * 7 + if home <= 4 { 60 } else { 0 }, e.tile, "meeting the enemy"));
            }
        }
    }
    if !caretaker && domain == Domain::Land {
        let army = g.s.units_of(me).filter(|x| g.is_military(x) && grid.distance(x.tile, u.tile) <= 4).count() as i64;
        let focus = if foresight(g, me) > 0 { focus_city(g, me) } else { None };
        for x in g.s.cities.values().filter(|x| g.s.at_war(me, x.owner) && g.knows_city(me, x)) {
            if g.s.player(x.owner).kind == PlayerKind::Free && x.pop < 2 {
                continue;
            }
            let d = grid.distance(u.tile, x.tile) as i64;
            // Walls are only known to those who can see them.
            let soft = if g.s.player(me).visible.get(x.tile) { (260 - x.hp - x.walls) as i64 / 4 } else { 0 };
            if focus == Some(x.tile) {
                // Arrive together or not at all: a trickle of single units only feeds the enemy.
                let vanguard = g.s.units_of(me).filter(|y| y.id != id && g.is_military(y) && grid.distance(y.tile, x.tile) <= 5).count();
                if d <= 6 && d > 3 && vanguard < 2 + foresight(g, me) as usize / 2 {
                    rally = true;
                    continue;
                }
                goals.push((110 - d * 3 + army * 12 + soft, x.tile, "converging on the target"));
            } else {
                goals.push((60 - d * 4 + army * 12 + soft, x.tile, "marching on a city"));
            }
        }
        for (t, m) in &g.s.player(me).memory {
            if m.site {
                goals.push((75 - grid.distance(u.tile, *t) as i64 * 9, *t, "a ruin to search"));
            }
        }
    }
    if domain == Domain::Land {
        for x in g.s.cities_of(me).filter(|x| g.garrison(x).is_none()) {
            goals.push((85 - grid.distance(u.tile, x.tile) as i64 * 6, x.tile, "garrisoning"));
        }
    }
    if rally && goals.iter().all(|x| x.0 < 60) {
        c.act(Command::Fortify { unit: id }, "gathering for the assault");
        return;
    }
    goals.sort_by_key(|x| (Reverse(x.0), x.1));
    goals.truncate(limit);
    for (v, t, why) in goals {
        if v <= 0 {
            break;
        }
        if t == u.tile {
            break;
        }
        // Next to the target but the odds were poor: hold rather than shuffle.
        if grid_adjacent(c.game, u.tile, t) && c.game.target_at(&u, t).is_some() {
            break;
        }
        if go(c, id, t, why) {
            // Arriving in range with moves to spare: strike now.
            if c.game.s.units.get(&id).is_some_and(|x| x.moves > 0 && x.attacks == 0) {
                strike_if_good(c, id);
            }
            return;
        }
    }
    c.act(Command::Fortify { unit: id }, "holding position");
}

/// The one enemy city the whole army should be walking towards.
fn focus_city(g: &Game, me: PlayerId) -> Option<u32> {
    let seen = &g.s.player(me).visible;
    g.s.cities
        .values()
        .filter(|x| g.s.at_war(me, x.owner) && g.s.player(x.owner).kind != PlayerKind::Free && g.knows_city(me, x))
        .filter_map(|x| {
            let near = g.s.cities_of(me).map(|y| g.s.grid.distance(x.tile, y.tile)).min()? as i64;
            let harm = if seen.get(x.tile) { (x.hp + x.walls) as i64 / 40 } else { 5 };
            // The seat of an empire is worth a longer march.
            Some((near + harm - if x.original_capital_of.is_some() { 4 } else { 0 }, x.tile))
        })
        .min()
        .map(|x| x.1)
}

fn grid_adjacent(g: &Game, a: u32, b: u32) -> bool {
    g.s.grid.distance(a, b) <= 1
}

fn strike_if_good(c: &mut BotCtx, id: UnitId) {
    let u = c.game.s.units[&id].clone();
    let best = c
        .game
        .s
        .grid
        .range(u.tile, c.game.unit_range(&u))
        .into_iter()
        .filter_map(|t| {
            let p = c.game.preview_attack(c.me, id, t).ok()?;
            Some((p.deals.avg - p.takes.avg + p.kill_chance / 2 - p.death_chance, t))
        })
        .max();
    if let Some((v, t)) = best.filter(|x| x.0 > 0) {
        c.act(Command::Attack { unit: id, target: t }, format!("striking on arrival ({v})"));
    }
}
