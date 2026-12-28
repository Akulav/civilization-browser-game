//! Bot controllers. A bot plays through exactly the same `Command`s a human does, so its
//! turns are logged, replayed and audited like anyone else's.

mod heuristic;
pub use heuristic::{advise, deal_worth, Advice, HeuristicPolicy};

use serde::{Deserialize, Serialize};
use sim_core::path::{Budget, Occupancy};
use sim_core::rng::Rng;
use sim_core::state::*;
use sim_core::{Command, Game};
use std::cell::{Ref, RefCell};
use std::collections::BTreeMap;

/// How much initiative the bot may show.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stance {
    /// A real bot seat, or an abandoned one.
    Full,
    /// Covering for a disconnected human: keep the empire running, hold the line, never start
    /// wars, sign treaties, spend the treasury or throw units away.
    Caretaker,
}

/// One accepted bot command and why it was chosen. Stored as the bot-action audit log.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Decision {
    pub command: Command,
    pub reason: String,
}

pub trait BotPolicy: Send {
    fn name(&self) -> &'static str;
    /// Plays the seat's turn by issuing commands through `ctx`. Must not end the turn.
    fn play(&mut self, ctx: &mut BotCtx);
    /// Reacts to an offer the moment it arrives, so humans are not kept waiting a turn.
    fn answer_deal(&self, game: &Game, me: PlayerId, deal: &Deal) -> bool;
}

/// Threat and occupancy, computed once and reused until something relevant moves.
pub struct Maps {
    pub occ: Occupancy,
    /// Sum of visible hostile strength able to hit each tile next turn.
    pub threat: BTreeMap<u32, i32>,
}

/// A bot's window on the game for one turn: commands, budget, cached maps and its own RNG.
pub struct BotCtx<'a> {
    pub game: &'a mut Game,
    pub me: PlayerId,
    pub stance: Stance,
    pub budget: Budget,
    pub rng: Rng,
    pub decisions: Vec<Decision>,
    pub rejected: u32,
    max_commands: usize,
    maps: RefCell<Option<Maps>>,
    full_budget: u32,
}

impl<'a> BotCtx<'a> {
    pub fn new(game: &'a mut Game, me: PlayerId, stance: Stance) -> Self {
        let ai = &game.rs.rules().ai;
        let pct = game.difficulty(me).budget_pct;
        let nodes = ai.path_nodes_per_turn * pct / 100;
        // Bots draw from their own fork of the match seed: deterministic, yet independent of
        // the simulation's combat rolls.
        let rng = Rng::fork(game.s.config.seed, "bot", game.s.turn as u64, me as u64);
        BotCtx {
            budget: Budget { nodes_left: nodes, per_search: ai.path_nodes_per_search },
            max_commands: ai.max_commands_per_turn,
            full_budget: nodes,
            game,
            me,
            stance,
            rng,
            decisions: vec![],
            rejected: 0,
            maps: RefCell::new(None),
        }
    }

    /// Issues a command. Returns whether the simulation accepted it.
    pub fn act(&mut self, command: Command, reason: impl Into<String>) -> bool {
        if self.decisions.len() >= self.max_commands {
            return false;
        }
        match self.game.apply(self.me, &command) {
            Ok(()) => {
                let moved = command.is_military() || matches!(command, Command::Ability { .. } | Command::Rush { .. });
                if moved {
                    *self.maps.borrow_mut() = None;
                }
                self.decisions.push(Decision { command, reason: reason.into() });
                true
            }
            Err(_) => {
                self.rejected += 1;
                false
            }
        }
    }

    /// True once the search budget is spent; callers fall back to local, search-free moves.
    pub fn exhausted(&self) -> bool {
        self.budget.nodes_left < self.budget.per_search / 4
    }
    pub fn nodes_used(&self) -> u32 {
        self.full_budget - self.budget.nodes_left
    }

    pub fn maps(&self) -> Ref<'_, Maps> {
        if self.maps.borrow().is_none() {
            *self.maps.borrow_mut() = Some(self.build_maps());
        }
        Ref::map(self.maps.borrow(), |m| m.as_ref().unwrap())
    }

    fn build_maps(&self) -> Maps {
        let g = &self.game;
        let mut threat = BTreeMap::new();
        for u in g.s.units.values() {
            if !g.s.at_war(self.me, u.owner) || !g.unit_visible_to(self.me, u) || !g.is_military(u) {
                continue;
            }
            let d = g.udef(u);
            let reach = if d.ranged > 0 { d.range + 1 } else { d.moves.min(3) };
            for t in g.s.grid.range(u.tile, reach) {
                *threat.entry(t).or_default() += d.strength.max(d.ranged) * u.hp / 100;
            }
        }
        for c in g.s.cities.values().filter(|c| g.s.at_war(self.me, c.owner) && c.walls > 0 && g.knows_city(self.me, c)) {
            for t in g.s.grid.range(c.tile, 2) {
                *threat.entry(t).or_default() += 20;
            }
        }
        Maps { occ: g.occupancy(Some(self.me)), threat }
    }
}

/// Result of one bot turn, ready for persistence.
#[derive(Clone, Debug, Default)]
pub struct TurnReport {
    pub decisions: Vec<Decision>,
    pub nodes_used: u32,
    pub rejected: u32,
}

/// Plays `me`'s turn and ends it. Safe to call only when the seat is allowed to act.
pub fn run_turn(game: &mut Game, me: PlayerId, policy: &mut dyn BotPolicy, stance: Stance) -> TurnReport {
    let mut ctx = BotCtx::new(game, me, stance);
    policy.play(&mut ctx);
    ctx.max_commands = usize::MAX;
    if ctx.game.s.outcome.is_none() && !ctx.game.s.player(me).ready {
        ctx.act(Command::EndTurn, "turn complete");
    }
    TurnReport { nodes_used: ctx.nodes_used(), rejected: ctx.rejected, decisions: ctx.decisions }
}
