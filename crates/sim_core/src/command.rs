//! Every way the outside world can change a game. The complete list of `CommandEnvelope`s
//! plus the match config reproduces a match exactly (see `replay::verify`).

use crate::ensure;
use crate::game::*;
use crate::hex::TileId;
use crate::ruleset::{Id, TreeKind};
use crate::state::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    // Units
    Move { unit: UnitId, to: TileId },
    Attack { unit: UnitId, target: TileId },
    Fortify { unit: UnitId },
    Sleep { unit: UnitId },
    Heal { unit: UnitId },
    Explore { unit: UnitId },
    Automate { unit: UnitId },
    Wake { unit: UnitId },
    Setup { unit: UnitId },
    Pillage { unit: UnitId },
    Promote { unit: UnitId, promotion: Id },
    Upgrade { unit: UnitId },
    Merge { unit: UnitId, with: UnitId },
    Disband { unit: UnitId },
    Ability { unit: UnitId, ability: Id },
    Found { unit: UnitId },
    Improve { unit: UnitId, improvement: Id },
    Repair { unit: UnitId },
    Road { unit: UnitId },
    RoadTo { unit: UnitId, to: TileId },
    Clear { unit: UnitId },
    TradeRoute { unit: UnitId, city: CityId },
    // Cities
    Queue { city: CityId, items: Vec<Item> },
    Rush { city: CityId, item: Item },
    BuyTile { city: CityId, tile: TileId },
    Focus { city: CityId, focus: Focus },
    /// What the city does by itself when nothing is left to build.
    Purpose { city: CityId, purpose: Option<Id> },
    TearDown { city: CityId, building: Id },
    CityStrike { city: CityId, target: TileId },
    Raze { city: CityId },
    Liberate { city: CityId },
    // Empire
    Research { tree: TreeKind, node: Id },
    FoundReligion { doctrine: Id, tenets: Vec<Id> },
    AdoptIdeology { doctrine: Id },
    Enact { charter: Id, law: Id },
    Decide { choice: usize },
    /// Mega projects: begin one that was proposed (`tile` is its first), set its share, give it up.
    StartWork { kind: Id, tile: TileId, effort: u8 },
    SetWork { work: u32, effort: u8, driven: bool },
    DropWork { work: u32 },
    // Diplomacy
    DeclareWar { target: PlayerId, casus_belli: Id },
    Propose { to: PlayerId, give: Vec<DealItem>, take: Vec<DealItem> },
    Respond { deal: u32, accept: bool },
    CancelAgreement { target: PlayerId, agreement: Id },
    Denounce { target: PlayerId },
    Envoy { minor: PlayerId },
    Vote { support: bool, target: Option<PlayerId>, votes: i64 },
    // Espionage
    SpyMove { spy: u32, city: CityId },
    SpyMission { spy: u32, mission: Id },
    SpyRansom { spy: u32 },
    // Turn
    EndTurn,
    Unready,
    /// Issued only by the server: hand a seat to a bot or back to its human.
    SetController { bot: bool },
}

impl Command {
    /// Orders that move or fight. Locked after a war declaration and while waiting in a war group.
    pub fn is_military(&self) -> bool {
        use Command::*;
        matches!(
            self,
            Move { .. } | Explore { .. } | Automate { .. } | RoadTo { .. } | Attack { .. } | Pillage { .. } | Setup { .. } | Merge { .. } | CityStrike { .. } | Upgrade { .. } | Found { .. }
        )
    }
    pub fn is_system(&self) -> bool {
        matches!(self, Command::SetController { .. })
    }
}

