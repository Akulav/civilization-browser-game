//! Pre-game lobbies: seats, teams, settings, invites.

use crate::app::App;
use crate::auth::User;
use crate::matches::{self, Options};
use crate::util::*;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sim_core::state::{MatchConfig, SlotConfig};
use std::collections::BTreeSet;
use std::sync::Arc;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum SlotKind {
    Open,
    Bot,
    Human,
}
#[derive(Clone, Debug, Serialize)]
pub struct Slot {
    pub kind: SlotKind,
    pub user: Option<i64>,
    pub name: String,
    /// Civ id or `random`.
    pub civ: String,
    pub difficulty: String,
    pub ready: bool,
    /// Seats that share a team number win and lose together.
    pub team: Option<u8>,
}
impl Slot {
    fn open() -> Self {
        Slot { kind: SlotKind::Open, user: None, name: String::new(), civ: "random".into(), difficulty: "prince".into(), ready: false, team: None }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub name: String,
    /// Friends of the host see the table and may sit down without an invitation.
    pub public: bool,
    pub map_size: String,
    pub map_type: String,
    pub speed: String,
    pub seed: Option<u32>,
    pub disabled_victories: BTreeSet<String>,
    pub disasters: bool,
    pub religions: bool,
    pub minors: bool,
    /// The unknown fortress: `always`, `never`, or empty for chance.
    pub stronghold: String,
    #[serde(flatten)]
    pub options: Options,
}
impl Default for Settings {
    fn default() -> Self {
        Settings {
            name: String::new(),
            public: true,
            map_size: "small".into(),
            map_type: "random".into(),
            speed: "standard".into(),
            seed: None,
            disabled_victories: Default::default(),
            disasters: true,
            religions: true,
            minors: true,
            stronghold: String::new(),
            options: Options::default(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Lobby {
    pub id: String,
    pub host: i64,
    pub settings: Settings,
    pub slots: Vec<Slot>,
    pub invited: BTreeSet<i64>,
    pub chat: Vec<(String, String)>,
}
impl Lobby {
    pub fn seat_of(&self, user: i64) -> Option<usize> {
        self.slots.iter().position(|s| s.user == Some(user))
    }
    fn humans(&self) -> impl Iterator<Item = i64> + '_ {
        self.slots.iter().filter_map(|s| s.user)
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LobbyAction {
    Join,
    Leave,
    Settings { settings: Settings },
    Civ { civ: String, #[serde(default)] slot: Option<usize> },
    Slot { slot: usize, kind: SlotKind, #[serde(default)] difficulty: Option<String> },
    Resize { slots: usize },
    Team { slot: usize, team: Option<u8> },
    /// One tap: people on one side, bots on the other; or everyone for themselves.
    Coop { on: bool },
    Ready { ready: bool },
    Invite { name: String },
    Kick { slot: usize },
    Chat { text: String },
    Start,
}

fn check_settings(app: &App, s: &mut Settings, host: &str) -> ApiResult<()> {
    let r = app.ruleset.rules();
    s.name = s.name.trim().chars().filter(|c| !c.is_control()).take(40).collect();
    if s.name.is_empty() {
        s.name = format!("{host}'s world");
    }
    if !r.map_size.iter().any(|m| m.id == s.map_size) || !r.speed.iter().any(|m| m.id == s.speed) {
        return Err(bad("Unknown map size or speed."));
    }
    if s.map_type != "random" && !r.map_type.iter().any(|m| m.id == s.map_type) {
        return Err(bad("Unknown map type."));
    }
    let all: BTreeSet<&str> = app.ruleset.src.victory.condition.iter().map(|v| v.id.as_str()).collect();
    if s.disabled_victories.iter().any(|v| !all.contains(v.as_str())) {
        return Err(bad("Unknown victory condition."));
    }
    s.options.turn_seconds = if s.options.turn_seconds == 0 { 0 } else { s.options.turn_seconds.clamp(20, 86_400) };
    Ok(())
}

fn leave_all(app: &App, user: i64) {
    let ids: Vec<String> = app.lobbies.lock().unwrap().values().filter(|l| l.seat_of(user).is_some()).map(|l| l.id.clone()).collect();
    for id in ids {
        leave(app, &id, user);
    }
}

fn leave(app: &App, id: &str, user: i64) {
    let mut all = app.lobbies.lock().unwrap();
    let Some(l) = all.get_mut(id) else { return };
    if let Some(s) = l.seat_of(user) {
        l.slots[s] = Slot::open();
    }
    let Some(next) = l.humans().next() else {
        all.remove(id);
        return;
    };
    if l.host == user {
        l.host = next;
    }
    let copy = l.clone();
    drop(all);
    broadcast(app, &copy);
}

fn broadcast(app: &App, l: &Lobby) {
    let v = json!({"t": "lobby", "lobby": l});
    for u in l.humans() {
        app.push(u, &v);
    }
}

pub fn create(app: &App, me: &User, mut settings: Settings, bots: usize) -> ApiResult<Lobby> {
    check_settings(app, &mut settings, &me.name)?;
    leave_all(app, me.id);
    let max = app.ruleset.rules().map_size.iter().find(|m| m.id == settings.map_size).unwrap().max_players as usize;
    let mut slots = vec![Slot { kind: SlotKind::Human, user: Some(me.id), name: me.name.clone(), ready: true, ..Slot::open() }];
    for i in 1..max {
        slots.push(if i <= bots { Slot { kind: SlotKind::Bot, ..Slot::open() } } else { Slot::open() });
    }
    let l = Lobby { id: code(6), host: me.id, settings, slots, invited: Default::default(), chat: vec![] };
    app.lobbies.lock().unwrap().insert(l.id.clone(), l.clone());
    app.presence_changed(me.id);
    Ok(l)
}

/// Tables this player may see: their own, those they are invited to, and friends' open ones.
pub fn list(app: &App, me: i64) -> serde_json::Value {
    let friends = crate::social::friend_ids(app, me);
    let all = app.lobbies.lock().unwrap();
    let r = app.ruleset.rules();
    all.values()
        .filter(|l| (l.settings.public && friends.contains(&l.host)) || l.invited.contains(&me) || l.seat_of(me).is_some())
        .map(|l| {
            let host = l.slots.iter().find(|s| s.user == Some(l.host)).map(|s| s.name.clone());
            json!({"id": l.id, "name": l.settings.name, "host": host, "map": l.settings.map_size, "speed": l.settings.speed, "invited": l.invited.contains(&me),
                "mine": l.seat_of(me).is_some(), "turn_seconds": l.settings.options.turn_seconds,
                "open": l.slots.iter().filter(|s| s.kind == SlotKind::Open).count(), "slots": l.slots.len(),
                "limit": r.speed.iter().find(|s| s.id == l.settings.speed).map(|s| s.turn_limit)})
        })
        .collect()
}

pub async fn act(app: &Arc<App>, me: &User, id: &str, a: LobbyAction) -> ApiResult<serde_json::Value> {
    match a {
        LobbyAction::Start => {
            let l = app.lobbies.lock().unwrap().get(id).cloned().ok_or(not_found("That lobby is gone."))?;
            if l.host != me.id {
                return Err(forbidden("Only the host can start."));
            }
            if l.slots.iter().any(|s| s.kind == SlotKind::Human && !s.ready && s.user != Some(l.host)) {
                return Err(bad("Not everyone is ready."));
            }
            let (cfg, seats) = to_config(app, &l)?;
            let mid = matches::create(app, &l.settings.name, l.host, cfg, seats, l.settings.options.clone()).await?;
            app.lobbies.lock().unwrap().remove(id);
            for u in l.humans() {
                app.push(u, &json!({"t": "match_started", "match": mid}));
                app.presence_changed(u);
            }
            Ok(json!({"match": mid}))
        }
        a => {
            let left = matches!(a, LobbyAction::Leave);
            let l = act_sync(app, me, id, a)?;
            if left {
                app.presence_changed(me.id);
            }
            Ok(json!({"lobby": if left { None } else { Some(l) }}))
        }
    }
}

fn act_sync(app: &App, me: &User, id: &str, a: LobbyAction) -> ApiResult<Lobby> {
    let get = || app.lobbies.lock().unwrap().get(id).cloned().ok_or(not_found("That lobby is gone."));
    let before = get()?;
    if matches!(a, LobbyAction::Leave) {
        leave(app, id, me.id);
        return Ok(before);
    }
    if matches!(a, LobbyAction::Join) {
        if before.seat_of(me.id).is_some() {
            return Ok(before);
        }
        if crate::social::blocked(app, me.id, before.host) {
            return Err(forbidden("You cannot join this lobby."));
        }
        leave_all(app, me.id);
    } else if before.seat_of(me.id).is_none() {
        return Err(forbidden("You are not in this lobby."));
    }
    let mut invitee = None;
    if let LobbyAction::Invite { name } = &a {
        let (them, _) = crate::social::find(app, name)?;
        if !crate::social::friend_ids(app, me.id).contains(&them) {
            return Err(bad("You can invite friends only."));
        }
        invitee = Some(them);
    }
    let copy = {
        let mut all = app.lobbies.lock().unwrap();
        let l = all.get_mut(id).ok_or(not_found("That lobby is gone."))?;
        let host = l.host == me.id;
        let need_host = |ok: bool| if ok { Ok(()) } else { Err(forbidden("Only the host can do that.")) };
        let known_civ = |c: &str| c == "random" || app.ruleset.src.civs.contains_key(c);
        let known_diff = |d: &str| app.ruleset.rules().ai.difficulty.iter().any(|x| x.id == d);
        match a {
            LobbyAction::Join => {
                let s = l.slots.iter_mut().find(|s| s.kind == SlotKind::Open).ok_or(bad("The lobby is full."))?;
                *s = Slot { kind: SlotKind::Human, user: Some(me.id), name: me.name.clone(), team: s.team, ..Slot::open() };
                l.invited.remove(&me.id);
            }
            LobbyAction::Settings { mut settings } => {
                need_host(host)?;
                check_settings(app, &mut settings, &me.name)?;
                let max = app.ruleset.rules().map_size.iter().find(|m| m.id == settings.map_size).unwrap().max_players as usize;
                if l.humans().count() > max {
                    return Err(bad("Too many players for that map."));
                }
                if l.slots.len() > max {
                    resize(l, max);
                }
                l.settings = settings;
            }
            LobbyAction::Resize { slots } => {
                need_host(host)?;
                let max = app.ruleset.rules().map_size.iter().find(|m| m.id == l.settings.map_size).unwrap().max_players as usize;
                if slots < l.humans().count().max(1) || slots > max {
                    return Err(bad("That many seats will not fit."));
                }
                resize(l, slots);
            }
            LobbyAction::Civ { civ, slot } => {
                let mine = l.seat_of(me.id).unwrap();
                let at = slot.unwrap_or(mine);
                if at >= l.slots.len() || !known_civ(&civ) {
                    return Err(bad("Unknown seat or civilization."));
                }
                if at != mine {
                    need_host(host && l.slots[at].kind == SlotKind::Bot)?;
                }
                if civ != "random" && l.slots.iter().enumerate().any(|(i, s)| i != at && s.civ == civ) && l.slots.len() <= app.ruleset.src.civs.len() {
                    return Err(bad("Someone already leads them."));
                }
                l.slots[at].civ = civ;
            }
            LobbyAction::Slot { slot, kind, difficulty } => {
                need_host(host)?;
                let s = l.slots.get_mut(slot).ok_or(bad("No such seat."))?;
                if s.kind == SlotKind::Human || kind == SlotKind::Human {
                    return Err(bad("That seat belongs to a person."));
                }
                if let Some(d) = difficulty {
                    if !known_diff(&d) {
                        return Err(bad("Unknown difficulty."));
                    }
                    s.difficulty = d;
                }
                s.kind = kind;
            }
            LobbyAction::Team { slot, team } => {
                need_host(host || l.seat_of(me.id) == Some(slot))?;
                if team.is_some_and(|t| !(1..=4).contains(&t)) {
                    return Err(bad("Teams are numbered 1 to 4."));
                }
                l.slots.get_mut(slot).ok_or(bad("No such seat."))?.team = team;
            }
            LobbyAction::Coop { on } => {
                need_host(host)?;
                for s in &mut l.slots {
                    s.team = on.then_some(if s.kind == SlotKind::Bot { 2 } else { 1 });
                }
            }
            LobbyAction::Ready { ready } => {
                let i = l.seat_of(me.id).unwrap();
                l.slots[i].ready = ready;
            }
            LobbyAction::Invite { .. } => {
                l.invited.insert(invitee.unwrap());
            }
            LobbyAction::Kick { slot } => {
                need_host(host)?;
                let s = l.slots.get_mut(slot).ok_or(bad("No such seat."))?;
                let Some(u) = s.user.filter(|&u| u != me.id) else { return Err(bad("You cannot remove that seat.")) };
                *s = Slot::open();
                app.push(u, &json!({"t": "lobby", "lobby": null}));
            }
            LobbyAction::Chat { text } => {
                let text: String = text.trim().chars().take(300).collect();
                if !text.is_empty() {
                    l.chat.push((me.name.clone(), text));
                    let n = l.chat.len().saturating_sub(60);
                    l.chat.drain(..n);
                }
            }
            LobbyAction::Leave | LobbyAction::Start => unreachable!(),
        }
        l.clone()
    };
    if let Some(u) = invitee {
        app.push(u, &json!({"t": "invite", "lobby": copy.id, "name": copy.settings.name, "from": me.name}));
    }
    broadcast(app, &copy);
    Ok(copy)
}

fn resize(l: &mut Lobby, n: usize) {
    // Drop empty seats first, then bots; people never lose their place.
    while l.slots.len() > n {
        let i = l.slots.iter().rposition(|s| s.kind == SlotKind::Open).or_else(|| l.slots.iter().rposition(|s| s.kind == SlotKind::Bot));
        match i {
            Some(i) => l.slots.remove(i),
            None => break,
        };
    }
    while l.slots.len() < n {
        l.slots.push(Slot::open());
    }
}

fn to_config(app: &App, l: &Lobby) -> ApiResult<(MatchConfig, Vec<Option<i64>>)> {
    let used: Vec<&Slot> = l.slots.iter().filter(|s| s.kind != SlotKind::Open).collect();
    if used.len() < 2 {
        return Err(bad("You need at least one rival. Add a bot or invite a friend."));
    }
    if used[0].team.is_some() && used.iter().all(|s| s.team == used[0].team) {
        return Err(bad("Everyone is on the same team. Put someone on the other side."));
    }
    // A chosen seed is a map its chooser may already have explored, so it is honoured only
    // when no other person is playing.
    let solo = l.humans().count() == 1;
    let seed = l.settings.seed.filter(|_| solo).map_or_else(|| u64::from_le_bytes(random_bytes()), |s| s as u64);
    let mut rng = sim_core::rng::Rng::fork(seed, "lobby", 0, 0);
    let mut pool: Vec<String> = vec![];
    let mut slots = vec![];
    let taken: BTreeSet<&str> = used.iter().map(|s| s.civ.as_str()).collect();
    for s in &used {
        let civ = if s.civ != "random" {
            s.civ.clone()
        } else {
            if pool.is_empty() {
                pool = app.ruleset.src.civs.keys().filter(|c| !taken.contains(c.as_str())).cloned().collect();
                if pool.is_empty() {
                    pool = app.ruleset.src.civs.keys().cloned().collect();
                }
                rng.shuffle(&mut pool);
            }
            pool.pop().unwrap()
        };
        let human = s.kind == SlotKind::Human;
        let c = &app.ruleset.src.civs[&civ];
        let name = match (human, c.title.as_str()) {
            (false, _) => c.leader.clone(),
            (true, "") => s.name.clone(),
            (true, title) => format!("{title} {}", s.name),
        };
        slots.push(SlotConfig { name, civ, human, difficulty: s.difficulty.clone(), team: s.team });
    }
    let c = &l.settings;
    let cfg = MatchConfig {
        seed, map_type: c.map_type.clone(),
        map_size: c.map_size.clone(),
        speed: c.speed.clone(),
        slots,
        disabled_victories: c.disabled_victories.clone(),
        disasters: c.disasters,
        religions: c.religions,
        minors: c.minors,
        stronghold: c.stronghold.clone(),
    };
    Ok((cfg, used.iter().map(|s| s.user).collect()))
}
