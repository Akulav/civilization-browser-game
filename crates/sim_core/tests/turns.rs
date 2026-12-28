mod common;
use common::*;
use sim_core::state::*;
use sim_core::Command::*;

fn declare(g: &mut sim_core::Game, a: u8, b: u8) {
    g.apply(a, &DeclareWar { target: b, casus_belli: "surprise".into() }).unwrap();
}

#[test]
fn peace_is_simultaneous() {
    let mut g = arena(3);
    let t = g.s.turn;
    for p in [2, 0] {
        g.apply(p, &EndTurn).unwrap();
    }
    assert_eq!(g.s.turn, t);
    g.apply(0, &Unready).unwrap();
    g.apply(0, &EndTurn).unwrap();
    g.apply(1, &EndTurn).unwrap();
    assert_eq!(g.s.turn, t + 1);
}

#[test]
fn war_makes_only_the_belligerents_sequential() {
    let mut g = arena(4);
    declare(&mut g, 0, 2);
    end_all(&mut g);
    let phases: Vec<_> = (0..4).map(|p| g.s.player(p).phase).collect();
    use TurnPhase::*;
    assert_eq!(phases, [WarWaiting, PeaceSimultaneous, WarActive, PeaceSimultaneous], "defender opens");
    assert!(g.apply(0, &EndTurn).is_err(), "0 must wait for 2");
    g.apply(1, &EndTurn).unwrap();
    g.apply(2, &EndTurn).unwrap();
    assert_eq!(g.s.player(0).phase, WarActive);
    assert!(g.apply(2, &Unready).is_err(), "war turns cannot be taken back");
}

#[test]
fn no_double_move_across_a_declaration() {
    let mut g = arena(2);
    let a = put(&mut g, 0, "warrior", 10, 10);
    let d = put(&mut g, 1, "warrior", 13, 10);
    g.apply(0, &Move { unit: a, to: at(&g, 12, 10) }).unwrap();
    declare(&mut g, 0, 1);
    // Locked for the rest of the turn, on both sides.
    let e = g.apply(0, &Attack { unit: a, target: at(&g, 13, 10) }).unwrap_err();
    assert!(e.contains("locked"), "{e}");
    assert!(g.apply(1, &Attack { unit: d, target: at(&g, 12, 10) }).unwrap_err().contains("locked"));
    end_all(&mut g);
    // The aggressor moved last, so the defender must act before the aggressor moves again.
    assert!(g.apply(0, &Attack { unit: a, target: at(&g, 13, 10) }).unwrap_err().contains("waiting"));
    g.apply(1, &Attack { unit: d, target: at(&g, 12, 10) }).unwrap();
}

#[test]
fn waiting_players_can_still_govern() {
    let mut g = arena(2);
    let c = city(&mut g, 0, 5, 5);
    declare(&mut g, 0, 1);
    end_all(&mut g);
    assert_eq!(g.s.player(0).phase, TurnPhase::WarWaiting);
    g.apply(0, &Queue { city: c, items: vec![Item::Unit("warrior".into())] }).unwrap();
}

#[test]
fn chained_wars_form_one_group_and_peace_dissolves_it() {
    let mut g = arena(4);
    for p in 0..4 {
        city(&mut g, p, 4 + p as i32 * 9, 8);
    }
    declare(&mut g, 0, 1);
    declare(&mut g, 2, 1);
    end_all(&mut g);
    assert_eq!(g.s.war_groups.len(), 1);
    assert_eq!(g.s.war_groups[0].members, [1, 0, 2]);
    for _ in 0..5 {
        end_all(&mut g);
    }
    for foe in [0, 2] {
        g.apply(foe, &Propose { to: 1, give: vec![DealItem::Peace], take: vec![] }).unwrap();
        let id = *g.s.deals.keys().last().unwrap();
        g.apply(1, &Respond { deal: id, accept: true }).unwrap();
    }
    end_all(&mut g);
    assert!(g.s.war_groups.is_empty());
    assert!((0..4).all(|p| g.s.player(p).phase == TurnPhase::PeaceSimultaneous));
    assert!(g.apply(0, &DeclareWar { target: 1, casus_belli: "surprise".into() }).unwrap_err().contains("truce"));
}

#[test]
fn elimination_returns_survivors_to_peace() {
    let mut g = arena(3);
    city(&mut g, 0, 5, 5);
    city(&mut g, 2, 30, 20);
    let c = city(&mut g, 1, 14, 10);
    g.s.units.clear();
    declare(&mut g, 0, 1);
    end_all(&mut g);
    g.s.cities.get_mut(&c).unwrap().hp = 1;
    let a = put(&mut g, 0, "swordsman", 13, 10);
    g.apply(1, &EndTurn).unwrap();
    g.apply(0, &Attack { unit: a, target: at(&g, 14, 10) }).unwrap();
    assert!(!g.s.player(1).alive);
    end_all(&mut g);
    assert_eq!(g.s.player(0).phase, TurnPhase::PeaceSimultaneous);
}

#[test]
fn contested_tile_goes_to_the_first_in_initiative_order() {
    let run = || {
        let mut g = arena(2);
        let a = put(&mut g, 0, "warrior", 10, 10);
        let b = put(&mut g, 1, "warrior", 18, 10);
        let goal = at(&g, 14, 10);
        for _ in 0..3 {
            for (p, u) in [(0, a), (1, b)] {
                if g.s.units[&u].tile != goal && !g.s.units_at(goal).any(|x| x.owner != p) {
                    g.apply(p, &Move { unit: u, to: goal }).unwrap();
                }
            }
            end_all(&mut g);
        }
        assert_eq!(g.s.units_at(goal).count(), 1);
        g.state_hash()
    };
    assert_eq!(run(), run());
}