impl Game {
    /// Validates and applies one command. On `Err` the state is unchanged.
    pub fn apply(&mut self, p: PlayerId, cmd: &Command) -> Res {
        ensure!((p as usize) < self.s.players.len(), "invalid player");
        ensure!(self.s.outcome.is_none(), "the match is over");
        let pl = self.s.player(p);
        ensure!(pl.alive && pl.kind == PlayerKind::Major, "you are out of the game");
        use Command::*;
        if let SetController { bot } = cmd {
            let name = self.pname(p);
            self.s.player_mut(p).bot_controlled = *bot;
            let text = if *bot { format!("A steward now governs {name}.") } else { format!("{name}'s ruler has returned.") };
            self.emit(Ev::new("controller", text).by(p).everyone().with("bot", *bot));
            return Ok(());
        }
        if cmd.is_military() {
            ensure!(!pl.military_locked, "military orders are locked until next turn: war was declared this turn");
            ensure!(pl.phase != TurnPhase::WarWaiting, "waiting for your turn in the war order");
        }
        if !matches!(cmd, EndTurn | Unready | Respond { .. } | Vote { .. }) {
            ensure!(!pl.ready, "you already ended your turn");
        }
        match cmd.clone() {
            Move { unit, to } => self.cmd_move(p, unit, to),
            Attack { unit, target } => self.cmd_attack(p, unit, target),
            Fortify { unit } => self.cmd_stance(p, unit, Some(Order::Fortify)),
            Sleep { unit } => self.cmd_stance(p, unit, Some(Order::Sleep)),
            Heal { unit } => self.cmd_stance(p, unit, Some(Order::Heal)),
            Explore { unit } => self.cmd_explore(p, unit),
            Automate { unit } => self.cmd_automate(p, unit),
            Wake { unit } => self.cmd_stance(p, unit, None),
            Setup { unit } => self.cmd_setup(p, unit),
            Pillage { unit } => self.cmd_pillage(p, unit),
            Promote { unit, promotion } => self.cmd_promote(p, unit, &promotion),
            Upgrade { unit } => self.cmd_upgrade(p, unit),
            Merge { unit, with } => self.cmd_merge(p, unit, with),
            Disband { unit } => self.cmd_disband(p, unit),
            Ability { unit, ability } => self.cmd_ability(p, unit, &ability),
            Found { unit } => self.cmd_found(p, unit),
            Improve { unit, improvement } => self.cmd_improve(p, unit, &improvement),
            Repair { unit } => self.cmd_repair(p, unit),
            Road { unit } => self.cmd_road(p, unit),
            RoadTo { unit, to } => self.cmd_road_to(p, unit, to),
            Clear { unit } => self.cmd_clear(p, unit),
            TradeRoute { unit, city } => self.cmd_trade_route(p, unit, city),
            Queue { city, items } => self.cmd_queue(p, city, items),
            Rush { city, item } => self.cmd_rush(p, city, item),
            BuyTile { city, tile } => self.cmd_buy_tile(p, city, tile),
            Focus { city, focus } => self.cmd_focus(p, city, focus),
            Purpose { city, purpose } => self.cmd_purpose(p, city, purpose),
            TearDown { city, building } => self.cmd_tear_down(p, city, &building),
            CityStrike { city, target } => self.cmd_city_strike(p, city, target),
            Raze { city } => self.cmd_raze(p, city),
            Liberate { city } => self.cmd_liberate(p, city),
            Research { tree, node } => self.cmd_research(p, tree, &node),
            FoundReligion { doctrine, tenets } => self.cmd_found_religion(p, &doctrine, tenets),
            AdoptIdeology { doctrine } => self.cmd_adopt_ideology(p, &doctrine),
            Enact { charter, law } => self.cmd_enact(p, &charter, &law),
            StartWork { kind, tile, effort } => self.cmd_start_work(p, &kind, tile, effort),
            SetWork { work, effort, driven } => self.cmd_set_work(p, work, effort, driven),
            DropWork { work } => self.cmd_drop_work(p, work),
            Decide { choice } => self.cmd_decide(p, choice),
            DeclareWar { target, casus_belli } => self.cmd_declare_war(p, target, &casus_belli),
            Propose { to, give, take } => self.cmd_propose(p, to, give, take),
            Respond { deal, accept } => self.cmd_respond(p, deal, accept),
            CancelAgreement { target, agreement } => self.cmd_cancel_agreement(p, target, &agreement),
            Denounce { target } => self.cmd_denounce(p, target),
            Envoy { minor } => self.cmd_envoy(p, minor),
            Vote { support, target, votes } => self.cmd_vote(p, support, target, votes),
            SpyMove { spy, city } => self.cmd_spy_move(p, spy, city),
            SpyMission { spy, mission } => self.cmd_spy_mission(p, spy, &mission),
            SpyRansom { spy } => self.cmd_ransom(p, spy),
            EndTurn => self.cmd_end_turn(p),
            Unready => self.cmd_unready(p),
            SetController { .. } => unreachable!(),
        }
    }
}
